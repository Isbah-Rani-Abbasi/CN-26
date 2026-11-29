// Stage 1 environment checks. Each check adds a line with a pass/fail icon.

const results = document.getElementById("results");

function report(label, ok, detail = "") {
    const li = document.createElement("li");
    li.innerHTML = `<span class="icon">${ok ? "✅" : "❌"}</span><span><b></b><span class="detail"></span></span>`;
    li.querySelector("b").textContent = label;
    li.querySelector(".detail").textContent = detail;
    results.appendChild(li);
    window.checkResults = window.checkResults || {};
    window.checkResults[label] = ok;
}

// 1. Secure context: browsers only allow the microphone on HTTPS or localhost.
report(
    "Secure context (needed for microphone)",
    window.isSecureContext,
    location.origin + (window.isSecureContext ? "" : " is not secure: use localhost or HTTPS")
);

// 2. Browser supports the WebRTC APIs we will use.
report("RTCPeerConnection available", typeof RTCPeerConnection === "function");
report("getUserMedia available", !!navigator.mediaDevices?.getUserMedia);

// 3. Signaling server reachable: connect, join a test room, expect "joined".
(function checkSignaling() {
    const label = "Signaling server reachable";
    const ws = new WebSocket(CONFIG.SIGNALING_URL);
    let done = false;
    const finish = (ok, detail) => {
        if (done) return; // report only the first outcome
        done = true;
        clearTimeout(timer);
        report(label, ok, detail);
        ws.close();
    };
    const timer = setTimeout(
        () => finish(false, "No reply from " + CONFIG.SIGNALING_URL + " (is `npm run dev` running?)"),
        3000
    );

    ws.onopen = () => ws.send(JSON.stringify({ type: "join", room: "stage1-check" }));
    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        finish(msg.type === "joined", CONFIG.SIGNALING_URL + " replied: " + msg.type);
    };
    ws.onerror = () => finish(false, "Could not connect to " + CONFIG.SIGNALING_URL);
})();

// 4. WebRTC loopback: two peer connections inside this page exchange a
//    data-channel message. Proves offer/answer, ICE and DTLS work in this browser.
(async function checkLoopback() {
    const pcA = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS });
    const pcB = new RTCPeerConnection({ iceServers: CONFIG.ICE_SERVERS });
    pcA.onicecandidate = (e) => e.candidate && pcB.addIceCandidate(e.candidate);
    pcB.onicecandidate = (e) => e.candidate && pcA.addIceCandidate(e.candidate);

    const timer = setTimeout(() => report("WebRTC loopback (data channel)", false, "Timed out"), 5000);

    pcB.ondatachannel = (e) => {
        e.channel.onmessage = (m) => {
            clearTimeout(timer);
            report("WebRTC loopback (data channel)", m.data === "ping", "Received: " + m.data);
            pcA.close();
            pcB.close();
        };
    };

    const channel = pcA.createDataChannel("test");
    channel.onopen = () => channel.send("ping");

    const offer = await pcA.createOffer();
    await pcA.setLocalDescription(offer);
    await pcB.setRemoteDescription(offer);
    const answer = await pcB.createAnswer();
    await pcB.setLocalDescription(answer);
    await pcA.setRemoteDescription(answer);
})();

// 5. Microphone: needs a click because the browser asks for permission.
document.getElementById("micBtn").addEventListener("click", async () => {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const track = stream.getAudioTracks()[0];
        report("Microphone access", true, track.label || "Microphone granted");
        track.stop();
    } catch (err) {
        report("Microphone access", false, err.name + ": " + err.message);
    }
});
