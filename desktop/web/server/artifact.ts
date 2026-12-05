// The guest image as a file of a GitLab job artifact (KAKURAI_GUEST_ARTIFACT: the archive's URL,
// such as the newest successful job of a branch, `/jobs/artifacts/<ref>/download?job=<name>`).
// GitLab answers Range requests on the archive, not on a file inside it. The image is stored in
// the zip uncompressed, so a range of the image is a range of the archive at the entry's data
// offset, which the central directory (zip64 for an image past 4 GiB) and the local header give.
// That layout is kept per archive ETag: a new artifact (another ETag) is read again. The image's
// own ETag is its content (the entry's CRC-32 and size), so a new artifact with the same image
// changes nothing for a running guest, and the SDK's strict HttpBase refuses a changed image (an
// I/O error, not a mix). Answers as server/range.ts describes, with that ETag and `no-cache`.
//
// With a cache directory (KAKURAI_GUEST_CACHE), the image is downloaded there in the background,
// once per artifact and in one request (GitLab rate-limits anonymous API requests, and each range
// is one), served from the part already written while it downloads and from that file once it is
// complete (the same ETag, so a running guest reads on); the artifact is checked for a newer image
// every LAYOUT_TTL_MS, the copy before the newest stays, older ones are deleted, and without the
// network the last complete copy is served.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** How long a read layout holds before the artifact is checked for a newer one. */
const LAYOUT_TTL_MS = 5 * 60 * 1000;
/** The zip's end: the end of central directory record and the zip64 records before it. */
const TAIL_BYTES = 128 * 1024;
const LOCAL_HEADER_BYTES = 30;
const SIG_EOCD = 0x06054b50, SIG_ZIP64_LOCATOR = 0x07064b50, SIG_ZIP64_EOCD = 0x06064b50;
const SIG_CENTRAL = 0x02014b50, SIG_LOCAL = 0x04034b50;
const ZIP64_EXTRA = 0x0001;
const U32_MAX = 0xffffffff;
const METHOD_STORED = 0;

export interface ArtifactEntry {
	/** The entry's first data byte in the archive. */
	offset: number;
	size: number;
	/** The image's identity (CRC-32 and size), its ETag. */
	etag: string;
	/** The archive's ETag (or Last-Modified) this layout belongs to. */
	archive: string;
}

/** `start`..`end` (inclusive) of `url`, as a 206 response; throws on anything else. */
async function fetchRange(url: string, start: number | null, end: number): Promise<Response> {
	const range = start === null ? `bytes=-${end}` : `bytes=${start}-${end}`;
	const r = await fetch(url, { headers: { range } });
	if (r.status !== 206) {
		void r.body?.cancel().catch(() => {});
		throw new Error(`artifact: ${range} answered ${r.status}`);
	}
	return r;
}

const validator = (r: Response) => r.headers.get("etag") ?? r.headers.get("last-modified") ?? "";
const total = (r: Response) => Number(/\/(\d+)\s*$/.exec(r.headers.get("content-range") ?? "")?.[1] ?? NaN);

/** The zip64 extended information of a central directory entry: the 64-bit values of fields that hold U32_MAX. */
function zip64Values(extra: DataView, want: number): number[] {
	for (let p = 0; p + 4 <= extra.byteLength;) {
		const id = extra.getUint16(p, true), len = extra.getUint16(p + 2, true);
		if (id === ZIP64_EXTRA) return Array.from({ length: want }, (_, i) => Number(extra.getBigUint64(p + 4 + 8 * i, true)));
		p += 4 + len;
	}
	throw new Error("artifact: no zip64 extra field");
}

