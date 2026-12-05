// /healthz/guest: 200 once the guest image can be served without the artifact (with
// KAKURAI_GUEST_CACHE: the newest image is complete on disk; the first call starts its download),
// 503 before. A readiness probe on it makes a new pod download the image before it takes requests;
// without an artifact (local images) it is always 200.
import { defineHandler } from "nitro";
import { guest } from "./guest.ts";

export default defineHandler(async () => {
	const ok = !guest || (await guest.ready());
	return new Response(ok ? "ready\n" : "downloading the guest image\n", {
		status: ok ? 200 : 503,
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
	});
});
