// nano, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "nano",
	title: "nano",
	desc: "The nano editor",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/></g>' },
	colors: ["#64748b", "#1e293b"],
	terminal: "window",
	commands: ["nano"],
} satisfies TerminalApp;
