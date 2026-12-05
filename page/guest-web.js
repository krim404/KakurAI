// Shows a web server inside the guest in a page window. The guest's pages run on a preview origin
// of their own, one per guest port, never on this page's origin. The service worker there hands
// every request to this page through the bridge frame, and vm.fetch carries it to the guest's
// loopback over vsock, without the network. WebSockets of those pages come the same way and are
// spoken here over vm.connect. The guest server sees Host and Origin http://localhost:PORT.
import { relayWebSocket } from "./guest-websocket.js";
import { openWindow } from "./windows.js";

const BRIDGE_PATH = "/__kakurai/frame.html";
const READY_TRIES = 120;
const READY_DELAY_MS = 1000;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/** The preview origin of a guest port, from the template with a "{port}" placeholder. */
export function previewOrigin(template, port) {
  return new URL(template.replace("{port}", String(port))).origin;
}

async function answer(vm, port, request, reply) {
  try {
    const headers = new Headers(request.headers);
    headers.set("accept-encoding", "identity");
    if (headers.has("origin")) headers.set("origin", `http://localhost:${port}`);
    const response = await vm.fetch(`http://localhost:${port}${request.path}`, {
      method: request.method,
      headers,
      body: request.body,
    });
    const body = NULL_BODY_STATUS.has(response.status) ? null : response.body;
    reply.postMessage({
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
      body,
    }, body ? [body] : []);
  } catch (error) {
    reply.postMessage({
      status: 502,
      statusText: "Bad Gateway",
      headers: [["content-type", "text/plain; charset=utf-8"]],
      body: `guest port ${port}: ${error?.message ?? error}`,
    });
  }
}

// Resolves once something answers HTTP on the guest port, or rejects after READY_TRIES.
async function waitForServer(vm, port) {
  for (let i = 0; i < READY_TRIES; i++) {
    try {
      const response = await vm.fetch(`http://localhost:${port}/`);
      await response.body?.cancel();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, READY_DELAY_MS));
    }
  }
  throw new Error(`nothing answers on guest port ${port} after ${READY_TRIES} tries`);
}

/**
 * Opens guest port `port` in a window once a server answers there. `title` names the window,
 * `onClose` runs when the user closes it.
 */
export async function openGuestWeb(vm, template, port, log, { title = `guest :${port}`, onClose = () => {} } = {}) {
  await waitForServer(vm, port);
  const origin = previewOrigin(template, port);
  const frame = document.createElement("iframe");
  frame.className = "guest-web";
  frame.sandbox = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";
  frame.src = `${origin}${BRIDGE_PATH}`;
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data, ports }) => {
    if (data.type === "request") answer(vm, port, data, ports[0]);
    else if (data.type === "websocket") relayWebSocket(vm, port, data.path, data.protocols, ports[0]);
  };
  const onLoaded = (event) => {
    if (event.source === frame.contentWindow && event.data?.type === "kakurai-loaded") {
      const { title, controlled, text } = event.data;
      log(`window guest port ${port} loaded "${title}" controlled=${controlled} text="${text}"`);
    }
  };
  addEventListener("message", onLoaded);
  frame.addEventListener("load", () => {
    frame.contentWindow.postMessage({ type: "kakurai-bridge" }, origin, [channel.port2]);
  }, { once: true });
  openWindow(title, frame, () => {
    removeEventListener("message", onLoaded);
    channel.port1.close();
    onClose();
  });
  log(`window guest port ${port} on ${origin}`);
}
