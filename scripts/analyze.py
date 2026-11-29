#!/usr/bin/env python3
"""Summarise the experiment runs exported from the app (Recorded calls -> Export CSV).

usage:  python3 scripts/analyze.py experimental-evaluation/h1.csv experimental-evaluation/h2.csv [--skip-turn=C3]
output: experimental-evaluation/summary.csv   mean / std per path x condition
        experimental-evaluation/results.md    the same as a Markdown table (for the report/README)
        experimental-evaluation/charts.png    all metrics + TURN extra delay (needs python3-matplotlib)

One "run" = one call. Each call is recorded by BOTH browsers:
  caller (h1) row -> call setup time (measured offer -> connected), its received direction
  callee (h2) row -> its received direction
Per run we take: setup = caller value; RTT, jitter, loss, concealed audio, bitrates = average of the
two directions. Mean and sample standard deviation are then taken over the 3 runs of each cell.
Rows without a condition (normal calls, tests) are ignored. If a run was repeated, the latest one counts.
"""
import csv, math, sys, pathlib, statistics

if len(sys.argv) < 2:
    sys.exit(__doc__)
# optional: --skip-turn=C3  leaves a condition out of the TURN extra-delay comparison
# (use it when one cell was recorded with the wrong impairment)
skip_turn = {c for a in sys.argv[1:] if a.startswith("--skip-turn=") for c in a.split("=", 1)[1].split(",")}
files = [pathlib.Path(p) for p in sys.argv[1:] if not p.startswith("--")]
outdir = files[0].parent

rows = []
for f in files:
    with open(f, newline="", encoding="utf-8") as fh:
        rows += list(csv.DictReader(fh))

def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None

# latest record per (path, condition, run, role)
latest = {}
for r in rows:
    if not r.get("condition"):
        continue
    path = "Relay" if r.get("icePolicy") == "relay" else "Direct"
    key = (path, r["condition"], int(float(r["run"] or 0)), r["role"])
    if key not in latest or r["startedAt"] > latest[key]["startedAt"]:
        latest[key] = r

runs = {}   # (path, condition, run) -> metrics
for (path, cond, run, role), r in latest.items():
    runs.setdefault((path, cond, run), {})[role] = r

METRICS = [  # (key, label, unit)
    ("setupMs", "Call setup", "ms"), ("iceGatheringMs", "ICE gathering", "ms"), ("rttMs", "RTT", "ms"),
    ("jitterMs", "Jitter", "ms"), ("lossPct", "Packet loss", "%"), ("concealedPct", "Concealed audio", "%"),
    ("bitrateKbps", "Audio bitrate", "kbps"), ("videoKbps", "Video bitrate", "kbps"),
]

def run_value(sides, key):
    if key == "setupMs":
        return num(sides.get("caller", {}).get(key))
    vals = [num(s.get(key)) for s in sides.values()]
    vals = [v for v in vals if v is not None]
    return sum(vals) / len(vals) if vals else None

cells = {}  # (path, condition) -> {metric: [run values]}
for (path, cond, run), sides in sorted(runs.items()):
    c = cells.setdefault((path, cond), {m[0]: [] for m in METRICS})
    for key, *_ in METRICS:
        v = run_value(sides, key)
        if v is not None:
            c[key].append(v)

def mean_sd(vals):
    if not vals:
        return None, None
    return statistics.mean(vals), (statistics.stdev(vals) if len(vals) > 1 else 0.0)

order = [(p, c) for p in ("Direct", "Relay") for c in ("C1", "C2", "C3") if (p, c) in cells]