/** Where `name` lies in the archive at `url`: stored, its data offset and size. */
export async function locateEntry(url: string, name: string): Promise<ArtifactEntry> {
	const tailResponse = await fetchRange(url, null, TAIL_BYTES);
	const archive = validator(tailResponse);
	const size = total(tailResponse);
	const tail = new DataView(await tailResponse.arrayBuffer());
	const tailStart = size - tail.byteLength;

	let eocd = tail.byteLength - 22;
	while (eocd >= 0 && tail.getUint32(eocd, true) !== SIG_EOCD) eocd--;
	if (eocd < 0) throw new Error("artifact: no end of central directory");
	let cdSize = tail.getUint32(eocd + 12, true), cdOffset = tail.getUint32(eocd + 16, true);
	if (cdOffset === U32_MAX || cdSize === U32_MAX) {
		const locator = eocd - 20;
		if (locator < 0 || tail.getUint32(locator, true) !== SIG_ZIP64_LOCATOR) throw new Error("artifact: no zip64 locator");
		const record = Number(tail.getBigUint64(locator + 8, true)) - tailStart;
		if (record < 0 || tail.getUint32(record, true) !== SIG_ZIP64_EOCD) throw new Error("artifact: zip64 record outside the tail");
		cdSize = Number(tail.getBigUint64(record + 40, true));
		cdOffset = Number(tail.getBigUint64(record + 48, true));
	}
	const cd = cdOffset >= tailStart
		? new DataView(tail.buffer, cdOffset - tailStart, cdSize)
		: new DataView(await (await fetchRange(url, cdOffset, cdOffset + cdSize - 1)).arrayBuffer());

	const decoder = new TextDecoder();
	for (let p = 0; p + 46 <= cd.byteLength;) {
		if (cd.getUint32(p, true) !== SIG_CENTRAL) throw new Error("artifact: broken central directory");
		const method = cd.getUint16(p + 10, true);
		const crc = cd.getUint32(p + 16, true);
		let compressed = cd.getUint32(p + 20, true), plain = cd.getUint32(p + 24, true);
		const nameLen = cd.getUint16(p + 28, true), extraLen = cd.getUint16(p + 30, true), commentLen = cd.getUint16(p + 32, true);
		let local = cd.getUint32(p + 42, true);
		const entryName = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
		if (entryName === name) {
			const wide = [plain, compressed, local].filter((v) => v === U32_MAX).length;
			if (wide) {
				const values = zip64Values(new DataView(cd.buffer, cd.byteOffset + p + 46 + nameLen, extraLen), wide);
				if (plain === U32_MAX) plain = values.shift()!;
				if (compressed === U32_MAX) compressed = values.shift()!;
				if (local === U32_MAX) local = values.shift()!;
			}
			if (method !== METHOD_STORED || compressed !== plain) throw new Error(`artifact: ${name} is compressed (method ${method})`);
			const header = new DataView(await (await fetchRange(url, local, local + LOCAL_HEADER_BYTES - 1)).arrayBuffer());
			if (header.getUint32(0, true) !== SIG_LOCAL) throw new Error(`artifact: no local header for ${name}`);
			const offset = local + LOCAL_HEADER_BYTES + header.getUint16(26, true) + header.getUint16(28, true);
			return { offset, size: plain, etag: `"${crc.toString(16).padStart(8, "0")}-${plain}"`, archive };
		}
		p += 46 + nameLen + extraLen + commentLen;
	}
	throw new Error(`artifact: no ${name} in the archive`);
}

/** One range of `size` bytes from a Range header (bytes=a-b, a-, -n), null without one, "invalid" past the end. */
function requestedRange(header: string | null, size: number): { start: number; end: number } | null | "invalid" {
	const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
	if (!m || (m[1] === "" && m[2] === "")) return null;
	const start = m[1] === "" ? Math.max(0, size - Number(m[2])) : Number(m[1]);
	const end = m[1] === "" || m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
	return start <= end ? { start, end } : "invalid";
}

const ISOLATION = {
	"cross-origin-opener-policy": "same-origin",
	"cross-origin-embedder-policy": "require-corp",
	"cross-origin-resource-policy": "same-origin",
};

/** A complete local copy of the image: its file and the archive ETag it came from. */
interface CachedCopy { etag: string; size: number; file: string }

/** The image `name` of `url` cached in `dir` (see the top). */
function imageCache(url: string, name: string, dir: string, log: (m: string) => void) {
	const index = path.join(dir, `${name}.json`);
	let copy: CachedCopy | null = null;
	let downloading = "";
	/** The download in progress: its part file and how many bytes of it are written. */
	let part: { etag: string; size: number; file: string; written: () => number } | null = null;

	const read = async (): Promise<CachedCopy | null> => {
		try {
			const c = JSON.parse(await readFile(index, "utf8")) as CachedCopy;
			return (await stat(c.file)).size === c.size ? c : null;
		} catch {
			return null;
		}
	};
	const loaded = read().then((c) => { copy = c; });

	async function download(e: ArtifactEntry): Promise<void> {
		const file = path.join(dir, `${name}.${createHash("sha256").update(e.etag).digest("hex").slice(0, 16)}`);
		await mkdir(dir, { recursive: true });
		log(`guest image: downloading ${e.size} bytes into ${file}`);
		const body = (await fetchRange(url, e.offset, e.offset + e.size - 1)).body!;
		const out = createWriteStream(`${file}.part`);
		part = { etag: e.etag, size: e.size, file: `${file}.part`, written: () => out.bytesWritten };
		try {
			await pipeline(Readable.fromWeb(body as never), out);
		} finally {
			part = null;
		}
		if ((await stat(`${file}.part`)).size !== e.size) throw new Error("incomplete download");
		await rename(`${file}.part`, file);
		await writeFile(index, JSON.stringify({ etag: e.etag, size: e.size, file }));
		// The copy before stays for the guests still reading it; older ones go.
		const previous = copy?.file;
		copy = { etag: e.etag, size: e.size, file };
		for (const f of await readdir(dir)) {
			const p = path.join(dir, f);
			if (f.startsWith(`${name}.`) && p !== file && p !== index && p !== previous) await rm(p, { force: true });
		}
		log(`guest image: ${file} complete`);
	}

	return {
		/** The local copy for `e` (the artifact now), starting its download when there is none. */
		async forEntry(e: ArtifactEntry): Promise<CachedCopy | null> {
			await loaded;
			if (copy?.etag === e.etag) return copy;
			if (downloading !== e.etag) {
				downloading = e.etag;
				download(e).catch((err: Error) => log(`guest image: download failed: ${err.message}`)).finally(() => { downloading = ""; });
			}
			return null;
		},
		/** The part of `e`'s download written so far, as a copy that holds bytes before `written`. */
		partial(e: ArtifactEntry): (CachedCopy & { written: number }) | null {
			return part?.etag === e.etag ? { etag: part.etag, size: part.size, file: part.file, written: part.written() } : null;
		},
		/** The last complete copy, for when the artifact cannot be reached. */
		async last(): Promise<CachedCopy | null> {
			await loaded;
			return copy;
		},
	};
}

