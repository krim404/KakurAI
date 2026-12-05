// Smoke test of an installed KakurAI program (.github/workflows/desktop.yml): starts it without a
// browser, then checks the page (or the download progress page before it), its settings and that
// the relay refuses an upgrade without a login token, and stops it.
//
//   node app/smoke.mjs <program> [args...]
import { spawn } from "node:child_process";
import net from "node:net";

const ORIGIN = "http://127.0.0.1:8080";
const START_TIMEOUT_MS = 120_000;
const [cmd, ...args] = process.argv.slice(2);
if (!cmd) throw new Error("usage: node app/smoke.mjs <program> [args...]");

const child = spawn(cmd, args, {
  env: { ...process.env, KAKURAI_NO_BROWSER: "1", APPIMAGE_EXTRACT_AND_RUN: "1" },
  stdio: ["ignore", "inherit", "inherit"],
  detached: process.platform !== "win32",
});
const stop = () => {
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
    else process.kill(-child.pid, "SIGTERM");
  } catch { /* already gone */ }
};

/** The status line of a WebSocket upgrade to /wisp/ without a token. */
function wispStatus() {
  return new Promise((resolve, reject) => {
    const s = net.connect(8080, "127.0.0.1", () => s.write(
      "GET /wisp/ HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"));
    s.once("data", (d) => { resolve(String(d).split("\r\n")[0]); s.destroy(); });
    s.once("error", reject);
  });
}

async function main() {
  const deadline = Date.now() + START_TIMEOUT_MS;
  let settings;
  for (;;) {
    try {
      settings = await (await fetch(`${ORIGIN}/kakurai.json`)).json();
      break;
    } catch {
      if (Date.now() > deadline || child.exitCode !== null) throw new Error("the program did not answer on 127.0.0.1:8080");
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  if (!settings.oidc?.issuer) throw new Error(`no login configured: ${JSON.stringify(settings)}`);
  // Until the guest image is downloaded, / is the progress page; afterwards the isolated page.
  const page = await fetch(`${ORIGIN}/`);
  const body = await page.text();
  const isolated = page.headers.get("cross-origin-embedder-policy") === "require-corp";
  if (page.status !== 200 || !(isolated || body.includes("<progress"))) {
    throw new Error(`page: ${page.status}, COEP ${page.headers.get("cross-origin-embedder-policy")}`);
  }
  const wisp = await wispStatus();
  if (!wisp.includes(" 401 ")) throw new Error(`relay without a token: ${wisp}`);
  console.log("smoke: page, settings and relay gate ok");
}

main().then(() => { stop(); process.exit(0); }, (e) => { console.error(`smoke: ${e.message}`); stop(); process.exit(1); });
