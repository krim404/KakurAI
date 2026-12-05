// A coding agent preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "codex",
	title: "Codex",
	desc: "OpenAI's coding agent, preinstalled",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4C6 4 5 5 5 7v2c0 1.6-.9 3-2.5 3 1.6 0 2.5 1.4 2.5 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.6.9 3 2.5 3-1.6 0-2.5 1.4-2.5 3v2c0 2-1 3-3 3"/><path d="m10 10 2 2-2 2M13.5 14.5H15"/></g>' },
	colors: ["#10a37f", "#063d30"],
	terminal: "window",
	commands: ["codex"],
} satisfies TerminalApp;
