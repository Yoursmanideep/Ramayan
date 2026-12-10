import { resolveFfmpegBin, resolveFfprobeBin } from '../ffmpegBins';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  type AcousticSpeechSpan,
  estimateSpokenWordWeight,
  extractSpeechIslandsFromRmsDb,
  findAcousticEnergyValleyMs,
} from '../../src/utils/subtitleUtils.ts';

const execFileAsync = promisify(execFile);

export interface WaveformAlignedWord {
  word: string;
  startSec: number;
  endSec: number;
  confidence: number;
}

export interface WaveformAlignedCue {
  index: number;
  text: string;
  startSec: number;
  endSec: number;
  confidence: number;
  activeRatio: number;
  peakDb: number;
  actualSpeechStartSec: number;
  actualSpeechEndSec: number;
  wordTimings?: WaveformAlignedWord[];
  unaligned?: boolean;
}

export interface WaveformChunkSpec {
  chunkIndex: number;
  startSec: number;
  endSec: number;
  phraseStartIdx: number;
  phraseEndIdx: number;
}

export interface WaveformAlignerOutput {
  alignerEngine: string;
  languageCompatibility: string;
  audioDurationSeconds: number;
  totalDurationMs: number;
  speechOnsetDb: number;
  speechContinueDb: number;
  rmsDbFrames: number[];
  speechIslands: AcousticSpeechSpan[];
  uncoveredIslands: AcousticSpeechSpan[];
  cues: WaveformAlignedCue[];
}

function estimateSpokenPhraseWeight(text: string): number {
  const words = text.replace(/\n/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1.8;
  let total = 0;
  for (const w of words) {
    total += estimateSpokenWordWeight(w);
  }
  return Math.max(2.0, total);
}

function computeSpeechThresholds(rmsDbFrames: number[]): {
  speechOnsetDb: number;
  speechContinueDb: number;
} {
  if (rmsDbFrames.length === 0) {
    return { speechOnsetDb: -38, speechContinueDb: -42 };
  }
  const sorted = [...rmsDbFrames].sort((a, b) => a - b);
  const p15 = sorted[Math.floor(sorted.length * 0.15)] ?? -60;
  const p85 = sorted[Math.floor(sorted.length * 0.85)] ?? -20;
  const noiseFloorDb = Math.max(-68, Math.min(-34, p15));
  const speechOnsetDb = Math.max(
    -38,
    Math.min(-22, Math.max(noiseFloorDb + 12, p85 - 16))
  );
  return { speechOnsetDb, speechContinueDb: speechOnsetDb - 4 };
}

function measureActiveRatioAndPeakMs(
  rmsDbFrames: number[],
  startMs: number,
  endMs: number,
  continueDb: number,
  frameMs = 10
): { activeRatio: number; peakDb: number } {
  if (rmsDbFrames.length === 0 || endMs <= startMs) {
    return { activeRatio: 0, peakDb: -90 };
  }
  const f0 = Math.max(0, Math.floor(startMs / frameMs));
  const f1 = Math.min(rmsDbFrames.length - 1, Math.ceil(endMs / frameMs));
  if (f1 < f0) return { activeRatio: 0, peakDb: -90 };
  let active = 0;
  let peakDb = -90;
  const count = f1 - f0 + 1;
  for (let f = f0; f <= f1; f++) {
    const db = rmsDbFrames[f];
    if (db >= continueDb) active += 1;
    if (db > peakDb) peakDb = db;
  }
  return {
    activeRatio: count > 0 ? active / count : 0,
    peakDb,
  };
}

function trimEdgeSilencesMs(
  rmsDbFrames: number[],
  startMs: number,
  endMs: number,
  minBoundMs: number,
  continueDb: number,
  frameMs = 10
): { startMs: number; endMs: number } {
  if (rmsDbFrames.length === 0 || endMs <= startMs + 150) {
    return { startMs, endMs };
  }
  let fSt = Math.max(0, Math.floor(startMs / frameMs));
  let fEn = Math.min(rmsDbFrames.length - 1, Math.ceil(endMs / frameMs));
  if (fEn <= fSt + 15) return { startMs, endMs };

  let nextStartMs = startMs;
  let nextEndMs = endMs;

  let trimmedSt = fSt;
  while (trimmedSt < fEn - 12 && rmsDbFrames[trimmedSt] < continueDb) {
    trimmedSt += 1;
  }
  if ((trimmedSt - fSt) * frameMs >= 250) {
    nextStartMs = Math.max(
      minBoundMs,
      Math.min(nextEndMs - 120, Math.max(0, trimmedSt - 1) * frameMs)
    );
    fSt = Math.max(0, Math.floor(nextStartMs / frameMs));
  }

  let trimmedEn = fEn;
  while (trimmedEn > fSt + 12 && rmsDbFrames[trimmedEn] < continueDb) {
    trimmedEn -= 1;
  }
  if ((fEn - trimmedEn) * frameMs >= 250) {
    nextEndMs = Math.max(nextStartMs + 120, (trimmedEn + 2) * frameMs);
  }

  return { startMs: nextStartMs, endMs: nextEndMs };
}

function buildWordTimingsForSpan(
  phraseText: string,
  startSec: number,
  endSec: number,
  confidence: number
): WaveformAlignedWord[] {
  const words = phraseText.replace(/\n/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || endSec <= startSec) return [];
  const weights = words.map(estimateSpokenWordWeight);
  const totalW = Math.max(1, weights.reduce((a, b) => a + b, 0));
  const dur = endSec - startSec;
  let cursor = startSec;
  const out: WaveformAlignedWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const share = (weights[i] / totalW) * dur;
    const wEnd = i === words.length - 1 ? endSec : Math.min(endSec, cursor + share);
    out.push({
      word: words[i],
      startSec: Number(cursor.toFixed(4)),
      endSec: Number(Math.max(cursor + 0.02, wEnd).toFixed(4)),
      confidence: Number(confidence.toFixed(3)),
    });
    cursor = wEnd;
  }
  return out;
}

