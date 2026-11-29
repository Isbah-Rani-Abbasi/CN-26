// Analysis page UI (Stage 7): tables, charts and exports.

const $ = (id) => document.getElementById(id);
const ui = {
    fileInput: $("fileInput"),
    reloadBtn: $("reloadBtn"),
    clearFilesBtn: $("clearFilesBtn"),
    roleSelect: $("roleSelect"),
    dataStatus: $("dataStatus"),
    warnings: $("warnings"),
    resultsHead: $("resultsHead"),
    resultsBody: $("resultsBody"),
    overheadBody: $("overheadBody"),
    charts: $("charts"),
    tooltip: $("tooltip"),
    exportResultsBtn: $("exportResultsBtn"),
    copyMarkdownBtn: $("copyMarkdownBtn"),
};

let storedCalls = [];   // from this browser's localStorage
let fileCalls = [];     // from loaded export files
let fileNames = [];
let result = null;      // last analyze() output

// ---------- Data ----------

function loadStored() {
    storedCalls = Recorder.load().map(flattenRecord);
}

async function loadFiles(files) {
    const errors = [];
    for (const file of files) {
        try {
            fileCalls.push(...parseFile(file.name, await file.text()));
            fileNames.push(file.name);
        } catch (err) {
            errors.push(`${file.name}: ${err.message}`);
        }
    }
    if (errors.length) alert("Some files could not be read:\n" + errors.join("\n"));
}

function update() {
    const calls = mergeCalls(storedCalls, fileCalls);
    const role = ui.roleSelect.value;
    result = analyze(calls, role);

    ui.dataStatus.textContent =
        `${calls.length} call${calls.length === 1 ? "" : "s"} loaded ` +
        `(${storedCalls.length} from this browser` +
        (fileNames.length ? `, ${fileCalls.length} from ${fileNames.join(", ")}` : "") + ")" +
        (storedCalls.length + fileCalls.length > calls.length ? "; the same call in several sources is counted once. " : ". ") +
        `${result.used} used for "${ui.roleSelect.selectedOptions[0].text.toLowerCase()}"` +
        (result.skipped ? `; ${result.skipped} left out (no condition label, or the other side).` : ".");

    ui.warnings.replaceChildren(...[...new Set(result.warnings)].map((w) => {
        const li = document.createElement("li");
        li.textContent = "⚠ " + w;
        return li;
    }));

    renderResults();
    renderOverhead();
    renderCharts();
}

// ---------- Tables ----------

function cell(tag, text, className) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    return el;
}

function swatchLabel(mode) {
    const td = document.createElement("td");
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = mode === "p2p" ? "var(--series-1)" : "var(--series-2)";
    td.append(sw, MODE_LABELS[mode]);
    return td;
}

function renderResults() {
    const head = document.createElement("tr");
    head.append(cell("th", "Condition"), cell("th", "Mode"), cell("th", "Runs"),
        ...METRICS.map((m) => cell("th", `${m.label} (${m.unit})`)));
    ui.resultsHead.replaceChildren(head);

    ui.resultsBody.replaceChildren(...result.groups.map((g) => {
        const tr = document.createElement("tr");
        if (g.mode === "p2p") tr.className = "group-start";
        tr.append(cell("td", g.mode === "p2p" ? CONDITION_LABELS[g.condition] : ""), swatchLabel(g.mode),
            cell("td", g.runs || "–"),
            ...METRICS.map((m) => cell("td", formatMeanSd(g.stats[m.key], m.decimals))));
        return tr;
    }));
}

function renderOverhead() {
    ui.overheadBody.replaceChildren(...result.overhead.map((o) => {
        const tr = document.createElement("tr");
        tr.append(cell("td", CONDITION_LABELS[o.condition]),
            cell("td", formatSigned(o.rttMs, 1)), cell("td", formatSigned(o.setupMs, 0)),
            cell("td", formatSigned(o.jitterMs, 2)));
        return tr;
    }));
}

