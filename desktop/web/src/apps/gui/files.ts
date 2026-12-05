// Thunar, Xfce's file manager (preinstalled), as a window on the page's Wayland desktop, opened on
// ~/work (the host folders) when it exists, else the home directory. Its own session bus keeps
// xfconf's settings.
import type { TerminalApp } from "../types.ts";

export default {
	id: "thunar",
	title: "Dateien",
	desc: "Der Dateimanager (Thunar), geöffnet in ~/work",
	// A folder (crafted).
	icon: { svg: '<path opacity=".7" d="M3 6a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.4.6L12 6h7a2 2 0 0 1 2 2v1H3Z"/><path d="M3 10.5h18V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>' },
	colors: ["#facc15", "#a16207"],
	needs: { wayland: true },
	background: true,
	commands: ['d="$HOME/work"; [ -d "$d" ] || d="$HOME"; exec dbus-run-session -- thunar "$d"'],
} satisfies TerminalApp;
