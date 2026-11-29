// ConnectNow - main application logic (Member 3).
//
// Stage 2: joining/leaving rooms through the signaling server, seeing when the
// other person is present, and keeping every button in the right state.
// Voice (Stage 3-4), chat (Stage 5) and video (v4) plug into the same state object.

// ---------- Page elements ----------

const $ = (id) => document.getElementById(id);

const el = {
    serverBadge: $("serverBadge"),
    roomForm: $("roomForm"),
    roomInput: $("roomInput"),
    joinBtn: $("joinBtn"),
    roomStatus: $("roomStatus"),
    localState: $("localState"),
    remoteState: $("remoteState"),
    micSelect: $("micSelect"),
    micBtn: $("micBtn"),
    micMeter: $("micMeter"),
    micStatus: $("micStatus"),
    cameraSelect: $("cameraSelect"),
    useCamera: $("useCamera"),
    cameraBtn: $("cameraBtn"),
    localTile: $("localTile"),
    remoteTile: $("remoteTile"),
    localVideo: $("localVideo"),
    remoteVideo: $("remoteVideo"),
    localOverlay: $("localOverlay"),
    remoteOverlay: $("remoteOverlay"),
    mVideo: $("mVideo"),
    mSetup: $("mSetup"),
    mIce: $("mIce"),
    mRtt: $("mRtt"),
    mJitter: $("mJitter"),
    mLoss: $("mLoss"),
    mBitrate: $("mBitrate"),
    mPath: $("mPath"),
    mCodec: $("mCodec"),
    mConcealed: $("mConcealed"),
    conditionSelect: $("conditionSelect"),
    runInput: $("runInput"),
    recordCount: $("recordCount"),
    recordsBody: $("recordsBody"),
    exportCsvBtn: $("exportCsvBtn"),
    exportJsonBtn: $("exportJsonBtn"),
    clearRecordsBtn: $("clearRecordsBtn"),
    callBtn: $("callBtn"),
    answerBtn: $("answerBtn"),
    muteBtn: $("muteBtn"),
    hangupBtn: $("hangupBtn"),
    callStatus: $("callStatus"),
    chatMessages: $("chatMessages"),
    chatForm: $("chatForm"),
    messageInput: $("messageInput"),
    sendBtn: $("sendBtn"),
    iceMode: $("iceMode"),
    eventLog: $("eventLog"),
    clearLogBtn: $("clearLogBtn"),
};

// ---------- Application state ----------
//
// connection: "offline" | "connecting" | "joined"
// ?auto=1 in the URL: answer incoming calls automatically (used for the experiments)
const AUTO_ANSWER = new URLSearchParams(location.search).get("auto") === "1";

// call:       "idle" | "calling" | "ringing" | "connecting" | "connected"
//             calling    = I sent an offer, waiting for an answer
//             ringing    = I received an offer, Answer button is lit
//             connecting = offer/answer done, ICE + DTLS in progress
// mic:        "off" | "starting" | "on"   (mic and camera start and stop together)

const state = {
    connection: "offline",
    room: null,
    peerPresent: false,
    call: "idle",
    callNote: null,     // last call message, e.g. "The other person hung up"
    unstable: false,    // connection temporarily "disconnected"
    mic: "off",
    micError: null,
    muted: false,
    cameraOff: false,       // I switched my camera off (track still captured)
    remoteCameraOff: false, // the other person told us their camera is off (over the data channel)
    chatOpen: false,    // RTCDataChannel is open and can send
    error: null,
};

let signaling = null;
let session = null;     // the current CallSession, if any
let chatChannel = null; // the current RTCDataChannel, if any

// Random ID used only to settle "both clicked Call at the same moment"
const clientId = Math.random().toString(36).slice(2);

// ---------- Event log ----------

