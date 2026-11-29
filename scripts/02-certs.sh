#!/usr/bin/env bash
# Creates the HTTPS/WSS/TURNS certificate. Run as your NORMAL user (not sudo) so the mkcert CA lands in
# your browser's trust store.
# The certificate covers the lab addresses AND the VM's current LAN IP (for the second laptop).
# Re-run it if the VM's LAN IP changes, then restart "./scripts/run.sh signal".
# Usage: ./scripts/02-certs.sh
set -euo pipefail
[ "$EUID" -ne 0 ] || { echo "run WITHOUT sudo"; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/certs" && cd "$ROOT/certs"

# VM addresses (LAN IP etc.), skipping the lab uplink address added by 04-lan.sh
LAN_IPS="$(hostname -I | tr ' ' '\n' | grep -E '^[0-9.]+$' | grep -v '^192\.168\.20\.254$' || true)"
NAMES="localhost 127.0.0.1 192.168.20.10 192.168.20.20 webrtc.lab $LAN_IPS ${EXTRA_SANS:-}"

mkcert -install
mkcert -cert-file server.pem -key-file server-key.pem $NAMES
cp "$(mkcert -CAROOT)/rootCA.pem" rootCA.crt     # public CA certificate, offered to the second PC at /ca.crt

# coturn (TURNS on 5349) reads its own copy
sudo install -d /etc/coturn/certs
sudo install -m 640 -g turnserver server.pem server-key.pem /etc/coturn/certs/ 2>/dev/null \
  || sudo install -m 644 server.pem server-key.pem /etc/coturn/certs/

echo
echo "Certificate names: $NAMES"
echo "Restart Chrome so it sees the CA. Next: sudo ./scripts/03-topology.sh"
