import { resolveFfmpegBin, resolveFfprobeBin } from '../ffmpegBins';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AudioChunkTimelineEntry,
  AudioGenerationStage,
  AudioQualityOption,
  CompleteAudioResult,
  TtsModelOption,
  VoiceNameOption,
} from '../../src/types/ramayana';
import {
  buildAudioFilename,
  prepareSpokenNarrationText,
  splitScriptForTts,
} from '../../src/utils/audioScriptChunker.ts';
import { getKandaById } from '../../src/utils/ramayanaVerification.ts';
import {
  buildAlignmentReportFilename,
  buildMasterWavFilename,
  buildMuxedVideoFilename,
  buildSubtitleFilename,
  buildVttFilename,
  buildZipBundleFilename,
} from '../../src/utils/subtitleUtils.ts';
import { synthesizeVoiceOver } from './geminiService.ts';
import { pickBestTtsModelForVideo, summarizeGeminiError } from '../modelManager';
import { alignFinalAudioToSubtitles } from './subtitleAligner.ts';
import { buildZipArchive, type ZipInputEntry } from './zipBuilder.ts';

const execFileAsync = promisify(execFile);

const AUDIO_OUTPUT_DIR = path.resolve(process.cwd(), 'data', 'audio_studio_tmp', 'output');
const AUDIO_TEMP_ROOT = path.resolve(process.cwd(), 'data', 'audio_studio_tmp', 'temp');
const BUNDLED_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');

const MASTER_SAMPLE_RATE = 48000;

export async function ensureAudioDirs(): Promise<void> {
  await fs.mkdir(AUDIO_OUTPUT_DIR, { recursive: true });
  await fs.mkdir(AUDIO_TEMP_ROOT, { recursive: true });
}

export function resolveSafeAudioFilePath(fileParam: string): string | null {
  if (!/^[a-zA-Z0-9_-]+\.(mp3|wav|srt|vtt|json|zip|mkv|mp4)$/.test(fileParam)) {
    return null;
  }
  const resolved = path.resolve(AUDIO_OUTPUT_DIR, fileParam);
  if (!resolved.startsWith(AUDIO_OUTPUT_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveSafeAudioId(audioId: string): boolean {
  return /^[a-zA-Z0-9_-]+$/.test(audioId);
}

async function runFfmpeg(args: string[], timeoutMs = 300_000): Promise<void> {
  await execFileAsync(resolveFfmpegBin(), ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    maxBuffer: 16 * 1024 * 1024,
    timeout: timeoutMs,
  });
}

function buildPcmWavBuffer(pcmData: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // Linear PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]);
}

async function writeNormalizedTtsAudio(
  outputPath: string,
  rawBytes: Buffer,
  mimeType: string
): Promise<void> {
  const magic = rawBytes.subarray(0, 4).toString('ascii');
  const hasContainerHeader =
    magic === 'RIFF' ||
    magic === 'OggS' ||
    magic === 'fLaC' ||
    magic.startsWith('ID3') ||
    (rawBytes.length >= 2 && rawBytes[0] === 0xff && (rawBytes[1] & 0xe0) === 0xe0);

  if (hasContainerHeader) {
    await fs.writeFile(outputPath, rawBytes);
    return;
  }

  // Raw PCM (e.g. audio/L16;codec=pcm;rate=24000) -> prepend RIFF WAV header so ffmpeg decodes cleanly
  const rateMatch = /rate=(\d+)/i.exec(mimeType);
  const sampleRate = rateMatch ? Math.max(8000, Number.parseInt(rateMatch[1], 10)) : 24000;
  const channelsMatch = /channels=(\d+)/i.exec(mimeType);
  const channels = channelsMatch ? Math.max(1, Number.parseInt(channelsMatch[1], 10)) : 1;
  await fs.writeFile(outputPath, buildPcmWavBuffer(rawBytes, sampleRate, channels));
}

async function probeAudioDuration(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ],
    { maxBuffer: 1024 * 1024 }
  );
  const parsed = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(parsed) || parsed <= 0.1) {
    throw new Error(`Merged audio validation failed: duration is invalid for ${path.basename(filePath)}.`);
  }
  return parsed;
}

/**
 * Computes exact sample count & duration (float seconds) of a 48 kHz mono 16-bit PCM WAV
 * plus RMS dBFS, Peak dBFS, and active speech ratio for chunk quality validation & leveling.
 */
