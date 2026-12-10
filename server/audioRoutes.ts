import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { AutomationRunner } from './automationRunner';
import { getStudioConfig } from './db';
import { findOrCreateDriveSubfolder, uploadFileToDriveResumable } from './driveClient';
import {
  ensureAudioDirs,
  generateCompleteSargaAudio,
  generateEmbeddedSubtitleVideo,
  generateOnDemandMasterWav,
  generateZipBundle,
  resolveSafeAudioFilePath,
  verifyAndRealignAudioFile,
} from './audioStudio/audioPipeline';
import {
  analyzeSargaAndGenerateScript,
  askAboutShloka,
  formatGeminiError,
  generateEpisodeThumbnail,
  synthesizeVoiceOver,
  transcribeAudioNote,
} from './audioStudio/geminiService';
import {
  extractRamayanaSource,
  fetchVramCatalog,
  IncompleteSargaError,
} from './audioStudio/ramayanaExtractor';
import type {
  AudioProgressEvent,
  AudioQualityOption,
  ExtractedSargaSource,
  ExtractedShloka,
  ExtractionMode,
  GenerationProgressEvent,
  ReasoningModelOption,
  ScriptDurationMinutes,
  ShlokaAnalysis,
  TtsModelOption,
  VoiceNameOption,
} from '../src/types/ramayana';
import {
  validateExtractedSource,
  verifyGeneratedScript,
} from '../src/utils/ramayanaVerification';

const activeAudioJobs = new Set<string>();

