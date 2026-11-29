#!/usr/bin/env bash
# Two-laptop mode: lets a second PC on the same Wi-Fi/LAN (Windows/macOS, browser only, no Linux) join calls.
#
# What it does (on the VM only, nothing on the second PC):
#   1. The VM joins Subnet B as an uplink (br-b = 192.168.20.254); routers/servers get a default route to it.
#   2. Port forwards from the VM's LAN IP:  8443, 8080 -> ws1 (192.168.20.10)   web app + signaling
#                                           3478 udp/tcp, 5349 -> turn1 (192.168.20.20)  STUN/TURN
#   3. Lab traffic leaving to the LAN is NATed to the VM's LAN IP, so h1/h2 can reach the second PC.
# The second PC then opens https://<VM LAN IP>:8443 . Media flows directly to h1/h2 when possible,
# otherwise through coturn (both happen automatically through ICE).
#
# Needs: VirtualBox network adapter = "Bridged Adapter" (so the VM has an IP on your Wi-Fi/LAN).
# Usage: sudo ./scripts/04-lan.sh          (run AFTER 03-topology.sh, and again after every rebuild)
#        sudo ./scripts/04-lan.sh down     (remove everything this script added)
#        LAN_IF=enp0s3 sudo -E ./scripts/04-lan.sh   (pick the LAN interface yourself)
set -euo pipefail
[ "$EUID" -eq 0 ] || { echo "run with sudo"; exit 1; }
UPLINK=192.168.20.254

cleanup() {
  for spec in "nat PREROUTING WEBRTC_DNAT" "nat POSTROUTING WEBRTC_SNAT" "filter FORWARD WEBRTC_FWD"; do
    read -r table chain own <<<"$spec"
    while iptables -t "$table" -D "$chain" -j "$own" 2>/dev/null; do :; done
    iptables -t "$table" -F "$own" 2>/dev/null || true
    iptables -t "$table" -X "$own" 2>/dev/null || true
  done
  ip addr del "$UPLINK/24" dev br-b 2>/dev/null || true
  ip route del 192.168.10.0/24 via 192.168.20.1 2>/dev/null || true
  ip route del 192.168.30.0/24 via 192.168.20.2 2>/dev/null || true
  for ns in r1 r2 ws1 turn1; do ip netns exec "$ns" ip route del default via "$UPLINK" 2>/dev/null || true; done
}

cleanup
if [ "${1:-}" = "down" ]; then echo "Two-laptop mode OFF"; exit 0; fi

ip link show br-b >/dev/null 2>&1 || { echo "br-b not found: run  sudo ./scripts/03-topology.sh  first"; exit 1; }
LAN_IF="${LAN_IF:-$(ip -4 route show default | awk '{print $5; exit}')}"
[ -n "$LAN_IF" ] || { echo "No default route / LAN interface found. Is the VM connected to the network?"; exit 1; }
LAN_IP="$(ip -4 -o addr show dev "$LAN_IF" | awk '{print $4}' | cut -d/ -f1 | head -1)"
[ -n "$LAN_IP" ] || { echo "Interface $LAN_IF has no IPv4 address"; exit 1; }
case "$LAN_IP" in
  10.0.2.*) echo "WARNING: $LAN_IP is a VirtualBox NAT address. The second PC cannot reach it."
            echo "         VirtualBox > Settings > Network > Adapter 1 > Attached to: Bridged Adapter, then reboot the VM." ;;
esac

# 1. VM as uplink on Subnet B
ip addr add "$UPLINK/24" dev br-b
ip route replace 192.168.10.0/24 via 192.168.20.1
ip route replace 192.168.30.0/24 via 192.168.20.2
sysctl -qw net.ipv4.ip_forward=1
for ns in r1 r2 ws1 turn1; do ip netns exec "$ns" ip route replace default via "$UPLINK"; done

# 2. Port forwards (only for traffic arriving on the LAN interface)
iptables -t nat -N WEBRTC_DNAT
iptables -t nat -A PREROUTING -j WEBRTC_DNAT
iptables -t nat -A WEBRTC_DNAT -i "$LAN_IF" -p tcp -m multiport --dports 8080,8443 -j DNAT --to-destination 192.168.20.10
iptables -t nat -A WEBRTC_DNAT -i "$LAN_IF" -p udp --dport 3478 -j DNAT --to-destination 192.168.20.20
iptables -t nat -A WEBRTC_DNAT -i "$LAN_IF" -p tcp -m multiport --dports 3478,5349 -j DNAT --to-destination 192.168.20.20

# 3. NAT lab subnets out to the LAN
iptables -t nat -N WEBRTC_SNAT
iptables -t nat -A POSTROUTING -j WEBRTC_SNAT
for net in 192.168.10.0/24 192.168.20.0/24 192.168.30.0/24; do
  iptables -t nat -A WEBRTC_SNAT -s "$net" -o "$LAN_IF" -j MASQUERADE
done

# Allow forwarding even if ufw/Docker set the FORWARD policy to DROP
iptables -N WEBRTC_FWD
iptables -I FORWARD 1 -j WEBRTC_FWD
iptables -A WEBRTC_FWD -i br-b -o "$LAN_IF" -j ACCEPT
iptables -A WEBRTC_FWD -i "$LAN_IF" -o br-b -j ACCEPT

echo "Two-laptop mode ON ($LAN_IF $LAN_IP)"
echo "  Second PC, step 1 (once): open https://$LAN_IP:8443/ca.crt and install it as a trusted root CA"
echo "  Second PC, step 2:        open https://$LAN_IP:8443"
echo "  VM side:                  ./scripts/run.sh h1     (same room ID on both)"
