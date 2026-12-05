// A coding agent preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "pi",
	title: "pi",
	desc: "The pi coding agent, preinstalled",
	icon: { svg: '<path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M4.5 7h15M9 7v11.5M15 7v8.8c0 1.6.9 2.7 2.7 2.7"/>' },
	colors: ["#8b5cf6", "#2e1065"],
	terminal: "window",
	commands: ["pi"],
} satisfies TerminalApp;
