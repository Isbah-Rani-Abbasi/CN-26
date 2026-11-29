# WebRTC Voice + Video + Text Calling — self-hosted signaling and STUN/TURN over a routed topology

CS3001 Computer Networks, Fall 2026, Project 3.

Two browsers place a 1-on-1 **voice call (Opus)**, **video call (VP8)** and **text chat (RTCDataChannel)**.
Signaling is our own Node.js WebSocket server; STUN/TURN is our own coturn. No third-party service is used.
Everything runs on Ubuntu inside Linux network namespaces: 3 subnets, 2 static routers (CLO-3 baseline).

**This README is only about reproducing the work:** set up the lab, run the POC, repeat the experiments and captures.
Design rationale, packet-capture analysis, results and discussion are in the **Technical Report**; goals and scope are in the **Project Proposal**.

| Deliverable | Where in this repository |
|---|---|
| Project proposal | `Project_Proposal.pdf` |
| Architecture diagram + addressing plan | `ARCHITECTURE.md` |
| Packet capture evidence | `captures/*.pcapng` and `captures/Annotated_Screenshots.pdf` |
| Experimental evaluation | `experimental-evaluation/` (raw CSV/JSON, summary, charts) and Section 7 of the report |
| Technical report | `ConnectNow_Technical_Report.pdf` |
| Setup and reproducibility | this `README.md` |
| AI-use disclosure | `AI_DISCLOSURE.md` |
| Working POC | `server/`, `public/`, `coturn/`, `scripts/` (run it with sections 3–5) |

---

## 1. Topology and addressing

```
          Subnet A                         Subnet B (Linux bridge br-b)                      Subnet C
       192.168.10.0/24                          192.168.20.0/24                          192.168.30.0/24

 ┌────────────────┐        ┌────────────┐                       ┌────────────┐        ┌────────────────┐
 │ h1  (caller)   │h1-eth0 │     R1     │r1-eth1         r2-eth1│     R2     │h2-eth0 │ h2  (callee)   │
 │ 192.168.10.100 ├────────┤ r1-eth0    ├───────┐       ┌───────┤    r2-eth0 ├────────┤ 192.168.30.100 │
 │ gw .10.1       │        │ .10.1/.20.1│       │       │       │.20.2/.30.1 │        │ gw .30.1       │
 └────────────────┘        └────────────┘       │       │       └────────────┘        └────────────────┘
                                             ┌──┴───────┴──┐
                                             │    br-b     │── 192.168.20.254 (VM uplink, only in two-laptop mode)
                                             └──┬───────┬──┘
                                   ws1-eth0     │       │    turn1-eth0
                              ┌─────────────────┴┐     ┌┴─────────────────┐
                              │ ws1              │     │ turn1            │
                              │ 192.168.20.10    │     │ 192.168.20.20    │
                              │ Node.js          │     │ coturn           │
                              │ HTTPS 8443       │     │ STUN/TURN 3478   │
                              │ WSS   8080       │     │ TURNS     5349   │
                              └──────────────────┘     └──────────────────┘
```

| Node | Namespace | Interface | IP / mask | Default gateway | Role |
|---|---|---|---|---|---|
| Client 1 | `h1` | h1-eth0 | 192.168.10.100/24 | 192.168.10.1 | Browser (caller) |
| Router 1 | `r1` | r1-eth0 / r1-eth1 | 192.168.10.1/24 / 192.168.20.1/24 | (static: 30.0/24 via 20.2) | Gateway A |
| Signaling | `ws1` | ws1-eth0 | 192.168.20.10/24 | (static routes to A and C) | Node.js web app + signaling |
| STUN/TURN | `turn1` | turn1-eth0 | 192.168.20.20/24 | (static routes to A and C) | coturn |
| Router 2 | `r2` | r2-eth1 / r2-eth0 | 192.168.20.2/24 / 192.168.30.1/24 | (static: 10.0/24 via 20.1) | Gateway C |
| Client 2 | `h2` | h2-eth0 | 192.168.30.100/24 | 192.168.30.1 | Browser (callee) |

