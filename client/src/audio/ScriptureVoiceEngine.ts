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

/**
 * Rich phonetic alias table for scripture words (handles fast speech, phone mics,
 * background horror audio, and global/Philippine English accent transcriptions).
 */
const COMMON_HOMOPHONES: Record<string, string[]> = {
  a: ['uh', 'ah', 'eh', 'ay', 'the', 'i', 'at', 'of'],
  am: ['im', 'um', 'em', 'an', 'and', 'ham', 'arm', 'aim', 'm', 'are'],
  and: ['an', 'in', 'end', 'hand', 'land', 'sand', 'on', 'add', 'ant', 'am', 'n'],
  arrow: ['narrow', 'hero', 'sorrow', 'borrow', 'error', 'aero', 'aro', 'arrows', 'area', 'sparrow', 'marrow'],
  art: ['are', 'heart', 'hard', 'part'],
  be: ['bee', 'me', 'we', 'b', 'the', 'by', 'pea', 'see', 'he', 'been'],
  but: ['bat', 'bot', 'put', 'cut', 'not', 'by', 'about', 'boat', 'bud', 'bit', 'that'],
  by: ['buy', 'bye', 'my', 'pie', 'bi', 'high', 'why', 'boy', 'be', 'but', 'b'],
  control: ['console', 'patrol', 'controls', 'controlled', 'cantrol', 'central', 'roll', 'troll', 'scroll', 'stroll'],
  darkest: ['darkness', 'dark', 'target', 'market', 'darkis', 'darked', 'darcus', 'dorcas', 'darks'],
  darkness: ['darkest', 'dark', 'darks', 'darcus', 'target', 'doctors', 'darknes', 'darkless'],
  day: ['they', 'say', 'way', 'pay', 'bay', 'may', 'hey', 'date', 'days', 'die', 'gray', 'play', 'today', 'de'],
  death: ['deaf', 'debt', 'desk', 'dead', 'depth', 'dad', 'that', 'date'],
  devil: ['debil', 'double', 'level', 'rebel', 'table', 'evil', 'label', 'pebble', 'devils', 'debel', 'divil', 'devel', 'bevel', 'revel'],
  dismayed: ['dismay', 'display', 'displayed', 'delayed', 'made', 'thismade', 'dismade', 'decayed', 'smade', 'stayed', 'desmay', 'dismays', 'dismiss', 'dismissed', 'dismate'],
  do: ['to', 'too', 'two', 'due', 'though', 'go', 'you', 'dont', 'does', 'did', 'du', 'dew'],
  dread: ['dead', 'red', 'bread', 'thread', 'tread', 'drake', 'dreads'],
  even: ['ivan', 'heaven', 'ever', 'evil', 'seven', 'event', 'if', 'evel'],
  evil: ['eagles', 'even', 'able', 'eagle', 'people', 'label', 'table', 'level', 'devil', 'evils', 'evel', 'ibel', 'ebel', 'ibol', 'ival', 'oval', 'civil'],
  fear: ['here', 'hear', 'for', 'near', 'peer', 'pier', 'beer', 'fair', 'feel', 'fill', 'fire', 'fur', 'dear', 'gear', 'tear', 'year', 'clear', 'pure', 'pair', 'bear', 'fer', 'fier', 'fears'],
  flee: ['free', 'flea', 'please', 'play', 'fly', 'fee', 'three', 'tree', 'knee', 'see', 'bleed', 'flees', 'fled', 'pree', 'flie', 'fle', 'glee', 'plea'],
  flies: ['fly', 'fries', 'price', 'plays', 'place', 'lies', 'eyes', 'lights', 'flash', 'flesh', 'plies', 'slice', 'twice', 'rise', 'flight', 'flags', 'flays'],
  for: ['four', 'far', 'or', 'from', 'pour', 'poor', 'floor', 'before', 'more', 'war', 'fur', 'fo'],
  from: ['form', 'for', 'front', 'prom', 'drum', 'plum', 'rum', 'arm', 'farm', 'frame', 'frum', 'fom', 'ram', 'some'],
  gave: ['give', 'cave', 'game', 'gay', 'save', 'wave', 'grave', 'pave', 'have', 'gate', 'get', 'gib'],
  god: ['got', 'good', 'guard', 'rod', 'odd', 'cod', 'dog', 'gad', 'gods', 'gold', 'guide', 'lord'],
  has: ['as', 'have', 'had', 'us', 'is', 'was', 'house', 'hats', 'haz', 'his'],
  he: ['she', 'we', 'ye', 'hi', 'the', 'key', 'sea', 'see', 'be', 'here', 'his', 'hell', 'hes'],
  i: ['eye', 'aye', 'hi', 'my', 'a', 'ai', 'high', 'im', 'ill'],
  in: ['and', 'on', 'an', 'end', 'into', 'is', 'it', 'inn', 'him', 'n'],
  is: ['its', 'his', 'as', 'us', 'in', 'ease', 'he', 's', 'es', 'this', 'yes'],
  it: ['at', 'is', 'eat', 'if', 'in', 'hit', 'bit', 'sit', 'fit', 'yet', 'id', 'et'],
  light: ['like', 'night', 'right', 'life', 'line', 'white', 'bright', 'might', 'fight', 'sight', 'flight', 'lights', 'lit', 'bite', 'lay', 'late'],
  lord: ['word', 'laud', 'board', 'load', 'loud', 'road', 'lordy', 'lords', 'lorde', 'law', 'low', 'sword', 'cord', 'ford', 'rod', 'gold', 'world', 'god'],
  love: ['lab', 'laugh', 'live', 'glove', 'of', 'dove', 'above', 'lob', 'log', 'law', 'low', 'loves', 'loved', 'lub', 'lav'],
  me: ['my', 'be', 'we', 'see', 'knee', 'mi'],
  my: ['by', 'might', 'me', 'i', 'may', 'mine', 'hi', 'buy', 'eye'],
  night: ['knight', 'light', 'right', 'nice', 'nine', 'might', 'bite', 'fight', 'sight', 'white', 'height', 'not', 'nights'],
  no: ['know', 'now', 'not', 'oh', 'go', 'so', 'low', 'new', 'nor'],
  nor: ['no', 'or', 'more', 'door', 'for', 'north', 'knorr', 'nur', 'not', 'near', 'now'],
  not: ['knot', 'nut', 'hot', 'lot', 'got', 'no', 'now', 'dot', 'pot', 'but', 'that', 'dont', 'naught'],
  of: ['off', 'have', 'up', 'a', 'if', 'love', 'all', 'or', 'on', 'uh'],
  overcome: ['outcome', 'overcame', 'overcomes', 'welcome', 'become', 'overcom', 'obercom', 'overdone', 'overrun'],
  power: ['flower', 'tower', 'pour', 'poor', 'hour', 'our', 'powder', 'bauer', 'paw', 'powers', 'shower', 'powered', 'pauer'],
  resist: ['racist', 'assist', 'exist', 'recess', 'list', 'rest', 'resists', 'resisted', 'receipt', 'recent', 'reset', 'release', 'insist', 'persist', 'resis'],
  rod: ['road', 'rot', 'red', 'god', 'nod'],
  salvation: ['starvation', 'celebration', 'solution', 'foundation', 'station', 'nation', 'salbasyon', 'salbasion', 'salvations', 'salvage', 'sensation', 'vacation', 'creation', 'salivation', 'servasion', 'serbation', 'salvason', 'salvasyon'],
  self: ['cell', 'sell', 'shelf', 'safe', 'save', 'shell', 'health', 'help', 'elf', 'sel', 'selfs', 'itself'],
  shadow: ['shadows', 'shallow', 'shado', 'chateau', 'saddle'],
  shall: ['shell', 'show', 'shalt', 'sal', 'sell', 'all', 'should', 'shout', 'child', 'shawl', 'shal', 'sall', 'cell', 'she'],
  shines: ['signs', 'shine', 'science', 'shining', 'lines', 'finds', 'minds', 'fines', 'spines', 'chimes', 'times', 'shins', 'shined', 'shyne'],
  spirit: ['speed', 'sprint', 'split', 'spread', 'spirits', 'spit', 'spear', 'sphere', 'pirate', 'period', 'street', 'sweet', 'spiret'],
  staff: ['stuff', 'staph', 'stop', 'step'],
  submit: ['summit', 'somemeat', 'permit', 'commit', 'admit', 'submits', 'submitted', 'sub', 'someday', 'somebody', 'subnet', 'subject', 'sapmit'],
  terror: ['error', 'tear', 'tailor', 'teller', 'terrors', 'terrible', 'terra', 'tara', 'tiror', 'taro', 'mirror', 'horror', 'tower'],
  that: ['dat', 'cat', 'hat', 'fat', 'what', 'the', 'this', 'at', 'dad', 'bad', 'dot'],
  the: ['thee', 'da', 'de', 'di', 'a', 'uh', 'to', 'they', 'that', 'this'],
  thee: ['the', 'see', 'tea', 'd', 'dee'],
  therefore: ['therefor', 'before', 'darefor', 'derfor', 'therefour', 'wherefore', 'airforce', 'effort', 'airport', 'heretofore', 'derfore'],
  thou: ['now', 'how', 'though', 'down', 'cow'],
  though: ['dough', 'do', 'go', 'so', 'low', 'toe', 'throw', 'through', 'thou', 'those', 'thought', 'show', 'no'],
  through: ['threw', 'true', 'thru', 'drew', 'two', 'too', 'to', 'do', 'crew', 'blue', 'throw', 'truth'],
  thy: ['die', 'my', 'thigh', 'tie', 'by', 'dye'],
  to: ['too', 'two', 'do', 'the', 'so', 'go', 'into', 'onto', 'tu'],
  unto: ['into', 'onto', 'to', 'undo', 'until'],
  us: ['as', 'is', 'ask', 'was', 'bus', 'plus', 'up', 'has', 'thus', 'earth', 'ours'],
  valley: ['vally', 'rally', 'alley', 'ballet', 'bally', 'barley', 'belly', 'body', 'volley', 'bali', 'vali', 'bully', 'value', 'wally'],
  walk: ['work', 'woke', 'rock', 'wall', 'talk', 'walked', 'walks', 'folk', 'lock', 'luck', 'look', 'awk'],
  whom: ['who', 'home', 'room', 'womb', 'boom', 'hum', 'him', 'from', 'zoom', 'loom', 'whoom', 'hoom', 'one'],
  will: ['well', 'wheel', 'we', 'bill', 'pill', 'fill', 'hill', 'ill', 'real', 'while', 'with'],
  with: ['width', 'will', 'win', 'we', 'which', 'wish', 'wit', 'wid', 'bit', 'fit', 'wheat', 'sweet', 'myth', 'without'],
  ye: ['he', 'you', 'yeah', 'yes'],
  you: ['u', 'your', 'youre', 'to', 'do', 'two', 'too', 'who', 'view', 'new', 'hue', 'use', 'yoo', 'yu'],
  your: ['youre', 'you', 'our', 'or', 'year', 'door', 'more', 'pure', 'yore', 'yours', 'ur'],
  yourselves: ['yourself', 'yours', 'your', 'ourselves', 'themselves', 'yourcells', 'yourcell', 'yourshelf', 'youself', 'youselves', 'yourselfs'],
};

