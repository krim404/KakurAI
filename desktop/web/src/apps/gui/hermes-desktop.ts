// A graphical app preinstalled in the KakurAI image, as a window on the page's Wayland desktop
// (wayland.ts).
import type { TerminalApp } from "../types.ts";
import { HERMES_CONFIG, HERMES_GATEWAY, HERMES_WEBAPP_ON, WEBAPP_PORT } from "./hermes.ts";

/**
 * Electron's own switches (desktop.electron_flags): Wayland at once, without its X11 relaunch; no
 * component updater; no animations.
 */
const ELECTRON_FLAGS = '["--ozone-platform=wayland", "--disable-component-update", "--force-prefers-reduced-motion"]';

/**
 * As the template's hermes-desktop: Hermes' config (hermes.ts) and its desktop settings once (its
 * own launcher entry left alone, ELECTRON_FLAGS), --skip-build (the packaged app and its checkout
 * are the image's, under the read-only /opt/hermes), Electron without its namespace sandbox and
 * with the basic password store. The app is a remote client of the gateway's Webapp listener
 * (hermes.ts), started first: run locally it starts `hermes gateway ensure` for its requests,
 * with a 60 s limit the gateway does not meet in the guest.
 */
const HERMES_DESKTOP = [
	HERMES_CONFIG,
	`{ grep -q '^  electron_flags:' "$HOME/.hermes/config.yaml" || { hermes config set desktop.manage_launcher_entry false && hermes config set desktop.electron_flags '${ELECTRON_FLAGS}'; }; }`,
	HERMES_WEBAPP_ON,
	HERMES_GATEWAY,
	`HERMES_DESKTOP_REMOTE_URL=http://127.0.0.1:${WEBAPP_PORT} HERMES_DESKTOP_REMOTE_TOKEN="$(cat "$HOME/.hermes/webapp/session-token")" ELECTRON_DISABLE_SANDBOX=1 HERMES_DESKTOP_PASSWORD_STORE=basic exec dbus-run-session -- hermes desktop --skip-build`,
].join(" && ");

export default {
	id: "hermes-desktop",
	title: "Hermes Desktop",
	desc: "The Hermes desktop app (Electron), as a window on the page",
	icon: { svg: '<path fill="currentColor" d="M2.5 15.5c4.6-.6 8.2-3.6 10.4-9.3 1.3 3.6.7 6.6-1.4 9.1 3.3-1.4 6.7-1.5 10 .2-4.6 2.6-9.4 3.6-14.1 2.6-2.3-.4-3.9-1.2-4.9-2.6Z"/>' },
	colors: ["#eab308", "#422006"],
	needs: { wayland: true },
	background: true,
	waylandIds: ["com.nousresearch.hermes"],
	commands: [HERMES_DESKTOP],
} satisfies TerminalApp;
