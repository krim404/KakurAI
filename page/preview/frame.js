// Bridge frame on a guest port's preview origin: takes the request port from the embedding page,
// registers the service worker for the whole origin, relays the worker's requests and the
// WebSocket shim's sockets to the page and then shows the guest's root (or ?path=) in a child frame.
const container = navigator.serviceWorker;
let bridge = null;

container.addEventListener("message", (event) => {
  if (event.data?.type === "request" && bridge) bridge.postMessage(event.data, event.ports);
});

async function start() {
  await container.register("sw.js", { scope: "/" });
  await container.ready;
  const app = document.createElement("iframe");
  // Only a path on this origin ("//host" and "/\\host" would leave it).
  const target = new URL(new URLSearchParams(location.search).get("path") ?? "/", location.origin);
  app.src = target.origin === location.origin ? target.pathname + target.search + target.hash : "/";
  app.addEventListener("load", () => {
    const doc = app.contentDocument;
    parent.postMessage({
      type: "kakurai-loaded",
      title: doc?.title ?? "",
      controlled: !!app.contentWindow?.navigator.serviceWorker.controller,
      text: (doc?.body?.innerText ?? "").slice(0, 80),
    }, "*");
  });
  document.body.append(app);
}

addEventListener("message", (event) => {
  if (event.origin === location.origin && event.data?.type === "websocket" && bridge) {
    bridge.postMessage(event.data, event.ports);
    return;
  }
  if (event.source !== parent || event.data?.type !== "kakurai-bridge" || bridge) return;
  bridge = event.ports[0];
  start().catch((error) => console.error(`KAKURAI bridge: ${error}`));
});
