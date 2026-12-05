// Host folders in the guest (operating modes 1 and 2, docs/plan.md): the user picks a folder
// (showDirectoryPicker, Chrome and Edge), which is mounted at ~/work/<name> as a FolderFs. The
// handles are kept in IndexedDB (DB_NAME). At start, autoMount() mounts every kept folder the
// browser still allows (a permission kept "on every visit"); the others wait for reconnect(),
// which asks again and so must run from a click. The Folders applet shows them
// (components/applets/Folders.tsx).
import { useSyncExternalStore } from "react";
import { KW } from "../kw.ts";
import type { KernelHandle, Mount } from "../sdk.ts";
import { FolderFs } from "./folder-fs.ts";

const DB_NAME = "kakurai-folders";
const STORE = "handles";
/** Under the guest user's home, so editors started there (VS Code, Zed, Thunar) see the folders. */
const MOUNT_BASE = "/home/user/work";

type Picker = (opts: { mode: "readwrite"; id?: string }) => Promise<FileSystemDirectoryHandle>;
type Permissioned = FileSystemDirectoryHandle & {
	queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
	requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};

export interface Folder {
	name: string;
	/** Its guest path. */
	path: string;
	/** Mounted now; else it waits for reconnect(). */
	mounted: boolean;
}

const mounts = new Map<string, Mount>();
const listeners = new Set<() => void>();
let folders: Folder[] = [];

/** Why folders cannot be shared in this browser, or null. */
export function foldersBlocker(): string | null {
	return "showDirectoryPicker" in window ? null : "this browser has no File System Access API (Chrome or Edge have it)";
}

function db(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const d = await db();
	return new Promise((resolve, reject) => {
		const req = run(d.transaction(STORE, mode).objectStore(STORE));
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

const kept = (): Promise<FileSystemDirectoryHandle[]> => tx("readonly", (s) => s.getAll() as IDBRequest<FileSystemDirectoryHandle[]>);
const pathOf = (name: string) => `${MOUNT_BASE}/${name}`;

async function publish(): Promise<void> {
	folders = (await kept()).map((h) => ({ name: h.name, path: pathOf(h.name), mounted: mounts.has(pathOf(h.name)) }));
	for (const fn of [...listeners]) fn();
}

async function mount(handle: FileSystemDirectoryHandle): Promise<string> {
	const path = pathOf(handle.name);
	if (!mounts.has(path)) {
		const vm = (await KW.ready!()) as KernelHandle;
		// The mount point as the guest user's, not root's.
		await vm.exec("mkdir", ["-p", path]);
		mounts.set(path, await vm.mount(path, new FolderFs(handle)));
	}
	return path;
}

/** Lets the user pick a folder, keeps it and mounts it; resolves its guest path. */
export async function addFolder(): Promise<string> {
	const why = foldersBlocker();
	if (why) throw new Error(why);
	const handle = await (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker({ mode: "readwrite", id: "kakurai" });
	await tx("readwrite", (s) => s.put(handle, handle.name));
	try {
		return await mount(handle);
	} finally {
		await publish();
	}
}

/** Mounts every kept folder the user lets this page use again (asks where needed: call it from a click). */
export async function reconnect(): Promise<string[]> {
	const out: string[] = [];
	try {
		for (const handle of await kept()) {
			const h = handle as Permissioned;
			const state = (await h.queryPermission({ mode: "readwrite" })) === "granted" ? "granted" : await h.requestPermission({ mode: "readwrite" });
			if (state === "granted") out.push(await mount(handle));
		}
	} finally {
		await publish();
	}
	return out;
}

/** Mounts one kept folder again, asking for the permission where needed (call it from a click). */
export async function reconnectFolder(name: string): Promise<string | null> {
	try {
		const handle = (await kept()).find((h) => h.name === name) as Permissioned | undefined;
		if (!handle) return null;
		const state = (await handle.queryPermission({ mode: "readwrite" })) === "granted" ? "granted" : await handle.requestPermission({ mode: "readwrite" });
		return state === "granted" ? await mount(handle) : null;
	} finally {
		await publish();
	}
}

/** Unmounts a folder and keeps it in the list, to mount again later. */
export async function unmountFolder(name: string): Promise<void> {
	const path = pathOf(name);
	await mounts.get(path)?.unmount();
	mounts.delete(path);
	await publish();
}

/** At start: mounts the kept folders whose permission the browser still holds, without asking. */
export async function autoMount(): Promise<void> {
	if (foldersBlocker()) return;
	for (const handle of await kept()) {
		if ((await (handle as Permissioned).queryPermission({ mode: "readwrite" })) === "granted") {
			await mount(handle).catch((e: Error) => console.error(`folders: ${handle.name}: ${e.message}`));
		}
	}
	await publish();
}

/** Unmounts a folder and forgets it. */
export async function removeFolder(name: string): Promise<void> {
	const path = pathOf(name);
	await mounts.get(path)?.unmount();
	mounts.delete(path);
	await tx("readwrite", (s) => s.delete(name));
	await publish();
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The kept folders and whether each is mounted; the component re-renders when they change. */
export const useFolders = (): Folder[] => useSyncExternalStore(subscribe, () => folders);

// The list from IndexedDB at once, before anything is mounted (autoMount() runs once the guest does: boot.ts).
void publish().catch((e: Error) => console.error(`folders: ${e.message}`));