/**
 * The file `name` of the artifact at `url`, one per image: `reply` answers a request for it, and
 * `ready` resolves whether it can be served without the artifact (with `cacheDir`: a complete local
 * copy exists, the newest artifact's download started otherwise; without: the artifact is there),
 * with the newest image's download progress.
 */
export function artifactImage(url: string, name: string, cacheDir = "", log: (m: string) => void = console.log) {
	let entry: Promise<ArtifactEntry> | null = null;
	let readAt = 0;
	const layout = (fresh = false) => {
		if (fresh || !entry || Date.now() - readAt > LAYOUT_TTL_MS) {
			const next = locateEntry(url, name);
			readAt = Date.now();
			// A failed check keeps the layout read before, if there is one.
			const before = entry;
			entry = before ? next.catch(() => before) : next;
			entry.catch(() => { entry = null; });
		}
		return entry;
	};
	const cache = cacheDir ? imageCache(url, name, cacheDir, log) : null;

	/** The answer for `want` of `size` bytes with `etag`, its body from `body` (start, end). */
	function answer(method: string, header: (name: string) => string | null, size: number, etag: string,
		body: (start: number, end: number) => Promise<ReadableStream | null>): Promise<Response> | Response {
		const want = requestedRange(header("range"), size);
		if (want === "invalid") {
			return new Response(null, { status: 416, headers: { ...ISOLATION, "content-range": `bytes */${size}` } });
		}
		const inm = header("if-none-match");
		if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
			return new Response(null, { status: 304, headers: { ...ISOLATION, etag, "cache-control": "no-cache" } });
		}
		const { start, end } = want ?? { start: 0, end: size - 1 };
		const headers: Record<string, string> = {
			...ISOLATION,
			"accept-ranges": "bytes",
			"cache-control": "no-cache",
			"content-type": "application/octet-stream",
			"content-length": String(end - start + 1),
			etag,
		};
		if (want) headers["content-range"] = `bytes ${start}-${end}/${size}`;
		if (method === "HEAD") return new Response(null, { status: want ? 206 : 200, headers });
		return body(start, end).then((b) => new Response(b, { status: want ? 206 : 200, headers }));
	}

	const fromFile = (c: CachedCopy) => async (start: number, end: number) =>
		Readable.toWeb(createReadStream(c.file, { start, end })) as ReadableStream;

	/** Whether the image can be served without the artifact, and the newest one's download progress. */
	async function ready(): Promise<{ ready: boolean; written: number; size: number }> {
		try {
			const e = await layout();
			if (!cache) return { ready: true, written: e.size, size: e.size };
			const local = await cache.forEntry(e);
			const part = cache.partial(e);
			return { ready: !!local || !!(await cache.last()), written: local ? e.size : part?.written ?? 0, size: e.size };
		} catch (err) {
			log(`guest image: ${(err as Error).message}`);
			const last = await cache?.last();
			return { ready: !!last, written: last?.size ?? 0, size: last?.size ?? 0 };
		}
	}

	async function reply(method: string, header: (name: string) => string | null): Promise<Response> {
		let e: ArtifactEntry;
		try {
			e = await layout();
		} catch (err) {
			const last = await cache?.last();
			if (!last) throw err;
			return answer(method, header, last.size, last.etag, fromFile(last));
		}
		const local = await cache?.forEntry(e);
		if (local) return answer(method, header, local.size, local.etag, fromFile(local));
		// A newer image is downloading: the last complete one is served until it is there.
		const last = await cache?.last();
		if (last) return answer(method, header, last.size, last.etag, fromFile(last));
		const partial = cache?.partial(e);
		const want = partial && requestedRange(header("range"), e.size);
		if (partial && want && want !== "invalid" && want.end < partial.written) {
			return answer(method, header, partial.size, partial.etag, fromFile(partial));
		}
		for (let attempt = 0; ; attempt++) {
			let stale = false;
			const r = await answer(method, header, e.size, e.etag, async (start, end) => {
				const upstream = await fetchRange(url, e.offset + start, e.offset + end);
				if (validator(upstream) === e.archive || attempt > 0) return upstream.body;
				void upstream.body?.cancel().catch(() => {});
				stale = true;
				return null;
			});
			if (!stale) return r;
			e = await layout(true);
		}
	}

	return { reply, ready };
}
