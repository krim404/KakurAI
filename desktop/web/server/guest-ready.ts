// /healthz/guest: 200 once the guest image can be served without the artifact (with
// KAKURAI_GUEST_CACHE: a complete copy is on disk; the first call starts the newest image's
// download), 503 before; the body is JSON with the download's `written` and `size` bytes. A
// readiness probe on it makes a new pod download the image before it takes requests; without an
// artifact (local images) it is always 200.
import { defineHandler } from "nitro";
import { guest } from "./guest.ts";

export default defineHandler(async () => {
	const state = guest ? await guest.ready() : { ready: true, written: 0, size: 0 };
	return Response.json(state, { status: state.ready ? 200 : 503, headers: { "cache-control": "no-store" } });
});