async function measureWavChunkQuality(wavPath: string): Promise<{
  durationSec: number;
  rmsDb: number;
  activeRmsDb: number;
  peakDb: number;
  activeRatio: number;
  qualityPassed: boolean;
}> {
  const rawPcmPath = `${wavPath}.f32`;
  try {
    await runFfmpeg([
      '-i',
      wavPath,
      '-ac',
      '1',
      '-ar',
      String(MASTER_SAMPLE_RATE),
      '-f',
      'f32le',
      rawPcmPath,
    ]);
    const buf = await fs.readFile(rawPcmPath);
    const totalSamples = Math.floor(buf.length / 4);
    if (totalSamples < Math.floor(MASTER_SAMPLE_RATE * 0.2)) {
      return {
        durationSec: totalSamples / MASTER_SAMPLE_RATE,
        rmsDb: -90,
        activeRmsDb: -90,
        peakDb: -90,
        activeRatio: 0,
        qualityPassed: false,
      };
    }

    const durationSec = totalSamples / MASTER_SAMPLE_RATE;
    const frameSamples = 480; // 10 ms @ 48 kHz
    const frameCount = Math.floor(totalSamples / frameSamples);

    let sumSqAll = 0;
    let maxAbs = 0;
    let activeFrames = 0;
    let activeSumSq = 0;

    for (let f = 0; f < frameCount; f++) {
      let fSumSq = 0;
      const base = f * frameSamples;
      for (let s = 0; s < frameSamples; s++) {
        const sample = buf.readFloatLE((base + s) * 4);
        const abs = Math.abs(sample);
        if (abs > maxAbs) maxAbs = abs;
        fSumSq += sample * sample;
      }
      sumSqAll += fSumSq;
      const fRms = Math.sqrt(fSumSq / frameSamples);
      const fDb = 20 * Math.log10(Math.max(1e-5, fRms));
      if (fDb >= -38) {
        activeFrames += 1;
        activeSumSq += fSumSq / frameSamples;
      }
    }

    const rms = Math.sqrt(sumSqAll / Math.max(1, frameCount * frameSamples));
    const rmsDb = 20 * Math.log10(Math.max(1e-5, rms));
    const activeRms =
      activeFrames > 0 ? Math.sqrt(activeSumSq / activeFrames) : rms;
    const activeRmsDb = 20 * Math.log10(Math.max(1e-5, activeRms));
    const peakDb = 20 * Math.log10(Math.max(1e-5, maxAbs));
    const activeRatio = frameCount > 0 ? activeFrames / frameCount : 0;

    const qualityPassed =
      durationSec >= 0.25 &&
      peakDb > -42 &&
      rmsDb > -52 &&
      activeRatio >= 0.08;

    return {
      durationSec,
      rmsDb: Number(rmsDb.toFixed(2)),
      activeRmsDb: Number(activeRmsDb.toFixed(2)),
      peakDb: Number(peakDb.toFixed(2)),
      activeRatio: Number(activeRatio.toFixed(3)),
      qualityPassed,
    };
  } finally {
    await fs.rm(rawPcmPath, { force: true }).catch(() => {});
  }
}

async function createSilenceWav(outputPath: string, durationSeconds: number): Promise<number> {
  const exactSamples = Math.max(1, Math.round(durationSeconds * MASTER_SAMPLE_RATE));
  const exactSec = exactSamples / MASTER_SAMPLE_RATE;
  await runFfmpeg([
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=${MASTER_SAMPLE_RATE}:cl=mono`,
    '-t',
    exactSec.toFixed(6),
    '-acodec',
    'pcm_s16le',
    outputPath,
  ]);
  const info = await measureExactWavDuration(outputPath);
  return info;
}

async function measureExactWavDuration(wavPath: string): Promise<number> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=nb_samples,sample_rate',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      wavPath,
    ],
    { maxBuffer: 512 * 1024 }
  );
  const lines = stdout.trim().split(/\s+/);
  const sr = Number.parseInt(lines[0] || '', 10);
  const samples = Number.parseInt(lines[1] || '', 10);
  if (Number.isFinite(sr) && Number.isFinite(samples) && sr > 0 && samples > 0) {
    return samples / sr;
  }
  return probeAudioDuration(wavPath);
}

/**
 * Normalizes a single synthesized TTS chunk to 48 kHz mono 16-bit PCM WAV, applies speaking rate,
 * trims >280ms edge silence padding (retaining natural 40ms breath margin), levels active RMS loudness
 * uniformly to -18.0 dBFS with brickwall anti-clip limiter, and applies 10ms anti-click boundary fades.
 */
async function normalizeAndValidateChunkWav(params: {
  rawInputPath: string;
  trimmedTempPath: string;
  finalChunkPath: string;
  speakingRate: number;
}): Promise<{
  durationSec: number;
  rmsDb: number;
  peakDb: number;
  activeRatio: number;
  qualityPassed: boolean;
}> {
  const { rawInputPath, trimmedTempPath, finalChunkPath, speakingRate } = params;

  const baseFilters: string[] = [
    `aresample=${MASTER_SAMPLE_RATE}`,
    'aformat=sample_fmts=s16:channel_layouts=mono',
  ];
  if (Math.abs(speakingRate - 1.0) > 0.005) {
    baseFilters.push(`atempo=${speakingRate.toFixed(2)}`);
  }
  // Trim long >280ms leading/trailing TTS padding while retaining 40ms natural edge breath
  baseFilters.push(
    'silenceremove=start_periods=1:start_duration=0.02:start_threshold=-46dB:start_silence=0.04:stop_periods=-1:stop_duration=0.28:stop_threshold=-46dB:stop_silence=0.04'
  );

  await runFfmpeg([
    '-i',
    rawInputPath,
    '-af',
    baseFilters.join(','),
    '-ar',
    String(MASTER_SAMPLE_RATE),
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    trimmedTempPath,
  ]);

  const preStats = await measureWavChunkQuality(trimmedTempPath);
  if (!preStats.qualityPassed) {
    return {
      durationSec: preStats.durationSec,
      rmsDb: preStats.rmsDb,
      peakDb: preStats.peakDb,
      activeRatio: preStats.activeRatio,
      qualityPassed: false,
    };
  }

  // Uniform active speech RMS loudness leveling -> -18.0 dBFS with safe clamping + anti-click 10ms fades
  const targetActiveRmsDb = -18.0;
  const gainDb = Math.max(-10, Math.min(16, targetActiveRmsDb - preStats.activeRmsDb));
  const fadeFilters = [
    `volume=${gainDb.toFixed(2)}dB`,
    'alimiter=limit=0.89:attack=5:release=50',
    'afade=t=in:st=0:d=0.010',
    'areverse',
    'afade=t=in:st=0:d=0.010',
    'areverse',
  ];

  await runFfmpeg([
    '-i',
    trimmedTempPath,
    '-af',
    fadeFilters.join(','),
    '-ar',
    String(MASTER_SAMPLE_RATE),
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    finalChunkPath,
  ]);

  const finalStats = await measureWavChunkQuality(finalChunkPath);
  const exactDur = await measureExactWavDuration(finalChunkPath);

  return {
    durationSec: exactDur,
    rmsDb: finalStats.rmsDb,
    peakDb: finalStats.peakDb,
    activeRatio: finalStats.activeRatio,
    qualityPassed: finalStats.qualityPassed,
  };
}

interface AudioMetaFile {
  audioId: string;
  kandaNumber: number;
  kandaNameEnglish: string;
  sargaNumber: number;
  sargaTitle: string;
  mp3Filename: string;
  wavFilename: string;
  srtFilename: string;
  vttFilename: string;
  reportFilename: string;
  zipFilename: string;
  mkvFilename: string;
  mp4Filename: string;
  spokenScript: string;
  useSpokenForm: boolean;
  allChunksValid: boolean;
  chunkTimeline: AudioChunkTimelineEntry[];
}

async function readAudioMeta(audioId: string): Promise<AudioMetaFile | null> {
  try {
    const metaPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}_meta.json`);
    if (!metaPath.startsWith(AUDIO_OUTPUT_DIR + path.sep)) return null;
    const raw = await fs.readFile(metaPath, 'utf8');
    return JSON.parse(raw) as AudioMetaFile;
  } catch {
    return null;
  }
}

