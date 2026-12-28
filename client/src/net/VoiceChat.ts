const VOICE_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

interface VoicePeer {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  stream: MediaStream | null;
  remoteAnalyser?: AnalyserNode;
  remoteAudioCtx?: AudioContext;
  remoteSpeaking: boolean;
}

/**
 * Real-Time Multiplayer WebRTC Team Voice Chat (Up to 4 Human Survivors):
 * - Uses pre-negotiated sendrecv audio transceivers + sender.replaceTrack() so ANY player
 *   (Host or Guest, lower or higher ID) can toggle Mic ON/OFF with instant transmission!
 * - Attaches hidden <audio> elements to document.body + unlocks playback on user gestures
 *   so teammates can ALWAYS hear each other reliably on Desktop & Mobile.
 */
export class VoiceChatManager {
  private localId = '';
  private localStream: MediaStream | null = null;
  private localAudioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private levelRafId: number | null = null;
  private localSpeaking = false;
  private enabled = false;
  private peers = new Map<string, VoicePeer>();
  private knownPeerIds = new Set<string>();
  private sendSignal: (toPeerId: string, payload: Record<string, unknown>) => void;
  private onSpeakingChange: (speakingIds: string[]) => void;
  private onLocalLevel?: (level: number) => void;
  private muted = false;
  private volume = 1.0;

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

  public setLocalId(id: string): void {
    this.localId = id;
  }

  public setAudioOutput(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = Math.max(0, Math.min(1, volume));
    for (const p of this.peers.values()) {
      p.audioEl.muted = this.muted;
      p.audioEl.volume = this.volume;
    }
  }

  /** Call inside any user click/tap to unlock incoming teammate <audio> playback on Chrome & iOS Safari */
  public unlockAudio(): void {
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

    // Lower ID initiates WebRTC audio offer (prevents signaling glare!)
    for (const pid of nextSet) {
      if (!this.peers.has(pid) && this.localId < pid) {
        void this.createAndSendOffer(pid);
      }
    }
  }

  /** Enables live microphone streaming to all teammates in the room */
  public async enableMic(): Promise<{ ok: boolean; error?: string }> {
    this.unlockAudio();
    if (this.enabled && this.localStream) return { ok: true };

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
      this.localStream = stream;
      this.enabled = true;
      this.startLocalMeter(stream);

      // Instant zero-renegotiation track replacement on every connected peer!
      for (const [pid, peer] of this.peers.entries()) {
        const replaced = this.attachLocalTracks(peer.pc);
        if (!replaced && this.localId < pid) {
          void this.renegotiateOffer(pid, peer.pc);
        }
      }
      // Also connect any peers that haven't been linked yet
      for (const pid of this.knownPeerIds) {
        if (!this.peers.has(pid) && this.localId < pid) {
          void this.createAndSendOffer(pid);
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

  public disableMic(): void {
    this.enabled = false;
    this.localSpeaking = false;
    this.stopLocalMeter();
    this.onLocalLevel?.(0);

    // Replace outgoing track with null so we keep listening to teammates cleanly!
    for (const peer of this.peers.values()) {
      for (const tr of peer.pc.getTransceivers()) {
        if (tr.sender.track?.kind === 'audio') {
          void tr.sender.replaceTrack(null).catch(() => {});
        }
      }
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
      });
      this.localStream = null;
    }
    this.emitActivePeers();
  }

  private startLocalMeter(stream: MediaStream): void {
    this.stopLocalMeter();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      this.localAudioCtx = ctx;
      this.localAnalyser = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastEmit = 0;
      let lastLevel = -1;
      const tick = (now: number) => {
        if (!this.enabled || !this.localAnalyser) return;
        if (now - lastEmit >= 120) {
          lastEmit = now;
          this.localAnalyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          const level = Math.min(1, rms * 5.2);
          if (Math.abs(level - lastLevel) > 0.04) {
            lastLevel = level;
            this.onLocalLevel?.(level);
          }
          const speakingNow = level > 0.08;
          if (speakingNow !== this.localSpeaking) {
            this.localSpeaking = speakingNow;
            this.emitActivePeers();
          }
        }
        this.levelRafId = requestAnimationFrame(tick);
      };
      this.levelRafId = requestAnimationFrame(tick);
    } catch {
      // Ignore meter failure; voice stream still works
    }
  }

  private stopLocalMeter(): void {
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    if (this.localAudioCtx) {
      void this.localAudioCtx.close().catch(() => {});
      this.localAudioCtx = null;
    }
    this.localAnalyser = null;
  }

