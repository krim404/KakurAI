// A coding agent preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "opencode",
	title: "opencode",
	desc: "The opencode coding agent in the terminal, preinstalled",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m8 10-2 2 2 2M16 10l2 2-2 2M13 9l-2 6"/></g>' },
	colors: ["#4b5563", "#111827"],
	terminal: "window",
	commands: ["opencode"],
} satisfies TerminalApp;
