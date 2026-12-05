// Communication apps; those not in the image are installed on their first start (installer.ts).
import { defineGroup } from "../types.ts";
import element from "./element.ts";

export default defineGroup({
	id: "comms", title: "Kommunikation", desc: "Chat und Nachrichten",
	// Two speech bubbles (crafted).
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 5h11v8H8l-3 3v-3H3z"/><path d="M14 9h7v8h-2v3l-3-3h-5v-4"/></g>' },
	colors: ["#14b8a6", "#042f2e"],
}, [element]);