| Service | Protocol | Transport / port | Where |
|---|---|---|---|
| Web app (page) | HTTPS | TCP 8443 | ws1 |
| Signaling (join, offer, answer, candidate, hangup) | JSON over WSS | TCP 8080 | ws1 |
| STUN / TURN | STUN, TURN | UDP + TCP 3478 | turn1 |
| TURNS | TURN over TLS | TCP 5349 | turn1 |
| TURN relay ports | UDP | 49152–65535 | turn1 |
| Media | SRTP/SRTCP (Opus audio, VP8 video) | UDP, dynamic | browser ↔ browser (or via TURN) |
| Chat | SCTP over DTLS (RTCDataChannel) | UDP, dynamic | browser ↔ browser (or via TURN) |

Expected traceroute: `h1 → 192.168.10.1 → 192.168.20.2 → 192.168.30.100`.

---

## 2. Requirements
- Ubuntu 22.04/24.04 in VirtualBox (we use 24.04 on VirtualBox 7.2.6, Windows host), sudo, ~1 GB disk.
- Google Chrome `.deb` (01-install.sh installs it). Not the snap Chromium.
- No webcam/mic needed for the experiments: h1/h2 use Chrome's fake camera (test pattern) and `assets/test.wav`.
- For a real camera/mic in the VM see section 8. For a second device see section 6.

## 3. One-time setup (normal user, NOT sudo, from this folder)
```bash
chmod +x scripts/*.sh
./scripts/00-check.sh        # what is missing (read-only)
./scripts/01-install.sh      # packages, Chrome, Node, mkcert, test.wav, npm deps
./scripts/02-certs.sh        # local CA + certificate; restart Chrome after
./scripts/00-check.sh        # everything OK except namespaces (next section)
```

## 4. Every session (namespaces are gone after a reboot)
```bash
sudo ./scripts/03-topology.sh        # 6 namespaces, bridge, IPs, static routes
./scripts/run.sh turn                # terminal 1: coturn in turn1 (keep open)
./scripts/run.sh signal              # terminal 2: web app :8443 + signaling :8080 in ws1 (keep open)
```
Order matters: rebuilding the topology kills anything running inside the namespaces.

## 5. One machine: call h1 <-> h2
```bash
./scripts/run.sh h1                  # terminal 3: Chrome in Subnet A
./scripts/run.sh h2                  # terminal 4: Chrome in Subnet C
```
Both windows: same room ID -> **Join room**. h1: **Call**. h2: **Answer**.
Buttons: Mute/Unmute, Camera off/on, Hang up. Untick "Use camera" for a voice-only call.
- Forced TURN relay: `RELAY=1 ./scripts/run.sh h1` and `RELAY=1 ./scripts/run.sh h2`.
- Real mic/camera on h1: `REAL=1 ./scripts/run.sh h1` (one webcam can only be used by one browser, so h2 keeps the test pattern).

---

## 6. Two devices: h1 on the VM <-> a second device (browser only, no Linux)

The second device (Windows/macOS/phone) must reach the VM over the LAN. Two ways:

### 6.1 Option A — VirtualBox NAT + port forwarding (what we use; works when Bridged is blocked)
The second device opens **`https://<WINDOWS_IP>:8443`**. VirtualBox forwards the ports into the VM, `04-lan.sh`
forwards them on to ws1/turn1.
```
second device ──LAN──► Windows host <WINDOWS_IP>:8443/8080/3478 ──VirtualBox NAT──► VM 10.0.2.15 ──04-lan.sh──► ws1 / turn1
```
One time, on Windows (Command Prompt, VM running). These rules are saved in the VM settings:
```bat
set VBM="C:\Program Files\Oracle\VirtualBox\VBoxManage.exe"
%VBM% controlvm "Ubuntu 24.04 LTS" natpf1 "web,tcp,,8443,,8443"
%VBM% controlvm "Ubuntu 24.04 LTS" natpf1 "signal,tcp,,8080,,8080"
%VBM% controlvm "Ubuntu 24.04 LTS" natpf1 "turnudp,udp,,3478,,3478"
%VBM% controlvm "Ubuntu 24.04 LTS" natpf1 "turntcp,tcp,,3478,,3478"
%VBM% showvminfo "Ubuntu 24.04 LTS" | findstr /i "Rule"
```
When Windows Firewall asks about "VirtualBox Virtual Machine": **Allow**. Set the Windows Wi-Fi profile to **Private**.