/**
 * Returns the lossless Master WAV directly if already built (new Master-WAV-first pipeline),
 * or converts a legacy MP3 on demand to 48 kHz mono 16-bit PCM WAV.
 */
export async function generateOnDemandMasterWav(audioId: string): Promise<string> {
  if (!resolveSafeAudioId(audioId)) {
    throw new Error('Invalid audio identifier.');
  }
  await ensureAudioDirs();

  const mp3Path = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.mp3`);
  const wavPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.wav`);

  if (
    !mp3Path.startsWith(AUDIO_OUTPUT_DIR + path.sep) ||
    !wavPath.startsWith(AUDIO_OUTPUT_DIR + path.sep)
  ) {
    throw new Error('Invalid audio path.');
  }

  try {
    const stat = await fs.stat(wavPath);
    if (stat.size > 1024) {
      return wavPath;
    }
  } catch {
    // Fallback to generating from MP3 for legacy recordings
  }

  try {
    await fs.access(mp3Path);
  } catch {
    throw new Error('Audio source for this Sarga was not found or has expired.');
  }

  await runFfmpeg([
    '-i',
    mp3Path,
    '-ar',
    String(MASTER_SAMPLE_RATE),
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    wavPath,
  ]);

  await probeAudioDuration(wavPath);
  return wavPath;
}

/**
 * Packages Master WAV, Master MP3, SRT, WebVTT, and Alignment Report JSON into one downloadable ZIP bundle.
 */
