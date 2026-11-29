// Saves every connected call with its metrics, for the experiments (Stage 6).
//
// Calls are kept in the browser's localStorage, so they survive page reloads.
// Export them as:
//   CSV  one row per call with the call's average values (open in Excel, or use
//        for the mean / standard deviation across the 3 runs of each condition)
//   JSON every call with all of its per-second samples
//
// Each browser records what IT measured, so export from both sides if needed.

const Recorder = {
    // Each call is stored under its own key. Two tabs on one PC share storage,
    // and both save at the same moment when a call ends; separate keys mean
    // neither can overwrite the other's record.
    PREFIX: "connectnow.call.",
    MAX_SAMPLES: 3600, // one hour at 1 sample/s, keeps storage small

    // All recorded calls, oldest first
    load() {
        const calls = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key.startsWith(this.PREFIX)) continue;
            try {
                calls.push(JSON.parse(localStorage.getItem(key)));
            } catch {
                // skip a damaged entry
            }
        }
        return calls.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    },

    add(record) {
        try {
            localStorage.setItem(this.PREFIX + record.id, JSON.stringify(record));
        } catch (err) {
            throw new Error("Browser storage is full. Export and clear the recordings. (" + err.name + ")");
        }
    },

    clear() {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
            if (localStorage.key(i).startsWith(this.PREFIX)) keys.push(localStorage.key(i));
        }
        keys.forEach((key) => localStorage.removeItem(key));
    },

    // Average of each metric over the call. First samples without a value are skipped.
    summarize(samples) {
        const mean = (key) => {
            const values = samples.map((s) => s[key]).filter((v) => typeof v === "number");
            return values.length ? round(values.reduce((a, b) => a + b, 0) / values.length, 2) : null;
        };
        const last = samples[samples.length - 1];
        return {
            rttMs: mean("rttMs"),
            stunRttMs: mean("stunRttMs"),
            jitterMs: mean("jitterMs"),
            // Loss for the whole call = the final cumulative value (proposal's formula)
            lossPct: last ? last.lossPct : null,
            bitrateKbps: mean("bitrateKbps"),
            concealedPct: last ? last.concealedPct : null,
            packetsReceived: last ? last.packetsReceived : null,
            packetsLost: last ? last.packetsLost : null,
            videoKbps: mean("videoKbps"),   // null for voice-only calls
            videoFps: mean("videoFps"),
        };
    },

    CSV_COLUMNS: [
        "id", "startedAt", "role", "room", "condition", "run", "icePolicy", "path", "codec",
        "setupMs", "iceGatheringMs", "durationS", "samples",
        "rttMs", "stunRttMs", "jitterMs", "lossPct", "bitrateKbps", "concealedPct",
        "packetsReceived", "packetsLost", "videoKbps", "videoFps",
    ],

    toCsv(calls) {
        const rows = [this.CSV_COLUMNS.join(",")];
        for (const call of calls) {
            const flat = { ...call, ...call.summary, samples: call.samples.length };
            rows.push(this.CSV_COLUMNS.map((col) => csvCell(flat[col])).join(","));
        }
        return rows.join("\r\n") + "\r\n";
    },

    download(filename, text, type) {
        const url = URL.createObjectURL(new Blob([text], { type }));
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
};

function csvCell(value) {
    if (value === null || value === undefined) return "";
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
