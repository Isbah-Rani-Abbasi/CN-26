# WebRTC Voice + Text Calling — Member 3 (Client App & Data Analysis)

> **v4:** the app now also does video calling (camera tiles, Camera off/on, voice-only fallback) and supports a second laptop on the LAN. See the main README, "Changes in v4".

Browser client for the team project *WebRTC Voice + Text Calling with Self-Hosted
Signaling and STUN/TURN across a Routed Topology*. Developed on Windows, later
integrated with the team's Ubuntu 22.04 namespace topology.

## Folder layout

| Path | What it is |
|---|---|
| `frontend/` | The browser app (HTML/CSS/vanilla JS). This is Member 3's deliverable. |
| `frontend/config.js` | **All network settings** (signaling URL, STUN/TURN, relay mode). The only file to change for Ubuntu. |
| `frontend/check.html` | Stage 1 environment check page. |
| `frontend/signaling.js` | WebSocket signaling client. |
| `frontend/media.js` | Microphone capture, mute, level meter. |
| `frontend/call.js` | One WebRTC call: RTCPeerConnection, offer/answer, trickle ICE, chat data channel, path/codec stats. |
| `frontend/stats.js` | Reads `getStats()` every second: RTT, jitter, loss, bitrate, concealment. |
| `frontend/recorder.js` | Saves each call's metrics; CSV/JSON export. |
| `frontend/app.js` | UI state and wiring between the parts above. |
| `frontend/analysis.html` + `analysis.js` | Stage 7 analysis page: tables, charts, exports. |
| `frontend/analysis-data.js` | Loading exports, mean / sample SD per condition × mode, relay overhead. |
| `dev-server/server.js` | Local-only: serves `frontend/` and a stand-in signaling server. Replaced by Member 2's server on Ubuntu. |

## Run on Windows

```bash
npm install
npm run dev
```

Then open:
- `http://localhost:8443/check.html`: environment check
- `http://localhost:8443/`: the app (from Stage 2)

Locally the page and signaling share one port (8443), and port 8080 is left alone because Oracle uses it on this PC. On Ubuntu, signaling is on 8080 as in the proposal.

To test a call, open the app in **two tabs** (or Chrome + Firefox) and join the same room.

## Signaling message format (agree with Member 2)

Every message is JSON `{ "type": ..., "room": ..., "data": ... }`.

| Direction | `type` | `data` |
|---|---|---|
| client → server | `join` | none |
| server → client | `joined` | `{ peers: <count> }` |
| server → client | `peer-joined` / `peer-left` | none |
| server → client | `room-full` / `error` | error text for `error` |
| client ↔ client (relayed) | `offer` | `{ description: {type:"offer", sdp}, from: <random client id> }` |
| client ↔ client (relayed) | `answer` | `{ description: {type:"answer", sdp} }` |
| client ↔ client (relayed) | `candidate` | `{ candidate, sdpMid, sdpMLineIndex, usernameFragment }` (`RTCIceCandidate.toJSON()`) |
| client ↔ client (relayed) | `hangup` | none (also used to cancel or decline a call) |

The server must forward `offer`, `answer`, `candidate` and `hangup` **unchanged** (including `data`) to the other person in the room.
`from` in the offer settles the case where both people press Call at the same moment.

## Call flow

1. Caller presses **Call** → mic turns on → `offer` sent → caller sees "Calling…".
2. Callee sees "Incoming call" → **Answer** sends `answer` (or **Decline** sends `hangup`).
3. Both sides trickle `candidate` messages as they find them; ICE picks a path, DTLS sets up keys.
4. `connectionState` = `connected` → audio flows (Opus over SRTP).
5. The caller's `RTCDataChannel` named `chat` (created before the offer) opens on both sides → chat is enabled.
   Chat messages are JSON `{ "type": "chat", "text": "...", "sentAt": <epoch ms> }`, sent browser-to-browser
   as SCTP over DTLS. They never pass through the signaling server.
6. **Hang up** sends `hangup`; both sides close the connection and release the mic.

Use **headphones** when testing two tabs on one PC, or the speakers will feed back into the mic.

## Metrics and recording (Stage 6)

During a call, `getStats()` is read every second ([frontend/stats.js](frontend/stats.js)):

| Metric | Source | Notes |
|---|---|---|
| Call setup time | offer created → `connectionState` = `connected` | Caller only (proposal definition) |
| ICE gathering time | `setLocalDescription()` → `iceGatheringState` = `complete` | Both sides |
| RTT | `remote-inbound-rtp.roundTripTime` (RTCP) | Shows "waiting…" until the first RTCP report (a few seconds) |
| Jitter | `inbound-rtp.jitter` | |
| Packet loss | `packetsLost / (packetsReceived + packetsLost) × 100` | Cumulative for the call; per-second value is also recorded |
| Audio bitrate | change in `inbound-rtp.bytesReceived` per second | ≈ 32 kbps for Opus voice |
| Concealed audio | `concealedSamples / totalSamplesReceived × 100` | Audio the receiver had to make up |
| Path | selected ICE candidate pair | Direct P2P or TURN relay |

Every call that connects is saved in the browser (localStorage) with its per-second samples
and its averages ([frontend/recorder.js](frontend/recorder.js)), and listed under **Recorded calls**.

**Running an experiment**
1. Member 1 applies the condition with `tc netem`. In the app, pick the matching **Condition** (C1/C2/C3); **Run** starts at 1.
2. For the forced-TURN runs, open the page as `https://<host>:8443/?relay=1` in **both** browsers.
3. Call, let it run **at least 30 seconds** (RTCP reports arrive every few seconds), hang up. Run goes up by 1 automatically.
4. Repeat for 3 runs × 3 conditions × 2 modes.
5. **Export CSV** gives one row per call with its averages; **Export JSON** gives everything, including each second's samples.

Each browser records what *it* received, so export from both if you want both directions.
"Relay overhead" is the difference between the TURN and P2P averages for the same condition (done in the analysis).

## Analysis (Stage 7)

Open `analysis.html` (or **Analyse →** under Recorded calls). It uses this browser's recordings automatically;
**Load exported CSV / JSON** adds exports from other computers (the same call loaded twice counts once).

- **Results:** for each condition × mode, the number of runs and **mean ± SD** of setup time, ICE gathering, RTT,
  jitter, packet loss, bitrate and concealed audio. SD is the sample standard deviation (n − 1).
- **Relay overhead:** TURN mean − P2P mean for RTT, setup time and jitter, per condition.
- **Charts:** RTT, jitter, packet loss and setup time, P2P vs TURN per condition, whiskers = ± 1 SD. Hover a bar for values.
- **Measured by:** caller (default; one row per run, has setup time), callee, or both sides.
- **Warnings** flag runs shorter than 30 s, fewer than 3 runs, and relay-mode calls that didn't actually use TURN.
- **Export results CSV** for spreadsheets, **Copy as Markdown** to paste the table into the report.

## Moving to Ubuntu

1. Serve `frontend/` over HTTPS on port 8443 (Member 2's mkcert setup).
2. In `frontend/config.js`: set `ICE_SERVERS` to Coturn at `192.168.20.20` with the TURN credentials, and set `SIGNALING_URL` if the signaling server is on a different host from the web page.
3. For the forced-relay experiment, open the page with `?relay=1` (or set `ICE_TRANSPORT_POLICY: "relay"`).
