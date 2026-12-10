import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AudioChunkTimelineEntry,
  SubtitleCue,
  SubtitleSectionMetadata,
  SubtitleValidationReport,
  SubtitleWordTiming,
} from '../../src/types/ramayana';
import { prepareSpokenNarrationText } from '../../src/utils/audioScriptChunker.ts';
import {
  type AcousticSpeechSpan,
  formatSrtTimestamp,
  preparePhraseUnitsForChunk,
  prepareStructuredCueUnits,
  type RecognizedAcousticSegment,
  serializeSrt,
  serializeVtt,
  type StructuredCueUnit,
  validateSubtitlesAgainstAudio,
} from '../../src/utils/subtitleUtils.ts';
import {
  type WaveformAlignerOutput,
  runWaveformForcedAlignment,
} from './waveformAligner.ts';

const execFileAsync = promisify(execFile);

const PYTHON_BIN =
  process.env.RAMAYANA_PYTHON_BIN || '/opt/ramayana-venv/bin/python';
const ALIGNER_SCRIPT_PATH = path.resolve(
  process.cwd(),
  'server',
  'python',
  'forced_aligner.py'
);

let pythonAvailabilityPromise: Promise<boolean> | null = null;

async function isPythonMmsFaAvailable(): Promise<boolean> {
  if (pythonAvailabilityPromise) return pythonAvailabilityPromise;
  pythonAvailabilityPromise = (async () => {
    try {
      await fs.access(PYTHON_BIN);
      await fs.access(ALIGNER_SCRIPT_PATH);
      await execFileAsync(
        PYTHON_BIN,
        ['-c', 'import numpy, torch, torchaudio, uroman'],
        { timeout: 10_000 }
      );
      return true;
    } catch {
      return false;
    }
  })();
  return pythonAvailabilityPromise;
}

interface PythonAlignedWord {
  word: string;
  startSec: number;
  endSec: number;
  confidence: number;
}

interface PythonAlignedCue {
  index: number;
  text: string;
  startSec: number;
  endSec: number;
  confidence: number;
  activeRatio: number;
  peakDb: number;
  actualSpeechStartSec: number;
  actualSpeechEndSec: number;
  wordTimings?: PythonAlignedWord[];
  unaligned?: boolean;
}

interface PythonSpeechIsland {
  startMs?: number;
  endMs?: number;
  startSec: number;
  endSec: number;
  peakDb?: number;
}

interface PythonAlignerOutput {
  alignerEngine: string;
  languageCompatibility: string;
  audioDurationSeconds: number;
  totalDurationMs: number;
  speechOnsetDb: number;
  speechContinueDb: number;
  rmsDbFrames: number[];
  speechIslands: PythonSpeechIsland[];
  uncoveredIslands: PythonSpeechIsland[];
  cues: PythonAlignedCue[];
  error?: string;
}

export interface ChunkAlignedCuePlan {
  chunk: AudioChunkTimelineEntry;
  units: StructuredCueUnit[];
}

/**
 * Authoritative Final-Audio Forced Alignment Engine.
 * Uses open-source Meta MMS_FA + Uroman when available in the runtime environment,
 * or pure-TypeScript + ffmpeg 16 kHz 10ms RMS VAD & energy-valley waveform alignment directly
 * on the final rendered Master WAV/MP3 with zero cumulative drift across chunks.
 */
