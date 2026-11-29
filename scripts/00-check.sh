#!/usr/bin/env bash
# Prints OK / MISSING for everything the project needs. Safe to run any time (read-only).
# Usage: ./scripts/00-check.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ok()   { echo "OK       $*"; }
bad()  { echo "MISSING  $*"; }
warn() { echo "WARN     $*"; }

echo "== Tools"
for c in ip bridge ping dig traceroute iperf3 tcpdump tc iptables node npm turnserver turnutils_stunclient \
         turnutils_uclient certutil curl mkcert wireshark tshark dumpcap ffmpeg openssl unzip google-chrome; do
  command -v "$c" >/dev/null && ok "$c" || bad "$c"
done
if command -v node >/dev/null; then
  [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] && ok "node version $(node -v) (>=18)" || bad "node >=18 (have $(node -v))"
fi
lsmod | grep -q sch_netem && ok "sch_netem kernel module" || { sudo modprobe sch_netem 2>/dev/null && ok "sch_netem (just loaded)" || bad "sch_netem"; }
systemctl is-active --quiet coturn 2>/dev/null && warn "coturn system service is running (01-install.sh stops it)" || ok "coturn system service stopped"

echo "== Project files (created by 01-install.sh / 02-certs.sh)"
for f in server/node_modules/ws/package.json assets/test.wav certs/server.pem certs/server-key.pem certs/rootCA.crt /etc/coturn/certs/server.pem; do
  [ -e "$f" ] && ok "$f" || bad "$f"
done

echo "== Topology (created by: sudo ./scripts/03-topology.sh)"
if [ "$(sudo ip netns list 2>/dev/null | grep -cE '^(h1|h2|r1|r2|ws1|turn1)( |$)')" -eq 6 ]; then
  ok "6 namespaces"
  sudo ip netns exec h1 ping -c1 -W1 192.168.30.100 >/dev/null 2>&1 && ok "h1 -> h2 ping" || bad "h1 -> h2 ping"
else
  bad "namespaces (normal after a reboot: run sudo ./scripts/03-topology.sh)"
fi

echo "== Network"
LAN_IF="$(ip -4 route show default | awk '{print $5; exit}')"
LAN_IP="$(ip -4 -o addr show dev "$LAN_IF" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -1)"
echo "VM LAN interface: ${LAN_IF:-none}   VM LAN IP: ${LAN_IP:-none}"
case "$LAN_IP" in
  10.0.2.*) warn "VirtualBox NAT address: fine for one machine; set 'Bridged Adapter' for two laptops" ;;
  "")       warn "no LAN IP" ;;
  *)        ok "LAN address (two-laptop mode possible)" ;;
esac
ip -4 addr show dev br-b 2>/dev/null | grep -q 192.168.20.254 && ok "two-laptop mode ON (04-lan.sh)" || echo "info     two-laptop mode off (run sudo ./scripts/04-lan.sh when needed)"
