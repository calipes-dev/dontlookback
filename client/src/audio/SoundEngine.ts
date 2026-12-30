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

  private settings: AudioSettings = {
    masterVolume: isMobileAudioDevice() ? 1.0 : 0.8,
    musicVolume: isMobileAudioDevice() ? 0.85 : 0.65,
    sfxVolume: isMobileAudioDevice() ? 1.0 : 0.85,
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
  private activeSfxCount = 0;
  private readonly maxConcurrentSfx = 18;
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
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      // Master dynamics compressor keeps loud mobile boost punchy & clean without harsh clipping
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = isMobileAudioDevice() ? -14 : -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.16;

      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      // Pre-generate 2 seconds of white noise
      const sampleRate = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.preloadJumpscareBuffer();
      this.applySettings();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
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
    // Boost mobile gain (2.6x through master compressor) to counter tiny phone speakers & mobile mic ducking!
    const mobileBoost = isMobileAudioDevice() ? 2.6 : 1.15;
    const master = this.settings.muted ? 0 : this.settings.masterVolume * mobileBoost;
    this.masterGain.gain.setTargetAtTime(master, now, 0.05);
    this.musicGain.gain.setTargetAtTime(this.settings.musicVolume, now, 0.05);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxVolume, now, 0.05);
  }

  public updateListener(x: number, y: number, z: number, yaw: number): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
      l.forwardX.value = fx;
      l.forwardY.value = 0;
      l.forwardZ.value = fz;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  public setTension(proximity: number, isChasing: boolean): void {
    this.proximityTension = Math.max(0, Math.min(1, proximity));
    this.chaseIntensity = isChasing ? 1 : Math.max(0, this.chaseIntensity - 0.08);

    // Realistic lub-dub heartbeat whenever monster is near
    if (this.proximityTension > 0.12 && this.ctx && this.ctx.state === 'running') {
      const nowMs = performance.now();
      const intervalMs = 1150 - this.proximityTension * 720; // 1150ms -> 430ms
      if (nowMs >= this.nextHeartbeatAt) {
        this.nextHeartbeatAt = nowMs + intervalMs;
        const vol = 0.22 + this.proximityTension * 0.55;
        this.playHeartbeat(vol);
        window.setTimeout(() => this.playHeartbeat(vol * 0.72), 160);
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
    const intervalMs = mode === 'gameplay' ? 1400 : 3200;
    this.musicTimer = window.setInterval(() => this.playMusicPulse(), intervalMs);
  }

  private playMusicPulse(): void {
    if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    if (this.musicMode === 'menu' || this.musicMode === 'lobby') {
      // Deep eerie horror sub-pad + subtle dissonant chime
      const baseFreq = this.musicMode === 'menu' ? 55.0 : 61.74;
      this.playDroneTone(baseFreq, 3.6, 0.2, 'sine', 180);
      this.playDroneTone(baseFreq * 1.498, 3.4, 0.08, 'triangle', 360);
      if (Math.random() < 0.45) {
        const eerieNotes = [220, 233.08, 277.18, 311.13, 415.3];
        const note = eerieNotes[Math.floor(Math.random() * eerieNotes.length)];
        this.playDroneTone(note, 2.2, 0.05, 'sine', 900);
      }
      return;
    }

    if (this.musicMode === 'gameover') {
      this.playDroneTone(55, 3.8, 0.22, 'triangle', 220);
      this.playDroneTone(65.41, 3.8, 0.14, 'sine', 300);
      return;
    }

    if (this.musicMode === 'gameplay') {
      // Quiet moments: faint eerie carnival music-box in Amusement Park, or soft low sine atmosphere elsewhere
      if (this.chaseIntensity < 0.2 && this.proximityTension < 0.15) {
        if (this.currentTheme === 'amusement_park' && Math.random() < 0.45) {
          const carnivalNotes = [523.25, 493.88, 440.0, 392.0, 349.23, 329.63];
          const note = carnivalNotes[Math.floor(Math.random() * carnivalNotes.length)];
          this.playDroneTone(note, 1.1, 0.032, 'sine', 1600);
        } else if (Math.random() < 0.45) {
          this.playDroneTone(55.0, 2.6, 0.05, 'sine', 120);
        }
        return;
      }

      // Tension / Approach: clean deep sub-pressure + eerie bowed ghostly horror strings (NO buzzy sawtooth!)
      if (this.chaseIntensity < 0.5) {
        const subVol = 0.08 + this.proximityTension * 0.18;
        this.playDroneTone(55.0, 1.9, subVol, 'sine', 140);
        // Haunting high dissonant violin/glass harmonic swell as Entity closes in
        if (this.proximityTension > 0.22) {
          const stringVol = 0.025 + this.proximityTension * 0.055;
          this.playDroneTone(523.25, 1.7, stringVol, 'sine', 1800);
          this.playDroneTone(554.37, 1.7, stringVol * 0.78, 'triangle', 1400);
        }
        this.playHeartbeat(0.18 + this.proximityTension * 0.35);
      } else {
        // Intense Chase Music: clean deep sub-bass + shrieking horror violin dissonance + pounding heartbeat!
        this.playDroneTone(55.0, 1.5, 0.26, 'sine', 150);
        this.playDroneTone(440.0, 1.35, 0.09, 'triangle', 1900);
        this.playDroneTone(466.16, 1.35, 0.085, 'triangle', 1900); // tense minor-second horror strings
        this.playDroneTone(622.25, 0.9, 0.05, 'sine', 2400); // eerie tritone overtone
        this.playHeartbeat(0.55);
        window.setTimeout(() => this.playHeartbeat(0.45), 350);
        window.setTimeout(() => this.playHeartbeat(0.5), 700);
        window.setTimeout(() => this.playHeartbeat(0.4), 1050);
      }
    }
  }

  private playDroneTone(
    freq: number,
    duration: number,
    volume: number,
    type: OscillatorType,
    filterCutoff: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterCutoff, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + duration * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);

    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  private playHeartbeat(volume: number): void {
    if (!this.ctx || !this.musicGain) return;
    const now = this.ctx.currentTime;
    // Deep sub-thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(now);
    osc.stop(now + 0.2);

    // Upper-bass harmonic punch so heartbeat is clearly audible on phone speakers!
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(155, now);
    punch.frequency.exponentialRampToValueAtTime(68, now + 0.12);
    punchGain.gain.setValueAtTime(volume * 0.55, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    punch.connect(punchGain);
    punchGain.connect(this.musicGain);
    punch.start(now);
    punch.stop(now + 0.15);
  }

  private createDestination(x?: number, z?: number): AudioNode | null {
    if (!this.ctx || !this.sfxGain) return null;
    if (this.activeSfxCount >= this.maxConcurrentSfx) return null;
    if (x === undefined || z === undefined) {
      return this.sfxGain;
    }
    const mobile = isMobileAudioDevice();
    const panner = this.ctx.createPanner();
    // equalpower avoids HRTF 5dB attenuation on mobile phone speakers
    panner.panningModel = mobile ? 'equalpower' : 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = mobile ? 3.8 : 2.4;
    panner.maxDistance = 38;
    panner.rolloffFactor = mobile ? 1.05 : 1.35;
    panner.positionX.value = x;
    panner.positionY.value = 1.2;
    panner.positionZ.value = z;
    panner.connect(this.sfxGain);
    return panner;
  }

  private trackVoice(durationSec: number): void {
    this.activeSfxCount++;
    window.setTimeout(() => {
      this.activeSfxCount = Math.max(0, this.activeSfxCount - 1);
    }, durationSec * 1000 + 50);
  }

  public playFootstep(surface: SurfaceType, isRunning: boolean, x?: number, z?: number): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;

    const now = this.ctx.currentTime;
    const vol = isRunning ? 0.34 : 0.16;
    this.trackVoice(0.15);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (surface === 'water') {
      filter.type = 'bandpass';
      filter.frequency.value = 1550 + Math.random() * 350;
      filter.Q.value = 1.4;
    } else if (surface === 'mud') {
      filter.type = 'bandpass';
      filter.frequency.value = 480 + Math.random() * 140;
      filter.Q.value = 2.8;
    } else if (surface === 'grass') {
      filter.type = 'lowpass';
      filter.frequency.value = 920 + Math.random() * 200;
    } else if (surface === 'tile') {
      filter.type = 'bandpass';
      filter.frequency.value = 1400 + Math.random() * 300;
      filter.Q.value = 2.5;
    } else if (surface === 'metal') {
      filter.type = 'bandpass';
      filter.frequency.value = 2200 + Math.random() * 400;
      filter.Q.value = 6.0;
    } else if (surface === 'wood') {
      filter.type = 'lowpass';
      filter.frequency.value = 550 + Math.random() * 150;
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 750 + Math.random() * 150;
    }

    const adjVol = surface === 'grass' ? vol * 0.55 : surface === 'water' || surface === 'mud' ? vol * 1.15 : vol;
    const dur = surface === 'water' ? 0.19 : surface === 'mud' ? 0.17 : 0.11;
    gain.gain.setValueAtTime(adjVol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now, Math.random() * 0.5, 0.12);
  }

  public playCreatureStep(x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.28);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.22);

    gain.gain.setValueAtTime(0.75, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.26);

    // Mid-low thud layer so monster footsteps cut clearly through mobile speakers
    const mid = this.ctx.createOscillator();
    const midGain = this.ctx.createGain();
    mid.type = 'sine';
    mid.frequency.setValueAtTime(195, now);
    mid.frequency.exponentialRampToValueAtTime(78, now + 0.15);
    midGain.gain.setValueAtTime(0.42, now);
    midGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    mid.connect(midGain);
    midGain.connect(dest);
    mid.start(now);
    mid.stop(now + 0.18);
  }

  public playCreatureVocal(type: 'creature_breath' | 'creature_growl' | 'creature_roar', x: number, z: number): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;

    if (type === 'creature_breath') {
      // Cold, hollow ghostly exhale / whisper rasp
      this.trackVoice(0.95);
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bodyBp = this.ctx.createBiquadFilter();
      bodyBp.type = 'bandpass';
      bodyBp.frequency.setValueAtTime(640, now);
      bodyBp.frequency.exponentialRampToValueAtTime(420, now + 0.85);
      bodyBp.Q.value = 4.2;

      const airBp = this.ctx.createBiquadFilter();
      airBp.type = 'bandpass';
      airBp.frequency.setValueAtTime(1950, now);
      airBp.Q.value = 3.5;

      const bodyGain = this.ctx.createGain();
      bodyGain.gain.setValueAtTime(0.001, now);
      bodyGain.gain.linearRampToValueAtTime(0.24, now + 0.28);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.88);

      const airGain = this.ctx.createGain();
      airGain.gain.setValueAtTime(0.001, now);
      airGain.gain.linearRampToValueAtTime(0.12, now + 0.22);
      airGain.gain.exponentialRampToValueAtTime(0.001, now + 0.82);

      src.connect(bodyBp);
      bodyBp.connect(bodyGain);
      bodyGain.connect(dest);

      src.connect(airBp);
      airBp.connect(airGain);
      airGain.connect(dest);

      src.start(now, Math.random() * 0.4, 0.92);
      return;
    }

    if (type === 'creature_growl') {
      // Chilling ghostly mourning moan + hollow throat rasp (clean spectral audio, zero buzz!)
      const dur = 1.05;
      this.trackVoice(dur + 0.35);

      // Subtle eerie hallway echo
      const delay = this.ctx.createDelay(0.6);
      delay.delayTime.value = 0.2;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.34;
      delay.connect(wet);
      wet.connect(dest);

      // Layer 1: Hollow raspy whisper-hiss swept through vocal formant bandpass
      const raspSrc = this.ctx.createBufferSource();
      raspSrc.buffer = this.noiseBuffer;
      const raspFilter = this.ctx.createBiquadFilter();
      raspFilter.type = 'bandpass';
      raspFilter.frequency.setValueAtTime(920, now);
      raspFilter.frequency.exponentialRampToValueAtTime(480, now + dur);
      raspFilter.Q.value = 5.5;
      const raspGain = this.ctx.createGain();
      raspGain.gain.setValueAtTime(0.001, now);
      raspGain.gain.linearRampToValueAtTime(0.24, now + 0.2);
      raspGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      raspSrc.connect(raspFilter);
      raspFilter.connect(raspGain);
      raspGain.connect(dest);
      raspGain.connect(delay);
      raspSrc.start(now, Math.random() * 0.5, dur + 0.05);

      // Layer 2: Detuned haunting ghostly mourning vocal formants (minor-second chill)
      [278, 294].forEach((startFreq, i) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const bp = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(startFreq, now);
        osc.frequency.exponentialRampToValueAtTime(startFreq * 0.76, now + dur);
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(620, now);
        bp.Q.value = 2.4;
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(i === 0 ? 0.16 : 0.1, now + 0.18);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(bp);
        bp.connect(g);
        g.connect(dest);
        g.connect(delay);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      });
      return;
    }

    // creature_roar: Spine-tingling spectral banshee shriek / chase wail (NO buzzing sawtooth!)
    const dur = 1.2;
    this.trackVoice(dur + 0.4);

    const delay = this.ctx.createDelay(0.6);
    delay.delayTime.value = 0.18;
    const wet = this.ctx.createGain();
    wet.gain.value = 0.38;
    delay.connect(wet);
    wet.connect(dest);

    // Layer 1: Piercing air-shriek noise sweep
    const shriekSrc = this.ctx.createBufferSource();
    shriekSrc.buffer = this.noiseBuffer;
    const shriekBp = this.ctx.createBiquadFilter();
    shriekBp.type = 'bandpass';
    shriekBp.frequency.setValueAtTime(1950, now);
    shriekBp.frequency.exponentialRampToValueAtTime(980, now + dur);
    shriekBp.Q.value = 4.0;
    const shriekGain = this.ctx.createGain();
    shriekGain.gain.setValueAtTime(0.001, now);
    shriekGain.gain.linearRampToValueAtTime(0.32, now + 0.09);
    shriekGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    shriekSrc.connect(shriekBp);
    shriekBp.connect(shriekGain);
    shriekGain.connect(dest);
    shriekGain.connect(delay);
    shriekSrc.start(now, Math.random() * 0.4, dur + 0.05);

    // Layer 2: Dissonant ghostly banshee wail harmonics
    [620, 662, 1180].forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f * 0.88, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.12, now + 0.16);
      osc.frequency.exponentialRampToValueAtTime(f * 0.64, now + dur);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(i === 2 ? 0.09 : 0.17, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g);
      g.connect(dest);
      g.connect(delay);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    });

    // Layer 3: Clean horror sub-impact swell
    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.65);
    subG.gain.setValueAtTime(0.32, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    sub.connect(subG);
    subG.connect(dest);
    sub.start(now);
    sub.stop(now + 0.72);
  }

  /** Suspenseful 5-4-3-2-1 match start countdown tick / begin horn */
  public playCountdownTick(isGo: boolean): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(isGo ? 0.65 : 0.25);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 660 : 440, now);
    if (isGo) {
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    }
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isGo ? 0.26 : 0.16, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.55 : 0.2));
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + (isGo ? 0.6 : 0.22));
  }

  /** Skill check calibration SFX (great chime / good click / loud cursed miss bell) */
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
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + i * 0.045);
        g.gain.setValueAtTime(0.22, now + i * 0.045);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.045 + 0.35);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + i * 0.045);
        osc.stop(now + i * 0.045 + 0.38);
      });
    } else if (outcome === 'good') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.16);
    } else {
      // Loud harsh cursed gong/spark explosion
      [150, 212, 311].forEach((f) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.65, now + 0.45);
        g.gain.setValueAtTime(0.26, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.52);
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
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(1950, now + 0.35);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  public playFlashlight(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.06);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1600, now);
    osc.frequency.exponentialRampToValueAtTime(600, now + 0.035);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /** Realistic multi-layered wooden door sound: metallic latch click + rusty hinge creak + wood frame thud */
  public playDoor(slam: boolean, x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.85);

    // 1. Crisp metallic door handle / latch click
    if (this.noiseBuffer) {
      const clickSrc = this.ctx.createBufferSource();
      clickSrc.buffer = this.noiseBuffer;
      const clickHp = this.ctx.createBiquadFilter();
      clickHp.type = 'bandpass';
      clickHp.frequency.setValueAtTime(2650, now);
      clickHp.Q.value = 4.5;
      const clickGain = this.ctx.createGain();
      clickGain.gain.setValueAtTime(0.32, now);
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      clickSrc.connect(clickHp);
      clickHp.connect(clickGain);
      clickGain.connect(dest);
      clickSrc.start(now, 0.1, 0.055);
    }

    if (slam) {
      // Heavy wooden slam: low body thump + sharp wood crack
      const thud = this.ctx.createOscillator();
      const thudGain = this.ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(118, now + 0.02);
      thud.frequency.exponentialRampToValueAtTime(34, now + 0.24);
      thudGain.gain.setValueAtTime(0.65, now + 0.02);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      thud.connect(thudGain);
      thudGain.connect(dest);
      thud.start(now + 0.02);
      thud.stop(now + 0.3);

      if (this.noiseBuffer) {
        const crack = this.ctx.createBufferSource();
        crack.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'lowpass';
        bp.frequency.setValueAtTime(920, now + 0.02);
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.55, now + 0.02);
        cg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        crack.connect(bp);
        bp.connect(cg);
        cg.connect(dest);
        crack.start(now + 0.02, 0.2, 0.25);
      }
      return;
    }

    // 2. Realistic stick-slip rusty wooden hinge creak (FM-modulated narrow bandpass resonances)
    const creakStart = now + 0.06;
    const creakDur = 0.58;
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const creakFilter = this.ctx.createBiquadFilter();
    const creakGain = this.ctx.createGain();

    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(310, creakStart);
    carrier.frequency.linearRampToValueAtTime(480, creakStart + 0.22);
    carrier.frequency.linearRampToValueAtTime(260, creakStart + creakDur);

    // Stick-slip chatter LFO
    mod.type = 'sine';
    mod.frequency.setValueAtTime(29, creakStart);
    mod.frequency.linearRampToValueAtTime(16, creakStart + creakDur);
    modGain.gain.setValueAtTime(95, creakStart);
    mod.connect(modGain);
    modGain.connect(carrier.frequency);

    creakFilter.type = 'bandpass';
    creakFilter.frequency.setValueAtTime(920, creakStart);
    creakFilter.Q.value = 6.5;

    creakGain.gain.setValueAtTime(0.001, creakStart);
    creakGain.gain.linearRampToValueAtTime(0.22, creakStart + 0.08);
    creakGain.gain.setValueAtTime(0.18, creakStart + 0.35);
    creakGain.gain.exponentialRampToValueAtTime(0.001, creakStart + creakDur);

    carrier.connect(creakFilter);
    creakFilter.connect(creakGain);
    creakGain.connect(dest);
    carrier.start(creakStart);
    mod.start(creakStart);
    carrier.stop(creakStart + creakDur + 0.03);
    mod.stop(creakStart + creakDur + 0.03);

    // 3. Soft wood-stop knock at end of swing
    const knock = this.ctx.createOscillator();
    const knockGain = this.ctx.createGain();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(125, creakStart + 0.48);
    knock.frequency.exponentialRampToValueAtTime(52, creakStart + 0.62);
    knockGain.gain.setValueAtTime(0.24, creakStart + 0.48);
    knockGain.gain.exponentialRampToValueAtTime(0.001, creakStart + 0.65);
    knock.connect(knockGain);
    knockGain.connect(dest);
    knock.start(creakStart + 0.48);
    knock.stop(creakStart + 0.68);
  }

  /** Realistic sheet-metal locker / cabinet clang & rattle */
  public playLocker(rattle: boolean, x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.45);

    const hits = rattle ? [0, 0.1, 0.21] : [0];
    hits.forEach((offset) => {
      if (!this.ctx) return;
      // Inharmonic metallic sheet modes
      [410, 785, 1320].forEach((freq, i) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq + Math.random() * 25, now + offset);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.88, now + offset + 0.14);
        gain.gain.setValueAtTime(0.14 / (i + 1), now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now + offset);
        osc.stop(now + offset + 0.18);
      });
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1850;
        bp.Q.value = 2.5;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.22, now + offset);
        ng.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(dest);
        src.start(now + offset, 0.3, 0.09);
      }
    });
  }

  public playPickup(isKey: boolean): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.3);

    const freqs = isKey ? [1200, 1650] : [520, 780];
    freqs.forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.06);
      gain.gain.setValueAtTime(0.2, now + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.18);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.2);
    });
  }

  public playScaryAmbient(type: string, x?: number, z?: number): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.9);

    if (type === 'distant_knock') {
      [0, 0.22, 0.44].forEach((off) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(140, now + off);
        osc.frequency.exponentialRampToValueAtTime(55, now + off + 0.09);
        gain.gain.setValueAtTime(0.16, now + off);
        gain.gain.exponentialRampToValueAtTime(0.001, now + off + 0.11);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now + off);
        osc.stop(now + off + 0.12);
      });
    } else if (type === 'whisper') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, now);
      filter.frequency.linearRampToValueAtTime(2100, now + 0.6);
      filter.Q.value = 5;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.2);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      src.start(now, 0, 0.8);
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

    // Metallic breaker switch click
    if (this.noiseBuffer) {
      const click = this.ctx.createBufferSource();
      click.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 4.0;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.28, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      click.connect(bp);
      bp.connect(cg);
      cg.connect(dest);
      click.start(now, 0.1, 0.07);
    }

    // Clean electrical transformer hum-down / hum-up
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(on ? 90 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 220 : 52, now + 0.52);
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  public playThunder(): void {
    this.init();
    if (!this.ctx || !this.noiseBuffer) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(3.2);

    // Sharp lightning crack + deep rolling thunder rumble
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, now);
    lp.frequency.exponentialRampToValueAtTime(75, now + 2.8);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.12, now + 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.8);

    src.connect(lp);
    lp.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 3.1);
  }

  /** Creepy distant echoing baby giggle / laugh in the dark hallways */
  public playBabyLaugh(x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(2.4);

    // 5 high-pitched eerie childlike giggle syllables with descending pitch & echoing tail
    const syllables = [
      { t: 0.0, f1: 780, f2: 960, d: 0.14 },
      { t: 0.19, f1: 720, f2: 880, d: 0.13 },
      { t: 0.37, f1: 680, f2: 820, d: 0.13 },
      { t: 0.56, f1: 620, f2: 750, d: 0.14 },
      { t: 0.78, f1: 540, f2: 660, d: 0.24 },
    ];

    // Echo delay feedback loop for haunting hallway reverb
    const delay = this.ctx.createDelay(1.0);
    delay.delayTime.value = 0.24;
    const fb = this.ctx.createGain();
    fb.gain.value = 0.42;
    const wet = this.ctx.createGain();
    wet.gain.value = 0.45;
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(dest);

    syllables.forEach((s) => {
      if (!this.ctx) return;
      const start = now + s.t;
      const osc = this.ctx.createOscillator();
      const formant = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(s.f1, start);
      osc.frequency.exponentialRampToValueAtTime(s.f2, start + s.d * 0.45);
      osc.frequency.exponentialRampToValueAtTime(s.f1 * 0.85, start + s.d);

      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(1650, start);
      formant.Q.value = 5.2;

      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.11, start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, start + s.d);

      osc.connect(formant);
      formant.connect(g);
      g.connect(dest);
      g.connect(delay);
      osc.start(start);
      osc.stop(start + s.d + 0.03);
    });
  }

  public playJumpscare(): void {
    this.init();

    // Play the decoded horror scream through Web Audio (works reliably on iOS/Android & gets full mobile loudness boost!)
    if (!this.settings.muted && this.ctx && this.sfxGain && this.jumpscareBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.jumpscareBuffer;
      const g = this.ctx.createGain();
      g.gain.value = isMobileAudioDevice() ? 1.45 : 1.05;
      src.connect(g);
      g.connect(this.sfxGain);
      src.start(0);
    } else if (!this.settings.muted && typeof Audio !== 'undefined') {
      try {
        if (!this.jumpscareAudio) {
          this.jumpscareAudio = new Audio('/audio/jumpscare.mp3');
        }
        this.jumpscareAudio.currentTime = 0;
        this.jumpscareAudio.volume = Math.min(1, this.settings.masterVolume * this.settings.sfxVolume);
        void this.jumpscareAudio.play();
      } catch {
        // Fallback to synthesized slam below
      }
    }

    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.6);

    // Sub-bass impact slam layered beneath the scream
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    subGain.gain.setValueAtTime(0.75, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.7);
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
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      gain.gain.setValueAtTime(0.18, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now + idx * 0.08);
      osc.stop(now + 1.15);
    });
  }

  /** Bespoke audio cues for each of the 4 Survivor Role Skills */
  public playSkillSound(kind: 'heal' | 'decode' | 'stun' | 'speed', x?: number, z?: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.4);

    if (kind === 'heal') {
      // Warm ascending emerald sanctuary angel chime
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.075;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 1.0);
      });
    } else if (kind === 'decode') {
      // Crystalline arcane glyph surge
      [440, 659.25, 880, 1318.5].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.055;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.08, t + 0.42);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.18, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.7);
      });
    } else if (kind === 'stun') {
      // Thunderous holy bell shockwave + radiant chord
      const sub = this.ctx.createOscillator();
      const subG = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(140, now);
      sub.frequency.exponentialRampToValueAtTime(38, now + 0.45);
      subG.gain.setValueAtTime(0.55, now);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      sub.connect(subG);
      subG.connect(dest);
      sub.start(now);
      sub.stop(now + 0.55);

      [587.33, 880, 1174.66].forEach((freq) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.24, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 1.2);
      });
    } else if (kind === 'speed') {
      // Kinetic golden wind-whoosh sweep + uplifting chime
      if (this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(350, now);
        bp.frequency.exponentialRampToValueAtTime(2200, now + 0.45);
        bp.Q.value = 2.2;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.32, now + 0.14);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
        src.connect(bp);
        bp.connect(ng);
        ng.connect(dest);
        src.start(now, 0, 0.8);
      }
      [493.88, 659.25, 987.77].forEach((freq, i) => {
        if (!this.ctx) return;
        const t = now + i * 0.06;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.16, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
        osc.connect(g);
        g.connect(dest);
        osc.start(t);
        osc.stop(t + 0.6);
      });
    }
  }

  public playHolyRepel(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.6);

    // Radiant major chord swell + monster shriek fade
    [293.66, 440.0, 587.33, 739.99].forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22 - idx * 0.03, now + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 1.5);
    });
  }

  /** Eerie distorted animal/human mimic lure sound */
  public playMimicLure(kind: 'mimic_human' | 'mimic_cat' | 'mimic_dog', x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.0);

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (kind === 'mimic_cat') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(790, now + 0.25);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.72);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1150, now);
      filter.Q.value = 3.5;
    } else if (kind === 'mimic_dog') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.22);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.65);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(480, now);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(245, now);
      osc.frequency.exponentialRampToValueAtTime(285, now + 0.3);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.85);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(760, now);
      filter.Q.value = 4.2;
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.88);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.92);
  }

  /** Sudden sharp horror stinger for ambient jump scares */
  public playJumpScareSting(): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination();
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(0.65);

    [466.16, 493.88, 932.33].forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.86, now + 0.55);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.62);
    });
  }

  /** Bone-chilling mimic transformation screech */
  public playMimicReveal(x: number, z: number): void {
    this.init();
    if (!this.ctx) return;
    const dest = this.createDestination(x, z);
    if (!dest) return;
    const now = this.ctx.currentTime;
    this.trackVoice(1.3);

    [180, 315, 590].forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = i === 0 ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 2.25, now + 0.24);
      osc.frequency.exponentialRampToValueAtTime(f * 0.65, now + 1.1);
      g.gain.setValueAtTime(0.26, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 1.2);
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
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.f, now + n.start);
      g.gain.setValueAtTime(0.001, now + n.start);
      g.gain.linearRampToValueAtTime(0.32, now + n.start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  }
}

export const soundEngine = new SoundEngine();
