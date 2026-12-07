// A web server inside the guest as a desktop window. Its pages run on a preview origin of their
// own, one per guest port (PREVIEW_ORIGIN, served by page/serve.mjs with the bridge files of
// page/preview/), never on this page's origin, so guest content cannot script the page. The
// service worker there hands every request to this page through the bridge frame, and vm.fetch
// carries it to the guest's loopback over vsock, without the network; WebSockets come the same
// way and are spoken here over vm.connect (guest-websocket.js). The guest server sees Host and
// Origin http://localhost:PORT.
import { createElement, useEffect, useRef } from "react";
import { KW } from "../kw.ts";
import type { KernelHandle } from "../sdk.ts";
import { wm } from "../wm.ts";
import { relayWebSocket } from "./guest-websocket.js";

/** The preview origin of a guest port; "{port}" stands for the port. */
const PREVIEW_ORIGIN = "http://p{port}.localhost:8077";
const BRIDGE_PATH = "/__kakurai/frame.html";
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

interface BridgeRequest { type: "request"; method: string; path: string; headers: [string, string][]; body: ArrayBuffer | null }

const originOf = (port: number) => new URL(PREVIEW_ORIGIN.replace("{port}", String(port))).origin;

/**
 * The guest's headers with its framing rule (CSP frame-ancestors, X-Frame-Options) narrowed to
 * its own origin and this page, the two ancestors of a page in a guest web window.
 */
function framedHere(guest: Headers): [string, string][] {
	const headers = new Headers(guest);
	const ancestors = `frame-ancestors 'self' ${location.origin}`;
	const csp = headers.get("content-security-policy");
	const denied = headers.has("x-frame-options");
	headers.delete("x-frame-options");
	if (csp && /frame-ancestors/i.test(csp)) headers.set("content-security-policy", csp.replace(/frame-ancestors[^;,]*/gi, ancestors));
	else if (denied) headers.append("content-security-policy", ancestors);
	return [...headers];
}

async function answer(vm: KernelHandle, port: number, request: BridgeRequest, reply: MessagePort): Promise<void> {
	try {
		const headers = new Headers(request.headers);
		headers.set("accept-encoding", "identity");
		// A browser sends Origin with every request but GET and HEAD; a service worker does not see it.
		if (headers.has("origin") || (request.method !== "GET" && request.method !== "HEAD")) headers.set("origin", `http://localhost:${port}`);
		const response = await vm.fetch(`http://localhost:${port}${request.path}`, { method: request.method, headers, body: request.body });
		const body = NULL_BODY_STATUS.has(response.status) ? null : response.body;
		reply.postMessage({ status: response.status, statusText: response.statusText, headers: framedHere(response.headers), body }, body ? [body] : []);
	} catch (e) {
		reply.postMessage({
			status: 502, statusText: "Bad Gateway",
			headers: [["content-type", "text/plain; charset=utf-8"]],
			body: `guest port ${port}: ${(e as Error)?.message ?? e}`,
		});
	}
}

function GuestWeb({ port, path }: { port: number; path: string }) {
	const frame = useRef<HTMLIFrameElement>(null);
	useEffect(() => {
		const el = frame.current;
		const vm = KW.vm as KernelHandle | undefined;
		if (!el || !vm) return;
		const channel = new MessageChannel();
		channel.port1.onmessage = ({ data, ports }) => {
			if (data.type === "request") void answer(vm, port, data as BridgeRequest, ports[0]!);
			else if (data.type === "websocket") void relayWebSocket(vm, port, data.path, data.protocols, ports[0]!);
		};
		const onLoad = () => el.contentWindow?.postMessage({ type: "kakurai-bridge" }, originOf(port), [channel.port2]);
		el.addEventListener("load", onLoad, { once: true });
		return () => {
			el.removeEventListener("load", onLoad);
			channel.port1.close();
		};
	}, [port]);
	return createElement("iframe", {
		ref: frame,
		src: `${originOf(port)}${BRIDGE_PATH}?path=${encodeURIComponent(path)}`,
		title: `Guest port ${port}`,
		sandbox: "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads",
		className: "size-full border-0 bg-white",
	});
}

/** Opens guest port `port` at `path` in a window titled `title`, or focuses the one open on it. */
export function openGuestWeb(port: number, title = `Port ${port}`, path = "/"): void {
	const id = `guest-${port}`;
	if (wm.get(id)) { wm.focus(id); return; }
	wm.open({ id, meta: { id, title }, minW: 480, minH: 320, w: 1200, h: 800, content: createElement(GuestWeb, { port, path }) });
}
