// opencode's web interface (opencode serve) on the guest's port 4096, shown in an isolated window
// (kakurai/guest-web.ts); its output goes to the System log.
import type { TerminalApp } from "../types.ts";

export default {
	id: "opencode-web",
	title: "opencode Web",
	desc: "opencode's web interface, in a window",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m8 10-2 2 2 2M16 10l2 2-2 2M13 9l-2 6"/></g>' },
	colors: ["#4b5563", "#111827"],
	background: true,
	commands: ["opencode serve --hostname 127.0.0.1 --port 4096"],
	ports: [4096],
} satisfies TerminalApp;
