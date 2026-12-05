// htop, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "htop",
	title: "htop",
	desc: "Processes and load",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M9 20V4M14 20v-7M19 20V8"/></g>' },
	colors: ["#16a34a", "#052e16"],
	terminal: "window",
	commands: ["htop"],
} satisfies TerminalApp;
