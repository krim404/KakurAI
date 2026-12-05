// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The page's guest network: the SDK's NetStack over Wisp servers, with the
// plain-HTTP hosts of the route table (config.ts DEFAULT_ROUTES) answered by
// fetch() (the SDK's fetchRoutes()), and every other connection asked of the
// firewall (kakurai/firewall.ts).
import { NetStack, fetchRoutes, policyBackend, serveBackend, wispBackend, type NetBackend, type NetSpec, type TailscaleSpec } from "./sdk.ts";
import { accessToken } from "./kakurai/auth.ts";
import { firewallPolicy } from "./kakurai/firewall.ts";

/** The KakurAI relay, on the page's own origin. */
const PROJECT_WISP_SERVERS = ["/wisp/"];
/** The relay's credential (page/oidc-token.mjs): this marker, then the login's access token. */
const TOKEN_PROTOCOL = "kakurai.bearer";

/** The subprotocols of a new relay connection: the access token once logged in. */
const wispProtocols = (): string[] | undefined => {
	const token = accessToken();
	return token ? [TOKEN_PROTOCOL, token] : undefined;
};

/** A build's Wisp URL: a relative one (`/wisp/`) is on the page's own origin, over ws: or wss: as the page is http: or https:. */
function wispUrl(u: string): string {
	if (/^wss?:\/\//i.test(u) || typeof location === "undefined") return u;
	const url = new URL(u, location.href);
	if (url.protocol === "https:" || url.protocol === "http:") url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return url.href;
}

/**
 * The page's Wisp servers: the build's (KW_WISP, vite.config.ts), else the
 * project's. A page served elsewhere needs its own: built with KW_WISP, or
 * loaded with ?wisp=, which overrides both.
 */
export const DEFAULT_WISP_SERVERS: readonly string[] = Object.freeze((__KW_WISP__.length ? __KW_WISP__ : PROJECT_WISP_SERVERS).map(wispUrl));

/** Guest-visible host name to base URL; null or empty: none. */
type Routes = Record<string, string> | null;

/**
 * The page's network: a NetStack whose backend is the fastest of the Wisp
 * servers (default: DEFAULT_WISP_SERVERS), or none when `enabled` is
 * false (config.ts: `?net=0`, `?wisp=0`; `?wisp=URL[,URL...]` sets `servers`;
 * `routes` is config.ts DEFAULT_ROUTES unless `?routes=0`).
 */
export function browserNet(opts: { enabled: boolean; servers: string[] | null; routes: Routes; log?: (m: string) => void }): NetStack | undefined {
	if (!opts.enabled) return undefined;
	return new NetStack({ backend: pageBackend(opts), log: opts.log });
}

/** The page's backend: Wisp behind the firewall, with the routes answered by fetch(). */
function pageBackend(opts: { servers: string[] | null; routes: Routes; log?: (m: string) => void }): NetBackend {
	const wisp = wispBackend(opts.servers ?? [...DEFAULT_WISP_SERVERS], { log: opts.log, protocols: wispProtocols });
	const guarded = policyBackend(wisp, firewallPolicy, { connectByName: true, log: opts.log });
	return opts.routes && Object.keys(opts.routes).length ? fetchRoutes(guarded, opts.routes, { log: opts.log }) : guarded;
}

/**
 * The same network as a spec, for worker mode: the worker's NetStack uses
 * the page's backend (pageBackend(), so the firewall stays on this thread) across a MessagePort (the SDK's portBackend() and
 * serveBackend()); `tailscale` is not offered (config.ts).
 */
export function browserNetSpec(opts: { enabled: boolean; servers: string[] | null; routes: Routes; tailscale?: TailscaleSpec; log?: (m: string) => void }): NetSpec | undefined {
	if (!opts.enabled) return undefined;
	const channel = new MessageChannel();
	serveBackend(channel.port1, pageBackend(opts));
	return { kind: "net", backend: { kind: "port", port: channel.port2 } };
}
