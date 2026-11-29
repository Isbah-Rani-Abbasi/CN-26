// One WebRTC call (Stage 4). Wraps RTCPeerConnection and the offer/answer/ICE steps.
// v4: carries video as well as Opus audio. The caller always offers one audio and one video
// section, so video works in either direction even if only one side has a camera.
//
// Caller:  new CallSession(...)  ->  start(localStream)        sends "offer"
// Callee:  new CallSession(...)  ->  incomingOffer = ...       (phone is ringing)
//                                ->  acceptOffer(localStream)  sends "answer"
// Both:    handleAnswer(), handleCandidate() for messages from the other side,
//          close() to end the call.
//
// Trickle ICE: every candidate is sent the moment it is found, instead of
// waiting for all of them. Candidates that arrive before we are ready
// (before setRemoteDescription) are queued and added afterwards.

class CallSession {
    constructor({ signaling, clientId, onRemoteStream, onConnectionState, onTiming, onDataChannel, log }) {
        this.signaling = signaling;
        this.clientId = clientId;
        this.onRemoteStream = onRemoteStream;
        this.onDataChannel = onDataChannel || (() => {});
        this.onConnectionState = onConnectionState;
        this.onTiming = onTiming || (() => {});
        this.log = log;

        this.pc = null;
        this.remoteStream = new MediaStream();
        this.role = null; // "caller" or "callee"
        this.incomingOffer = null;
        this.pendingCandidates = [];
        this.closed = false;

        // Timing for the proposal's metrics (performance.now() milliseconds)
        this.timing = { start: null, gatherStart: null, iceGatheringMs: null, setupMs: null };
    }

