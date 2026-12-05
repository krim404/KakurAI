// The command line tools of the KakurAI image (preinstalled; REA installed on first start), each in a Terminal window.
import { defineGroup } from "../types.ts";
import htop from "./htop.ts";
import btop from "./btop.ts";
import ncdu from "./ncdu.ts";
import tmux from "./tmux.ts";
import vim from "./vim.ts";
import serialmon from "./serialmon.ts";
import bluetooth from "./bluetooth.ts";
import nano from "./nano.ts";
import rea from "./rea.ts";

export default defineGroup({
	id: "tools", title: "Tools", desc: "Command line tools, serial ports and Bluetooth",
	// Code brackets and a slash.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/></g>' },
	colors: ["#6366f1", "#1e1b4b"],
}, [htop, btop, ncdu, tmux, vim, nano, rea, serialmon, bluetooth]);