  /** Attaches local mic track onto the pre-negotiated audio transceiver (returns true if replaced in-place) */
  private attachLocalTracks(pc: RTCPeerConnection): boolean {
    if (!this.localStream) return false;
    const audioTrack = this.localStream.getAudioTracks()[0];
    if (!audioTrack) return false;

    const transceivers = pc.getTransceivers();
    const audioTr = transceivers.find(
      (t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio'
    );
    if (audioTr) {
      try {
        audioTr.direction = 'sendrecv';
      } catch {
        // ignore if closed
      }
      void audioTr.sender.replaceTrack(audioTrack).catch(() => {});
      return true;
    }

    pc.addTrack(audioTrack, this.localStream);
    return false;
  }

  private getOrCreatePeer(peerId: string, isOfferer: boolean): VoicePeer | null {
    if (typeof RTCPeerConnection === 'undefined') return null;
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(VOICE_RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.style.display = 'none';
    audioEl.muted = this.muted;
    audioEl.volume = this.volume;
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(audioEl);
    }

    const peer: VoicePeer = {
      pc,
      audioEl,
      pendingIce: [],
      stream: null,
      remoteSpeaking: false,
    };
    this.peers.set(peerId, peer);

    // Only the offerer pre-adds the single sendrecv transceiver; the answerer reuses the offer's transceiver
    // created by setRemoteDescription() so both sides always share one clean bidirectional audio m-line!
    if (isOfferer) {
      try {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      } catch {
        // ignore if unsupported
      }
      this.attachLocalTracks(pc);
    }

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      peer.stream = stream;
      audioEl.srcObject = stream;
      audioEl.muted = this.muted;
      audioEl.volume = this.volume;
      void audioEl.play().catch(() => {});
      peer.remoteSpeaking = true;
      ev.track.onmute = () => {
        peer.remoteSpeaking = false;
        this.emitActivePeers();
      };
      ev.track.onunmute = () => {
        peer.remoteSpeaking = true;
        void audioEl.play().catch(() => {});
        this.emitActivePeers();
      };
      this.emitActivePeers();
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendSignal(peerId, { kind: 'ice', candidate: ev.candidate.toJSON() });
      }
    };

    return peer;
  }

  private emitActivePeers(): void {
    const active: string[] = [];
    if (this.enabled && this.localSpeaking && this.localId) active.push(this.localId);
    for (const [pid, peer] of this.peers.entries()) {
      if (
        peer.remoteSpeaking &&
        peer.stream &&
        peer.stream.getAudioTracks().some((t) => t.readyState === 'live')
      ) {
        active.push(pid);
      }
    }
    this.onSpeakingChange(active);
  }

  private async createAndSendOffer(peerId: string): Promise<void> {
    const peer = this.getOrCreatePeer(peerId, true);
    if (!peer) return;
    await this.renegotiateOffer(peerId, peer.pc);
  }

  private async renegotiateOffer(peerId: string, pc: RTCPeerConnection): Promise<void> {
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      this.sendSignal(peerId, { kind: 'offer', sdp: offer });
    } catch {
      // ignore race
    }
  }

  public async handleSignal(fromPeerId: string, payload: any): Promise<void> {
    if (!fromPeerId || fromPeerId === this.localId || !payload) return;
    const peer = this.getOrCreatePeer(fromPeerId, false);
    if (!peer) return;

    try {
      if (payload.kind === 'offer' && payload.sdp) {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        for (const c of peer.pendingIce) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        peer.pendingIce = [];
        // Ensure answerer's audio transceiver is sendrecv BEFORE createAnswer() so later replaceTrack() works!
        for (const tr of peer.pc.getTransceivers()) {
          if (tr.receiver.track?.kind === 'audio' || tr.sender.track?.kind === 'audio') {
            try {
              tr.direction = 'sendrecv';
            } catch {
              // ignore
            }
          }
        }
        this.attachLocalTracks(peer.pc);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        this.sendSignal(fromPeerId, { kind: 'answer', sdp: answer });
      } else if (payload.kind === 'answer' && payload.sdp) {
        if (peer.pc.signalingState === 'have-local-offer') {
          await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          for (const c of peer.pendingIce) {
            await peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          peer.pendingIce = [];
        }
      } else if (payload.kind === 'ice' && payload.candidate) {
        if (peer.pc.remoteDescription) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        } else {
          peer.pendingIce.push(payload.candidate);
        }
      }
    } catch {
      // Ignore signaling race
    }
  }

  private closePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    try {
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
    for (const pid of Array.from(this.peers.keys())) {
      this.closePeer(pid);
    }
    this.knownPeerIds.clear();
  }
}
