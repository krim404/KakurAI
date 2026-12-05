// btop, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "btop",
	title: "btop",
	desc: "Processes, CPU, memory, disks and network",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l5-6 4 3 5-7 4 4"/><path d="M3 21h18"/></g>' },
	colors: ["#0891b2", "#083344"],
	terminal: "window",
	commands: ["btop"],
} satisfies TerminalApp;
