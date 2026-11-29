Mean ± sample standard deviation over the runs of each cell.

| Path | Cond. | Runs | Call setup (ms) | ICE gathering (ms) | RTT (ms) | Jitter (ms) | Packet loss (%) | Concealed audio (%) | Audio bitrate (kbps) | Video bitrate (kbps) |
|---|---|---|---|---|---|---|---|---|---|---|
| Direct | C1 | 3 | 626 ± 307 | 146 ± 18 | 3.4 ± 0.8 | 2.2 ± 0.6 | 0.00 ± 0.00 | 0.14 ± 0.11 | 32.3 ± 0.1 | 448 ± 1 |
| Direct | C2 | 3 | 1221 ± 90 | 469 ± 78 | 204.3 ± 0.9 | 2.6 ± 0.4 | 2.16 ± 0.24 | 2.33 ± 0.33 | 31.6 ± 0.1 | 738 ± 94 |
| Direct | C3 | 3 | 2471 ± 837 | 778 ± 32 | 404.8 ± 1.5 | 2.3 ± 0.4 | 5.08 ± 0.41 | 4.86 ± 0.45 | 30.5 ± 0.3 | 1126 ± 194 |
| Relay | C1 | 3 | 493 ± 299 | 144 ± 15 | 5.0 ± 2.1 | 1.7 ± 0.5 | 0.00 ± 0.00 | 0.23 ± 0.07 | 32.4 ± 0.0 | 450 ± 2 |
| Relay | C2 | 3 | 1328 ± 144 | 548 ± 67 | 204.4 ± 0.9 | 2.4 ± 0.4 | 2.02 ± 0.32 | 1.90 ± 0.46 | 31.7 ± 0.1 | 847 ± 47 |
| Relay | C3 | 3 | 1623 ± 399 | 563 ± 68 | 204.7 ± 0.4 | 2.4 ± 0.2 | 2.04 ± 0.29 | 3.45 ± 3.06 | 31.6 ± 0.1 | 894 ± 136 |

Extra delay added by the TURN relay (relay RTT minus direct RTT; ± = combined SD).

| Cond. | Direct RTT (ms) | Relay RTT (ms) | TURN extra delay (ms) |
|---|---|---|---|
| C1 | 3.4 ± 0.8 | 5.0 ± 2.1 | +1.5 ± 2.3 |
| C2 | 204.3 ± 0.9 | 204.4 ± 0.9 | +0.1 ± 1.3 |
