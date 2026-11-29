#!/usr/bin/env bash
# One-time install for Ubuntu 22.04 / 24.04. Run as your NORMAL user (it uses sudo where needed).
# Usage: ./scripts/01-install.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APT="sudo DEBIAN_FRONTEND=noninteractive apt-get install -y"

sudo apt-get update
# Answer Wireshark's "allow non-root capture?" question up front so the install never stops to ask
echo "wireshark-common wireshark-common/install-setuid boolean true" | sudo debconf-set-selections
$APT iproute2 bridge-utils iputils-ping dnsutils traceroute iperf3 tcpdump iptables \
     coturn libnss3-tools curl ca-certificates openssl unzip \
     wireshark tshark ffmpeg
sudo usermod -aG wireshark "$USER" || true   # capture without sudo after next login

# Node.js >= 18 (Ubuntu 24.04 ships 18; 22.04 ships 12 -> use NodeSource 20)
if ! command -v node >/dev/null; then $APT nodejs npm || true; fi
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  $APT nodejs
fi
command -v npm >/dev/null || $APT npm

# mkcert (local certificate authority for HTTPS)
if ! command -v mkcert >/dev/null; then
  $APT mkcert 2>/dev/null || {
    curl -fJLo /tmp/mkcert "https://dl.filippo.io/mkcert/latest?for=linux/amd64"
    chmod +x /tmp/mkcert && sudo mv /tmp/mkcert /usr/local/bin/mkcert; }
fi

# Google Chrome .deb (the snap Chromium cannot run inside network namespaces)
if ! command -v google-chrome >/dev/null; then
  curl -fLo /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  $APT /tmp/chrome.deb
fi

# netem kernel module for tc impairments
sudo modprobe sch_netem || true

# We launch coturn ourselves inside the turn1 namespace; stop the system service
sudo systemctl disable --now coturn 2>/dev/null || true

# Repeatable audio source for Chrome's fake microphone (16-bit PCM WAV, 48 kHz mono)
mkdir -p "$ROOT/assets"
[ -f "$ROOT/assets/test.wav" ] || ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=440:duration=60" \
  -ar 48000 -ac 1 -c:a pcm_s16le "$ROOT/assets/test.wav"

# Node dependency (ws)
(cd "$ROOT/server" && npm install --no-audit --no-fund)

echo
echo "Install done. Now run: ./scripts/02-certs.sh"
