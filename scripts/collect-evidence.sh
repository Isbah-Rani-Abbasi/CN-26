#!/usr/bin/env bash
# Routing tables, traceroute, ping, iperf3, tc state -> evidence/   (topology must be up)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$ROOT/evidence"; mkdir -p "$OUT"
x() { sudo ip netns exec "$@"; }
{ for n in h1 r1 r2 h2 ws1 turn1; do
    echo "=== $n: addresses"; x "$n" ip -br addr; echo "=== $n: routes"; x "$n" ip route; echo
  done; } | tee "$OUT/routing_tables.txt"
x h1 traceroute -n 192.168.30.100 | tee "$OUT/traceroute_h1_to_h2.txt"
x h2 traceroute -n 192.168.10.100 | tee "$OUT/traceroute_h2_to_h1.txt"
x h1 ping -c 5 192.168.30.100 | tee "$OUT/ping_h1_h2.txt"
x ws1 iperf3 -s -D; sleep 1
x h1 iperf3 -c 192.168.20.10 -t 10 | tee "$OUT/iperf3_h1_ws1.txt"
x h2 iperf3 -c 192.168.20.10 -t 10 | tee "$OUT/iperf3_h2_ws1.txt"
sudo pkill iperf3 || true
{ for n in r1 r2 turn1; do echo "=== $n"; x "$n" tc qdisc show; done; } | tee "$OUT/tc_state.txt"
echo "Evidence saved in $OUT"
