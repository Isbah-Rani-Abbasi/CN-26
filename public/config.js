// All network settings for the browser app live here.

const CONFIG = {
    // Signaling server: always port 8080 on the same host that served this page (port 8443).
    //   Lab browser (h1/h2):   https://192.168.20.10:8443  -> wss://192.168.20.10:8080
    //   Second laptop (LAN):   https://<VM LAN IP>:8443    -> wss://<VM LAN IP>:8080
    //   Any other name works the same way, e.g. https://localhost:8443 -> wss://localhost:8080
    // (v3 sent localhost to port 8443, which is the web server, not signaling: fixed in v4.)
    SIGNALING_URL: (location.protocol === "https:" ? "wss://" : "ws://") + location.hostname + ":8080",

    // STUN/TURN servers. Left empty here on purpose: the signaling server sends the list,
    // with time-limited TURN credentials, in the "joined" message (see app.js).
    // Lab browsers get coturn's lab address (192.168.20.20); a second laptop gets the VM's LAN IP,
    // which scripts/04-lan.sh forwards to coturn.
    ICE_SERVERS: [],

    // "all"   = direct P2P when possible
    // "relay" = force every packet through TURN
    // Open the page with ?relay=1 to switch to "relay". Both browsers should use the same mode.
    ICE_TRANSPORT_POLICY:
        new URLSearchParams(location.search).get("relay") === "1" ? "relay" : "all",
};