Every time (after section 4):
```bash
ipconfig                                       # on Windows: Wi-Fi IPv4 = WINDOWS_IP
EXTRA_SANS=<WINDOWS_IP> ./scripts/02-certs.sh  # certificate must contain WINDOWS_IP (only when it changed)
# restart terminal 2 (Ctrl+C, ./scripts/run.sh signal) so the server loads the new certificate
sudo ./scripts/04-lan.sh                       # "WARNING ... NAT address" is expected in this mode: ignore it
REAL=1 ./scripts/run.sh h1
```

### 6.2 Option B — Bridged adapter
VirtualBox > Settings > Network > Adapter 1 > **Bridged Adapter** (your Wi-Fi card). The VM gets its own LAN IP and
the second device opens `https://<VM_LAN_IP>:8443`. Run `./scripts/02-certs.sh` (it adds the VM IP automatically),
restart `run.sh signal`, then `sudo ./scripts/04-lan.sh`. Many Wi-Fi networks refuse bridged VMs (the VM gets no IP:
"IP configuration could not be reserved"); then use Option A.

### 6.3 On the second device
1. Same network as the host: `ipconfig` shows the same first three numbers and the same default gateway.
2. Install our CA once (section 7).
3. Open `https://<WINDOWS_IP>:8443` (Option A) or `https://<VM_LAN_IP>:8443` (Option B). Same room ID as h1.
4. Forced relay on this side: `https://<IP>:8443/?relay=1`.

ICE picks the path automatically: direct to h1 when possible, otherwise through coturn.
Turn two-device mode off with `sudo ./scripts/04-lan.sh down` (03-topology.sh also removes it).

---

## 7. Certificates

Browsers only allow camera/microphone and secure WebSockets on trusted HTTPS, so we run our own small
certificate authority (CA) with **mkcert**.

| File | Where | What it is | Share it? |
|---|---|---|---|
| `rootCA.pem` / `certs/rootCA.crt` | `$(mkcert -CAROOT)` / `certs/` | Our CA certificate (public) | **Yes** — install on every device that joins |
| `rootCA-key.pem` | `$(mkcert -CAROOT)` | CA private key | **Never** — anyone with it can fake HTTPS sites for that device |
| `certs/server.pem` | `certs/`, `/etc/coturn/certs/` | Server certificate for the IPs below | No need (servers send it automatically) |
| `certs/server-key.pem` | `certs/`, `/etc/coturn/certs/` | Server private key | **Never** |

`server.pem` is valid for: `localhost 127.0.0.1 192.168.20.10 192.168.20.20 webrtc.lab`, the VM's own IPs, and
anything in `EXTRA_SANS`. Check it with `openssl x509 -in certs/server.pem -noout -ext subjectAltName`.

**When to regenerate:** whenever the address the second device types changes (new Wi-Fi / new WINDOWS_IP):
`EXTRA_SANS=<new IP> ./scripts/02-certs.sh`, then restart `run.sh signal`. The **CA stays the same**, so devices that
already trust it do **not** need to reinstall anything.

**Install the CA on a new device (once per device).** Open `https://<IP>:8443/ca.crt` (accept the one-time warning:
Advanced → Proceed), which downloads `webrtc-lab-rootCA.crt`. Or copy `certs/rootCA.crt` over USB.
- **Windows:** open the file → Install Certificate → Current User → *Place all certificates in the following store* →
  Browse → **Trusted Root Certification Authorities** → Next → Finish → Yes. Close **all** Chrome/Edge windows and reopen.
- **macOS:** open the file (Keychain Access) → *login* keychain → double-click the certificate → Trust →
  *When using this certificate*: **Always Trust**. Restart the browser.
- **Android:** Settings → Security → Encryption & credentials → Install a certificate → **CA certificate** → pick the file.
- **iPhone:** open the file → Settings → Profile Downloaded → Install; then Settings → General → About →
  Certificate Trust Settings → enable full trust for "mkcert ...".
- **Linux (Chrome):** `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n webrtc-lab -i webrtc-lab-rootCA.crt`.

Remove it after the project the same way (Windows: `certmgr.msc` → Trusted Root → Certificates → "mkcert ..." → Delete).

---

