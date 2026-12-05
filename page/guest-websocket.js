// WebSocket client (RFC 6455) over a raw guest TCP stream from vm.connect: the embedding page's
// end of the WebSocket shim on a guest port's preview origin. Speaks to the shim over a
// MessagePort: in "send" and "close"; out "open", "message", "close".
// No extensions are offered, so frames are never compressed.

const OPCODE = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa };
const CLOSE_ABNORMAL = 1006;
const HANDSHAKE_LIMIT = 64 * 1024;
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

function base64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

async function acceptKey(key) {
  const guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  const digest = await crypto.subtle.digest("SHA-1", encoder.encode(key + guid));
  return base64(new Uint8Array(digest));
}

/** One masked client frame. */
export function encodeFrame(opcode, payload) {
  const length = payload.length;
  const lengthBytes = length < 126 ? 0 : length < 65536 ? 2 : 8;
  const frame = new Uint8Array(2 + lengthBytes + 4 + length);
  frame[0] = 0x80 | opcode;
  if (lengthBytes === 0) frame[1] = 0x80 | length;
  else if (lengthBytes === 2) {
    frame[1] = 0x80 | 126;
    new DataView(frame.buffer).setUint16(2, length);
  } else {
    frame[1] = 0x80 | 127;
    new DataView(frame.buffer).setBigUint64(2, BigInt(length));
  }
  const maskAt = 2 + lengthBytes;
  const mask = crypto.getRandomValues(new Uint8Array(4));
  frame.set(mask, maskAt);
  for (let i = 0; i < length; i++) frame[maskAt + 4 + i] = payload[i] ^ mask[i & 3];
  return frame;
}

/** Splits server frames out of a byte stream; next() returns null until a whole frame is there. */
export class FrameReader {
  #buffer = new Uint8Array(0);

  push(chunk) {
    this.#buffer = concat(this.#buffer, chunk);
  }

  next() {
    const b = this.#buffer;
    if (b.length < 2) return null;
    let length = b[1] & 0x7f;
    let at = 2;
    if (length === 126) {
      if (b.length < 4) return null;
      length = new DataView(b.buffer, b.byteOffset).getUint16(2);
      at = 4;
    } else if (length === 127) {
      if (b.length < 10) return null;
      length = Number(new DataView(b.buffer, b.byteOffset).getBigUint64(2));
      at = 10;
    }
    if (length > MAX_MESSAGE_BYTES) throw new Error(`frame of ${length} bytes`);
    const masked = (b[1] & 0x80) !== 0;
    const mask = masked ? b.subarray(at, at + 4) : null;
    if (masked) at += 4;
    if (b.length < at + length) return null;
    const payload = b.slice(at, at + length);
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    this.#buffer = b.slice(at + length);
    return { fin: (b[0] & 0x80) !== 0, opcode: b[0] & 0x0f, payload };
  }
}

function handshakeRequest(port, path, key, protocols) {
  const lines = [
    `GET ${path} HTTP/1.1`,
    `Host: localhost:${port}`,
    `Origin: http://localhost:${port}`,
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Key: ${key}`,
    "Sec-WebSocket-Version: 13",
  ];
  if (protocols.length) lines.push(`Sec-WebSocket-Protocol: ${protocols.join(", ")}`);
  return encoder.encode(`${lines.join("\r\n")}\r\n\r\n`);
}

// Reads the HTTP response head; returns its headers and the bytes after it.
async function readHandshake(reader) {
  let bytes = new Uint8Array(0);
  for (;;) {
    const text = decoder.decode(bytes);
    const end = text.indexOf("\r\n\r\n");
    if (end >= 0) {
      const head = text.slice(0, end).split("\r\n");
      const status = Number(head[0].split(" ")[1]);
      const headers = new Map(head.slice(1).map((line) => {
        const colon = line.indexOf(":");
        return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
      }));
      return { status, headers, rest: bytes.slice(encoder.encode(text.slice(0, end + 4)).length) };
    }
    if (bytes.length > HANDSHAKE_LIMIT) throw new Error("handshake response too long");
    const { value, done } = await reader.read();
    if (done) throw new Error("connection closed during the handshake");
    bytes = concat(bytes, value);
  }
}

/**
 * Connects guest port `port` at `path` as a WebSocket and relays it to `channel` until either side
 * closes. Never throws: failures end in a "close" message with code 1006.
 */
export async function relayWebSocket(vm, port, path, protocols, channel) {
  let socket = null;
  let closed = false;
  const finish = (code, reason) => {
    if (closed) return;
    closed = true;
    channel.postMessage({ type: "close", code, reason, wasClean: code !== CLOSE_ABNORMAL });
    channel.close();
    socket?.close().catch(() => {});
  };
  try {
    socket = await vm.connect(port);
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    const key = base64(crypto.getRandomValues(new Uint8Array(16)));
    await writer.write(handshakeRequest(port, path, key, protocols));
    const { status, headers, rest } = await readHandshake(reader);
    if (status !== 101 || headers.get("sec-websocket-accept") !== await acceptKey(key)) {
      throw new Error(`handshake answered ${status}`);
    }
    channel.postMessage({ type: "open", protocol: headers.get("sec-websocket-protocol") ?? "" });

    let sending = Promise.resolve();
    const send = (opcode, payload) => {
      sending = sending.then(() => writer.write(encodeFrame(opcode, payload))).catch(() => {});
      return sending;
    };
    channel.onmessage = ({ data }) => {
      if (data.type === "send") {
        const text = typeof data.data === "string";
        send(text ? OPCODE.text : OPCODE.binary, text ? encoder.encode(data.data) : new Uint8Array(data.data));
      } else if (data.type === "close") {
        const payload = new Uint8Array(2 + encoder.encode(data.reason ?? "").length);
        new DataView(payload.buffer).setUint16(0, data.code ?? 1000);
        payload.set(encoder.encode(data.reason ?? ""), 2);
        send(OPCODE.close, payload).then(() => finish(data.code ?? 1000, data.reason ?? ""));
      }
    };

    const frames = new FrameReader();
    frames.push(rest);
    let message = null;
    for (;;) {
      for (let frame = frames.next(); frame; frame = frames.next()) {
        if (frame.opcode === OPCODE.ping) send(OPCODE.pong, frame.payload);
        else if (frame.opcode === OPCODE.close) {
          const view = new DataView(frame.payload.buffer);
          const code = frame.payload.length >= 2 ? view.getUint16(0) : 1005;
          await send(OPCODE.close, frame.payload.slice(0, 2));
          finish(code, decoder.decode(frame.payload.slice(2)));
          return;
        } else if (frame.opcode !== OPCODE.pong) {
          if (frame.opcode !== OPCODE.continuation) message = { opcode: frame.opcode, parts: [] };
          if (!message) throw new Error("continuation without a message");
          message.parts.push(frame.payload);
          if (frame.fin) {
            const bytes = message.parts.reduce(concat, new Uint8Array(0));
            if (message.opcode === OPCODE.text) {
              channel.postMessage({ type: "message", data: decoder.decode(bytes) });
            } else {
              channel.postMessage({ type: "message", data: bytes.buffer }, [bytes.buffer]);
            }
            message = null;
          }
        }
      }
      const { value, done } = await reader.read();
      if (done) break;
      frames.push(value);
    }
    finish(CLOSE_ABNORMAL, "the guest closed the connection");
  } catch (error) {
    finish(CLOSE_ABNORMAL, String(error?.message ?? error));
  }
}
