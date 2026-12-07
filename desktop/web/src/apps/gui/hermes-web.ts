// Hermes' Webapp (the desktop app's renderer, built into the image) in an isolated window
// (kakurai/guest-web.ts): the UI runs in the page's browser, only the gateway in the guest.
import type { TerminalApp } from "../types.ts";
import { HERMES_CONFIG, HERMES_GATEWAY, HERMES_LAUNCH_LINK, HERMES_WEBAPP_ON, WEBAPP_PORT } from "./hermes.ts";

/** The user's forwarder to the gateway's Webapp listener. */
export const FORWARD_PORT = 9121;

/**
 * Hermes' config and gateway (hermes.ts), then socat as the guest user in front of the Webapp
 * listener: the gateway spends a launch link only on a connection of its own user, and the page's
 * connections reach the guest's loopback as another. The window opens the one-use launch link,
 * which leaves the Webapp's session in the window's sessionStorage.
 */
const HERMES_WEB = [
	HERMES_CONFIG,
	HERMES_WEBAPP_ON,
	HERMES_GATEWAY,
	`exec socat TCP-LISTEN:${FORWARD_PORT},bind=127.0.0.1,reuseaddr,fork,backlog=128 TCP:127.0.0.1:${WEBAPP_PORT}`,
].join(" && ");

export default {
	id: "hermes-web",
	title: "Hermes",
	desc: "Hermes' desktop interface in a window, served by its gateway in the guest",
	icon: { svg: '<path fill="currentColor" d="M2.5 15.5c4.6-.6 8.2-3.6 10.4-9.3 1.3 3.6.7 6.6-1.4 9.1 3.3-1.4 6.7-1.5 10 .2-4.6 2.6-9.4 3.6-14.1 2.6-2.3-.4-3.9-1.2-4.9-2.6Z"/>' },
	colors: ["#eab308", "#422006"],
	background: true,
	commands: [HERMES_WEB],
	ports: [FORWARD_PORT],
	portPath: HERMES_LAUNCH_LINK,
} satisfies TerminalApp;
