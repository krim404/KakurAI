// server/artifact.ts against a local server that answers Range requests on a stored zip, with
// and without zip64 records, and an artifact replaced between two requests.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import { artifactImage, locateEntry } from "../server/artifact.ts";

const NAME = "kakurai.erofs";

/** CRC-32 (IEEE) as zip stores it. */
function crc32(data: Uint8Array): number {
	let c = 0xffffffff;
	for (const b of data) {
		c ^= b;
		for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
	}
	return (c ^ 0xffffffff) >>> 0;
}
const identity = (data: Uint8Array) => `"${crc32(data).toString(16).padStart(8, "0")}-${data.length}"`;

/** A zip with one stored entry; zip64 records (sizes and offsets in the extra field) when `zip64`. */
function storedZip(data: Uint8Array, zip64: boolean, prefix = new Uint8Array(0)): Uint8Array {
	const name = new TextEncoder().encode(NAME);
	const local = new DataView(new ArrayBuffer(30));
	local.setUint32(0, 0x04034b50, true);
	local.setUint16(26, name.length, true);
	const localOffset = prefix.length;
	const extra = new DataView(new ArrayBuffer(zip64 ? 28 : 0));
	if (zip64) {
		extra.setUint16(0, 0x0001, true);
		extra.setUint16(2, 24, true);
		extra.setBigUint64(4, BigInt(data.length), true);
		extra.setBigUint64(12, BigInt(data.length), true);
		extra.setBigUint64(20, BigInt(localOffset), true);
	}
	const central = new DataView(new ArrayBuffer(46));
	central.setUint32(0, 0x02014b50, true);
	central.setUint32(16, crc32(data), true);
	central.setUint32(20, zip64 ? 0xffffffff : data.length, true);
	central.setUint32(24, zip64 ? 0xffffffff : data.length, true);
	central.setUint16(28, name.length, true);
	central.setUint16(30, extra.byteLength, true);
	central.setUint32(42, zip64 ? 0xffffffff : localOffset, true);
	const cdOffset = localOffset + 30 + name.length + data.length;
	const cdSize = 46 + name.length + extra.byteLength;
	const parts: Uint8Array[] = [prefix, new Uint8Array(local.buffer), name, data, new Uint8Array(central.buffer), name, new Uint8Array(extra.buffer)];
	if (zip64) {
		const record = new DataView(new ArrayBuffer(56));
		record.setUint32(0, 0x06064b50, true);
		record.setBigUint64(40, BigInt(cdSize), true);
		record.setBigUint64(48, BigInt(cdOffset), true);
		const locator = new DataView(new ArrayBuffer(20));
		locator.setUint32(0, 0x07064b50, true);
		locator.setBigUint64(8, BigInt(cdOffset + cdSize), true);
		parts.push(new Uint8Array(record.buffer), new Uint8Array(locator.buffer));
	}
	const eocd = new DataView(new ArrayBuffer(22));
	eocd.setUint32(0, 0x06054b50, true);
	eocd.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
	eocd.setUint32(16, zip64 ? 0xffffffff : cdOffset, true);
	parts.push(new Uint8Array(eocd.buffer));
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) { out.set(p, o); o += p.length; }
	return out;
}

const image = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);
let archive = storedZip(image(300_000, 1), true, image(1000, 9));
let etag = '"v1"';
let server: http.Server;
let url = "";

before(async () => {
	server = http.createServer((req, res) => {
		const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
		if (!m) { res.writeHead(200, { etag }).end(Buffer.from(archive)); return; }
		const size = archive.length;
		const start = m[1] === "" ? size - Math.min(Number(m[2]), size) : Number(m[1]);
		const end = m[1] === "" || m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
		res.writeHead(206, { etag, "content-range": `bytes ${start}-${end}/${size}` }).end(Buffer.from(archive.subarray(start, end + 1)));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	url = `http://127.0.0.1:${(server.address() as { port: number }).port}/download?job=guest-image`;
});
after(() => server.close());

const headers = (h: Record<string, string>) => (n: string) => h[n] ?? null;

test("finds a stored entry, with and without zip64", async () => {
	assert.deepEqual(await locateEntry(url, NAME), { offset: 1000 + 30 + NAME.length, size: 300_000, etag: identity(image(300_000, 1)), archive: '"v1"' });
	archive = storedZip(image(5000, 2), false);
	etag = '"v2"';
	assert.deepEqual(await locateEntry(url, NAME), { offset: 30 + NAME.length, size: 5000, etag: identity(image(5000, 2)), archive: '"v2"' });
});

test("keeps the image's ETag across a new artifact with the same image", async () => {
	archive = storedZip(image(3000, 6), false);
	etag = '"a1"';
	const { reply } = artifactImage(url, NAME);
	const first = (await reply("GET", headers({ range: "bytes=0-9" }))).headers.get("etag");
	archive = storedZip(image(3000, 6), false, image(50, 7));
	etag = '"a2"';
	const r = await reply("GET", headers({ range: "bytes=100-109" }));
	assert.equal(r.headers.get("etag"), first);
	assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image(3000, 6).subarray(100, 110));
});

test("answers ranges of the image and follows a replaced artifact", async () => {
	archive = storedZip(image(300_000, 1), true, image(1000, 9));
	etag = '"v1"';
	const { reply } = artifactImage(url, NAME);
	let r = await reply("GET", headers({ range: "bytes=100-199" }));
	assert.equal(r.status, 206);
	assert.equal(r.headers.get("content-range"), "bytes 100-199/300000");
	assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image(300_000, 1).subarray(100, 200));
	r = await reply("GET", headers({ range: "bytes=0-9", "if-none-match": identity(image(300_000, 1)) }));
	assert.equal(r.status, 304);
	r = await reply("GET", headers({ range: "bytes=999999-" }));
	assert.equal(r.status, 416);

	archive = storedZip(image(4000, 3), false);
	etag = '"v2"';
	r = await reply("GET", headers({ range: "bytes=10-19" }));
	assert.equal(r.headers.get("etag"), identity(image(4000, 3)));
	assert.equal(r.headers.get("content-range"), "bytes 10-19/4000");
	assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image(4000, 3).subarray(10, 20));
});

test("downloads into the cache, serves the copy, and serves it without the network", async () => {
	const { mkdtemp, readdir } = await import("node:fs/promises");
	const { tmpdir } = await import("node:os");
	const path = await import("node:path");
	const dir = await mkdtemp(path.join(tmpdir(), "kakurai-cache-"));
	archive = storedZip(image(200_000, 4), true, image(500, 5));
	etag = '"v3"';
	const quiet = () => {};
	const { reply, ready } = artifactImage(url, NAME, dir, quiet);
	let r = await reply("GET", headers({ range: "bytes=0-9" }));
	assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image(200_000, 4).subarray(0, 10));
	for (let i = 0; i < 100 && !(await readdir(dir)).includes(`${NAME}.json`); i++) await new Promise((t) => setTimeout(t, 20));
	assert.ok((await readdir(dir)).includes(`${NAME}.json`), "the copy is complete");
	assert.equal((await ready()).ready, true);

	const offline = artifactImage("http://127.0.0.1:9/download", NAME, dir, quiet).reply;
	r = await offline("GET", headers({ range: "bytes=1000-1009" }));
	assert.equal(r.headers.get("etag"), identity(image(200_000, 4)));
	assert.deepEqual(new Uint8Array(await r.arrayBuffer()), image(200_000, 4).subarray(1000, 1010));
});