function timestamp() {
    const d = new Date();
    return d.toTimeString().slice(0, 8) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

// kind: "info" | "in" | "out" | "err"
function logEvent(text, kind = "info") {
    const li = document.createElement("li");
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = timestamp();
    const body = document.createElement("span");
    body.className = kind;
    body.textContent = text;
    li.append(time, body);
    el.eventLog.appendChild(li);
    el.eventLog.scrollTop = el.eventLog.scrollHeight;
}

// ---------- Rendering: turn state into what the user sees ----------

function render() {
    const joined = state.connection === "joined";
    const busy = state.connection === "connecting";

    // Header badge
    const badge = {
        offline: ["Offline", "badge-off"],
        connecting: ["Connecting…", "badge-wait"],
        joined: state.peerPresent ? ["Peer online", "badge-ok"] : ["Waiting for peer", "badge-wait"],
    }[state.connection];
    if (state.error && state.connection === "offline") badge.splice(0, 2, "Error", "badge-err");
    el.serverBadge.textContent = badge[0];
    el.serverBadge.className = "badge " + badge[1];

    // Room section
    el.roomInput.disabled = joined || busy;
    el.joinBtn.disabled = busy;
    el.joinBtn.textContent = joined ? "Leave room" : busy ? "Joining…" : "Join room";
    el.joinBtn.className = "btn " + (joined ? "btn-red" : "btn-primary");

    if (state.error) {
        el.roomStatus.textContent = state.error;
    } else if (joined) {
        el.roomStatus.textContent = `In room "${state.room}"` +
            (state.peerPresent ? " with 1 other person" : ". Share this room ID with the other person.");
    } else {
        el.roomStatus.textContent = busy ? "Connecting to signaling server…" : "Not connected";
    }
    el.roomStatus.classList.toggle("error", !!state.error);

    // People cards (localState is set below, after the call state)
    el.remoteState.textContent = state.peerPresent ? "In the room" : joined ? "Waiting to join…" : "No one here yet";

    // Microphone
    const inCall = state.call !== "idle";
    el.micBtn.disabled = state.mic === "starting" || inCall; // during a call the call owns the mic
    el.micBtn.textContent = state.mic === "on" ? "Stop test" : state.mic === "starting" ? "Starting…" : "Test devices";
    el.micSelect.disabled = state.mic === "starting" || inCall;
    el.cameraSelect.disabled = state.mic === "starting" || inCall || !el.useCamera.checked;
    el.useCamera.disabled = state.mic === "starting" || inCall;
    el.micMeter.classList.toggle("muted", state.muted);
    if (state.micError) {
        el.micStatus.textContent = state.micError;
    } else if (state.mic === "on") {
        el.micStatus.textContent = (state.muted ? "Muted: " : "Live: ") + (Media.track?.label || "microphone");
    } else {
        el.micStatus.textContent = state.mic === "starting" ? "Waiting for permission…" : "Microphone off";
    }
    el.micStatus.classList.toggle("error", !!state.micError);

    // Call controls: which buttons make sense in each call state
    const canCall = joined && state.peerPresent && state.call === "idle";
    el.callBtn.disabled = !canCall;
    el.answerBtn.disabled = state.call !== "ringing";
    el.muteBtn.disabled = state.mic !== "on";
    el.hangupBtn.disabled = state.call === "idle";
    el.muteBtn.textContent = state.muted ? "Unmute" : "Mute";
    el.cameraBtn.disabled = !(state.mic === "on" && Media.videoTrack);
    el.cameraBtn.textContent = state.cameraOff ? "Camera on" : "Camera off";

    el.hangupBtn.textContent = state.call === "ringing" ? "Decline" : state.call === "calling" ? "Cancel" : "Hang up";

    el.callStatus.textContent = {
        idle: state.callNote || (canCall ? "Ready to call" : "No active call"),
        calling: "Calling… waiting for the other person to answer",
        ringing: "📞 Incoming call",
        connecting: "Connecting…",
        connected: state.unstable ? "Connection unstable, trying to recover…" : "Call connected",
    }[state.call];

    const notes = [state.muted && "muted", state.cameraOff && "camera off"].filter(Boolean).join(", ");
    el.localState.textContent = state.call === "connected" ? "In call" + (notes ? ` (${notes})` : "")
        : joined ? "In the room" : "Not in a room";
    if (state.peerPresent && state.call === "connected") el.remoteState.textContent = "In call";

    // Chat works only while the data channel is open
    el.messageInput.disabled = !state.chatOpen;
    el.sendBtn.disabled = !state.chatOpen;
    el.messageInput.placeholder = state.chatOpen ? "Write a message..." : "Chat opens when a call connects";

    renderVideoTiles();
}

// Shows each video, or a dark tile with a short reason when there is nothing to show.
function renderVideoTiles() {
    const localVideo = Media.videoTrack;
    const localShows = state.mic === "on" && !!localVideo && !state.cameraOff;
    el.localTile.classList.toggle("has-video", localShows);
    el.localOverlay.textContent = state.mic !== "on" ? "Camera off"
        : !localVideo ? "No camera (voice only)" : "Camera off";

    const remoteVideo = session?.remoteStream.getVideoTracks()
        .find((t) => t.readyState === "live" && !t.muted);
    const remoteShows = state.call === "connected" && !!remoteVideo && !state.remoteCameraOff;
    el.remoteTile.classList.toggle("has-video", remoteShows);
    el.remoteOverlay.textContent = state.call !== "connected" ? "No video"
        : state.remoteCameraOff ? "Their camera is off" : "No video from the other side";
}

// ---------- Room: join and leave ----------

const ROOM_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

async function joinRoom(roomId) {
    if (!ROOM_PATTERN.test(roomId)) {
        state.error = "Room ID can use letters, numbers, - and _ (max 32 characters).";
        render();
        return;
    }

    state.error = null;
    state.connection = "connecting";
    render();
    logEvent("Connecting to " + CONFIG.SIGNALING_URL);

    signaling = new Signaling(CONFIG.SIGNALING_URL);
    registerSignalingHandlers(signaling);

    try {
        await signaling.connect();
    } catch (err) {
        signaling = null;
        resetToOffline(err.message + ". Is the signaling server running?");
        logEvent(err.message, "err");
        return;
    }

    signaling.join(roomId);
}

function leaveRoom() {
    if (state.call !== "idle") hangUp();
    if (signaling) signaling.close();
    signaling = null;
    logEvent("Left the room");
    resetToOffline(null);
}

function resetToOffline(error) {
    if (state.call !== "idle") endCall(null);
    state.connection = "offline";
    state.room = null;
    state.peerPresent = false;
    state.callNote = null;
    state.error = error;
    render();
}

// ---------- Voice call (Stage 4) ----------

function newSession() {
    return new CallSession({
        signaling,
        clientId,
        log: (text) => logEvent(text),
        onRemoteStream: (stream, track) => {
            if (el.remoteVideo.srcObject !== stream) el.remoteVideo.srcObject = stream;
            el.remoteVideo.play().catch(() => {}); // autoplay is allowed after a click
            logEvent(`Receiving the other person's ${track.kind}`);
            // A video track is "muted" until frames actually flow: refresh the tile when that changes
            track.onmute = track.onunmute = track.onended = () => render();
            render();
        },
        onConnectionState: onConnectionState,
        onTiming: showTimings,
        onDataChannel: setupChat,
    });
}

// ---------- Text chat over RTCDataChannel (Stage 5) ----------
//
// Each message is JSON: { "type": "chat", "text": "...", "sentAt": <ms since 1970> }
// It goes browser-to-browser (SCTP inside DTLS), never through the signaling server.

const MAX_MESSAGE_LENGTH = 500;

function setupChat(channel) {
    chatChannel = channel;

    channel.onopen = () => {
        if (channel !== chatChannel) return;
        state.chatOpen = true;
        logEvent(`Chat channel "${channel.label}" open (SCTP over DTLS)`);
        addChatNote("Chat connected");
        sendCameraState();
        render();
    };

    channel.onclose = () => {
        if (channel !== chatChannel) return; // an old channel from a replaced call
        state.chatOpen = false;
        chatChannel = null;
        logEvent("Chat channel closed");
        render();
    };

    channel.onmessage = (event) => {
        let msg;
        try {
            msg = JSON.parse(event.data);
        } catch {
            return;
        }
        // Control message (v4): the other person switched their camera on/off
        if (msg.type === "camera" && typeof msg.on === "boolean") {
            state.remoteCameraOff = !msg.on;
            logEvent(`Peer camera ${msg.on ? "on" : "off"}`, "in");
            render();
            return;
        }
        if (msg.type !== "chat" || typeof msg.text !== "string") return;
        const text = msg.text.slice(0, MAX_MESSAGE_LENGTH);
        addChatMessage("Them", text, false);
        logEvent(`← chat (${text.length} chars)`, "in");
    };
}

function sendChat() {
    const text = el.messageInput.value.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!text || !chatChannel || chatChannel.readyState !== "open") return;

    chatChannel.send(JSON.stringify({ type: "chat", text, sentAt: Date.now() }));
    addChatMessage("You", text, true);
    logEvent(`→ chat (${text.length} chars)`, "out");
    el.messageInput.value = "";
    el.messageInput.focus();
}