export async function generateZipBundle(audioId: string): Promise<{
  zipPath: string;
  zipFilename: string;
}> {
  if (!resolveSafeAudioId(audioId)) {
    throw new Error('Invalid audio identifier.');
  }
  await ensureAudioDirs();

  const meta = await readAudioMeta(audioId);
  const zipFilename =
    meta?.zipFilename || `Valmiki_Ramayana_${audioId}_Complete_Package.zip`;
  const zipPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.zip`);
  if (!zipPath.startsWith(AUDIO_OUTPUT_DIR + path.sep)) {
    throw new Error('Invalid bundle path.');
  }

  // Always rebuild fresh zip in case re-verification updated SRT/VTT/Report
  await fs.rm(zipPath, { force: true }).catch(() => {});

  const bundleStageDir = path.join(
    AUDIO_TEMP_ROOT,
    `zip_${audioId}_${crypto.randomUUID().slice(0, 6)}`
  );
  await fs.mkdir(bundleStageDir, { recursive: true });

  try {
    // Ensure Master WAV exists if only MP3 existed
    try {
      await fs.access(path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.wav`));
    } catch {
      await generateOnDemandMasterWav(audioId).catch(() => {});
    }

    const candidates: Array<{ src: string; targetName: string }> = [
      {
        src: `${audioId}.wav`,
        targetName: meta?.wavFilename || `${audioId}_Master.wav`,
      },
      {
        src: `${audioId}.mp3`,
        targetName: meta?.mp3Filename || `${audioId}.mp3`,
      },
      {
        src: `${audioId}.srt`,
        targetName: meta?.srtFilename || `${audioId}.srt`,
      },
      {
        src: `${audioId}.vtt`,
        targetName: meta?.vttFilename || `${audioId}.vtt`,
      },
      {
        src: `${audioId}_report.json`,
        targetName: meta?.reportFilename || `${audioId}_Alignment_Report.json`,
      },
    ];

    const zipEntries: ZipInputEntry[] = [];
    for (const c of candidates) {
      const srcPath = path.resolve(AUDIO_OUTPUT_DIR, c.src);
      if (!srcPath.startsWith(AUDIO_OUTPUT_DIR + path.sep)) continue;
      try {
        await fs.access(srcPath);
        zipEntries.push({
          filePath: srcPath,
          archiveName: path.basename(c.targetName),
        });
      } catch {
        // Optional file missing
      }
    }

    if (zipEntries.length === 0) {
      throw new Error('No audio or subtitle deliverables found to bundle.');
    }

    await buildZipArchive(zipEntries, zipPath);

    return { zipPath, zipFilename };
  } finally {
    await fs.rm(bundleStageDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Generates an MKV (PCM/MP3 + SRT subtitle stream) or MP4 (AAC + mov_text subtitle stream)
 * video container with an editorial dark bronze visual frame and embedded subtitles.
 */
export async function generateEmbeddedSubtitleVideo(
  audioId: string,
  format: 'mkv' | 'mp4' = 'mkv'
): Promise<{
  videoPath: string;
  videoFilename: string;
}> {
  if (!resolveSafeAudioId(audioId)) {
    throw new Error('Invalid audio identifier.');
  }
  await ensureAudioDirs();

  const meta = await readAudioMeta(audioId);
  const videoFilename =
    format === 'mp4'
      ? meta?.mp4Filename || `Valmiki_Ramayana_${audioId}_With_Subtitles.mp4`
      : meta?.mkvFilename || `Valmiki_Ramayana_${audioId}_With_Subtitles.mkv`;

  const videoPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.${format}`);
  const wavPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.wav`);
  const mp3Path = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.mp3`);
  const srtPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.srt`);

  if (!videoPath.startsWith(AUDIO_OUTPUT_DIR + path.sep)) {
    throw new Error('Invalid video path.');
  }

  let audioInputPath = mp3Path;
  try {
    await fs.access(wavPath);
    audioInputPath = wavPath;
  } catch {
    await fs.access(mp3Path);
  }
  await fs.access(srtPath);

  // Check if cached video is newer than SRT
  try {
    const [vStat, sStat] = await Promise.all([fs.stat(videoPath), fs.stat(srtPath)]);
    if (vStat.size > 4096 && vStat.mtimeMs >= sStat.mtimeMs) {
      return { videoPath, videoFilename };
    }
  } catch {
    // Build fresh video
  }

  const audioDur = await probeAudioDuration(audioInputPath);
  const commonVideoArgs = [
    '-f',
    'lavfi',
    '-i',
    'color=c=#120E0C:s=1280x720:r=1',
    '-i',
    audioInputPath,
    '-i',
    srtPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-map',
    '2:s:0',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'stillimage',
    '-pix_fmt',
    'yuv420p',
    '-t',
    audioDur.toFixed(3),
  ];

  if (format === 'mp4') {
    await runFfmpeg(
      [
        ...commonVideoArgs,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-c:s',
        'mov_text',
        '-metadata:s:s:0',
        'language=tel',
        '-movflags',
        '+faststart',
        videoPath,
      ],
      300_000
    );
  } else {
    await runFfmpeg(
      [
        ...commonVideoArgs,
        '-c:a',
        'copy',
        '-c:s',
        'srt',
        '-metadata:s:s:0',
        'language=tel',
        videoPath,
      ],
      300_000
    );
  }

  return { videoPath, videoFilename };
}

/**
 * Verifies and re-aligns subtitles directly against the final Master WAV (preferred) or MP3
 * using Meta MMS_FA + Uroman + 10ms RMS waveform verification.
 */
