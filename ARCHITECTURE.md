# ConnectNow — Architecture Diagram and Addressing Plan

**CS3001 Computer Networks, Fall 2026 · Project 3: WebRTC Voice + Video + Text Calling**
Group: Amna Ahsan (24K-0755) · Rehma Fatmi (24K-0552) · Isbah Rani Abbasi (24K-0698)

This document describes the network we built: topology, subnets, IP addresses, ports, devices and the
communication flows of a call. Every value below comes from the project scripts
(`scripts/03-topology.sh`, `scripts/04-lan.sh`, `coturn/turnserver.conf`, `server/signaling-server.js`).

---

## 1. Overview

Two browsers make a 1-on-1 **voice (Opus)**, **video (VP8)** and **text chat (RTCDataChannel)** call.
Everything runs on our own infrastructure:

- **Signaling:** our Node.js WebSocket server (`ws1`) carries join / offer / answer / ICE candidate / hangup messages.
- **NAT traversal:** our coturn server (`turn1`) provides STUN and TURN relay.
- **Network:** an Ubuntu 24.04 virtual machine with **Linux network namespaces** forming **3 subnets joined by 2 static routers**.
- **Media and chat** go **browser to browser** (direct P2P) when possible, or through TURN when forced or when direct fails.

---

## 2. Topology diagram

```
          Subnet A                         Subnet B (Linux bridge br-b)                      Subnet C
       192.168.10.0/24                          192.168.20.0/24                          192.168.30.0/24

 ┌────────────────┐        ┌────────────┐                       ┌────────────┐        ┌────────────────┐
 │ h1  (caller)   │h1-eth0 │     R1     │r1-eth1         r2-eth1│     R2     │h2-eth0 │ h2  (callee)   │
 │ 192.168.10.100 ├────────┤ r1-eth0    ├───────┐       ┌───────┤    r2-eth0 ├────────┤ 192.168.30.100 │
 │ gw .10.1       │  veth  │ .10.1/.20.1│       │       │       │.20.2/.30.1 │  veth  │ gw .30.1       │
 └────────────────┘        └────────────┘       │       │       └────────────┘        └────────────────┘
                                             ┌──┴───────┴──┐
                                             │    br-b     │── 192.168.20.254 (VM uplink, two-device mode only)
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

Same topology as a Mermaid diagram (renders on GitHub):

```mermaid
flowchart LR
  subgraph A["Subnet A · 192.168.10.0/24"]
    h1["h1 (caller)<br/>192.168.10.100<br/>Chrome / WebRTC"]
  end
  subgraph B["Subnet B · 192.168.20.0/24 (bridge br-b)"]
    ws1["ws1<br/>192.168.20.10<br/>Node.js: HTTPS 8443, WSS 8080"]
    turn1["turn1<br/>192.168.20.20<br/>coturn: 3478 UDP/TCP, 5349 TLS"]
  end
  subgraph C["Subnet C · 192.168.30.0/24"]
    h2["h2 (callee)<br/>192.168.30.100<br/>Chrome / WebRTC"]
  end
  R1{{"R1<br/>.10.1 | .20.1"}}
  R2{{"R2<br/>.20.2 | .30.1"}}
  h1 --- R1 --- B
  B --- R2 --- h2