export async function alignFinalAudioToSubtitles(params: {
  audioFilePath: string;
  fullScript: string;
  spokenScript?: string;
  kandaNameEnglish?: string;
  sargaNumber?: number;
  useSpokenForm?: boolean;
  chunkTimeline?: AudioChunkTimelineEntry[];
  timingToleranceMs?: number;
  allChunksValid?: boolean;
  onProgress?: (
    completedWindows: number,
    totalWindows: number,
    detail: string
  ) => void;
}): Promise<{
  cues: SubtitleCue[];
  srtContent: string;
  vttContent: string;
  spokenScript: string;
  validation: SubtitleValidationReport;
}> {
  const {
    audioFilePath,
    fullScript,
    spokenScript: providedSpokenScript,
    kandaNameEnglish,
    sargaNumber,
    useSpokenForm = true,
    chunkTimeline,
    timingToleranceMs = 250,
    allChunksValid = true,
    onProgress,
  } = params;

  const effectiveSpokenScript =
    providedSpokenScript ??
    (useSpokenForm
      ? prepareSpokenNarrationText(fullScript, kandaNameEnglish, sargaNumber)
      : fullScript);

  // Build ordered cue units either from exact chunkTimeline boundaries or full script
  let orderedUnits: StructuredCueUnit[] = [];
  const pythonChunks: Array<{
    chunkIndex: number;
    startSec: number;
    endSec: number;
    phraseStartIdx: number;
    phraseEndIdx: number;
  }> = [];

  if (Array.isArray(chunkTimeline) && chunkTimeline.length > 0) {
    for (const ch of chunkTimeline) {
      const pieceTexts = preparePhraseUnitsForChunk(ch.spokenText, 76);
      const phraseStartIdx = orderedUnits.length;
      for (const piece of pieceTexts) {
        orderedUnits.push({
          index: orderedUnits.length,
          text: piece,
          sectionMetadata: ch.sectionMetadata,
        });
      }
      const phraseEndIdx = orderedUnits.length;
      if (phraseEndIdx > phraseStartIdx) {
        pythonChunks.push({
          chunkIndex: ch.chunkIndex,
          startSec: ch.startSec,
          endSec: ch.endSec,
          phraseStartIdx,
          phraseEndIdx,
        });
      }
    }
  } else {
    orderedUnits = prepareStructuredCueUnits(fullScript, {
      maxCharsPerCue: 76,
      kandaNameEnglish,
      sargaNumber,
      useSpokenForm,
    });
  }

  if (orderedUnits.length === 0) {
    throw new Error('No spoken subtitle phrases could be extracted from the narration script.');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ramayana-align-'));
  const jobConfigPath = path.join(tempDir, 'align_job.json');

  try {
    const phrasesPayload = orderedUnits.map((u) => ({
      index: u.index + 1,
      text: u.text.replace(/\n/g, ' '),
    }));

    const hasMmsFa = await isPythonMmsFaAvailable();
    let parsed: PythonAlignerOutput | WaveformAlignerOutput | null = null;
    let usedMmsFaEngine = false;

    if (hasMmsFa) {
      onProgress?.(
        0,
        Math.max(1, pythonChunks.length || Math.ceil(orderedUnits.length / 8)),
        `Running open-source MMS_FA forced alignment (${orderedUnits.length} subtitle phrases) on final audio...`
      );

      const jobPayload = {
        audioPath: audioFilePath,
        phrases: phrasesPayload,
        ...(pythonChunks.length > 0 ? { chunks: pythonChunks } : {}),
      };

      await fs.writeFile(jobConfigPath, JSON.stringify(jobPayload), 'utf8');

      try {
        const { stdout, stderr } = await execFileAsync(
          PYTHON_BIN,
          [ALIGNER_SCRIPT_PATH, jobConfigPath],
          {
            maxBuffer: 64 * 1024 * 1024,
            timeout: 600_000,
          }
        );

        if (stdout && stdout.trim()) {
          const pyOut = JSON.parse(stdout.trim()) as PythonAlignerOutput;
          if (!pyOut.error && Array.isArray(pyOut.cues) && pyOut.cues.length > 0) {
            parsed = pyOut;
            usedMmsFaEngine = true;
          }
        } else if (stderr) {
          console.warn(`[subtitleAligner] MMS_FA empty stdout: ${stderr.slice(0, 300)}`);
        }
      } catch (pyErr) {
        console.warn(
          '[subtitleAligner] MMS_FA worker failed; falling back to 16 kHz RMS waveform aligner:',
          pyErr instanceof Error ? pyErr.message : pyErr
        );
      }
    }

    if (!parsed) {
      onProgress?.(
        0,
        Math.max(1, pythonChunks.length || Math.ceil(orderedUnits.length / 8)),
        `Running 16 kHz RMS waveform forced alignment (${orderedUnits.length} subtitle phrases) on final audio...`
      );
      parsed = await runWaveformForcedAlignment({
        audioPath: audioFilePath,
        phrases: phrasesPayload,
        chunks: pythonChunks.length > 0 ? pythonChunks : undefined,
      });
    }

    const actualDurationSeconds = parsed.audioDurationSeconds;
    const totalDurationMs = parsed.totalDurationMs;
    const rmsDbFrames = parsed.rmsDbFrames ?? [];
    const speechIslands: AcousticSpeechSpan[] = (parsed.speechIslands ?? []).map(
      (isl) => ({
        startMs: isl.startMs ?? Math.round(isl.startSec * 1000),
        endMs: isl.endMs ?? Math.round(isl.endSec * 1000),
        startSec: isl.startSec,
        endSec: isl.endSec,
        peakDb: isl.peakDb,
      })
    );

    if (!Array.isArray(parsed.cues) || parsed.cues.length === 0) {
      throw new Error('Forced aligner returned zero subtitle cues.');
    }

    // Map aligned float-second results back to SubtitleCue objects, rounding float seconds -> ms ONLY here
    const cues: SubtitleCue[] = [];
    const recognizedSegments: RecognizedAcousticSegment[] = [];

    for (let i = 0; i < parsed.cues.length; i++) {
      const pc = parsed.cues[i];
      const unit = orderedUnits[i];
      const metadata: SubtitleSectionMetadata | undefined = unit?.sectionMetadata;

      // Keep two-line wrap cleanly preserved from orderedUnits
      const displayText = unit?.text ?? pc.text;

      let startMs = Math.max(0, Math.round(pc.startSec * 1000));
      let endMs = Math.min(totalDurationMs, Math.round(pc.endSec * 1000));

      if (cues.length > 0 && startMs < cues[cues.length - 1].endMs) {
        startMs = cues[cues.length - 1].endMs;
      }
      if (endMs <= startMs + 100) {
        endMs = Math.min(totalDurationMs, startMs + 120);
      }

      const actualSpeechStartMs = Math.max(
        0,
        Math.round((pc.actualSpeechStartSec ?? pc.startSec) * 1000)
      );
      const actualSpeechEndMs = Math.min(
        totalDurationMs,
        Math.max(
          actualSpeechStartMs,
          Math.round((pc.actualSpeechEndSec ?? pc.endSec) * 1000)
        )
      );

      const wordTimings: SubtitleWordTiming[] | undefined = Array.isArray(
        pc.wordTimings
      )
        ? pc.wordTimings.map((wt) => ({
            word: wt.word,
            startSec: wt.startSec,
            endSec: wt.endSec,
            confidence: wt.confidence,
          }))
        : undefined;

      const isUnaligned = Boolean(pc.unaligned);

      const cue: SubtitleCue = {
        index: cues.length + 1,
        startMs,
        endMs,
        startTimecode: formatSrtTimestamp(startMs),
        endTimecode: formatSrtTimestamp(endMs),
        text: displayText,
        alignmentMethod: isUnaligned
          ? 'unaligned_review_required'
          : usedMmsFaEngine
          ? 'mms_ctc_forced_alignment'
          : 'audio_forced_alignment',
        actualSpeechStartMs,
        actualSpeechEndMs,
        startDeviationMs: Math.abs(startMs - actualSpeechStartMs),
        endDeviationMs: Math.abs(endMs - actualSpeechEndMs),
        signedStartOffsetMs: startMs - actualSpeechStartMs,
        signedEndOffsetMs: endMs - actualSpeechEndMs,
        recognizedAudioText: isUnaligned ? '' : displayText.replace(/\n/g, ' '),
        transcriptMatchConfidence: isUnaligned
          ? 0
          : Math.min(1, Math.max(0, pc.confidence)),
        alignmentConfidence: isUnaligned
          ? 0
          : Math.min(1, Math.max(0, pc.confidence)),
        activeSpeechRatio: pc.activeRatio,
        sectionMetadata: metadata,
        wordTimings,
        syncStatus: isUnaligned ? 'missing_speech' : 'aligned',
      };

      cues.push(cue);

      if (!isUnaligned && pc.activeRatio >= 0.12) {
        recognizedSegments.push({
          startMs: actualSpeechStartMs,
          endMs: actualSpeechEndMs,
          recognizedText: displayText.replace(/\n/g, ' '),
          confidence: pc.confidence,
          source: 'asr_acoustic',
          windowIndex: 0,
        });
      }
    }

    const srtContent = serializeSrt(cues);
    const vttContent = serializeVtt(cues);

    onProgress?.(
      pythonChunks.length || 1,
      pythonChunks.length || 1,
      `Validating ${cues.length} forced-aligned subtitles against final audio waveform...`
    );

    const validation = validateSubtitlesAgainstAudio({
      cues,
      srtContent,
      fullScript,
      spokenScript: effectiveSpokenScript,
      audioDurationSeconds: actualDurationSeconds,
      timingToleranceMs,
      speechIslands,
      rmsDbFrames,
      recognizedSegments,
      alignerEngine: parsed.alignerEngine,
      languageCompatibility: parsed.languageCompatibility,
      allChunksValid,
    });

    return {
      cues,
      srtContent,
      vttContent,
      spokenScript: effectiveSpokenScript,
      validation,
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
