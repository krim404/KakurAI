// FileChunkStore: the ChunkStore (block.ts) of an image's HttpBase in two synchronous files (OPFS in
// a dedicated worker, js/web/opfs.ts opfsChunkStore(); the interface is OpfsSyncFile, so it can be
// tested without a browser).
//
//   data   the chunks in the order they were written, one after the other: chunk slots, no holes
//          (Chromium charges a file by its length).
//   index  one u32 LE per chunk of the image: its slot + 1 in data, 0 for none.
//
// A chunk's slot reaches the index file only after a flush of data, so the index never names a slot
// whose bytes may be missing; a crash or a closed tab loses at most the chunks written since the
// last save, which are fetched again. Data past the highest indexed slot is overwritten. An index of
// another length (another chunk size or image size) starts empty. No more than `maxBytes` of chunks
// are kept; later ones are not written.

import type { ChunkStore } from "./block.ts";
import type { OpfsSyncFile } from "./opfs-disk.ts";

/** Chunks written before the index is saved; and the save after the last write, in ms. */
const SAVE_EVERY = 64;
const SAVE_IDLE_MS = 2000;

export interface FileChunkStoreOptions {
	chunkSize: number;
	/** The image's size in bytes. */
	size: number;
	/** The most bytes of chunks kept. */
	maxBytes: number;
	log?: (msg: string) => void;
}

export class FileChunkStore implements ChunkStore {
	readonly #data: OpfsSyncFile;
	readonly #index: OpfsSyncFile;
	readonly #chunkSize: number;
	readonly #maxSlots: number;
	readonly #log: (msg: string) => void;
	/** Chunk -> slot + 1 (0: not kept). */
	readonly #slots: Uint32Array;
	#used = 0;
	#unsaved = 0;
	#timer: ReturnType<typeof setTimeout> | null = null;
	#full = false;

	constructor(data: OpfsSyncFile, index: OpfsSyncFile, { chunkSize, size, maxBytes, log = (m) => console.warn(m) }: FileChunkStoreOptions) {
		this.#data = data;
		this.#index = index;
		this.#chunkSize = chunkSize;
		this.#maxSlots = Math.floor(maxBytes / chunkSize);
		this.#log = log;
		const chunks = Math.ceil(size / chunkSize);
		this.#slots = new Uint32Array(chunks);
		if (index.getSize() === chunks * 4) {
			const bytes = new Uint8Array(chunks * 4);
			index.read(bytes, { at: 0 });
			const view = new DataView(bytes.buffer);
			for (let c = 0; c < chunks; c++) this.#slots[c] = view.getUint32(c * 4, true);
			for (const s of this.#slots) if (s > this.#used) this.#used = s;
			if (data.getSize() < this.#used * chunkSize) {
				this.#slots.fill(0);
				this.#used = 0;
			}
		}
	}

	/** Chunks kept (indexed or waiting for the next save). */
	get chunks(): number {
		return this.#used;
	}

	has(c: number): boolean {
		return (this.#slots[c] ?? 0) > 0;
	}

	read(c: number): Uint8Array {
		const slot = this.#slots[c] ?? 0;
		if (!slot) throw new Error(`chunk ${c} is not kept`);
		const buf = new Uint8Array(this.#chunkSize);
		const n = this.#data.read(buf, { at: (slot - 1) * this.#chunkSize });
		if (n !== this.#chunkSize) throw new Error(`chunk ${c}: read ${n} of ${this.#chunkSize} bytes`);
		return buf;
	}

	write(c: number, data: Uint8Array): void {
		if (this.has(c) || this.#full || c >= this.#slots.length) return;
		if (data.length !== this.#chunkSize) throw new Error(`chunk ${c}: ${data.length} bytes, not ${this.#chunkSize}`);
		if (this.#used >= this.#maxSlots) {
			this.#full = true;
			this.#log(`[host] chunk store full (${this.#used} chunks); later chunks come from the network`);
			return;
		}
		const n = this.#data.write(data, { at: this.#used * this.#chunkSize });
		if (n !== data.length) throw new Error(`chunk ${c}: wrote ${n} of ${data.length} bytes`);
		this.#slots[c] = ++this.#used;
		if (++this.#unsaved >= SAVE_EVERY) this.save();
		else this.#timer ??= setTimeout(() => {
			try {
				this.save();
			} catch (e) {
				this.#full = true;
				this.#log(`[host] chunk store save failed (${(e as Error)?.message ?? e}); later chunks come from the network`);
			}
		}, SAVE_IDLE_MS);
	}

	/** Flush the data, then write and flush the index. */
	save(): void {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		if (!this.#unsaved) return;
		this.#data.flush();
		const bytes = new Uint8Array(this.#slots.length * 4);
		const view = new DataView(bytes.buffer);
		for (let c = 0; c < this.#slots.length; c++) view.setUint32(c * 4, this.#slots[c]!, true);
		this.#index.write(bytes, { at: 0 });
		this.#index.flush();
		this.#unsaved = 0;
	}

	close(): void {
		try {
			this.save();
		} finally {
			this.#data.close();
			this.#index.close();
		}
	}
}
