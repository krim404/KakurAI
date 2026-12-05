// A coding agent preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "hermes",
	title: "Hermes",
	desc: "The Hermes agent in the terminal, preinstalled",
	icon: { svg: '<path fill="currentColor" d="M2.5 15.5c4.6-.6 8.2-3.6 10.4-9.3 1.3 3.6.7 6.6-1.4 9.1 3.3-1.4 6.7-1.5 10 .2-4.6 2.6-9.4 3.6-14.1 2.6-2.3-.4-3.9-1.2-4.9-2.6Z"/>' },
	colors: ["#eab308", "#422006"],
	terminal: "window",
	commands: ["hermes"],
} satisfies TerminalApp;
