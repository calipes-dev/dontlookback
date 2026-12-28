import { BibleVerse, normalizeWord } from '@shared/bibleVerses';

interface SpeechRecognitionAltLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [altIndex: number]: SpeechRecognitionAltLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onsoundend?: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export interface ScriptureCallbacks {
  onProgress: (matchedCount: number, lastHeard: string, mismatch: boolean) => void;
  onComplete: (verseId: string) => void;
  onMicLevel: (level: number) => void;
  onStatusChange: (status: 'off' | 'listening' | 'denied' | 'unsupported') => void;
}

const isMobileSpeechEnv = (): boolean => {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  );
};

const COMMON_HOMOPHONES: Record<string, string[]> = {
  the: ['thee', 'da', 'de'],
  thee: ['the', 'see', 'tea'],
  thy: ['die', 'my', 'thigh', 'tie'],
  thou: ['now', 'how', 'though'],
  whom: ['who', 'home', 'room', 'womb'],
  shall: ['shell', 'show', 'shalt'],
  lord: ['word', 'laud', 'board'],
  fear: ['here', 'hear', 'for', 'near'],
  no: ['know', 'now'],
  rod: ['road', 'rot', 'red'],
  staff: ['stuff', 'staph'],
  dread: ['dead', 'red', 'bread'],
  walk: ['work', 'woke'],
  through: ['threw', 'true', 'to'],
  valley: ['vally', 'rally', 'alley'],
  shadow: ['shadows', 'shallow'],
  death: ['deaf', 'debt', 'desk'],
  evil: ['eagles', 'even', 'able'],
  with: ['width', 'will'],
  art: ['are', 'heart'],
  me: ['my', 'be'],
  light: ['like', 'night', 'right'],
  my: ['by', 'might'],
  i: ['eye', 'aye', 'hi'],
  in: ['and', 'on'],
  of: ['off', 'have'],
  unto: ['into', 'onto', 'to'],
  ye: ['he', 'you', 'yeah'],
};

function wordsMatch(heard: string, expected: string): boolean {
  if (!heard || !expected) return false;
  if (heard === expected) return true;
  const alts = COMMON_HOMOPHONES[expected];
  if (alts && alts.includes(heard)) return true;
  // Forgiving plural / 1-char typo tolerance for longer words (>= 5 chars)
  if (expected.length >= 5) {
    if (heard === `${expected}s` || `${heard}s` === expected) return true;
    if (Math.abs(heard.length - expected.length) <= 1) {
      let diff = 0;
      const len = Math.max(heard.length, expected.length);
      for (let i = 0; i < len; i++) {
        if (heard[i] !== expected[i]) diff++;
        if (diff > 1) break;
      }
      if (diff <= 1) return true;
    }
  }
  return false;
}

