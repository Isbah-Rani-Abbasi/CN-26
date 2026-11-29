// Live call metrics from RTCPeerConnection.getStats() (Stage 6).
//
// Every second, reads the stats reports and turns them into one "sample":
//
//   rttMs          Round-trip time from remote-inbound-rtp.roundTripTime (RTCP
//                  receiver reports, updated every few seconds). null until the first one.
//   stunRttMs      candidate-pair.currentRoundTripTime (STUN consent checks), for
//                  reference. Its first values include connection setup, so it reads high.
//   jitterMs       inbound-rtp.jitter: variation in packet arrival time
//   lossPct        packetsLost / (packetsReceived + packetsLost) * 100, since the call
//                  started (the proposal's formula)
//   intervalLossPct  same formula, only for the last second
//   bitrateKbps    received audio bitrate: change in inbound-rtp.bytesReceived per second
//   concealedPct   concealedSamples / totalSamplesReceived * 100: share of audio the
//                  receiver had to make up because packets were lost or late
//   videoKbps, videoWidth, videoHeight, videoFps, videoFreezes
//                  received video (v4): inbound-rtp kind "video". null in a voice-only call.
//
// All numbers describe what THIS browser receives (or, for RTT, the round trip).

class StatsMonitor {
    constructor(pc, onSample, intervalMs = 1000) {
        this.pc = pc;
        this.onSample = onSample;
        this.intervalMs = intervalMs;
        this.prev = null;
        this.timer = null;
        this.startedAt = null;
    }

    start() {
        this.startedAt = performance.now();
        this.timer = setInterval(() => this.poll(), this.intervalMs);
        this.poll();
    }

    stop() {
        clearInterval(this.timer);
        this.timer = null;
    }

    async poll() {
        if (!this.pc || this.pc.connectionState === "closed") return;
        let report;
        try {
            report = await this.pc.getStats();
        } catch {
            return; // the connection closed while we were asking
        }
        if (!this.timer) return; // stopped meanwhile
        const sample = this.makeSample(report);
        if (sample) this.onSample(sample);
    }

    makeSample(report) {
        let inbound = null;
        let inboundVideo = null;
        let remoteInbound = null;
        let pair = null;

        report.forEach((s) => {
            if (s.type === "inbound-rtp" && s.kind === "audio") inbound = s;
            if (s.type === "inbound-rtp" && s.kind === "video" && (s.bytesReceived || 0) > 0) inboundVideo = s;
            if (s.type === "remote-inbound-rtp" && s.kind === "audio") remoteInbound = s;
            if (s.type === "transport" && s.selectedCandidatePairId) pair = report.get(s.selectedCandidatePairId);
        });
        if (!pair) {
            report.forEach((s) => {
                if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s;
            });
        }
        if (!inbound) return null; // no audio received yet

        const received = inbound.packetsReceived || 0;
        const lost = Math.max(0, inbound.packetsLost || 0); // can be negative with duplicates
        const now = {
            timestamp: inbound.timestamp, // ms
            bytes: inbound.bytesReceived || 0,
            received,
            lost,
            videoTimestamp: inboundVideo?.timestamp ?? null,
            videoBytes: inboundVideo?.bytesReceived ?? null,
        };

        const sample = {
            t: round((performance.now() - this.startedAt) / 1000, 1), // seconds since start
            rttMs: null,
            stunRttMs: pair?.currentRoundTripTime != null ? round(pair.currentRoundTripTime * 1000, 1) : null,
            jitterMs: inbound.jitter != null ? round(inbound.jitter * 1000, 1) : null,
            lossPct: received + lost > 0 ? round((lost / (received + lost)) * 100, 2) : 0,
            intervalLossPct: null,
            bitrateKbps: null,
            concealedPct: inbound.totalSamplesReceived > 0
                ? round((inbound.concealedSamples / inbound.totalSamplesReceived) * 100, 2)
                : null,
            packetsReceived: received,
            packetsLost: lost,
            videoKbps: null,
            videoWidth: inboundVideo?.frameWidth ?? null,
            videoHeight: inboundVideo?.frameHeight ?? null,
            videoFps: inboundVideo?.framesPerSecond != null ? round(inboundVideo.framesPerSecond, 1) : null,
            videoFreezes: inboundVideo?.freezeCount ?? null,
        };

        // RTT only from RTCP. Until the first RTCP report arrives (~1-2 s) it stays
        // null instead of falling back to STUN: the first STUN check happens while
        // the connection is still being set up and is much slower than the real
        // RTT, which would push every call's average up.
        if (remoteInbound?.roundTripTime != null) sample.rttMs = round(remoteInbound.roundTripTime * 1000, 1);

        if (this.prev) {
            const dt = now.timestamp - this.prev.timestamp; // ms
            if (dt > 0) sample.bitrateKbps = round(((now.bytes - this.prev.bytes) * 8) / dt, 1); // bits/ms = kbit/s
            const dRecv = now.received - this.prev.received;
            const dLost = now.lost - this.prev.lost;
            if (dRecv + dLost > 0) sample.intervalLossPct = round((dLost / (dRecv + dLost)) * 100, 2);
            const dtV = now.videoTimestamp - this.prev.videoTimestamp;
            if (now.videoBytes !== null && this.prev.videoBytes !== null && dtV > 0) {
                sample.videoKbps = round(((now.videoBytes - this.prev.videoBytes) * 8) / dtV, 1);
            }
        }
        this.prev = now;
        return sample;
    }
}

function round(value, decimals) {
    const f = 10 ** decimals;
    return Math.round(value * f) / f;
}
