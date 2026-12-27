import { BibleVerse, normalizeWord } from '@shared/bibleVerses';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface ScriptureCallbacks {
  onProgress: (matchedCount: number, lastHeard: string, mismatch: boolean) => void;
  onComplete: (verseId: string) => void;
  onMicLevel: (level: number) => void;
  onStatusChange: (status: 'off' | 'listening' | 'denied' | 'unsupported') => void;
}

export class ScriptureVoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private active = false;
  private currentVerse: BibleVerse | null = null;
  private expectedWords: string[] = [];
  private matchedCount = 0;
  private processedTokenCount = 0;
  private callbacks: ScriptureCallbacks;

  constructor(callbacks: ScriptureCallbacks) {
    this.callbacks = callbacks;
  }

  public isSupported(): boolean {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  public setVerse(verse: BibleVerse | null): void {
    if (this.currentVerse?.id === verse?.id) return;
    this.currentVerse = verse;
    this.expectedWords = verse ? verse.text.split(/\s+/).map(normalizeWord).filter(Boolean) : [];
    this.matchedCount = 0;
    this.processedTokenCount = 0;
    this.callbacks.onProgress(0, '', false);
  }

  public async start(): Promise<void> {
    if (this.active) return;
    if (!this.isSupported()) {
      this.callbacks.onStatusChange('unsupported');
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.setupVolumeMeter(this.stream);
    } catch {
      this.callbacks.onStatusChange('denied');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      this.callbacks.onStatusChange('unsupported');
      return;
    }

    this.active = true;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      if (!this.currentVerse || this.expectedWords.length === 0) return;

      // Build full transcript of current session
      let full = '';
      for (let i = 0; i < ev.results.length; i++) {
        full += ' ' + ev.results[i][0].transcript;
      }
      const tokens = full
        .trim()
        .split(/\s+/)
        .map(normalizeWord)
        .filter(Boolean);

      if (tokens.length <= this.processedTokenCount) {
        // Re-check latest token in case interim refined it
        const lastTok = tokens[tokens.length - 1] ?? '';
        if (lastTok && lastTok === this.expectedWords[this.matchedCount]) {
          this.matchedCount++;
          this.processedTokenCount = tokens.length;
          this.callbacks.onProgress(this.matchedCount, lastTok, false);
          if (this.matchedCount >= this.expectedWords.length) {
            const doneId = this.currentVerse.id;
            this.matchedCount = 0;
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
          if (tok === this.expectedWords[this.matchedCount]) {
            this.matchedCount++;
            mismatch = false;
            if (this.matchedCount >= this.expectedWords.length) {
              this.processedTokenCount = i + 1;
              const doneId = this.currentVerse.id;
              this.matchedCount = 0;
              this.callbacks.onProgress(this.expectedWords.length, tok, false);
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
      }
    };

    rec.onend = () => {
      this.processedTokenCount = 0;
      if (this.active) {
        try {
          rec.start();
        } catch {
          // ignore restart race
        }
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      this.callbacks.onStatusChange('listening');
    } catch {
      this.callbacks.onStatusChange('off');
    }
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
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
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
