// VS Code in the browser (code-server, preinstalled with the agents' extensions) on the guest's
// port 8080, shown in an isolated window (kakurai/guest-web.ts); its output goes to the System log.
import type { TerminalApp } from "../types.ts";

export default {
	id: "vscode",
	title: "VS Code",
	desc: "VS Code with the Claude Code, Codex and opencode extensions, in a window",
	icon: { svg: '<path fill="currentColor" d="M17.6 2.2 9.3 9.9 4.6 6.3 2.7 7.3v9.4l1.9 1 4.7-3.6 8.3 7.7 3.7-1.8V4zM4.7 14.6V9.4L7.6 12zm12.6 1.4L12.4 12l4.9-4z"/>' },
	colors: ["#22a6f2", "#0b3a66"],
	background: true,
	commands: ["code-server --bind-addr 127.0.0.1:8080 --auth none --disable-telemetry --disable-update-check /home/user"],
	ports: [8080],
} satisfies TerminalApp;