/**
 * Decodes any WAV/MP3 directly via ffmpeg to 16 kHz mono float32 PCM and returns
 * exact float duration and 10ms RMS dBFS frames.
 */
export async function decodeAudioTo10msRmsDb(audioPath: string): Promise<{
  durationSeconds: number;
  totalDurationMs: number;
  rmsDbFrames: number[];
}> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ramayana-rms-'));
  const pcmPath = path.join(tempDir, 'audio_16k.f32');
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        audioPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        'f32le',
        pcmPath,
      ],
      { maxBuffer: 8 * 1024 * 1024, timeout: 180_000 }
    );

    const buf = await fs.readFile(pcmPath);
    const totalSamples = Math.floor(buf.length / 4);
    if (totalSamples < 160) {
      throw new Error(`Decoded audio is empty or too short: ${path.basename(audioPath)}`);
    }

    const durationSeconds = totalSamples / 16000;
    const totalDurationMs = Math.round(durationSeconds * 1000);
    const samplesPerFrame = 160; // 10 ms @ 16 kHz
    const frameCount = Math.floor(totalSamples / samplesPerFrame);
    const rmsDbFrames = new Array<number>(frameCount);

    for (let f = 0; f < frameCount; f++) {
      let sumSq = 0;
      const baseByte = f * samplesPerFrame * 4;
      for (let s = 0; s < samplesPerFrame; s++) {
        const sample = buf.readFloatLE(baseByte + s * 4);
        sumSq += sample * sample;
      }
      const rms = Math.max(1e-5, Math.sqrt(sumSq / samplesPerFrame));
      rmsDbFrames[f] = Number((20 * Math.log10(rms)).toFixed(2));
    }

    return { durationSeconds, totalDurationMs, rmsDbFrames };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Pure monotonic DP + 10ms RMS energy-valley aligner mapping P ordered phrases onto
 * K measured acoustic speech islands inside a time-bounded window [windowStartMs, windowEndMs].
 */
