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

export class ScriptureVoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private restartTimer: number | null = null;
  private levelDecayTimer: number | null = null;
  private active = false;
  private currentVerse: BibleVerse | null = null;
  private expectedWords: string[] = [];
  private matchedCount = 0;
  private processedTokenCount = 0;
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

  public setVerse(verse: BibleVerse | null): void {
    if (this.currentVerse?.id === verse?.id) return;
    this.currentVerse = verse;
    this.expectedWords = verse ? verse.text.split(/\s+/).map(normalizeWord).filter(Boolean) : [];
    this.matchedCount = 0;
    this.processedTokenCount = 0;
    this.callbacks.onProgress(0, '', false);
  }

  /** Fallback for mobile browsers without Web Speech API (e.g. Firefox Mobile / in-app WebView) */
  public advanceWordByTap(): void {
    if (!this.currentVerse || this.expectedWords.length === 0) return;
    const nextWord = this.expectedWords[this.matchedCount] ?? '';
    this.matchedCount++;
    this.pulseMicActivity(0.85);
    this.callbacks.onProgress(this.matchedCount, nextWord, false);
    if (this.matchedCount >= this.expectedWords.length) {
      const doneId = this.currentVerse.id;
      this.matchedCount = 0;
      this.processedTokenCount = 0;
      this.callbacks.onComplete(doneId);
    }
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

      // Evaluate primary transcript + alternatives for forgiving mobile microphone matching
      const primaryParts: string[] = [];
      const altTokensAtEnd: string[] = [];

      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res?.[0]?.transcript) {
          primaryParts.push(res[0].transcript);
        }
        if (i === ev.results.length - 1 && res) {
          const altCount = Math.min(3, res.length || 1);
          for (let a = 1; a < altCount; a++) {
            const altStr = res[a]?.transcript ?? '';
            const toks = altStr.trim().split(/\s+/).map(normalizeWord).filter(Boolean);
            if (toks.length > 0) altTokensAtEnd.push(...toks.slice(-2));
          }
        }
      }

      const tokens = primaryParts
        .join(' ')
        .trim()
        .split(/\s+/)
        .map(normalizeWord)
        .filter(Boolean);

      const expected = this.expectedWords[this.matchedCount];

      if (tokens.length <= this.processedTokenCount) {
        const lastTok = tokens[tokens.length - 1] ?? '';
        const matchedViaAlt = altTokensAtEnd.includes(expected);
        if ((lastTok && lastTok === expected) || matchedViaAlt) {
          const matchedWord = matchedViaAlt ? expected : lastTok;
          this.matchedCount++;
          this.processedTokenCount = tokens.length;
          this.callbacks.onProgress(this.matchedCount, matchedWord, false);
          if (this.matchedCount >= this.expectedWords.length) {
            const doneId = this.currentVerse.id;
            this.matchedCount = 0;
            this.processedTokenCount = 0;
            this.callbacks.onComplete(doneId);
          }
        }
        return;
      }

      let mismatch = false;
      let lastWord = '';
      for (let i = this.processedTokenCount; i < tokens.length; i++) {
        const tok = tokens[i];
        lastWord = tok;
        if (this.matchedCount < this.expectedWords.length) {
          const curExpected = this.expectedWords[this.matchedCount];
          if (
            tok === curExpected ||
            (i === tokens.length - 1 && altTokensAtEnd.includes(curExpected))
          ) {
            this.matchedCount++;
            mismatch = false;
            if (this.matchedCount >= this.expectedWords.length) {
              this.processedTokenCount = i + 1;
              const doneId = this.currentVerse.id;
              this.matchedCount = 0;
              this.processedTokenCount = 0;
              this.callbacks.onProgress(this.expectedWords.length, curExpected, false);
              this.callbacks.onComplete(doneId);
              return;
            }
          } else if (
            this.matchedCount === 0 ||
            tok !== this.expectedWords[this.matchedCount - 1]
          ) {
            mismatch = true;
          }
        }
      }
      this.processedTokenCount = tokens.length;
      this.callbacks.onProgress(this.matchedCount, lastWord, mismatch);
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.active = false;
        this.callbacks.onStatusChange('denied');
      } else if (ev.error === 'audio-capture') {
        // Retry with a slight delay if another audio focus transition just completed
        this.scheduleRestart(Ctor, mobile, 500);
      }
    };

    rec.onend = () => {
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
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length / 128;
      this.callbacks.onMicLevel(Math.min(1, avg));
      this.rafId = requestAnimationFrame(tick);
    };
    tick();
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
