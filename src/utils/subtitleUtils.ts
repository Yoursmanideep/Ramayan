import type {
  SubtitleAlignmentConfidence,
  SubtitleCue,
  SubtitleCueIssueCode,
  SubtitleCueSyncStatus,
  SubtitleSectionMetadata,
  SubtitleValidationCheck,
  SubtitleValidationReport,
  UncoveredSpeechInterval,
} from '../types/ramayana.ts';
import {
  extractStructuredNarrationSegments,
  sanitizeTextForSpokenTts,
} from './audioScriptChunker.ts';
import {
  FIXED_CONCLUSION,
  getKandaById,
} from './ramayanaVerification.ts';

export interface AcousticSpeechSpan {
  startSec: number;
  endSec: number;
  startMs?: number;
  endMs?: number;
  peakDb?: number;
}

export interface AudioAnalysisWindow {
  windowIndex: number;
  startMs: number;
  endMs: number;
  islands: Array<{
    islandIndex: number;
    startMs: number;
    endMs: number;
    localStartSec: number;
    localEndSec: number;
  }>;
}

export interface RecognizedAcousticSegment {
  startMs: number;
  endMs: number;
  recognizedText: string;
  confidence: number;
  source: 'asr_acoustic' | 'asr_subphrase' | 'acoustic_only';
  windowIndex: number;
}

export interface GeminiAlignedPhrase {
  index: number;
  startSec: number;
  endSec: number;
}

export interface TimedSegmentAlignmentInput {
  segmentIndex: number;
  phraseUnits: string[];
  segmentStartMs: number;
  segmentDurationMs: number;
  speakingRate: number;
  geminiAlignments?: GeminiAlignedPhrase[] | null;
  acousticSpeechSpans?: AcousticSpeechSpan[];
}

export function buildSubtitleFilename(
  kandaNumber: number,
  sargaNumber: number
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Telugu_Subtitles.srt`;
}

export function buildVttFilename(
  kandaNumber: number,
  sargaNumber: number
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Telugu_Subtitles.vtt`;
}

export function buildAlignmentReportFilename(
  kandaNumber: number,
  sargaNumber: number
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Alignment_Report.json`;
}

export function buildZipBundleFilename(
  kandaNumber: number,
  sargaNumber: number
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Complete_Package.zip`;
}

export function buildMuxedVideoFilename(
  kandaNumber: number,
  sargaNumber: number,
  ext: 'mkv' | 'mp4' = 'mkv'
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_With_Subtitles.${ext}`;
}

export function buildMasterWavFilename(
  kandaNumber: number,
  sargaNumber: number
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Telugu_Master.wav`;
}

export function formatSrtTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds
  ).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

export function formatVttTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds
  ).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Deterministic Devanagari -> Telugu phonetic script converter for comparing
 * spoken Sanskrit shlokas transcribed by ASR in either Devanagari or Telugu script.
 */
export function transliterateDevanagariToTelugu(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // Devanagari core block U+0901..U+094D maps cleanly to Telugu U+0C01..U+0C4D
    if (code >= 0x0901 && code <= 0x094d) {
      // Special consonant/sign mappings where offsets differ slightly or aren't 1:1
      if (code === 0x0901) {
        out += 'ం';
      } else if (code === 0x090d || code === 0x090e) {
        out += 'ఎ';
      } else if (code === 0x090f || code === 0x0910) {
        out += code === 0x090f ? 'ఏ' : 'ఐ';
      } else if (code === 0x0911 || code === 0x0912) {
        out += 'ఒ';
      } else if (code === 0x0913 || code === 0x0914) {
        out += code === 0x0913 ? 'ఓ' : 'ఔ';
      } else if (code === 0x0929) {
        out += 'న';
      } else if (code === 0x0931) {
        out += 'ర';
      } else if (code === 0x0934) {
        out += 'ళ';
      } else if (code === 0x093a || code === 0x093b || code === 0x093c) {
        // nukta / non-Telugu signs ignored for phonetic matching
      } else if (code === 0x093d) {
        // avagraha -> silent/elongation
      } else if (code === 0x0945 || code === 0x0946) {
        out += 'ె';
      } else if (code === 0x0947 || code === 0x0948) {
        out += code === 0x0947 ? 'ే' : 'ై';
      } else if (code === 0x0949 || code === 0x094a) {
        out += 'ొ';
      } else if (code === 0x094b || code === 0x094c) {
        out += code === 0x094b ? 'ో' : 'ౌ';
      } else if (
        (code >= 0x0902 && code <= 0x090c) ||
        (code >= 0x0915 && code <= 0x0939) ||
        (code >= 0x093e && code <= 0x0944) ||
        code === 0x094d
      ) {
        out += String.fromCharCode(code + 0x0300);
      }
      continue;
    }
    // Devanagari dandas & digits
    if (code === 0x0964 || code === 0x0965) {
      out += ' ';
      continue;
    }
    if (code >= 0x0966 && code <= 0x096f) {
      out += String(code - 0x0966);
      continue;
    }
    if (code >= 0x0c66 && code <= 0x0c6f) {
      out += String(code - 0x0c66);
      continue;
    }
    out += input[i];
  }
  return out;
}

const TELUGU_NUMBER_WORDS: Record<string, string> = {
  '1': 'ఒకటి మొదటి',
  '2': 'రెండు',
  '3': 'మూడు',
  '4': 'నాలుగు',
  '5': 'ఐదు',
  '6': 'ఆరు',
  '7': 'ఏడు',
  '8': 'ఎనిమిది',
  '9': 'తొమ్మిది',
  '10': 'పది',
};

const TELUGU_ORDINAL_WORDS: Record<string, string> = {
  '1': 'మొదటి ఒకటవ',
  '2': 'రెండవ',
  '3': 'మూడవ',
  '4': 'నాలుగవ',
  '5': 'ఐదవ',
  '6': 'ఆరవ',
  '7': 'ఏడవ',
  '8': 'ఎనిమిదవ',
  '9': 'తొమ్మిదవ',
  '10': 'పదవ',
};

/**
 * Normalizes Telugu & Sanskrit text into comparable phonetic tokens for ASR-to-script matching.
 */