## 8. Real camera and microphone in the VirtualBox VM
- **Camera:** VM running → VirtualBox menu **Devices → Webcams → Integrated Camera** (or
  `VBoxManage controlvm "Ubuntu 24.04 LTS" webcam attach .1`). Not kept after a VM restart: re-tick each boot.
  Check inside Ubuntu: `ls /dev/video*` → `/dev/video0`. In h1 pick "VirtualBox Webcam - Integrated Camera".
- **Microphone:** VirtualBox Settings → Audio: Enable Audio, **Audio Controller: ICH AC97**, Audio Input ✔.
  (With the default Intel HD Audio controller the VM recorded pure silence, `max_volume: -91 dB`.)
  Windows: Settings → Privacy & security → Microphone → allow desktop apps; Settings → System → Sound → Input → laptop mic.
  Test: `arecord -d 4 -f cd /tmp/t.wav && ffmpeg -i /tmp/t.wav -af volumedetect -f null - 2>&1 | grep max_volume`
  (above about -40 dB = working) then `aplay /tmp/t.wav`.
- **VM performance:** Settings → System: about half the host RAM and half the logical CPUs; Display: 128 MB video memory.
- **Caps Lock toggling by itself (VirtualBox bug):** VM off, then on Windows
  `VBoxManage setextradata global GUI/HidLedsSync 0` and restart VirtualBox.

---

## 9. Verify the backend
```bash
./scripts/00-check.sh
sudo ip netns exec h1 ping -c2 192.168.30.100
sudo ip netns exec h1 traceroute -n 192.168.30.100
sudo ip netns exec h1 turnutils_stunclient 192.168.20.20
SECRET=$(grep '^static-auth-secret=' coturn/turnserver.conf | cut -d= -f2-)
U="$(( $(date +%s)+3600 )):test"; P=$(echo -n "$U" | openssl dgst -sha1 -hmac "$SECRET" -binary | base64)
sudo ip netns exec h1 turnutils_uclient -y -u "$U" -w "$P" 192.168.20.20
CA="$(mkcert -CAROOT)/rootCA.pem"; cd server
sudo ip netns exec h1 env SIGNAL_URL=wss://192.168.20.10:8080 NODE_EXTRA_CA_CERTS="$CA" "$(command -v node)" test-client.js
```
The TURN secret lives only in `coturn/turnserver.conf` (`static-auth-secret=`); run.sh passes it to the server.

## 10. Routing evidence (CLO-3)
```bash
./scripts/collect-evidence.sh  # routing tables, traceroute h1<->h2, ping, iperf3, tc state -> evidence/
```

## 11. Experiments (repeat our evaluation)
**Matrix:** 3 conditions x 2 paths x 3 runs = **18 calls**, each >= 30 s.

| Condition | One-way delay | Loss | Applied on |
|---|---|---|---|
| C1 | 0 ms | 0 % | r1-eth1, r2-eth1 egress |
| C2 | 100 ms | 2 % | r1-eth1, r2-eth1 egress |
| C3 | 200 ms | 5 % | r1-eth1, r2-eth1 egress |

Paths: **direct** (normal) and **relay** (`RELAY=1`, forced through turn1).

**Step 1 — start the lab** (sections 4 and 5): topology, `run.sh turn`, `run.sh signal`.

**Step 2 — set the condition and check it**
```bash
IMPAIR_TURN=0 sudo -E ./scripts/impair.sh C2           # C1, C2, C3 or clear
sudo ip netns exec h1 ping -c 5 192.168.30.100          # C1 ~1 ms, C2 ~200 ms, C3 ~400 ms RTT
```
If the ping is ~1 ms under C2/C3, the impairment is NOT active: run impair.sh again.

**Step 3 — start the browsers** (test tone + fake camera, so every run sends the same media)
```bash
./scripts/run.sh h1                 # direct runs
AUTO=1 ./scripts/run.sh h2          # h2 answers by itself -> fair setup time
# relay runs: RELAY=1 ./scripts/run.sh h1   and   RELAY=1 AUTO=1 ./scripts/run.sh h2
```
Hard-refresh both pages once (Ctrl+Shift+R). The h2 URL must contain `&auto=1`.

**Step 4 — one run:** on BOTH pages choose the same Condition and Run number, Join the same room,
press Call on h1, wait about 40 s, Hang up. Repeat for runs 1-3, then change condition (Step 2).
Close both browsers and restart them with `RELAY=1` for the relay half.

