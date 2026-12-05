// KakurAI on this computer: the page server (web/, the Nitro build) and the Wisp relay (relay/) in
// one Node process, behind one loopback origin (http://127.0.0.1:KAKURAI_LOCAL_PORT, /wisp/ to the
// relay), then the browser opens it. The guest image comes from the GitLab artifact and is kept in
// the cache directory (KAKURAI_GUEST_CACHE, desktop/web/server/artifact.ts).
//
// Settings, later ones winning: kakurai.default.env next to this file, kakurai.env in the profile
// directory, kakurai.env in the program directory (KAKURAI_PROGRAM_DIR, else the parent of this
// file's directory), the environment. A first start copies the defaults into the profile's
// kakurai.env to edit.
import { spawn, spawnSync } from "node:child_process";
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

/**
 * The front server: HTTP to the page server, WebSocket upgrades on /wisp/ to the relay; until the
 * guest image is on disk, the progress page instead of the page and no /distros/ (the guest would
 * read what is not downloaded yet).
 */
function frontServer(pagePort, relayPort) {
  const server = http.createServer((req, res) => {
    if (!guest.ready) {
      const p = new URL(req.url ?? "/", "http://x").pathname;
      if (p === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(progressPage());
        return;
      }
      if (p.startsWith("/distros/")) {
        res.writeHead(503, { "retry-after": "3" }).end();
        return;
      }
    }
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

const GUEST_POLL_MS = 2000;
const MB = 1024 * 1024;

/** The guest image's state on this computer (the page server's /healthz/guest). */
const guest = { ready: false, written: 0, size: 0 };

/** Starts the guest image's download at once and follows it until a complete copy is on disk. */
async function watchGuestImage(pagePort) {
  let said = false;
  for (;;) {
    try {
      const r = await fetch(`http://${LOOPBACK}:${pagePort}/healthz/guest`);
      Object.assign(guest, await r.json());
      if (guest.ready) { console.log("KakurAI: the guest image is on this computer."); return; }
      if (!said) { console.log("KakurAI: downloading the guest image (about 4 GB, once per version)."); said = true; }
    } catch { /* the page server starts */ }
    await new Promise((r) => setTimeout(r, GUEST_POLL_MS));
  }
}

/** The page the browser shows until the guest image is on disk: its progress, reloading itself. */
function progressPage() {
  const pct = guest.size ? Math.floor((guest.written / guest.size) * 100) : 0;
  const mb = (n) => (n / MB).toFixed(0);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3">
<title>KakurAI – Download</title><style>body{font-family:system-ui,sans-serif;background:#0b1020;color:#eef1ff;display:grid;place-items:center;height:100vh;margin:0}
main{width:min(28rem,90vw)}progress{width:100%;height:1rem}p{color:#9aa3c7}</style></head>
<body><main><h1>KakurAI</h1><p>Das System wird beim ersten Start einmal heruntergeladen (pro Version, etwa 4 GB). Danach startet es von selbst.</p>
<progress max="100" value="${pct}"></progress><p>${pct} % · ${mb(guest.written)} von ${mb(guest.size)} MB</p></main></body></html>`;
}

/** Tells the user about a failure: on the console and, the program having no window, in a dialog. */
function showError(msg) {
  console.error(`KakurAI: ${msg}`);
  const quiet = { stdio: "ignore", timeout: 120_000 };
  if (process.platform === "darwin") {
    spawnSync("osascript", ["-e", `display alert "KakurAI" message ${JSON.stringify(msg)} as critical`], quiet);
  } else if (process.platform === "win32") {
    const text = msg.replace(/'/g, "''");
    spawnSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${text}', 'KakurAI') | Out-Null`], quiet);
  } else if (spawnSync("zenity", ["--error", "--title=KakurAI", `--text=${msg}`], quiet).error) {
    spawnSync("notify-send", ["KakurAI", msg], quiet);
  }
}

/** Whether `origin` answers as a KakurAI page (its /kakurai.json). */
async function isKakurai(origin) {
  try {
    const r = await fetch(`${origin}/kakurai.json`);
    return r.ok && "oidc" in (await r.json());
  } catch {
    return false;
  }
}

/** Whether something listens on `port` of the loopback address. */
function portTaken(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once("error", () => resolve(true)).listen(port, LOOPBACK, () => s.close(() => resolve(false)));
  });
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
  if (await portTaken(frontPort)) {
    if (await isKakurai(origin)) {
      console.log(`KakurAI already runs on ${origin}.`);
      if (process.env.KAKURAI_NO_BROWSER !== "1") openBrowser(origin);
      return;
    }
    showError(`Port ${frontPort} is taken by another program. Close it, or set KAKURAI_LOCAL_PORT in ${profileConfig}.`);
    process.exit(1);
  }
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
    showError(`Port ${frontPort} could not be used (${e.message}). Set KAKURAI_LOCAL_PORT in ${profileConfig}.`);
    process.exit(1);
  });
}

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));

main().catch((e) => {
  showError(`KakurAI could not start: ${e.message ?? e}`);
  process.exit(1);
});