function sanitizeDriveProjectName(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

export async function registerAudioStudioRoutes(
  app: Express,
  runner: AutomationRunner,
  resolveDriveToken: (req: Request) => Promise<string | null>
): Promise<void> {
  await ensureAudioDirs();

  app.get('/api/audio-studio/vram/catalog', async (_req, res) => {
    try {
      const items = await fetchVramCatalog();
      res.json({ items });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch VRAM catalog.',
      });
    }
  });

  app.post('/api/audio-studio/extract', async (req, res) => {
    const {
      url,
      extractionMode,
      kandaNumber,
      sargaNumber,
      shlokaNumber,
    } = req.body as {
      url?: string;
      extractionMode?: ExtractionMode;
      kandaNumber?: number;
      sargaNumber?: number;
      shlokaNumber?: number;
    };

    if ((!url || typeof url !== 'string' || !url.trim()) && (!kandaNumber || !sargaNumber)) {
      res.status(400).json({ error: 'Please provide a Valmiki Ramayana URL or Kanda & Sarga numbers.' });
      return;
    }

    try {
      const source = await extractRamayanaSource({
        url,
        extractionMode,
        kandaNumber,
        sargaNumber,
        shlokaNumber,
      });
      res.json({ source });
    } catch (err) {
      if (err instanceof IncompleteSargaError) {
        res.status(422).json({
          error: err.userMessage,
          errorCode: err.code,
          detail: err.message,
        });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to extract Sanskrit Moolam.',
      });
    }
  });

  app.post('/api/audio-studio/verify-source', (req, res) => {
    const body = (req.body ?? {}) as {
      verifiedSource?: ExtractedSargaSource;
      source?: ExtractedSargaSource;
    };
    const verifiedSource = body.verifiedSource ?? body.source;
    if (!verifiedSource || !Array.isArray(verifiedSource.shlokas) || verifiedSource.shlokas.length === 0) {
      res.status(400).json({ error: 'Invalid or empty extracted source.' });
      return;
    }
    const report = validateExtractedSource({
      kandaNumber: verifiedSource.kandaNumber,
      sargaNumber: verifiedSource.sargaNumber,
      extractionMode: verifiedSource.extractionMode ?? 'complete_sarga',
      expectedRefs: verifiedSource.shlokas.map((s) => s.ref),
      shlokas: verifiedSource.shlokas,
      missingRefs: verifiedSource.sourceValidation?.missingRefs ?? [],
      outOfBoundaryRefs: verifiedSource.sourceValidation?.outOfBoundaryRefs ?? [],
      verifiedByUser: true,
    });
    res.json({
      source: { ...verifiedSource, sourceValidation: report },
      report,
    });
  });

  app.post('/api/audio-studio/generate-script-stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: GenerationProgressEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 8000);

    try {
      const {
        url,
        extractionMode = 'complete_sarga',
        kandaNumber,
        sargaNumber,
        shlokaNumber,
        verifiedSource,
        manualSargaNumber,
        durationMinutes = 5,
        reasoningModel = 'gemini-4-hydrogen',
      } = req.body as {
        url?: string;
        extractionMode?: ExtractionMode;
        kandaNumber?: number;
        sargaNumber?: number;
        shlokaNumber?: number;
        verifiedSource?: ExtractedSargaSource;
        manualSargaNumber?: number;
        durationMinutes?: ScriptDurationMinutes;
        reasoningModel?: ReasoningModelOption;
      };

      let source: ExtractedSargaSource;
      if (
        verifiedSource &&
        Array.isArray(verifiedSource.shlokas) &&
        verifiedSource.shlokas.length > 0
      ) {
        sendEvent({
          type: 'progress',
          stage: 'reading_webpage',
          message: 'Using verified Sanskrit Moolam source...',
          detail: verifiedSource.resolvedUrl,
        });
        const recheck = validateExtractedSource({
          kandaNumber: verifiedSource.kandaNumber,
          sargaNumber: verifiedSource.sargaNumber,
          extractionMode: verifiedSource.extractionMode ?? extractionMode,
          expectedRefs: verifiedSource.shlokas.map((s) => s.ref),
          shlokas: verifiedSource.shlokas,
          missingRefs: verifiedSource.sourceValidation?.missingRefs ?? [],
          outOfBoundaryRefs: verifiedSource.sourceValidation?.outOfBoundaryRefs ?? [],
          verifiedByUser: true,
        });
        if (!recheck.allPassed) {
          sendEvent({
            type: 'error',
            errorCode: 'INCOMPLETE_SARGA',
            message: 'Source verification failed. Please re-extract the Sanskrit Moolam before generating.',
            detail: recheck.checks
              .filter((c) => !c.passed)
              .map((c) => c.detail)
              .join(' '),
          });
          return;
        }
        source = { ...verifiedSource, sourceValidation: recheck };
      } else {
        if ((!url || typeof url !== 'string' || !url.trim()) && (!kandaNumber || !sargaNumber)) {
          sendEvent({
            type: 'error',
            errorCode: 'INVALID_URL',
            message: 'Please enter a valid Valmiki Ramayana webpage URL.',
          });
          return;
        }

        sendEvent({
          type: 'progress',
          stage: 'reading_webpage',
          message: 'Extracting Sanskrit shlokas...',
          detail: url || `Kanda ${kandaNumber} Sarga ${sargaNumber}`,
        });

        source = await extractRamayanaSource({
          url,
          extractionMode,
          kandaNumber,
          sargaNumber,
          shlokaNumber,
        });

        if (!source.sourceValidation.allPassed) {
          sendEvent({
            type: 'error',
            errorCode: 'INCOMPLETE_SARGA',
            message: 'Source extraction validation failed.',
            detail: source.sourceValidation.checks
              .filter((c) => !c.passed)
              .map((c) => c.detail)
              .join(' '),
          });
          return;
        }
      }

      if (manualSargaNumber && Number.isFinite(manualSargaNumber) && manualSargaNumber > 0) {
        source.sargaNumber = manualSargaNumber;
      }

      sendEvent({
        type: 'progress',
        stage: 'identifying_shlokas',
        message: 'Verifying Sarga sequence and verse numbering...',
        detail: `${source.kandaNameEnglish ?? source.kandaNameTelugu} · Sarga ${source.sargaNumber} · ${source.shlokas.length} shloka(s) (${source.shlokaRange}) verified`,
      });

      sendEvent({ type: 'source', source });

      const validDuration: ScriptDurationMinutes = [3, 5, 8, 10].includes(durationMinutes)
        ? durationMinutes
        : 5;
      const validModel = (reasoningModel && reasoningModel.trim()) || 'auto';

      const result = await analyzeSargaAndGenerateScript({
        source,
        durationMinutes: validDuration,
        reasoningModel: validModel,
        onProgress: (stage, message, detail) => {
          sendEvent({ type: 'progress', stage, message, detail });
        },
      });

      sendEvent({ type: 'complete', result });
    } catch (err) {
      if (err instanceof IncompleteSargaError) {
        sendEvent({
          type: 'error',
          errorCode: err.code,
          message: err.userMessage,
          detail: err.message,
        });
        return;
      }
      const formatted = formatGeminiError(err);
      sendEvent({
        type: 'error',
        errorCode: 'AI_ERROR',
        message: 'Failed to generate the Telugu narration script.',
        detail: formatted.message,
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/audio-studio/verify-script', (req, res) => {
    const { script, sourceShlokas, sargaNumber, kandaNumber } = req.body as {
      script?: string;
      sourceShlokas?: ExtractedShloka[];
      sargaNumber?: number;
      kandaNumber?: number;
    };

    if (!script || !Array.isArray(sourceShlokas) || !sargaNumber) {
      res.status(400).json({ error: 'script, sourceShlokas, and sargaNumber are required.' });
      return;
    }

    const report = verifyGeneratedScript({
      script,
      sourceShlokas,
      sargaNumber,
      kandaNumber,
    });
    res.json({ report });
  });

  app.post('/api/audio-studio/audio/generate-full', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: AudioProgressEvent) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 8000);

    const {
      fullScript,
      kandaNumber = 1,
      sargaNumber = 1,
      sargaTitle = '',
      voiceName = 'Kore',
      ttsModel = 'gemini-3.8-flash-lite-tts',
      speakingRate = 1.0,
      quality = 'high',
      requestKey,
    } = req.body as {
      fullScript?: string;
      kandaNumber?: number;
      sargaNumber?: number;
      sargaTitle?: string;
      voiceName?: VoiceNameOption;
      ttsModel?: TtsModelOption;
      speakingRate?: number;
      quality?: AudioQualityOption;
      requestKey?: string;
    };

    const lockKey = requestKey || `k${kandaNumber}_s${sargaNumber}`;

    if (!fullScript || !fullScript.trim()) {
      sendEvent({
        type: 'error',
        errorCode: 'INVALID_INPUT',
        message: 'Please generate or provide the complete Telugu narration script first.',
      });
      clearInterval(heartbeat);
      res.end();
      return;
    }

    if (activeAudioJobs.has(lockKey)) {
      sendEvent({
        type: 'error',
        errorCode: 'INVALID_INPUT',
        message: 'Audio generation for this Sarga is already in progress. Please wait for it to finish.',
      });
      clearInterval(heartbeat);
      res.end();
      return;
    }

    activeAudioJobs.add(lockKey);

    try {
      const validVoice: VoiceNameOption = ['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr'].includes(
        voiceName
      )
        ? voiceName
        : 'Kore';
      const validTtsModel = (ttsModel && ttsModel.trim()) || 'auto';
      const validQuality: AudioQualityOption = quality === 'standard' ? 'standard' : 'high';
      const validRate = Math.min(1.15, Math.max(0.85, Number(speakingRate) || 1.0));

      const result = await generateCompleteSargaAudio({
        fullScript,
        kandaNumber,
        sargaNumber,
        sargaTitle: sargaTitle || `Sarga ${sargaNumber}`,
        voiceName: validVoice,
        ttsModel: validTtsModel,
        speakingRate: validRate,
        quality: validQuality,
        onProgress: (stage, message, detail, completedSegments, totalSegments) => {
          sendEvent({
            type: 'progress',
            stage,
            message,
            detail,
            completedSegments,
            totalSegments,
          });
        },
      });

      // Rewrite URLs so Audio Studio downloads hit /api/audio-studio/audio/...
      const rewriteUrl = (u?: string) =>
        u ? u.replace(/^\/api\/audio\//, '/api/audio-studio/audio/') : u;
      result.mp3Url = rewriteUrl(result.mp3Url) || result.mp3Url;
      result.wavUrl = rewriteUrl(result.wavUrl) || result.wavUrl;
      result.srtUrl = rewriteUrl(result.srtUrl) || result.srtUrl;
      result.vttUrl = rewriteUrl(result.vttUrl);
      result.reportUrl = rewriteUrl(result.reportUrl);
      result.zipUrl = rewriteUrl(result.zipUrl);
      result.mkvUrl = rewriteUrl(result.mkvUrl);
      result.mp4Url = rewriteUrl(result.mp4Url);

      sendEvent({ type: 'complete', result });
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent({
        type: 'error',
        errorCode: 'TTS_ERROR',
        message: 'Complete audio generation failed.',
        detail: formatted.message,
      });
    } finally {
      activeAudioJobs.delete(lockKey);
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/audio-studio/audio/file/:filename', async (req, res) => {
    const fileParam = req.params.filename;
    const diskPath = resolveSafeAudioFilePath(fileParam);
    if (!diskPath) {
      res.status(400).json({ error: 'Invalid audio file identifier.' });
      return;
    }

    try {
      await fs.access(diskPath);
    } catch {
      res.status(404).json({ error: 'Audio file not found or expired.' });
      return;
    }

    const isDownload = req.query.download === '1';
    const requestedName =
      typeof req.query.name === 'string' && /^[a-zA-Z0-9._-]+$/.test(req.query.name)
        ? req.query.name
        : fileParam;

    if (fileParam.endsWith('.mp3')) {
      res.setHeader('Content-Type', 'audio/mpeg');
    } else if (fileParam.endsWith('.srt')) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    } else if (fileParam.endsWith('.vtt')) {
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    } else if (fileParam.endsWith('.json')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    } else if (fileParam.endsWith('.zip')) {
      res.setHeader('Content-Type', 'application/zip');
    } else if (fileParam.endsWith('.mkv')) {
      res.setHeader('Content-Type', 'video/x-matroska');
    } else if (fileParam.endsWith('.mp4')) {
      res.setHeader('Content-Type', 'video/mp4');
    } else {
      res.setHeader('Content-Type', 'audio/wav');
    }

    if (isDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
    }

    res.sendFile(diskPath);
  });

  app.get('/api/audio-studio/audio/master-wav/:audioId', async (req, res) => {
    const { audioId } = req.params;
    try {
      const wavPath = await generateOnDemandMasterWav(audioId);
      const requestedName =
        typeof req.query.name === 'string' && /^[a-zA-Z0-9._-]+$/.test(req.query.name)
          ? req.query.name
          : `${audioId}.wav`;
      res.setHeader('Content-Type', 'audio/wav');
      if (req.query.preview !== '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
      }
      res.sendFile(wavPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to prepare Master WAV.';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.get('/api/audio-studio/audio/bundle/:audioId', async (req, res) => {
    const { audioId } = req.params;
    try {
      const { zipPath, zipFilename } = await generateZipBundle(audioId);
      const requestedName =
        typeof req.query.name === 'string' && /^[a-zA-Z0-9._-]+$/.test(req.query.name)
          ? req.query.name
          : zipFilename;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
      res.sendFile(zipPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to package complete ZIP bundle.';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.get('/api/audio-studio/audio/video/:audioId', async (req, res) => {
    const { audioId } = req.params;
    const format = req.query.format === 'mp4' ? 'mp4' : 'mkv';
    try {
      const { videoPath, videoFilename } = await generateEmbeddedSubtitleVideo(audioId, format);
      const requestedName =
        typeof req.query.name === 'string' && /^[a-zA-Z0-9._-]+$/.test(req.query.name)
          ? req.query.name
          : videoFilename;
      res.setHeader('Content-Type', format === 'mp4' ? 'video/mp4' : 'video/x-matroska');
      res.setHeader('Content-Disposition', `attachment; filename="${requestedName}"`);
      res.sendFile(videoPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate video with embedded subtitles.';
      res.status(msg.includes('not found') || msg.includes('ENOENT') ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/audio-studio/audio/verify-alignment', async (req, res) => {
    const { audioId, bundledAssetFilename, fullScript, timingToleranceMs } = req.body as {
      audioId?: string;
      bundledAssetFilename?: string;
      fullScript?: string;
      timingToleranceMs?: number;
    };

    if (!fullScript || typeof fullScript !== 'string' || !fullScript.trim()) {
      res.status(400).json({ error: 'fullScript is required for audio synchronization verification.' });
      return;
    }

    try {
      const tolerance =
        typeof timingToleranceMs === 'number' && Number.isFinite(timingToleranceMs)
          ? Math.max(50, Math.min(1000, Math.round(timingToleranceMs)))
          : 250;

      const verified = await verifyAndRealignAudioFile({
        audioId: typeof audioId === 'string' ? audioId.trim() : undefined,
        bundledAssetFilename:
          typeof bundledAssetFilename === 'string'
            ? bundledAssetFilename.trim()
            : undefined,
        fullScript,
        timingToleranceMs: tolerance,
      });
      res.json(verified);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to verify audio synchronization.';
      const status = msg.includes('ENOENT') || msg.includes('not found') ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/audio-studio/tts', async (req, res) => {
    const { text, voiceName, style, ttsModel } = req.body as {
      text?: string;
      voiceName?: string;
      style?: string;
      ttsModel?: TtsModelOption;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    try {
      const audio = await synthesizeVoiceOver({
        text: text.slice(0, 4500),
        voiceName,
        style,
        ttsModel,
      });
      res.json(audio);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/audio-studio/transcribe', async (req, res) => {
    const { base64Audio, mimeType } = req.body as {
      base64Audio?: string;
      mimeType?: string;
    };

    if (!base64Audio || !mimeType) {
      res.status(400).json({ error: 'base64Audio and mimeType are required.' });
      return;
    }

    try {
      const result = await transcribeAudioNote({ base64Audio, mimeType });
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/audio-studio/generate-thumbnail', async (req, res) => {
    const {
      kandaName,
      sargaNumber,
      sargaTitle,
      shlokaRange,
      meaningSummary,
      shlokaMeanings,
      customPrompt,
      imageSize = '1K',
      aspectRatio = '16:9',
    } = req.body as {
      kandaName?: string;
      sargaNumber?: number;
      sargaTitle?: string;
      shlokaRange?: string;
      meaningSummary?: string;
      shlokaMeanings?: Array<{ ref: string; sanskritText?: string; meaning?: string }>;
      customPrompt?: string;
      imageSize?: '1K' | '2K' | '4K';
      aspectRatio?: '16:9' | '1:1' | '4:3';
    };

    if (!kandaName || !sargaNumber) {
      res.status(400).json({ error: 'kandaName and sargaNumber are required.' });
      return;
    }

    req.setTimeout(480_000);
    try {
      const validSize: '1K' | '2K' | '4K' = ['1K', '2K', '4K'].includes(imageSize) ? imageSize : '1K';
      const validAspect: '16:9' | '1:1' | '4:3' = ['16:9', '1:1', '4:3'].includes(aspectRatio)
        ? aspectRatio
        : '16:9';

      const result = await generateEpisodeThumbnail({
        kandaName,
        sargaNumber,
        sargaTitle: sargaTitle || `Sarga ${sargaNumber}`,
        shlokaRange,
        meaningSummary,
        shlokaMeanings,
        customPrompt,
        imageSize: validSize,
        aspectRatio: validAspect,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/audio-studio/ask-shloka', async (req, res) => {
    const { shloka, analysis, question, useDeepModel } = req.body as {
      shloka?: ExtractedShloka;
      analysis?: ShlokaAnalysis;
      question?: string;
      useDeepModel?: boolean;
    };

    if (!shloka || !question?.trim()) {
      res.status(400).json({ error: 'shloka and question are required.' });
      return;
    }

    try {
      const result = await askAboutShloka({ shloka, analysis, question, useDeepModel });
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  /**
   * Stage 1 -> Stage 2 Drive Handoff:
   * Uploads the generated audio (.mp3), subtitles (.srt named after project/SRT base),
   * and generated/selected thumbnail image directly to Google Drive INCOMING/<projectName>/
   * without storing persistent project inputs on the local machine.
   */
  app.post('/api/audio-studio/push-to-drive-incoming', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Connect Google Drive in the top bar first.' });
      return;
    }

    const incomingFolderId = getStudioConfig().driveFolders.inputFolder?.id;
    if (!incomingFolderId) {
      res.status(400).json({
        error: 'Google Drive INCOMING folder is not mapped. Map VIDEO_AUTOMATION folders first.',
      });
      return;
    }

    const {
      audioId,
      audioFilename,
      srtFilename,
      srtContent,
      projectName,
      imageDataUrl,
      imageMimeType,
    } = req.body as {
      audioId?: string;
      audioFilename?: string;
      srtFilename?: string;
      srtContent?: string;
      projectName?: string;
      imageDataUrl?: string;
      imageMimeType?: string;
    };

    const safeProject = sanitizeDriveProjectName(projectName || audioId || `project_${Date.now()}`);
    if (!safeProject) {
      res.status(400).json({ error: 'Invalid project folder name.' });
      return;
    }

    let audioDiskPath =
      (audioFilename && resolveSafeAudioFilePath(audioFilename)) ||
      (audioId && resolveSafeAudioFilePath(`${audioId}.wav`)) ||
      (audioId && resolveSafeAudioFilePath(`${audioId}.mp3`));
    if (audioId && (!audioDiskPath || audioDiskPath.endsWith('.mp3'))) {
      try {
        audioDiskPath = await generateOnDemandMasterWav(audioId);
      } catch {
        // Keep MP3 fallback if WAV conversion fails
      }
    }
    if (!audioDiskPath || !fsSync.existsSync(audioDiskPath)) {
      res.status(400).json({ error: 'Generated WAV/MP3 audio file was not found on temp buffer.' });
      return;
    }

    const srtDiskPath = srtFilename ? resolveSafeAudioFilePath(srtFilename) : null;
    if (!srtContent && (!srtDiskPath || !fsSync.existsSync(srtDiskPath))) {
      res.status(400).json({ error: 'Generated SRT subtitle file is required to queue a project.' });
      return;
    }

    const hasManualImage = Boolean(imageDataUrl && imageDataUrl.includes(','));

    const tmpDir = path.resolve(process.cwd(), 'data', 'audio_studio_tmp', 'drive_push', `${Date.now()}`);
    await fs.mkdir(tmpDir, { recursive: true });

    try {
      const targetSrtName = `${safeProject}.srt`;
      let targetSrtPath = srtDiskPath;
      if (srtContent && srtContent.trim()) {
        targetSrtPath = path.join(tmpDir, targetSrtName);
        await fs.writeFile(targetSrtPath, srtContent, 'utf-8');
      }

      const projectFolder = await findOrCreateDriveSubfolder(token, incomingFolderId, safeProject);

      const isWavAudio = audioDiskPath.toLowerCase().endsWith('.wav');
      const uploadedAudio = await uploadFileToDriveResumable(
        token,
        projectFolder.id,
        audioDiskPath,
        `${safeProject}.${isWavAudio ? 'wav' : 'mp3'}`,
        isWavAudio ? 'audio/wav' : 'audio/mpeg'
      );
      const uploadedSrt = await uploadFileToDriveResumable(
        token,
        projectFolder.id,
        targetSrtPath!,
        targetSrtName,
        'text/plain'
      );

      let uploadedImage: Awaited<ReturnType<typeof uploadFileToDriveResumable>> | null = null;
      if (hasManualImage && imageDataUrl) {
        const base64Payload = imageDataUrl.slice(imageDataUrl.indexOf(',') + 1);
        const resolvedImageMime =
          imageMimeType ||
          imageDataUrl.match(/^data:([^;]+);base64,/i)?.[1] ||
          'image/png';
        const imgExt = resolvedImageMime.includes('jpeg') || resolvedImageMime.includes('jpg')
          ? '.jpg'
          : resolvedImageMime.includes('webp')
          ? '.webp'
          : '.png';

        const imgTmpPath = path.join(tmpDir, `${safeProject}${imgExt}`);
        await fs.writeFile(imgTmpPath, Buffer.from(base64Payload, 'base64'));
        uploadedImage = await uploadFileToDriveResumable(
          token,
          projectFolder.id,
          imgTmpPath,
          `${safeProject}${imgExt}`,
          resolvedImageMime
        );
      }

      // Trigger Stage 2 Google Drive INCOMING monitor immediately
      const monitorResult = await runner.triggerImmediateScan().catch(() => null);

      res.json({
        ok: true,
        awaitingManualImage: !uploadedImage,
        projectFolder,
        files: {
          audio: uploadedAudio,
          srt: uploadedSrt,
          image: uploadedImage,
        },
        monitorResult,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to push generated files to Google Drive INCOMING/.',
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });
}
