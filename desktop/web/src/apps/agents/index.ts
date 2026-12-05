// The coding agents of the KakurAI image (preinstalled, nothing to install).
import { defineGroup } from "../types.ts";
import claude from "./claude.ts";
import codex from "./codex.ts";
import hermes from "./hermes.ts";
import opencode from "./opencode.ts";
import pi from "./pi.ts";

export default defineGroup({
	id: "agents", title: "CLI-Agents", desc: "Coding agents in the terminal",
	// A four-pointed spark with a small one beside it.
	icon: { svg: '<path fill="currentColor" d="M10 3c.6 3.9 2.1 5.4 6 6-3.9.6-5.4 2.1-6 6-.6-3.9-2.1-5.4-6-6 3.9-.6 5.4-2.1 6-6Zm8 10c.3 1.95 1.05 2.7 3 3-1.95.3-2.7 1.05-3 3-.3-1.95-1.05-2.7-3-3 1.95-.3 2.7-1.05 3-3Z"/>' },
	colors: ["#f97316", "#431407"],
}, [claude, codex, opencode, pi, hermes]);
