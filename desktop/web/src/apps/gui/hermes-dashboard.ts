// The Hermes dashboard (hermes dashboard) on the guest's port 9119, shown in an isolated window
// (kakurai/guest-web.ts); its output goes to the System log.
import type { TerminalApp } from "../types.ts";

export default {
	id: "hermes-dashboard",
	title: "Hermes Dashboard",
	desc: "Hermes' dashboard: sessions, settings and its terminal chat, in a window",
	icon: { svg: '<path fill="currentColor" d="M2.5 15.5c4.6-.6 8.2-3.6 10.4-9.3 1.3 3.6.7 6.6-1.4 9.1 3.3-1.4 6.7-1.5 10 .2-4.6 2.6-9.4 3.6-14.1 2.6-2.3-.4-3.9-1.2-4.9-2.6Z"/>' },
	colors: ["#eab308", "#422006"],
	background: true,
	commands: ["hermes dashboard --host 127.0.0.1 --port 9119 --no-open"],
	ports: [9119],
} satisfies TerminalApp;