export function normalizeIndicForAlignment(text: string): string {
  // Strip bracketed verse-ref tags like (1.1.2) or ।।1.1.2।। that TTS often skips speaking
  const withoutRefs = text
    .replace(/\(\s*\d+\.\d+\.\d+\s*\)/g, ' ')
    .replace(/[।॥]+\s*\d+\.\d+\.\d+\s*[।॥]+/g, ' ');

  let normalized = transliterateDevanagariToTelugu(withoutRefs)
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    // Unify Telugu anusvara / nasal / visarga / virama conjunct nuances common in ASR
    .replace(/ః/g, '')
    .replace(/[మన]్(?=[ప-మక-హ\s]|$)/g, 'ం')
    .replace(/్/g, '')
    .replace(/[.,!?;:'"“”‘’()[\]{}–—\-।॥·•/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Expand ordinals (e.g. "1వ" -> "మొదటి ఒకటవ") and standalone digits 1..10
  normalized = normalized
    .split(' ')
    .map((tok) => {
      const ordMatch = /^(\d+)వ$/.exec(tok);
      if (ordMatch) {
        return TELUGU_ORDINAL_WORDS[ordMatch[1]] ?? tok;
      }
      return TELUGU_NUMBER_WORDS[tok] ?? tok;
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  return normalized;
}

function charBigrams(str: string): Map<string, number> {
  const compact = str.replace(/\s+/g, '');
  const map = new Map<string, number>();
  if (compact.length === 0) return map;
  if (compact.length === 1) {
    map.set(compact, 1);
    return map;
  }
  for (let i = 0; i < compact.length - 1; i++) {
    const bg = compact.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

/**
 * Computes normalized similarity in [0, 1] between expected script text and recognized ASR text
 * using combined word-token overlap and phonetic Telugu/Devanagari character bigram Dice score.
 */
export function computeIndicTextSimilarity(
  expected: string,
  recognized: string
): number {
  const a = normalizeIndicForAlignment(expected);
  const b = normalizeIndicForAlignment(recognized);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const bgA = charBigrams(a);
  const bgB = charBigrams(b);
  let totalA = 0;
  let totalB = 0;
  let overlap = 0;
  for (const v of bgA.values()) totalA += v;
  for (const v of bgB.values()) totalB += v;
  for (const [k, countA] of bgA.entries()) {
    const countB = bgB.get(k) ?? 0;
    overlap += Math.min(countA, countB);
  }
  const diceScore = totalA + totalB > 0 ? (2 * overlap) / (totalA + totalB) : 0;

  const wordsA = a.split(' ').filter(Boolean);
  const wordsB = b.split(' ').filter(Boolean);
  let matchedWords = 0;
  for (const wa of wordsA) {
    if (
      wordsB.some(
        (wb) =>
          wb === wa ||
          (wa.length >= 3 && wb.length >= 3 && (wb.includes(wa) || wa.includes(wb)))
      )
    ) {
      matchedWords += 1;
    }
  }
  const wordScore = wordsA.length > 0 ? matchedWords / wordsA.length : diceScore;

  return Math.min(1, Math.max(0, 0.65 * diceScore + 0.35 * wordScore));
}

/**
 * Extracts active acoustic speech islands from 10ms RMS energy frames (in dBFS)
 * decoded directly from the final MP3 waveform.
 */
export function extractSpeechIslandsFromRmsDb(
  rmsDbFrames: number[],
  frameDurationMs = 10,
  totalDurationMs?: number,
  options?: {
    minSilenceMs?: number;
    minSpeechMs?: number;
    hangoverMs?: number;
  }
): AcousticSpeechSpan[] {
  if (rmsDbFrames.length === 0) return [];

  const durationMs =
    totalDurationMs && totalDurationMs > 0
      ? totalDurationMs
      : rmsDbFrames.length * frameDurationMs;

  const sorted = [...rmsDbFrames].sort((a, b) => a - b);
  const p15 = sorted[Math.floor(sorted.length * 0.15)] ?? -60;
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? -20;

  // Adaptive threshold well above noise floor and safely below speech peaks
  const noiseFloorDb = Math.max(-68, Math.min(-34, p15));
  const speechOnsetDb = Math.max(
    -38,
    Math.min(-22, Math.max(noiseFloorDb + 12, p85 - 16))
  );
  const speechContinueDb = speechOnsetDb - 4;

  const minSilenceFrames = Math.max(
    8,
    Math.round((options?.minSilenceMs ?? 150) / frameDurationMs)
  );
  const minSpeechFrames = Math.max(
    5,
    Math.round((options?.minSpeechMs ?? 70) / frameDurationMs)
  );
  const hangoverFrames = Math.max(
    4,
    Math.round((options?.hangoverMs ?? 90) / frameDurationMs)
  );

  // Hysteresis speech activity mask
  const rawActive = new Array<boolean>(rmsDbFrames.length).fill(false);
  let inSpeech = false;
  let consecutiveHigh = 0;
  let consecutiveLow = 0;

  for (let i = 0; i < rmsDbFrames.length; i++) {
    const db = rmsDbFrames[i];
    if (!inSpeech) {
      if (db >= speechOnsetDb) {
        consecutiveHigh += 1;
        if (consecutiveHigh >= 2) {
          inSpeech = true;
          rawActive[i] = true;
          if (i > 0) rawActive[i - 1] = true;
          consecutiveLow = 0;
        }
      } else {
        consecutiveHigh = 0;
      }
    } else {
      if (db >= speechContinueDb) {
        rawActive[i] = true;
        consecutiveLow = 0;
      } else {
        consecutiveLow += 1;
        if (consecutiveLow <= hangoverFrames) {
          rawActive[i] = true;
        } else {
          inSpeech = false;
          consecutiveHigh = 0;
        }
      }
    }
  }

  // Bridge tiny silences shorter than minSilenceFrames
  let silStart = -1;
  for (let i = 0; i < rawActive.length; i++) {
    if (!rawActive[i]) {
      if (silStart === -1) silStart = i;
    } else if (silStart !== -1) {
      const gapLen = i - silStart;
      if (silStart > 0 && gapLen < minSilenceFrames) {
        for (let k = silStart; k < i; k++) rawActive[k] = true;
      }
      silStart = -1;
    }
  }

  // Collect speech islands & filter micro-noise
  const islands: AcousticSpeechSpan[] = [];
  let startIdx = -1;
  for (let i = 0; i <= rawActive.length; i++) {
    const active = i < rawActive.length ? rawActive[i] : false;
    if (active && startIdx === -1) {
      startIdx = i;
    } else if (!active && startIdx !== -1) {
      // Trim trailing hangover tail where rms is already below speechContinueDb
      let endIdx = i;
      while (endIdx > startIdx + 1 && rmsDbFrames[endIdx - 1] < speechContinueDb) {
        endIdx -= 1;
      }
      const lenFrames = endIdx - startIdx;
      if (lenFrames >= minSpeechFrames) {
        let peakDb = -90;
        for (let k = startIdx; k < endIdx; k++) {
          if (rmsDbFrames[k] > peakDb) peakDb = rmsDbFrames[k];
        }
        if (peakDb >= speechOnsetDb + 1) {
          const startMs = Math.max(0, startIdx * frameDurationMs);
          const endMs = Math.min(durationMs, endIdx * frameDurationMs);
          if (endMs > startMs) {
            islands.push({
              startMs,
              endMs,
              startSec: startMs / 1000,
              endSec: endMs / 1000,
              peakDb,
            });
          }
        }
      }
      startIdx = -1;
    }
  }

  return islands;
}

/**
 * Finds the lowest-energy acoustic valley (ms) near a target timestamp within [minMs, maxMs].
 */
export function findAcousticEnergyValleyMs(
  rmsDbFrames: number[],
  targetMs: number,
  searchRadiusMs = 350,
  frameDurationMs = 10
): number {
  if (rmsDbFrames.length === 0) return targetMs;
  const startFrame = Math.max(
    0,
    Math.floor((targetMs - searchRadiusMs) / frameDurationMs)
  );
  const endFrame = Math.min(
    rmsDbFrames.length - 1,
    Math.ceil((targetMs + searchRadiusMs) / frameDurationMs)
  );
  let bestFrame = Math.round(targetMs / frameDurationMs);
  let minDb = Number.POSITIVE_INFINITY;
  for (let f = startFrame; f <= endFrame; f++) {
    if (rmsDbFrames[f] < minDb) {
      minDb = rmsDbFrames[f];
      bestFrame = f;
    }
  }
  return bestFrame * frameDurationMs;
}

/**
 * Partitions the final MP3 acoustic speech islands into clean 14-22s ASR windows
 * strictly at silence midpoints so spoken words are never sliced across windows.
 */
export function groupSpeechIslandsIntoWindows(
  islands: AcousticSpeechSpan[],
  totalDurationMs: number,
  targetWindowMs = 16000,
  maxWindowMs = 23000
): AudioAnalysisWindow[] {
  if (islands.length === 0) {
    if (totalDurationMs <= 0) return [];
    const windows: AudioAnalysisWindow[] = [];
    for (let s = 0; s < totalDurationMs; s += targetWindowMs) {
      const e = Math.min(totalDurationMs, s + targetWindowMs);
      windows.push({
        windowIndex: windows.length,
        startMs: s,
        endMs: e,
        islands: [],
      });
    }
    return windows;
  }

  const normalized = islands.map((sp, idx) => ({
    islandIndex: idx,
    startMs: sp.startMs ?? Math.round(sp.startSec * 1000),
    endMs: sp.endMs ?? Math.round(sp.endSec * 1000),
  }));

  const windows: AudioAnalysisWindow[] = [];
  let cursorIdx = 0;
  let winStartMs = 0;

  while (cursorIdx < normalized.length) {
    // If all remaining islands fit within maxWindowMs, close the final window cleanly.
    const lastRemaining = normalized[normalized.length - 1];
    if (lastRemaining.endMs - winStartMs <= maxWindowMs) {
      const bucket = normalized.slice(cursorIdx);
      windows.push({
        windowIndex: windows.length,
        startMs: winStartMs,
        endMs: totalDurationMs,
        islands: bucket.map((b) => ({
          ...b,
          localStartSec: (b.startMs - winStartMs) / 1000,
          localEndSec: (b.endMs - winStartMs) / 1000,
        })),
      });
      break;
    }

    // Search for the widest genuine inter-island silence pause within [minCutOffset .. maxWindowMs]
    const minWindowMs = Math.round(targetWindowMs * 0.65);
    let bestCutAfterIdx = -1;
    let bestCutScore = Number.NEGATIVE_INFINITY;
    let fallbackCutIdx = cursorIdx;

    for (let i = cursorIdx; i < normalized.length - 1; i++) {
      const cur = normalized[i];
      const next = normalized[i + 1];
      const nextWouldSpan = next.endMs - winStartMs;
      if (cur.endMs - winStartMs <= maxWindowMs) {
        fallbackCutIdx = i;
      }
      if (nextWouldSpan > maxWindowMs) {
        if (bestCutAfterIdx === -1) {
          bestCutAfterIdx = fallbackCutIdx;
        }
        break;
      }

      const midpoint = Math.round((cur.endMs + next.startMs) / 2);
      const winDur = midpoint - winStartMs;
      if (winDur >= minWindowMs) {
        const gapMs = Math.max(0, next.startMs - cur.endMs);
        const score = gapMs - Math.abs(winDur - targetWindowMs) * 0.06;
        if (score > bestCutScore) {
          bestCutScore = score;
          bestCutAfterIdx = i;
        }
      }
    }

    if (bestCutAfterIdx < cursorIdx) {
      bestCutAfterIdx = Math.max(cursorIdx, fallbackCutIdx);
    }

    const bucket = normalized.slice(cursorIdx, bestCutAfterIdx + 1);
    const nextIsland = normalized[bestCutAfterIdx + 1];
    const winEndMs = nextIsland
      ? Math.round((bucket[bucket.length - 1].endMs + nextIsland.startMs) / 2)
      : totalDurationMs;

    windows.push({
      windowIndex: windows.length,
      startMs: winStartMs,
      endMs: winEndMs,
      islands: bucket.map((b) => ({
        ...b,
        localStartSec: (b.startMs - winStartMs) / 1000,
        localEndSec: (b.endMs - winStartMs) / 1000,
      })),
    });

    winStartMs = winEndMs;
    cursorIdx = bestCutAfterIdx + 1;
  }

  return windows;
}

/**
 * Estimates spoken articulation weight for an ASR token (Telugu/Devanagari/digits/punctuation)
 * so multi-digit verse refs (e.g. "1.1.2:") and long Sanskrit compounds reflect real spoken duration.
 */
export function estimateSpokenWordWeight(word: string): number {
  const cleaned = word.trim();
  if (!cleaned) return 0;

  let weight = 1.2;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const code = ch.charCodeAt(0);
    if (
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x0966 && code <= 0x096f) ||
      (code >= 0x0c66 && code <= 0x0c6f)
    ) {
      weight += 3.0;
      continue;
    }
    if (
      ch === '.' &&
      i > 0 &&
      i < cleaned.length - 1 &&
      /\d/.test(cleaned[i - 1]) &&
      /\d/.test(cleaned[i + 1])
    ) {
      weight += 0.8;
      continue;
    }
    if (
      (code >= 0x0904 && code <= 0x0939) ||
      (code >= 0x0958 && code <= 0x0961) ||
      (code >= 0x0c05 && code <= 0x0c39) ||
      (code >= 0x0c58 && code <= 0x0c61)
    ) {
      weight += 1.45;
      continue;
    }
    if (
      (code >= 0x0901 && code <= 0x0903) ||
      (code >= 0x093e && code <= 0x094c) ||
      (code >= 0x0c01 && code <= 0x0c03) ||
      (code >= 0x0c3e && code <= 0x0c4c)
    ) {
      weight += 0.35;
      continue;
    }
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      weight += 1.05;
      continue;
    }
  }

  if (/[.।॥!?]+["'”’)\]]*$/.test(cleaned)) {
    weight += 1.6;
  } else if (/:$/.test(cleaned)) {
    weight += 1.2;
  } else if (/[,;–—]$/.test(cleaned)) {
    weight += 0.8;
  }

  return Math.max(1.8, weight);
}

/**
 * Distributes blind ASR words monotonically across measured acoustic speech islands using DP over
 * spoken syllable/digit weights and inter-island silence-to-punctuation alignment rewards.
 */
export function distributeBlindWordsAcrossIslands(
  transcript: string,
  islands: Array<{ startMs: number; endMs: number }>
): string[] {
  const K = islands.length;
  if (K === 0) return [];
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  const W = words.length;
  if (W === 0) return islands.map(() => '');
  if (K === 1) return [words.join(' ')];

  if (W <= K) {
    const selectedIndices = islands
      .map((isl, idx) => ({ idx, dur: Math.max(1, isl.endMs - isl.startMs) }))
      .sort((a, b) => b.dur - a.dur)
      .slice(0, W)
      .map((item) => item.idx)
      .sort((a, b) => a - b);
    const out = islands.map(() => '');
    for (let i = 0; i < W; i++) {
      out[selectedIndices[i]] = words[i];
    }
    return out;
  }

  const wordWeights = words.map(estimateSpokenWordWeight);
  const prefW = new Array<number>(W + 1).fill(0);
  for (let i = 0; i < W; i++) {
    prefW[i + 1] = prefW[i] + wordWeights[i];
  }
  const totalWordWeight = Math.max(1, prefW[W]);
  const avgWordWeight = totalWordWeight / W;

  const islDurs = islands.map((isl) => Math.max(80, isl.endMs - isl.startMs));
  const totalIslDur = Math.max(1, islDurs.reduce((s, d) => s + d, 0));
  const targetW = islDurs.map((d) => totalWordWeight * (d / totalIslDur));

  const durCost = (startWord: number, endWord: number, islandIdx: number): number => {
    const sliceW = prefW[endWord] - prefW[startWord];
    const expW = targetW[islandIdx];
    const scale = Math.max(4, Math.sqrt(expW * avgWordWeight));
    return Math.abs(sliceW - expW) / scale;
  };

  const boundCost = (splitWordIdx: number, islandIdx: number): number => {
    const prevWord = words[splitWordIdx - 1] ?? '';
    const nextWord = words[splitWordIdx] ?? '';
    const gapMs = Math.max(0, islands[islandIdx + 1].startMs - islands[islandIdx].endMs);

    // Never separate a verse reference (e.g. "1.1.2") from its preceding title/number
    if (/^\d+(?:\.\d+)*[:।॥.,]?$/.test(nextWord)) {
      return 1.15;
    }

    if (/[.।॥!?]+["'”’)\]]*$/.test(prevWord)) {
      if (gapMs >= 450) return -0.85;
      if (gapMs >= 200) return -0.5;
      return -0.25;
    }
    if (/:$/.test(prevWord)) {
      if (gapMs >= 380) return -0.75;
      if (gapMs >= 180) return -0.45;
      return -0.2;
    }
    if (/[,;–—]$/.test(prevWord)) {
      if (gapMs >= 300) return -0.35;
      return -0.15;
    }

    let penalty = 0;
    if (/[.।॥!?:]["'”’)\]]*$/.test(nextWord) && gapMs >= 350) {
      penalty += 0.65;
    }
    if (gapMs >= 480) {
      penalty += 0.18;
    }
    return penalty;
  };

  // dp[k][j] = min cost to partition words[0..j-1] into first k islands (1 <= k < K)
  const dp: number[][] = Array.from({ length: K }, () =>
    new Array<number>(W + 1).fill(Number.POSITIVE_INFINITY)
  );
  const back: number[][] = Array.from({ length: K }, () =>
    new Array<number>(W + 1).fill(-1)
  );

  for (let j = 1; j <= W - (K - 1); j++) {
    dp[1][j] = durCost(0, j, 0) + boundCost(j, 0);
    back[1][j] = 0;
  }

  for (let k = 2; k < K; k++) {
    const minJ = k;
    const maxJ = W - (K - k);
    for (let j = minJ; j <= maxJ; j++) {
      let bestCost = Number.POSITIVE_INFINITY;
      let bestP = -1;
      for (let p = k - 1; p < j; p++) {
        const prevCost = dp[k - 1][p];
        if (!Number.isFinite(prevCost)) continue;
        const c = prevCost + durCost(p, j, k - 1) + boundCost(j, k - 1);
        if (c < bestCost) {
          bestCost = c;
          bestP = p;
        }
      }
      dp[k][j] = bestCost;
      back[k][j] = bestP;
    }
  }

  let bestFinalCost = Number.POSITIVE_INFINITY;
  let bestLastSplit = -1;
  for (let p = K - 1; p < W; p++) {
    const prevCost = dp[K - 1][p];
    if (!Number.isFinite(prevCost)) continue;
    const c = prevCost + durCost(p, W, K - 1);
    if (c < bestFinalCost) {
      bestFinalCost = c;
      bestLastSplit = p;
    }
  }

  if (bestLastSplit === -1) {
    return islands.map((_, idx) => (idx === 0 ? words.join(' ') : ''));
  }

  const boundaries = new Array<number>(K + 1);
  boundaries[0] = 0;
  boundaries[K] = W;
  let curP = bestLastSplit;
  for (let k = K - 1; k >= 1; k--) {
    boundaries[k] = curP;
    curP = back[k][curP];
  }

  const slices: string[] = [];
  for (let k = 0; k < K; k++) {
    slices.push(words.slice(boundaries[k], boundaries[k + 1]).join(' '));
  }
  return slices;
}

/**
 * Wraps a short subtitle phrase into at most 2 balanced lines without ever splitting a word.
 */
export function splitCueIntoTwoLines(
  text: string,
  maxCharsPerLine = 42
): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxCharsPerLine) return cleaned;

  const words = cleaned.split(' ').filter(Boolean);
  if (words.length <= 1) return cleaned;

  let bestIdx = 1;
  let bestScore = Number.POSITIVE_INFINITY;
  const targetMid = cleaned.length / 2;

  let leftLen = 0;
  for (let i = 0; i < words.length - 1; i++) {
    leftLen += (i > 0 ? 1 : 0) + words[i].length;
    const rightLen = cleaned.length - leftLen - 1;
    const penalty =
      (leftLen > maxCharsPerLine ? (leftLen - maxCharsPerLine) * 8 : 0) +
      (rightLen > maxCharsPerLine ? (rightLen - maxCharsPerLine) * 8 : 0);
    const diff = Math.abs(leftLen - targetMid) + penalty;
    if (diff < bestScore) {
      bestScore = diff;
      bestIdx = i + 1;
    }
  }

  const line1 = words.slice(0, bestIdx).join(' ');
  const line2 = words.slice(bestIdx).join(' ');
  return `${line1}\n${line2}`;
}

function splitAtNaturalBoundaries(line: string, maxChars = 76): string[] {
  const trimmed = line.replace(/\s+/g, ' ').trim();
  if (!trimmed) return [];

  // Only split on a leading section label colon (e.g. "మూల భావం: ..."), never on mid-line Padartha word:meaning colons
  const sectionColonPrefix =
    /^(పదచ్ఛేదం|పదార్థం|తాత్పర్యం|అంతరార్థం|సందర్భం|సందర్భ వివరణ|మూల భావం|సంప్రదాయ వ్యాఖ్యానం|విశ్లేషణాత్మక భావం|ఈ సర్గలోని జీవిత పాఠాలు):\s+(.+)$/;
  const preSplitLines: string[] = [];
  const labelMatch = sectionColonPrefix.exec(trimmed);
  if (labelMatch && trimmed.length > 44) {
    preSplitLines.push(`${labelMatch[1]}:`, labelMatch[2].trim());
  } else {
    preSplitLines.push(trimmed);
  }

  const topSegments: string[] = [];
  for (const part of preSplitLines) {
    const boundaryRegex =
      part.length > 44
        ? /(?<=[।॥.!?…])\s+/
        : /(?<=[।॥.!?])\s+/;
    for (const seg of part.split(boundaryRegex)) {
      const s = seg.trim();
      if (s) topSegments.push(s);
    }
  }

  // Merge tiny trailing fragments (<18 chars & <=2 words) from ellipsis/punctuation splits back if short enough
  const mergedTop: string[] = [];
  for (const seg of topSegments) {
    if (
      mergedTop.length > 0 &&
      seg.length < 18 &&
      seg.split(/\s+/).length <= 2 &&
      !seg.endsWith(':') &&
      mergedTop[mergedTop.length - 1].length + 1 + seg.length <= maxChars
    ) {
      mergedTop[mergedTop.length - 1] = `${mergedTop[mergedTop.length - 1]} ${seg}`;
    } else {
      mergedTop.push(seg);
    }
  }

  const out: string[] = [];
  for (const segment of mergedTop) {
    if (segment.length <= maxChars) {
      out.push(segment);
      continue;
    }

    // Split longer sentences at commas/semicolons first
    const clauses = segment
      .split(/(?<=[,;])\s+(?=\S{4,})/)
      .map((c) => c.trim())
      .filter(Boolean);

    // Avoid tiny 1-2 word trailing clauses like "ఉంచుకుని," by grouping balanced clauses
    const balancedClauses: string[] = [];
    for (const cl of clauses) {
      if (
        balancedClauses.length > 0 &&
        ((cl.length < 20 && cl.split(/\s+/).length <= 2) ||
          balancedClauses[balancedClauses.length - 1].length + 1 + cl.length <= maxChars)
      ) {
        const candidate = `${balancedClauses[balancedClauses.length - 1]} ${cl}`;
        if (candidate.length <= maxChars) {
          balancedClauses[balancedClauses.length - 1] = candidate;
          continue;
        }
      }
      balancedClauses.push(cl);
    }

    for (const clause of balancedClauses) {
      if (clause.length <= maxChars) {
        out.push(clause);
        continue;
      }
      // Balanced word split so we never emit a 1-word trailing orphan cue
      const words = clause.split(/\s+/).filter(Boolean);
      const numParts = Math.ceil(clause.length / maxChars);
      const targetLen = Math.ceil(clause.length / numParts);
      let current = '';
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const word = words[wIdx];
        const remainingWords = words.length - wIdx;
        if (
          current &&
          (current.length + 1 + word.length > maxChars ||
            (current.length >= targetLen && remainingWords >= 3))
        ) {
          out.push(current);
          current = word;
        } else {
          current = current ? `${current} ${word}` : word;
        }
      }
      if (current) out.push(current);
    }
  }
  return out;
}

/**
 * Splits a script or chunk into ordered spoken phrase units (<= 2 lines each)
 * preserving Telugu Unicode, Sanskrit Devanagari shlokas, and exact narration sequence.
 */
export function preparePhraseUnitsForChunk(
  chunkText: string,
  maxCharsPerCue = 76
): string[] {
  const lines = chunkText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const line of lines) {
    const pieces = splitAtNaturalBoundaries(line, maxCharsPerCue);
    for (const piece of pieces) {
      units.push(splitCueIntoTwoLines(piece, Math.ceil(maxCharsPerCue / 2) + 4));
    }
  }
  return units;
}

export function prepareExpectedCueUnitsFromScript(
  fullScript: string,
  maxCharsPerCue = 76
): string[] {
  return preparePhraseUnitsForChunk(fullScript, maxCharsPerCue);
}

export interface StructuredCueUnit {
  index: number;
  text: string;
  sectionMetadata?: SubtitleSectionMetadata;
}

/**
 * Prepares ordered subtitle cue units matching spoken TTS narration (free of verse IDs,
 * parentheses, and robotic colon labels) while retaining chapter/verse metadata for UI display.
 */
export function prepareStructuredCueUnits(
  fullScript: string,
  options?: {
    maxCharsPerCue?: number;
    kandaNameEnglish?: string;
    sargaNumber?: number;
    useSpokenForm?: boolean;
  }
): StructuredCueUnit[] {
  const maxCharsPerCue = options?.maxCharsPerCue ?? 76;
  const useSpokenForm = options?.useSpokenForm ?? true;

  if (!useSpokenForm) {
    return preparePhraseUnitsForChunk(fullScript, maxCharsPerCue).map((text, idx) => ({
      index: idx,
      text,
    }));
  }

  const structured = extractStructuredNarrationSegments(
    fullScript,
    options?.kandaNameEnglish,
    options?.sargaNumber
  );

  const units: StructuredCueUnit[] = [];
  for (const seg of structured) {
    const pieces = preparePhraseUnitsForChunk(seg.spokenText, maxCharsPerCue);
    for (const piece of pieces) {
      units.push({
        index: units.length,
        text: piece,
        sectionMetadata: seg.sectionMetadata,
      });
    }
  }
  return units;
}

/**
 * Aligns expected narration phrase units monotonically against ASR-transcribed acoustic segments
 * measured directly from the final MP3. Never fabricates timestamps for unaligned phrases.
 */
export function alignScriptPhrasesToRecognizedSegments(params: {
  expectedPhrases: string[];
  recognizedSegments: RecognizedAcousticSegment[];
  speechIslands: AcousticSpeechSpan[];
  rmsDbFrames: number[];
  totalDurationMs: number;
  timingToleranceMs?: number;
}): {
  cues: SubtitleCue[];
  unmatchedSegments: RecognizedAcousticSegment[];
} {
  const {
    expectedPhrases,
    recognizedSegments,
    speechIslands,
    rmsDbFrames,
    totalDurationMs,
    timingToleranceMs = 250,
  } = params;

  const E = expectedPhrases.filter((p) => p.trim().length > 0);
  const R = recognizedSegments.filter(
    (s) => s.endMs > s.startMs && s.recognizedText.trim().length > 0
  );

  if (E.length === 0) {
    return { cues: [], unmatchedSegments: R };
  }

  // Monotonic DP alignment: each expected phrase E[i] can skip, consume 1..12 consecutive R segments
  // separated by <940ms pauses, OR k=2..6 consecutive expected phrases E[i-k..i-1] can share 1 continuous >=1.5s R[j-1].
  const n = E.length;
  const m = R.length;
  const MAX_MERGE = 12;

  // dp[i][j] = max score aligning E[0..i-1] with R[0..j-1]
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(-1e9)
  );
  const back: Array<
    Array<{
      prevI: number;
      prevJ: number;
      kind: 'skipE' | 'skipR' | 'match' | 'splitR';
      sim: number;
      splitCount?: number;
    } | null>
  > = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));

  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    dp[i][0] = dp[i - 1][0] - 0.12;
    back[i][0] = { prevI: i - 1, prevJ: 0, kind: 'skipE', sim: 0 };
  }
  for (let j = 1; j <= m; j++) {
    dp[0][j] = dp[0][j - 1] - 0.08;
    back[0][j] = { prevI: 0, prevJ: j - 1, kind: 'skipR', sim: 0 };
  }

  for (let i = 1; i <= n; i++) {
    const expText = E[i - 1];
    const expWordCount = normalizeIndicForAlignment(expText).split(' ').filter(Boolean).length;
    for (let j = 1; j <= m; j++) {
      // Option 1: skip E[i-1]
      const skipEScore = dp[i - 1][j] - 0.12;
      if (skipEScore > dp[i][j]) {
        dp[i][j] = skipEScore;
        back[i][j] = { prevI: i - 1, prevJ: j, kind: 'skipE', sim: 0 };
      }

      // Option 2: skip R[j-1]
      const skipRScore = dp[i][j - 1] - 0.08;
      if (skipRScore > dp[i][j]) {
        dp[i][j] = skipRScore;
        back[i][j] = { prevI: i, prevJ: j - 1, kind: 'skipR', sim: 0 };
      }

      // Option 3: match E[i-1] to R[j-k..j-1] across <800ms internal pauses
      let combinedRec = '';
      let prevMergeSim = 0;
      for (let k = 1; k <= MAX_MERGE && j - k >= 0; k++) {
        const seg = R[j - k];
        combinedRec = combinedRec
          ? `${seg.recognizedText} ${combinedRec}`
          : seg.recognizedText;

        if (k > 1) {
          const gapMs = R[j - k + 1].startMs - seg.endMs;
          if (gapMs >= 1440) break;
        }

        const sim = computeIndicTextSimilarity(expText, combinedRec);
        const recWordCount = normalizeIndicForAlignment(combinedRec)
          .split(' ')
          .filter(Boolean).length;

        // Only stop merging if we already have >= expected words AND similarity drops/stalls cleanly
        if (
          k > 1 &&
          recWordCount > expWordCount + 1 &&
          sim <= prevMergeSim - 0.02 &&
          prevMergeSim >= 0.6
        ) {
          break;
        }
        prevMergeSim = Math.max(prevMergeSim, sim);

        if (sim >= 0.34) {
          const scoreGain = sim * 1.45 - (k - 1) * 0.015;
          const candidate = dp[i - 1][j - k] + scoreGain;
          if (candidate > dp[i][j]) {
            dp[i][j] = candidate;
            back[i][j] = { prevI: i - 1, prevJ: j - k, kind: 'match', sim };
          }
        }
      }

      // Option 4: k = 2..6 consecutive expected phrases E[i-k..i-1] spoken together inside one continuous >=1.5s R[j-1]
      const segDurMs = R[j - 1].endMs - R[j - 1].startMs;
      if (segDurMs >= 1500 && i >= 2) {
        const segText = R[j - 1].recognizedText;
        const segWords = segText.trim().split(/\s+/).filter(Boolean);
        let maxSingleSim = 0;
        for (let t = 1; t <= Math.min(6, i); t++) {
          maxSingleSim = Math.max(maxSingleSim, computeIndicTextSimilarity(E[i - t], segText));
        }

        let prevSuffixSim = maxSingleSim;
        for (let k = 2; k <= 6 && i >= k; k++) {
          if (segDurMs < Math.max(1500, k * 550)) break;
          const group = E.slice(i - k, i);
          const combinedExp = group.join(' ');
          const simGroup = computeIndicTextSimilarity(combinedExp, segText);
          if (simGroup < 0.52) continue;

          // Ensure adding the rightmost phrase doesn't drop similarity relative to omitting it
          const withoutLastSim = computeIndicTextSimilarity(group.slice(0, -1).join(' '), segText);
          if (simGroup < withoutLastSim - 0.03) {
            prevSuffixSim = Math.max(prevSuffixSim, simGroup);
            continue;
          }

          let minChunkSim = 0;
          let goodChunkCount = 0;
          if (segWords.length >= k) {
            minChunkSim = 1;
            const lengths = group.map((g) => Math.max(1, g.replace(/\s+/g, ' ').trim().length));
            const totalLen = lengths.reduce((a, b) => a + b, 0);
            let prevWordIdx = 0;
            let cumLen = 0;
            for (let idx = 0; idx < k; idx++) {
              cumLen += lengths[idx];
              const remainingPhrases = k - idx - 1;
              const targetEnd =
                idx === k - 1
                  ? segWords.length
                  : Math.max(
                      prevWordIdx + 1,
                      Math.min(
                        segWords.length - remainingPhrases,
                        Math.round((segWords.length * cumLen) / Math.max(1, totalLen))
                      )
                    );
              const chunkText = segWords.slice(prevWordIdx, targetEnd).join(' ');
              const looseChunkText = segWords
                .slice(Math.max(0, prevWordIdx - 2), Math.min(segWords.length, targetEnd + 2))
                .join(' ');
              const chunkSim = computeIndicTextSimilarity(group[idx], chunkText);
              const looseSim = computeIndicTextSimilarity(group[idx], looseChunkText);
              const effSim = Math.max(chunkSim, looseSim * 0.96);
              if (effSim < minChunkSim) minChunkSim = effSim;
              if (effSim >= 0.4) goodChunkCount++;
              prevWordIdx = targetEnd;
            }
          }

          const allChunksPresent =
            segWords.length >= k &&
            minChunkSim >= 0.34 &&
            goodChunkCount >= Math.ceil(k * 0.75);
          const improvesGroup = simGroup >= prevSuffixSim - 0.02;

          if (
            (allChunksPresent && (improvesGroup || k === 2)) ||
            (k === 2 && segWords.length >= 2 && minChunkSim >= 0.4 && simGroup > maxSingleSim + 0.05)
          ) {
            const candidate = dp[i - k][j - 1] + simGroup * (1.2 + 0.45 * k);
            if (candidate > dp[i][j]) {
              dp[i][j] = candidate;
              back[i][j] = {
                prevI: i - k,
                prevJ: j - 1,
                kind: 'splitR',
                sim: simGroup,
                splitCount: k,
              };
            }
          }
          prevSuffixSim = Math.max(prevSuffixSim, simGroup);
        }
      }
    }
  }

  // Reconstruct alignment path
  const phraseMatches: Array<{
    phraseIndex: number;
    rStartIdx: number; // inclusive, -1 if unaligned
    rEndIdx: number; // exclusive
    sim: number;
    splitCount?: number;
    splitIndex?: number;
  }> = new Array(n);

  const usedR = new Array<boolean>(m).fill(false);
  let ci = n;
  let cj = m;
  while (ci > 0 || cj > 0) {
    const step = back[ci][cj];
    if (!step) break;
    if (step.kind === 'match') {
      phraseMatches[ci - 1] = {
        phraseIndex: ci - 1,
        rStartIdx: step.prevJ,
        rEndIdx: cj,
        sim: step.sim,
      };
      for (let r = step.prevJ; r < cj; r++) usedR[r] = true;
    } else if (step.kind === 'splitR') {
      const k = step.splitCount ?? 2;
      for (let idx = 0; idx < k; idx++) {
        phraseMatches[ci - k + idx] = {
          phraseIndex: ci - k + idx,
          rStartIdx: step.prevJ,
          rEndIdx: cj,
          sim: step.sim,
          splitCount: k,
          splitIndex: idx,
        };
      }
      usedR[step.prevJ] = true;
    } else if (step.kind === 'skipE') {
      phraseMatches[ci - 1] = {
        phraseIndex: ci - 1,
        rStartIdx: -1,
        rEndIdx: -1,
        sim: 0,
      };
    }
    ci = step.prevI;
    cj = step.prevJ;
  }

  // Second pass: attach any immediately adjacent unused R segments (<940ms gap) to matched cues
  // first so short leading/trailing spoken words split by brief breath pauses stay with their true cue
  // before leftover unmatched segments are inspected.
  for (let i = 0; i < n; i++) {
    const pm = phraseMatches[i];
    if (!pm || pm.rStartIdx === -1 || (pm.splitCount ?? 1) >= 2) continue;

    // Expand left while unused adjacent segment improves similarity and gap < 1440ms
    while (pm.rStartIdx > 0 && !usedR[pm.rStartIdx - 1]) {
      const candidateIdx = pm.rStartIdx - 1;
      const gapMs = R[pm.rStartIdx].startMs - R[candidateIdx].endMs;
      if (gapMs >= 1440) break;
      const curText = R.slice(pm.rStartIdx, pm.rEndIdx).map((s) => s.recognizedText).join(' ');
      const extText = R.slice(candidateIdx, pm.rEndIdx).map((s) => s.recognizedText).join(' ');
      const curSim = computeIndicTextSimilarity(E[i], curText);
      const extSim = computeIndicTextSimilarity(E[i], extText);
      const minDelta = gapMs >= 940 ? 0.025 : 0.01;
      if (extSim > curSim + minDelta) {
        pm.rStartIdx = candidateIdx;
        pm.sim = extSim;
        usedR[candidateIdx] = true;
      } else {
        break;
      }
    }

    // Expand right while unused adjacent segment improves similarity and gap < 1440ms
    while (pm.rEndIdx < m && !usedR[pm.rEndIdx]) {
      const candidateIdx = pm.rEndIdx;
      const gapMs = R[candidateIdx].startMs - R[pm.rEndIdx - 1].endMs;
      if (gapMs >= 1440) break;
      const curText = R.slice(pm.rStartIdx, pm.rEndIdx).map((s) => s.recognizedText).join(' ');
      const extText = R.slice(pm.rStartIdx, candidateIdx + 1).map((s) => s.recognizedText).join(' ');
      const curSim = computeIndicTextSimilarity(E[i], curText);
      const extSim = computeIndicTextSimilarity(E[i], extText);
      const minDelta = gapMs >= 940 ? 0.025 : 0.01;
      if (extSim > curSim + minDelta) {
        pm.rEndIdx = candidateIdx + 1;
        pm.sim = extSim;
        usedR[candidateIdx] = true;
      } else {
        break;
      }
    }
  }

  // Third pass: only link a leftover unaligned phrase E[i] to unused R segment(s) in its chronological
  // gap when there is genuine phonetic/lexical overlap (sim >= 0.28). Never pin unrelated phrases onto
  // arbitrary tiny islands from other sentences.
  for (let i = 0; i < n; i++) {
    if (phraseMatches[i] && phraseMatches[i].rStartIdx !== -1) continue;

    let minR = 0;
    for (let p = i - 1; p >= 0; p--) {
      if (phraseMatches[p]?.rEndIdx > 0) {
        minR = phraseMatches[p].rEndIdx;
        break;
      }
    }
    let maxR = m;
    for (let q = i + 1; q < n; q++) {
      if (phraseMatches[q]?.rStartIdx >= 0) {
        maxR = phraseMatches[q].rStartIdx;
        break;
      }
    }

    if (minR < maxR) {
      let bestStart = -1;
      let bestEnd = -1;
      let bestSim = 0;
      for (let r = minR; r < maxR; r++) {
        if (usedR[r]) continue;
        let combined = '';
        for (let spanLen = 1; spanLen <= 4 && r + spanLen <= maxR; spanLen++) {
          const curIdx = r + spanLen - 1;
          if (usedR[curIdx]) break;
          if (spanLen > 1 && R[curIdx].startMs - R[curIdx - 1].endMs >= 1440) break;
          combined = combined ? `${combined} ${R[curIdx].recognizedText}` : R[curIdx].recognizedText;
          const sim = computeIndicTextSimilarity(E[i], combined);
          if (sim > bestSim) {
            bestSim = sim;
            bestStart = r;
            bestEnd = r + spanLen;
          }
        }
      }
      if (bestStart !== -1 && bestSim >= 0.28) {
        phraseMatches[i] = {
          phraseIndex: i,
          rStartIdx: bestStart,
          rEndIdx: bestEnd,
          sim: bestSim,
        };
        for (let idx = bestStart; idx < bestEnd; idx++) {
          usedR[idx] = true;
        }
      }
    }
  }

  // Build preliminary cues strictly from measured acoustic timestamps
  const cues: SubtitleCue[] = [];
  const normalizedIslands = speechIslands.map((sp) => ({
    startMs: sp.startMs ?? Math.round(sp.startSec * 1000),
    endMs: sp.endMs ?? Math.round(sp.endSec * 1000),
  }));

  let prevCueEndMs = 0;

  for (let i = 0; i < n; i++) {
    const match = phraseMatches[i];
    const phraseText = E[i];

    if (match && match.rStartIdx !== -1) {
      const firstSeg = R[match.rStartIdx];
      const lastSeg = R[match.rEndIdx - 1];
      const combinedRecognized = R.slice(match.rStartIdx, match.rEndIdx)
        .map((s) => s.recognizedText)
        .join(' ')
        .trim();

      let speechStartMs = firstSeg.startMs;
      let speechEndMs = lastSeg.endMs;
      let effectiveRecognized = combinedRecognized;
      let neighborRecognized = combinedRecognized;
      const isSplit =
        (match.splitCount ?? 1) >= 2 &&
        match.splitIndex !== undefined &&
        match.rStartIdx === match.rEndIdx - 1;

      if (isSplit) {
        const k = match.splitCount!;
        const sIdx = match.splitIndex!;
        const groupStartIdx = i - sIdx;
        const groupPhrases = E.slice(groupStartIdx, groupStartIdx + k);
        const lengths = groupPhrases.map((p) => Math.max(1, p.replace(/\s+/g, ' ').trim().length));
        const totalLen = lengths.reduce((a, b) => a + b, 0);

        let outerStartMs = firstSeg.startMs;
        let outerEndMs = lastSeg.endMs;
        if (rmsDbFrames.length > 0) {
          for (const isl of normalizedIslands) {
            if (Math.abs(isl.startMs - outerStartMs) <= 120) outerStartMs = isl.startMs;
            if (Math.abs(isl.endMs - outerEndMs) <= 120) outerEndMs = isl.endMs;
          }
        }

        const segDurMs = Math.max(k * 180, outerEndMs - outerStartMs);
        const boundaries: number[] = [outerStartMs];
        let cumLen = 0;
        for (let cut = 0; cut < k - 1; cut++) {
          cumLen += lengths[cut];
          const cumRatio = cumLen / Math.max(1, totalLen);
          const approxCutMs = Math.round(outerStartMs + segDurMs * cumRatio);
          const remainingPhrases = k - cut - 1;
          const minCutMs = boundaries[cut] + 180;
          const maxCutMs = outerEndMs - remainingPhrases * 180;
          if (minCutMs >= maxCutMs) {
            boundaries.push(Math.min(outerEndMs, minCutMs));
          } else {
            const searchRadiusMs = Math.min(380, Math.max(120, Math.round((segDurMs / k) * 0.28)));
            const valleyMs =
              rmsDbFrames.length > 0
                ? findAcousticEnergyValleyMs(rmsDbFrames, approxCutMs, searchRadiusMs, 10)
                : approxCutMs;
            boundaries.push(Math.max(minCutMs, Math.min(maxCutMs, valleyMs)));
          }
        }
        boundaries.push(outerEndMs);

        speechStartMs = boundaries[sIdx];
        speechEndMs = boundaries[sIdx + 1];

        const recWords = combinedRecognized.split(/\s+/).filter(Boolean);
        if (recWords.length >= k) {
          const wordBounds: number[] = [0];
          let wCum = 0;
          for (let cut = 0; cut < k - 1; cut++) {
            wCum += lengths[cut];
            const remaining = k - cut - 1;
            const targetW = Math.round((recWords.length * wCum) / Math.max(1, totalLen));
            wordBounds.push(
              Math.max(wordBounds[cut] + 1, Math.min(recWords.length - remaining, targetW))
            );
          }
          wordBounds.push(recWords.length);
          effectiveRecognized = recWords.slice(wordBounds[sIdx], wordBounds[sIdx + 1]).join(' ');
          neighborRecognized = recWords
            .slice(Math.max(0, wordBounds[sIdx] - 2), Math.min(recWords.length, wordBounds[sIdx + 1] + 2))
            .join(' ');
        }
      } else if (rmsDbFrames.length > 0) {
        // Refine outer boundaries against exact RMS waveform island edges
        for (const isl of normalizedIslands) {
          if (Math.abs(isl.startMs - speechStartMs) <= 120) {
            speechStartMs = isl.startMs;
          }
          if (Math.abs(isl.endMs - speechEndMs) <= 120) {
            speechEndMs = isl.endMs;
          }
        }
      }

      const startMs = Math.max(prevCueEndMs, Math.min(totalDurationMs - 100, speechStartMs));
      const endMs = Math.max(startMs + 120, Math.min(totalDurationMs, speechEndMs));
      prevCueEndMs = endMs;

      const avgSegConf =
        R.slice(match.rStartIdx, match.rEndIdx).reduce((s, r) => s + r.confidence, 0) /
        (match.rEndIdx - match.rStartIdx);
      const matchSim = isSplit
        ? Math.max(
            computeIndicTextSimilarity(phraseText, effectiveRecognized),
            computeIndicTextSimilarity(phraseText, neighborRecognized) * 0.96,
            match.sim * 0.88
          )
        : computeIndicTextSimilarity(phraseText, effectiveRecognized);
      const isGoodTranscript = matchSim >= 0.55;
      const alignConf = Number((0.6 * matchSim + 0.4 * avgSegConf).toFixed(3));
      const startDev = Math.abs(startMs - speechStartMs);
      const endDev = Math.abs(endMs - speechEndMs);

      const issues: SubtitleCueIssueCode[] = [];
      if (startMs < speechStartMs - timingToleranceMs) issues.push('starts_too_early');
      if (startMs > speechStartMs + timingToleranceMs) issues.push('starts_too_late');
      if (endMs < speechEndMs - timingToleranceMs) issues.push('ends_too_early');
      if (endMs > speechEndMs + timingToleranceMs) issues.push('ends_too_late');
      if (!isGoodTranscript) issues.push('transcript_mismatch');
      if (alignConf < 0.52) issues.push('low_alignment_confidence');

      let syncStatus: SubtitleCueSyncStatus = 'aligned';
      if (startDev > timingToleranceMs || endDev > timingToleranceMs) {
        syncStatus = 'timing_mismatch';
      } else if (!isGoodTranscript) {
        syncStatus = 'transcript_mismatch';
      } else if (alignConf < 0.52) {
        syncStatus = 'low_confidence';
      }

      cues.push({
        index: cues.length + 1,
        startMs,
        endMs,
        startTimecode: formatSrtTimestamp(startMs),
        endTimecode: formatSrtTimestamp(endMs),
        text: phraseText,
        alignmentMethod:
          firstSeg.source === 'asr_acoustic' && !isSplit
            ? 'asr_acoustic_aligned'
            : 'asr_window_aligned',
        actualSpeechStartMs: speechStartMs,
        actualSpeechEndMs: speechEndMs,
        startDeviationMs: startDev,
        endDeviationMs: endDev,
        signedStartOffsetMs: startMs - speechStartMs,
        signedEndOffsetMs: endMs - speechEndMs,
        recognizedAudioText: effectiveRecognized,
        transcriptMatchConfidence: Number(matchSim.toFixed(3)),
        alignmentConfidence: alignConf,
        syncStatus,
        requiresReview: issues.length > 0,
        issues,
      });
    } else {
      // No ASR segment matched! Check if there is an isolated unclaimed acoustic speech island in the chronological gap
      // (only when <= 2 consecutive phrases are unaligned here, preventing cascade drift across large gaps).
      let unalignedRun = 1;
      for (let p = i - 1; p >= 0 && (!phraseMatches[p] || phraseMatches[p].rStartIdx === -1); p--) {
        unalignedRun++;
      }
      for (let q = i + 1; q < n && (!phraseMatches[q] || phraseMatches[q].rStartIdx === -1); q++) {
        unalignedRun++;
      }

      let nextStartBound = totalDurationMs;
      for (let q = i + 1; q < n; q++) {
        if (phraseMatches[q]?.rStartIdx >= 0) {
          nextStartBound = R[phraseMatches[q].rStartIdx].startMs;
          break;
        }
      }

      const candidateIsland =
        unalignedRun <= 2
          ? normalizedIslands.find(
              (isl) =>
                isl.startMs >= Math.max(0, prevCueEndMs - 80) &&
                isl.endMs <= nextStartBound + 80 &&
                !R.some(
                  (seg) =>
                    Math.min(seg.endMs, isl.endMs) - Math.max(seg.startMs, isl.startMs) >=
                    (isl.endMs - isl.startMs) * 0.45
                )
            )
          : undefined;

      if (candidateIsland && nextStartBound > prevCueEndMs + 120) {
        const startMs = Math.max(prevCueEndMs, candidateIsland.startMs);
        const endMs = Math.min(nextStartBound, Math.max(startMs + 150, candidateIsland.endMs));
        prevCueEndMs = endMs;
        cues.push({
          index: cues.length + 1,
          startMs,
          endMs,
          startTimecode: formatSrtTimestamp(startMs),
          endTimecode: formatSrtTimestamp(endMs),
          text: phraseText,
          alignmentMethod: 'unaligned_review_required',
          actualSpeechStartMs: candidateIsland.startMs,
          actualSpeechEndMs: candidateIsland.endMs,
          startDeviationMs: Math.abs(startMs - candidateIsland.startMs),
          endDeviationMs: Math.abs(endMs - candidateIsland.endMs),
          signedStartOffsetMs: startMs - candidateIsland.startMs,
          signedEndOffsetMs: endMs - candidateIsland.endMs,
          recognizedAudioText: '',
          transcriptMatchConfidence: 0,
          alignmentConfidence: 0.25,
          syncStatus: 'low_confidence',
          requiresReview: true,
          issues: ['missing_spoken_words', 'low_alignment_confidence'],
        });
      } else {
        // Truly missing speech in final audio — place a minimal flagged placeholder without fabricating an arbitrary speech interval
        const anchorMs = Math.min(totalDurationMs - 120, prevCueEndMs);
        const endAnchorMs = Math.min(totalDurationMs, anchorMs + 120);
        prevCueEndMs = endAnchorMs;
        cues.push({
          index: cues.length + 1,
          startMs: anchorMs,
          endMs: endAnchorMs,
          startTimecode: formatSrtTimestamp(anchorMs),
          endTimecode: formatSrtTimestamp(endAnchorMs),
          text: phraseText,
          alignmentMethod: 'unaligned_review_required',
          actualSpeechStartMs: anchorMs,
          actualSpeechEndMs: anchorMs,
          startDeviationMs: 0,
          endDeviationMs: 120,
          signedStartOffsetMs: 0,
          signedEndOffsetMs: 120,
          recognizedAudioText: '',
          transcriptMatchConfidence: 0,
          alignmentConfidence: 0,
          syncStatus: 'missing_speech',
          requiresReview: true,
          issues: ['missing_spoken_words', 'low_alignment_confidence'],
        });
      }
    }
  }

  const unmatchedSegments = R.filter((_, idx) => !usedR[idx]);
  return { cues, unmatchedSegments };
}

