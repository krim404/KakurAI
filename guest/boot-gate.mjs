// Boot gate of the guest image: boots kakurai.erofs under unkernel's Node host without network and
// checks that it starts as the page needs it. The console user's login shell, node and pi, then the
// Hermes app as the page runs it (desktop/web/src/apps/gui/hermes-web.ts, its commands imported, not
// copied): the gateway's Webapp through the user's forwarder, a launch link from the app's link
// command, redeemed through the forwarder, and the page's prewarm command. Exits 1 on a failed check;
// the report (also on stdout) goes to REPORT.
//
//   node guest/boot-gate.mjs IMAGE REPORT
//
// UNKERNEL_CLI: unkernel's cli.mjs (default: page/node_modules/unkernel/dist/cli.mjs).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HERMES_PREWARM, WEBAPP_PORT } from "../desktop/web/src/apps/gui/hermes.ts";
import hermesWeb, { FORWARD_PORT } from "../desktop/web/src/apps/gui/hermes-web.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = process.env.UNKERNEL_CLI ?? path.join(ROOT, "page/node_modules/unkernel/dist/cli.mjs");
/** The guest's console takes input this many seconds after the kernel starts. */
const INPUT_DELAY_S = 5;
/** Hermes' gateway starts in minutes under emulation; the app's Webapp must answer within this. */
const WEBAPP_LIMIT_S = 900;
/** The whole boot, in s: unkernel stops the guest after it. */
const BOOT_LIMIT_S = 1500;
const GUEST_MEM_MIB = 3072;
const GUEST_DIR = "/mnt/gate";
const PASSED = "GATE-PASSED";

const [image, report] = process.argv.slice(2);
if (!image || !report) throw new Error("usage: node guest/boot-gate.mjs IMAGE REPORT");

// The checks, as the console user (uid 1000) in its login shell's environment.
const GATE_SH = `
set -u
fail() { echo "FAIL $1"; exit 1; }
pass() { echo "PASS $1"; }
warn() { echo "WARN $1"; }
echo "image $(cat /usr/lib/kw-image)"
[ "$(id -u)" = 1000 ] || fail "the console runs as $(id -un), not the guest user"
pass "console user $(id -un)"
command -v socat >/dev/null || fail "socat is missing"
[ -n "\${JITI_EXTENSIONS:-}" ] || fail "JITI_EXTENSIONS is not set in the login environment"
node -e 0 || fail "node does not run"
pi --version >/dev/null 2>&1 </dev/null || fail "pi --version"
pass "node, pi"
[ ! -e "$HOME/.hermes/webapp/session-token" ] || fail "the image ships a Webapp session token"
[ ! -e "$HOME/.hermes/auth.json" ] || fail "the image ships Hermes credentials"
grep -qF 'https://llm.zad-giessen.de/v1' "$HOME/.hermes/config.yaml" || warn "the image's Hermes config has no model preset"
sh ${GUEST_DIR}/app.sh >/tmp/hermes-app.log 2>&1 &
app=$!
t=0
until curl -fs -o /dev/null http://127.0.0.1:${FORWARD_PORT}/; do
  kill -0 "$app" 2>/dev/null || { tail -20 /tmp/hermes-app.log; fail "the Hermes app command exited"; }
  [ "$t" -lt ${WEBAPP_LIMIT_S} ] || { tail -20 /tmp/hermes-app.log; fail "no Webapp on ${FORWARD_PORT} after ${WEBAPP_LIMIT_S} s"; }
  sleep 2
  t=$((t + 2))
done
pass "Webapp through the forwarder after $t s"
asset=$(curl -fs http://127.0.0.1:${WEBAPP_PORT}/ | grep -o '/assets/[^"]*[.]js' | head -1)
[ -n "$asset" ] || fail "the Webapp's index names no script"
curl -fsI "http://127.0.0.1:${WEBAPP_PORT}$asset" | grep -qi '^cache-control:.*immutable' || warn "the Webapp's assets are not immutable: the preview cache keeps none"
link=$(sh ${GUEST_DIR}/link.sh) || fail "the app's launch link command"
ticket=$(printf '%s' "$link" | grep -o '/webapp/launch#ticket=[A-Za-z0-9_-]*' | tail -1 | sed 's/.*ticket=//')
[ -n "$ticket" ] || fail "no launch ticket in: $link"
session=$(curl -fs -X POST -H "X-Hermes-Window-Ticket: $ticket" -H "Origin: http://127.0.0.1:${FORWARD_PORT}" http://127.0.0.1:${FORWARD_PORT}/webapp/window-session) || fail "the gateway refused the launch ticket through the forwarder"
printf '%s' "$session" | grep -q '"token"' || fail "no Webapp session for the ticket: $session"
pass "launch link redeemed through the forwarder"
sh ${GUEST_DIR}/prewarm.sh || fail "the prewarm command"
pass "prewarm command"
echo ${PASSED}
`;

const dir = mkdtempSync(path.join(tmpdir(), "kakurai-gate-"));
try {
	writeFileSync(path.join(dir, "gate.sh"), GATE_SH);
	writeFileSync(path.join(dir, "app.sh"), hermesWeb.commands.join("\n"));
	writeFileSync(path.join(dir, "link.sh"), hermesWeb.portPath);
	writeFileSync(path.join(dir, "prewarm.sh"), HERMES_PREWARM);
	const input = `{${INPUT_DELAY_S}}sh ${GUEST_DIR}/gate.sh >${GUEST_DIR}/report.txt 2>&1; sudo poweroff -f\\n`;
	const run = spawnSync(process.execPath, [CLI, "--distro", image, "--data", path.join(dir, "data.img"),
		"--mem", String(GUEST_MEM_MIB), "--no-net", "--timeout", String(BOOT_LIMIT_S),
		"--mount", `${dir}:${GUEST_DIR}`, "--input", input], { encoding: "utf8", maxBuffer: 64 << 20 });
	let text = "";
	try {
		text = readFileSync(path.join(dir, "report.txt"), "utf8");
	} catch {
		text = `no report: the guest did not run the gate (unkernel exit ${run.status})\n${(run.stdout + run.stderr).slice(-4000)}`;
	}
	writeFileSync(report, text);
	process.stdout.write(text);
	if (!text.includes(PASSED)) {
		process.stdout.write(`\nboot gate failed; the guest's console:\n${(run.stdout + run.stderr).slice(-4000)}\n`);
		process.exit(1);
	}
} finally {
	rmSync(dir, { recursive: true, force: true });
}
