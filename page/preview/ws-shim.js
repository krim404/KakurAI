// Replaces WebSocket in guest pages on a preview origin. Sockets to this origin go through the
// bridge frame to the embedding page, which opens them to the guest over vsock; sockets to any
// other origin keep the browser's WebSocket.
(() => {
  const NativeWebSocket = globalThis.WebSocket;
  const BRIDGE_PATH = "/__kakurai/frame.html";
  const STATES = { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };

  // The nearest same-origin ancestor that is the bridge frame.
  function bridgeWindow() {
    for (let w = window.parent; ; w = w.parent) {
      try {
        if (w.location.pathname === BRIDGE_PATH) return w;
      } catch {
        return null;
      }
      if (w === w.parent) return null;
    }
  }

  class GuestWebSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    #port;
    #queue = Promise.resolve();
    readyState = STATES.CONNECTING;
    protocol = "";
    extensions = "";
    bufferedAmount = 0;
    binaryType = "blob";
    onopen = null;
    onmessage = null;
    onerror = null;
    onclose = null;

    constructor(url, protocols = []) {
      super();
      const target = new URL(url, location.href);
      this.url = target.href;
      const { port1, port2 } = new MessageChannel();
      this.#port = port1;
      port1.onmessage = ({ data }) => this.#receive(data);
      bridgeWindow().postMessage({
        type: "websocket",
        path: target.pathname + target.search,
        protocols: typeof protocols === "string" ? [protocols] : [...protocols],
      }, location.origin, [port2]);
    }

    #emit(event) {
      const handler = this[`on${event.type}`];
      if (typeof handler === "function") handler.call(this, event);
      this.dispatchEvent(event);
    }

    #receive(data) {
      if (data.type === "open") {
        this.readyState = STATES.OPEN;
        this.protocol = data.protocol;
        this.#emit(new Event("open"));
      } else if (data.type === "message") {
        const payload = typeof data.data === "string" || this.binaryType === "arraybuffer"
          ? data.data : new Blob([data.data]);
        this.#emit(new MessageEvent("message", { data: payload, origin: location.origin }));
      } else if (data.type === "close") {
        if (!data.wasClean) this.#emit(new Event("error"));
        this.readyState = STATES.CLOSED;
        this.#emit(new CloseEvent("close", { code: data.code, reason: data.reason, wasClean: data.wasClean }));
        this.#port.close();
      }
    }

    send(data) {
      if (this.readyState === STATES.CONNECTING) throw new DOMException("still connecting", "InvalidStateError");
      if (this.readyState !== STATES.OPEN) return;
      this.#queue = this.#queue.then(async () => {
        if (typeof data === "string") this.#port.postMessage({ type: "send", data });
        else {
          const buffer = data instanceof Blob ? await data.arrayBuffer()
            : ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
              : data.slice(0);
          this.#port.postMessage({ type: "send", data: buffer }, [buffer]);
        }
      });
    }

    close(code = 1000, reason = "") {
      if (this.readyState >= STATES.CLOSING) return;
      this.readyState = STATES.CLOSING;
      this.#queue = this.#queue.then(() => this.#port.postMessage({ type: "close", code, reason }));
    }
  }

  globalThis.WebSocket = new Proxy(NativeWebSocket, {
    construct(target, args) {
      const url = new URL(args[0], location.href);
      const sameOrigin = url.host === location.host;
      return sameOrigin && bridgeWindow() ? new GuestWebSocket(...args) : Reflect.construct(target, args);
    },
  });
})();
