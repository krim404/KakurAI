// KakurAI on this computer: the page server (web/, the Nitro build) and the Wisp relay (relay/) in
// one Node process, behind one loopback origin (http://127.0.0.1:KAKURAI_LOCAL_PORT, /wisp/ to the
// relay), then the browser opens it. The guest image comes from the GitLab artifact and is kept in
// the cache directory (KAKURAI_GUEST_CACHE, desktop/web/server/artifact.ts).
//
// Settings, later ones winning: kakurai.default.env next to this file, kakurai.env in the profile
// directory, kakurai.env in the program directory (KAKURAI_PROGRAM_DIR, else the parent of this
// file's directory), the environment. A first start copies the defaults into the profile's
// kakurai.env to edit.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS = path.join(APP_DIR, "kakurai.default.env");
const CONFIG_NAME = "kakurai.env";
const LOOPBACK = "127.0.0.1";
const WISP_PATH = "/wisp/";

/** KEY=VALUE lines of an env file (# comments, blank lines); {} when there is none. */
function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

/** The per-user directories for settings and the image cache. */
function userDirs() {
  const home = os.homedir();
  if (process.platform === "win32") {
    return {
      config: path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "KakurAI"),
      cache: path.join(process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "KakurAI"),
    };
  }
  if (process.platform === "darwin") {
    return {
      config: path.join(home, "Library", "Application Support", "KakurAI"),
      cache: path.join(home, "Library", "Caches", "KakurAI"),
    };
  }
  return {
    config: path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "kakurai"),
    cache: path.join(process.env.XDG_CACHE_HOME ?? path.join(home, ".cache"), "kakurai"),
  };
}

/** A free loopback port. */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once("error", reject).listen(0, LOOPBACK, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Resolves once something accepts connections on `port` (the page server starts listening on import). */
async function listening(port) {
  for (;;) {
    const ok = await new Promise((r) => net.connect(port, LOOPBACK).once("connect", function () { this.end(); r(true); }).once("error", () => r(false)));
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => console.log(`Open ${url} in a Chromium-based browser.`)).unref();
}

/** The front server: HTTP to the page server, WebSocket upgrades on /wisp/ to the relay. */
function frontServer(pagePort, relayPort) {
  const server = http.createServer((req, res) => {
    const up = http.request({ host: LOOPBACK, port: pagePort, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on("upgrade", (req, socket, head) => {
    const port = new URL(req.url ?? "/", "http://x").pathname === WISP_PATH ? relayPort : pagePort;
    const up = net.connect(port, LOOPBACK, () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return server;
}

const GUEST_POLL_MS = 5000;

/** Starts the guest image's download at once (the page server's /healthz/guest) and reports when it is complete. */
async function watchGuestImage(pagePort) {
  let said = false;
  for (;;) {
    try {
      const r = await fetch(`http://${LOOPBACK}:${pagePort}/healthz/guest`);
      if (r.ok) { console.log("KakurAI: the guest image is on this computer."); return; }
      if (!said) { console.log("KakurAI: downloading the guest image (about 4 GB, once per version); the system starts meanwhile."); said = true; }
    } catch { /* the page server starts */ }
    await new Promise((r) => setTimeout(r, GUEST_POLL_MS));
  }
}

async function main() {
  const dirs = userDirs();
  const profileConfig = path.join(dirs.config, CONFIG_NAME);
  if (!existsSync(profileConfig) && existsSync(DEFAULTS)) {
    mkdirSync(dirs.config, { recursive: true });
    copyFileSync(DEFAULTS, profileConfig);
  }
  const programDir = process.env.KAKURAI_PROGRAM_DIR || path.dirname(APP_DIR);
  const settings = { ...readEnvFile(DEFAULTS), ...readEnvFile(profileConfig), ...readEnvFile(path.join(programDir, CONFIG_NAME)) };
  for (const [k, v] of Object.entries(settings)) if (process.env[k] === undefined) process.env[k] = v;

  const frontPort = Number(process.env.KAKURAI_LOCAL_PORT || 8080);
  const origin = `http://${LOOPBACK}:${frontPort}`;
  const [pagePort, relayPort] = [await freePort(), await freePort()];

  Object.assign(process.env, {
    PORT: String(pagePort),
    HOST: LOOPBACK,
    KAKURAI_GUEST_CACHE: process.env.KAKURAI_GUEST_CACHE || dirs.cache,
    KAKURAI_HOST: LOOPBACK,
    KAKURAI_PORT: String(relayPort),
    KAKURAI_ORIGIN: origin,
    KAKURAI_PAGE_ORIGIN: origin,
  });
  await import(pathToFileURL(path.join(APP_DIR, "relay", "serve.mjs")).href);
  await import(pathToFileURL(path.join(APP_DIR, "web", "server", "index.mjs")).href);
  await listening(pagePort);

  watchGuestImage(pagePort);
  frontServer(pagePort, relayPort).listen(frontPort, LOOPBACK, () => {
    console.log(`KakurAI: ${origin} (settings: ${profileConfig}; image cache: ${process.env.KAKURAI_GUEST_CACHE})`);
    console.log("Close this window to stop KakurAI.");
    if (process.env.KAKURAI_NO_BROWSER !== "1") openBrowser(origin);
  }).on("error", (e) => {
    console.error(`KakurAI: port ${frontPort} is taken (${e.message}); set KAKURAI_LOCAL_PORT in ${profileConfig}.`);
    process.exit(1);
  });
}

main().catch((e) => {
  console.error(`KakurAI: ${e.stack ?? e}`);
  process.exit(1);
});
