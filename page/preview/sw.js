// Service worker of a guest port's preview origin: every request outside /__kakurai/ goes to the
// bridge frame, which hands it to the embedding page and from there to the guest, unless an
// immutable answer to it is cached. HTML answers get the WebSocket shim as their first script.
const BRIDGE_PREFIX = "/__kakurai/";
const BRIDGE_PATH = `${BRIDGE_PREFIX}frame.html`;
const REPLY_TIMEOUT_MS = 120000;
const NO_BODY_METHODS = new Set(["GET", "HEAD"]);
const IMMUTABLE_CACHE = "kakurai-immutable-v1";
// The most answers kept; the oldest go first, once per start of the worker.
const IMMUTABLE_MAX_ENTRIES = 4000;
const SHIM_SRC = `${BRIDGE_PREFIX}ws-shim.js`;
// A script's nonce in the document: the guest's Content-Security-Policy allows scripts carrying it.
const NONCE = /<script\b[^>]*\snonce="([^"]+)"/i;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The shim right after <head>, else in front of the document; with the document's script nonce.
function withShim(html) {
  const nonce = NONCE.exec(html)?.[1];
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ""} src="${SHIM_SRC}"></script>`;
  const head = /<head[^>]*>/i.exec(html);
  if (!head) return tag + html;
  const at = head.index + head[0].length;
  return html.slice(0, at) + tag + html.slice(at);
}

function plain(status, text) {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function bridgeClient() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return windows.find((client) => new URL(client.url).pathname === BRIDGE_PATH);
}

async function proxy(request) {
  const bridge = await bridgeClient();
  if (!bridge) return plain(503, "no KakurAI bridge on this origin");
  const url = new URL(request.url);
  const body = NO_BODY_METHODS.has(request.method) ? undefined : await request.arrayBuffer();
  const { port1, port2 } = new MessageChannel();
  const reply = new Promise((resolve) => {
    port1.onmessage = (event) => resolve(event.data);
    setTimeout(() => resolve(null), REPLY_TIMEOUT_MS);
  });
  bridge.postMessage({
    type: "request",
    path: url.pathname + url.search,
    method: request.method,
    headers: [...request.headers],
    body,
  }, [port2]);
  const answer = await reply;
  port1.close();
  if (!answer) return plain(504, "the guest did not answer");
  const headers = new Headers(answer.headers);
  headers.set("Cross-Origin-Embedder-Policy", "require-corp");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  let responseBody = answer.body;
  if ((headers.get("content-type") ?? "").startsWith("text/html") && responseBody !== null) {
    responseBody = withShim(await new Response(responseBody).text());
    headers.delete("content-length");
  }
  return new Response(responseBody, { status: answer.status, statusText: answer.statusText, headers });
}

let trimmed = null;

async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - IMMUTABLE_MAX_ENTRIES)).map((key) => cache.delete(key)));
}

// GET answers the guest marks immutable (Cache-Control), kept in this origin's Cache Storage; the
// browser's HTTP cache never sees a service worker's own answers.
async function cachedProxy(request) {
  if (request.method !== "GET") return proxy(request);
  const cache = await caches.open(IMMUTABLE_CACHE);
  trimmed ??= trim(cache).catch((error) => console.warn(`KAKURAI cache trim: ${error}`));
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await proxy(request);
  if (response.status === 200 && /\bimmutable\b/i.test(response.headers.get("cache-control") ?? "")) {
    await cache.put(request, response.clone()).catch((error) => console.warn(`KAKURAI cache: ${error}`));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith(BRIDGE_PREFIX)) return;
  event.respondWith(cachedProxy(event.request));
});