// ---------- Charts: grouped bars with ± SD whiskers ----------

const CHART_METRICS = ["rttMs", "jitterMs", "lossPct", "setupMs"];
const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
}

// Round axis maximum and step, e.g. max 187 -> ticks 0, 50, 100, 150, 200
function niceScale(max) {
    if (!max || max <= 0) return { top: 1, step: 0.25 };
    const rough = max / 4;
    const pow = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((f) => f * pow).find((s) => s >= rough);
    return { top: Math.ceil(max / step) * step, step };
}

// Bar with 4px rounded top corners, flat on the baseline
function barPath(x, y, w, h) {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function renderCharts() {
    ui.charts.replaceChildren(...CHART_METRICS.map((key) => {
        const metric = METRICS.find((m) => m.key === key);
        const wrap = document.createElement("div");
        wrap.className = "chart";
        // (setup time exists only in the caller's recordings)
        wrap.append(cell("h3", `${metric.label} (${metric.unit})` + (key === "setupMs" ? " · caller only" : "")));

        const W = 360, H = 220, left = 44, right = 8, top = 10, bottom = 28;
        const plotW = W - left - right, plotH = H - top - bottom;
        const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
            "aria-label": `${metric.label} by condition, Direct P2P vs TURN relay` });

        const groups = result.groups;
        const maxVal = Math.max(0, ...groups.map((g) => {
            const s = g.stats[key];
            return s.mean === null ? 0 : s.mean + (s.sd || 0);
        }));
        const { top: yTop, step } = niceScale(maxVal * 1.05);
        const y = (v) => top + plotH - (v / yTop) * plotH;

        // Grid + y labels
        for (let v = 0; v <= yTop + step / 2; v += step) {
            svg.append(svgEl("line", { x1: left, x2: W - right, y1: y(v), y2: y(v),
                stroke: v === 0 ? "var(--text-muted)" : "var(--grid)", "stroke-width": 1 }));
            const label = svgEl("text", { x: left - 6, y: y(v) + 4, "text-anchor": "end", class: "axis-label" });
            label.textContent = +v.toFixed(3);
            svg.append(label);
        }

        const groupW = plotW / CONDITIONS.length;
        const barW = Math.min(34, groupW * 0.3);
        const gap = 2; // surface gap between the two bars

        CONDITIONS.forEach((condition, ci) => {
            const cx = left + groupW * ci + groupW / 2;
            const condLabel = svgEl("text", { x: cx, y: H - 8, "text-anchor": "middle", class: "cond-label" });
            condLabel.textContent = condition;
            svg.append(condLabel);

            MODES.forEach((mode, mi) => {
                const g = groups.find((gr) => gr.condition === condition && gr.mode === mode);
                const s = g.stats[key];
                const x = mi === 0 ? cx - barW - gap / 2 : cx + gap / 2;
                const color = mode === "p2p" ? "var(--series-1)" : "var(--series-2)";

                if (s.mean !== null) {
                    const h = Math.max(0, (s.mean / yTop) * plotH);
                    if (h > 0) svg.append(svgEl("path", { d: barPath(x, y(s.mean), barW, h), fill: color, class: "bar" }));
                    if (s.sd !== null && s.sd > 0) {
                        const wx = x + barW / 2;
                        const lo = y(Math.max(0, s.mean - s.sd)), hi = y(s.mean + s.sd);
                        svg.append(svgEl("line", { x1: wx, x2: wx, y1: lo, y2: hi, stroke: "var(--text-secondary)", "stroke-width": 1.5 }));
                        for (const yy of [lo, hi]) {
                            svg.append(svgEl("line", { x1: wx - 5, x2: wx + 5, y1: yy, y2: yy, stroke: "var(--text-secondary)", "stroke-width": 1.5 }));
                        }
                    }
                }

                // Hover target: the whole column, bigger than the bar
                const hit = svgEl("rect", { x: x - gap / 2, y: top, width: barW + gap, height: plotH, class: "hit" });
                hit.addEventListener("mousemove", (e) => showTooltip(e, condition, mode, metric, s, svg, x));
                hit.addEventListener("mouseleave", () => hideTooltip(svg));
                svg.append(hit);
            });
        });

        wrap.append(svg);
        return wrap;
    }));
}

