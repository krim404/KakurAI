// A graphical app preinstalled in the KakurAI image, as a window on the page's Wayland desktop
// (wayland.ts).
import type { TerminalApp } from "../types.ts";

export default {
	id: "chromium",
	title: "Chromium",
	desc: "The web browser, as a window on the page",
	icon: { svg: '<path d="M3.7 6.42A10 10 0 0 1 20.98 7.6H12a4.4 4.4 0 0 0-3.81 6.6Z"/><path opacity=".75" d="M20.98 7.6a10 10 0 0 1-9.66 14.38l4.49-7.78A4.4 4.4 0 0 0 12 7.6Z"/><path opacity=".5" d="M11.32 21.98A10 10 0 0 1 3.7 6.42l4.49 7.78a4.4 4.4 0 0 0 7.62 0Z"/><circle cx="12" cy="12" r="3.4"/>' },
	colors: ["#60a5fa", "#1e3a8a"],
	needs: { wayland: true },
	background: true,
	commands: ["dbus-run-session -- chromium --no-first-run --no-default-browser-check --disable-background-networking"],
} satisfies TerminalApp;
