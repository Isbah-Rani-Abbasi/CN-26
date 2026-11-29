#!/usr/bin/env bash
# ./scripts/impair.sh C1|C2|C3|clear
# netem (egress) on r1-eth1, r2-eth1 and turn1-eth0. IMPAIR_TURN=0 leaves turn1-eth0 clean.
# turn1-eth0 is impaired so the relayed path crosses one extra impaired hop (TURN as a remote relay).
set -euo pipefail
[ "$EUID" -eq 0 ] || exec sudo -E "$0" "$@"
TARGETS=("r1 r1-eth1" "r2 r2-eth1" "turn1 turn1-eth0")
case "${1:-}" in
  C1) D=0;   L=0 ;;
  C2) D=100; L=2 ;;
  C3) D=200; L=5 ;;
  clear) for t in "${TARGETS[@]}"; do read -r ns ifc <<<"$t"; ip netns exec "$ns" tc qdisc del dev "$ifc" root 2>/dev/null || true; done
         echo "netem cleared"; exit 0 ;;
  *) echo "usage: $0 C1|C2|C3|clear"; exit 1 ;;
esac
[ "${IMPAIR_TURN:-1}" = 1 ] || TARGETS=("r1 r1-eth1" "r2 r2-eth1")
for t in "${TARGETS[@]}"; do
  read -r ns ifc <<<"$t"
  ip netns exec "$ns" tc qdisc replace dev "$ifc" root netem delay "${D}ms" loss "${L}%"
  echo "$1 applied on $ns/$ifc: delay=${D}ms loss=${L}%"
done
