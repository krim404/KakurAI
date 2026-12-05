// A graphical app preinstalled in the KakurAI image, as a window on the page's Wayland desktop
// (wayland.ts).
import type { TerminalApp } from "../types.ts";

/**
 * As the template's hermes-desktop: Hermes' config stage once (the app offers a fresh install
 * without ~/.hermes/config.yaml), its own launcher entry left alone, --skip-build (the packaged
 * app and its checkout are the image's, under the read-only /opt/hermes), Electron without its
 * namespace sandbox, the basic password store, and Wayland. Its backend (`hermes serve`) takes
 * minutes to come up in the guest: the app waits BACKEND_START_MS for it.
 */
const BACKEND_START_MS = 600_000;
const HERMES_DESKTOP = [
	'[ -f "$HOME/.hermes/config.yaml" ] || HERMES_HOME="$HOME/.hermes" bash /opt/hermes/hermes-agent/scripts/install.sh --dir /opt/hermes/hermes-agent --non-interactive --stage config',
	"hermes config set desktop.manage_launcher_entry false",
	`HERMES_DESKTOP_PORT_ANNOUNCE_TIMEOUT_MS=${BACKEND_START_MS} ELECTRON_DISABLE_SANDBOX=1 HERMES_DESKTOP_PASSWORD_STORE=basic ELECTRON_OZONE_PLATFORM_HINT=wayland exec dbus-run-session -- hermes desktop --skip-build`,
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
