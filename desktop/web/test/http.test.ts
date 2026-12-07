// Unit test for fetchOver (js/core/http.ts) without a kernel: the request head it writes for the
// caller's headers, with a fake guest connection that answers 204.
//
//   node --test web/test/http.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { fetchOver, type GuestConnect } from "../../js/core/http.ts";

test("fetchOver: sends the caller's Origin and Host", async () => {
	let sent = "";
	const connect: GuestConnect = async () => ({
		readable: new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode("HTTP/1.1 204 No Content\r\n\r\n")); c.close(); } }),
		writable: new WritableStream({ write: (chunk) => { sent += new TextDecoder().decode(chunk); } }),
	});
	const headers = new Headers({ origin: "http://localhost:9121", host: "localhost:9121", "x-test": "1" });
	const r = await fetchOver(connect, "http://localhost:9121/webapp/window-session", { method: "POST", headers });
	assert.equal(r.status, 204);
	assert.match(sent, /^POST \/webapp\/window-session HTTP\/1\.1\r\nHost: localhost:9121\r\n/);
	assert.match(sent, /\r\norigin: http:\/\/localhost:9121\r\n/);
	assert.match(sent, /\r\nx-test: 1\r\n/);
	assert.equal(sent.match(/^host:/gim)?.length, 1);
});