// Tells the other side whether my camera is on, so their tile can say "camera off" instead of showing black.
function sendCameraState() {
    if (!chatChannel || chatChannel.readyState !== "open") return;
    chatChannel.send(JSON.stringify({ type: "camera", on: !!Media.videoTrack && !state.cameraOff }));
}

function removeChatPlaceholder() {
    el.chatMessages.querySelector(".empty")?.remove();
}

function addChatMessage(sender, text, mine) {
    removeChatPlaceholder();
    const bubble = document.createElement("div");
    bubble.className = "message" + (mine ? " mine" : "");
    const who = document.createElement("span");
    who.className = "sender";
    who.textContent = sender + " · " + new Date().toTimeString().slice(0, 5);
    const body = document.createElement("span");
    body.textContent = text; // textContent, never innerHTML: messages can't inject HTML
    bubble.append(who, body);
    el.chatMessages.appendChild(bubble);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

// Grey centred line such as "Chat connected" or "Call ended"
function addChatNote(text) {
    removeChatPlaceholder();
    const note = document.createElement("p");
    note.className = "chat-note";
    note.textContent = text;
    el.chatMessages.appendChild(note);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

// ---------- Call metrics (Stage 4: timings, path, codec; Stage 6: live getStats) ----------

const METRIC_IDS = ["mSetup", "mIce", "mRtt", "mJitter", "mLoss", "mBitrate", "mPath", "mCodec", "mConcealed", "mVideo"];

function clearMetrics() {
    for (const id of METRIC_IDS) el[id].textContent = "–";
}

function showTimings(timing) {
    if (timing.setupMs !== null) el.mSetup.textContent = Math.round(timing.setupMs) + " ms";
    if (timing.iceGatheringMs !== null) el.mIce.textContent = Math.round(timing.iceGatheringMs) + " ms";
    if (recording) {
        recording.setupMs = timing.setupMs !== null ? Math.round(timing.setupMs) : null;
        recording.iceGatheringMs = timing.iceGatheringMs !== null ? Math.round(timing.iceGatheringMs) : null;
    }
}

// ----- Live stats + recording (Stage 6) -----

let monitor = null;   // StatsMonitor for the current call
let recording = null; // the record being filled in for the current call

const fmt = (value, unit) => (value === null || value === undefined ? "–" : value + unit);

function startRecording() {
    if (monitor || !session?.pc) return; // already running (e.g. reconnected after "disconnected")

    recording = {
        id: new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + clientId.slice(0, 4),
        startedAt: new Date().toISOString(),
        role: session.role,
        room: state.room,
        condition: el.conditionSelect.value || null,
        run: el.conditionSelect.value ? Number(el.runInput.value) || null : null,
        icePolicy: CONFIG.ICE_TRANSPORT_POLICY,
        path: null,
        codec: null,
        setupMs: null,
        iceGatheringMs: null,
        durationS: 0,
        samples: [],
        summary: null,
    };
    showTimings(session.timing);

    monitor = new StatsMonitor(session.pc, (sample) => {
        if (!recording) return;
        if (recording.samples.length < Recorder.MAX_SAMPLES) recording.samples.push(sample);
        recording.durationS = sample.t;

        el.mRtt.textContent = sample.rttMs === null ? "waiting…" : sample.rttMs + " ms";
        el.mJitter.textContent = fmt(sample.jitterMs, " ms");
        el.mLoss.textContent = fmt(sample.lossPct, " %");
        el.mBitrate.textContent = fmt(sample.bitrateKbps, " kbps");
        el.mConcealed.textContent = fmt(sample.concealedPct, " %");
        el.mVideo.textContent = sample.videoKbps === null ? "–"
            : `${sample.videoKbps} kbps`;
        el.mVideo.title = sample.videoWidth
            ? `${sample.videoWidth}×${sample.videoHeight} @ ${sample.videoFps ?? "?"} fps, freezes: ${sample.videoFreezes ?? 0}`
            : "";
    });
    monitor.start();
    logEvent("Recording call metrics every second" +
        (recording.condition ? ` (${recording.condition}, run ${recording.run})` : ""));
}

// Called when a call ends: stop polling, average the samples, save.
function finishRecording() {
    if (monitor) monitor.stop();
    monitor = null;
    const done = recording;
    recording = null;
    if (!done || done.samples.length === 0) return;

    done.summary = Recorder.summarize(done.samples);
    try {
        Recorder.add(done);
    } catch (err) {
        logEvent(err.message, "err");
        return;
    }
    const s = done.summary;
    logEvent(`Call saved: ${done.durationS} s, RTT ${fmt(s.rttMs, " ms")}, jitter ${fmt(s.jitterMs, " ms")}, ` +
        `loss ${fmt(s.lossPct, " %")}, ${fmt(s.bitrateKbps, " kbps")}`);

    // Next experiment run: bump the run number so it doesn't have to be typed
    if (done.condition) el.runInput.value = (Number(el.runInput.value) || 0) + 1;
    renderRecords();
}

function renderRecords() {
    const calls = Recorder.load();
    el.recordCount.textContent = calls.length;
    el.recordsBody.replaceChildren(...calls.slice().reverse().map((call) => {
        const s = call.summary || {};
        const cells = [
            new Date(call.startedAt).toTimeString().slice(0, 8),
            call.role,
            call.condition || "–",
            call.run ?? "–",
            (call.path === "relay" ? "TURN" : call.path === "direct" ? "P2P" : "–") +
                (call.icePolicy === "relay" ? " (forced)" : ""),
            call.setupMs ?? "–",
            call.iceGatheringMs ?? "–",
            s.rttMs ?? "–",
            s.jitterMs ?? "–",
            s.lossPct ?? "–",
            s.bitrateKbps ?? "–",
            call.durationS,
        ];
        const tr = document.createElement("tr");
        for (const value of cells) {
            const td = document.createElement("td");
            td.textContent = value;
            tr.appendChild(td);
        }
        return tr;
    }));
}

function exportStamp() {
    return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

async function showConnectionMetrics() {
    const current = session;
    if (!current) return;
    showTimings(current.timing);
    if (current.timing.setupMs !== null) {
        logEvent(`Call setup time: ${Math.round(current.timing.setupMs)} ms`);
    }

    const info = await current.describeConnection();
    if (!info || current !== session) return;
    const relayed = info.localType === "relay" || info.remoteType === "relay";
    el.mPath.textContent = relayed ? "TURN relay" : "Direct P2P";
    el.mPath.title = `local ${info.localType} ${info.localAddress} ↔ remote ${info.remoteType} ${info.remoteAddress} (${info.protocol})`;
    el.mCodec.textContent = [info.codec, info.videoCodec].filter(Boolean).join(" + ") || "–";
    if (recording) {
        recording.path = relayed ? "relay" : "direct";
        recording.codec = [info.codec, info.videoCodec].filter(Boolean).join(" + ") || null;
        recording.candidates = el.mPath.title;
    }
    logEvent(`Media path: ${relayed ? "TURN relay" : "direct"}, ${el.mPath.title}`);
    if (info.codec) logEvent("Audio codec: " + info.codec);
    if (info.videoCodec) logEvent("Video codec: " + info.videoCodec);
}

// Make sure the mic (and camera, if ticked) is on before a call. Reuses it if "Test devices" is running.
async function ensureMic() {
    if (state.mic === "on") return true;
    return startMic();
}

async function startCall() {
    state.callNote = null;
    if (!(await ensureMic())) {
        state.callNote = "Can't call without a microphone.";
        render();
        return;
    }
    state.call = "calling";
    clearMetrics();
    render();
    logEvent("Calling…");
    session = newSession();
    try {
        await session.start(Media.stream);
    } catch (err) {
        logEvent("Call failed: " + err.message, "err");
        hangUp("Call failed: " + err.message);
    }
}

function onOffer(msg) {
    const offer = msg.data?.description;
    if (!offer) return;

    // Both people clicked Call at the same moment ("glare"). Both offers are in
    // flight. The one with the smaller clientId gives way and accepts the other's.
    if (state.call === "calling") {
        if (clientId > msg.data.from) {
            logEvent("Both sides called at once: keeping my call, ignoring theirs");
            return;
        }
        logEvent("Both sides called at once: accepting their call instead");
        const old = session;
        old.close();
        session = newSession();
        session.incomingOffer = offer;
        // Their ICE candidates may already have arrived and been queued in my
        // old session (it had no remote description yet). Keep them.
        session.pendingCandidates = old.pendingCandidates;
        state.call = "ringing";
        answerCall(); // I already wanted to talk, so answer automatically
        return;
    }

    if (state.call !== "idle") return; // already in a call

    session = newSession();
    session.incomingOffer = offer;
    state.call = "ringing";
    state.callNote = null;
    render();
    logEvent("Incoming call");
    // Experiment mode (?auto=1): answer at once, so "Call setup" measures the network,
    // not how long a person took to click Answer.
    if (AUTO_ANSWER) {
        logEvent("Auto-answer (experiment mode)");
        answerCall();
    }
}

async function answerCall() {
    if (state.call !== "ringing" || !session) return;
    if (!(await ensureMic())) {
        hangUp("Can't answer without a microphone.");
        return;
    }
    if (!session) return; // the caller hung up while we were waiting for the mic
    state.call = "connecting";
    clearMetrics();
    render();
    try {
        await session.acceptOffer(Media.stream);
    } catch (err) {
        logEvent("Answer failed: " + err.message, "err");
        hangUp("Answer failed: " + err.message);
    }
}

async function onConnectionState(pcState) {
    logEvent("Connection state: " + pcState);

    if (pcState === "connecting" && state.call === "calling") {
        state.call = "connecting";
    } else if (pcState === "connected") {
        state.call = "connected";
        state.unstable = false;
        startRecording(); // first, so the path/codec below are saved into it
        showConnectionMetrics();
    } else if (pcState === "disconnected") {
        state.unstable = true; // often recovers by itself (e.g. heavy packet loss)
    } else if (pcState === "failed") {
        logEvent("No working network path between the two browsers", "err");
        hangUp(CONFIG.ICE_TRANSPORT_POLICY === "relay"
            ? "Connection failed: relay mode needs a TURN server (Coturn)."
            : "Connection failed: no network path found.");
        return;
    }
    render();
}

// I end the call (Hang up / Cancel / Decline) and tell the other side.
function hangUp(note = "Call ended") {
    if (state.call === "idle") return;
    signaling?.send("hangup");
    endCall(note);
}

// Clean up locally. Used for my hang up and for the other side's.
function endCall(note) {
    finishRecording(); // before closing, while the record still belongs to this call
    if (session) session.close();
    session = null;
    el.remoteVideo.srcObject = null;
    state.remoteCameraOff = false;
    const wasInCall = state.call !== "idle";
    state.call = "idle";
    state.unstable = false;
    state.callNote = note;
    if (state.chatOpen) addChatNote(note || "Call ended");
    state.chatOpen = false;
    chatChannel = null; // closed together with the peer connection
    if (state.mic === "on") stopMic(); // release mic + camera: the browser's indicators turn off
    if (wasInCall && note) logEvent(note);
    render();
}

function onRemoteHangup() {
    const note = {
        ringing: "Missed call: the caller hung up",
        calling: "The other person declined the call",
    }[state.call] || "The other person hung up";
    endCall(note);
}

// ---------- Microphone (Stage 3) ----------

async function startMic() {
    state.mic = "starting";
    state.micError = null;
    render();

    try {
        await Media.start({
            micId: el.micSelect.value,
            camId: el.cameraSelect.value,
            video: el.useCamera.checked,
        });
    } catch (err) {
        state.mic = "off";
        state.micError = err.message;
        logEvent("Microphone: " + err.message, "err");
        render();
        return false;
    }

    state.mic = "on";
    state.muted = false;
    state.cameraOff = false;
    const settings = Media.track.getSettings();
    logEvent(`Microphone on: ${Media.track.label || "default"} ` +
             `(${settings.sampleRate || "?"} Hz, ${settings.channelCount || "?"} ch)`);
    if (Media.videoTrack) {
        const v = Media.videoTrack.getSettings();
        logEvent(`Camera on: ${Media.videoTrack.label || "default"} (${v.width || "?"}×${v.height || "?"})`);
        el.localVideo.srcObject = new MediaStream([Media.videoTrack]);
    } else {
        el.localVideo.srcObject = null;
    }
    if (Media.cameraError) logEvent(Media.cameraError, "err");
    await refreshMicList(); // labels become visible after permission is granted
    render();
    drawMeter();
    return true;
}

function stopMic() {
    Media.stop();
    el.localVideo.srcObject = null;
    state.mic = "off";
    state.muted = false;
    state.cameraOff = false;
    logEvent("Microphone/camera off");
    render();
}

// Animates the level bar ~60 times a second while the mic is on.
function drawMeter() {
    if (state.mic !== "on") {
        el.micMeter.style.width = "0";
        return;
    }
    el.micMeter.style.width = Math.round(Media.getLevel() * 100) + "%";
    requestAnimationFrame(drawMeter);
}

async function refreshMicList() {
    await refreshCameraList();
    const inputs = await Media.listDevices("audioinput");
    const current = Media.track?.getSettings().deviceId || el.micSelect.value;
    el.micSelect.replaceChildren(new Option("Default microphone", ""));
    for (const mic of inputs) {
        if (mic.id === "default" || mic.id === "") continue; // already covered by "Default"
        el.micSelect.add(new Option(mic.label, mic.id));
    }
    // keep the current choice selected if it still exists
    if ([...el.micSelect.options].some((o) => o.value === current)) el.micSelect.value = current;
}

async function refreshCameraList() {
    const cams = await Media.listDevices("videoinput");
    const current = Media.videoTrack?.getSettings().deviceId || el.cameraSelect.value;
    el.cameraSelect.replaceChildren(new Option(cams.length ? "Default camera" : "No camera found", ""));
    for (const cam of cams) {
        if (cam.id === "default" || cam.id === "") continue;
        el.cameraSelect.add(new Option(cam.label, cam.id));
    }
    if ([...el.cameraSelect.options].some((o) => o.value === current)) el.cameraSelect.value = current;
}

// ---------- Messages from the signaling server ----------

function registerSignalingHandlers(sig) {
    // Log every message, in or out
    sig.on("*", (msg) => {
        if (msg.type === "disconnected") return;
        const arrow = msg.outgoing ? "→ sent" : "← received";
        const extra = msg.data !== undefined ? " " + JSON.stringify(msg.data).slice(0, 120) : "";
        logEvent(`${arrow} ${msg.type}${extra}`, msg.outgoing ? "out" : "in");
    });

    sig.on("joined", (msg) => {
        // STUN/TURN list with time-limited credentials issued by the signaling server (Member 2)
        if (msg.data?.iceServers) CONFIG.ICE_SERVERS = msg.data.iceServers;
        state.connection = "joined";
        state.room = msg.room;
        state.peerPresent = (msg.data?.peers ?? 1) > 1;
        render();
    });

    sig.on("peer-joined", () => {
        state.peerPresent = true;
        render();
    });

    sig.on("peer-left", () => {
        state.peerPresent = false;
        if (state.call !== "idle") endCall("The other person left the room");
        render();
    });

    sig.on("room-full", (msg) => {
        sig.close();
        signaling = null;
        resetToOffline(`Room "${msg.room}" already has 2 people. Try another room ID.`);
    });

    sig.on("offer", onOffer);
    sig.on("answer", (msg) => {
        if (state.call !== "calling" && state.call !== "connecting") return;
        session?.handleAnswer(msg.data?.description).catch((err) => {
            logEvent("Bad answer: " + err.message, "err");
            hangUp("Call failed");
        });
    });
    sig.on("candidate", (msg) => session?.handleCandidate(msg.data));
    sig.on("hangup", () => {
        if (state.call !== "idle") onRemoteHangup();
    });

    sig.on("error", (msg) => {
        logEvent("Server error: " + msg.data, "err");
    });

    sig.on("disconnected", () => {
        signaling = null;
        resetToOffline("Lost connection to the signaling server.");
        logEvent("Signaling connection closed", "err");
    });
}

// ---------- Button handlers ----------

el.roomForm.addEventListener("submit", (event) => {
    event.preventDefault(); // stop the form from reloading the page
    if (state.connection === "joined") {
        leaveRoom();
    } else if (state.connection === "offline") {
        joinRoom(el.roomInput.value.trim());
    }
});

el.micBtn.addEventListener("click", () => {
    if (state.mic === "on") stopMic();
    else startMic();
});

// Picking another microphone/camera (or ticking "Use camera") while testing switches straight away.
// During a call these controls are disabled.
for (const control of [el.micSelect, el.cameraSelect, el.useCamera]) {
    control.addEventListener("change", () => {
        if (state.mic === "on" && state.call === "idle") startMic();
        else render();
    });
}

// Camera off keeps the camera captured but sends black frames (track.enabled = false),
// and tells the other side over the data channel so their tile says "camera off".
el.cameraBtn.addEventListener("click", () => {
    state.cameraOff = !state.cameraOff;
    Media.setCameraOn(!state.cameraOff);
    sendCameraState();
    logEvent(state.cameraOff ? "Camera off" : "Camera on");
    render();
});

// Mute keeps the mic captured but sends silence (track.enabled = false).
// That way unmuting is instant and, in a call, the connection is untouched.
el.muteBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    Media.setMuted(state.muted);
    logEvent(state.muted ? "Muted" : "Unmuted");
    render();
});

// A microphone was plugged in or removed
navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    refreshMicList();
    if (state.mic === "on" && Media.track?.readyState === "ended") {
        stopMic();
        state.micError = "The microphone was disconnected.";
        render();
    }
});