export class ScriptureVoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private restartTimer: number | null = null;
  private levelDecayTimer: number | null = null;
  private active = false;
  private denied = false;
  private currentVerse: BibleVerse | null = null;
  private expectedWords: string[] = [];
  private matchedCount = 0;
  private processedTokenCount = 0;
  private lastTranscriptNorm = '';
  private callbacks: ScriptureCallbacks;

  constructor(callbacks: ScriptureCallbacks) {
    this.callbacks = callbacks;
  }

  private getSpeechCtor(): (new () => SpeechRecognitionLike) | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }

  public isSupported(): boolean {
    return Boolean(this.getSpeechCtor());
  }

  public isActive(): boolean {
    return this.active;
  }

  public isDenied(): boolean {
    return this.denied;
  }

  public setVerse(verse: BibleVerse | null): void {
    if (this.currentVerse?.id === verse?.id) return;
    this.currentVerse = verse;
    this.expectedWords = verse ? verse.text.split(/\s+/).map(normalizeWord).filter(Boolean) : [];
    this.matchedCount = 0;
    this.processedTokenCount = 0;
    this.lastTranscriptNorm = '';
    this.callbacks.onProgress(0, '', false);
  }

  public toggle(): void {
    if (this.active) {
      this.stop();
    } else {
      this.start();
    }
  }

  /**
   * Synchronous user-gesture-safe start!
   * - On Mobile (Android Chrome & iOS Safari): SKIPS getUserMedia so SpeechRecognition gets
   *   100% exclusive access to the phone hardware mic (and keeps speaker volume at full Media level!).
   * - Uses continuous=false on mobile with clean 260ms auto-restart so sessions never freeze.
   */
  public start(): void {
    if (this.active) return;

    const Ctor = this.getSpeechCtor();
    if (!Ctor) {
      this.callbacks.onStatusChange('unsupported');
      return;
    }

    this.active = true;
    const mobile = isMobileSpeechEnv();

    // Start speech recognition SYNCHRONOUSLY inside user gesture (critical for iOS Safari & Android Chrome!)
    this.launchRecognition(Ctor, mobile);

    // Desktop-only optional volume meter (never hold getUserMedia open on mobile!)
    if (!mobile && navigator.mediaDevices?.getUserMedia && !this.stream) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (!this.active) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          this.stream = stream;
          this.setupVolumeMeter(stream);
        })
        .catch(() => {
          // SpeechRecognition can still operate independently even if meter stream fails
        });
    }
  }

  private launchRecognition(Ctor: new () => SpeechRecognitionLike, mobile: boolean): void {
    if (!this.active) return;
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const rec = new Ctor();
    // Android Chrome & iOS Safari handle continuous=false + clean delayed restart far more reliably!
    rec.continuous = !mobile;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.lang = 'en-US';

    rec.onsoundstart = () => this.pulseMicActivity(0.45);
    rec.onspeechstart = () => this.pulseMicActivity(0.8);
    rec.onsoundend = () => this.callbacks.onMicLevel(0.08);

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      this.pulseMicActivity(0.9);
      if (!this.currentVerse || this.expectedWords.length === 0) return;

      // Collect primary transcript tokens AND all alternative tokens from the latest results
      // (Handles Android Chrome & iOS Safari interim transcript rewrites cleanly without ever skipping words!)
      const primaryParts: string[] = [];
      const recentAltTokens: string[] = [];

      const startIdx = Math.max(0, ev.resultIndex);
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res?.[0]?.transcript) {
          primaryParts.push(res[0].transcript);
        }
        if (i >= startIdx && res) {
          const altCount = Math.min(3, res.length || 1);
          for (let a = 1; a < altCount; a++) {
            const altStr = res[a]?.transcript ?? '';
            const toks = altStr.trim().split(/\s+/).map(normalizeWord).filter(Boolean);
            if (toks.length > 0) recentAltTokens.push(...toks);
          }
        }
      }

      const fullTokens = primaryParts
        .join(' ')
        .trim()
        .split(/\s+/)
        .map(normalizeWord)
        .filter(Boolean);

      if (fullTokens.length === 0) return;

      const joinedNorm = fullTokens.join(' ');
      if (joinedNorm === this.lastTranscriptNorm) return;
      this.lastTranscriptNorm = joinedNorm;

      // Reset token cursor if browser rewrote a shorter interim transcript
      if (fullTokens.length < this.processedTokenCount) {
        this.processedTokenCount = Math.max(0, fullTokens.length - 2);
      }

      // Scan ONLY newly spoken words (plus last interim word in case speech recognition refined it)
      // so repeated words in a verse can never falsely match earlier speech!
      const scanStart = Math.max(0, this.processedTokenCount - 1);
      let advanced = false;
      for (let idx = scanStart; idx < fullTokens.length; idx++) {
        if (this.matchedCount >= this.expectedWords.length) break;
        const tok = fullTokens[idx];
        const curExpected = this.expectedWords[this.matchedCount];
        if (wordsMatch(tok, curExpected)) {
          this.matchedCount++;
          this.processedTokenCount = idx + 1;
          advanced = true;
        }
      }
      if (!advanced) {
        this.processedTokenCount = fullTokens.length;
      }

      // Also check recognition alternatives for the current expected word
      if (this.matchedCount < this.expectedWords.length && recentAltTokens.length > 0) {
        const curExpected = this.expectedWords[this.matchedCount];
        if (recentAltTokens.some((alt) => wordsMatch(alt, curExpected))) {
          this.matchedCount++;
          this.processedTokenCount = fullTokens.length;
          advanced = true;
        }
      }

      const lastWord = fullTokens[fullTokens.length - 1] ?? '';
      if (this.matchedCount >= this.expectedWords.length) {
        const doneId = this.currentVerse.id;
        this.matchedCount = 0;
        this.processedTokenCount = 0;
        this.lastTranscriptNorm = '';
        this.callbacks.onProgress(this.expectedWords.length, lastWord, false);
        this.callbacks.onComplete(doneId);
        return;
      }

      this.callbacks.onProgress(this.matchedCount, lastWord, !advanced);
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.active = false;
        this.denied = true;
        this.callbacks.onStatusChange('denied');
      } else if (ev.error === 'audio-capture' || ev.error === 'aborted' || ev.error === 'network') {
        // Retry with a gentle delay if another audio focus transition occurred
        this.scheduleRestart(Ctor, mobile, 650);
      }
    };

    rec.onend = () => {
      this.lastTranscriptNorm = '';
      this.processedTokenCount = 0;
      if (this.active) {
        this.scheduleRestart(Ctor, mobile, mobile ? 260 : 120);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      this.callbacks.onStatusChange('listening');
    } catch {
      this.scheduleRestart(Ctor, mobile, 350);
    }
  }

  private scheduleRestart(
    Ctor: new () => SpeechRecognitionLike,
    mobile: boolean,
    delayMs: number
  ): void {
    if (!this.active) return;
    if (this.restartTimer !== null) window.clearTimeout(this.restartTimer);
    this.restartTimer = window.setTimeout(() => {
      this.restartTimer = null;
      if (!this.active) return;
      // On mobile, creating a fresh SpeechRecognition instance prevents stuck sessions after silence
      if (mobile) {
        this.launchRecognition(Ctor, true);
      } else {
        try {
          this.recognition?.start();
        } catch {
          this.launchRecognition(Ctor, false);
        }
      }
    }, delayMs);
  }

  private pulseMicActivity(level: number): void {
    this.callbacks.onMicLevel(level);
    if (this.levelDecayTimer !== null) window.clearTimeout(this.levelDecayTimer);
    this.levelDecayTimer = window.setTimeout(() => {
      if (this.active && !this.analyser) {
        this.callbacks.onMicLevel(0.12);
      }
    }, 320);
  }

  private setupVolumeMeter(stream: MediaStream): void {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const src = this.audioCtx.createMediaStreamSource(stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    src.connect(this.analyser);

    const data = new Uint8Array(this.analyser.frequencyBinCount);
    let lastEmit = 0;
    let lastAvg = -1;
    const tick = (now: number) => {
      if (!this.analyser) return;
      if (now - lastEmit >= 140) {
        lastEmit = now;
        this.analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = Math.min(1, sum / data.length / 128);
        if (Math.abs(avg - lastAvg) > 0.05) {
          lastAvg = avg;
          this.callbacks.onMicLevel(avg);
        }
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    this.active = false;
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.levelDecayTimer !== null) {
      window.clearTimeout(this.levelDecayTimer);
      this.levelDecayTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
      this.recognition?.abort?.();
      this.recognition?.stop();
    } catch {
      // ignore
    }
    this.recognition = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.audioCtx?.close().catch(() => {});
    this.audioCtx = null;
    this.analyser = null;
    this.callbacks.onMicLevel(0);
    this.callbacks.onStatusChange('off');
  }
}
