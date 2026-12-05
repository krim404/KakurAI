// Connections (kakurai/connections.ts): the guest's network connections and the firewall's kept rules.
import { CONNECTIONS, CONNECTIONS_WIN, openConnections } from "../../kakurai/connections.ts";
import type { PageApp } from "../types.ts";

export default {
	kind: "page",
	...CONNECTIONS,
	desc: "The guest's network connections and the firewall's rules",
	win: CONNECTIONS_WIN,
	// Two nodes joined by a line.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="12" r="3"/><path d="M9 12h6"/></g>' },
	colors: ["#0ea5e9", "#082f49"],
	open: openConnections,
} satisfies PageApp;
