#!/usr/bin/env bash
# Reference build of the 3-subnet topology (Member 1 owns the authoritative version).
# Usage: sudo scripts/03-topology.sh [down]
set -euo pipefail
[ "$EUID" -eq 0 ] || { echo "run with sudo"; exit 1; }
NS="h1 h2 r1 r2 ws1 turn1"
"$(dirname "$0")/04-lan.sh" down >/dev/null 2>&1 || true   # drop two-laptop rules from a previous run
# stop anything still running inside the old namespaces (coturn, signaling, Chrome): a running process keeps
# its namespace and veth cables alive, and the rebuild below would then fail with "RTNETLINK: File exists"
for ns in $NS; do ip netns pids "$ns" 2>/dev/null | xargs -r kill 2>/dev/null || true; done
pkill -x turnserver 2>/dev/null || true; sleep 1
for ns in $NS; do ip netns del "$ns" 2>/dev/null || true; done
for l in sw-r1 sw-r2 sw-ws1 sw-turn1 r1-eth0 r2-eth0 h1-eth0 h2-eth0 br-b; do ip link del "$l" 2>/dev/null || true; done
[ "${1:-}" = "down" ] && exit 0

for ns in $NS; do ip netns add "$ns"; ip netns exec "$ns" ip link set lo up; done
ip link add br-b type bridge && ip link set br-b up           # Subnet B "switch"
sysctl -qw net.bridge.bridge-nf-call-iptables=0 2>/dev/null || true   # avoid Docker/br_netfilter drops

direct() { # nsA ifA ipA nsB ifB ipB
  ip link add "$2" type veth peer name "$5"
  ip link set "$2" netns "$1"; ip link set "$5" netns "$4"
  ip netns exec "$1" ip addr add "$3" dev "$2"; ip netns exec "$1" ip link set "$2" up
  ip netns exec "$4" ip addr add "$6" dev "$5"; ip netns exec "$4" ip link set "$5" up
}
onbridge() { # ns ifname ip
  ip link add "$2" type veth peer name "sw-$1"
  ip link set "$2" netns "$1"; ip link set "sw-$1" master br-b; ip link set "sw-$1" up
  ip netns exec "$1" ip addr add "$3" dev "$2"; ip netns exec "$1" ip link set "$2" up
}
direct h1 h1-eth0 192.168.10.100/24  r1 r1-eth0 192.168.10.1/24      # Subnet A
direct h2 h2-eth0 192.168.30.100/24  r2 r2-eth0 192.168.30.1/24      # Subnet C
onbridge r1    r1-eth1    192.168.20.1/24                              # Subnet B
onbridge r2    r2-eth1    192.168.20.2/24
onbridge ws1   ws1-eth0   192.168.20.10/24
onbridge turn1 turn1-eth0 192.168.20.20/24

x() { ip netns exec "$@"; }
x h1 ip route add default via 192.168.10.1
x h2 ip route add default via 192.168.30.1
x r1 ip route add 192.168.30.0/24 via 192.168.20.2
x r2 ip route add 192.168.10.0/24 via 192.168.20.1
for h in ws1 turn1; do
  x $h ip route add 192.168.10.0/24 via 192.168.20.1
  x $h ip route add 192.168.30.0/24 via 192.168.20.2
done
x r1 sysctl -qw net.ipv4.ip_forward=1
x r2 sysctl -qw net.ipv4.ip_forward=1
echo "Topology up. Test: sudo ip netns exec h1 ping -c2 192.168.30.100"
echo "Two laptops? Also run: sudo ./scripts/04-lan.sh"
