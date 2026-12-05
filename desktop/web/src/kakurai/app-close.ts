// Closing a launched app's window ends the app. launcher.ts start() registers each background
// app's session (trackApp(): the app is the leader of its own session). A close of one of its
// Wayland windows (wayland/host.ts onClose) asks the app first; when none of its windows is left
// after CLOSE_GRACE_MS, its session gets SIGTERM, and SIGKILL after KILL_GRACE_MS. Apps that hide
// in a tray or keep a backend running end with their last window.
import { windowApp } from "../appwindows.ts";
import { KW } from "../kw.ts";
import type { KernelHandle } from "../sdk.ts";
import { wm } from "../wm.ts";

const CLOSE_GRACE_MS = 3_000;
const KILL_GRACE_MS = 5_000;

/** Running background apps: app id to the session id of its process. */
const running = new Map<string, number>();

/** Registers a started app's session until `exited` settles. */
export function trackApp(id: string, sid: number, exited: Promise<unknown>): void {
	running.set(id, sid);
	void exited.finally(() => { if (running.get(id) === sid) running.delete(id); });
}

const hasWindow = (app: string): boolean => wm.list().some((w) => windowApp(w.id)?.id === app);

async function signal(sid: number, sig: "TERM" | "KILL"): Promise<void> {
	const vm = (await KW.ready!()) as KernelHandle;
	await vm.exec("pkill", [`-${sig}`, "-s", String(sid)]);
}

/** The user closes the WM window `winId`: its app ends once its last window is gone. */
export function windowClosing(winId: string): void {
	const app = windowApp(winId)?.id;
	const sid = app && running.get(app);
	if (!app || !sid) return;
	setTimeout(() => {
		if (running.get(app) !== sid || hasWindow(app)) return;
		KW.ui?.hostLog(`[${app}] last window closed: ending it`);
		void signal(sid, "TERM").catch((e: Error) => console.error(`app-close: ${app}: ${e.message}`));
		setTimeout(() => {
			if (running.get(app) === sid) void signal(sid, "KILL").catch((e: Error) => console.error(`app-close: ${app}: ${e.message}`));
		}, KILL_GRACE_MS);
	}, CLOSE_GRACE_MS);
}
