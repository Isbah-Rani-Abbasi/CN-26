#!/usr/bin/env bash
# ./scripts/run.sh turn | signal | h1 | h2 | lan-info
#   turn      coturn inside namespace turn1 (192.168.20.20)        -> keep this terminal open
#   signal    Node signaling + web app inside ws1 (192.168.20.10)  -> keep this terminal open
#   h1 / h2   Chrome inside namespace h1 (caller side) or h2 (callee side)
#   lan-info  prints the address the second laptop should open
# Browser options (env): RELAY=1 force TURN   REAL=1 real mic/camera instead of fake test devices
#                        AUTO=1 answer incoming calls automatically (experiments: fair call-setup time)
#                        HEADLESS=1   PROFILE=<dir>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONF="$ROOT/coturn/turnserver.conf"
SECRET="$(grep '^static-auth-secret=' "$CONF" | cut -d= -f2-)"   # single source of truth
WAV="${WAV:-$ROOT/assets/test.wav}"
mkdir -p "$ROOT/captures" "$ROOT/results"
need_topology() { sudo ip netns list | grep -qE "^$1( |$)" || { echo "Namespace $1 missing: run  sudo ./scripts/03-topology.sh"; exit 1; }; }

case "${1:-}" in
  turn)   need_topology turn1
          exec sudo ip netns exec turn1 turnserver -c "$CONF" ;;
  signal) need_topology ws1
          [ -f "$ROOT/certs/server.pem" ] || { echo "No certificate: run ./scripts/02-certs.sh"; exit 1; }
          cd "$ROOT/server"
          # runs inside ws1 but as YOUR user, so results/ files are owned by you
          exec sudo ip netns exec ws1 sudo -u "$USER" env TURN_SECRET="$SECRET" TURN_HOST=192.168.20.20 \
            RESULTS_DIR="$ROOT/results" "$(command -v node)" signaling-server.js ;;
  h1|h2)  need_topology "$1"
          # Pick Condition/Run and Join in the page. RELAY=1 forces TURN; raw=1 disables Chrome audio processing.
          URL="https://192.168.20.10:8443/?raw=1${RELAY:+&relay=1}${AUTO:+&auto=1}"
          PROFILE_DIR="${PROFILE:-$HOME/.webrtc-lab/chrome-$1}"   # persistent: recordings live in this profile's localStorage
          mkdir -p "$PROFILE_DIR"
          if [ -n "${REAL:-}" ]; then
            URL="https://192.168.20.10:8443/?x=1${RELAY:+&relay=1}${AUTO:+&auto=1}"   # real mic: keep echo cancellation on
            MEDIA_FLAGS=()                                       # real devices, Chrome asks for permission
          else
            # fake mic = assets/test.wav, fake camera = Chrome's moving test pattern (video works with no webcam)
            MEDIA_FLAGS=(--use-fake-ui-for-media-stream --use-fake-device-for-media-stream
                         "--use-file-for-fake-audio-capture=$WAV")
          fi
          exec sudo ip netns exec "$1" sudo -u "$USER" env DISPLAY="${DISPLAY:-:0}" \
            XAUTHORITY="${XAUTHORITY:-$HOME/.Xauthority}" HOME="$HOME" XDG_RUNTIME_DIR="/run/user/$(id -u)" \
            ${WAYLAND_DISPLAY:+WAYLAND_DISPLAY=$WAYLAND_DISPLAY} \
            SSLKEYLOGFILE="$ROOT/captures/sslkeys-$1.log" \
            google-chrome --user-data-dir="$PROFILE_DIR" --no-first-run --no-default-browser-check \
            --autoplay-policy=no-user-gesture-required "${MEDIA_FLAGS[@]}" \
            --disable-features=WebRtcHideLocalIpsWithMdns ${HEADLESS:+--headless=new} "$URL" ;;
  lan-info)
          LAN_IF="$(ip -4 route show default | awk '{print $5; exit}')"
          LAN_IP="$(ip -4 -o addr show dev "$LAN_IF" | awk '{print $4}' | cut -d/ -f1 | head -1)"
          echo "Second PC (browser only):"
          echo "  1) once:  https://$LAN_IP:8443/ca.crt   -> install as Trusted Root CA, restart the browser"
          echo "  2) open:  https://$LAN_IP:8443          -> same room ID as h1"
          ip -4 addr show dev br-b 2>/dev/null | grep -q 192.168.20.254 \
            || echo "  NOTE: two-laptop mode is OFF. Run: sudo ./scripts/04-lan.sh" ;;
  *) echo "usage: $0 turn|signal|h1|h2|lan-info"; exit 1 ;;
esac