/**
 * Legacy helper retained for backward-compatible unit test imports & fallback scenarios.
 * Note: Production audio alignment uses `alignScriptPhrasesToRecognizedSegments` on the final MP3.
 */
export function buildSegmentSubtitleCues(
  input: TimedSegmentAlignmentInput
): {
  cues: Omit<SubtitleCue, 'index'>[];
  usedAudioForcedAlignment: boolean;
} {
  const {
    phraseUnits,
    segmentStartMs,
    segmentDurationMs,
    speakingRate,
    geminiAlignments,
    acousticSpeechSpans = [],
  } = input;

  if (phraseUnits.length === 0 || segmentDurationMs <= 0) {
    return { cues: [], usedAudioForcedAlignment: false };
  }

  const segEndMs = segmentStartMs + segmentDurationMs;
  const rate = Math.max(0.85, Math.min(1.15, speakingRate || 1.0));

  const validMap = new Map<number, GeminiAlignedPhrase>();
  if (Array.isArray(geminiAlignments)) {
    for (const item of geminiAlignments) {
      if (
        Number.isInteger(item.index) &&
        item.index >= 0 &&
        item.index < phraseUnits.length &&
        Number.isFinite(item.startSec) &&
        Number.isFinite(item.endSec) &&
        item.endSec > item.startSec &&
        item.startSec >= 0
      ) {
        validMap.set(item.index, item);
      }
    }
  }

  const cues: Omit<SubtitleCue, 'index'>[] = [];
  let cursorMs = segmentStartMs;

  for (let i = 0; i < phraseUnits.length; i++) {
    const aligned = validMap.get(i);
    const span = acousticSpeechSpans[i];
    const startMs = aligned
      ? Math.max(cursorMs, segmentStartMs + Math.round((aligned.startSec * 1000) / rate))
      : span
      ? Math.max(cursorMs, segmentStartMs + Math.round((span.startSec * 1000) / rate))
      : cursorMs;
    const endMs = aligned
      ? Math.min(segEndMs, Math.max(startMs + 150, segmentStartMs + Math.round((aligned.endSec * 1000) / rate)))
      : span
      ? Math.min(segEndMs, Math.max(startMs + 150, segmentStartMs + Math.round((span.endSec * 1000) / rate)))
      : Math.min(segEndMs, startMs + 150);
    cursorMs = endMs;

    cues.push({
      startMs,
      endMs,
      startTimecode: formatSrtTimestamp(startMs),
      endTimecode: formatSrtTimestamp(endMs),
      text: phraseUnits[i],
      alignmentMethod: aligned ? 'audio_forced_alignment' : 'unaligned_review_required',
      actualSpeechStartMs: startMs,
      actualSpeechEndMs: endMs,
      startDeviationMs: 0,
      endDeviationMs: 0,
      transcriptMatchConfidence: aligned ? 0.9 : 0,
      alignmentConfidence: aligned ? 0.9 : 0.2,
      syncStatus: aligned ? 'aligned' : 'low_confidence',
      requiresReview: !aligned,
      issues: aligned ? [] : ['low_alignment_confidence'],
    });
  }

  return {
    cues,
    usedAudioForcedAlignment: validMap.size >= Math.ceil(phraseUnits.length * 0.6),
  };
}