const CONTRACTION_EXPANSIONS: Record<string, string[]> = {
  im: ['i', 'am'],
  ill: ['i', 'will'],
  youll: ['you', 'will'],
  youre: ['you', 'are'],
  dont: ['do', 'not'],
  wont: ['will', 'not'],
  cant: ['can', 'not'],
  cannot: ['can', 'not'],
  hes: ['he', 'is'],
  thats: ['that', 'is'],
  whos: ['who', 'is'],
  theres: ['there', 'is'],
};

/** Short connector/function words that SpeechRecognition frequently swallows in continuous speech */
const SHORT_SKIPPABLE_WORDS = new Set([
  'a', 'i', 'in', 'of', 'to', 'is', 'am', 'be', 'by', 'do', 'he', 'it', 'my', 'no', 'us',
  'the', 'and', 'for', 'not', 'but', 'nor', 'you', 'has', 'art', 'ye',
]);

/** Standard Wagner-Fischer Levenshtein edit distance */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

/**
 * Accent-aware phonetic consonant skeleton (handles f/p, v/b, th/d/t, l/r, s/z/sh/ch,
 * c/k/g, m/n, silent gh/h, -tion/-sion endings) so imprecise pronunciation still matches wisely
 * while unrelated words stay rejected.
 */
export function phoneticKey(raw: string): string {
  const w = normalizeWord(raw);
  if (!w) return '';

  let s = w
    .replace(/(tion|sion|cion|tial|sial)/g, 'sn')
    .replace(/ough/g, 'o')
    .replace(/igh/g, 'i')
    .replace(/ph/g, 'p')
    .replace(/wh/g, 'w')
    .replace(/^kn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/ck/g, 'k')
    .replace(/(sh|ch|zh)/g, 's')
    .replace(/th/g, 't');

  let out = '';
  const startsWithVowel = /^[aeiouy]/.test(s);
  if (startsWithVowel) out += 'V';

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    let code = '';
    if (ch === 'f' || ch === 'v' || ch === 'p' || ch === 'b') code = 'P';
    else if (ch === 't' || ch === 'd') code = 'T';
    else if (ch === 'c' || ch === 'k' || ch === 'q' || ch === 'g') code = 'K';
    else if (ch === 's' || ch === 'z' || ch === 'x' || ch === 'j') code = 'S';
    else if (ch === 'l' || ch === 'r') code = 'L';
    else if (ch === 'm' || ch === 'n') code = 'N';
    else if (ch === 'w') code = 'W';

    if (code && out[out.length - 1] !== code) {
      out += code;
    }
  }
  return out;
}

