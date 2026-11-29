#!/usr/bin/env bash
# ./scripts/capture.sh start <label>   -> captures/<label>_{client,turn,signaling}.pcapng
# ./scripts/capture.sh stop
# dumpcap writes to /tmp first (root cannot always create files in the project folder), stop copies them here.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$ROOT/captures"; TMP=/tmp/webrtc-captures
mkdir -p "$OUT"
case "${1:-}" in
  start)
    LABEL="${2:?label required}"
    sudo mkdir -p "$TMP" && sudo chmod 777 "$TMP"
    for t in "h1 h1-eth0 client" "turn1 turn1-eth0 turn" "ws1 ws1-eth0 signaling"; do
      read -r ns ifc tag <<<"$t"
      sudo ip netns exec "$ns" dumpcap -q -i "$ifc" -w "$TMP/${LABEL}_${tag}.pcapng" 2>"$TMP/${LABEL}_${tag}.log" &
    done
    sleep 2
    n=$(pgrep -c dumpcap || true)
    echo "capturing ($n dumpcap running) -> $TMP/${LABEL}_*.pcapng"
    [ "$n" -ge 3 ] || { echo "PROBLEM: not all captures started:"; cat "$TMP/${LABEL}"_*.log; } ;;
  stop)
    sudo pkill -INT dumpcap; sleep 2
    sudo cp "$TMP"/*.pcapng "$OUT"/ 2>/dev/null && sudo rm -f "$TMP"/*.pcapng
    sudo chown "$USER":"$(id -gn)" "$OUT"/*.pcapng 2>/dev/null
    ls -lh "$OUT"/*.pcapng 2>/dev/null || { echo "No capture files. Errors:"; cat "$TMP"/*.log 2>/dev/null; } ;;
  *) echo "usage: $0 start <label> | stop"; exit 1 ;;
esac