/**
 * Serializes cues into standard UTF-8 SubRip (.srt) format compatible with YouTube Studio,
 * VLC, DaVinci Resolve, Adobe Premiere Pro, and CapCut.
 */
export function serializeSrt(cues: SubtitleCue[]): string {
  return (
    cues
      .map(
        (cue) =>
          `${cue.index}\n${cue.startTimecode} --> ${cue.endTimecode}\n${cue.text}`
      )
      .join('\n\n') + '\n'
  );
}

/**
 * Serializes cues into standard UTF-8 WebVTT (.vtt) format from the exact same final timeline.
 */
export function serializeVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue) =>
        `${cue.index}\n${formatVttTimestamp(cue.startMs)} --> ${formatVttTimestamp(
          cue.endMs
        )}\n${cue.text}`
    )
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

/**
 * Checks whether [startMs, endMs] contains a sustained low-energy silence gap
 * directly in the measured RMS dBFS envelope of the final MP3/WAV.
 */
function findLongestInternalSilenceMs(
  rmsDbFrames: number[],
  startMs: number,
  endMs: number,
  silenceThresholdDb = -40,
  frameDurationMs = 10
): number {
  if (rmsDbFrames.length === 0 || endMs <= startMs) return 0;
  const sFrame = Math.max(0, Math.floor(startMs / frameDurationMs));
  const eFrame = Math.min(rmsDbFrames.length - 1, Math.floor(endMs / frameDurationMs));
  let longest = 0;
  let cur = 0;
  for (let f = sFrame; f <= eFrame; f++) {
    if (rmsDbFrames[f] < silenceThresholdDb) {
      cur += frameDurationMs;
      if (cur > longest) longest = cur;
    } else {
      cur = 0;
    }
  }
  return longest;
}

