// REA (github.com/morluto/rea), reverse engineering tools for the agents as an MCP server, installed
// in the guest on first start by its own installer (install.sh: npm into ~/.local), never in the
// image. Every start then runs `rea setup`, which registers REA with the agents the user picks.
import type { TerminalApp } from "../types.ts";

// renovate: datasource=npm depName=rea-agents
const REA_VERSION = "7.0.0";
const INSTALLER = `https://raw.githubusercontent.com/morluto/rea/rea-agents-${REA_VERSION}/install.sh`;
const REA = '"$HOME/.local/bin/rea"';

export default {
	id: "rea",
	title: "REA",
	desc: "Reverse engineering tools for the agents (MCP), installed on first start",
	// A magnifier over code brackets.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M8.5 8 6.5 10l2 2M11.5 8l2 2-2 2"/></g>' },
	colors: ["#e11d48", "#4c0519"],
	needs: { net: true },
	terminal: "window",
	commands: [
		`[ "$(${REA} --version 2>/dev/null)" = ${REA_VERSION} ] || { curl -fsSL --proto '=https' --tlsv1.2 -o install.sh ${INSTALLER} && bash install.sh --version ${REA_VERSION} --no-setup; }`,
		`${REA} setup`,
	],
} satisfies TerminalApp;
