// KakurAI server behind the desktop page (desktop/web, whose dev server proxies /wisp/ here): the
// Wisp relay on /wisp/. Hosts matching the preview origin template (one origin per guest port) get
// only the guest web bridge (page/preview/). With KAKURAI_OIDC_ISSUER and KAKURAI_OIDC_CLIENT_ID set,
// an upgrade needs an access token of that client (oidc-token.mjs); without them the relay listens
// only on a loopback address, unless KAKURAI_RELAY_OPEN=1. KAKURAI_RELAY_PORTS limits the target
// ports.
import { createReadStream, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logging, server as wisp } from "@mercuryworkshop/wisp-js/server";
import { protocolToken, tokenVerifier } from "./oidc-token.mjs";

const HOST = process.env.KAKURAI_HOST ?? "127.0.0.1";
const PORT = Number(process.env.KAKURAI_PORT ?? 8077);
const MAIN_ORIGIN = process.env.KAKURAI_ORIGIN ?? `http://${HOST}:${PORT}`;
// The desktop page's origin, the only one that may frame the guest web bridge.
const PAGE_ORIGIN = process.env.KAKURAI_PAGE_ORIGIN ?? `http://${HOST}:8080`;
// Origin of a guest port's web UI; "{port}" stands for the guest port.
const PREVIEW_ORIGIN = process.env.KAKURAI_PREVIEW_ORIGIN ?? `http://p{port}.localhost:${PORT}`;
const OIDC_ISSUER = process.env.KAKURAI_OIDC_ISSUER ?? "";
const OIDC_CLIENT_ID = process.env.KAKURAI_OIDC_CLIENT_ID ?? "";
const RELAY_PORTS = (process.env.KAKURAI_RELAY_PORTS ?? "").split(",").map((p) => p.trim()).filter(Boolean).map(Number);
const tokenValid = OIDC_ISSUER && OIDC_CLIENT_ID ? tokenVerifier({ issuer: OIDC_ISSUER, clientId: OIDC_CLIENT_ID }) : null;
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|localhost)$/;
if (!tokenValid && !LOOPBACK.test(HOST) && process.env.KAKURAI_RELAY_OPEN !== "1") {
  console.error(`kakurai: relay on ${HOST} without a login (KAKURAI_OIDC_ISSUER, KAKURAI_OIDC_CLIENT_ID) would be an open proxy; set them, or KAKURAI_RELAY_OPEN=1`);
  process.exit(1);
}
const PAGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_DIR = path.join(PAGE_DIR, "preview");
const PREVIEW_PREFIX = "/__kakurai/";
const PREVIEW_FILES = new Set(["frame.html", "frame.js", "sw.js", "ws-shim.js"]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
};

const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const PREVIEW_HEADERS = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Content-Security-Policy": `frame-ancestors ${PAGE_ORIGIN}`,
  "Service-Worker-Allowed": "/",
  "Cache-Control": "no-store",
};

// Matches the Host header of a preview origin.
const PREVIEW_HOST = new RegExp(`^${escapeRegex(new URL(PREVIEW_ORIGIN.replace("{port}", "0")).host)
  .replace(/^p0\\./, "p\\d{1,5}\\.")}$`);

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Every public and private target on every port (or RELAY_PORTS); the host's loopback stays closed.
// The page's firewall (desktop/web/src/kakurai/firewall.ts) asks the user for each new target.
// Wisp v1, which the SDK's client speaks: wisp-js answers v2 to any upgrade with a subprotocol, and
// the login's token travels in one.
function configureRelay() {
  Object.assign(wisp.options, {
    wisp_version: 1,
    hostname_whitelist: null,
    port_whitelist: RELAY_PORTS.length ? RELAY_PORTS : null,
    allow_direct_ip: true,
    allow_private_ips: true,
    allow_loopback_ips: false,
    allow_udp_streams: false,
  });
  logging.set_level(logging.INFO);
}

function localPath(req) {
  return new URL(req.url, `http://${HOST}`).pathname;
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match) return null;
  let start = match[1] === "" ? size - Number(match[2]) : Number(match[1]);
  let end = match[1] === "" || match[2] === "" ? size - 1 : Number(match[2]);
  end = Math.min(end, size - 1);
  return start >= 0 && start <= end ? { start, end } : "invalid";
}

function previewFile(req) {
  const { pathname } = new URL(req.url, `http://${HOST}`);
  const name = pathname.startsWith(PREVIEW_PREFIX) ? pathname.slice(PREVIEW_PREFIX.length) : "";
  return PREVIEW_FILES.has(name) ? path.join(PREVIEW_DIR, name) : null;
}

function handle(req, res) {
  const host = req.headers.host ?? "";
  if (PREVIEW_HOST.test(host)) {
    sendFile(req, res, previewFile(req), PREVIEW_HEADERS);
    return;
  }
  if (host !== new URL(MAIN_ORIGIN).host) {
    res.writeHead(404, ISOLATION_HEADERS).end("not found");
    return;
  }
  res.writeHead(404, ISOLATION_HEADERS).end("not found");
}

function sendFile(req, res, file, baseHeaders) {
  let stat;
  try {
    stat = file && statSync(file);
  } catch {
    stat = null;
  }
  if (!stat?.isFile()) {
    res.writeHead(404, baseHeaders).end("not found");
    return;
  }
  const headers = {
    ...baseHeaders,
    "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
  };
  const range = req.headers.range ? parseRange(req.headers.range, stat.size) : null;
  if (range === "invalid") {
    res.writeHead(416, { ...headers, "Content-Range": `bytes */${stat.size}` }).end();
    return;
  }
  if (range) {
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
      "Content-Length": range.end - range.start + 1,
    });
    createReadStream(file, range).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
}

configureRelay();
const httpServer = http.createServer(handle);
httpServer.on("upgrade", async (req, socket, head) => {
  if (req.headers.host !== new URL(MAIN_ORIGIN).host || localPath(req) !== "/wisp/") {
    socket.destroy();
    return;
  }
  if (tokenValid && !(await tokenValid(protocolToken(req.headers["sec-websocket-protocol"])))) {
    socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    return;
  }
  wisp.routeRequest(req, socket, head);
});
httpServer.listen(PORT, HOST, () => {
  const gate = tokenValid ? `login of ${OIDC_CLIENT_ID} at ${OIDC_ISSUER}` : "no login";
  const ports = RELAY_PORTS.length ? RELAY_PORTS.join(",") : "all";
  console.log(`kakurai: relay ws://${HOST}:${PORT}/wisp/ (no loopback, ports ${ports}, ${gate}), guest web on ${PREVIEW_ORIGIN}`);
});