```

---

## 3. Subnets

| Subnet | Network | Mask | Gateway | Link type | Members |
|---|---|---|---|---|---|
| A — caller LAN | 192.168.10.0/24 | 255.255.255.0 | 192.168.10.1 (R1) | veth pair h1-eth0 ↔ r1-eth0 | h1, R1 |
| B — server / transit LAN | 192.168.20.0/24 | 255.255.255.0 | — (routers on both sides) | Linux bridge `br-b` (acts as a switch) | R1, R2, ws1, turn1 (+ VM uplink .254 in two-device mode) |
| C — callee LAN | 192.168.30.0/24 | 255.255.255.0 | 192.168.30.1 (R2) | veth pair h2-eth0 ↔ r2-eth0 | h2, R2 |

---

## 4. Devices and IP addressing plan

| Device | Namespace | Interface | IP address | Connected to | Role / software |
|---|---|---|---|---|---|
| Client 1 | `h1` | h1-eth0 | 192.168.10.100/24 | r1-eth0 | Caller browser (Google Chrome, WebRTC) |
| Router 1 | `r1` | r1-eth0 | 192.168.10.1/24 | h1-eth0 | Gateway of Subnet A |
| | | r1-eth1 | 192.168.20.1/24 | br-b (port sw-r1) | Link into Subnet B · **netem impairment point** |
| Signaling + web server | `ws1` | ws1-eth0 | 192.168.20.10/24 | br-b (port sw-ws1) | Node.js 18: web app (HTTPS) + signaling (WSS) |
| STUN/TURN server | `turn1` | turn1-eth0 | 192.168.20.20/24 | br-b (port sw-turn1) | coturn 4.6.1 · **netem impairment point** |
| Router 2 | `r2` | r2-eth1 | 192.168.20.2/24 | br-b (port sw-r2) | Link into Subnet B · **netem impairment point** |
| | | r2-eth0 | 192.168.30.1/24 | h2-eth0 | Gateway of Subnet C |
| Client 2 | `h2` | h2-eth0 | 192.168.30.100/24 | r2-eth0 | Callee browser (Google Chrome, WebRTC) |
| Switch | (root namespace) | br-b | none (192.168.20.254 only in two-device mode) | sw-r1, sw-r2, sw-ws1, sw-turn1 | Layer-2 bridge for Subnet B |

**Host environment:** Windows 11 laptop → VirtualBox 7.2.6 → Ubuntu 24.04 VM (NAT adapter, VM IP 10.0.2.15).
All six namespaces live inside this one VM.

---

## 5. Routing tables (static routes)

| Node | Destination | Next hop | Interface | Notes |
|---|---|---|---|---|
| h1 | 0.0.0.0/0 (default) | 192.168.10.1 | h1-eth0 | Everything goes to R1 |
| R1 | 192.168.10.0/24 | connected | r1-eth0 | |
| R1 | 192.168.20.0/24 | connected | r1-eth1 | |
| R1 | 192.168.30.0/24 | 192.168.20.2 | r1-eth1 | Subnet C via R2 |
| R2 | 192.168.30.0/24 | connected | r2-eth0 | |
| R2 | 192.168.20.0/24 | connected | r2-eth1 | |
| R2 | 192.168.10.0/24 | 192.168.20.1 | r2-eth1 | Subnet A via R1 |
| h2 | 0.0.0.0/0 (default) | 192.168.30.1 | h2-eth0 | Everything goes to R2 |
| ws1, turn1 | 192.168.10.0/24 | 192.168.20.1 | eth0 | Back to Subnet A via R1 |
| ws1, turn1 | 192.168.30.0/24 | 192.168.20.2 | eth0 | Back to Subnet C via R2 |

R1 and R2 have `net.ipv4.ip_forward=1`. Two-device mode adds a default route on R1, R2, ws1 and turn1 via the VM
uplink 192.168.20.254 (section 9).

**Expected path h1 → h2** (`sudo ip netns exec h1 traceroute -n 192.168.30.100`):

```
1  192.168.10.1     (R1)
2  192.168.20.2     (R2)
3  192.168.30.100   (h2)      TTL at h2 = 62 → two router hops
```

---

## 6. Ports and protocols

| Service | Host | Protocol stack | Port | Direction |
|---|---|---|---|---|
| Web app (HTML/JS page) | ws1 192.168.20.10 | HTTPS (TLS 1.3 / TCP) | **8443/tcp** | browser → ws1 |
| Signaling | ws1 192.168.20.10 | JSON over WebSocket over TLS (WSS / TCP) | **8080/tcp** | browser ↔ ws1 |
| CA download for a second device | ws1 192.168.20.10 | HTTPS `GET /ca.crt` | 8443/tcp | browser → ws1 |
| STUN (binding requests) | turn1 192.168.20.20 | STUN / UDP or TCP | **3478** | browser → turn1 |
| TURN (allocate, permissions, channel data) | turn1 192.168.20.20 | TURN / UDP or TCP | **3478** | browser ↔ turn1 |
| TURNS | turn1 192.168.20.20 | TURN over TLS / TCP | **5349/tcp** | browser ↔ turn1 |
| TURN relay addresses | turn1 192.168.20.20 | UDP | **49152–65535** | turn1 ↔ peer |
| Voice + video media | browser ↔ browser (or via TURN) | SRTP/SRTCP over UDP (keys from DTLS) | dynamic (ICE) | both ways |
| Text chat | browser ↔ browser (or via TURN) | SCTP over DTLS over UDP (RTCDataChannel) | dynamic (ICE) | both ways |

**Codecs:** Opus 48 kHz (audio), VP8 (video). **Security:** TLS for page and signaling, DTLS-SRTP for media,
DTLS for chat. **TURN authentication:** time-limited credentials (coturn "REST API" scheme: `use-auth-secret`,
username = `expiry:clientId`, password = HMAC-SHA1 of the username with the shared secret), sent by the signaling
server in the `joined` message. The secret lives only in `coturn/turnserver.conf`.

---

## 7. Communication flows

### 7.1 Call setup: signaling, ICE, media

```mermaid
sequenceDiagram
    autonumber
    participant A as h1 browser (caller)
    participant S as ws1 signaling (WSS 8080)
    participant T as turn1 coturn (3478)
    participant B as h2 browser (callee)
    A->>S: HTTPS GET page (8443) + WSS connect
    B->>S: HTTPS GET page (8443) + WSS connect
    A->>S: {type: join, room}
    S-->>A: joined + iceServers (STUN/TURN + temporary credentials)
    B->>S: {type: join, room}
    S-->>B: joined + iceServers
    S-->>A: peer-joined
    Note over A: getUserMedia (mic + camera), createOffer
    A->>S: offer (SDP: Opus, VP8, data channel)
    S->>B: offer (relayed)
    A->>T: STUN Binding / TURN Allocate (ICE gathering)
    A->>S: candidate (host / srflx / relay)
    S->>B: candidate
    Note over B: user clicks Answer → getUserMedia, createAnswer
    B->>S: answer (SDP)
    S->>A: answer
    B->>T: STUN Binding / TURN Allocate
    B->>S: candidate
    S->>A: candidate
    A-->>B: ICE connectivity checks (STUN) on candidate pairs
    A-->>B: DTLS handshake → SRTP keys
    A-->>B: SRTP voice (Opus) + video (VP8), SCTP chat
    A->>S: hangup
    S->>B: hangup (relayed)
