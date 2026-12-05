// Types of guest-websocket.js (an RFC 6455 client over vm.connect for the guest web windows).
import type { GuestSocket } from "../sdk.ts";

export function relayWebSocket(
	vm: { connect(port: number): Promise<GuestSocket> },
	port: number,
	path: string,
	protocols: string[],
	channel: MessagePort,
): Promise<void>;
