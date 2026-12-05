// SPDX-License-Identifier: MIT
// A NetBackend across a MessagePort: portBackend() is the worker's end (the NetStack's backend in
// a kernel worker), serveBackend() the owner's, which answers it with a backend of its own (a
// policy, routes answered by fetch(), Wisp). So a page's backend, with its functions and its
// user prompts, serves a kernel that runs in a worker (NetSpec backend kind "port").
//
// Messages, worker to owner: connect {id, host, port}, write {id, data}, end {id},
// destroy {id}, pause {id}, resume {id}, lookup {rid, name}.
// Owner to worker: open {id}, data {id, data}, eof {id}, drain {id, buffered},
// close {id, error, code}, lookup-result {rid, addrs | error}.
// Data is transferred. TCP only: the backend has no udp(), so the guest's UDP other than DNS
// is refused (ICMP port unreachable).
import type { NetBackend, NetConnection, NetConnectionEvents } from "./net.ts";

type ToOwner =
	| { op: "connect"; id: number; host: string; port: number }
	| { op: "write"; id: number; data: Uint8Array }
	| { op: "end" | "destroy" | "pause" | "resume"; id: number }
	| { op: "lookup"; rid: number; name: string };

type ToWorker =
	| { op: "open" | "eof"; id: number }
	| { op: "data"; id: number; data: Uint8Array }
	| { op: "drain"; id: number; buffered: number }
	| { op: "close"; id: number; error: string | null; code?: string }
	| { op: "lookup-result"; rid: number; addrs?: string[]; error?: string };

/** The worker's end: a backend whose connections and lookups the owner's serveBackend() answers. */
export function portBackend(port: MessagePort): NetBackend {
	const conns = new Map<number, { ev: NetConnectionEvents; buffered: number }>();
	const lookups = new Map<number, { resolve: (a: string[]) => void; reject: (e: Error) => void }>();
	let nextId = 1;
	const send = (m: ToOwner, transfer: Transferable[] = []) => port.postMessage(m, transfer);
	port.onmessage = ({ data: m }: MessageEvent<ToWorker>) => {
		if (m.op === "lookup-result") {
			const l = lookups.get(m.rid);
			lookups.delete(m.rid);
			if (m.addrs) l?.resolve(m.addrs);
			else l?.reject(new Error(m.error ?? "lookup failed"));
			return;
		}
		const c = conns.get(m.id);
		if (!c) return;
		switch (m.op) {
			case "open": c.ev.onConnect(); break;
			case "data": c.ev.onData(m.data); break;
			case "eof": c.ev.onEnd(); break;
			case "drain": c.buffered = m.buffered; c.ev.onDrain(); break;
			case "close":
				conns.delete(m.id);
				c.ev.onClose(m.error === null ? null : Object.assign(new Error(m.error), m.code ? { code: m.code } : {}));
				break;
		}
	};
	return {
		connect({ host, port: p }, ev): NetConnection {
			const id = nextId++;
			const state = { ev, buffered: 0 };
			conns.set(id, state);
			send({ op: "connect", id, host, port: p });
			return {
				write(data) {
					state.buffered += data.byteLength;
					const copy = data.slice();
					send({ op: "write", id, data: copy }, [copy.buffer]);
				},
				end() { send({ op: "end", id }); },
				destroy() { conns.delete(id); send({ op: "destroy", id }); },
				pause() { send({ op: "pause", id }); },
				resume() { send({ op: "resume", id }); },
				get buffered() { return state.buffered; },
			};
		},
		lookup(name) {
			const rid = nextId++;
			return new Promise((resolve, reject) => {
				lookups.set(rid, { resolve, reject });
				send({ op: "lookup", rid, name });
			});
		},
		close() {
			port.close();
		},
	};
}

/** The owner's end: answers portBackend()'s connections and lookups with `backend`. */
export function serveBackend(port: MessagePort, backend: NetBackend): void {
	const conns = new Map<number, NetConnection>();
	const send = (m: ToWorker, transfer: Transferable[] = []) => port.postMessage(m, transfer);
	port.onmessage = ({ data: m }: MessageEvent<ToOwner>) => {
		switch (m.op) {
			case "connect": {
				const conn = backend.connect({ host: m.host, port: m.port }, {
					onConnect: () => send({ op: "open", id: m.id }),
					onData: (data) => {
						const copy = data.slice();
						send({ op: "data", id: m.id, data: copy }, [copy.buffer]);
					},
					onEnd: () => send({ op: "eof", id: m.id }),
					onDrain: () => send({ op: "drain", id: m.id, buffered: conns.get(m.id)?.buffered ?? 0 }),
					onClose: (error) => {
						conns.delete(m.id);
						send({ op: "close", id: m.id, error: error ? error.message : null, code: (error as { code?: string } | null)?.code });
					},
				});
				conns.set(m.id, conn);
				break;
			}
			case "write": {
				const conn = conns.get(m.id);
				conn?.write(m.data);
				// The worker's buffered count follows this side's after every write.
				if (conn) send({ op: "drain", id: m.id, buffered: conn.buffered });
				break;
			}
			case "end": conns.get(m.id)?.end(); break;
			case "destroy": conns.get(m.id)?.destroy(); conns.delete(m.id); break;
			case "pause": conns.get(m.id)?.pause(); break;
			case "resume": conns.get(m.id)?.resume(); break;
			case "lookup":
				backend.lookup(m.name).then(
					(addrs) => send({ op: "lookup-result", rid: m.rid, addrs }),
					(e: unknown) => send({ op: "lookup-result", rid: m.rid, error: (e as Error)?.message ?? String(e) }),
				);
				break;
		}
	};
}