export async function verifyAndRealignAudioFile(params: {
  audioId?: string;
  bundledAssetFilename?: string;
  fullScript: string;
  timingToleranceMs?: number;
}) {
  const { audioId, bundledAssetFilename, fullScript, timingToleranceMs = 250 } = params;
  await ensureAudioDirs();

  let targetWavPath: string;
  let targetMp3Path: string;
  let effectiveAudioId: string;

  if (bundledAssetFilename) {
    if (!/^[a-zA-Z0-9._-]+\.(wav|mp3)$/.test(bundledAssetFilename)) {
      throw new Error('Invalid bundled audio filename.');
    }
    const assetPath = path.resolve(BUNDLED_ASSETS_DIR, path.basename(bundledAssetFilename));
    if (!assetPath.startsWith(BUNDLED_ASSETS_DIR + path.sep)) {
      throw new Error('Invalid bundled audio path.');
    }
    await fs.access(assetPath);

    const hash = crypto
      .createHash('sha1')
      .update(bundledAssetFilename)
      .digest('hex')
      .slice(0, 8);
    effectiveAudioId = `asset_${hash}`;
    targetWavPath = path.resolve(AUDIO_OUTPUT_DIR, `${effectiveAudioId}.wav`);
    targetMp3Path = path.resolve(AUDIO_OUTPUT_DIR, `${effectiveAudioId}.mp3`);

    if (assetPath.toLowerCase().endsWith('.wav')) {
      await fs.copyFile(assetPath, targetWavPath);
      try {
        const st = await fs.stat(targetMp3Path);
        if (st.size < 1024) throw new Error('missing');
      } catch {
        await runFfmpeg([
          '-i',
          targetWavPath,
          '-ar',
          String(MASTER_SAMPLE_RATE),
          '-ac',
          '1',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          targetMp3Path,
        ]);
      }
    } else {
      await fs.copyFile(assetPath, targetMp3Path);
      await runFfmpeg([
        '-i',
        targetMp3Path,
        '-ar',
        String(MASTER_SAMPLE_RATE),
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        targetWavPath,
      ]);
    }
  } else if (audioId) {
    if (!resolveSafeAudioId(audioId)) {
      throw new Error('Invalid audioId.');
    }
    effectiveAudioId = audioId;
    targetWavPath = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.wav`);
    targetMp3Path = path.resolve(AUDIO_OUTPUT_DIR, `${audioId}.mp3`);
    if (
      !targetWavPath.startsWith(AUDIO_OUTPUT_DIR + path.sep) ||
      !targetMp3Path.startsWith(AUDIO_OUTPUT_DIR + path.sep)
    ) {
      throw new Error('Invalid audio path.');
    }
    try {
      await fs.access(targetWavPath);
    } catch {
      await fs.access(targetMp3Path);
    }
  } else {
    throw new Error('Either audioId or bundledAssetFilename is required.');
  }

  let authoritativeAudioPath = targetMp3Path;
  try {
    const st = await fs.stat(targetWavPath);
    if (st.size > 1024) authoritativeAudioPath = targetWavPath;
  } catch {
    // Use MP3 if WAV not cached yet
  }

  const meta = await readAudioMeta(effectiveAudioId);
  const expectedSpoken = prepareSpokenNarrationText(
    fullScript,
    meta?.kandaNameEnglish,
    meta?.sargaNumber
  );
  const canReuseChunkTimeline =
    Boolean(meta?.chunkTimeline?.length) &&
    meta?.spokenScript?.trim() === expectedSpoken.trim();

  const durationSeconds = await probeAudioDuration(authoritativeAudioPath);
  const { cues, srtContent, vttContent, spokenScript, validation } =
    await alignFinalAudioToSubtitles({
      audioFilePath: authoritativeAudioPath,
      fullScript,
      kandaNameEnglish: meta?.kandaNameEnglish,
      sargaNumber: meta?.sargaNumber,
      useSpokenForm: meta?.useSpokenForm ?? true,
      chunkTimeline: canReuseChunkTimeline ? meta?.chunkTimeline : undefined,
      timingToleranceMs,
      allChunksValid: meta?.allChunksValid ?? true,
    });

  const srtDiskPath = path.resolve(AUDIO_OUTPUT_DIR, `${effectiveAudioId}.srt`);
  const vttDiskPath = path.resolve(AUDIO_OUTPUT_DIR, `${effectiveAudioId}.vtt`);
  const reportDiskPath = path.resolve(
    AUDIO_OUTPUT_DIR,
    `${effectiveAudioId}_report.json`
  );

  await fs.writeFile(srtDiskPath, srtContent, 'utf8');
  await fs.writeFile(vttDiskPath, vttContent, 'utf8');
  await fs.writeFile(
    reportDiskPath,
    JSON.stringify(
      {
        audioId: effectiveAudioId,
        generatedAt: new Date().toISOString(),
        validation,
        cues,
      },
      null,
      2
    ),
    'utf8'
  );

  // Invalidate any stale zip/video caches so next download reflects the newly re-aligned subtitles
  await fs.rm(path.resolve(AUDIO_OUTPUT_DIR, `${effectiveAudioId}.zip`), { force: true }).catch(() => {});

  return {
    audioId: effectiveAudioId,
    mp3Url: `/api/audio/file/${effectiveAudioId}.mp3`,
    wavUrl: `/api/audio/master-wav/${effectiveAudioId}`,
    srtUrl: `/api/audio/file/${effectiveAudioId}.srt`,
    vttUrl: `/api/audio/file/${effectiveAudioId}.vtt`,
    reportUrl: `/api/audio/file/${effectiveAudioId}_report.json`,
    zipUrl: `/api/audio/bundle/${effectiveAudioId}`,
    mkvUrl: `/api/audio/video/${effectiveAudioId}?format=mkv`,
    mp4Url: `/api/audio/video/${effectiveAudioId}?format=mp4`,
    durationSeconds,
    cues,
    srtContent,
    vttContent,
    spokenScript,
    subtitleValidation: validation,
  };
}

export async function generateCompleteSargaAudio(params: {
  fullScript: string;
  kandaNumber: number;
  sargaNumber: number;
  sargaTitle: string;
  voiceName: VoiceNameOption;
  ttsModel: TtsModelOption;
  speakingRate: number;
  quality: AudioQualityOption;
  onProgress?: (
    stage: AudioGenerationStage,
    message: string,
    detail?: string,
    completedSegments?: number,
    totalSegments?: number
  ) => void;
}): Promise<CompleteAudioResult> {
  const {
    fullScript,
    kandaNumber,
    sargaNumber,
    sargaTitle,
    voiceName,
    ttsModel,
    speakingRate,
    quality,
    onProgress,
  } = params;

  await ensureAudioDirs();

  const kanda = getKandaById(kandaNumber);

  onProgress?.(
    'preparing_narration',
    'Preparing clean spoken Telugu narration...',
    'Separating display headings & verse IDs from natural devotional speech'
  );

  const chunks = splitScriptForTts(fullScript, 1050, {
    kandaNameEnglish: kanda.english,
    sargaNumber,
  });
  if (chunks.length === 0) {
    throw new Error('Spoken narration text is empty.');
  }
  const spokenScript = prepareSpokenNarrationText(
    fullScript,
    kanda.english,
    sargaNumber
  );

  const clampedRate = Math.min(1.15, Math.max(0.85, Number(speakingRate) || 1.0));
  const audioId = `sarga_${kandaNumber}_${sargaNumber}_${crypto.randomUUID().slice(0, 8)}`;
  const jobTempDir = path.join(AUDIO_TEMP_ROOT, `job_${audioId}`);
  await fs.mkdir(jobTempDir, { recursive: true });

  const wavDiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}.wav`);
  const mp3DiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}.mp3`);
  const srtDiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}.srt`);
  const vttDiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}.vtt`);
  const reportDiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}_report.json`);
  const metaDiskPath = path.join(AUDIO_OUTPUT_DIR, `${audioId}_meta.json`);

  const stylePrompt =
    'Calm, warm, reverent Indian scholar narrating Sanskrit shlokas in Devanagari and natural conversational Telugu clearly with consistent voice, steady cadence, and no robotic pauses';

  try {
    // Prepare sample-exact 48 kHz mono PCM pause files
    const pause200Path = path.join(jobTempDir, 'pause_200.wav');
    const pause350Path = path.join(jobTempDir, 'pause_350.wav');
    const pause450Path = path.join(jobTempDir, 'pause_450.wav');
    const pause200ExactSec = await createSilenceWav(pause200Path, 0.2);
    const pause350ExactSec = await createSilenceWav(pause350Path, 0.35);
    const pause450ExactSec = await createSilenceWav(pause450Path, 0.45);

    const concatEntries: string[] = [];
    const chunkTimeline: AudioChunkTimelineEntry[] = [];
    let cursorSec = 0.0;
    let allChunksValid = true;
    const totalSegments = chunks.length;
    let activeVideoTtsModel =
      ttsModel && ttsModel !== 'auto'
        ? ttsModel
        : pickBestTtsModelForVideo();

    onProgress?.(
      'generating_speech',
      'Generating & validating speech chunks...',
      `Synthesizing ${totalSegments} segment(s) using ${activeVideoTtsModel} (strict <= 3 RPM pace)`,
      0,
      totalSegments
    );

    // Process segments sequentially; validate energy/silence/clipping and retry silent/corrupted chunks
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const rawSegPath = path.join(jobTempDir, `raw_${String(i).padStart(4, '0')}.wav`);
      const trimSegPath = path.join(jobTempDir, `trim_${String(i).padStart(4, '0')}.wav`);
      const normSegPath = path.join(jobTempDir, `seg_${String(i).padStart(4, '0')}.wav`);

      let segStats: {
        durationSec: number;
        rmsDb: number;
        peakDb: number;
        activeRatio: number;
        qualityPassed: boolean;
      } | null = null;
      let lastSegErr: unknown;

      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const { audioBase64, mimeType, modelUsed } = await synthesizeVoiceOver({
            text: chunk.text,
            voiceName,
            ttsModel: activeVideoTtsModel,
            style: stylePrompt,
          });
          activeVideoTtsModel = modelUsed;
          const wavBuf = Buffer.from(audioBase64, 'base64');
          if (wavBuf.length < 512) {
            throw new Error(`Segment ${i + 1} returned empty audio buffer.`);
          }
          await writeNormalizedTtsAudio(rawSegPath, wavBuf, mimeType);

          const measured = await normalizeAndValidateChunkWav({
            rawInputPath: rawSegPath,
            trimmedTempPath: trimSegPath,
            finalChunkPath: normSegPath,
            speakingRate: clampedRate,
          });

          const minExpectedSec = Math.min(0.4, Math.max(0.25, chunk.text.length * 0.012));
          if (!measured.qualityPassed || measured.durationSec < minExpectedSec) {
            throw new Error(
              `Segment ${i + 1} failed acoustic quality check (dur=${measured.durationSec.toFixed(
                2
              )}s, peak=${measured.peakDb}dB, active=${Math.round(
                measured.activeRatio * 100
              )}%). Regenerating chunk.`
            );
          }

          segStats = measured;
          break;
        } catch (err) {
          lastSegErr = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isNonRetryable =
            msg.includes('API_KEY_INVALID') ||
            msg.includes('PERMISSION_DENIED') ||
            msg.includes('GEMINI_API_KEY') ||
            msg.includes('403') ||
            msg.includes('PerDay') ||
            msg.includes('GenerateRequestsPerDay') ||
            msg.includes('All active TTS models') ||
            msg.toLowerCase().includes('daily quota') ||
            msg.toLowerCase().includes('daily free-tier');
          if (isNonRetryable) {
            throw new Error(summarizeGeminiError(err).shortMessage);
          }
          if (attempt < 3) {
            const isCapacity =
              msg.includes('429') ||
              msg.includes('503') ||
              msg.includes('RESOURCE_EXHAUSTED') ||
              msg.includes('UNAVAILABLE') ||
              msg.toLowerCase().includes('high demand') ||
              msg.toLowerCase().includes('temporarily');
            const delayMs = isCapacity ? 3500 * attempt : 1500 * attempt;
            await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }

      if (!segStats || !segStats.qualityPassed) {
        allChunksValid = false;
        throw new Error(
          `Audio chunk ${i + 1}/${totalSegments} failed: ${summarizeGeminiError(lastSegErr).shortMessage}`
        );
      }

      const chunkStartSec = cursorSec;
      const chunkEndSec = chunkStartSec + segStats.durationSec;
      cursorSec = chunkEndSec;

      concatEntries.push(`file '${normSegPath.replace(/'/g, "'\\''")}'`);

      let pauseAfterSec = 0;
      if (chunk.pauseAfterMs >= 400) {
        concatEntries.push(`file '${pause450Path.replace(/'/g, "'\\''")}'`);
        pauseAfterSec = pause450ExactSec;
      } else if (chunk.pauseAfterMs >= 300) {
        concatEntries.push(`file '${pause350Path.replace(/'/g, "'\\''")}'`);
        pauseAfterSec = pause350ExactSec;
      } else if (chunk.pauseAfterMs > 0) {
        concatEntries.push(`file '${pause200Path.replace(/'/g, "'\\''")}'`);
        pauseAfterSec = pause200ExactSec;
      }
      cursorSec += pauseAfterSec;

      chunkTimeline.push({
        chunkIndex: i,
        startSec: Number(chunkStartSec.toFixed(6)),
        endSec: Number(chunkEndSec.toFixed(6)),
        durationSec: Number(segStats.durationSec.toFixed(6)),
        pauseAfterSec: Number(pauseAfterSec.toFixed(6)),
        spokenText: chunk.text,
        rmsDb: segStats.rmsDb,
        peakDb: segStats.peakDb,
        activeRatio: segStats.activeRatio,
        qualityPassed: segStats.qualityPassed,
        sectionMetadata: chunk.sectionMetadata,
      });

      onProgress?.(
        'generating_speech',
        'Generating & validating speech chunks...',
        `Verified segment ${i + 1} of ${totalSegments} (${segStats.durationSec.toFixed(1)}s, peak ${segStats.peakDb} dB)`,
        i + 1,
        totalSegments
      );
    }

    onProgress?.(
      'combining_segments',
      'Building lossless Master Audio (WAV) first, then encoding MP3...',
      `Assembling ${totalSegments} validated 48 kHz segments into Master WAV (${cursorSec.toFixed(
        1
      )}s)`,
      totalSegments,
      totalSegments
    );

    const concatListPath = path.join(jobTempDir, 'concat.txt');
    await fs.writeFile(concatListPath, concatEntries.join('\n'), 'utf8');

    // Step 1: Produce LOSSLESS Master_Audio.wav FIRST at 48 kHz mono 16-bit PCM
    await runFfmpeg([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-ar',
      String(MASTER_SAMPLE_RATE),
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      wavDiskPath,
    ]);

    // Step 2: Encode Master_Audio.mp3 directly from Master_Audio.wav at exact 48 kHz mono
    const mp3Bitrate = quality === 'high' ? '192k' : '128k';
    await runFfmpeg([
      '-i',
      wavDiskPath,
      '-ar',
      String(MASTER_SAMPLE_RATE),
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      mp3Bitrate,
      mp3DiskPath,
    ]);

    onProgress?.(
      'validating_audio',
      'Validating Master WAV & MP3 parity...',
      'Checking sample-accurate duration and lossless file integrity',
      totalSegments,
      totalSegments
    );

    const wavExactDurationSec = await measureExactWavDuration(wavDiskPath);
    const mp3DurationSec = await probeAudioDuration(mp3DiskPath);
    const [wavStat, mp3Stat] = await Promise.all([
      fs.stat(wavDiskPath),
      fs.stat(mp3DiskPath),
    ]);

    if (wavStat.size < 2048 || mp3Stat.size < 1024) {
      throw new Error('Rendered Master audio files are unexpectedly small.');
    }

    const durationSeconds = wavExactDurationSec;
    if (Math.abs(wavExactDurationSec - mp3DurationSec) > 0.45) {
      console.warn(
        `[audioPipeline] WAV (${wavExactDurationSec.toFixed(
          3
        )}s) vs MP3 (${mp3DurationSec.toFixed(3)}s) codec padding difference.`
      );
    }

    // Step 3: Run forced alignment directly on LOSSLESS Master_Audio.wav anchored cleanly to
    // sample-exact chunkTimeline -> ZERO 3-minute drift & zero lost lines!
    onProgress?.(
      'generating_subtitles',
      'Aligning subtitles directly from Master WAV waveform...',
      `Running forced alignment across ${durationSeconds.toFixed(1)}s Master audio`,
      0,
      totalSegments
    );

    const { cues, srtContent, vttContent, validation } =
      await alignFinalAudioToSubtitles({
        audioFilePath: wavDiskPath,
        fullScript,
        spokenScript,
        kandaNameEnglish: kanda.english,
        sargaNumber,
        useSpokenForm: true,
        chunkTimeline,
        timingToleranceMs: 250,
        allChunksValid,
        onProgress: (completedWindows, totalWindows, detail) => {
          onProgress?.(
            'generating_subtitles',
            'Aligning subtitles directly from Master WAV waveform...',
            detail,
            completedWindows,
            totalWindows
          );
        },
      });

    const mp3Filename = buildAudioFilename(kandaNumber, sargaNumber, 'mp3');
    const wavFilename = buildMasterWavFilename(kandaNumber, sargaNumber);
    const srtFilename = buildSubtitleFilename(kandaNumber, sargaNumber);
    const vttFilename = buildVttFilename(kandaNumber, sargaNumber);
    const reportFilename = buildAlignmentReportFilename(kandaNumber, sargaNumber);
    const zipFilename = buildZipBundleFilename(kandaNumber, sargaNumber);
    const mkvFilename = buildMuxedVideoFilename(kandaNumber, sargaNumber, 'mkv');
    const mp4Filename = buildMuxedVideoFilename(kandaNumber, sargaNumber, 'mp4');

    const metaPayload: AudioMetaFile = {
      audioId,
      kandaNumber,
      kandaNameEnglish: kanda.english,
      sargaNumber,
      sargaTitle,
      mp3Filename,
      wavFilename,
      srtFilename,
      vttFilename,
      reportFilename,
      zipFilename,
      mkvFilename,
      mp4Filename,
      spokenScript,
      useSpokenForm: true,
      allChunksValid,
      chunkTimeline,
    };

    await Promise.all([
      fs.writeFile(srtDiskPath, srtContent, 'utf8'),
      fs.writeFile(vttDiskPath, vttContent, 'utf8'),
      fs.writeFile(
        reportDiskPath,
        JSON.stringify(
          {
            audioId,
            kandaNumber,
            kandaNameEnglish: kanda.english,
            sargaNumber,
            sargaTitle,
            durationSeconds,
            mp3DurationSeconds: mp3DurationSec,
            generatedAt: new Date().toISOString(),
            validation,
            chunkTimeline,
            cues,
          },
          null,
          2
        ),
        'utf8'
      ),
      fs.writeFile(metaDiskPath, JSON.stringify(metaPayload), 'utf8'),
    ]);

    onProgress?.(
      'ready',
      'Complete Master WAV, MP3 & Forced-Aligned Subtitles ready.',
      `${Math.round(durationSeconds)}s Master WAV · ${cues.length} SRT/VTT cues`,
      totalSegments,
      totalSegments
    );

    return {
      audioId,
      kandaNumber,
      kandaNameEnglish: kanda.english,
      sargaNumber,
      sargaTitle,
      mp3Url: `/api/audio/file/${audioId}.mp3`,
      wavUrl: `/api/audio/master-wav/${audioId}`,
      srtUrl: `/api/audio/file/${audioId}.srt`,
      vttUrl: `/api/audio/file/${audioId}.vtt`,
      reportUrl: `/api/audio/file/${audioId}_report.json`,
      zipUrl: `/api/audio/bundle/${audioId}`,
      mkvUrl: `/api/audio/video/${audioId}?format=mkv`,
      mp4Url: `/api/audio/video/${audioId}?format=mp4`,
      mp3Filename,
      wavFilename,
      srtFilename,
      vttFilename,
      reportFilename,
      zipFilename,
      mkvFilename,
      mp4Filename,
      wavSpecLabel:
        'Uncompressed Lossless Master WAV · 48 kHz · Mono · 16-bit PCM (Authoritative Source)',
      durationSeconds,
      fileSizeBytes: mp3Stat.size,
      wavFileSizeBytes: wavStat.size,
      segmentCount: totalSegments,
      voiceName,
      ttsModel,
      speakingRate: clampedRate,
      quality,
      subtitles: cues,
      srtContent,
      vttContent,
      spokenScript,
      chunkTimeline,
      subtitleValidation: validation,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    await fs.rm(wavDiskPath, { force: true }).catch(() => {});
    await fs.rm(mp3DiskPath, { force: true }).catch(() => {});
    await fs.rm(srtDiskPath, { force: true }).catch(() => {});
    await fs.rm(vttDiskPath, { force: true }).catch(() => {});
    await fs.rm(reportDiskPath, { force: true }).catch(() => {});
    await fs.rm(metaDiskPath, { force: true }).catch(() => {});
    throw err;
  } finally {
    await fs.rm(jobTempDir, { recursive: true, force: true }).catch(() => {});
  }
}
