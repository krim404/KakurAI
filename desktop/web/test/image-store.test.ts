// Unit test for the image chunk store (js/core/chunk-store.ts) and HttpBase's use of it
// (js/core/block.ts) without a browser: files in memory for OPFS, and a fetch() that answers Range
// requests from a buffer and counts them.
//
//   node --test web/test/image-store.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { HttpBase } from "../../js/core/block.ts";
import { FileChunkStore } from "../../js/core/chunk-store.ts";
import type { OpfsSyncFile } from "../../js/core/opfs-disk.ts";

const CHUNK = 4096;

/** A synchronous file in memory: what is written and what has been flushed. */
class MemoryFile implements OpfsSyncFile {
	bytes = new Uint8Array(0);
	flushed = new Uint8Array(0);
	read(buf: Uint8Array, { at }: { at: number }): number {
		const part = this.bytes.subarray(at, at + buf.length);
		buf.set(part);
		return part.length;
	}
	write(buf: Uint8Array, { at }: { at: number }): number {
		if (at + buf.length > this.bytes.length) {
			const grown = new Uint8Array(at + buf.length);
			grown.set(this.bytes);
			this.bytes = grown;
		}
		this.bytes.set(buf, at);
		return buf.length;
	}
	getSize(): number { return this.bytes.length; }
	flush(): void { this.flushed = this.bytes.slice(); }
	close(): void {}
	/** The file after a crash: only what was flushed. */
	crashed(): MemoryFile {
		const f = new MemoryFile();
		f.bytes = this.flushed.slice();
		f.flushed = this.flushed.slice();
		return f;
	}
}

const chunkOf = (c: number) => new Uint8Array(CHUNK).fill(c + 1);
const options = (chunks: number, maxChunks = chunks) => ({ chunkSize: CHUNK, size: chunks * CHUNK, maxBytes: maxChunks * CHUNK, log: () => {} });

test("store: a saved chunk survives a crash, an unsaved one is fetched again", () => {
	const data = new MemoryFile(), index = new MemoryFile();
	const store = new FileChunkStore(data, index, options(8));
	store.write(3, chunkOf(3));
	store.save();
	store.write(5, chunkOf(5));
	const again = new FileChunkStore(data.crashed(), index.crashed(), options(8));
	assert.ok(again.has(3));
	assert.deepEqual(again.read(3), chunkOf(3));
	assert.ok(!again.has(5));
	store.close();
});

test("store: keeps no more than its limit, and an index of another image starts empty", () => {
	const store = new FileChunkStore(new MemoryFile(), new MemoryFile(), options(8, 2));
	for (let c = 0; c < 4; c++) store.write(c, chunkOf(c));
	assert.equal(store.chunks, 2);
	assert.ok(store.has(1) && !store.has(2));
	const data = new MemoryFile(), index = new MemoryFile();
	const first = new FileChunkStore(data, index, options(8));
	first.write(0, chunkOf(0));
	first.close();
	assert.ok(!new FileChunkStore(data, index, options(9)).has(0));
});

/** A fetch() for one image (`bytes`, ETag `etag`) answering Range requests; counts them. */
function serve(bytes: Uint8Array, etag: string) {
	const seen = { ranges: 0 };
	globalThis.fetch = (async (_url: string, init?: RequestInit) => {
		const range = new Headers(init?.headers).get("range");
		const m = /^bytes=(\d+)-(\d+)$/.exec(range ?? "");
		if (!m) return new Response(bytes.slice(), { status: 200, headers: { etag } });
		seen.ranges++;
		const start = Number(m[1]), end = Math.min(Number(m[2]), bytes.length - 1);
		return new Response(bytes.slice(start, end + 1), { status: 206, headers: { etag, "content-range": `bytes ${start}-${end}/${bytes.length}` } });
	}) as typeof fetch;
	return seen;
}

test("HttpBase: a second load reads what the first fetched from the store, not the network", async () => {
	const chunks = 32;
	const image = new Uint8Array(chunks * CHUNK);
	for (let c = 0; c < chunks; c++) image.set(chunkOf(c), c * CHUNK);
	const seen = serve(image, '"v1"');
	const data = new MemoryFile(), index = new MemoryFile();
	const open = async () => HttpBase.open("http://image.test/x.erofs", {
		chunkSize: CHUNK, readAhead: false, prefetch: false, strict: true, log: () => {},
		store: async (img) => new FileChunkStore(data, index, { ...options(chunks), size: img.size }),
	});
	const first = await open();
	assert.deepEqual(await first.read(10 * CHUNK, 3 * CHUNK), image.subarray(10 * CHUNK, 13 * CHUNK));
	(first.store as FileChunkStore).close();
	const before = seen.ranges;
	const second = await open();
	assert.deepEqual(await second.read(10 * CHUNK, 3 * CHUNK), image.subarray(10 * CHUNK, 13 * CHUNK));
	assert.equal(seen.ranges - before, 1, "only the opening request");
	assert.equal(second.stats.storeChunks, 3);
});

test("HttpBase: no store for an image without a validator", async () => {
	serve(new Uint8Array(4 * CHUNK), "");
	globalThis.fetch = ((orig) => (async (u: string, i?: RequestInit) => {
		const r = await orig(u, i);
		const h = new Headers(r.headers);
		h.delete("etag");
		return new Response(r.body, { status: r.status, headers: h });
	}) as typeof fetch)(globalThis.fetch);
	let asked = false;
	const base = await HttpBase.open("http://image.test/y.erofs", { chunkSize: CHUNK, prefetch: false, log: () => {}, store: async () => { asked = true; return null; } });
	assert.equal(asked, false);
	assert.equal(base.store, null);
});
