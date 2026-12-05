// Vim, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "vim",
	title: "Vim",
	desc: "The Vim editor",
	icon: { svg: '<path fill="currentColor" d="M4 4h6v2H9l3 8 3-8h-1V4h6v2h-1l-6 14h-2L5 6H4z"/>' },
	colors: ["#15803d", "#052e16"],
	terminal: "window",
	commands: ["vim"],
} satisfies TerminalApp;