```

### 7.2 Signaling message types (JSON over WSS)

| Message | Sent by | Server action |
|---|---|---|
| `join {room}` | browser | Adds the client to the room (max 2), replies `joined` with ICE servers and TURN credentials |
| `peer-joined` / `peer-left` | server | Tells the other member someone arrived or left |
| `offer {sdp}` / `answer {sdp}` | browser | Relayed unchanged to the other member of the room |
| `candidate {candidate}` | browser | Relayed (trickle ICE) |
| `hangup` | browser | Relayed; the other side ends the call |
| `room-full` / `error` | server | Sent when a third person tries to join, or a message is invalid |

The server only relays messages: it never sees the media or the chat.

### 7.3 Media paths

**Direct P2P (default, `ICE_TRANSPORT_POLICY = "all"`)**

```
h1 192.168.10.100 → R1 (r1-eth0 → r1-eth1) → br-b → R2 (r2-eth1 → r2-eth0) → h2 192.168.30.100
```

**Forced TURN relay (`?relay=1` / `RELAY=1`)**

```
h1 → R1 → br-b → turn1 192.168.20.20 (relay port 49152–65535) → br-b → R2 → h2
```

The relayed path adds one hop through turn1 and its processing. Comparing direct and relay is part of the experiments.

### 7.4 Text chat

The caller creates the RTCDataChannel `chat` before the offer. Messages travel inside SCTP over the same DTLS/ICE
connection as the media, browser to browser. They never pass through the signaling server. A small control message
(`{type: "camera", on: true|false}`) on the same channel tells the other side when a camera is switched off.

---

## 8. Impairment points (experiments)

`scripts/impair.sh C1|C2|C3|clear` applies `tc netem` on the **egress** of three interfaces:

| Interface | Namespace | Affects |
|---|---|---|
| r1-eth1 | r1 | Traffic leaving Subnet A towards B/C |
| r2-eth1 | r2 | Traffic leaving Subnet C towards B/A |
| turn1-eth0 | turn1 | Relayed traffic (skip with `IMPAIR_TURN=0`) |

| Condition | Added delay | Packet loss |
|---|---|---|
| C1 | 0 ms | 0 % |
| C2 | 100 ms | 2 % |
| C3 | 200 ms | 5 % |

---

## 9. Two-device mode: second PC on the LAN (browser only)

A second computer (Windows/macOS, no Linux) joins a call with h1. We use **VirtualBox NAT + port forwarding**,
because the Wi-Fi refused a bridged VM.

```
Partner PC 192.168.1.4 ──LAN (gateway 192.168.1.1)──► Windows host 192.168.1.9
      :8443 / :8080 / :3478  ──VirtualBox NAT port forward──► Ubuntu VM 10.0.2.15
      ──04-lan.sh DNAT──► ws1 192.168.20.10 (8443, 8080) / turn1 192.168.20.20 (3478, 5349)
