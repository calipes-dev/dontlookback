const VOICE_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface VoicePeer {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingIce: RTCIceCandidateInit[];
  stream: MediaStream | null;
}

/**
 * Real-Time Multiplayer WebRTC Team Voice Chat (Up to 4 Human Survivors):
 * - Streams live microphone audio directly peer-to-peer to every other human in the room!
 * - Works on Vercel + Neon (signaled via GameClient) AND Local Socket.IO.
 * - Cleanly toggles on/off with Mic button and tracks active speakers for portrait indicators.
 */
export class VoiceChatManager {
  private localId = '';
  private localStream: MediaStream | null = null;
  private enabled = false;
  private peers = new Map<string, VoicePeer>();
  private knownPeerIds = new Set<string>();
  private sendSignal: (toPeerId: string, payload: Record<string, unknown>) => void;
  private onSpeakingChange: (speakingIds: string[]) => void;
  private muted = false;
  private volume = 1.0;

  constructor(
    sendSignal: (toPeerId: string, payload: Record<string, unknown>) => void,
    onSpeakingChange: (speakingIds: string[]) => void
  ) {
    this.sendSignal = sendSignal;
    this.onSpeakingChange = onSpeakingChange;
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

    // Lower ID initiates WebRTC audio offer (prevents glare)
    for (const pid of nextSet) {
      if (!this.peers.has(pid) && this.localId < pid) {
        void this.createAndSendOffer(pid);
      }
    }
  }

  /** Enables live microphone streaming to all teammates in the room */
  public async enableMic(): Promise<boolean> {
    if (this.enabled && this.localStream) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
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
      this.onSpeakingChange([this.localId]);

      // Attach live audio track to every existing peer and renegotiate
      for (const [pid, peer] of this.peers.entries()) {
        this.attachLocalTracks(peer.pc);
        if (this.localId < pid) {
          void this.renegotiateOffer(pid, peer.pc);
        }
      }
      // Also connect any peers not yet linked
      for (const pid of this.knownPeerIds) {
        if (!this.peers.has(pid)) {
          void this.createAndSendOffer(pid);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  public disableMic(): void {
    this.enabled = false;
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        t.enabled = false;
        t.stop();
      });
      this.localStream = null;
    }
    this.onSpeakingChange([]);
  }

  private attachLocalTracks(pc: RTCPeerConnection): void {
    if (!this.localStream) return;
    const senders = pc.getSenders();
    for (const track of this.localStream.getAudioTracks()) {
      const existing = senders.find((s) => s.track?.kind === 'audio');
      if (existing) {
        void existing.replaceTrack(track).catch(() => {});
      } else {
        pc.addTrack(track, this.localStream);
      }
    }
  }

  private getOrCreatePeer(peerId: string): VoicePeer | null {
    if (typeof RTCPeerConnection === 'undefined') return null;
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(VOICE_RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.muted = this.muted;
    audioEl.volume = this.volume;

    const peer: VoicePeer = { pc, audioEl, pendingIce: [], stream: null };
    this.peers.set(peerId, peer);

    // Ensure transceiver exists so guests can receive host voice even before enabling their own mic
    try {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
    } catch {
      // ignore if unsupported
    }
    this.attachLocalTracks(pc);

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      peer.stream = stream;
      audioEl.srcObject = stream;
      void audioEl.play().catch(() => {});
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
    if (this.enabled && this.localId) active.push(this.localId);
    for (const [pid, peer] of this.peers.entries()) {
      if (peer.stream && peer.stream.getAudioTracks().some((t) => t.readyState === 'live')) {
        active.push(pid);
      }
    }
    this.onSpeakingChange(active);
  }

  private async createAndSendOffer(peerId: string): Promise<void> {
    const peer = this.getOrCreatePeer(peerId);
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
    const peer = this.getOrCreatePeer(fromPeerId);
    if (!peer) return;

    try {
      if (payload.kind === 'offer' && payload.sdp) {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        for (const c of peer.pendingIce) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        peer.pendingIce = [];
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