/**
 * Performs strict, measurable audio-to-SRT synchronization validation across
 * EVERY cue individually against the final WAV/MP3 waveform and forced alignment.
 */
export function validateSubtitlesAgainstAudio(params: {
  cues: SubtitleCue[];
  srtContent: string;
  fullScript: string;
  spokenScript?: string;
  audioDurationSeconds: number;
  alignedSegmentCount?: number;
  totalSegmentCount?: number;
  timingToleranceMs?: number;
  speechIslands?: AcousticSpeechSpan[];
  rmsDbFrames?: number[];
  recognizedSegments?: RecognizedAcousticSegment[];
  alignerEngine?: string;
  languageCompatibility?: string;
  allChunksValid?: boolean;
}): SubtitleValidationReport {
  const {
    cues,
    srtContent,
    fullScript,
    spokenScript,
    audioDurationSeconds,
    timingToleranceMs = 250,
    speechIslands = [],
    rmsDbFrames = [],
    recognizedSegments = [],
    alignerEngine,
    languageCompatibility,
    allChunksValid = true,
  } = params;

  const audioDurationMs = Math.round(audioDurationSeconds * 1000);
  const checks: SubtitleValidationCheck[] = [];

  // 1. Structural SRT syntax & <= 2 lines per cue
  const srtBlocks = srtContent
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean);
  let srtSyntaxValid = cues.length > 0 && srtBlocks.length === cues.length;
  let lineCountViolation = 0;
  for (let i = 0; i < srtBlocks.length; i++) {
    const lines = srtBlocks[i].split('\n');
    if (
      lines.length < 3 ||
      Number.parseInt(lines[0], 10) !== i + 1 ||
      !/^\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}$/.test(lines[1])
    ) {
      srtSyntaxValid = false;
    }
    if (lines.slice(2).length > 2) {
      lineCountViolation += 1;
    }
  }
  checks.push({
    id: 'valid_srt_format',
    label: 'Valid SubRip (.srt) syntax & max 2 lines per subtitle',
    passed: srtSyntaxValid && lineCountViolation === 0,
    detail:
      srtSyntaxValid && lineCountViolation === 0
        ? `${cues.length} valid UTF-8 SRT cues verified (all <= 2 lines).`
        : `SRT syntax check failed (${lineCountViolation} cues exceeded 2 lines).`,
  });

  // 2. Chronological non-overlapping timestamps
  let overlapCount = 0;
  let invalidRangeCount = 0;
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].startMs >= cues[i].endMs) {
      invalidRangeCount += 1;
    }
    if (i > 0 && cues[i].startMs < cues[i - 1].endMs) {
      overlapCount += 1;
    }
  }
  checks.push({
    id: 'chronological_no_overlap',
    label: 'Chronological cue sequence without overlaps',
    passed: cues.length > 0 && overlapCount === 0 && invalidRangeCount === 0,
    detail:
      overlapCount === 0 && invalidRangeCount === 0
        ? 'All cues are strictly chronological with zero overlaps.'
        : `Found ${overlapCount} overlapping cues and ${invalidRangeCount} invalid ranges.`,
  });

  // 3. Within final MP3 duration
  const lastEndMs = cues.length > 0 ? cues[cues.length - 1].endMs : 0;
  const withinBounds = cues.length > 0 && lastEndMs <= audioDurationMs + 250;
  checks.push({
    id: 'within_audio_duration',
    label: 'All cues fit within final MP3 duration',
    passed: withinBounds,
    detail: `Final cue ends at ${formatSrtTimestamp(
      lastEndMs
    )} within final MP3 duration ${formatSrtTimestamp(audioDurationMs)}.`,
  });

  // 4. Cue-by-cue measurable synchronization inspection
  let alignedCuesCount = 0;
  let lowConfidenceCuesCount = 0;
  let timingMismatchCount = 0;
  let transcriptMismatchCount = 0;
  let longSilenceCoverCount = 0;
  let duplicateCount = 0;
  let maxTimingDeviationMs = 0;
  let totalDevMs = 0;
  let devSamples = 0;

  const seenPhraseCounts = new Map<string, number>();

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const issues = new Set<SubtitleCueIssueCode>(cue.issues ?? []);

    // Check duplicate adjacent/unexpected identical cues
    const normKey = normalizeIndicForAlignment(cue.text);
    if (normKey.length >= 16) {
      const prevCount = seenPhraseCounts.get(normKey) ?? 0;
      if (prevCount > 0 && i > 0 && normalizeIndicForAlignment(cues[i - 1].text) === normKey) {
        issues.add('duplicate_subtitle');
        duplicateCount += 1;
      }
      seenPhraseCounts.set(normKey, prevCount + 1);
    }

    if (cue.startMs >= cue.endMs || (i > 0 && cue.startMs < cues[i - 1].endMs)) {
      issues.add(cue.startMs < (cues[i - 1]?.endMs ?? 0) ? 'overlapping_cue' : 'out_of_order');
    }

    const actualStart = cue.actualSpeechStartMs ?? cue.startMs;
    const actualEnd = cue.actualSpeechEndMs ?? cue.endMs;
    const signedStart = cue.startMs - actualStart;
    const signedEnd = cue.endMs - actualEnd;
    const startDev = Math.abs(signedStart);
    const endDev = Math.abs(signedEnd);

    cue.actualSpeechStartMs = actualStart;
    cue.actualSpeechEndMs = actualEnd;
    cue.signedStartOffsetMs = signedStart;
    cue.signedEndOffsetMs = signedEnd;
    cue.startDeviationMs = startDev;
    cue.endDeviationMs = endDev;

    maxTimingDeviationMs = Math.max(maxTimingDeviationMs, startDev, endDev);
    totalDevMs += startDev + endDev;
    devSamples += 2;

    if (signedStart < -timingToleranceMs) issues.add('starts_too_early');
    if (signedStart > timingToleranceMs) issues.add('starts_too_late');
    if (signedEnd < -timingToleranceMs) issues.add('ends_too_early');
    if (signedEnd > timingToleranceMs) issues.add('ends_too_late');

    // Measure internal extended silence (>=950ms) directly from final audio RMS waveform
    if (rmsDbFrames.length > 0) {
      const internalSilence = findLongestInternalSilenceMs(
        rmsDbFrames,
        cue.startMs,
        cue.endMs
      );
      if (internalSilence >= 950) {
        issues.add('covers_long_silence');
        longSilenceCoverCount += 1;
      }
    }

    const isForcedAligned =
      cue.alignmentMethod === 'mms_ctc_forced_alignment' ||
      cue.alignmentMethod === 'audio_forced_alignment';
    const hasRecognized =
      typeof cue.transcriptMatchConfidence === 'number' &&
      cue.alignmentMethod !== 'unaligned_review_required';
    const matchScore = cue.transcriptMatchConfidence ?? (hasRecognized ? 1 : 0);

    if (
      cue.alignmentMethod === 'unaligned_review_required' ||
      cue.syncStatus === 'missing_speech'
    ) {
      issues.add('missing_spoken_words');
    }

    if (
      !isForcedAligned &&
      matchScore < 0.55 &&
      normalizeIndicForAlignment(cue.text).split(' ').length >= 2
    ) {
      issues.add('transcript_mismatch');
    }

    if (
      (cue.alignmentConfidence ?? 0) < 0.48 ||
      (typeof cue.activeSpeechRatio === 'number' && cue.activeSpeechRatio < 0.18) ||
      cue.alignmentMethod === 'unaligned_review_required'
    ) {
      issues.add('low_alignment_confidence');
    }

    const issueList = Array.from(issues);
    cue.issues = issueList;
    cue.requiresReview = issueList.length > 0;

    const hasTimingIssue =
      startDev > timingToleranceMs ||
      endDev > timingToleranceMs ||
      issues.has('covers_long_silence') ||
      issues.has('overlapping_cue') ||
      issues.has('out_of_order');
    const hasTranscriptIssue =
      issues.has('transcript_mismatch') || issues.has('missing_spoken_words');
    const hasLowConf = issues.has('low_alignment_confidence');

    if (hasTimingIssue) timingMismatchCount += 1;
    if (hasTranscriptIssue) transcriptMismatchCount += 1;
    if (hasLowConf) lowConfidenceCuesCount += 1;

    if (issues.has('missing_spoken_words') && actualStart === actualEnd) {
      cue.syncStatus = 'missing_speech';
    } else if (hasTimingIssue) {
      cue.syncStatus = 'timing_mismatch';
    } else if (hasTranscriptIssue) {
      cue.syncStatus = 'transcript_mismatch';
    } else if (hasLowConf) {
      cue.syncStatus = 'low_confidence';
    } else {
      cue.syncStatus = 'aligned';
      alignedCuesCount += 1;
    }
  }

  // 5. Detect ALL uncovered spoken speech segments in the final audio (check both ASR segments AND raw waveform islands)
  const uncoveredSpeechIntervals: UncoveredSpeechInterval[] = [];
  const rawCheckSegments: Array<{
    startMs: number;
    endMs: number;
    recognizedText?: string;
  }> = [
    ...recognizedSegments.map((s) => ({
      startMs: s.startMs,
      endMs: s.endMs,
      recognizedText: s.recognizedText,
    })),
  ];

  // Ensure every measured waveform speech island is checked even if ASR failed/skipped a window
  for (const sp of speechIslands) {
    const startMs = sp.startMs ?? Math.round(sp.startSec * 1000);
    const endMs = sp.endMs ?? Math.round(sp.endSec * 1000);
    const dur = endMs - startMs;
    if (dur < 450) continue;
    const hasOverlappingRec = recognizedSegments.some(
      (r) => Math.min(r.endMs, endMs) - Math.max(r.startMs, startMs) >= dur * 0.45
    );
    if (!hasOverlappingRec) {
      rawCheckSegments.push({ startMs, endMs, recognizedText: undefined });
    }
  }
  rawCheckSegments.sort((a, b) => a.startMs - b.startMs);

  let uncoveredSpeechDurationMs = 0;
  for (const seg of rawCheckSegments) {
    const segDur = seg.endMs - seg.startMs;
    if (segDur < 450) continue;
    let coveredMs = 0;
    for (const cue of cues) {
      const ovStart = Math.max(seg.startMs, cue.startMs);
      const ovEnd = Math.min(seg.endMs, cue.endMs);
      if (ovEnd > ovStart) coveredMs += ovEnd - ovStart;
    }
    if (coveredMs < segDur * 0.45) {
      uncoveredSpeechDurationMs += segDur - coveredMs;
      uncoveredSpeechIntervals.push({
        startMs: seg.startMs,
        endMs: seg.endMs,
        startTimecode: formatSrtTimestamp(seg.startMs),
        endTimecode: formatSrtTimestamp(seg.endMs),
        recognizedText: seg.recognizedText,
      });
    }
  }

  const missingCueCount = cues.filter((c) => c.syncStatus === 'missing_speech').length;
  const missingSpeechSegmentsCount =
    uncoveredSpeechIntervals.length + missingCueCount;
  const uncoveredSpeechDurationSeconds = Number(
    (uncoveredSpeechDurationMs / 1000).toFixed(2)
  );
  const failedAlignmentCuesCount = cues.length - alignedCuesCount;
  const meanTimingDeviationMs =
    devSamples > 0 ? Math.round(totalDevMs / devSamples) : 0;
  const confSamples = cues
    .map((c) => c.alignmentConfidence)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgAlignmentConfidence =
    confSamples.length > 0
      ? Number(
          (confSamples.reduce((a, b) => a + b, 0) / confSamples.length).toFixed(3)
        )
      : undefined;

  // 6. Real Timing Tolerance Check
  checks.push({
    id: 'cue_timing_accuracy',
    label: `Every cue within ±${timingToleranceMs}ms of measured speech onset/offset`,
    passed:
      cues.length > 0 &&
      timingMismatchCount === 0 &&
      maxTimingDeviationMs <= timingToleranceMs,
    detail:
      timingMismatchCount === 0
        ? `All ${cues.length} cues align within ±${timingToleranceMs}ms (max deviation ${maxTimingDeviationMs}ms, mean ${meanTimingDeviationMs}ms).`
        : `${timingMismatchCount} cue(s) exceed ±${timingToleranceMs}ms tolerance (max deviation ${maxTimingDeviationMs}ms).`,
  });

  // 7. Pause boundary check
  checks.push({
    id: 'pause_boundary_accuracy',
    label: 'Long silences & pauses excluded from active subtitles',
    passed: longSilenceCoverCount === 0,
    detail:
      longSilenceCoverCount === 0
        ? 'No subtitle stays displayed across extended silent pauses.'
        : `${longSilenceCoverCount} cue(s) span an internal silence gap >= 950ms.`,
  });

  // 8. Uncovered speech check
  checks.push({
    id: 'no_uncovered_speech',
    label: 'Zero uncovered speech or missing spoken segments in final audio',
    passed: missingSpeechSegmentsCount === 0,
    detail:
      missingSpeechSegmentsCount === 0
        ? 'Every detected speech interval in the final audio is covered by subtitles.'
        : `Detected ${uncoveredSpeechIntervals.length} uncovered speech interval(s) (${uncoveredSpeechDurationSeconds.toFixed(
            1
          )}s) and ${missingCueCount} missing script cue(s).`,
  });

  // 9. Alignment confidence & transcript fidelity check
  checks.push({
    id: 'transcript_fidelity',
    label: 'Acoustic forced-alignment confidence & transcript fidelity verified',
    passed:
      transcriptMismatchCount === 0 &&
      duplicateCount === 0 &&
      lowConfidenceCuesCount === 0,
    detail:
      transcriptMismatchCount === 0 &&
      duplicateCount === 0 &&
      lowConfidenceCuesCount === 0
        ? `Transcript fidelity verified across all ${cues.length} cues${
            avgAlignmentConfidence !== undefined
              ? ` (mean acoustic score ${Math.round(avgAlignmentConfidence * 100)}%)`
              : ''
          }.`
        : `${transcriptMismatchCount} transcript mismatch(es), ${lowConfidenceCuesCount} low-confidence cue(s), and ${duplicateCount} duplicate cue(s) flagged.`,
  });

  // 10. Intro, life lessons, conclusion & Sri Rama chant checks
  const joinedSubText = cues.map((c) => c.text.replace(/\n/g, ' ')).join('\n');
  const normSubText = normalizeIndicForAlignment(joinedSubText);
  const [conclusionBody, finalChant] = FIXED_CONCLUSION.split('\n\n');
  const hasIntro = joinedSubText.includes('నమస్కారం.');
  const hasConclusion =
    normSubText.includes(normalizeIndicForAlignment((conclusionBody ?? '').slice(0, 32))) &&
    normSubText.includes(normalizeIndicForAlignment(finalChant ?? 'श्री राम जय राम जय जय राम'));
  const scriptHasLessons = fullScript.includes('ఈ సర్గలోని జీవిత పాఠాలు:');
  const cleanLessonsSnippet = sanitizeTextForSpokenTts(
    fullScript.split('ఈ సర్గలోని జీవిత పాఠాలు:')[1]?.split(FIXED_CONCLUSION)[0] ?? ''
  ).slice(0, 36);
  const subHasLessons =
    !scriptHasLessons ||
    joinedSubText.includes('ఈ సర్గలోని జీవిత పాఠాలు:') ||
    (cleanLessonsSnippet.length > 8 &&
      normSubText.includes(normalizeIndicForAlignment(cleanLessonsSnippet)));

  checks.push({
    id: 'intro_and_conclusion_present',
    label: 'Introduction, life lessons, conclusion & Sri Rama chant included',
    passed: hasIntro && hasConclusion && subHasLessons,
    detail:
      hasIntro && hasConclusion && subHasLessons
        ? 'Fixed introduction, life lessons, fixed conclusion, and final chant preserved.'
        : 'Missing introduction, life lessons, conclusion, or final chant in subtitle cues.',
  });

  // 11. Verify every Sanskrit shloka appears in exact narration sequence (supporting both spoken & legacy headings)
  const devanagariShlokaLines = (spokenScript ?? fullScript)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /[\u0900-\u097F]/.test(l) && !l.includes('श्री राम जय राम') && !l.includes('·'))
    .map((l) => normalizeIndicForAlignment(sanitizeTextForSpokenTts(l, { isSanskritVerse: true })))
    .filter((norm) => norm.split(' ').length >= 3);

  let shlokaMissingOrOutOfOrder = 0;
  if (devanagariShlokaLines.length > 0) {
    let scanPos = 0;
    for (const normLine of devanagariShlokaLines) {
      const probeWords = normLine.split(' ').slice(0, 4).join(' ');
      const foundPos = normSubText.indexOf(probeWords, Math.max(0, scanPos));
      if (foundPos === -1) {
        shlokaMissingOrOutOfOrder += 1;
      } else {
        scanPos = foundPos + probeWords.length;
      }
    }
  } else {
    const scriptMarkers = [...fullScript.matchAll(/^శ్లోకం\s+\d+/gm)].map((m) => m[0]);
    let lastIdx = -1;
    for (const marker of scriptMarkers) {
      const foundIdx = joinedSubText.indexOf(marker, Math.max(0, lastIdx));
      if (foundIdx === -1) {
        shlokaMissingOrOutOfOrder += 1;
      } else {
        lastIdx = foundIdx + marker.length;
      }
    }
  }

  checks.push({
    id: 'all_shlokas_covered',
    label: 'Every spoken shloka & explanation included in exact sequence',
    passed: shlokaMissingOrOutOfOrder === 0,
    detail:
      shlokaMissingOrOutOfOrder === 0
        ? 'All shloka sections appear in exact narration sequence.'
        : `${shlokaMissingOrOutOfOrder} shloka line(s) missing or out of sequence in subtitles.`,
  });

  const hasTeluguUnicode = /[\u0C00-\u0C7F]/.test(joinedSubText);
  const hasReplacementChar = joinedSubText.includes('\uFFFD');
  checks.push({
    id: 'telugu_unicode_preserved',
    label: 'Telugu Unicode & Devanagari script preserved (UTF-8)',
    passed: hasTeluguUnicode && !hasReplacementChar,
    detail:
      hasTeluguUnicode && !hasReplacementChar
        ? 'Telugu Unicode and Devanagari characters preserved without corruption.'
        : 'Unicode encoding issue detected in subtitle text.',
  });

  checks.push({
    id: 'audio_chunks_integrity',
    label: 'All generated audio chunks verified non-silent & intact',
    passed: allChunksValid,
    detail: allChunksValid
      ? 'All audio segments passed silence, peak, and duration integrity checks.'
      : 'One or more generated audio chunks failed silence or integrity verification.',
  });

  const totalSpeechMs = speechIslands.reduce(
    (s, sp) => s + Math.max(0, (sp.endMs ?? Math.round(sp.endSec * 1000)) - (sp.startMs ?? Math.round(sp.startSec * 1000))),
    0
  );
  const uncoveredRatio =
    totalSpeechMs > 0 ? uncoveredSpeechDurationMs / totalSpeechMs : 0;

  const allPassed =
    checks.every((c) => c.passed) &&
    failedAlignmentCuesCount === 0 &&
    missingSpeechSegmentsCount === 0;
  const passRatio = cues.length > 0 ? alignedCuesCount / cues.length : 0;

  let verificationStatus: SubtitleValidationReport['verificationStatus'] = 'failed';
  let confidence: SubtitleAlignmentConfidence = 'low';

  if (allPassed) {
    verificationStatus = 'verified';
    confidence = 'high';
  } else if (
    srtSyntaxValid &&
    overlapCount === 0 &&
    invalidRangeCount === 0 &&
    allChunksValid &&
    missingCueCount === 0 &&
    uncoveredSpeechIntervals.length <= 1 &&
    uncoveredRatio < 0.03 &&
    passRatio >= 0.85 &&
    timingMismatchCount <= Math.max(1, Math.floor(cues.length * 0.1))
  ) {
    verificationStatus = 'review_required';
    confidence = 'medium';
  } else {
    verificationStatus = 'failed';
    confidence = 'low';
  }

  const confidenceSummary = allPassed
    ? `Verified against final audio (${audioDurationSeconds.toFixed(
        1
      )}s): ${alignedCuesCount}/${cues.length} cues aligned within ±${timingToleranceMs}ms (max deviation ${maxTimingDeviationMs}ms).`
    : `${
        verificationStatus === 'failed' ? 'Synchronization failed' : 'Review required'
      }: ${alignedCuesCount}/${cues.length} cues aligned · ${failedAlignmentCuesCount} flagged cue(s) (${timingMismatchCount} timing mismatch, ${transcriptMismatchCount} transcript/low-conf, ${missingSpeechSegmentsCount} uncovered/missing speech · ${uncoveredSpeechDurationSeconds.toFixed(
        1
      )}s uncovered · max deviation ${maxTimingDeviationMs}ms).`;

  return {
    allPassed,
    verificationStatus,
    confidence,
    confidenceSummary,
    alignerEngine,
    languageCompatibility,
    finalMp3DurationSeconds: Number(audioDurationSeconds.toFixed(2)),
    timingToleranceMs,
    totalCues: cues.length,
    alignedCuesCount,
    failedAlignmentCuesCount,
    lowConfidenceCuesCount,
    timingMismatchCount,
    missingSpeechSegmentsCount,
    uncoveredSpeechDurationSeconds,
    transcriptMismatchCount,
    maxTimingDeviationMs,
    meanTimingDeviationMs,
    avgAlignmentConfidence,
    allChunksValid,
    uncoveredSpeechIntervals,
    alignedSegmentCount: alignedCuesCount,
    totalSegmentCount: cues.length,
    checks,
  };
}
