// Experiment analysis: loading recorded calls and computing statistics (Stage 7).
//
// Input: calls recorded by the app, either straight from this browser's storage
// or from exported CSV / JSON files (e.g. one export from each computer).
// Output: for every condition (C1-C3) x mode (P2P / forced TURN), the mean and
// sample standard deviation of each metric across runs, plus the relay overhead.

const METRICS = [
    { key: "setupMs", label: "Call setup", unit: "ms", decimals: 0 },
    { key: "iceGatheringMs", label: "ICE gathering", unit: "ms", decimals: 0 },
    { key: "rttMs", label: "RTT", unit: "ms", decimals: 1 },
    { key: "jitterMs", label: "Jitter", unit: "ms", decimals: 2 },
    { key: "lossPct", label: "Packet loss", unit: "%", decimals: 2 },
    { key: "bitrateKbps", label: "Audio bitrate", unit: "kbps", decimals: 1 },
    { key: "concealedPct", label: "Concealed audio", unit: "%", decimals: 2 },
];

const CONDITIONS = ["C1", "C2", "C3"];
const CONDITION_LABELS = { C1: "C1 · 0 ms, 0%", C2: "C2 · 100 ms, 2%", C3: "C3 · 200 ms, 5%" };
const MODES = ["p2p", "relay"];
const MODE_LABELS = { p2p: "Direct P2P", relay: "TURN relay" };

const NUMERIC_FIELDS = ["run", "setupMs", "iceGatheringMs", "durationS", "samples",
    "rttMs", "stunRttMs", "jitterMs", "lossPct", "bitrateKbps", "concealedPct",
    "packetsReceived", "packetsLost"];

// ---------- Loading ----------

// One flat object per call, the same shape as a row of the exported CSV.
function flattenRecord(record) {
    const flat = { ...record, ...(record.summary || {}) };
    if (Array.isArray(record.samples)) flat.samples = record.samples.length;
    delete flat.summary;
    return normalizeRow(flat);
}

function normalizeRow(row) {
    const out = { ...row };
    for (const field of NUMERIC_FIELDS) {
        const v = out[field];
        out[field] = v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
    }
    out.condition = out.condition || null;
    return out;
}

// Small CSV reader for our own export format (handles quoted cells).
function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ",") { row.push(cell); cell = ""; }
        else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i++;
            row.push(cell); cell = "";
            if (row.some((c) => c !== "")) rows.push(row);
            row = [];
        } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }

    const [header, ...body] = rows;
    if (!header || !header.includes("id")) throw new Error("This CSV doesn't look like a ConnectNow export (no 'id' column).");
    return body.map((cells) => normalizeRow(Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]))));
}

function parseFile(name, text) {
    if (name.toLowerCase().endsWith(".json")) {
        const data = JSON.parse(text);
        if (!Array.isArray(data)) throw new Error("Expected a list of calls in " + name);
        return data.map(flattenRecord);
    }
    return parseCsv(text);
}

// Same call loaded twice (e.g. from storage and from a file) is kept once.
function mergeCalls(...lists) {
    const byId = new Map();
    for (const list of lists) for (const call of list) if (call.id) byId.set(call.id, call);
    return [...byId.values()].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

// ---------- Statistics ----------

function mean(values) {
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

// Sample standard deviation (divides by n - 1): the runs are a sample of all
// possible runs. Needs at least 2 values.
function sampleSd(values) {
    if (values.length < 2) return null;
    const m = mean(values);
    return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1));
}

function modeOf(call) {
    return call.icePolicy === "relay" ? "relay" : "p2p";
}

// Groups calls by condition x mode and computes mean/SD for every metric.
// role: "caller" | "callee" | "both"
function analyze(calls, role) {
    const used = calls.filter((c) => c.condition && CONDITIONS.includes(c.condition) &&
        (role === "both" || c.role === role));

    const warnings = [];
    const skipped = calls.length - used.length;

    for (const c of used) {
        // Forced relay must actually use TURN; P2P mode that ended up on TURN isn't direct.
        if (modeOf(c) === "relay" && c.path && c.path !== "relay") {
            warnings.push(`${c.condition} run ${c.run ?? "?"} (${c.role}) was in relay mode but connected directly.`);
        }
        if (modeOf(c) === "p2p" && c.path === "relay") {
            warnings.push(`${c.condition} run ${c.run ?? "?"} (${c.role}) was in P2P mode but went through TURN.`);
        }
        if (c.durationS !== null && c.durationS < 30) {
            warnings.push(`${c.condition} run ${c.run ?? "?"} (${c.role}) lasted only ${c.durationS} s (aim for 30 s or more).`);
        }
    }

    const groups = [];
    for (const condition of CONDITIONS) {
        for (const mode of MODES) {
            const runs = used.filter((c) => c.condition === condition && modeOf(c) === mode);
            const stats = {};
            for (const m of METRICS) {
                const values = runs.map((r) => r[m.key]).filter((v) => typeof v === "number");
                stats[m.key] = { n: values.length, mean: mean(values), sd: sampleSd(values) };
            }
            groups.push({ condition, mode, runs: runs.length, stats });
            if (runs.length > 0 && runs.length < 3) {
                warnings.push(`${condition} ${MODE_LABELS[mode]} has ${runs.length} run${runs.length > 1 ? "s" : ""}; the plan is 3.`);
            }
        }
    }

    // Relay overhead: TURN mean minus P2P mean, per condition
    const overhead = CONDITIONS.map((condition) => {
        const p2p = groups.find((g) => g.condition === condition && g.mode === "p2p");
        const relay = groups.find((g) => g.condition === condition && g.mode === "relay");
        const delta = (key) => {
            const a = p2p.stats[key].mean;
            const b = relay.stats[key].mean;
            return a === null || b === null ? null : b - a;
        };
        return { condition, rttMs: delta("rttMs"), setupMs: delta("setupMs"), jitterMs: delta("jitterMs") };
    });

    return { used: used.length, skipped, groups, overhead, warnings };
}

// ---------- Formatting ----------

function formatNumber(value, decimals) {
    return value === null || value === undefined ? "–" : value.toFixed(decimals);
}

function formatMeanSd(stat, decimals) {
    if (stat.mean === null) return "–";
    return stat.sd === null
        ? formatNumber(stat.mean, decimals)
        : `${formatNumber(stat.mean, decimals)} ± ${formatNumber(stat.sd, decimals)}`;
}

function formatSigned(value, decimals) {
    if (value === null) return "–";
    return (value > 0 ? "+" : "") + value.toFixed(decimals);
}
