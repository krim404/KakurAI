// Launch feedback: the apps that are starting, for the pill over the Dock
// (components/LaunchFeedback.tsx). startFeedback() adds one and ends it once a window opens that
// was not there before, when `ended` settles, or after LAUNCH_TIMEOUT_MS.
import { useSyncExternalStore } from "react";
import { wm } from "../wm.ts";

const LAUNCH_TIMEOUT_MS = 90_000;
const POLL_MS = 400;

export interface Launch { id: string; title: string }

let launching: Launch[] = [];
const listeners = new Set<() => void>();

function set(next: Launch[]): void {
	launching = next;
	for (const fn of [...listeners]) fn();
}

/** Shows `title` as starting until a new window opens, `ended` settles, or the timeout; returns its end. */
export function startFeedback(id: string, title: string, ended?: Promise<unknown>): () => void {
	const before = new Set(wm.list().map((w) => w.id));
	let done = false;
	const end = () => {
		if (done) return;
		done = true;
		clearInterval(poll);
		clearTimeout(timer);
		set(launching.filter((l) => l.id !== id));
	};
	const poll = setInterval(() => { if (wm.list().some((w) => !before.has(w.id))) end(); }, POLL_MS);
	const timer = setTimeout(end, LAUNCH_TIMEOUT_MS);
	void ended?.then(end, end);
	set([...launching.filter((l) => l.id !== id), { id, title }]);
	return end;
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The apps starting now; the component re-renders when they change. */
export const useLaunching = (): Launch[] => useSyncExternalStore(subscribe, () => launching);