function stripSimpleSuffix(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

/**
 * Wise accent-tolerant word matcher:
 * - Accepts exact matches, homophones/accent aliases, stems, fuzzy spelling similarity,
 *   and accent-aware phonetic skeleton matches.
 * - Rejects unrelated words so players must still genuinely pronounce the scripture!
 * - `strict = true` is used for 1-word lookahead skipping to avoid accidental over-skipping.
 */
export function wordsMatch(heardRaw: string, expectedRaw: string, strict = false): boolean {
  const heard = normalizeWord(heardRaw);
  const expected = normalizeWord(expectedRaw);
  if (!heard || !expected) return false;
  if (heard === expected) return true;

  // 1. Homophone / accent alias table
  const alts = COMMON_HOMOPHONES[expected];
  if (alts && alts.includes(heard)) return true;

  // 2. Simple plural/tense stem match
  if (expected.length >= 3 && heard.length >= 3) {
    if (stripSimpleSuffix(heard) === stripSimpleSuffix(expected)) return true;
  }

  const maxLen = Math.max(heard.length, expected.length);
  const lenDiff = Math.abs(heard.length - expected.length);
  const rawDist = levenshtein(heard, expected);
  const rawSim = 1 - rawDist / maxLen;

  // 3. Raw spelling similarity (Levenshtein)
  if (expected.length >= 5) {
    if (rawSim >= (strict ? 0.62 : 0.5)) return true;
    // Shared strong prefix (e.g., "salv*" for "salvation", "dism*" for "dismayed", "dark*" for "darkest")
    if (
      !strict &&
      heard.length >= 4 &&
      (expected.startsWith(heard.slice(0, 4)) || heard.startsWith(expected.slice(0, 4)))
    ) {
      return true;
    }
    if (
      !strict &&
      heard.length >= 3 &&
      heard.slice(0, 3) === expected.slice(0, 3) &&
      rawSim >= 0.44
    ) {
      return true;
    }
  } else if (expected.length === 4) {
    if (rawDist <= 1) return true;
    if (!strict && rawDist <= 2 && heard.length >= 3 && heard[0] === expected[0]) return true;
  } else if (expected.length === 3) {
    if (rawDist <= 1 && heard.length >= 2) return true;
  }

  // 4. Accent-aware phonetic skeleton matching (for words >= 3 chars)
  if (expected.length >= 3 && heard.length >= 2) {
    const pkH = phoneticKey(heard);
    const pkE = phoneticKey(expected);

    if (pkH && pkE) {
      // Exact phonetic skeleton match (e.g., "debil"=="devil", "pree"=="flee", "salbasyon"=="salvation")
      if (pkH === pkE && pkE.length >= 2 && lenDiff <= Math.max(3, Math.ceil(expected.length * 0.6))) {
        return true;
      }

      if (!strict) {
        const pkDist = levenshtein(pkH, pkE);
        const pkMax = Math.max(pkH.length, pkE.length);

        // Allow 1 phonetic class edit on medium/long words when overall length is plausible
        if (
          pkE.length >= 3 &&
          pkH.length >= 2 &&
          pkDist <= 1 &&
          lenDiff <= Math.max(3, Math.ceil(expected.length * 0.55))
        ) {
          return true;
        }

        // Allow up to 2 phonetic edits on very long words (e.g. "salvation", "yourselves", "therefore")
        // provided at least 55% of the phonetic skeleton overlaps!
        if (
          expected.length >= 7 &&
          pkE.length >= 4 &&
          pkH.length >= 3 &&
          pkDist <= 2 &&
          1 - pkDist / pkMax >= 0.55 &&
          Math.min(heard.length, expected.length) / maxLen >= 0.5
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

/** Splits a raw transcript into normalized tokens, expanding common spoken contractions */
export function tokenizeTranscript(raw: string): string[] {
  const parts = raw
    .trim()
    .split(/[\s\-—]+/)
    .map(normalizeWord)
    .filter(Boolean);

  const out: string[] = [];
  for (const tok of parts) {
    const expanded = CONTRACTION_EXPANSIONS[tok];
    if (expanded) {
      out.push(...expanded);
    } else {
      out.push(tok);
    }
  }
  return out;
}

/**
 * Pure token-advancement helper (also testable in isolation):
 * Scans newly spoken tokens starting at `scanStart` against `expectedWords` starting at `matchedCount`.
 * Supports single-word fuzzy/phonetic matching, 2-word merge ("there for" -> "therefore"),
 * 1-word split ("selfcontrol" -> "self control"), and safe 1-word lookahead if the mic swallowed a word.
 */
export function advanceVerseTokens(
  fullTokens: string[],
  expectedWords: string[],
  startMatched: number,
  scanStart: number
): { matchedCount: number; processedTokenCount: number; advanced: boolean } {
  let matched = startMatched;
  let processed = Math.max(0, scanStart);
  let advanced = false;

  for (let idx = Math.max(0, scanStart); idx < fullTokens.length; idx++) {
    if (matched >= expectedWords.length) break;
    const tok = fullTokens[idx];
    const curExpected = expectedWords[matched];

    // 1. Direct fuzzy / phonetic match
    if (wordsMatch(tok, curExpected)) {
      matched++;
      processed = idx + 1;
      advanced = true;
      continue;
    }

    // 2. Two spoken tokens merged into one expected word ("there" + "for" -> "therefore", "this" + "made" -> "dismayed")
    if (idx + 1 < fullTokens.length) {
      const merged = tok + fullTokens[idx + 1];
      if (wordsMatch(merged, curExpected)) {
        matched++;
        idx++; // consume both spoken tokens
        processed = idx + 1;
        advanced = true;
        continue;
      }
    }

    // 3. One spoken token spanning two expected words ("selfcontrol" -> "self" + "control", "hell" -> "he" + "will")
    if (matched + 1 < expectedWords.length) {
      const combinedExpected = curExpected + expectedWords[matched + 1];
      if (
        (tok === 'hell' && curExpected === 'he' && expectedWords[matched + 1] === 'will') ||
        (tok.length >= 5 && wordsMatch(tok, combinedExpected, true))
      ) {
        matched += 2;
        processed = idx + 1;
        advanced = true;
        continue;
      }
    }

    // 4. Wise 1-word lookahead recovery when SpeechRecognition drops/blurs a word mid-phrase
    if (matched + 1 < expectedWords.length) {
      const nextExpected = expectedWords[matched + 1];
      const strongNext =
        wordsMatch(tok, nextExpected, true) ||
        (idx + 1 < fullTokens.length && wordsMatch(tok + fullTokens[idx + 1], nextExpected, true));

      if (strongNext) {
        const isShortSkipped = SHORT_SKIPPABLE_WORDS.has(curExpected);
        const confirmedByFollowing =
          matched + 2 < expectedWords.length &&
          idx + 1 < fullTokens.length &&
          wordsMatch(fullTokens[idx + 1], expectedWords[matched + 2]);

        if (isShortSkipped || confirmedByFollowing) {
          matched += 2;
          processed = idx + 1;
          advanced = true;
          continue;
        }
      }
    }
  }

  if (!advanced) {
    processed = fullTokens.length;
  }

  return { matchedCount: matched, processedTokenCount: processed, advanced };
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
   * - Uses continuous=false on mobile with clean fast auto-restart so sessions never freeze.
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
    // Never open a duplicate getUserMedia stream here so Team Voice Chat keeps clean exclusive hardware mic access!
    this.launchRecognition(Ctor, mobile);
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
    rec.maxAlternatives = 5;
    rec.lang = 'en-US';

    rec.onsoundstart = () => this.pulseMicActivity(0.45);
    rec.onspeechstart = () => this.pulseMicActivity(0.8);
    rec.onsoundend = () => this.callbacks.onMicLevel(0.08);

    rec.onresult = (ev: SpeechRecognitionEventLike) => {
      this.pulseMicActivity(0.9);
      if (!this.currentVerse || this.expectedWords.length === 0) return;

      // Collect primary transcript tokens AND all alternative token lists from the latest results
      const primaryParts: string[] = [];
      const recentAltLists: string[][] = [];

      const startIdx = Math.max(0, ev.resultIndex);
      for (let i = 0; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res?.[0]?.transcript) {
          primaryParts.push(res[0].transcript);
        }
        if (i >= startIdx && res) {
          const altCount = Math.min(5, res.length || 1);
          for (let a = 1; a < altCount; a++) {
            const altStr = res[a]?.transcript ?? '';
            const toks = tokenizeTranscript(altStr);
            if (toks.length > 0) recentAltLists.push(toks);
          }
        }
      }

      const fullTokens = tokenizeTranscript(primaryParts.join(' '));
      if (fullTokens.length === 0) return;

      const joinedNorm = fullTokens.join(' ');
      if (joinedNorm === this.lastTranscriptNorm) return;
      this.lastTranscriptNorm = joinedNorm;

      // Reset token cursor if browser rewrote a shorter interim transcript
      if (fullTokens.length < this.processedTokenCount) {
        this.processedTokenCount = Math.max(0, fullTokens.length - 2);
      }

      // Scan newly spoken words (plus last interim word in case speech recognition refined it)
      const scanStart = Math.max(0, this.processedTokenCount - 1);
      const resStep = advanceVerseTokens(
        fullTokens,
        this.expectedWords,
        this.matchedCount,
        scanStart
      );
      this.matchedCount = resStep.matchedCount;
      this.processedTokenCount = resStep.processedTokenCount;
      let advanced = resStep.advanced;

      // Check all speech recognition alternatives for the latest segment so accent variations match too!
      if (this.matchedCount < this.expectedWords.length && recentAltLists.length > 0) {
        let bestAltMatched = this.matchedCount;
        for (const altToks of recentAltLists) {
          const altRes = advanceVerseTokens(altToks, this.expectedWords, this.matchedCount, 0);
          if (altRes.matchedCount > bestAltMatched) {
            bestAltMatched = altRes.matchedCount;
          }
        }
        if (bestAltMatched > this.matchedCount) {
          this.matchedCount = bestAltMatched;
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
        this.scheduleRestart(Ctor, mobile, 550);
      }
    };

    rec.onend = () => {
      this.lastTranscriptNorm = '';
      this.processedTokenCount = 0;
      if (this.active) {
        this.scheduleRestart(Ctor, mobile, mobile ? 180 : 100);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      this.callbacks.onStatusChange('listening');
    } catch {
      this.scheduleRestart(Ctor, mobile, 300);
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
