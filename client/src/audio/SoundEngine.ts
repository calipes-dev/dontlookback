import { AudioSettings, SurfaceType } from '@shared/types';

export type MusicMode = 'none' | 'menu' | 'lobby' | 'gameplay' | 'gameover';

const isMobileAudioDevice = (): boolean => {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches ||
    Math.min(window.innerWidth, window.innerHeight) <= 540
  );
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private speakerHighpass: BiquadFilterNode | null = null;
  private speakerLowpass: BiquadFilterNode | null = null;

  private settings: AudioSettings = {
    masterVolume: isMobileAudioDevice() ? 0.92 : 0.8,
    musicVolume: isMobileAudioDevice() ? 0.72 : 0.62,
    sfxVolume: isMobileAudioDevice() ? 0.9 : 0.82,
    muted: false,
  };

  private musicMode: MusicMode = 'none';
  private musicTimer: number | null = null;
  private currentTheme: string = 'hospital';
  private jumpscareAudio: HTMLAudioElement | null = null;
  private jumpscareBuffer: AudioBuffer | null = null;
  private jumpscareLoading = false;
  private chaseIntensity = 0; // 0..1
  private proximityTension = 0; // 0..1
  private nextHeartbeatAt = 0;
  private lastVocalAt = 0;
  private lastFootstepAt = 0;
  private activeSfxCount = 0;
  private readonly maxConcurrentSfx = isMobileAudioDevice() ? 8 : 14;
  private noiseBuffer: AudioBuffer | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.init();
        if (this.ctx?.state === 'running') {
          window.removeEventListener('touchstart', unlock);
          window.removeEventListener('pointerdown', unlock);
        }
      };
      window.addEventListener('touchstart', unlock, { passive: true });
      window.addEventListener('pointerdown', unlock, { passive: true });
    }
  }

  public init(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      // Start silent for 120ms before ramping to target volume so browser audio init never pops!
      const now = this.ctx.currentTime;
      this.masterGain.gain.setValueAtTime(0.0001, now);
      this.musicGain.gain.setValueAtTime(0.0001, now);
      this.sfxGain.gain.setValueAtTime(0.0001, now);

      const mobile = isMobileAudioDevice();

      // 1. Speaker-protection high-pass removes sub-bass rumble that makes phone speakers rattle
      this.speakerHighpass = this.ctx.createBiquadFilter();
      this.speakerHighpass.type = 'highpass';
      this.speakerHighpass.frequency.value = mobile ? 88 : 42;
      this.speakerHighpass.Q.value = 0.707;

      // 2. Smooth anti-harshness low-pass strips ultrasonic aliasing & piercing digital static fizz!
      this.speakerLowpass = this.ctx.createBiquadFilter();
      this.speakerLowpass.type = 'lowpass';
      this.speakerLowpass.frequency.value = mobile ? 8200 : 13500;
      this.speakerLowpass.Q.value = 0.707;

      // 3. Gentle studio mastering compressor (smooth soft-knee control — zero harsh pumping/static!)
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4.5;
      this.compressor.attack.value = 0.01;
      this.compressor.release.value = 0.18;

      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.speakerHighpass);
      this.speakerHighpass.connect(this.speakerLowpass);
      this.speakerLowpass.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      // Pre-generate 2.0s of silky brown-pink filtered organic noise with zero-crossing crossfaded ends
      // (eliminates ALL static hiss & loop seam clicks!)
      const sampleRate = this.ctx.sampleRate;
      const len = Math.floor(sampleRate * 2.0);
      this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.996 * b0 + white * 0.025;
        b1 = 0.982 * b1 + white * 0.028;
        b2 = 0.94 * b2 + white * 0.036;
        const raw = (b0 + b1 + b2 + white * 0.05) * 0.42;
        lp = lp * 0.62 + raw * 0.38;
        data[i] = Math.max(-0.42, Math.min(0.42, lp));
      }
      // Smooth 25ms cosine fade at start/end so looping or offset slices never click
      const fadeSamples = Math.min(Math.floor(sampleRate * 0.025), Math.floor(len / 8));
      for (let i = 0; i < fadeSamples; i++) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeSamples);
        data[i] *= w;
        data[len - 1 - i] *= w;
      }

      this.preloadJumpscareBuffer();
      this.applySettings();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  /**
   * Click-free envelope scheduler: ALWAYS starts at 0.0001, ramps up cleanly (>= 8ms),
   * and fades smoothly to 0.0001 BEFORE the oscillator/buffer stops so zero pops/static ever occur!
   */
  private applyCleanEnvelope(
    gainParam: AudioParam,
    startTime: number,
    peak: number,
    attackSec: number,
    totalDurSec: number
  ): void {
    const safePeak = Math.max(0.0005, Math.min(0.55, peak));
    const atk = Math.max(0.008, Math.min(attackSec, totalDurSec * 0.45));
    const end = startTime + Math.max(atk + 0.02, totalDurSec);
    gainParam.cancelScheduledValues(startTime);
    gainParam.setValueAtTime(0.0001, startTime);
    gainParam.linearRampToValueAtTime(safePeak, startTime + atk);
    gainParam.exponentialRampToValueAtTime(0.0001, end);
    gainParam.setValueAtTime(0.0001, end + 0.005);
  }

  /** Guarantees every temporary audio node disconnects on playback end (zero audio-thread leaks!) */
  private bindCleanup(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    source.onended = () => {
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // ignore already-disconnected node
        }
      }
      try {
        source.disconnect();
      } catch {
        // ignore
      }
    };
  }

  private preloadJumpscareBuffer(): void {
    if (this.jumpscareBuffer || this.jumpscareLoading || !this.ctx) return;
    this.jumpscareLoading = true;
    fetch('/audio/jumpscare.mp3')
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
      .then((decoded) => {
        if (decoded) this.jumpscareBuffer = decoded;
      })
      .catch(() => {})
      .finally(() => {
        this.jumpscareLoading = false;
      });
  }

  public updateSettings(next: AudioSettings): void {
    this.settings = { ...next };
    this.applySettings();
  }

  private applySettings(): void {
    if (!this.ctx || !this.masterGain || !this.musicGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    // Maintain strict < 1.0 headroom ceiling so summed SFX + music NEVER clip into static on mobile speakers!
    const headroom = isMobileAudioDevice() ? 0.88 : 0.92;
    const master = this.settings.muted ? 0.0001 : Math.max(0.0001, this.settings.masterVolume * headroom);
    this.masterGain.gain.setTargetAtTime(master, now, 0.06);
    this.musicGain.gain.setTargetAtTime(Math.max(0.0001, this.settings.musicVolume * 0.85), now, 0.06);
    this.sfxGain.gain.setTargetAtTime(Math.max(0.0001, this.settings.sfxVolume * 0.9), now, 0.06);
  }

  private lastListenerUpdateAt = 0;

  public updateListener(x: number, y: number, z: number, yaw: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastListenerUpdateAt < 65) return;
    this.lastListenerUpdateAt = nowMs;

    const l = this.ctx.listener;
    const now = this.ctx.currentTime;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      l.positionX.setTargetAtTime(x, now, 0.04);
      l.positionY.setTargetAtTime(y, now, 0.04);
      l.positionZ.setTargetAtTime(z, now, 0.04);
      l.forwardX.setTargetAtTime(fx, now, 0.04);
      l.forwardY.setTargetAtTime(0, now, 0.04);
      l.forwardZ.setTargetAtTime(fz, now, 0.04);
      l.upX.setTargetAtTime(0, now, 0.04);
      l.upY.setTargetAtTime(1, now, 0.04);
      l.upZ.setTargetAtTime(0, now, 0.04);
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  public setTension(proximity: number, isChasing: boolean): void {
    this.proximityTension = Math.max(0, Math.min(1, proximity));
    this.chaseIntensity = isChasing ? 1 : Math.max(0, this.chaseIntensity - 0.08);

    // Clean warm lub-dub heartbeat whenever the Entity is near
    if (this.proximityTension > 0.14 && this.ctx && this.ctx.state === 'running') {
      const nowMs = performance.now();
      const intervalMs = 1150 - this.proximityTension * 700; // 1150ms -> 450ms
      if (nowMs >= this.nextHeartbeatAt) {
        this.nextHeartbeatAt = nowMs + intervalMs;
        const vol = 0.16 + this.proximityTension * 0.34;
        this.playHeartbeat(vol);
        window.setTimeout(() => this.playHeartbeat(vol * 0.68), 165);
      }
    }
  }

  public setTheme(theme: string): void {
    this.currentTheme = theme;
  }

  public setMusicMode(mode: MusicMode): void {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (mode === 'none') return;

    this.init();
    this.playMusicPulse();
    const intervalMs = mode === 'gameplay' ? 2400 : 3800;
    this.musicTimer = window.setInterval(() => this.playMusicPulse(), intervalMs);
  }

  private playMusicPulse(): void {
    if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;

    if (this.musicMode === 'menu' || this.musicMode === 'lobby') {
      // Silky-clean pure-sine dark horror pad + sparse haunting bell (ZERO noise/static!)
      const baseFreq = this.musicMode === 'menu' ? 82.41 : 92.5;
      this.playDroneTone(baseFreq, 3.6, 0.095, 'sine', 210);
      this.playDroneTone(baseFreq * 1.498, 3.4, 0.038, 'sine', 320);
      if (Math.random() < 0.4) {
        const eerieNotes = [220, 233.08, 277.18, 311.13, 415.3];
        const note = eerieNotes[Math.floor(Math.random() * eerieNotes.length)];
        this.playDroneTone(note, 2.2, 0.028, 'sine', 780);
      }
      return;
    }

    if (this.musicMode === 'gameover') {
      this.playDroneTone(82.41, 3.6, 0.11, 'sine', 210);
      this.playDroneTone(98.0, 3.6, 0.06, 'sine', 260);
      return;
    }

    if (this.musicMode === 'gameplay') {
      // Strictly pure low-passed sine layers with non-overlapping durations -> crystal clear on every speaker!
      if (this.chaseIntensity < 0.2 && this.proximityTension < 0.15) {
        const root = 82.41;
        this.playDroneTone(root, 2.25, 0.042, 'sine', 190);
        if (this.currentTheme === 'amusement_park' && Math.random() < 0.42) {
          const carnivalNotes = [523.25, 493.88, 440.0, 392.0, 349.23, 329.63];
          const note = carnivalNotes[Math.floor(Math.random() * carnivalNotes.length)];
          this.playDroneTone(note, 1.3, 0.022, 'sine', 1050);
        } else if (Math.random() < 0.36) {
          const suspenseChimes = [311.13, 329.63, 466.16, 493.88];
          const note = suspenseChimes[Math.floor(Math.random() * suspenseChimes.length)];
          this.playDroneTone(note, 1.5, 0.018, 'sine', 920);
        }
        return;
      }

      if (this.chaseIntensity < 0.5) {
        // Rising Entity Proximity Suspense: warm pure-sine bass + quiet eerie upper harmonic
        const subVol = 0.045 + this.proximityTension * 0.065;
        this.playDroneTone(87.31, 2.2, subVol, 'sine', 200);
        if (this.proximityTension > 0.25) {
          const stringVol = 0.014 + this.proximityTension * 0.024;
          this.playDroneTone(523.25, 2.0, stringVol, 'sine', 1050);
          this.playDroneTone(554.37, 2.0, stringVol * 0.65, 'sine', 980);
        }
      } else {
        // Intense Chase Suspense: clean warm bass pulse + crisp minor-second pure-sine tension
        this.playDroneTone(92.5, 2.1, 0.088, 'sine', 210);
        this.playDroneTone(440.0, 1.9, 0.036, 'sine', 1050);
        this.playDroneTone(466.16, 1.9, 0.03, 'sine', 980);
      }
    }
  }

  private playDroneTone(
    freq: number,
    duration: number,
    volume: number,
    _type: OscillatorType,
    filterCutoff: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    // Always pure 'sine' for background music pads -> ZERO harmonic buzz or speaker static!
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(1150, filterCutoff), now);
    filter.Q.value = 0.707;

    this.applyCleanEnvelope(gain.gain, now, Math.min(0.12, volume), duration * 0.4, duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);

    osc.start(now);
    osc.stop(now + duration + 0.06);
    this.bindCleanup(osc, [filter, gain]);
  }

  private playHeartbeat(volume: number): void {
    if (!this.ctx || !this.musicGain) return;
    const safeVol = Math.min(0.28, volume * 0.56);
    const now = this.ctx.currentTime;
    // Smooth warm heartbeat thump (stays above 72Hz so tiny phone speakers never buzz or rattle)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(106, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.16);
    this.applyCleanEnvelope(gain.gain, now, safeVol, 0.022, 0.19);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(now);
    osc.stop(now + 0.22);
    this.bindCleanup(osc, [gain]);

    // Soft upper-bass warmth layer
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(158, now);
    punch.frequency.exponentialRampToValueAtTime(90, now + 0.12);
    this.applyCleanEnvelope(punchGain.gain, now, safeVol * 0.38, 0.016, 0.14);
    punch.connect(punchGain);
    punchGain.connect(this.musicGain);
    punch.start(now);
    punch.stop(now + 0.17);
    this.bindCleanup(punch, [punchGain]);
  }

  private createDestination(x?: number, z?: number, ttlSec = 1.6): AudioNode | null {
    if (!this.ctx || !this.sfxGain) return null;
    if (this.activeSfxCount >= this.maxConcurrentSfx) return null;
    if (x === undefined || z === undefined) {
      return this.sfxGain;
    }
    const mobile = isMobileAudioDevice();
    const panner = this.ctx.createPanner();
    // Always use 'equalpower' panning: zero HRTF convolution CPU spikes & zero mobile audio crackles!
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = mobile ? 3.8 : 2.6;
    panner.maxDistance = 38;
    panner.rolloffFactor = mobile ? 1.05 : 1.3;
    panner.positionX.value = x;
    panner.positionY.value = 1.2;
    panner.positionZ.value = z;
    panner.connect(this.sfxGain);
    window.setTimeout(() => {
      try {
        panner.disconnect();
      } catch {
        // ignore
      }
    }, Math.max(400, Math.round(ttlSec * 1000) + 280));
    return panner;
  }

  private trackVoice(durationSec: number): void {
    this.activeSfxCount++;
    window.setTimeout(() => {
      this.activeSfxCount = Math.max(0, this.activeSfxCount - 1);
    }, durationSec * 1000 + 80);
  }

  public playFootstep(surface: SurfaceType, isRunning: boolean, x?: number, z?: number): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFootstepAt < 90) return;
    this.lastFootstepAt = nowMs;

    const dest = this.createDestination(x, z, 0.35);
    if (!dest) return;

    const now = this.ctx.currentTime;
    const vol = isRunning ? 0.18 : 0.095;
    const dur = surface === 'water' ? 0.17 : surface === 'mud' ? 0.15 : 0.11;
    this.trackVoice(dur + 0.06);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (surface === 'water') {
      filter.type = 'bandpass';
      filter.frequency.value = 1150 + Math.random() * 240;
      filter.Q.value = 1.1;
    } else if (surface === 'mud') {
      filter.type = 'bandpass';
      filter.frequency.value = 420 + Math.random() * 100;
      filter.Q.value = 1.5;
    } else if (surface === 'grass') {
      filter.type = 'lowpass';
      filter.frequency.value = 760 + Math.random() * 150;
    } else if (surface === 'tile') {
      filter.type = 'bandpass';
      filter.frequency.value = 1050 + Math.random() * 200;
      filter.Q.value = 1.4;
    } else if (surface === 'metal') {
      filter.type = 'bandpass';
      filter.frequency.value = 1550 + Math.random() * 250;
      filter.Q.value = 2.0;
    } else if (surface === 'wood') {
      filter.type = 'lowpass';
      filter.frequency.value = 500 + Math.random() * 120;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 660 + Math.random() * 120;
    }

    const adjVol = surface === 'grass' ? vol * 0.55 : surface === 'water' || surface === 'mud' ? vol * 1.05 : vol;
    // Clean 10ms attack + full fade-out BEFORE playback ends -> zero truncation clicks!
    this.applyCleanEnvelope(gain.gain, now, adjVol, 0.01, dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    const offset = 0.08 + Math.random() * 1.1;
    src.start(now, offset, dur + 0.04);
    this.bindCleanup(src, [filter, gain]);
  }

  public playCreatureStep(x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.45);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.28);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(70, now + 0.2);
    this.applyCleanEnvelope(gain.gain, now, 0.24, 0.018, 0.24);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.28);
    this.bindCleanup(osc, [gain]);

    const mid = this.ctx.createOscillator();
    const midGain = this.ctx.createGain();
    mid.type = 'sine';
    mid.frequency.setValueAtTime(180, now);
    mid.frequency.exponentialRampToValueAtTime(92, now + 0.14);
    this.applyCleanEnvelope(midGain.gain, now, 0.14, 0.014, 0.16);
    mid.connect(midGain);
    midGain.connect(dest);
    mid.start(now);
    mid.stop(now + 0.2);
    this.bindCleanup(mid, [midGain]);
  }

  public playCreatureVocal(type: 'creature_breath' | 'creature_growl' | 'creature_roar', x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastVocalAt < 900) return;
    this.lastVocalAt = nowMs;

    const dur = type === 'creature_breath' ? 0.85 : type === 'creature_growl' ? 0.95 : 1.05;
    const dest = this.createDestination(x, z, dur + 0.3);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(dur + 0.12);

    if (type === 'creature_breath') {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(640, now);
      lp.connect(dest);
      const cleanupLp = () => {
        try {
          lp.disconnect();
        } catch {
          // ignore
        }
      };

      [
        { f0: 310, f1: 215, vol: 0.095 },
        { f0: 465, f1: 322, vol: 0.038 },
      ].forEach(({ f0, f1, vol }, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
        this.applyCleanEnvelope(g.gain, now, vol, 0.24, dur);
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        osc.stop(now + dur + 0.05);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
            // ignore
          }
          if (idx === 1) cleanupLp();
        };
      });
      return;
    }

    if (type === 'creature_growl') {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(580, now);
      lp.connect(dest);

      [
        { f0: 248, f1: 184, vol: 0.12, wave: 'sine' as OscillatorType },
        { f0: 262, f1: 196, vol: 0.06, wave: 'triangle' as OscillatorType },
      ].forEach(({ f0, f1, vol, wave }, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
        this.applyCleanEnvelope(g.gain, now, vol, 0.18, dur);
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        osc.stop(now + dur + 0.05);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
            // ignore
          }
          if (idx === 1) {
            try {
              lp.disconnect();
            } catch {
              // ignore
            }
          }
        };
      });
      return;
    }

    // creature_roar: Spine-tingling clean ghostly banshee wail + warm low swell
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1300, now);
    lp.connect(dest);

    [
      { f0: 510, peak: 615, end: 350, vol: 0.12, wave: 'sine' as OscillatorType },
      { f0: 540, peak: 648, end: 372, vol: 0.065, wave: 'triangle' as OscillatorType },
    ].forEach(({ f0, peak, end, vol, wave }, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(peak, now + 0.16);
      osc.frequency.exponentialRampToValueAtTime(end, now + dur);
      this.applyCleanEnvelope(g.gain, now, vol, 0.09, dur);
      osc.connect(g);
      g.connect(lp);
      osc.start(now);
      osc.stop(now + dur + 0.05);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
        if (idx === 1) {
          try {
            lp.disconnect();
          } catch {
            // ignore
          }
        }
      };
    });

    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(112, now);
    sub.frequency.exponentialRampToValueAtTime(72, now + 0.55);
    this.applyCleanEnvelope(subG.gain, now, 0.13, 0.04, 0.62);
    sub.connect(subG);
    subG.connect(dest);
    sub.start(now);
    sub.stop(now + 0.68);
    this.bindCleanup(sub, [subG]);
  }

  /** Suspenseful 5-4-3-2-1 match start countdown tick / begin horn */
  public playCountdownTick(isGo: boolean): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    const dur = isGo ? 0.55 : 0.2;
    this.trackVoice(dur + 0.1);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 660 : 440, now);
    if (isGo) {
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    }
    this.applyCleanEnvelope(g.gain, now, isGo ? 0.2 : 0.13, 0.018, dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.05);
    this.bindCleanup(osc, [g]);
  }

  /** Skill check calibration SFX (clean harmonic chime / click / warm low warning gong — ZERO harsh sawtooth!) */
  public playSkillCheck(outcome: 'great' | 'good' | 'miss'): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.6);

    if (outcome === 'great') {
      [783.99, 1046.5, 1318.5].forEach((f, i) => {
        if (!this.ctx) return;
        const start = now + i * 0.045;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, start);
        this.applyCleanEnvelope(g.gain, start, 0.16, 0.012, 0.34);
        osc.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + 0.38);
        this.bindCleanup(osc, [g]);
      });
    } else if (outcome === 'good') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      this.applyCleanEnvelope(g.gain, now, 0.14, 0.01, 0.15);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.19);
      this.bindCleanup(osc, [g]);
    } else {
      // Clean dissonant cursed bronze gong (filtered triangle — zero harsh buzz!)
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(880, now);
      lp.connect(dest);
      [155, 219, 311].forEach((f, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.45);
        this.applyCleanEnvelope(g.gain, now, 0.14, 0.014, 0.48);
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        osc.stop(now + 0.54);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
            // ignore
          }
          if (idx === 2) {
            try {
              lp.disconnect();
            } catch {
              // ignore
            }
          }
        };
      });
    }
  }

  /** High-pitched dazzling burn sound when flashlight blinds the Entity */
  public playFlashlightBlind(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.8);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(900, now);
    osc.frequency.exponentialRampToValueAtTime(1750, now + 0.35);
    this.applyCleanEnvelope(g.gain, now, 0.2, 0.07, 0.7);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.76);
    this.bindCleanup(osc, [g]);
  }

  public playFlashlight(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.08);

    // Crisp mechanical tactile click (filtered triangle — zero harsh square-wave buzz!)
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1350, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.035);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, now);
    this.applyCleanEnvelope(gain.gain, now, 0.14, 0.008, 0.045);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.065);
    this.bindCleanup(osc, [lp, gain]);
  }

  /** Clean wooden door sound: tactile latch click + smooth eerie hinge creak + wood frame thud */
  public playDoor(slam: boolean, x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.9);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.8);

    // 1. Crisp mechanical latch click
    const latch = this.ctx.createOscillator();
    const latchGain = this.ctx.createGain();
    latch.type = 'triangle';
    latch.frequency.setValueAtTime(1100, now);
    latch.frequency.exponentialRampToValueAtTime(420, now + 0.035);
    this.applyCleanEnvelope(latchGain.gain, now, 0.12, 0.008, 0.045);
    latch.connect(latchGain);
    latchGain.connect(dest);
    latch.start(now);
    latch.stop(now + 0.065);
    this.bindCleanup(latch, [latchGain]);

    if (slam) {
      const thud = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(130, now + 0.02);
      thud.frequency.exponentialRampToValueAtTime(64, now + 0.24);
      this.applyCleanEnvelope(thudGain.gain, now + 0.02, 0.34, 0.014, 0.26);
      thud.connect(thudGain);
      thudGain.connect(dest);
      thud.start(now + 0.02);
      thud.stop(now + 0.32);
      this.bindCleanup(thud, [thudGain]);

      if (this.noiseBuffer) {
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'lowpass';
        bp.frequency.setValueAtTime(740, now + 0.02);
        const cg = this.ctx.createGain();
        this.applyCleanEnvelope(cg.gain, now + 0.02, 0.24, 0.012, 0.2);
        crack.connect(bp);
        bp.connect(cg);
        cg.connect(dest);
        crack.start(now + 0.02, 0.2, 0.25);
        this.bindCleanup(crack, [bp, cg]);
      }
      return;
    }

    // 2. Smooth wooden hinge creak (clean FM triangle, zero harsh sawtooth or gain jumps!)
    const creakStart = now + 0.06;
    const creakDur = 0.54;
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const creakFilter = this.ctx.createBiquadFilter();
    const creakGain = this.ctx.createGain();

    carrier.type = 'triangle';
    carrier.frequency.setValueAtTime(290, creakStart);
    carrier.frequency.linearRampToValueAtTime(430, creakStart + 0.22);
    carrier.frequency.linearRampToValueAtTime(245, creakStart + creakDur);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(22, creakStart);
    mod.frequency.linearRampToValueAtTime(14, creakStart + creakDur);
    modGain.gain.setValueAtTime(48, creakStart);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);

    creakFilter.type = 'bandpass';
    creakFilter.frequency.setValueAtTime(760, creakStart);
    creakFilter.Q.value = 3.2;

    this.applyCleanEnvelope(creakGain.gain, creakStart, 0.14, 0.08, creakDur);

    carrier.connect(creakFilter);
    creakFilter.connect(creakGain);
    creakGain.connect(dest);
    carrier.start(creakStart);
    mod.start(creakStart);
    carrier.stop(creakStart + creakDur + 0.05);
    mod.stop(creakStart + creakDur + 0.05);
    this.bindCleanup(carrier, [mod, modGain, creakFilter, creakGain]);

    // 3. Soft wood-stop knock at end of swing
    const knock = this.ctx.createOscillator();
    const knockGain = this.ctx.createGain();
    knock.type = 'sine';
    knock.frequency.setValueAtTime(132, creakStart + 0.46);
    knock.frequency.exponentialRampToValueAtTime(72, creakStart + 0.6);
    this.applyCleanEnvelope(knockGain.gain, creakStart + 0.46, 0.16, 0.012, 0.16);
    knock.connect(knockGain);
    knockGain.connect(dest);
    knock.start(creakStart + 0.46);
    knock.stop(creakStart + 0.66);
    this.bindCleanup(knock, [knockGain]);
  }

  /** Clean sheet-metal locker / cabinet clang & rattle */
  public playLocker(rattle: boolean, x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.55);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.45);

    const hits = rattle ? [0, 0.1, 0.21] : [0];
    hits.forEach((offset) => {
      if (!this.ctx) return;
      [410, 760, 1220].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + offset;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq + Math.random() * 20, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.88, t + 0.14);
        this.applyCleanEnvelope(gain.gain, t, 0.1 / (i + 1), 0.008, 0.15);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + 0.19);
        this.bindCleanup(osc, [gain]);
      });
    });
  }

  public playPickup(isKey: boolean): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.32);

    const freqs = isKey ? [1046.5, 1396.9] : [523.25, 783.99];
    freqs.forEach((f, i) => {
      if (!this.ctx) return;
      const t = now + i * 0.06;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      this.applyCleanEnvelope(gain.gain, t, 0.16, 0.01, 0.18);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 0.22);
      this.bindCleanup(osc, [gain]);
    });
  }

  public playScaryAmbient(type: string, x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.95);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.85);

    if (type === 'distant_knock') {
      [0, 0.22, 0.44].forEach((off) => {
        if (!this.ctx) return;
        const t = now + off;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, t);
        osc.frequency.exponentialRampToValueAtTime(72, t + 0.09);
        this.applyCleanEnvelope(gain.gain, t, 0.14, 0.01, 0.11);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(t);
        osc.stop(t + 0.15);
        this.bindCleanup(osc, [gain]);
      });
    } else if (type === 'whisper') {
      // Smooth ghostly vocal sigh instead of hissy high-Q noise!
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(295, now + 0.72);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);
      this.applyCleanEnvelope(gain.gain, now, 0.065, 0.22, 0.75);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.8);
      this.bindCleanup(osc, [lp, gain]);
    } else {
      this.playDoor(false, x ?? 0, z ?? 0);
    }
  }

  public playPowerOutage(on: boolean): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.65);

    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(on ? 95 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 215 : 74, now + 0.52);
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    this.applyCleanEnvelope(gain.gain, now, 0.18, 0.025, 0.56);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.62);
    this.bindCleanup(osc, [lp, gain]);
  }

  public playThunder(): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(2.8);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 2.4);

    const g = this.ctx.createGain();
    this.applyCleanEnvelope(g.gain, now, 0.22, 0.1, 2.5);

    src.connect(lp);
    lp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 2.65);
    this.bindCleanup(src, [lp, g]);
  }

  /** Creepy distant echoing baby giggle (clean discrete echo taps — ZERO infinite feedback loops!) */
  public playBabyLaugh(x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 2.2);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(2.0);

    const syllables = [
      { t: 0.0, f1: 760, f2: 920, d: 0.14 },
      { t: 0.19, f1: 700, f2: 850, d: 0.13 },
      { t: 0.37, f1: 660, f2: 800, d: 0.13 },
      { t: 0.56, f1: 600, f2: 730, d: 0.14 },
      { t: 0.78, f1: 520, f2: 640, d: 0.22 },
    ];

    // Play primary giggle + 1 soft delayed hallway echo tap (auto-cleans up 100%!)
    const taps = [
      { delay: 0, gainScale: 1.0 },
      { delay: 0.26, gainScale: 0.36 },
    ];
    for (const tap of taps) {
      syllables.forEach((s) => {
        if (!this.ctx) return;
        const start = now + s.t + tap.delay;
        const osc = this.ctx.createOscillator();
        const lp = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(s.f1, start);
        osc.frequency.exponentialRampToValueAtTime(s.f2, start + s.d * 0.45);
        osc.frequency.exponentialRampToValueAtTime(s.f1 * 0.85, start + s.d);

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, start);

        this.applyCleanEnvelope(g.gain, start, 0.085 * tap.gainScale, 0.025, s.d);

        osc.connect(lp);
        lp.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + s.d + 0.04);
        this.bindCleanup(osc, [lp, g]);
      });
    }
  }

  /** Eerie, haunting clean distant baby cry with vocal vibrato & hallway echo (ZERO static!) */
  public playBabyCry(x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 3.2);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(3.0);

    // Three plaintive sobbing wails ("waaaah... waaah... whimper...")
    const cries = [
      { t: 0.0, fStart: 540, fPeak: 790, fEnd: 465, d: 0.68, vol: 0.115 },
      { t: 0.86, fStart: 575, fPeak: 845, fEnd: 440, d: 0.78, vol: 0.125 },
      { t: 1.82, fStart: 510, fPeak: 660, fEnd: 385, d: 0.56, vol: 0.088 },
    ];

    const taps = [
      { delay: 0, gainScale: 1.0, cutoff: 1950 },
      { delay: 0.34, gainScale: 0.34, cutoff: 1280 },
    ];

    for (const tap of taps) {
      for (const c of cries) {
        const start = now + c.t + tap.delay;
        const osc = this.ctx.createOscillator();
        const harmonic = this.ctx.createOscillator();
        const vib = this.ctx.createOscillator();
        const vibGain = this.ctx.createGain();
        const formant = this.ctx.createBiquadFilter();
        const lp = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        const hg = this.ctx.createGain();

        // Fundamental vocal cry pitch contour (rises on inhale-wail, droops plaintively)
        osc.type = 'sine';
        osc.frequency.setValueAtTime(c.fStart, start);
        osc.frequency.exponentialRampToValueAtTime(c.fPeak, start + c.d * 0.24);
        osc.frequency.exponentialRampToValueAtTime(c.fEnd, start + c.d);

        // Soft nasal vocal formant overtone
        harmonic.type = 'triangle';
        harmonic.frequency.setValueAtTime(c.fStart * 1.98, start);
        harmonic.frequency.exponentialRampToValueAtTime(c.fPeak * 1.98, start + c.d * 0.24);
        harmonic.frequency.exponentialRampToValueAtTime(c.fEnd * 1.98, start + c.d);

        // Subtle crying tremolo/vibrato (~5.6Hz)
        vib.type = 'sine';
        vib.frequency.setValueAtTime(5.6, start);
        vibGain.gain.setValueAtTime(16, start);
        vib.connect(vibGain);
        vibGain.connect(osc.frequency);
        vibGain.connect(harmonic.frequency);

        formant.type = 'peaking';
        formant.frequency.setValueAtTime(1180, start);
        formant.Q.value = 2.2;
        formant.gain.value = 4.5;

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(tap.cutoff, start);
        lp.Q.value = 0.707;

        hg.gain.setValueAtTime(0.28, start);
        this.applyCleanEnvelope(g.gain, start, c.vol * tap.gainScale, 0.085, c.d);

        osc.connect(formant);
        harmonic.connect(hg);
        hg.connect(formant);
        formant.connect(lp);
        lp.connect(g);
        g.connect(dest);

        osc.start(start);
        harmonic.start(start);
        vib.start(start);
        const stopAt = start + c.d + 0.05;
        osc.stop(stopAt);
        harmonic.stop(stopAt);
        vib.stop(stopAt);
        this.bindCleanup(osc, [harmonic, vib, vibGain, formant, lp, g, hg]);
      }
    }
  }

  /** Clean high-voltage Shrine electric shock arc + 2s crackle hum (ZERO speaker clipping!) */
  public playElectricShock(x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 2.2);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(2.0);

    // 1. High-voltage 120Hz + 240Hz alternating electric hum pulsing over ~1.8s
    [120, 240].forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.92, now + 1.75);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now);
      this.applyCleanEnvelope(g.gain, now, idx === 0 ? 0.14 : 0.085, 0.02, 1.8);
      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 1.88);
      this.bindCleanup(osc, [lp, g]);
    });

    // 2. Crisp arcing plasma snaps (5 rapid clean filtered bursts — no harsh white-noise hiss!)
    const snapOffsets = [0.0, 0.14, 0.36, 0.72, 1.18];
    snapOffsets.forEach((off, idx) => {
      if (!this.ctx) return;
      const t = now + off;
      const dur = idx === 0 ? 0.24 : 0.15;
      const zap = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      zap.type = 'triangle';
      zap.frequency.setValueAtTime(1650 - idx * 140, t);
      zap.frequency.exponentialRampToValueAtTime(280, t + dur);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3400, t);
      this.applyCleanEnvelope(g.gain, t, idx === 0 ? 0.18 : 0.11, 0.008, dur);
      zap.connect(lp);
      lp.connect(g);
      g.connect(dest);
      zap.start(t);
      zap.stop(t + dur + 0.04);
      this.bindCleanup(zap, [lp, g]);

      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2400 - idx * 180, t);
        bp.Q.value = 2.4;
        const ng = this.ctx.createGain();
        this.applyCleanEnvelope(ng.gain, t, idx === 0 ? 0.16 : 0.1, 0.008, dur * 0.85);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(dest);
        src.start(t, 0.12 + idx * 0.18, dur + 0.03);
        this.bindCleanup(src, [bp, ng]);
      }
    });
  }

  /** Creepy nocturnal Owl squeak-screech + hollow haunted hoot undertone (ZERO static!) */
  public playOwlSqueak(isAlert: boolean, x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 2.2);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.9);

    // 1. Eerie Barn-Owl raspy high squeak-shriek (faster & sharper when spotting a survivor!)
    const chirps = isAlert
      ? [
          { t: 0.0, f0: 1380, fPeak: 1960, fEnd: 1120, d: 0.42, vol: 0.145 },
          { t: 0.46, f0: 1520, fPeak: 2120, fEnd: 980, d: 0.56, vol: 0.155 },
        ]
      : [
          { t: 0.0, f0: 1180, fPeak: 1560, fEnd: 940, d: 0.34, vol: 0.095 },
          { t: 0.42, f0: 980, fPeak: 1220, fEnd: 740, d: 0.44, vol: 0.085 },
        ];

    const taps = [
      { delay: 0, scale: 1.0, cut: 2700 },
      { delay: 0.28, scale: 0.32, cut: 1550 },
    ];

    for (const tap of taps) {
      for (const ch of chirps) {
        const start = now + ch.t + tap.delay;
        const osc = this.ctx.createOscillator();
        const vib = this.ctx.createOscillator();
        const vibG = this.ctx.createGain();
        const bp = this.ctx.createBiquadFilter();
        const lp = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(ch.f0, start);
        osc.frequency.exponentialRampToValueAtTime(ch.fPeak, start + ch.d * 0.28);
        osc.frequency.exponentialRampToValueAtTime(ch.fEnd, start + ch.d);

        // Rapid owl warble vibrato (~24Hz) for authentic haunting raspy owl squeak!
        vib.type = 'sine';
        vib.frequency.setValueAtTime(isAlert ? 28 : 21, start);
        vibG.gain.setValueAtTime(isAlert ? 68 : 42, start);
        vib.connect(vibG);
        vibG.connect(osc.frequency);

        bp.type = 'peaking';
        bp.frequency.setValueAtTime(1650, start);
        bp.Q.value = 1.8;
        bp.gain.value = 4.0;

        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(tap.cut, start);
        lp.Q.value = 0.707;

        this.applyCleanEnvelope(g.gain, start, ch.vol * tap.scale, 0.028, ch.d);

        osc.connect(bp);
        bp.connect(lp);
        lp.connect(g);
        g.connect(dest);

        osc.start(start);
        vib.start(start);
        const end = start + ch.d + 0.04;
        osc.stop(end);
        vib.stop(end);
        this.bindCleanup(osc, [vib, vibG, bp, lp, g]);
      }
    }

    // 2. Soft hollow nocturnal owl hoot resonance underneath
    const hoot = this.ctx.createOscillator();
    const hg = this.ctx.createGain();
    hoot.type = 'sine';
    hoot.frequency.setValueAtTime(415, now + 0.12);
    hoot.frequency.exponentialRampToValueAtTime(348, now + 0.82);
    this.applyCleanEnvelope(hg.gain, now + 0.12, isAlert ? 0.11 : 0.075, 0.08, 0.72);
    hoot.connect(hg);
    hg.connect(dest);
    hoot.start(now + 0.12);
    hoot.stop(now + 0.88);
    this.bindCleanup(hoot, [hg]);
  }

  /** Creepy indoor Bat echolocation squeak bursts (clean filtered FM chirps — ZERO static!) */
  public playBatSqueak(isAlert: boolean, x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 1.5);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.3);

    const squeaks = isAlert
      ? [
          { t: 0.0, f0: 2750, f1: 1520, d: 0.11, vol: 0.135 },
          { t: 0.13, f0: 3050, f1: 1680, d: 0.12, vol: 0.145 },
          { t: 0.27, f0: 2880, f1: 1440, d: 0.13, vol: 0.14 },
          { t: 0.43, f0: 3180, f1: 1580, d: 0.16, vol: 0.15 },
        ]
      : [
          { t: 0.0, f0: 2450, f1: 1480, d: 0.095, vol: 0.088 },
          { t: 0.14, f0: 2680, f1: 1560, d: 0.105, vol: 0.095 },
          { t: 0.30, f0: 2320, f1: 1380, d: 0.11, vol: 0.082 },
        ];

    for (const s of squeaks) {
      const start = now + s.t;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(s.f0, start);
      osc.frequency.exponentialRampToValueAtTime(s.f1, start + s.d);

      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3600, start);
      lp.Q.value = 0.707;

      this.applyCleanEnvelope(g.gain, start, s.vol, 0.012, s.d);

      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);

      osc.start(start);
      osc.stop(start + s.d + 0.03);
      this.bindCleanup(osc, [lp, g]);
    }
  }

  /** Clean, realistic liquid swimming stroke swish + soft water bubbles (ZERO static!) */
  public playSwimStroke(isEntity = false, x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.55);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.42);

    // 1. Soft low-passed liquid sweep (water parting cleanly under stroke — strictly < 780Hz, zero static hiss!)
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isEntity ? 340 : 460, now);
      bp.frequency.exponentialRampToValueAtTime(isEntity ? 680 : 760, now + 0.14);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.34);
      bp.Q.value = 1.25;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(860, now);
      const ng = this.ctx.createGain();
      this.applyCleanEnvelope(ng.gain, now, isEntity ? 0.15 : 0.11, 0.055, 0.34);
      src.connect(bp);
      bp.connect(lp);
      lp.connect(ng);
      ng.connect(dest);
      src.start(now, 0.1 + Math.random() * 0.9, 0.38);
      this.bindCleanup(src, [bp, lp, ng]);
    }

    // 2. Gentle hollow water bubble-plop resonance
    const bub = this.ctx.createOscillator();
    const bg = this.ctx.createGain();
    bub.type = 'sine';
    const baseF = isEntity ? 145 : 210 + Math.random() * 55;
    bub.frequency.setValueAtTime(baseF, now + 0.03);
    bub.frequency.exponentialRampToValueAtTime(baseF * 1.55, now + 0.15);
    this.applyCleanEnvelope(bg.gain, now + 0.03, isEntity ? 0.085 : 0.055, 0.025, 0.17);
    bub.connect(bg);
    bg.connect(dest);
    bub.start(now + 0.03);
    bub.stop(now + 0.24);
    this.bindCleanup(bub, [bg]);
  }

  /** Clean 3D water entry splash when plunging into the flowing river! */
  public playWaterPlunge(x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 0.85);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.65);

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(980, now);
      lp.frequency.exponentialRampToValueAtTime(280, now + 0.52);
      const ng = this.ctx.createGain();
      this.applyCleanEnvelope(ng.gain, now, 0.2, 0.035, 0.54);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(dest);
      src.start(now, 0.15 + Math.random() * 0.7, 0.58);
      this.bindCleanup(src, [lp, ng]);
    }

    // Dual rising liquid plunge bloop tones
    [165, 255].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.75, t + 0.18);
      this.applyCleanEnvelope(g.gain, t, 0.1 - idx * 0.02, 0.02, 0.22);
      osc.connect(g);
      g.connect(dest);
      osc.start(t);
      osc.stop(t + 0.26);
      this.bindCleanup(osc, [g]);
    });
  }

  public playJumpscare(): void {
    this.init();

    // Play decoded horror scream with clean headroom (zero clipping into static!)
    if (!this.settings.muted && this.ctx && this.sfxGain && this.jumpscareBuffer) {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.jumpscareBuffer;
      const g = this.ctx.createGain();
      const targetVol = isMobileAudioDevice() ? 0.82 : 0.88;
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(targetVol, now + 0.015);
      src.connect(g);
      g.connect(this.sfxGain);
      src.start(now);
      this.bindCleanup(src, [g]);
    } else if (!this.settings.muted && typeof Audio !== 'undefined') {
      try {
        if (!this.jumpscareAudio) {
          this.jumpscareAudio = new Audio('/audio/jumpscare.mp3');
        }
        this.jumpscareAudio.currentTime = 0;
        this.jumpscareAudio.volume = Math.min(0.85, this.settings.masterVolume * this.settings.sfxVolume);
        void this.jumpscareAudio.play();
      } catch {
        // Fallback below
      }
    }

    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.8);

    // Clean warm impact thud layered beneath the scream (safe above speaker rumble floor!)
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(66, now + 0.5);
    this.applyCleanEnvelope(subGain.gain, now, 0.34, 0.015, 0.6);
    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.66);
    this.bindCleanup(sub, [subGain]);
  }

  public playEscaped(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.2);

    [261.63, 329.63, 392.0, 523.25].forEach((f, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.08;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      this.applyCleanEnvelope(gain.gain, t, 0.14, 0.02, 1.0);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + 1.06);
      this.bindCleanup(osc, [gain]);
    });
  }

  /** Bespoke clean audio cues for each of the 4 Survivor Role Skills */
  public playSkillSound(kind: 'heal' | 'decode' | 'stun' | 'speed', x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 1.4);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.3);

    if (kind === 'heal') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.075;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        this.applyCleanEnvelope(g.gain, t, 0.16, 0.04, 0.9);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.96);
        this.bindCleanup(osc, [g]);
      });
    } else if (kind === 'decode') {
      [440, 659.25, 880, 1318.5].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.055;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.06, t + 0.42);
        this.applyCleanEnvelope(g.gain, t, 0.14, 0.03, 0.62);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.68);
        this.bindCleanup(osc, [g]);
      });
    } else if (kind === 'stun') {
      const sub = this.ctx.createOscillator();
      const subG = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145, now);
      sub.frequency.exponentialRampToValueAtTime(72, now + 0.42);
      this.applyCleanEnvelope(subG.gain, now, 0.28, 0.015, 0.48);
      sub.connect(subG);
      subG.connect(dest);
      sub.start(now);
      sub.stop(now + 0.54);
      this.bindCleanup(sub, [subG]);

      [587.33, 880, 1174.66].forEach((freq) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        this.applyCleanEnvelope(g.gain, now, 0.14, 0.015, 1.05);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 1.12);
        this.bindCleanup(osc, [g]);
      });
    } else if (kind === 'speed') {
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(340, now);
        bp.frequency.exponentialRampToValueAtTime(1650, now + 0.42);
        bp.Q.value = 1.6;
        const ng = this.ctx.createGain();
        this.applyCleanEnvelope(ng.gain, now, 0.16, 0.14, 0.72);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(dest);
        src.start(now, 0.1, 0.78);
        this.bindCleanup(src, [bp, ng]);
      }
      [493.88, 659.25, 987.77].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.06;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        this.applyCleanEnvelope(g.gain, t, 0.13, 0.018, 0.52);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.58);
        this.bindCleanup(osc, [g]);
      });
    }
  }

  public playHolyRepel(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.5);

    [293.66, 440.0, 587.33, 739.99].forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      this.applyCleanEnvelope(gain.gain, now, 0.16 - idx * 0.022, 0.12, 1.4);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 1.48);
      this.bindCleanup(osc, [gain]);
    });
  }

  /** Eerie clean animal/human mimic lure sound (filtered sine/triangle — ZERO harsh sawtooth buzz!) */
  public playMimicLure(kind: 'mimic_human' | 'mimic_cat' | 'mimic_dog', x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 1.0);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.95);

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (kind === 'mimic_cat') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.25);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.72);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);
    } else if (kind === 'mimic_dog') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(148, now);
      osc.frequency.exponentialRampToValueAtTime(205, now + 0.22);
      osc.frequency.exponentialRampToValueAtTime(112, now + 0.65);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(460, now);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(245, now);
      osc.frequency.exponentialRampToValueAtTime(285, now + 0.3);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.85);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(840, now);
    }

    this.applyCleanEnvelope(gain.gain, now, 0.16, 0.12, 0.86);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.92);
    this.bindCleanup(osc, [filter, gain]);
  }

  /** Sudden sharp horror string stinger (clean filtered sine/triangle — ZERO static clipping!) */
  public playJumpScareSting(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.65);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1850, now);
    lp.connect(dest);

    [466.16, 493.88, 932.33].forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.55);
      this.applyCleanEnvelope(g.gain, now, 0.11, 0.015, 0.58);
      osc.connect(g);
      g.connect(lp);
      osc.start(now);
      osc.stop(now + 0.64);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
        if (i === 2) {
          try {
            lp.disconnect();
          } catch {
            // ignore
          }
        }
      };
    });
  }

  /** Chilling clean mimic transformation wail (smooth filtered chord — ZERO raw square/sawtooth static!) */
  public playMimicReveal(x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z, 1.3);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.25);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.connect(dest);

    [210, 318, 595].forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.95, now + 0.24);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 1.05);
      this.applyCleanEnvelope(g.gain, now, 0.13, 0.025, 1.12);
      osc.connect(g);
      g.connect(lp);
      osc.start(now);
      osc.stop(now + 1.18);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
        if (i === 2) {
          try {
            lp.disconnect();
          } catch {
            // ignore
          }
        }
      };
    });
  }

  /** Urgent two-tone distress chime when a tied teammate calls for help! */
  public playHelpPing(): void {
    this.init();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.85);

    const notes = [
      { f: 740, start: 0, dur: 0.18 },
      { f: 987.77, start: 0.16, dur: 0.22 },
      { f: 740, start: 0.4, dur: 0.16 },
      { f: 1174.66, start: 0.54, dur: 0.28 },
    ];
    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, now + n.start);
      this.applyCleanEnvelope(g.gain, now + n.start, 0.2, 0.016, n.dur);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.04);
      this.bindCleanup(osc, [g]);
    }
  }
}

export const soundEngine = new SoundEngine();
