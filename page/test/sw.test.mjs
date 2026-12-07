// Unit test for the preview origin's service worker (preview/sw.js) without a browser: the worker
// runs in a node:vm context with a bridge frame that answers from a table and an in-memory Cache
// Storage.
//
//   node --test test/sw.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ORIGIN = "http://p9121.localhost:8077";
const SOURCE = readFileSync(new URL("../preview/sw.js", import.meta.url), "utf8");
const MAX_ENTRIES = Number(/IMMUTABLE_MAX_ENTRIES = (\d+)/.exec(SOURCE)[1]);

class MemoryCache {
	entries = new Map();
	async match(request) { return this.entries.get(request.url)?.response.clone(); }
	async put(request, response) {
		this.entries.delete(request.url);
		this.entries.set(request.url, { request, response: response.clone() });
	}
	async keys() { return [...this.entries.values()].map((e) => e.request); }
	async delete(request) { return this.entries.delete(request.url); }
}

/** The worker with a bridge answering `answers[path]` (status 200 unless given); its fetch handler and counters. */
function worker(answers) {
	const handlers = {};
	const cache = new MemoryCache();
	const asked = [];
	const bridge = {
		url: `${ORIGIN}/__kakurai/frame.html`,
		postMessage(message, [port]) {
			asked.push(`${message.method} ${message.path}`);
			const a = answers[message.path] ?? { status: 404, body: "" };
			port.postMessage({ status: a.status ?? 200, statusText: "", headers: a.headers ?? [], body: new TextEncoder().encode(a.body).buffer });
		},
	};
	const self = {
		location: { origin: ORIGIN },
		addEventListener: (type, fn) => { handlers[type] = fn; },
		skipWaiting() {},
		clients: { matchAll: async () => [bridge], claim: async () => {} },
	};
	vm.runInNewContext(SOURCE, {
		self, caches: { open: async () => cache }, console, URL, Headers, Request, Response, MessageChannel, TextEncoder,
		// The worker's reply timeouts must not keep the test process alive.
		setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
	});
	const fetch = async (path, init) => {
		let answer;
		handlers.fetch({ request: new Request(`${ORIGIN}${path}`, init), respondWith: (p) => { answer = p; } });
		return answer;
	};
	return { fetch, cache, asked };
}

const IMMUTABLE = [["cache-control", "public, max-age=31536000, immutable"], ["content-type", "text/javascript"]];

test("immutable GET answers come from the cache the second time", async () => {
	const w = worker({ "/assets/main-abc.js": { headers: IMMUTABLE, body: "main" } });
	assert.equal(await (await w.fetch("/assets/main-abc.js")).text(), "main");
	assert.equal(await (await w.fetch("/assets/main-abc.js")).text(), "main");
	assert.deepEqual(w.asked, ["GET /assets/main-abc.js"]);
});

test("answers without immutable, errors and other methods go to the guest every time", async () => {
	const w = worker({
		"/api/status": { headers: [["cache-control", "no-store"]], body: "{}" },
		"/assets/gone.js": { status: 500, headers: IMMUTABLE, body: "" },
		"/api/post": { headers: IMMUTABLE, body: "ok" },
	});
	for (let i = 0; i < 2; i++) {
		await w.fetch("/api/status");
		await w.fetch("/assets/gone.js");
		await w.fetch("/api/post", { method: "POST", body: "x" });
	}
	assert.equal(w.asked.length, 6);
	assert.equal(w.cache.entries.size, 0);
});

test("the cache keeps the newest entries up to its limit", async () => {
	const w = worker({ "/assets/new.js": { headers: IMMUTABLE, body: "new" } });
	for (let i = 0; i < MAX_ENTRIES + 5; i++) await w.cache.put(new Request(`${ORIGIN}/assets/old-${i}.js`), new Response("old"));
	await w.fetch("/assets/new.js");
	await new Promise((r) => setTimeout(r, 0));
	assert.equal(w.cache.entries.size, MAX_ENTRIES + 1);
	assert.ok(!w.cache.entries.has(`${ORIGIN}/assets/old-0.js`));
	assert.ok(w.cache.entries.has(`${ORIGIN}/assets/new.js`));
});

test("HTML gets the WebSocket shim, with the document's script nonce when it has one", async () => {
	const html = [["content-type", "text/html; charset=utf-8"]];
	const w = worker({
		"/": { headers: html, body: "<!doctype html><head><title>x</title></head><body></body>" },
		"/launch": { headers: html, body: '<!doctype html><title>x</title><script nonce="n0nce">go()</script>' },
	});
	assert.match(await (await w.fetch("/")).text(), /<head><script src="\/__kakurai\/ws-shim\.js"><\/script><title>/);
	assert.match(await (await w.fetch("/launch")).text(), /^<script nonce="n0nce" src="\/__kakurai\/ws-shim\.js"><\/script><!doctype/);
});