export function alignPhrasesToAcousticIslands(params: {
  phrases: Array<{ index: number; text: string }>;
  islands: Array<{ startMs: number; endMs: number }>;
  rmsDbFrames: number[];
  windowStartMs: number;
  windowEndMs: number;
  speechOnsetDb: number;
  speechContinueDb: number;
  enforceDurationCeiling?: boolean;
}): WaveformAlignedCue[] {
  const {
    phrases,
    islands,
    rmsDbFrames,
    windowStartMs,
    windowEndMs,
    speechOnsetDb,
    speechContinueDb,
    enforceDurationCeiling = false,
  } = params;

  const P = phrases.length;
  if (P === 0) return [];

  const validIslands = islands
    .map((isl) => ({
      startMs: Math.max(windowStartMs, isl.startMs),
      endMs: Math.min(windowEndMs, isl.endMs),
    }))
    .filter((isl) => isl.endMs - isl.startMs >= 60);

  if (validIslands.length === 0) {
    let curMs = windowStartMs;
    return phrases.map((ph) => {
      const st = Math.min(windowEndMs - 120, curMs);
      const en = Math.min(windowEndMs, st + 120);
      curMs = en;
      return {
        index: ph.index,
        text: ph.text,
        startSec: Number((st / 1000).toFixed(4)),
        endSec: Number((en / 1000).toFixed(4)),
        confidence: 0,
        activeRatio: 0,
        peakDb: -90,
        actualSpeechStartSec: Number((st / 1000).toFixed(4)),
        actualSpeechEndSec: Number((st / 1000).toFixed(4)),
        wordTimings: [],
        unaligned: true,
      };
    });
  }

  const phraseWeights = phrases.map((p) => estimateSpokenPhraseWeight(p.text));
  const prefPW = new Array<number>(P + 1).fill(0);
  for (let i = 0; i < P; i++) prefPW[i + 1] = prefPW[i] + phraseWeights[i];

  // If standalone mode has significantly more speech duration than all phrases can reasonably speak,
  // cap the matched island prefix so remaining uncovered islands flag missing script/speech honestly.
  let usableIslands = validIslands;
  if (enforceDurationCeiling) {
    const totalSpeechSec =
      validIslands.reduce((s, isl) => s + (isl.endMs - isl.startMs), 0) / 1000;
    const totalChars = phrases.reduce(
      (s, p) => s + p.text.replace(/\s+/g, ' ').trim().length,
      0
    );
    // Natural Telugu/Sanskrit devotional speech stays within ~4-24 chars/sec (max ~0.26s per char + pauses).
    const maxPlausibleSpeechSec = Math.max(10, totalChars * 0.24 + P * 0.7);
    if (totalSpeechSec > maxPlausibleSpeechSec * 1.45) {
      const capped: typeof validIslands = [];
      let accSec = 0;
      for (const isl of validIslands) {
        const dSec = (isl.endMs - isl.startMs) / 1000;
        if (capped.length > 0 && accSec + dSec > maxPlausibleSpeechSec) {
          break;
        }
        capped.push(isl);
        accSec += dSec;
      }
      usableIslands = capped;
    }
  }

  const K = usableIslands.length;
  const islDurs = usableIslands.map((isl) => Math.max(80, isl.endMs - isl.startMs));
  const totalIslDur = Math.max(1, islDurs.reduce((s, d) => s + d, 0));
  const totalWeight = Math.max(1, prefPW[P]);
  const weightPerMs = totalWeight / totalIslDur;

  const prefID = new Array<number>(K + 1).fill(0);
  for (let k = 0; k < K; k++) prefID[k + 1] = prefID[k] + islDurs[k];

  const cuesOut: WaveformAlignedCue[] = [];

  if (K >= P) {
    // Case 1: At least as many acoustic speech islands as phrases -> DP maps each phrase i to islands [k0..k1-1]
    const dp: number[][] = Array.from({ length: P + 1 }, () =>
      new Array<number>(K + 1).fill(Number.POSITIVE_INFINITY)
    );
    const back: number[][] = Array.from({ length: P + 1 }, () =>
      new Array<number>(K + 1).fill(-1)
    );
    dp[0][0] = 0;

    const gapBonus = (phraseIdx: number, afterIslandIdx: number): number => {
      if (afterIslandIdx >= K - 1) return 0;
      const gapMs = Math.max(
        0,
        usableIslands[afterIslandIdx + 1].startMs - usableIslands[afterIslandIdx].endMs
      );
      const t = phrases[phraseIdx].text.trim();
      const endsMajor = /[.।॥!?…]["'”’)\]]*$/.test(t);
      const endsMinor = /[,;:–—]$/.test(t);
      if (endsMajor && gapMs >= 260) return -0.65;
      if (endsMajor && gapMs >= 140) return -0.35;
      if (endsMinor && gapMs >= 160) return -0.25;
      if (!endsMajor && !endsMinor && gapMs >= 420) return 0.25;
      return 0;
    };

    for (let i = 1; i <= P; i++) {
      const targetDurMs = phraseWeights[i - 1] / weightPerMs;
      const minK = i;
      const maxK = K - (P - i);
      for (let k = minK; k <= maxK; k++) {
        for (let prevK = i - 1; prevK < k; prevK++) {
          if (!Number.isFinite(dp[i - 1][prevK])) continue;
          const spanDur = prefID[k] - prefID[prevK];
          const durCost =
            Math.abs(spanDur - targetDurMs) / Math.max(250, targetDurMs * 0.45);
          const cost = dp[i - 1][prevK] + durCost + (i < P ? gapBonus(i - 1, k - 1) : 0);
          if (cost < dp[i][k]) {
            dp[i][k] = cost;
            back[i][k] = prevK;
          }
        }
      }
    }

    const bounds = new Array<number>(P + 1);
    bounds[0] = 0;
    bounds[P] = K;
    let curK = K;
    for (let i = P; i >= 1; i--) {
      bounds[i] = curK;
      curK = back[i][curK] >= 0 ? back[i][curK] : i - 1;
    }

    let prevCueEndMs = windowStartMs;
    for (let i = 0; i < P; i++) {
      const k0 = bounds[i];
      const k1 = Math.max(k0 + 1, bounds[i + 1]);
      let stMs = Math.max(prevCueEndMs, usableIslands[k0].startMs);
      let enMs = Math.max(stMs + 120, usableIslands[k1 - 1].endMs);
      const trimmed = trimEdgeSilencesMs(
        rmsDbFrames,
        stMs,
        enMs,
        prevCueEndMs,
        speechContinueDb
      );
      stMs = Math.max(prevCueEndMs, trimmed.startMs);
      enMs = Math.max(stMs + 120, Math.min(windowEndMs, trimmed.endMs));
      prevCueEndMs = enMs;

      const { activeRatio, peakDb } = measureActiveRatioAndPeakMs(
        rmsDbFrames,
        stMs,
        enMs,
        speechContinueDb
      );
      let conf = 0.88;
      if (peakDb < speechOnsetDb - 2 || activeRatio < 0.18) {
        conf = 0.25;
      } else {
        conf = Math.min(0.95, 0.72 + activeRatio * 0.25);
      }

      const startSec = Number((stMs / 1000).toFixed(4));
      const endSec = Number((enMs / 1000).toFixed(4));
      cuesOut.push({
        index: phrases[i].index,
        text: phrases[i].text,
        startSec,
        endSec,
        confidence: Number(conf.toFixed(3)),
        activeRatio: Number(activeRatio.toFixed(3)),
        peakDb: Number(peakDb.toFixed(2)),
        actualSpeechStartSec: startSec,
        actualSpeechEndSec: endSec,
        wordTimings: buildWordTimingsForSpan(phrases[i].text, startSec, endSec, conf),
        unaligned: false,
      });
    }
  } else {
    // Case 2: Fewer acoustic speech islands than phrases (phrases spoken in continuous breath groups)
    // DP groups phrases [p0..p1-1] onto each acoustic island k, then splits within the island at 10ms energy valleys.
    const dp: number[][] = Array.from({ length: K + 1 }, () =>
      new Array<number>(P + 1).fill(Number.POSITIVE_INFINITY)
    );
    const back: number[][] = Array.from({ length: K + 1 }, () =>
      new Array<number>(P + 1).fill(-1)
    );
    dp[0][0] = 0;

    for (let k = 1; k <= K; k++) {
      const targetW = islDurs[k - 1] * weightPerMs;
      const minP = k;
      const maxP = P - (K - k);
      for (let i = minP; i <= maxP; i++) {
        for (let prevP = k - 1; prevP < i; prevP++) {
          if (!Number.isFinite(dp[k - 1][prevP])) continue;
          const groupW = prefPW[i] - prefPW[prevP];
          let cost =
            dp[k - 1][prevP] +
            Math.abs(groupW - targetW) / Math.max(4, targetW * 0.45);
          if (k < K) {
            const gapMs = Math.max(
              0,
              usableIslands[k].startMs - usableIslands[k - 1].endMs
            );
            const lastText = phrases[i - 1].text.trim();
            if (/[.।॥!?…]["'”’)\]]*$/.test(lastText) && gapMs >= 250) {
              cost -= 0.45;
            }
          }
          if (cost < dp[k][i]) {
            dp[k][i] = cost;
            back[k][i] = prevP;
          }
        }
      }
    }

    const pBounds = new Array<number>(K + 1);
    pBounds[0] = 0;
    pBounds[K] = P;
    let curP = P;
    for (let k = K; k >= 1; k--) {
      pBounds[k] = curP;
      curP = back[k][curP] >= 0 ? back[k][curP] : k - 1;
    }

    let prevCueEndMs = windowStartMs;
    for (let k = 0; k < K; k++) {
      const p0 = pBounds[k];
      const p1 = Math.max(p0 + 1, pBounds[k + 1]);
      const m = p1 - p0;
      const islStart = Math.max(prevCueEndMs, usableIslands[k].startMs);
      const islEnd = Math.max(islStart + m * 140, usableIslands[k].endMs);

      const groupWeights = phraseWeights.slice(p0, p1);
      const totalGW = Math.max(1, groupWeights.reduce((a, b) => a + b, 0));
      const islDurMs = islEnd - islStart;

      const cuts: number[] = [islStart];
      let cumW = 0;
      for (let c = 0; c < m - 1; c++) {
        cumW += groupWeights[c];
        const ratio = cumW / totalGW;
        const approxCutMs = Math.round(islStart + islDurMs * ratio);
        const minCutMs = cuts[c] + 140;
        const maxCutMs = islEnd - (m - c - 1) * 140;
        if (minCutMs >= maxCutMs) {
          cuts.push(Math.min(islEnd, minCutMs));
        } else {
          const radius = Math.min(350, Math.max(120, Math.round((islDurMs / m) * 0.3)));
          const valleyMs =
            rmsDbFrames.length > 0
              ? findAcousticEnergyValleyMs(rmsDbFrames, approxCutMs, radius, 10)
              : approxCutMs;
          cuts.push(Math.max(minCutMs, Math.min(maxCutMs, valleyMs)));
        }
      }
      cuts.push(islEnd);

      for (let c = 0; c < m; c++) {
        const ph = phrases[p0 + c];
        let stMs = Math.max(prevCueEndMs, cuts[c]);
        let enMs = Math.max(stMs + 120, Math.min(windowEndMs, cuts[c + 1]));
        const trimmed = trimEdgeSilencesMs(
          rmsDbFrames,
          stMs,
          enMs,
          prevCueEndMs,
          speechContinueDb
        );
        stMs = Math.max(prevCueEndMs, trimmed.startMs);
        enMs = Math.max(stMs + 120, Math.min(windowEndMs, trimmed.endMs));
        prevCueEndMs = enMs;

        const { activeRatio, peakDb } = measureActiveRatioAndPeakMs(
          rmsDbFrames,
          stMs,
          enMs,
          speechContinueDb
        );
        let conf = 0.85;
        if (peakDb < speechOnsetDb - 2 || activeRatio < 0.18) {
          conf = 0.25;
        } else {
          conf = Math.min(0.93, 0.70 + activeRatio * 0.25);
        }

        const startSec = Number((stMs / 1000).toFixed(4));
        const endSec = Number((enMs / 1000).toFixed(4));
        cuesOut.push({
          index: ph.index,
          text: ph.text,
          startSec,
          endSec,
          confidence: Number(conf.toFixed(3)),
          activeRatio: Number(activeRatio.toFixed(3)),
          peakDb: Number(peakDb.toFixed(2)),
          actualSpeechStartSec: startSec,
          actualSpeechEndSec: endSec,
          wordTimings: buildWordTimingsForSpan(ph.text, startSec, endSec, conf),
          unaligned: false,
        });
      }
    }
  }

  return cuesOut;
}

/**
 * Pure-TypeScript + ffmpeg Waveform Forced Alignment Engine.
 * Used cleanly whenever optional Python MMS_FA virtualenv is unavailable in runtime containers.
 */
export async function runWaveformForcedAlignment(params: {
  audioPath: string;
  phrases: Array<{ index: number; text: string }>;
  chunks?: WaveformChunkSpec[];
}): Promise<WaveformAlignerOutput> {
  const { audioPath, phrases, chunks } = params;
  const { durationSeconds, totalDurationMs, rmsDbFrames } =
    await decodeAudioTo10msRmsDb(audioPath);

  const { speechOnsetDb, speechContinueDb } = computeSpeechThresholds(rmsDbFrames);
  const speechIslands = extractSpeechIslandsFromRmsDb(
    rmsDbFrames,
    10,
    totalDurationMs
  );

  const alignedCues: WaveformAlignedCue[] = [];

  if (Array.isArray(chunks) && chunks.length > 0) {
    for (const ch of chunks) {
      const chunkPhrases = phrases.slice(ch.phraseStartIdx, ch.phraseEndIdx);
      if (chunkPhrases.length === 0) continue;

      const cStartMs = Math.max(0, Math.round(ch.startSec * 1000));
      const cEndMs = Math.min(totalDurationMs, Math.round(ch.endSec * 1000));
      const chunkIslands = speechIslands
        .map((isl) => ({
          startMs: isl.startMs ?? Math.round(isl.startSec * 1000),
          endMs: isl.endMs ?? Math.round(isl.endSec * 1000),
        }))
        .filter((isl) => isl.endMs > cStartMs + 40 && isl.startMs < cEndMs - 40);

      const chunkCues = alignPhrasesToAcousticIslands({
        phrases: chunkPhrases,
        islands: chunkIslands,
        rmsDbFrames,
        windowStartMs: cStartMs,
        windowEndMs: Math.max(cStartMs + 150, cEndMs),
        speechOnsetDb,
        speechContinueDb,
        enforceDurationCeiling: false,
      });
      alignedCues.push(...chunkCues);
    }
  } else {
    const allIslands = speechIslands.map((isl) => ({
      startMs: isl.startMs ?? Math.round(isl.startSec * 1000),
      endMs: isl.endMs ?? Math.round(isl.endSec * 1000),
    }));
    const fullCues = alignPhrasesToAcousticIslands({
      phrases,
      islands: allIslands,
      rmsDbFrames,
      windowStartMs: 0,
      windowEndMs: totalDurationMs,
      speechOnsetDb,
      speechContinueDb,
      enforceDurationCeiling: true,
    });
    alignedCues.push(...fullCues);
  }

  // Enforce global strict monotonicity across all chunks
  let prevEndSec = 0;
  for (const c of alignedCues) {
    if (c.startSec < prevEndSec) {
      c.startSec = Number(prevEndSec.toFixed(4));
    }
    if (c.endSec <= c.startSec + 0.1) {
      c.endSec = Number(Math.min(durationSeconds, c.startSec + 0.12).toFixed(4));
    }
    prevEndSec = c.endSec;
  }

  const uncoveredIslands: AcousticSpeechSpan[] = [];
  for (const isl of speechIslands) {
    const stMs = isl.startMs ?? Math.round(isl.startSec * 1000);
    const enMs = isl.endMs ?? Math.round(isl.endSec * 1000);
    const dur = enMs - stMs;
    if (dur < 450) continue;
    let coveredMs = 0;
    for (const c of alignedCues) {
      const cSt = Math.round(c.startSec * 1000);
      const cEn = Math.round(c.endSec * 1000);
      const ov = Math.min(enMs, cEn) - Math.max(stMs, cSt);
      if (ov > 0) coveredMs += ov;
    }
    if (coveredMs < dur * 0.45) {
      uncoveredIslands.push(isl);
    }
  }

  const isChunkAnchored = Boolean(chunks && chunks.length > 0);
  return {
    alignerEngine: isChunkAnchored
      ? 'ffmpeg-16k-rms-vad + chunk-anchored-waveform-aligner'
      : 'ffmpeg-16k-rms-vad + acoustic-island-dp-aligner',
    languageCompatibility: isChunkAnchored
      ? 'Chunk-anchored 10ms RMS waveform VAD & acoustic energy-valley forced alignment directly on final 48kHz Master audio (zero cumulative drift across chunks).'
      : '10ms RMS waveform VAD & acoustic speech-island DP alignment directly on final rendered audio.',
    audioDurationSeconds: Number(durationSeconds.toFixed(4)),
    totalDurationMs,
    speechOnsetDb: Number(speechOnsetDb.toFixed(2)),
    speechContinueDb: Number(speechContinueDb.toFixed(2)),
    rmsDbFrames,
    speechIslands,
    uncoveredIslands,
    cues: alignedCues,
  };
}