el.callBtn.addEventListener("click", startCall);
el.answerBtn.addEventListener("click", answerCall);
el.hangupBtn.addEventListener("click", () => {
    hangUp(state.call === "ringing" ? "Call declined" : state.call === "calling" ? "Call cancelled" : "Call ended");
});

el.chatForm.addEventListener("submit", (event) => {
    event.preventDefault(); // Enter or Send: don't reload the page
    sendChat();
});

el.clearLogBtn.addEventListener("click", () => {
    el.eventLog.replaceChildren();
});

el.exportCsvBtn.addEventListener("click", () => {
    const calls = Recorder.load();
    if (!calls.length) return alert("No recorded calls yet.");
    Recorder.download(`connectnow-calls-${exportStamp()}.csv`, Recorder.toCsv(calls), "text/csv");
});

el.exportJsonBtn.addEventListener("click", () => {
    const calls = Recorder.load();
    if (!calls.length) return alert("No recorded calls yet.");
    Recorder.download(`connectnow-calls-${exportStamp()}.json`, JSON.stringify(calls, null, 2), "application/json");
});

el.clearRecordsBtn.addEventListener("click", () => {
    const count = Recorder.load().length;
    if (!count) return;
    if (!confirm(`Delete all ${count} recorded calls from this browser? Export them first if you need them.`)) return;
    Recorder.clear();
    renderRecords();
    logEvent("Recorded calls cleared");
});

// Another tab of this app saved or cleared a recording: refresh the table
window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(Recorder.PREFIX)) renderRecords();
});

// Changing the experiment condition starts the run count again
el.conditionSelect.addEventListener("change", () => {
    el.runInput.value = 1;
});

// Leave the room and release the mic if the tab is closed or reloaded
window.addEventListener("beforeunload", () => {
    finishRecording(); // keep the metrics of a call cut short by closing the tab
    if (state.call !== "idle") signaling?.send("hangup");
    if (signaling) signaling.close();
    session?.close();
    Media.stop();
});

// ---------- Start ----------

el.iceMode.textContent = CONFIG.ICE_TRANSPORT_POLICY === "relay" ? "TURN relay mode" : "Direct P2P mode";
el.roomInput.focus();
refreshMicList();
renderRecords();
render();
