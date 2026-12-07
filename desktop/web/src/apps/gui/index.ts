// The graphical apps of the KakurAI image (preinstalled): web interfaces in isolated windows and
// Wayland windows on the page.
import { defineGroup } from "../types.ts";
import chromium from "./chromium.ts";
import files from "./files.ts";
import claudeDesktop from "./claude-desktop.ts";
import hermesDashboard from "./hermes-dashboard.ts";
import hermesDesktop from "./hermes-desktop.ts";
import hermesWeb from "./hermes-web.ts";
import opencodeWeb from "./opencode-web.ts";
import vscode from "./vscode.ts";
import zed from "./zed.ts";

export default defineGroup({
	id: "gui", title: "Apps", desc: "Graphical apps as windows on the page",
	// A window: its title bar and its body.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></g>' },
	colors: ["#3b82f6", "#172554"],
}, [files, vscode, zed, opencodeWeb, chromium, claudeDesktop, hermesWeb, hermesDesktop, hermesDashboard]);