    createPeerConnection() {
        const pc = new RTCPeerConnection({
            iceServers: CONFIG.ICE_SERVERS,
            iceTransportPolicy: CONFIG.ICE_TRANSPORT_POLICY, // "relay" = force TURN
        });

        pc.onicecandidate = (event) => {
            if (!event.candidate) return; // null = gathering finished
            this.log(`ICE candidate found: ${describeCandidate(event.candidate)}`);
            this.signaling.send("candidate", event.candidate.toJSON());
        };

        pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete" && this.timing.gatherStart !== null) {
                this.timing.iceGatheringMs = performance.now() - this.timing.gatherStart;
                this.log(`ICE gathering complete in ${this.timing.iceGatheringMs.toFixed(0)} ms`);
                this.onTiming(this.timing);
            }
        };

        pc.oniceconnectionstatechange = () => this.log(`ICE state: ${pc.iceConnectionState}`);

        pc.onconnectionstatechange = () => {
            if (this.closed) return;
            if (pc.connectionState === "connected" && this.timing.setupMs === null && this.timing.start !== null) {
                this.timing.setupMs = performance.now() - this.timing.start;
            }
            this.onConnectionState(pc.connectionState);
        };

        // Audio and video tracks arrive separately; collect them in one stream for the <video> element.
        pc.ontrack = (event) => {
            if (!this.remoteStream.getTracks().includes(event.track)) this.remoteStream.addTrack(event.track);
            this.onRemoteStream(this.remoteStream, event.track);
        };

        // Callee: the caller's chat channel arrives here (Stage 5)
        pc.ondatachannel = (event) => this.onDataChannel(event.channel);

        this.pc = pc;
        return pc;
    }

    // Caller: always one audio + one video section. A missing camera becomes "recvonly",
    // so this side can still receive the other person's video.
    addLocalTracksAsCaller(stream) {
        for (const kind of ["audio", "video"]) {
            const track = stream.getTracks().find((t) => t.kind === kind);
            if (track) this.pc.addTrack(track, stream);
            else this.pc.addTransceiver(kind, { direction: "recvonly" });
        }
    }

    // Callee: the offer already created the audio/video transceivers; addTrack reuses them.
    addLocalTracksAsCallee(stream) {
        for (const track of stream.getTracks()) this.pc.addTrack(track, stream);
    }

    // setLocalDescription starts ICE gathering, so time it from here.
    async setLocal(description) {
        this.timing.gatherStart = performance.now();
        await this.pc.setLocalDescription(description);
    }

    // ----- Caller -----

    async start(stream) {
        this.role = "caller";
        this.createPeerConnection();
        this.addLocalTracksAsCaller(stream);
        this.log("Sending " + describeStream(stream));

        // Chat channel (Stage 5). Created BEFORE the offer so the offer's SDP
        // includes it (an "m=application" line). Ordered + reliable, like TCP,
        // but carried as SCTP inside DTLS over the same UDP path as the audio.
        this.onDataChannel(this.pc.createDataChannel("chat", { ordered: true }));

        this.timing.start = performance.now(); // Call setup time starts at the offer
        const offer = await this.pc.createOffer();
        await this.setLocal(offer);
        this.signaling.send("offer", { description: this.pc.localDescription.toJSON(), from: this.clientId });
    }

    async handleAnswer(description) {
        if (!this.pc || this.pc.signalingState !== "have-local-offer") return;
        await this.pc.setRemoteDescription(description);
        await this.flushCandidates();
    }

    // ----- Callee -----

    async acceptOffer(stream) {
        this.role = "callee";
        this.createPeerConnection();
        await this.pc.setRemoteDescription(this.incomingOffer);
        this.addLocalTracksAsCallee(stream);
        this.log("Sending " + describeStream(stream));

        // The proposal defines setup time from the caller's offer, so the callee
        // does not set timing.start (its panel shows the caller's figure as "–").
        const answer = await this.pc.createAnswer();
        await this.setLocal(answer);
        this.signaling.send("answer", { description: this.pc.localDescription.toJSON() });
        await this.flushCandidates();
    }

    // ----- Both -----

    async handleCandidate(candidate) {
        if (!this.pc || !this.pc.remoteDescription) {
            this.pendingCandidates.push(candidate); // not ready yet: keep for later
            return;
        }
        try {
            await this.pc.addIceCandidate(candidate);
        } catch (err) {
            this.log("Could not add ICE candidate: " + err.message);
        }
    }

    async flushCandidates() {
        const queued = this.pendingCandidates;
        this.pendingCandidates = [];
        for (const candidate of queued) await this.handleCandidate(candidate);
    }

    // Which network path and codec are actually in use (from getStats()).
    async describeConnection() {
        if (!this.pc) return null;
        const stats = await this.pc.getStats();
        let pair = null;
        let codec = null;
        let videoCodec = null;

        stats.forEach((report) => {
            if (report.type === "transport" && report.selectedCandidatePairId) {
                pair = stats.get(report.selectedCandidatePairId);
            }
        });
        if (!pair) {
            // Firefox has no transport report: use the nominated, succeeded pair
            stats.forEach((r) => {
                if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
            });
        }
        stats.forEach((report) => {
            if (report.type === "outbound-rtp" && report.kind === "audio" && report.codecId) {
                codec = stats.get(report.codecId);
            }
            if (report.type === "outbound-rtp" && report.kind === "video" && report.codecId) {
                videoCodec = stats.get(report.codecId);
            }
        });

        const local = pair && stats.get(pair.localCandidateId);
        const remote = pair && stats.get(pair.remoteCandidateId);
        return {
            localType: local?.candidateType || null, // host | srflx | prflx | relay
            remoteType: remote?.candidateType || null,
            localAddress: local ? `${local.address || local.ip}:${local.port}` : null,
            remoteAddress: remote ? `${remote.address || remote.ip}:${remote.port}` : null,
            protocol: local?.protocol || null,
            codec: codec ? `${codec.mimeType.replace("audio/", "")} ${codec.clockRate / 1000} kHz` : null,
            videoCodec: videoCodec ? videoCodec.mimeType.replace("video/", "") : null,
        };
    }

    // Closes the connection. Mic/camera tracks are NOT stopped here: Media owns them.
    close() {
        this.closed = true;
        if (this.pc) {
            this.pc.close();
            this.pc = null;
        }
    }
}

// "host 192.168.10.100:54321 udp" style summary of a candidate
function describeCandidate(c) {
    return [c.type, c.address && `${c.address}:${c.port}`, c.protocol].filter(Boolean).join(" ");
}

// "audio + video" / "audio only"
function describeStream(stream) {
    return stream.getVideoTracks().length ? "audio + video" : "audio only (no camera)";
}
