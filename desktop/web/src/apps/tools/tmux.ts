// tmux, preinstalled in the KakurAI image, in a Terminal window of its own.
import type { TerminalApp } from "../types.ts";

export default {
	id: "tmux",
	title: "tmux",
	desc: "Terminal multiplexer",
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M12 12h9"/></g>' },
	colors: ["#22c55e", "#14532d"],
	terminal: "window",
	commands: ["tmux"],
} satisfies TerminalApp;
