// Signaling client: talks to the WebSocket signaling server (Member 2).
//
// Every message is JSON: { type, room, data }
//   send("offer", sdp)              -> {"type":"offer","room":"room123","data":{...}}
//   on("offer", (msg) => ...)       -> runs when an "offer" arrives
//   on("*", (msg) => ...)           -> runs for every message (used by the event log)
//
// Special event "disconnected" fires if the connection to the server drops.

class Signaling {
    constructor(url) {
        this.url = url;
        this.room = null;
        this.ws = null;
        this.handlers = {};
    }

    // Opens the WebSocket. Resolves when connected, rejects if it can't connect.
    connect() {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(this.url);
            this.ws = ws;

            ws.onopen = () => resolve();
            ws.onerror = () => reject(new Error("Could not connect to " + this.url));
            ws.onclose = () => {
                this.ws = null;
                this.emit({ type: "disconnected" });
            };
            ws.onmessage = (event) => {
                let msg;
                try {
                    msg = JSON.parse(event.data);
                } catch {
                    return; // ignore anything that isn't JSON
                }
                this.emit(msg);
            };
        });
    }

    join(room) {
        this.room = room;
        this.send("join");
    }

    send(type, data) {
        if (this.ws?.readyState !== WebSocket.OPEN) return false;
        const msg = { type, room: this.room };
        if (data !== undefined) msg.data = data;
        this.ws.send(JSON.stringify(msg));
        this.emit({ ...msg, outgoing: true }, "*"); // let the event log see outgoing messages
        return true;
    }

    on(type, handler) {
        (this.handlers[type] ||= []).push(handler);
    }

    // Calls the handlers for msg.type and the "*" handlers.
    // If onlyType is given, only handlers for that type run.
    emit(msg, onlyType) {
        const types = onlyType ? [onlyType] : [msg.type, "*"];
        for (const type of types) {
            for (const handler of this.handlers[type] || []) handler(msg);
        }
    }

    // Closes on purpose (Leave button): no "disconnected" event.
    close() {
        if (!this.ws) return;
        this.ws.onclose = null;
        this.ws.close();
        this.ws = null;
        this.room = null;
    }
}
