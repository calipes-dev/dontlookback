const VOICE_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 4,
};

const FALLBACK_SAMPLE_RATE = 8000;
const FALLBACK_CHUNK_SAMPLES = 2240; // ~280ms per chunk (~2.2 KB base64, ONLY sent while speaking & P2P not connected!)

// Compact ITU-T G.711 mu-law codec (zero dependencies, identical across Chrome, Safari, Firefox, iOS & Android)
function linearToMuLaw(sample: number): number {
  const MAX = 32635;
  const BIAS = 0x84;
  let s = Math.max(-1, Math.min(1, sample)) * 32767;
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  if (s > MAX) s = MAX;
  s += BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (s & expMask) === 0 && exponent > 0; exponent--, expMask >>= 1) {
    // find highest set bit
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

function muLawToLinear(uVal: number): number {
  const u = ~uVal & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let t = ((mantissa << 3) + 0x84) << exponent;
  t -= 0x84;
  const linear = sign ? -t : t;
  return Math.max(-1, Math.min(1, linear / 32768));
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

interface VoicePeer {
  id: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  stream: MediaStream | null;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  rtcConnected: boolean;
  sentTrackOnce: boolean;
  iceRestarts: number;
  disconnectTimer: number | null;
  remoteSpeaking: boolean;
  remoteSpeakDecayTimer: number | null;
  remoteAnalyser: AnalyserNode | null;
  remoteSource: MediaStreamAudioSourceNode | null;
  nextPlayTime: number;
}

/**
 * Bulletproof Real-Time Multiplayer Team Voice Chat (Up to 4 Human Survivors):
 * 1. Primary path: Direct WebRTC P2P Opus audio using MDN Perfect Negotiation (works whether
 *    Host or Guest, lower-ID or higher-ID turns Mic ON first, with automatic track renegotiation
 *    and ICE restart recovery).
 * 2. Automatic fallback path: If strict mobile 4G/5G CGNAT or corporate firewall blocks direct
 *    WebRTC audio P2P, voice-activated 8kHz mu-law audio frames automatically relay over the active
 *    signaling transport (Socket.IO, Game DataChannel, or Vercel /api/rooms) — and stop instantly
 *    the moment direct WebRTC audio connects!
 * 3. Mobile-friendly: Auto-unlocks <audio> & AudioContext on taps, and auto-recovers mic track if
 *    Android/iOS temporarily pauses getUserMedia after SpeechRecognition finishes a Bible verse.
 */
export class VoiceChatManager {
  private localId = '';
  private localStream: MediaStream | null = null;
  private localAudioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localProcessor: ScriptProcessorNode | null = null;
  private localMuteGain: GainNode | null = null;
  private playbackCtx: AudioContext | null = null;
  private playbackGain: GainNode | null = null;
  private meterTimer: number | null = null;
  private localSpeaking = false;
  private enabled = false;
  private peers = new Map<string, VoicePeer>();
  private knownPeerIds = new Set<string>();
  private sendSignal: (toPeerId: string, payload: Record<string, unknown>) => void;
  private onSpeakingChange: (speakingIds: string[]) => void;
  private onLocalLevel?: (level: number) => void;
  private muted = false;
  private volume = 1.0;

  // Fallback mu-law encoder ring buffer
  private fbBuf = new Uint8Array(FALLBACK_CHUNK_SAMPLES);
  private fbIdx = 0;
  private fbPeak = 0;
  private fbHangover = 0;
  private fbResampleAcc = 0;
  private recoveringMic = false;

  constructor(
    sendSignal: (toPeerId: string, payload: Record<string, unknown>) => void,
    onSpeakingChange: (speakingIds: string[]) => void,
    onLocalLevel?: (level: number) => void
  ) {
    this.sendSignal = sendSignal;
    this.onSpeakingChange = onSpeakingChange;
    this.onLocalLevel = onLocalLevel;
  }

  public isMicEnabled(): boolean {
    return this.enabled && Boolean(this.localStream);
  }

  public getKnownPeerCount(): number {
    return this.knownPeerIds.size;
  }

  public setLocalId(id: string): void {
    if (!id || id === this.localId) return;
    const prev = this.localId;
    this.localId = id;
    if (prev && this.peers.size > 0) {
      // Peer ID changed (e.g. socket reconnect) — cleanly rebuild peer links
      const existing = Array.from(this.knownPeerIds);
      for (const pid of Array.from(this.peers.keys())) {
        this.closePeer(pid);
      }
      this.syncHumanPeers(existing);
    } else if (this.knownPeerIds.size > 0) {
      this.syncHumanPeers(Array.from(this.knownPeerIds));
    }
  }

  public setAudioOutput(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = Math.max(0, Math.min(1, volume));
    for (const p of this.peers.values()) {
      p.audioEl.muted = this.muted;
      p.audioEl.volume = this.volume;
    }
    if (this.playbackGain && this.playbackCtx) {
      this.playbackGain.gain.setValueAtTime(
        this.muted ? 0 : this.volume,
        this.playbackCtx.currentTime
      );
    }
  }

  private ensurePlaybackCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.playbackCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.playbackCtx = new AudioCtx();
        this.playbackGain = this.playbackCtx.createGain();
        this.playbackGain.gain.value = this.muted ? 0 : this.volume;
        this.playbackGain.connect(this.playbackCtx.destination);
      } catch {
        return null;
      }
    }
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => {});
    }
    return this.playbackCtx;
  }

  /** Call inside any user click/tap to unlock incoming teammate <audio> & fallback AudioContext on Chrome & iOS Safari */
  public unlockAudio(): void {
    if (this.playbackCtx && this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => {});
    }
    if (this.localAudioCtx && this.localAudioCtx.state === 'suspended') {
      void this.localAudioCtx.resume().catch(() => {});
    }
    for (const p of this.peers.values()) {
      if (p.audioEl.srcObject) {
        p.audioEl.muted = this.muted;
        p.audioEl.volume = this.volume;
        void p.audioEl.play().catch(() => {});
      }
    }
  }

  /** Sync current human teammates in the room (automatically opens/closes voice links) */
  public syncHumanPeers(humanIds: string[]): void {
    const nextSet = new Set(humanIds.filter((id) => id && id !== this.localId));

    // Close peers who left
    for (const pid of Array.from(this.peers.keys())) {
      if (!nextSet.has(pid)) {
        this.closePeer(pid);
      }
    }

    this.knownPeerIds = nextSet;
    if (!this.localId) return;

    // Lower ID initiates initial WebRTC offer; if local mic is already ON, initiate immediately either way!
    for (const pid of nextSet) {
      const existing = this.peers.get(pid);
      if (!existing) {
        if (this.localId < pid || this.enabled) {
          this.getOrCreatePeer(pid);
          void this.negotiatePeer(pid, false);
        }
      } else if (this.enabled && !existing.sentTrackOnce) {
        void (async () => {
          await this.attachLocalTrack(existing);
          await this.negotiatePeer(pid, false);
        })();
      }
    }
  }

  /** Enables live microphone streaming to all teammates in the room */
  public async enableMic(): Promise<{ ok: boolean; error?: string }> {
    this.unlockAudio();
    this.ensurePlaybackCtx();

    if (this.enabled && this.localStream) {
      const liveTrack = this.localStream.getAudioTracks().find((t) => t.readyState === 'live');
      if (liveTrack) return { ok: true };
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return {
        ok: false,
        error: 'Mic requires HTTPS (open the Vercel https:// link or localhost).',
      };
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        error: 'Microphone API not available in this browser.',
      };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.stopLocalStreamOnly();
      this.localStream = stream;
      this.enabled = true;
      this.startLocalPipeline(stream);

      // Attach live track & negotiate with EVERY human teammate (works for both Host and Guest!)
      for (const pid of this.knownPeerIds) {
        const peer = this.getOrCreatePeer(pid);
        if (!peer) continue;
        const needsRenegotiation = await this.attachLocalTrack(peer);
        if (needsRenegotiation || !peer.rtcConnected) {
          void this.negotiatePeer(pid, false);
        }
      }

      this.emitActivePeers();
      return { ok: true };
    } catch (err: any) {
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return {
          ok: false,
          error: 'Microphone permission blocked — allow Mic in browser site settings.',
        };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return { ok: false, error: 'No microphone detected on this device.' };
      }
      return { ok: false, error: 'Could not access microphone. Check browser permissions.' };
    }
  }

  /**
   * Auto-recovers the Team Mic track on Mobile if Android/iOS temporarily suspended or ended
   * the getUserMedia AudioTrack while SpeechRecognition was reciting a Bible verse!
   */
  public async ensureMicTrackAlive(): Promise<void> {
    if (!this.enabled || this.recoveringMic) return;
    const track = this.localStream?.getAudioTracks()[0];
    if (track && track.readyState === 'live' && track.enabled && !track.muted) {
      if (this.localAudioCtx && this.localAudioCtx.state === 'suspended') {
        void this.localAudioCtx.resume().catch(() => {});
      }
      return;
    }
    if (track && track.readyState === 'live') {
      // Track is live (maybe momentarily muted by OS); just ensure AudioContext resumes
      if (this.localAudioCtx && this.localAudioCtx.state === 'suspended') {
        void this.localAudioCtx.resume().catch(() => {});
      }
      return;
    }
    this.recoveringMic = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.enabled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stopLocalStreamOnly();
      this.localStream = stream;
      this.startLocalPipeline(stream);
      for (const pid of this.knownPeerIds) {
        const peer = this.peers.get(pid);
        if (peer) {
          const needsReneg = await this.attachLocalTrack(peer);
          if (needsReneg) void this.negotiatePeer(pid, false);
        }
      }
    } catch {
      // Ignore silent recovery failure
    } finally {
      this.recoveringMic = false;
    }
  }

  public disableMic(): void {
    this.enabled = false;
    this.localSpeaking = false;
    this.stopLocalPipeline();
    this.onLocalLevel?.(0);

    // Replace outgoing track with null so we keep listening to teammates cleanly!
    for (const peer of this.peers.values()) {
      for (const tr of peer.pc.getTransceivers()) {
        if (tr.sender.track?.kind === 'audio') {
          void tr.sender.replaceTrack(null).catch(() => {});
        }
      }
    }

    this.stopLocalStreamOnly();
    this.emitActivePeers();
  }

  private stopLocalStreamOnly(): void {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
      });
      this.localStream = null;
    }
  }

  private hasFallbackPeers(): boolean {
    if (this.knownPeerIds.size === 0) return false;
    for (const pid of this.knownPeerIds) {
      const peer = this.peers.get(pid);
      if (!peer || !peer.rtcConnected) return true;
    }
    return false;
  }

  private startLocalPipeline(stream: MediaStream): void {
    this.stopLocalPipeline();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);

      // Lightweight ScriptProcessor for automatic mu-law voice relay ONLY to peers without direct WebRTC P2P!
      // (Zero bytes encoded or sent when all peers are connected via direct WebRTC P2P OR while silent!)
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0; // Never echo user's own mic locally!
      src.connect(proc);
      proc.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.fbIdx = 0;
      this.fbPeak = 0;
      this.fbHangover = 0;
      this.fbResampleAcc = 0;

      const ratio = ctx.sampleRate / FALLBACK_SAMPLE_RATE;
      proc.onaudioprocess = (ev) => {
        if (!this.enabled || !this.hasFallbackPeers()) {
          this.fbIdx = 0;
          this.fbPeak = 0;
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        for (let i = 0; i < input.length; i++) {
          const s = input[i];
          const abs = s < 0 ? -s : s;
          if (abs > this.fbPeak) this.fbPeak = abs;

          this.fbResampleAcc += 1;
          if (this.fbResampleAcc >= ratio) {
            this.fbResampleAcc -= ratio;
            this.fbBuf[this.fbIdx++] = linearToMuLaw(s);
            if (this.fbIdx >= FALLBACK_CHUNK_SAMPLES) {
              const voiced = this.fbPeak > 0.016;
              if (voiced) {
                this.fbHangover = 2;
              }
              if (voiced || this.fbHangover > 0) {
                if (!voiced) this.fbHangover--;
                const pcm = bytesToBase64(this.fbBuf);
                for (const pid of this.knownPeerIds) {
                  const peer = this.peers.get(pid);
                  if (!peer || !peer.rtcConnected) {
                    this.sendSignal(pid, {
                      kind: 'audio_chunk',
                      sr: FALLBACK_SAMPLE_RATE,
                      pcm,
                    });
                  }
                }
              }
              this.fbIdx = 0;
              this.fbPeak = 0;
            }
          }
        }
      };

      this.localAudioCtx = ctx;
      this.localAnalyser = analyser;
      this.localProcessor = proc;
      this.localMuteGain = muteGain;

      // Also start periodic meter check (120ms) for both local mic & connected remote WebRTC streams
      this.ensureMeterLoop();
    } catch {
      // Ignore meter/fallback failure; direct WebRTC stream still works
    }
  }

  private stopLocalPipeline(): void {
    if (this.localProcessor) {
      this.localProcessor.onaudioprocess = null;
      try {
        this.localProcessor.disconnect();
      } catch {
        // ignore
      }
      this.localProcessor = null;
    }
    if (this.localMuteGain) {
      try {
        this.localMuteGain.disconnect();
      } catch {
        // ignore
      }
      this.localMuteGain = null;
    }
    if (this.localAudioCtx) {
      void this.localAudioCtx.close().catch(() => {});
      this.localAudioCtx = null;
    }
    this.localAnalyser = null;
  }

  private ensureMeterLoop(): void {
    if (this.meterTimer !== null) return;
    const localData = new Uint8Array(128);
    const remoteData = new Uint8Array(128);
    let lastLocalLevel = -1;

    this.meterTimer = window.setInterval(() => {
      let dirty = false;

      // 1. Local mic RMS meter
      if (this.enabled && this.localAnalyser) {
        this.localAnalyser.getByteTimeDomainData(localData);
        let sum = 0;
        for (let i = 0; i < localData.length; i++) {
          const v = (localData[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / localData.length);
        const level = Math.min(1, rms * 5.2);
        if (Math.abs(level - lastLocalLevel) > 0.03) {
          lastLocalLevel = level;
          this.onLocalLevel?.(level);
        }
        const speakingNow = level > 0.06;
        if (speakingNow !== this.localSpeaking) {
          this.localSpeaking = speakingNow;
          dirty = true;
        }
      }

      // 2. Real remote speaking detection on direct WebRTC streams
      for (const peer of this.peers.values()) {
        if (peer.rtcConnected && peer.remoteAnalyser) {
          peer.remoteAnalyser.getByteTimeDomainData(remoteData);
          let sum = 0;
          for (let i = 0; i < remoteData.length; i++) {
            const v = (remoteData[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / remoteData.length);
          const talking = rms > 0.015;
          if (talking !== peer.remoteSpeaking) {
            peer.remoteSpeaking = talking;
            dirty = true;
          }
        }
      }

      if (dirty) {
        this.emitActivePeers();
      }
    }, 120);
  }

  /**
   * Attaches the local mic track onto the peer's audio transceiver (awaiting replaceTrack BEFORE offer/answer!).
   * Returns `true` if SDP renegotiation is required so the remote browser activates RTP audio!
   */
  private async attachLocalTrack(peer: VoicePeer): Promise<boolean> {
    if (!this.localStream) return false;
    const audioTrack = this.localStream.getAudioTracks().find((t) => t.readyState === 'live');
    if (!audioTrack) return false;

    const transceivers = peer.pc.getTransceivers();
    const audioTr = transceivers.find(
      (t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio'
    );

    if (audioTr) {
      const wasActiveSend =
        peer.sentTrackOnce &&
        (audioTr.currentDirection === 'sendrecv' || audioTr.currentDirection === 'sendonly');
      try {
        audioTr.direction = 'sendrecv';
      } catch {
        // ignore if closed
      }
      await audioTr.sender.replaceTrack(audioTrack).catch(() => {});
      peer.sentTrackOnce = true;
      // CRITICAL: If this transceiver was originally negotiated WITHOUT a track (or as recvonly/inactive),
      // Chrome & Safari REQUIRE one renegotiation so the SDP includes a=sendrecv + a=msid + a=ssrc!
      return !wasActiveSend;
    }

    try {
      peer.pc.addTrack(audioTrack, this.localStream);
      peer.sentTrackOnce = true;
      return true;
    } catch {
      return false;
    }
  }

  private getOrCreatePeer(peerId: string): VoicePeer | null {
    if (typeof RTCPeerConnection === 'undefined') return null;
    const existing = this.peers.get(peerId);
    if (existing && existing.pc.connectionState !== 'closed') return existing;
    if (existing) this.closePeer(peerId);

    const pc = new RTCPeerConnection(VOICE_RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    (audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.setAttribute('autoplay', 'true');
    audioEl.style.display = 'none';
    audioEl.muted = this.muted;
    audioEl.volume = this.volume;
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(audioEl);
    }

    const peer: VoicePeer = {
      id: peerId,
      pc,
      audioEl,
      pendingIce: [],
      stream: null,
      polite: this.localId > peerId,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      rtcConnected: false,
      sentTrackOnce: false,
      iceRestarts: 0,
      disconnectTimer: null,
      remoteSpeaking: false,
      remoteSpeakDecayTimer: null,
      remoteAnalyser: null,
      remoteSource: null,
      nextPlayTime: 0,
    };
    this.peers.set(peerId, peer);
    this.ensureMeterLoop();

    // Attach real mic track if already enabled; otherwise add a sendrecv audio transceiver
    // (only for the initial offerer so answerer reuses the offer's m-line cleanly!)
    if (this.enabled && this.localStream) {
      void this.attachLocalTrack(peer);
    } else if (!peer.polite) {
      try {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      } catch {
        // ignore
      }
    }

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      peer.stream = stream;
      audioEl.srcObject = stream;
      audioEl.muted = this.muted;
      audioEl.volume = this.volume;
      void audioEl.play().catch(() => {});

      // Attach read-only RMS analyser only when AudioContext is running (never stall <audio> on suspended ctx!)
      try {
        const ctx = this.playbackCtx;
        if (ctx && ctx.state === 'running' && !peer.remoteAnalyser) {
          const rSrc = ctx.createMediaStreamSource(stream);
          const rAna = ctx.createAnalyser();
          rAna.fftSize = 256;
          rSrc.connect(rAna);
          peer.remoteSource = rSrc;
          peer.remoteAnalyser = rAna;
        }
      } catch {
        // ignore analyser attach errors
      }

      ev.track.onmute = () => {
        peer.remoteSpeaking = false;
        this.emitActivePeers();
      };
      ev.track.onunmute = () => {
        audioEl.muted = this.muted;
        audioEl.volume = this.volume;
        void audioEl.play().catch(() => {});
      };
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal(peerId, { kind: 'ice', candidate: ev.candidate.toJSON() });
      }
    };

    const handleConnChange = () => {
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      const connectedNow =
        iceState === 'connected' || iceState === 'completed' || connState === 'connected';

      if (connectedNow) {
        peer.rtcConnected = true;
        peer.iceRestarts = 0;
        if (peer.disconnectTimer !== null) {
          window.clearTimeout(peer.disconnectTimer);
          peer.disconnectTimer = null;
        }
        if (audioEl.srcObject) {
          audioEl.muted = this.muted;
          audioEl.volume = this.volume;
          void audioEl.play().catch(() => {});
        }
      } else if (iceState === 'failed' || connState === 'failed') {
        peer.rtcConnected = false;
        if (peer.iceRestarts < 2 && this.knownPeerIds.has(peerId)) {
          peer.iceRestarts++;
          void this.negotiatePeer(peerId, true);
        }
      } else if (iceState === 'disconnected' || connState === 'disconnected') {
        if (peer.disconnectTimer === null) {
          peer.disconnectTimer = window.setTimeout(() => {
            peer.disconnectTimer = null;
            if (
              peer.pc.iceConnectionState === 'disconnected' ||
              peer.pc.connectionState === 'disconnected'
            ) {
              peer.rtcConnected = false;
              if (peer.iceRestarts < 2 && this.knownPeerIds.has(peerId)) {
                peer.iceRestarts++;
                void this.negotiatePeer(peerId, true);
              }
            }
          }, 3500);
        }
      } else if (connState === 'closed') {
        peer.rtcConnected = false;
      }
    };

    pc.oniceconnectionstatechange = handleConnChange;
    pc.onconnectionstatechange = handleConnChange;

    return peer;
  }

  private emitActivePeers(): void {
    const active: string[] = [];
    if (this.enabled && this.localSpeaking && this.localId) active.push(this.localId);
    for (const [pid, peer] of this.peers.entries()) {
      if (peer.remoteSpeaking) {
        active.push(pid);
      }
    }
    this.onSpeakingChange(active);
  }

  private async negotiatePeer(peerId: string, iceRestart: boolean): Promise<void> {
    const peer = this.peers.get(peerId);
    if (!peer || peer.pc.signalingState === 'closed') return;
    if (peer.makingOffer) return;

    try {
      peer.makingOffer = true;
      // Ensure at least one audio transceiver exists & live track is attached before offering
      if (this.enabled && this.localStream) {
        await this.attachLocalTrack(peer);
      } else if (peer.pc.getTransceivers().length === 0) {
        peer.pc.addTransceiver('audio', { direction: 'sendrecv' });
      }
      const offer = await peer.pc.createOffer({
        offerToReceiveAudio: true,
        iceRestart,
      });
      if (peer.pc.signalingState !== 'stable') return;
      await peer.pc.setLocalDescription(offer);
      const ld = peer.pc.localDescription;
      if (ld) {
        this.sendSignal(peerId, {
          kind: 'description',
          sdp: { type: ld.type, sdp: ld.sdp },
        });
      }
    } catch {
      // ignore transient negotiation race
    } finally {
      peer.makingOffer = false;
    }
  }

  private playFallbackAudioChunk(peer: VoicePeer, sr: number, pcmBase64: string): void {
    if (this.muted || this.volume <= 0.001) return;
    const ctx = this.ensurePlaybackCtx();
    if (!ctx || !this.playbackGain) return;
    try {
      const bytes = base64ToBytes(pcmBase64);
      if (bytes.length === 0) return;
      const sampleRate = Math.max(4000, Math.min(24000, Number(sr) || FALLBACK_SAMPLE_RATE));
      const buf = ctx.createBuffer(1, bytes.length, sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < bytes.length; i++) {
        ch[i] = muLawToLinear(bytes[i]);
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.playbackGain);

      const now = ctx.currentTime;
      if (peer.nextPlayTime < now || peer.nextPlayTime > now + 0.55) {
        peer.nextPlayTime = now + 0.045;
      }
      src.start(peer.nextPlayTime);
      peer.nextPlayTime += buf.duration;

      // Mark peer as speaking while chunk plays
      if (!peer.remoteSpeaking) {
        peer.remoteSpeaking = true;
        this.emitActivePeers();
      }
      if (peer.remoteSpeakDecayTimer !== null) {
        window.clearTimeout(peer.remoteSpeakDecayTimer);
      }
      peer.remoteSpeakDecayTimer = window.setTimeout(() => {
        peer.remoteSpeakDecayTimer = null;
        if (!peer.rtcConnected) {
          peer.remoteSpeaking = false;
          this.emitActivePeers();
        }
      }, Math.max(350, Math.round(buf.duration * 1000) + 180));
    } catch {
      // Ignore malformed chunk
    }
  }

  public async handleSignal(fromPeerId: string, payload: any): Promise<void> {
    if (!fromPeerId || fromPeerId === this.localId || !payload) return;
    this.knownPeerIds.add(fromPeerId);
    const peer = this.getOrCreatePeer(fromPeerId);
    if (!peer) return;

    try {
      // Fallback relayed audio chunk (used automatically when direct WebRTC audio P2P isn't connected!)
      if (payload.kind === 'audio_chunk' && typeof payload.pcm === 'string') {
        if (!peer.rtcConnected) {
          this.playFallbackAudioChunk(peer, Number(payload.sr) || FALLBACK_SAMPLE_RATE, payload.pcm);
        }
        return;
      }

      // Support both new unified 'description' and legacy 'offer'/'answer' payloads cleanly!
      const rawDesc: RTCSessionDescriptionInit | null =
        payload.kind === 'description' || payload.kind === 'offer' || payload.kind === 'answer'
          ? (payload.sdp as RTCSessionDescriptionInit)
          : null;

      if (rawDesc && rawDesc.type) {
        const readyForOffer =
          !peer.makingOffer &&
          (peer.pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
        const offerCollision = rawDesc.type === 'offer' && !readyForOffer;

        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) {
          return;
        }

        peer.isSettingRemoteAnswerPending = rawDesc.type === 'answer';
        try {
          if (offerCollision && peer.polite && peer.pc.signalingState === 'have-local-offer') {
            await peer.pc.setLocalDescription({ type: 'rollback' });
          }
          await peer.pc.setRemoteDescription(new RTCSessionDescription(rawDesc));
        } finally {
          peer.isSettingRemoteAnswerPending = false;
        }

        // Flush queued ICE candidates now that remoteDescription is set
        for (const c of peer.pendingIce) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        peer.pendingIce = [];

        if (rawDesc.type === 'offer') {
          // Ensure our transceiver is sendrecv & has our live mic track attached BEFORE answering!
          for (const tr of peer.pc.getTransceivers()) {
            if (tr.receiver.track?.kind === 'audio' || tr.sender.track?.kind === 'audio') {
              try {
                tr.direction = 'sendrecv';
              } catch {
                // ignore
              }
            }
          }
          if (this.enabled && this.localStream) {
            await this.attachLocalTrack(peer);
          }
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          const ld = peer.pc.localDescription;
          if (ld) {
            this.sendSignal(fromPeerId, {
              kind: 'description',
              sdp: { type: ld.type, sdp: ld.sdp },
            });
          }
        }
      } else if (payload.kind === 'ice' && payload.candidate) {
        if (peer.ignoreOffer) return;
        if (peer.pc.remoteDescription) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        } else {
          peer.pendingIce.push(payload.candidate);
        }
      }
    } catch {
      // Ignore signaling race; next negotiation or fallback handles recovery
    }
  }

  private closePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (peer.disconnectTimer !== null) window.clearTimeout(peer.disconnectTimer);
    if (peer.remoteSpeakDecayTimer !== null) window.clearTimeout(peer.remoteSpeakDecayTimer);
    try {
      peer.remoteSource?.disconnect();
      peer.remoteAnalyser?.disconnect();
      peer.audioEl.pause();
      peer.audioEl.srcObject = null;
      peer.audioEl.remove();
      peer.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
    this.emitActivePeers();
  }

  public dispose(): void {
    this.disableMic();
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    for (const pid of Array.from(this.peers.keys())) {
      this.closePeer(pid);
    }
    this.knownPeerIds.clear();
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
      this.playbackGain = null;
    }
  }
}
