// The Authentik login of this page and the guest's LLM configuration: after the login the user's
// LiteLLM key goes into the guest, where the image's render-pi-config writes it for pi, Codex,
// opencode (~/.config/zad/llm-env.sh and the agents' files) with LLM_BASE_URL, and Hermes' model
// and key as the template's render-desktop-config sets them. Claude
// Code keeps its own login, so the ANTHROPIC_* lines are dropped again. The firewall gets a rule
// that allows LLM_HOST, which the agents reach over the relay.
import { useSyncExternalStore } from "react";
import { KW } from "../kw.ts";
import type { KernelHandle } from "../sdk.ts";
import { login, loginSettings } from "./auth.ts";
import { allowTarget } from "./firewall.ts";

const LLM_HOST = "llm.zad-giessen.de";
const LLM_BASE_URL = `https://${LLM_HOST}`;
const HTTPS_PORT = 443;
const RENDER = "/usr/local/bin/render-pi-config";
const LLM_ENV = "$HOME/.config/zad/llm-env.sh";
/** Hermes' model on LiteLLM, as the template's render-desktop-config sets it; its key goes to ~/.hermes/.env named after the endpoint's domain. */
const HERMES_MODEL = "kubeai/qwen38-flash-next-guarded";
const HERMES_KEY_NAME = "ZAD_GIESSEN_API_KEY";
const HERMES = [
	'[ -f "$HOME/.hermes/config.yaml" ] || HERMES_HOME="$HOME/.hermes" bash /opt/hermes/hermes-agent/scripts/install.sh --dir /opt/hermes/hermes-agent --non-interactive --stage config >/dev/null',
	// The image presets the model (Dockerfile): Python runs only for a config without it.
	`{ { grep -qF "$ZAD_LLM_BASE_URL/v1" "$HOME/.hermes/config.yaml" && grep -qF "${HERMES_MODEL}" "$HOME/.hermes/config.yaml"; } || {`
		+ " hermes config set model.provider custom >/dev/null"
		+ ` && hermes config set model.base_url "$ZAD_LLM_BASE_URL/v1" >/dev/null`
		+ ` && hermes config set model.default ${HERMES_MODEL} >/dev/null; }; }`,
	`f="$HOME/.hermes/.env"; touch "$f"; chmod 600 "$f"; { grep -v '^${HERMES_KEY_NAME}=' "$f"; echo "${HERMES_KEY_NAME}=$ZAD_LLM_API_KEY"; } > "$f.new"; mv "$f.new" "$f"`,
].join(" && ");

export interface Session {
	/** The logged-in user's name, or "". */
	user: string;
	/** The account has an LLM key, now in the guest. */
	llm: boolean;
	/** The account's LLM key is being written into the guest. */
	pending?: boolean;
	/** Why writing the LLM key into the guest failed, or "". */
	llmError?: string;
	/** Hermes' model and key, set up after the other agents' (it starts Python per step): its state. */
	hermes?: "pending" | "ready" | "failed";
	/** Why setting up Hermes failed, or "". */
	hermesError?: string;
}

/** The last login, kept in this browser: the key it put into the guest stays on the data disk. */
const SESSION_KEY = "kakurai.session";

function readSession(): Session {
	try {
		const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as Session | null;
		return s && typeof s.user === "string" ? { user: s.user, llm: !!s.llm } : { user: "", llm: false };
	} catch {
		return { user: "", llm: false };
	}
}

let session: Session = readSession();
const listeners = new Set<() => void>();

function set(next: Session): void {
	session = next;
	try {
		localStorage.setItem(SESSION_KEY, JSON.stringify(next));
	} catch (e) {
		console.error("session: not kept", e);
	}
	for (const fn of [...listeners]) fn();
}

/** The logged-in user's name, or "". */
export const loggedIn = (): string => session.user;

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The login state; the component re-renders when it changes. */
export const useSession = (): Session => useSyncExternalStore(subscribe, () => session);

/** Whether the server configures a login (/kakurai.json); false until that is known. */
let loginAvailable = false;
const availability = new Set<() => void>();
void loginSettings().then((s) => {
	loginAvailable = !!s;
	for (const fn of [...availability]) fn();
});

/** Whether the page offers the login; the component re-renders once that is known. */
export const useLoginAvailable = (): boolean => useSyncExternalStore(
	(fn) => { availability.add(fn); return () => { availability.delete(fn); }; },
	() => loginAvailable,
);

/** Runs `script` in the guest with `env`; throws with its stderr (or exit code) when it fails. */
async function guestRun(script: string, env: Record<string, string>): Promise<void> {
	const vm = (await KW.ready!()) as KernelHandle;
	const r = await vm.exec("sh", ["-c", script], { env });
	if (r.exitCode !== 0) throw new Error(String(r.stderr).trim() || `exit ${r.exitCode}`);
}

const llmEnv = (llmKey: string) => ({ ZAD_LLM_BASE_URL: LLM_BASE_URL, ZAD_LLM_API_KEY: llmKey });

/**
 * Runs the Authentik login and puts the user's LiteLLM key into the guest: pi, Codex and opencode
 * first (render-pi-config), then Hermes in the background; resolves a line for the user.
 */
export async function logIn(): Promise<string> {
	const { name, llmKey } = await login();
	set({ user: name, llm: false, pending: !!llmKey });
	if (!llmKey) return `Logged in as ${name}, no LLM key on this account`;
	allowTarget("tcp", LLM_HOST, HTTPS_PORT);
	try {
		await guestRun(`${RENDER} && sed -i '/^export ANTHROPIC_/d' "${LLM_ENV}"`, llmEnv(llmKey));
	} catch (e) {
		set({ user: name, llm: false, llmError: `render-pi-config: ${(e as Error).message}` });
		throw e;
	}
	set({ user: name, llm: true, hermes: "pending" });
	guestRun(HERMES, llmEnv(llmKey)).then(
		() => set({ user: name, llm: true, hermes: "ready" }),
		(e: Error) => set({ user: name, llm: true, hermes: "failed", hermesError: e.message }),
	);
	return `Logged in as ${name}: the agents use your LLM key (new terminals)`;
}
