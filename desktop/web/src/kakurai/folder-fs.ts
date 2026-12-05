// A host folder for the guest: an SDK Fs on a File System Access directory handle (Chrome, Edge),
// mounted over 9p by vm.mount() (kakurai/folders.ts). Paths come normalised from the SDK ("/" the
// root, no "." or ".."), and a handle cannot reach outside the picked folder. The API has no
// symlinks, hard links, owners, inodes or ctime: files are 0644 unless chmod set another mode in
// this load (kept in memory only), directories 0755. Writes go to a writable of the file that is
// committed when the guest closes or syncs it.
import { FsError, type Fs, type FsAttr, type FsDirEntry, type FsFile, type FsOpenFlags, type FsSetAttr } from "../sdk.ts";

const FILE_MODE = 0o644;
const DIR_MODE = 0o755;

type Handle = FileSystemDirectoryHandle | FileSystemFileHandle;

/** A DOMException of the API as the errno the guest gets. */
function errno(e: unknown, path: string): FsError {
	if (e instanceof FsError) return e;
	const name = (e as DOMException)?.name;
	const code = name === "NotFoundError" ? "ENOENT"
		: name === "TypeMismatchError" ? "ENOTDIR"
		: name === "NotAllowedError" || name === "SecurityError" ? "EACCES"
		: name === "InvalidModificationError" ? "ENOTEMPTY"
		: name === "QuotaExceededError" ? "ENOSPC"
		: "EIO";
	return new FsError(code, `${path}: ${(e as Error)?.message ?? e}`);
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export class FolderFs implements Fs {
	readonly #root: FileSystemDirectoryHandle;
	readonly #modes = new Map<string, number>();

	constructor(root: FileSystemDirectoryHandle) {
		this.#root = root;
	}

	async #dir(path: string): Promise<FileSystemDirectoryHandle> {
		let dir = this.#root;
		for (const part of path.split("/").filter(Boolean)) dir = await dir.getDirectoryHandle(part);
		return dir;
	}

	async #handle(path: string): Promise<Handle> {
		if (path === "/") return this.#root;
		const parent = await this.#dir(parentOf(path));
		const name = nameOf(path);
		try {
			return await parent.getFileHandle(name);
		} catch (e) {
			if ((e as DOMException)?.name !== "TypeMismatchError") throw e;
			return parent.getDirectoryHandle(name);
		}
	}

	async #attr(path: string, handle: Handle): Promise<FsAttr> {
		if (handle.kind === "directory") return { type: "dir", mode: DIR_MODE };
		const file = await handle.getFile();
		return { type: "file", mode: this.#modes.get(path) ?? FILE_MODE, size: file.size, mtimeMs: file.lastModified };
	}

	async getattr(path: string): Promise<FsAttr> {
		try {
			return await this.#attr(path, await this.#handle(path));
		} catch (e) { throw errno(e, path); }
	}

	async readdir(path: string): Promise<FsDirEntry[]> {
		try {
			const out: FsDirEntry[] = [];
			for await (const [name, h] of (await this.#dir(path)).entries()) out.push({ name, type: h.kind === "directory" ? "dir" : "file" });
			return out;
		} catch (e) { throw errno(e, path); }
	}

	async open(path: string, flags: FsOpenFlags): Promise<FsFile> {
		try {
			const handle = await this.#handle(path);
			if (handle.kind === "directory") throw new FsError("EISDIR", path);
			return this.#file(path, handle, flags.truncate);
		} catch (e) { throw errno(e, path); }
	}

	async create(path: string, mode: number): Promise<FsFile> {
		try {
			const parent = await this.#dir(parentOf(path));
			const name = nameOf(path);
			if (await exists(parent, name)) throw new FsError("EEXIST", path);
			const handle = await parent.getFileHandle(name, { create: true });
			if (mode & 0o111) this.#modes.set(path, mode & 0o777);
			return this.#file(path, handle, false);
		} catch (e) { throw errno(e, path); }
	}

	async mkdir(path: string): Promise<void> {
		try {
			const parent = await this.#dir(parentOf(path));
			if (await exists(parent, nameOf(path))) throw new FsError("EEXIST", path);
			await parent.getDirectoryHandle(nameOf(path), { create: true });
		} catch (e) { throw errno(e, path); }
	}

	async remove(path: string, dir: boolean): Promise<void> {
		try {
			const handle = await this.#handle(path);
			if (dir !== (handle.kind === "directory")) throw new FsError(dir ? "ENOTDIR" : "EISDIR", path);
			await (await this.#dir(parentOf(path))).removeEntry(nameOf(path));
			this.#modes.delete(path);
		} catch (e) { throw errno(e, path); }
	}

	async rename(from: string, to: string): Promise<void> {
		try {
			const handle = await this.#handle(from);
			const target = await this.#dir(parentOf(to));
			if (await exists(target, nameOf(to))) await this.remove(to, (await this.#handle(to)).kind === "directory");
			const move = (handle as Handle & { move?: (dir: FileSystemDirectoryHandle, name: string) => Promise<void> }).move;
			if (move) await move.call(handle, target, nameOf(to));
			else if (handle.kind === "file") {
				await copyFile(handle, target, nameOf(to));
				await (await this.#dir(parentOf(from))).removeEntry(nameOf(from));
			} else throw new FsError("EXDEV", `${from}: this browser cannot move directories`);
			const mode = this.#modes.get(from);
			this.#modes.delete(from);
			if (mode !== undefined) this.#modes.set(to, mode);
		} catch (e) { throw errno(e, from); }
	}

	async setattr(path: string, attr: FsSetAttr): Promise<void> {
		try {
			const handle = await this.#handle(path);
			if (attr.mode !== undefined && handle.kind === "file") this.#modes.set(path, attr.mode & 0o777);
			if (attr.size !== undefined && handle.kind === "file") {
				const w = await handle.createWritable({ keepExistingData: true });
				await w.truncate(attr.size);
				await w.close();
			}
		} catch (e) { throw errno(e, path); }
	}

	async #file(path: string, handle: FileSystemFileHandle, truncate: boolean): Promise<FsFile> {
		let writable: FileSystemWritableFileStream | null = null;
		let size = (await handle.getFile()).size;
		if (truncate) {
			const w = await handle.createWritable({ keepExistingData: false });
			await w.close();
			size = 0;
		}
		const commit = async () => {
			if (!writable) return;
			const w = writable;
			writable = null;
			await w.close();
		};
		return {
			read: async (offset, length) => {
				await commit();
				const file = await handle.getFile();
				return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
			},
			write: async (offset, data) => {
				writable ??= await handle.createWritable({ keepExistingData: true });
				await writable.write({ type: "write", position: offset, data: data as Uint8Array<ArrayBuffer> });
				size = Math.max(size, offset + data.byteLength);
				return data.byteLength;
			},
			getattr: async () => {
				if (!writable) return this.#attr(path, handle);
				return { type: "file", mode: this.#modes.get(path) ?? FILE_MODE, size, mtimeMs: Date.now() };
			},
			setattr: async (attr) => {
				if (attr.mode !== undefined) this.#modes.set(path, attr.mode & 0o777);
				if (attr.size !== undefined) {
					writable ??= await handle.createWritable({ keepExistingData: true });
					await writable.truncate(attr.size);
					size = attr.size;
				}
			},
			fsync: commit,
			close: commit,
		};
	}
}

/** Whether `name` is an entry of `dir`, file or directory. */
async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
	for (const get of [() => dir.getFileHandle(name), () => dir.getDirectoryHandle(name)]) {
		try {
			await get();
			return true;
		} catch (e) {
			if ((e as DOMException)?.name !== "TypeMismatchError" && (e as DOMException)?.name !== "NotFoundError") throw e;
		}
	}
	return false;
}

async function copyFile(from: FileSystemFileHandle, dir: FileSystemDirectoryHandle, name: string): Promise<void> {
	const target = await dir.getFileHandle(name, { create: true });
	const w = await target.createWritable({ keepExistingData: false });
	await w.write(await from.getFile());
	await w.close();
}