**Step 5 — export:** on each page press **Export CSV** and **Export JSON** (files land in ~/Downloads as
h1.csv/h1.json and h2.csv/h2.json). Records stay in each Chrome profile, so a reboot does not lose them.
```bash
mkdir -p experimental-evaluation
cp ~/Downloads/h1.csv ~/Downloads/h2.csv ~/Downloads/h1.json ~/Downloads/h2.json experimental-evaluation/
wc -l experimental-evaluation/*.csv      # 19 lines each = header + 18 runs
```

**Step 6 — analyse**
```bash
sudo apt install -y python3-matplotlib
python3 scripts/analyze.py experimental-evaluation/h1.csv experimental-evaluation/h2.csv
```
Writes into `experimental-evaluation/`: `summary.csv` (mean and SD per condition/path),
`results.md` (tables for the report, incl. TURN extra delay = relay RTT - direct RTT) and `charts.png`
(setup, ICE gathering, RTT, jitter, loss, concealed audio, audio bitrate, TURN extra delay; SD error bars).
Add `--skip-turn=C3` to leave a condition out of the TURN comparison if one cell was recorded with the wrong impairment.
Per run, setup time comes from the caller; the other metrics are the average of the two directions.
If a cell was recorded twice, the latest record is used.

**Metrics (getStats, every second):** setup = offer -> connected (caller); ICE gathering; RTT =
remote-inbound-rtp.roundTripTime (RTCP); jitter = inbound-rtp.jitter; loss = lost/(received+lost);
concealed audio = concealedSamples/totalSamplesReceived; received audio/video bitrate and fps.
The Condition dropdown only labels a run; the impairment itself comes from `impair.sh`.
Clear at the end: `sudo ./scripts/impair.sh clear`.

## 12. Packet captures
```bash
./scripts/capture.sh start direct_call     # h1-eth0 (client), turn1-eth0 (TURN), ws1-eth0 (signaling)
# ... make a call (RELAY=1 browsers for relay_call) ...
./scripts/capture.sh stop                  # -> captures/*.pcapng (written in /tmp first, then copied)
```
Open with TLS decryption of the signaling:
```bash
cat captures/sslkeys-h1.log captures/sslkeys-h2.log > captures/sslkeys-all.log
wireshark -o tls.keylog_file:$PWD/captures/sslkeys-all.log -o rtp.heuristic_rtp:TRUE \
          -d tcp.port==8080,tls captures/<file>.pcapng
```
| Filter | Shows |
|---|---|
| `http.upgrade \|\| websocket` | WSS signaling, SDP offer/answer |
| `stun.type == 0x0001 \|\| stun.type == 0x0101` | STUN Binding to coturn |
| `stun.att.use_candidate \|\| stun.att.ice_controlling` | ICE checks / nomination |
| `dtls.handshake` | DTLS 1.3 Client/Server Hello, use_srtp |
| `rtp \|\| rtcp` | SRTP media (Telephony > RTP > RTP Streams) |
| `stun.type == 0x0003 \|\| stun.type == 0x0008` | TURN Allocate / CreatePermission (relay call, turn1 file) |

Statistics > Conversations > UDP compares direct (h1<->h2) with relay (h1<->turn1).
Chat (SCTP) and media are inside DTLS/SRTP and cannot be decrypted. **Never submit `sslkeys-*.log`.**

