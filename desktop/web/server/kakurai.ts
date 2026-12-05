// /kakurai.json: the page's settings from the server's environment, read by the page at run time
// (src/kakurai/auth.ts): the OpenID Connect login (KAKURAI_OIDC_ISSUER, KAKURAI_OIDC_CLIENT_ID,
// KAKURAI_OIDC_SCOPE). The dev server answers it from its own environment (vite.config.ts).
import { defineHandler } from "nitro";

export const OIDC_DEFAULT_SCOPE = "openid profile offline_access litellm_api_key";

/** The settings as the page reads them. */
export function kakuraiSettings(env: Record<string, string | undefined>) {
	return {
		oidc: {
			issuer: env.KAKURAI_OIDC_ISSUER ?? "",
			clientId: env.KAKURAI_OIDC_CLIENT_ID ?? "",
			scope: env.KAKURAI_OIDC_SCOPE || OIDC_DEFAULT_SCOPE,
		},
	};
}

export default defineHandler(() => Response.json(kakuraiSettings(process.env), {
	headers: { "cache-control": "no-store", "cross-origin-resource-policy": "same-origin" },
}));