with open(outdir / "summary.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["path", "condition", "runs"] + [f"{k}_{s}" for k, *_ in METRICS for s in ("mean", "std")])
    for p, c in order:
        n = max(len(v) for v in cells[(p, c)].values())
        out = [p, c, n]
        for key, *_ in METRICS:
            m, s = mean_sd(cells[(p, c)][key])
            out += ["" if m is None else round(m, 2), "" if s is None else round(s, 2)]
        w.writerow(out)

def fmt(m, s, digits):
    return "–" if m is None else f"{m:.{digits}f} ± {s:.{digits}f}"

lines = ["| Path | Cond. | Runs | " + " | ".join(f"{lab} ({u})" for _, lab, u in METRICS) + " |",
         "|" + "---|" * (3 + len(METRICS))]
for p, c in order:
    n = max(len(v) for v in cells[(p, c)].values())
    vals = []
    for key, _, unit in METRICS:
        m, s = mean_sd(cells[(p, c)][key])
        vals.append(fmt(m, s, 0 if key in ("setupMs", "iceGatheringMs", "videoKbps") else 2 if unit == "%" else 1))
    lines.append(f"| {p} | {c} | {n} | " + " | ".join(vals) + " |")
# extra delay added by the TURN relay = relay RTT - direct RTT (same condition)
turn = {}
tlines = ["| Cond. | Direct RTT (ms) | Relay RTT (ms) | TURN extra delay (ms) |", "|---|---|---|---|"]
for c in ("C1", "C2", "C3"):
    if c not in skip_turn and ("Direct", c) in cells and ("Relay", c) in cells:
        md, sd = mean_sd(cells[("Direct", c)]["rttMs"]); mr, sr = mean_sd(cells[("Relay", c)]["rttMs"])
        if md is not None and mr is not None:
            turn[c] = (mr - md, math.sqrt(sd ** 2 + sr ** 2))
            tlines.append(f"| {c} | {md:.1f} ± {sd:.1f} | {mr:.1f} ± {sr:.1f} | {mr - md:+.1f} ± {turn[c][1]:.1f} |")
(outdir / "results.md").write_text("Mean ± sample standard deviation over the runs of each cell.\n\n" + "\n".join(lines)
    + "\n\nExtra delay added by the TURN relay (relay RTT minus direct RTT; ± = combined SD).\n\n" + "\n".join(tlines) + "\n")
print("\n".join(lines)); print(); print("\n".join(tlines))

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
except ImportError:
    print("\n(matplotlib not installed: skipped charts.png  ->  sudo apt install python3-matplotlib)")
    sys.exit(0)

COLORS = {"Direct": "#257de0", "Relay": "#f47230"}   # categorical slots 1-2 (validated palette)
panels = [("setupMs", "Call setup time (ms)"), ("iceGatheringMs", "ICE gathering time (ms)"),
          ("rttMs", "Round-trip time (ms)"), ("jitterMs", "Jitter (ms)"),
          ("lossPct", "Packet loss (%)"), ("concealedPct", "Concealed audio (%)"),
          ("bitrateKbps", "Audio bitrate (kbps)"), ("turn", "TURN extra delay (ms)")]
conds = ["C1", "C2", "C3"]
plt.rcParams.update({"font.size": 9, "axes.edgecolor": "#c8c8c8", "axes.labelcolor": "#444",
                     "xtick.color": "#444", "ytick.color": "#444", "font.family": "DejaVu Sans"})
fig, axes = plt.subplots(2, 4, figsize=(10.5, 5.2))
width = 0.36
for ax, (key, title) in zip(axes.flat, panels):
    if key == "turn":   # one bar per condition: relay RTT - direct RTT
        xs = [j for j, c in enumerate(conds) if c in turn]
        ax.bar(xs, [turn[conds[j]][0] for j in xs], 0.5, color="#8a8f98", yerr=[turn[conds[j]][1] for j in xs],
               error_kw={"elinewidth": 1, "capsize": 2.5, "ecolor": "#555"}, zorder=2)
        ax.axhline(0, color="#888", linewidth=0.8)
        for j, c in enumerate(conds):
            if c in skip_turn:
                ax.text(j, 0.1, "n/a*", ha="center", va="bottom", fontsize=8.5, color="#444")
    else:
        for i, path in enumerate(("Direct", "Relay")):
            means, sds = [], []
            for c in conds:
                m, s = mean_sd(cells.get((path, c), {}).get(key, []))
                means.append(m or 0); sds.append(s or 0)
            xs = [j + (i - 0.5) * (width + 0.03) for j in range(len(conds))]
            ax.bar(xs, means, width, color=COLORS[path], label=path, yerr=sds,
                   error_kw={"elinewidth": 1, "capsize": 2.5, "ecolor": "#555"}, zorder=2)
    ax.set_title(title, fontsize=9.5, color="#222", loc="left")
    ax.set_xticks(range(len(conds))); ax.set_xticklabels(conds)
    ax.grid(axis="y", color="#ececec", zorder=0); ax.set_axisbelow(True)
    for side in ("top", "right"): ax.spines[side].set_visible(False)
axes.flat[0].legend(frameon=False, fontsize=8.5, loc="upper left")
fig.tight_layout()
fig.savefig(outdir / "charts.png", dpi=200)
print(f"\nwrote {outdir/'summary.csv'}, {outdir/'results.md'}, {outdir/'charts.png'}")
