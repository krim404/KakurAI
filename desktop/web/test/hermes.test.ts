// Unit test for the Hermes apps' guest commands (src/apps/gui/hermes.ts) without a guest: each runs
// in sh with stand-ins for hermes, curl, socat, nice and awk (the guest's memory) that log their
// arguments, the Webapp up or down as each case sets it.
//
//   node --test web/test/hermes.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HERMES_GATEWAY, HERMES_LAUNCH_LINK, HERMES_PREWARM } from "../src/apps/gui/hermes.ts";

const LINK = "http://127.0.0.1:9120/webapp/launch#ticket=Cu6oHrui1AoT8D5Km6oV-cBuj3nDVvNvuRFr9Nk4NFM";

interface Guest {
	/** The Webapp answers curl. */
	serving?: boolean;
	/** The Webapp answers once `hermes gateway ensure` ran. */
	servingAfterEnsure?: boolean;
	/** What the control socket answers (socat's output). */
	socket?: string;
	/** ~/.hermes/webapp/session-token exists. */
	token?: boolean;
	/** The guest's MemTotal in KiB (default 4 GiB). */
	memKiB?: number;
}

/** Runs `command` in sh with the stand-ins; its output and the stand-ins' calls, one per line. */
function run(command: string, guest: Guest): { out: string; calls: string[] } {
	const dir = mkdtempSync(path.join(tmpdir(), "hermes-test-"));
	try {
		const bin = path.join(dir, "bin");
		const home = path.join(dir, "home");
		mkdirSync(bin);
		mkdirSync(path.join(home, ".hermes", "webapp"), { recursive: true });
		if (guest.token) writeFileSync(path.join(home, ".hermes", "webapp", "session-token"), "x");
		const log = path.join(dir, "calls");
		const up = path.join(dir, "up");
		if (guest.serving) writeFileSync(up, "");
		const stub = (name: string, body: string) => {
			writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >>"${log}"\n${body}\n`);
			chmodSync(path.join(bin, name), 0o755);
		};
		stub("curl", `[ -e "${up}" ]`);
		stub("hermes", [
			`case "$*" in`,
			`  "gateway ensure"*) ${guest.servingAfterEnsure ? `: >"${up}"` : ":"} ;;`,
			`  "webapp --no-open"*) echo "Open the Webapp with this one-use link (valid for 60 seconds):"; echo "  ${LINK}" ;;`,
			`esac`,
		].join("\n"));
		stub("socat", `cat >/dev/null; printf '%s\\n' '${guest.socket ?? ""}'`);
		stub("nice", `shift 2; exec "$@"`);
		stub("awk", `echo ${guest.memKiB ?? 4 * 1024 * 1024}`);
		const out = execFileSync("/bin/sh", ["-c", command], {
			encoding: "utf8",
			env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home },
		});
		const calls = (() => { try { return readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } })();
		return { out, calls };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const hermesCalls = (calls: string[]) => calls.filter((c) => c.startsWith("hermes "));

test("gateway: no Python when the Webapp serves already", () => {
	assert.deepEqual(hermesCalls(run(HERMES_GATEWAY, { serving: true }).calls), []);
});

test("gateway: ensures it once when the Webapp is down", () => {
	const { calls } = run(HERMES_GATEWAY, { servingAfterEnsure: true });
	const [ensure, ...rest] = hermesCalls(calls);
	assert.match(ensure ?? "", /^hermes gateway ensure /);
	assert.deepEqual(rest, []);
});

test("gateway: restarts one that runs without the Webapp listener", () => {
	const { calls } = run(HERMES_GATEWAY, {});
	assert.deepEqual(hermesCalls(calls).map((c) => c.split(" ").slice(0, 3).join(" ")), ["hermes gateway ensure", "hermes gateway restart"]);
});

test("launch link: from the control socket, without Python", () => {
	const socket = JSON.stringify({ id: 1, ok: true, result: { url: LINK, private: false, expires_in_seconds: 60 } });
	const { out, calls } = run(HERMES_LAUNCH_LINK, { socket });
	assert.ok(out.includes(LINK));
	assert.deepEqual(hermesCalls(calls), []);
});

test("launch link: `hermes webapp` when the control socket answers otherwise", () => {
	for (const socket of ["", JSON.stringify({ id: 1, ok: false, error: "unknown verb" })]) {
		const { out, calls } = run(HERMES_LAUNCH_LINK, { socket });
		assert.ok(out.includes(LINK));
		assert.deepEqual(hermesCalls(calls), ["hermes webapp --no-open --skip-build"]);
	}
});

test("prewarm: nothing for a user who never opened Hermes", () => {
	assert.deepEqual(run(HERMES_PREWARM, {}).calls, []);
});

test("prewarm: the gateway, niced, for a user who did", () => {
	const { calls } = run(HERMES_PREWARM, { token: true });
	assert.match(calls.find((c) => c.startsWith("nice ")) ?? "", /^nice -n \d+ hermes gateway ensure /);
});

test("prewarm: nothing when the Webapp serves already", () => {
	assert.deepEqual(hermesCalls(run(HERMES_PREWARM, { token: true, serving: true }).calls), []);
});

test("prewarm: nothing in a guest without the memory for the gateway", () => {
	assert.deepEqual(hermesCalls(run(HERMES_PREWARM, { token: true, memKiB: 1024 * 1024 }).calls), []);
});
