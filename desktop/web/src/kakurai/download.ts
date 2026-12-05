// The guest's `download PATH...`: a host command (boot.ts adds it; Thunar's "Auf diesen Computer
// herunterladen" runs it) that saves guest files on the host through the browser's download, a
// folder as one .zip made in the guest. The guest is untrusted: each request asks first with the
// path and size, one at a time; nothing is saved without the user's click.
// exportAgentLogs(): the agents' logs and sessions as one .zip (Settings, Storage).
import { KW } from "../kw.ts";
import type { HostCommandContext, KernelHandle } from "../sdk.ts";

/** A guest path against the process's working directory. */
const resolve = (cwd: string, path: string) => (path.startsWith("/") ? path : `${cwd.replace(/\/$/, "")}/${path}`);

const decode = (b: unknown) => new TextDecoder().decode(b as Uint8Array).trim();

/** A zip with no entries: its end record alone, in bytes. */
const EMPTY_ZIP_BYTES = 22;

// Writes a zip of the files and directories $2... (relative to the directory $1) to stdout, entries
// named by their paths under $1; missing ones are skipped. Only regular files go in; one that
// cannot be read is named on stderr and left out.
const ZIP_PY = `import os, sys, zipfile
root = sys.argv[1]
with zipfile.ZipFile(sys.stdout.buffer, "w", zipfile.ZIP_DEFLATED) as z:
	def add(p):
		if not os.path.isfile(p):
			return
		try:
			z.write(p, os.path.relpath(p, root))
		except OSError as e:
			print(e, file=sys.stderr)
	for top in sys.argv[2:]:
		add(os.path.join(root, top))
		for d, dirs, files in os.walk(os.path.join(root, top)):
			dirs.sort()
			for f in sorted(files):
				add(os.path.join(d, f))
`;

/** A zip of `tops` under `root`, made in the guest (as `user`, default the guest's user, in its home); `skipped`: the files left out, one per line. */
async function guestZip(vm: KernelHandle, root: string, tops: readonly string[], user?: number): Promise<{ data: Uint8Array; skipped: string }> {
	const r = await vm.exec("python3", ["-c", ZIP_PY, root, ...tops], user === undefined ? { encoding: "buffer" } : { encoding: "buffer", user });
	const stderr = decode(r.stderr);
	if (r.exitCode !== 0) throw new Error(stderr.split("\n").pop() || `python3: exit ${r.exitCode}`);
	return { data: r.stdout as Uint8Array, skipped: stderr };
}

/** A guest path read as `uid` for a download: a file's bytes, or a directory as a .zip. */
async function read(vm: KernelHandle, path: string, uid: number): Promise<{ name: string; data: Uint8Array; skipped: string; folder: boolean }> {
	const cut = path.lastIndexOf("/");
	const name = path.slice(cut + 1) || "download";
	if ((await vm.exec("test", ["-d", path], { user: uid })).exitCode === 0) {
		const { data, skipped } = await guestZip(vm, path.slice(0, cut) || "/", [path.slice(cut + 1)], uid);
		return { name: `${name}.zip`, data, skipped, folder: true };
	}
	const r = await vm.exec("cat", [path], { encoding: "buffer", user: uid });
	if (r.exitCode !== 0) throw new Error(decode(r.stderr) || "not readable");
	return { name, data: r.stdout as Uint8Array, skipped: "", folder: false };
}

/** Saves `data` as `name` in the browser's downloads. */
function save(name: string, data: Uint8Array): void {
	const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
	const a = Object.assign(document.createElement("a"), { href: url, download: name });
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadCommand(vm: KernelHandle): (ctx: HostCommandContext) => Promise<number> {
	let turn = Promise.resolve();
	return async (ctx) => {
		const err = async (msg: string) => {
			const w = ctx.stderr.getWriter();
			try { await w.write(`${ctx.name}: ${msg}\n`); } catch { /* the guest process is gone */ } finally { w.releaseLock(); }
			return 1;
		};
		if (!ctx.args.length) return err("usage: download PATH...");
		const before = turn;
		let done = () => {};
		turn = new Promise((r) => { done = r; });
		try {
			await before;
			let status = 0;
			for (const arg of ctx.args) {
				const path = resolve(ctx.cwd, arg).replace(/(.)\/+$/, "$1");
				let got: Awaited<ReturnType<typeof read>>;
				try { got = await read(vm, path, ctx.uid); } catch (e) { status = await err(`${arg}: ${(e as Error).message}`); continue; }
				if (got.skipped) status = await err(`${arg}: left out of the .zip:\n${got.skipped}`);
				const ok = await KW.ui!.ask({
					title: `download ${got.name}`,
					msg: `A program in the guest asks to save ${got.folder ? "a folder as a .zip file" : "a file"} on this computer (${got.data.byteLength} bytes):`,
					ok: "Herunterladen", url: path, untrusted: true,
				});
				if (!ok) { status = await err(`${arg}: cancelled`); continue; }
				save(got.name, got.data);
			}
			return status;
		} finally {
			done();
		}
	};
}

/**
 * The agents' log and session files and directories, relative to the guest user's home. Their
 * credentials (~/.claude/.credentials.json, ~/.codex/auth.json, ~/.pi/agent/auth.json,
 * ~/.local/share/opencode/auth.json, ~/.hermes/.env) lie outside them.
 */
export const AGENT_LOGS = [
	".claude/projects", ".claude/history.jsonl", ".claude/debug",
	".config/Claude/logs",
	".codex/sessions", ".codex/history.jsonl", ".codex/log",
	".pi/agent/sessions",
	".local/share/opencode/storage", ".local/share/opencode/log",
	".hermes/sessions", ".hermes/logs",
];

/** Saves AGENT_LOGS from the guest as one .zip; resolves a line for the user. */
export async function exportAgentLogs(): Promise<string> {
	const vm = (await KW.ready!()) as KernelHandle;
	const { data, skipped } = await guestZip(vm, ".", AGENT_LOGS);
	if (data.byteLength <= EMPTY_ZIP_BYTES) return "The agents have no logs yet";
	save(`kakurai-agent-logs-${new Date().toISOString().slice(0, 10)}.zip`, data);
	return skipped ? `Agent logs saved; ${skipped.split("\n").length} unreadable files left out` : "Agent logs saved";
}
