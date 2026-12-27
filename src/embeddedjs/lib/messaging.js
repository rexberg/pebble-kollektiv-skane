// AppMessage wrapper: queues writes until the link is writable, dispatches by TYPE.
import Message from "pebble/message";
import { VER } from "./protocol";

export default class Link {
	#msg; #queue = []; #writable = false; #connected = false; #retry = null; #retryMs = 250;
	constructor({ onMessage, onConnect, onDisconnect }) {
		this.onMessage = onMessage;
		this.onConnect = onConnect;
		this.onDisconnect = onDisconnect;
		const link = this;
		this.#msg = new Message({
			keys: ["TYPE", "VER", "SEQ", "DATA"],
			input: 2048,	// a 10-row board is < 1 KB; default max (8 KB each way) wastes heap
			output: 256,
			onReadable() {
				const m = this.read();
				const type = m.get("TYPE"), ver = m.get("VER");
				if (ver !== undefined && ver !== VER)
					console.log(`protocol mismatch: phone v${ver}, watch v${VER}`);
				try { link.onMessage?.(type, m.get("DATA") ?? ""); }
				catch (e) { console.log("message handler error: " + e); }
			},
			onWritable() {
				// Fires both when the link comes up and after each completed write.
				link.#writable = true;
				if (!link.#connected) {
					link.#connected = true;
					link.onConnect?.();
				}
				link.#flush();
			},
			onSuspend() {
				link.#writable = false;
				if (link.#connected) {
					link.#connected = false;
					link.onDisconnect?.();
				}
			}
		});
	}
	get connected() { return this.#connected; }
	send(type, data = "") {
		// Replace an identical pending request instead of piling up.
		this.#queue = this.#queue.filter(q => !(q.type === type && q.data === data));
		this.#queue.push({ type, data: String(data) });
		this.#flush();
	}
	#flush() {
		while (this.#writable && this.#queue.length) {
			const q = this.#queue[0];
			try {
				this.#msg.write(new Map([["TYPE", q.type], ["VER", VER], ["DATA", q.data]]));
				this.#queue.shift();
				this.#writable = false;		// wait for next onWritable before sending again
				this.#retryMs = 250;
			}
			catch (e) {
				// Fails while the phone's JS is starting or a message is being handled ("output_begin
				// failed"). No onWritable follows a failed write, so retry on a timer.
				console.log("write failed: " + e);
				if (!this.#retry) {
					this.#retry = setTimeout(() => { this.#retry = null; this.#flush(); }, this.#retryMs);
					this.#retryMs = Math.min(4000, this.#retryMs * 2);
				}
				return;
			}
		}
	}
}
