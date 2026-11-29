# AI-Use Disclosure

**Group:** Amna Ahsan (24K-0755), Rehma Fatmi (24K-0552), Isbah Rani Abbasi (24K-0698)
**Course:** CS3001 Computer Networks, Fall 2026, Project 3
**Tool:** Claude (Anthropic), through the claude.ai chat interface, November 2026

## What we used AI for
- **Code:** reviewing and extending the signaling server, browser client and scripts. This included adding video calling,
  two-device (LAN) mode, auto-answer for the experiments, and fixes to `capture.sh` and `03-topology.sh`.
- **Troubleshooting:** VirtualBox camera and microphone passthrough, namespace and coturn clean-up errors,
  Wireshark TLS decryption and filters.
- **Analysis:** writing `scripts/analyze.py`, which turns our exported CSV files into the summary table and charts.
- **Writing:** drafting `ARCHITECTURE.md`, this README and the technical report, which we then reviewed and edited.
- **Demo video:** the generated demo video uses photos of us and computer-generated (text-to-speech) voices.
  It is labelled as a simulation. The real POC is demonstrated live.

## What we did ourselves
- Installed and ran the full setup on our own machine (Ubuntu 24.04 in VirtualBox): topology, certificates, coturn, signaling server.
- Made the real calls: one machine (h1 ↔ h2) and two physical PCs over the LAN.
- Recorded all packet captures and took and annotated all Wireshark screenshots.
- Ran all 18 experiment calls (3 conditions × direct/relay × 3 runs) and exported the data.
- Checked the numbers and claims in the report against our own captures and CSV files.

## Verification and limitations
Every result in the report comes from our own runs (`experimental-evaluation/h1.csv`, `h2.csv`) and our own captures (`captures/`).
AI output can contain mistakes, so we tested the code on our testbed and corrected anything that did not match what we observed.