```

| Layer | Rule | From → To |
|---|---|---|
| VirtualBox NAT (Windows host) | `web` | host :8443/tcp → VM :8443 |
| | `signal` | host :8080/tcp → VM :8080 |
| | `turnudp` / `turntcp` | host :3478/udp+tcp → VM :3478 |
| VM `iptables` (04-lan.sh, chain WEBRTC_DNAT) | DNAT | VM :8443, :8080 → 192.168.20.10 |
| | DNAT | VM :3478 udp/tcp, :5349 → 192.168.20.20 |
| VM `iptables` (chain WEBRTC_SNAT) | MASQUERADE | 192.168.10/20/30.0/24 → out of the VM's LAN interface |
| VM (04-lan.sh) | uplink | br-b gets 192.168.20.254; R1, R2, ws1, turn1 default route via .254 |

**Per-client TURN address:** the signaling server reads the `Host` header of the WebSocket connection. Lab browsers
(h1/h2, which open 192.168.20.10) get TURN at 192.168.20.20. The partner PC (which opens 192.168.1.9) gets TURN at
192.168.1.9, which the port forwards deliver to turn1.

**Certificates:** our own mkcert CA. The server certificate covers `localhost 127.0.0.1 192.168.20.10 192.168.20.20
webrtc.lab 10.0.2.15` plus the host LAN IP (`EXTRA_SANS`). The partner PC installs the public CA certificate once,
from `https://<host-IP>:8443/ca.crt`.

**Media path in two-device mode:** ICE chooses automatically between direct (h1 → R1 → VM uplink → NAT → partner)
and TURN relay through turn1.

---

## 10. Verification commands

```bash
sudo ./scripts/03-topology.sh                                   # build the topology
sudo ip netns exec h1 ip route                                  # routing tables
sudo ip netns exec r1 ip route
sudo ip netns exec h1 ping -c2 192.168.30.100                   # reachability
sudo ip netns exec h1 traceroute -n 192.168.30.100              # 2 router hops
sudo ip netns exec h1 turnutils_stunclient 192.168.20.20        # STUN works
./scripts/collect-evidence.sh                                   # saves all of the above to evidence/
```
