// The Connections window (components/Connections.tsx ConnectionsWindow is its body): every
// connection the firewall saw and the kept rules. Opened from the Network panel and its launcher
// app (apps/system/connections.ts).
import { createElement } from "react";
import type { AppMeta } from "../apps/types.ts";
import { ConnectionsWindow } from "../components/Connections.tsx";
import { NetIcon } from "../components/icons.tsx";
import { wm } from "../wm.ts";

/** The window's WM id. */
export const CONNECTIONS_WIN = "connections";
/** The window's descriptor (wm.ts meta), and its launcher app's. */
export const CONNECTIONS: AppMeta = { id: "connections", title: "Verbindungen", glyph: NetIcon };

/** Opens the window, or focuses it where it is. */
export function openConnections(): void {
	if (wm.get(CONNECTIONS_WIN)) { wm.focus(CONNECTIONS_WIN); return; }
	wm.open({
		id: CONNECTIONS_WIN, meta: CONNECTIONS, minW: 360, minH: 240, w: 720, h: 520,
		content: createElement(ConnectionsWindow, { id: CONNECTIONS_WIN }),
	});
}