function showTooltip(event, condition, mode, metric, stat, svg, x) {
    svg.querySelectorAll(".bar").forEach((b) => b.classList.toggle("dim", b.getAttribute("d").indexOf(`M${x},`) !== 0));
    const lines = stat.mean === null
        ? ["No runs yet"]
        : [`Mean: ${formatNumber(stat.mean, metric.decimals)} ${metric.unit}`,
           `SD: ${formatNumber(stat.sd, metric.decimals)} ${stat.sd === null ? "(needs 2+ runs)" : metric.unit}`,
           `Runs: ${stat.n}`];
    ui.tooltip.replaceChildren(cell("b", `${CONDITION_LABELS[condition]} · ${MODE_LABELS[mode]}`));
    for (const line of lines) ui.tooltip.append(document.createElement("br"), line);
    ui.tooltip.hidden = false;
    const pad = 14;
    const rect = ui.tooltip.getBoundingClientRect();
    let left = event.clientX + pad;
    if (left + rect.width > window.innerWidth - 8) left = event.clientX - rect.width - pad;
    ui.tooltip.style.left = left + "px";
    ui.tooltip.style.top = Math.max(8, event.clientY - rect.height - pad) + "px";
}

function hideTooltip(svg) {
    ui.tooltip.hidden = true;
    svg.querySelectorAll(".bar").forEach((b) => b.classList.remove("dim"));
}

// ---------- Exports ----------

function resultRows() {
    const header = ["condition", "mode", "runs"];
    for (const m of METRICS) header.push(`${m.key}_mean`, `${m.key}_sd`);
    const rows = result.groups.map((g) => {
        const row = [g.condition, MODE_LABELS[g.mode], g.runs];
        for (const m of METRICS) {
            const s = g.stats[m.key];
            row.push(s.mean === null ? "" : +s.mean.toFixed(4), s.sd === null ? "" : +s.sd.toFixed(4));
        }
        return row;
    });
    return { header, rows };
}

ui.exportResultsBtn.addEventListener("click", () => {
    const { header, rows } = resultRows();
    const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    Recorder.download(`connectnow-results-${ui.roleSelect.value}-${stamp}.csv`, csv, "text/csv");
});

ui.copyMarkdownBtn.addEventListener("click", async () => {
    const header = ["Condition", "Mode", "Runs", ...METRICS.map((m) => `${m.label} (${m.unit})`)];
    const lines = [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`];
    for (const g of result.groups) {
        lines.push(`| ${[CONDITION_LABELS[g.condition], MODE_LABELS[g.mode], g.runs,
            ...METRICS.map((m) => formatMeanSd(g.stats[m.key], m.decimals))].join(" | ")} |`);
    }
    const text = lines.join("\n") + "\n";
    try {
        await navigator.clipboard.writeText(text);
        ui.copyMarkdownBtn.textContent = "Copied!";
    } catch {
        prompt("Copy this table:", text);
    }
    setTimeout(() => (ui.copyMarkdownBtn.textContent = "Copy as Markdown"), 1500);
});

// ---------- Controls ----------

ui.fileInput.addEventListener("change", async () => {
    await loadFiles([...ui.fileInput.files]);
    ui.fileInput.value = ""; // allow loading the same file again
    update();
});

ui.reloadBtn.addEventListener("click", () => {
    loadStored();
    update();
});

ui.clearFilesBtn.addEventListener("click", () => {
    fileCalls = [];
    fileNames = [];
    update();
});

ui.roleSelect.addEventListener("change", update);

// ---------- Start ----------

loadStored();
update();
