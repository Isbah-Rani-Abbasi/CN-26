// Microphone + camera handling.
//
//   await Media.start({ micId, camId, video })  -> asks permission, captures mic (+ camera), returns the MediaStream
//   Media.stop()                 -> releases mic and camera (the browser's indicators turn off)
//   Media.setMuted(true/false)   -> mute without releasing (audio track.enabled = false sends silence)
//   Media.setCameraOn(true/false)-> camera off without releasing (video track.enabled = false sends black)
//   Media.getLevel()             -> 0..1 loudness, for the level meter
//   await Media.listDevices("audioinput" | "videoinput")
//
// If the camera is missing or busy, start() falls back to voice only and sets Media.cameraError,
// so a call still works without video.
//
// For the experiments, Chrome is started with
//   --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=test.wav
// getUserMedia() then returns the WAV file as the mic and a generated test pattern as the camera.

const Media = {
    stream: null,
    audioContext: null,
    analyser: null,
    samples: null,
    cameraError: null,

    async start({ micId = "", camId = "", video = true } = {}) {
        this.stop();
        this.cameraError = null;

        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("This browser cannot access the microphone/camera here. Use localhost or HTTPS.");
        }

        // ?raw=1 (lab experiments with the fake WAV microphone): switch Chrome's audio processing off,
        // otherwise noise suppression can silence a steady test tone and distorts the measurements.
        const raw = new URLSearchParams(location.search).get("raw") === "1";
        const audio = {
            echoCancellation: !raw, // stops the other person hearing themselves
            noiseSuppression: !raw,
            autoGainControl: !raw,
        };
        if (micId) audio.deviceId = { exact: micId };

        let videoConstraints = false;
        if (video) {
            videoConstraints = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
            if (camId) videoConstraints.deviceId = { exact: camId };
        }

        try {
            this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: videoConstraints });
        } catch (err) {
            if (!video) throw new Error(friendlyMediaError(err, "microphone"));
            // Camera problem: try again with the microphone only, so voice calls still work.
            try {
                this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
                this.cameraError = friendlyMediaError(err, "camera") + " Continuing with voice only.";
            } catch (err2) {
                throw new Error(friendlyMediaError(err2, "microphone"));
            }
        }

        // Level meter: route the mic into an AnalyserNode (not to the speakers).
        this.audioContext = new AudioContext();
        const source = this.audioContext.createMediaStreamSource(new MediaStream(this.stream.getAudioTracks()));
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 512;
        this.samples = new Float32Array(this.analyser.fftSize);
        source.connect(this.analyser);

        return this.stream;
    },

    stop() {
        if (this.stream) {
            this.stream.getTracks().forEach((track) => track.stop());
            this.stream = null;
        }
        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
            this.analyser = null;
        }
    },

    get track() {
        return this.stream?.getAudioTracks()[0] || null;
    },

    get videoTrack() {
        return this.stream?.getVideoTracks()[0] || null;
    },

    setMuted(muted) {
        if (this.track) this.track.enabled = !muted;
    },

    setCameraOn(on) {
        if (this.videoTrack) this.videoTrack.enabled = on;
    },

    // Loudness as RMS of the current audio samples, scaled to 0..1.
    getLevel() {
        if (!this.analyser) return 0;
        this.analyser.getFloatTimeDomainData(this.samples);
        let sum = 0;
        for (const s of this.samples) sum += s * s;
        const rms = Math.sqrt(sum / this.samples.length);
        return Math.min(1, rms * 4); // *4 so normal speech fills most of the bar
    },

    // kind: "audioinput" (microphones) or "videoinput" (cameras)
    async listDevices(kind) {
        if (!navigator.mediaDevices?.enumerateDevices) return [];
        const devices = await navigator.mediaDevices.enumerateDevices();
        const name = kind === "videoinput" ? "Camera" : "Microphone";
        // Labels are empty until the user has granted permission once.
        return devices
            .filter((d) => d.kind === kind)
            .map((d, i) => ({ id: d.deviceId, label: d.label || `${name} ${i + 1}` }));
    },
};

function friendlyMediaError(err, what = "microphone") {
    const What = what[0].toUpperCase() + what.slice(1);
    switch (err.name) {
        case "NotAllowedError":
        case "SecurityError":
            return `${What} permission was blocked. Allow it from the icon in the address bar, then try again.`;
        case "NotFoundError":
            return `No ${what} found.`;
        case "NotReadableError":
            return `The ${what} is being used by another app (Zoom, Teams…). Close it and try again.`;
        case "OverconstrainedError":
            return `The selected ${what} is no longer available. Pick another one.`;
        default:
            return `${What}: ${err.name}: ${err.message}`;
    }
}