## 13. Repository structure
```
.
├── README.md                     setup + reproducibility (this file)
├── Project_Proposal.pdf          project proposal
├── Technical_Report.pdf          technical report (design, captures, results)
├── ARCHITECTURE.md               topology, subnets, IPs, ports, devices, flows
├── AI_DISCLOSURE.md              AI-use disclosure
│
├── captures/                     packet capture evidence
│   ├── direct_call_client.pcapng       h1-eth0, direct call
│   ├── direct_call_signaling.pcapng    ws1-eth0, direct call
│   ├── direct_call_turn.pcapng         turn1-eth0, direct call
│   ├── relay_call_client.pcapng        h1-eth0, forced-relay call
│   ├── relay_call_signaling.pcapng     ws1-eth0, forced-relay call
│   ├── relay_call_turn.pcapng          turn1-eth0, forced-relay call
│   └── Annotated_Screenshots.pdf       annotated Wireshark screenshots
│
├── experimental-evaluation/      experiments (3 conditions x direct/relay x 3 runs)
│   ├── h1.csv  h1.json               raw recordings from h1
│   ├── h2.csv  h2.json               raw recordings from h2
│   ├── summary.csv                   mean + SD per cell (made by analyze.py)
│   ├── results.md                    result tables (made by analyze.py)
│   └── charts.png                    charts of all metrics (made by analyze.py)
│
├── evidence/                     CLO-3 routing proof (made by collect-evidence.sh)
│   ├── routing_tables.txt
│   ├── traceroute_h1_to_h2.txt   traceroute_h2_to_h1.txt
│   ├── ping_h1_h2.txt
│   ├── iperf3_h1_ws1.txt         iperf3_h2_ws1.txt
│   └── tc_state.txt
│
├── server/                       signaling server (WSS 8080, HTTPS 8443, TURN credentials, /ca.crt)
│   ├── signaling-server.js   test-client.js
│   └── package.json          package-lock.json
│
├── public/                       browser client
│   ├── index.html  style.css  config.js
│   ├── app.js (UI)  call.js (RTCPeerConnection)  media.js (mic + camera)  signaling.js
│   ├── stats.js (getStats)  recorder.js (CSV/JSON export)
│   ├── analysis.html  analysis.js  analysis-data.js
│   └── check.html  check.js
│
├── coturn/
│   └── turnserver.conf           STUN/TURN config (shared secret is a lab placeholder)
│
├── scripts/
│   ├── 00-check.sh  01-install.sh  02-certs.sh  03-topology.sh  04-lan.sh
│   ├── run.sh  impair.sh  capture.sh  collect-evidence.sh
│   └── analyze.py                results -> summary.csv, results.md, charts.png
│
├── assets/
│   └── test.wav                  test tone for experiments (01-install.sh creates it)
│
└── docs/
    └── FRONTEND_README.md        notes on the browser client
```
Not in the repository (created on your machine): `certs/` (by `02-certs.sh`), `server/node_modules/` (by `01-install.sh`),
TLS key logs `captures/sslkeys-*.log` (secret, never share).

## 14. Troubleshooting
| Problem | Fix |
|---|---|
| Join fails / "Is the signaling server running?" | `run.sh signal` must be running; started **after** the latest `02-certs.sh` |
| Certificate warning in h1/h2 | `./scripts/02-certs.sh` (no sudo), fully restart Chrome |
| Second device: page does not load | Same network? Windows profile Private? NAT port forwards present (6.1)? `04-lan.sh` run after `03-topology.sh`? Campus Wi-Fi isolation → phone hotspot |
| Second device: page loads, Join fails | CA not installed on that device, or certificate lacks the IP it typed (`EXTRA_SANS`, restart signal) |
| No video from h1 | Devices → Webcams ticked; pick the VirtualBox Webcam in h1's camera list |
| No voice from h1 (mic bar empty) | Section 8 microphone; `arecord` test must not be -91 dB |
| Voice choppy / buffering | Section 15 |
| Chrome will not open from run.sh | `xhost +SI:localuser:$USER`, or `HEADLESS=1` |
| Room full | Rooms hold 2 people; reload both pages or restart `run.sh signal` |
| Docker breaks the bridge | Re-run `03-topology.sh` (it disables bridge-nf-call-iptables) |

## 15. Choppy / buffering voice
Work out which side is the problem: on the **listening** side look at the metrics panel.
- **Jitter low, loss 0 %, Concealed audio ≈ 0 %** → the network is fine; the problem is the sound card of the device
  that plays or records (usually the VM).
- **Concealed audio or loss high** → packets arrive late/lost: the sender is overloaded (CPU) or the network is.

Fixes, in order:
1. Use earphones/headset on both sides (stops echo and echo-cancellation "pumping").
2. Untick **Use camera** for one call. If voice becomes smooth, the VM CPU is overloaded by video: give the VM more
   CPUs/RAM (section 8) and close other apps (WhatsApp, browsers) in Ubuntu.
3. Bigger audio buffer in the VM (smooths VirtualBox audio; undo with `0`):
   `pw-metadata -n settings 0 clock.force-quantum 1024`
4. VirtualBox Settings → Audio → Host Audio Driver: try **Windows Audio Session**; keep **ICH AC97**.
5. Plug the host laptop into power (battery saver throttles the CPU).
