// ncdu, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "ncdu",
	title: "ncdu",
	desc: "Disk usage by directory",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h6"/></g>' },
	colors: ["#ca8a04", "#422006"],
	terminal: "window",
	commands: ["ncdu"],
} satisfies TerminalApp;
