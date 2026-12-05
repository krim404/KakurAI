// OpenID Connect login in a popup: authorization code flow with PKCE for a public client. Issuer,
// client id and scope come from the server's environment (/kakurai.json, server/kakurai.ts); the
// endpoints from the issuer's discovery document. The popup ends on auth-callback.html (public/), which hands code and
// state back over a BroadcastChannel (the popup has no opener: COOP same-origin). The user's LiteLLM
// key comes from the userinfo claim LLM_KEY_CLAIM and stays in this page's memory only (session.ts).
// The access token stays in memory too (accessToken(), the Wisp relay's credential, net.ts) and is
// renewed with the refresh token REFRESH_MARGIN_S before it expires; a failed renewal drops it.
const SETTINGS_URL = "kakurai.json";
const LLM_KEY_CLAIM = "litellm_api_key";
const DISCOVERY_PATH = "/.well-known/openid-configuration";
const CALLBACK_CHANNEL = "kakurai-auth";
const CALLBACK_PAGE = "auth-callback.html";
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const POPUP_FEATURES = "popup,width=480,height=720";
const REFRESH_MARGIN_S = 30;
const MS_PER_S = 1000;

let access = "";
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

/** The current access token of the login, or "" before a login or after a failed renewal. */
export const accessToken = (): string => access;

export interface Login {
	name: string;
	llmKey: string;
}

function base64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function codeChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64url(new Uint8Array(digest));
}

/** The code the callback page reports for `state`; rejects on an error answer or after the timeout. */
function waitForCode(state: string): Promise<string> {
	const channel = new BroadcastChannel(CALLBACK_CHANNEL);
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => { channel.close(); reject(new Error("login timed out")); }, LOGIN_TIMEOUT_MS);
		channel.onmessage = ({ data }) => {
			if (data?.state !== state) return;
			clearTimeout(timer);
			channel.close();
			if (data.code) resolve(data.code);
			else reject(new Error(`login failed: ${data.error ?? "no code"}`));
		};
	});
}

async function json(response: Response, what: string): Promise<Record<string, unknown>> {
	if (!response.ok) throw new Error(`${what}: HTTP ${response.status}`);
	return response.json();
}

interface OidcSettings {
	issuer: string;
	clientId: string;
	scope: string;
}

let settingsOnce: Promise<OidcSettings | null> | undefined;

/** The login's settings (/kakurai.json, read once), or null when no issuer is configured. */
export function loginSettings(): Promise<OidcSettings | null> {
	return (settingsOnce ??= fetch(new URL(SETTINGS_URL, document.baseURI))
		.then((r) => json(r, "settings"))
		.then((s) => {
			const oidc = (s as { oidc?: OidcSettings }).oidc;
			return oidc?.issuer && oidc.clientId ? oidc : null;
		})
		.catch((e: Error) => { settingsOnce = undefined; console.error(`auth: ${e.message}`); return null; }));
}

/** The login's settings; throws when no issuer is configured. */
async function settings(): Promise<OidcSettings> {
	const oidc = await loginSettings();
	if (!oidc) throw new Error("no OIDC issuer configured (KAKURAI_OIDC_ISSUER, KAKURAI_OIDC_CLIENT_ID)");
	return oidc;
}

interface Endpoints {
	authorization_endpoint: string;
	token_endpoint: string;
	userinfo_endpoint: string;
}

/** The issuer's endpoints from its discovery document (OpenID Connect Discovery 1.0, section 4). */
async function discover(issuer: string): Promise<Endpoints> {
	const doc = await json(await fetch(issuer.replace(/\/$/, "") + DISCOVERY_PATH), "discovery");
	if (doc.issuer !== issuer) throw new Error(`discovery: issuer ${String(doc.issuer)}, expected ${issuer}`);
	for (const k of ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"] as const) {
		if (typeof doc[k] !== "string") throw new Error(`discovery: no ${k}`);
	}
	return doc as unknown as Endpoints;
}

/** Keeps a token response's access token and schedules its renewal (when it carries a refresh token). */
function keep(token: Record<string, unknown>, endpoints: Endpoints, clientId: string): void {
	access = String(token.access_token ?? "");
	clearTimeout(refreshTimer);
	const refresh = token.refresh_token;
	const expiresIn = Number(token.expires_in);
	if (typeof refresh !== "string" || !(expiresIn > REFRESH_MARGIN_S)) return;
	refreshTimer = setTimeout(() => {
		fetch(endpoints.token_endpoint, {
			method: "POST",
			body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: clientId }),
		})
			.then((r) => json(r, "refresh"))
			.then((t) => keep(t, endpoints, clientId), (e: Error) => { access = ""; console.error(`auth: ${e.message}`); });
	}, (expiresIn - REFRESH_MARGIN_S) * MS_PER_S);
}

/** Opens the OIDC login and resolves the user who logged in with their LiteLLM key ("" without one). */
export async function login(): Promise<Login> {
	const { issuer, clientId, scope } = await settings();
	const endpoints = await discover(issuer);
	const verifier = randomString();
	const state = randomString();
	const redirectUri = new URL(CALLBACK_PAGE, document.baseURI).href;
	const authorize = new URL(endpoints.authorization_endpoint);
	authorize.search = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: redirectUri,
		scope,
		state,
		code_challenge: await codeChallenge(verifier),
		code_challenge_method: "S256",
	}).toString();
	const code = waitForCode(state);
	if (!window.open(authorize, "kakurai-login", POPUP_FEATURES)) throw new Error("popup blocked");
	const token = await json(await fetch(endpoints.token_endpoint, {
		method: "POST",
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code: await code,
			redirect_uri: redirectUri,
			client_id: clientId,
			code_verifier: verifier,
		}),
	}), "token");
	keep(token, endpoints, clientId);
	const info = await json(await fetch(endpoints.userinfo_endpoint, {
		headers: { Authorization: `Bearer ${String(token.access_token)}` },
	}), "userinfo");
	const name = String(info.preferred_username ?? info.name ?? info.sub);
	return { name, llmKey: typeof info[LLM_KEY_CLAIM] === "string" ? info[LLM_KEY_CLAIM] : "" };
}
