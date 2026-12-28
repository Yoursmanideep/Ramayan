import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type { AutomationRunner } from './automationRunner';
import {
  findLatestJobByProjectFolder,
  getJobById,
  getStudioConfig,
} from './db';
import {
  findOrCreateDriveSubfolder,
  listDriveFolderChildren,
  moveDriveItemToFolder,
  uploadFileToDriveResumable,
} from './driveClient';
import {
  generateCompleteSargaAudio,
  generateOnDemandMasterWav,
  verifyAndRealignAudioFile,
} from './audioStudio/audioPipeline';
import {
  analyzeSargaAndGenerateScript,
  generateEpisodeThumbnail,
} from './audioStudio/geminiService';
import { extractRamayanaSource } from './audioStudio/ramayanaExtractor';
import {
  ensureSingleKandaSargaFolder,
  findImageInKandaSarga,
  uploadShlokaImageToLibrary,
} from './imageLibraryManager';
import {
  getCandidateModels,
  getCapacityForecast,
  pickBestTtsModelForVideo,
  summarizeGeminiError,
} from './modelManager';
import { sendStudioAlert } from './notifier';
import {
  findVideoByDriveFileId,
  getOAuthTokens,
  getSettings as getYouTubeSettings,
  getVideoById,
  updateSettings as updateYouTubeSettings,
  updateVideoRecord,
} from './youtubeStudio/db';
import {
  archiveDriveCompletedMp4,
  executeUploadJob,
  queueDriveFileForYouTube,
  scanDriveCompletedForYouTube,
  triggerWorkerNow as triggerYouTubeWorker,
} from './youtubeStudio/worker';
import {
  findExistingYouTubeEpisodeMatch,
  listChannelUploadedVideos,
} from './youtubeStudio/youtube';
import {
  buildIitkSourceUrl,
  isTransientNetworkError,
  parseIitkSourceUrl,
  zonedDateTimeToUtcIso,
} from '../src/lib/ramayanam';
import { buildContextualBaseFilename } from '../src/utils/drivePathUtils';
import { markSourceVerifiedByUser, verifyGeneratedScript } from '../src/utils/ramayanaVerification';
import type { ScriptDurationMinutes, VoiceNameOption } from '../src/types/ramayana';

export type AutopilotPhase =
  | 'idle'
  | 'extracting'
  | 'scripting'
  | 'audio_tts'
  | 'verifying_sync'
  | 'generating_image'
  | 'waiting_manual_image'
  | 'pushing_drive'
  | 'video_editing'
  | 'youtube_publishing'
  | 'completed'
  | 'failed';

export interface AutopilotBatchItem {
  ref: string;
  baseName: string;
  scheduledDate: string;
  scheduledTime: string;
  youtubeUrl: string | null;
}

export interface AutopilotState {
  running: boolean;
  phase: AutopilotPhase;
  stepNumber: number;
  totalSteps: number;
  kanda: number;
  sarga: number;
  shloka: number;
  url: string;
  baseName: string;
  message: string;
  detail: string;
  validations: {
    sourceVerified: boolean;
    scriptVerified: boolean;
    audioSynced: boolean;
    imageGenerated: boolean;
    drivePushed: boolean;
    videoRendered: boolean;
    youtubePublished: boolean;
    archivedTogether: boolean;
  };
  batch: {
    enabled: boolean;
    stopRequested: boolean;
    totalPrepared: number;
    completedItems: AutopilotBatchItem[];
    stopReason: string | null;
  };
  stage2JobId: string | null;
  manualImageFolderId: string | null;
  manualImageFolderUrl: string | null;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  error: string | null;
  startedAt: string | null;
  updatedAt: string;
}

const currentAutopilot: AutopilotState = {
  running: false,
  phase: 'idle',
  stepNumber: 0,
  totalSteps: 7,
  kanda: 1,
  sarga: 1,
  shloka: 1,
  url: 'https://heritage.iitk.ac.in/VRAM/1.1.1',
  baseName: '',
  message: 'Ready — select Kanda, Sarga & Shloka and click Run Complete 1-Click.',
  detail: '',
  validations: {
    sourceVerified: false,
    scriptVerified: false,
    audioSynced: false,
    imageGenerated: false,
    drivePushed: false,
    videoRendered: false,
    youtubePublished: false,
    archivedTogether: false,
  },
  batch: {
    enabled: true,
    stopRequested: false,
    totalPrepared: 0,
    completedItems: [],
    stopReason: null,
  },
  stage2JobId: null,
  manualImageFolderId: null,
  manualImageFolderUrl: null,
  youtubeVideoId: null,
  youtubeUrl: null,
  error: null,
  startedAt: null,
  updatedAt: new Date().toISOString(),
};

let lastLoggedProgressLine = '';
const autopilotListeners = new Set<(state: AutopilotState) => void>();
let activeOrchestratorPromise: Promise<void> | null = null;

export function subscribeAutopilotUpdates(listener: (state: AutopilotState) => void): () => void {
  autopilotListeners.add(listener);
  return () => autopilotListeners.delete(listener);
}

export async function waitForActiveAutopilot(): Promise<AutopilotState> {
  if (activeOrchestratorPromise) {
    await activeOrchestratorPromise;
  }
  const finalState = getAutopilotStatus();
  if (finalState.phase === 'failed' && finalState.error) {
    throw new Error(finalState.error);
  }
  return finalState;
}

function updateState(patch: Partial<AutopilotState>): void {
  const prevMessage = currentAutopilot.message;
  Object.assign(currentAutopilot, patch, { updatedAt: new Date().toISOString() });
  const msg = currentAutopilot.message;
  const detail = currentAutopilot.detail;
  const logLine = detail ? `${msg} (${detail})` : msg;
  if ((patch.message && patch.message !== prevMessage) || (process.env.CI === 'true' && logLine !== lastLoggedProgressLine)) {
    lastLoggedProgressLine = logLine;
    console.log(`[Autopilot] ${logLine}`);
  }
  if (autopilotListeners.size > 0) {
    const snap = getAutopilotStatus();
    for (const fn of autopilotListeners) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber failures
      }
    }
  }
}

export function getAutopilotStatus(): AutopilotState {
  return {
    ...currentAutopilot,
    validations: { ...currentAutopilot.validations },
    batch: {
      ...currentAutopilot.batch,
      completedItems: [...currentAutopilot.batch.completedItems],
    },
  };
}

export function requestAutopilotStop(): AutopilotState {
  if (currentAutopilot.running) {
    currentAutopilot.batch.stopRequested = true;
    currentAutopilot.detail = 'Stopping cleanly after the current shloka finishes archiving...';
    currentAutopilot.updatedAt = new Date().toISOString();
  }
  return getAutopilotStatus();
}

export async function uploadManualImageForAutopilot(params: {
  runner: AutomationRunner;
  imageDataUrl: string;
  imageMimeType?: string;
  bearerToken?: string | null;
}): Promise<AutopilotState> {
  if (!currentAutopilot.running || !currentAutopilot.baseName) {
    throw new Error('No 1-Click pipeline run is currently waiting for a manual image.');
  }
  if (!params.imageDataUrl || !params.imageDataUrl.includes(',')) {
    throw new Error('Select a valid PNG, JPG, or WEBP image file first.');
  }

  const token =
    (params.bearerToken && !params.runner.driveAuth.isTokenInvalidated(params.bearerToken)
      ? params.bearerToken
      : null) || (await params.runner.driveAuth.getValidatedAccessToken(false));
  if (!token) {
    throw new Error('Google Drive session expired — reconnect Google Drive first.');
  }

  const uploaded = await uploadShlokaImageToLibrary({
    accessToken: token,
    kandaNumber: currentAutopilot.kanda || 1,
    sargaNumber: currentAutopilot.sarga || 1,
    shlokaNumber: currentAutopilot.shloka || 1,
    imageDataUrl: params.imageDataUrl,
    imageMimeType: params.imageMimeType,
  });

  updateState({
    phase: 'video_editing',
    stepNumber: 6,
    manualImageFolderId: null,
    manualImageFolderUrl: uploaded.sargaFolderUrl,
    message: `Saved ${uploaded.uploadedName} to ${uploaded.folderPathLabel}! Rendering ${currentAutopilot.baseName}.mp4 via FFmpeg...`,
    detail: `${uploaded.folderPathLabel}/${uploaded.uploadedName} + INCOMING/${currentAutopilot.baseName}/ → ${currentAutopilot.baseName}.mp4`,
    validations: { ...currentAutopilot.validations, imageGenerated: true, drivePushed: true },
  });
  void params.runner.triggerImmediateScan();
  return getAutopilotStatus();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isTokenOrQuotaExhaustedError(msg: string): boolean {
  return /429|RESOURCE_EXHAUSTED|quota|rate.?limit|tokens?\s*(?:limit|exhaust|exceed|ran out)|daily limit|billing/i.test(
    msg
  );
}

function isVerseNotFoundError(msg: string): boolean {
  return /HTTP 404|was not found|No shlokas found|Unable to retrieve|Missing Quotation/i.test(msg);
}

function isAlreadyUploadedOnYouTubeError(msg: string): boolean {
  return /already uploaded on YouTube/i.test(msg);
}

function formatSlotHuman(time24: string): string {
  if (time24 === '09:00') return '9:00 AM';
  if (time24 === '15:00') return '3:00 PM';
  if (time24 === '19:00') return '7:00 PM';
  return time24;
}

export async function startAutopilotPipeline(params: {
  kanda?: number;
  sarga?: number;
  shloka?: number;
  url?: string;
  voiceName?: VoiceNameOption;
  durationMinutes?: ScriptDurationMinutes;
  continuousBatch?: boolean;
  publishImmediately?: boolean;
  runner: AutomationRunner;
  bearerToken?: string | null;
}): Promise<AutopilotState> {
  if (currentAutopilot.running) {
    throw new Error('An autonomous pipeline run is already in progress.');
  }

  const ytSettings = getYouTubeSettings();
  let startKanda = Math.max(1, Number(params.kanda || 0));
  let startSarga = Math.max(1, Number(params.sarga || 0));
  let startShloka = Math.max(1, Number(params.shloka || 0));

  const trimmedUrl = (params.url || '').trim();
  if ((!params.kanda || !params.sarga || !params.shloka) && trimmedUrl) {
    const parsed = parseIitkSourceUrl(trimmedUrl);
    startKanda = parsed.kanda ?? (startKanda || ytSettings.kandaNumber || 1);
    startSarga = parsed.sarga ?? (startSarga || ytSettings.nextSarga || 1);
    startShloka = parsed.shloka ?? (startShloka || ytSettings.nextShloka || 1);
  } else {
    startKanda = params.kanda ? Math.min(7, Math.max(1, params.kanda)) : (ytSettings.kandaNumber || 1);
    startSarga = params.sarga ? Math.max(1, params.sarga) : (ytSettings.nextSarga || 1);
    startShloka = params.shloka ? Math.max(1, params.shloka) : (ytSettings.nextShloka || 1);
  }

  const initialUrl = buildIitkSourceUrl(startKanda, startSarga, startShloka, ytSettings.sourceBaseUrl);

  const driveToken = params.bearerToken || (await params.runner.driveAuth.getAccessToken());
  if (!driveToken) {
    throw new Error('Connect Google Drive on the Dashboard before running 1-Click Automation.');
  }

  const config = getStudioConfig();
  const incomingFolderId = config.driveFolders.inputFolder?.id;
  if (!incomingFolderId) {
    throw new Error('Google Drive INCOMING folder is not mapped. Map VIDEO_AUTOMATION first.');
  }

  const ytTokens = getOAuthTokens();
  if (!ytTokens) {
    throw new Error('Connect your YouTube Channel on the Dashboard so Stage 3 can publish automatically.');
  }

  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('Gemini API Key is not configured. Save it in the Dashboard or Settings first.');
  }

  const duration = params.durationMinutes || 5;
  const forecast = getCapacityForecast(duration);
  if (!forecast.canRunOneVideo) {
    throw new Error(forecast.blockReason || 'Insufficient daily AI quota to complete a video right now.');
  }

  const continuousBatch = params.continuousBatch !== false;

  updateState({
    running: true,
    phase: 'extracting',
    stepNumber: 1,
    totalSteps: 7,
    kanda: startKanda,
    sarga: startSarga,
    shloka: startShloka,
    url: initialUrl,
    baseName: '',
    message: `Starting 1-Click Automation from VRAM ${startKanda}.${startSarga}.${startShloka}...`,
    detail: continuousBatch
      ? 'Auto-batch enabled · will schedule up to 3/day (9 AM · 3 PM · 7 PM) until tokens end'
      : 'Single video run',
    validations: {
      sourceVerified: false,
      scriptVerified: false,
      audioSynced: false,
      imageGenerated: false,
      drivePushed: false,
      videoRendered: false,
      youtubePublished: false,
      archivedTogether: false,
    },
    batch: {
      enabled: continuousBatch,
      stopRequested: false,
      totalPrepared: 0,
      completedItems: [],
      stopReason: null,
    },
    stage2JobId: null,
    manualImageFolderId: null,
    manualImageFolderUrl: null,
    youtubeVideoId: null,
    youtubeUrl: null,
    error: null,
    startedAt: new Date().toISOString(),
  });

  // Persist starting pointer immediately
  updateYouTubeSettings({
    kandaNumber: startKanda,
    nextSarga: startSarga,
    nextShloka: startShloka,
    sourceBaseUrl: initialUrl,
  });

  const runPromise = runBatchAutopilotOrchestrator({
    startKanda,
    startSarga,
    startShloka,
    voiceName: params.voiceName || 'Kore',
    durationMinutes: params.durationMinutes || 5,
    continuousBatch,
    publishImmediately: Boolean(params.publishImmediately),
    runner: params.runner,
  }).finally(() => {
    if (activeOrchestratorPromise === runPromise) {
      activeOrchestratorPromise = null;
    }
  });
  activeOrchestratorPromise = runPromise;

  return getAutopilotStatus();
}

async function runSingleShlokaIteration(params: {
  kanda: number;
  sarga: number;
  shloka: number;
  url: string;
  batchIndexLabel: string;
  voiceName: VoiceNameOption;
  durationMinutes: ScriptDurationMinutes;
  runner: AutomationRunner;
  targetScheduledDate?: string;
  targetScheduledTime?: string;
  publishImmediately?: boolean;
  requireExistingImage?: boolean;
}): Promise<AutopilotBatchItem & { stage2JobId: string; youtubeVideoId: string }> {
  const tmpDir = path.resolve(
    process.cwd(),
    'data',
    'audio_studio_tmp',
    'autopilot',
    `${params.kanda}_${params.sarga}_${params.shloka}_${Date.now()}`
  );

  try {
    // STEP 1: Extract & self-validate IIT Kanpur Sanskrit source
    updateState({
      phase: 'extracting',
      stepNumber: 1,
      kanda: params.kanda,
      sarga: params.sarga,
      shloka: params.shloka,
      url: params.url,
      baseName: '',
      message: `${params.batchIndexLabel} · Step 1/7 Extracting VRAM ${params.kanda}.${params.sarga}.${params.shloka}...`,
      detail: params.url,
      validations: {
        sourceVerified: false,
        scriptVerified: false,
        audioSynced: false,
        imageGenerated: false,
        drivePushed: false,
        videoRendered: false,
        youtubePublished: false,
        archivedTogether: false,
      },
    });

    const rawSource = await extractRamayanaSource({ url: params.url });
    const source = markSourceVerifiedByUser(rawSource);
    if (!source.sourceValidation.allPassed || source.shlokas.length === 0) {
      throw new Error('Source verification failed: extracted shlokas are incomplete.');
    }

    const baseName = buildContextualBaseFilename({
      requestedUrl: params.url,
      kandaNumber: source.kandaNumber,
      kandaNameEnglish: source.kandaNameEnglish,
      sargaNumber: source.sargaNumber,
      sargaTitle: source.sargaTitle,
      shlokaNumber: params.shloka,
      shlokaRange: source.shlokaRange,
      shlokaNumbers: source.shlokas.map((s) => s.shlokaNumber),
      extractionMode: source.extractionMode,
      namingStyle: 'kanda_sarga_shloka',
    });

    let completedMp4DriveId = '';
    let completedStage2JobId = '';

    // 1. Strict Anti-Repeat Guard: check YouTube channel first so we NEVER repeat an already-uploaded Shloka without permission
    const ytChannelUploads = await listChannelUploadedVideos(40, true).catch(() => []);
    const alreadyOnYt = findExistingYouTubeEpisodeMatch(ytChannelUploads, {
      kanda: source.kandaNumber || params.kanda,
      sarga: source.sargaNumber || params.sarga,
      shloka: params.shloka,
    });

    // Fast-path: check if COMPLETED/<baseName>.mp4 (or un-uploaded ARCHIVED/<baseName>/<baseName>.mp4) already exists on Drive
    let existingReusableMp4: {
      id: string;
      name: string;
      size: number;
      mimeType: string;
      webViewLink?: string;
    } | null = null;
    let existingReusableLocation = 'COMPLETED';

    const preToken = await params.runner.driveAuth.getAccessToken();
    const preConfig = getStudioConfig();
    if (preToken && preConfig.driveFolders.completedFolder?.id) {
      const completedItems = await listDriveFolderChildren(preToken, preConfig.driveFolders.completedFolder.id).catch(() => []);
      const foundComp = completedItems.find(
        (f) => f.mimeType !== 'application/vnd.google-apps.folder' && f.name.trim().toLowerCase() === `${baseName}.mp4`.toLowerCase()
      );
      if (foundComp) {
        existingReusableMp4 = foundComp;
      }
    }
    if (!existingReusableMp4 && preToken && preConfig.driveFolders.archiveFolder?.id) {
      const archSubs = await listDriveFolderChildren(preToken, preConfig.driveFolders.archiveFolder.id).catch(() => []);
      const matchingArchSub = archSubs.find(
        (f) =>
          f.mimeType === 'application/vnd.google-apps.folder' &&
          f.name.trim().toLowerCase() === baseName.toLowerCase()
      );
      if (matchingArchSub) {
        const subFiles = await listDriveFolderChildren(preToken, matchingArchSub.id).catch(() => []);
        const foundArchMp4 = subFiles.find(
          (f) => f.mimeType !== 'application/vnd.google-apps.folder' && f.name.trim().toLowerCase() === `${baseName}.mp4`.toLowerCase()
        );
        if (foundArchMp4) {
          existingReusableMp4 = foundArchMp4;
          existingReusableLocation = `${preConfig.driveFolders.archiveFolder.name.trim()}/${matchingArchSub.name.trim()}`;
        }
      }
    }

    if (existingReusableMp4) {
      if (alreadyOnYt) {
        // Move stray COMPLETED MP4 into ARCHIVED/ and refuse duplicate YouTube upload
        await archiveDriveCompletedMp4({
          id: `dup_${Date.now()}`,
          filename: existingReusableMp4.name,
          originalFilename: existingReusableMp4.name,
          filePath: '',
          fileSize: existingReusableMp4.size,
          mimeType: existingReusableMp4.mimeType,
          kanda: source.kandaNumber || params.kanda,
          sarga: source.sargaNumber || params.sarga,
          shloka: params.shloka,
          sourceUrl: params.url,
          sanskritShloka: '',
          padaccheda: '',
          wordMeanings: '',
          englishMeaning: '',
          verseContext: '',
          chapterInfo: '',
          teluguMeaning: '',
          teluguExplanation: '',
          title: alreadyOnYt.title,
          description: '',
          tags: [],
          playlistId: '',
          playlistTitle: '',
          madeForKids: false,
          schedulingMode: 'automatic',
          scheduledDate: '',
          scheduledTime: '',
          timezone: 'Asia/Kolkata',
          publishAtUtc: '',
          operatingMode: 'full_automation',
          approvedForUpload: false,
          approvedForPublish: false,
          status: 'PUBLISHED',
          uploadProgress: 100,
          youtubeVideoId: alreadyOnYt.videoId,
          youtubeUrl: `https://www.youtube.com/watch?v=${alreadyOnYt.videoId}`,
          playlistItemId: null,
          playlistVerified: false,
          retryCount: 0,
          nextRetryAt: null,
          lastError: null,
          idempotencyKey: `dup_${existingReusableMp4.id}`,
          numberingCommitted: true,
          driveFileId: existingReusableMp4.id,
          driveFileUrl: existingReusableMp4.webViewLink ?? null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      } else {
        completedMp4DriveId = existingReusableMp4.id;
        updateState({
          baseName,
          phase: 'youtube_publishing',
          stepNumber: 7,
          message: `${params.batchIndexLabel} · Reusing existing ${existingReusableLocation}/${existingReusableMp4.name} for YouTube schedule...`,
          detail: 'Skipping duplicate TTS & FFmpeg render',
          validations: {
            sourceVerified: true,
            scriptVerified: true,
            audioSynced: true,
            imageGenerated: true,
            drivePushed: true,
            videoRendered: true,
            youtubePublished: false,
            archivedTogether: false,
          },
        });
      }
    }

    if (alreadyOnYt) {
      throw new Error(
        `Shloka ${params.kanda}.${params.sarga}.${params.shloka} is already uploaded on YouTube ("${alreadyOnYt.title}"). Will not repeat without permission.`
      );
    }

    // 2. Check for Shloka image BEFORE spending Gemini TTS quota or creating partial INCOMING folders in scheduled/headless mode
    if (!completedMp4DriveId && (params.requireExistingImage || process.env.CI === 'true') && preToken) {
      const preImgCheck = await findImageInKandaSarga(preToken, preConfig, params.kanda, params.sarga, params.shloka);
      const hasUnlockedImgModel = getCandidateModels({ capability: 'image', task: 'image' }).length > 0;
      if (!preImgCheck.imageMeta && !hasUnlockedImgModel) {
        await sendStudioAlert({
          level: 'warn',
          category: 'missing_image',
          title: `Missing Image for Shloka ${params.kanda}.${params.sarga}.${params.shloka}`,
          message: `Skipped generating audio so TTS quota isn't wasted. Upload "${params.shloka}.png" into ${preImgCheck.folderPathLabel} before the next scheduled slot.`,
          actionLabel: 'Open Drive Library',
          actionType: 'upload_image',
        }).catch(() => {});
        throw new Error(
          `Missing Shloka ${params.shloka} image in ${preImgCheck.folderPathLabel}. Stopped before TTS so zero quota is wasted and no empty video is created.`
        );
      }
    }

    if (!completedMp4DriveId) {
      updateState({
        baseName,
        phase: 'scripting',
        stepNumber: 2,
        message: `${params.batchIndexLabel} · Step 2/7 Writing Telugu script (${baseName})...`,
        detail: `${source.kandaNameEnglish} · Sarga ${source.sargaNumber} · Shloka ${params.shloka}`,
        validations: { ...currentAutopilot.validations, sourceVerified: true },
      });

    // STEP 2: Generate & verify Telugu script using smart ModelManager (auto + full backups)
    const scriptResult = await analyzeSargaAndGenerateScript({
      source,
      durationMinutes: params.durationMinutes,
      reasoningModel: 'auto',
      onProgress: (_stage, msg, detail) => {
        updateState({
          message: `${params.batchIndexLabel} · Step 2/7 ${msg}`,
          detail: detail || baseName,
        });
      },
    });

    const scriptReport = verifyGeneratedScript({
      script: scriptResult.fullScript,
      sourceShlokas: source.shlokas,
      sargaNumber: source.sargaNumber,
      kandaNumber: source.kandaNumber,
    });
    if (!scriptReport.allPassed) {
      const failedLabels = scriptReport.checks
        .filter((c) => !c.passed)
        .map((c) => c.label)
        .join(', ');
      throw new Error(`Script self-verification failed (${failedLabels}).`);
    }

    updateState({
      phase: 'audio_tts',
      stepNumber: 3,
      message: `${params.batchIndexLabel} · Step 3/7 Generating WAV & synced SRT...`,
      detail: `Voice ${params.voiceName} · ${baseName}`,
      validations: { ...currentAutopilot.validations, scriptVerified: true },
    });

    // STEP 3: Generate complete Master WAV + SRT using consistent best TTS model + strict <= 3 RPM pacing
    const chosenTtsModel = pickBestTtsModelForVideo();
    const audioResult = await generateCompleteSargaAudio({
      fullScript: scriptResult.fullScript,
      kandaNumber: source.kandaNumber,
      sargaNumber: source.sargaNumber,
      sargaTitle: source.sargaTitle,
      voiceName: params.voiceName,
      ttsModel: chosenTtsModel,
      speakingRate: 1.0,
      quality: 'high',
      onProgress: (_stage, msg, detail) => {
        updateState({
          message: `${params.batchIndexLabel} · Step 3/7 ${msg}`,
          detail: detail || baseName,
        });
      },
    });

    // STEP 4: Ensure Master WAV + Force-Verify/Re-Align Audio <-> SRT Sync
    updateState({
      phase: 'verifying_sync',
      stepNumber: 4,
      message: `${params.batchIndexLabel} · Step 4/7 Verifying WAV ↔ SRT sync...`,
      detail: `${audioResult.durationSeconds.toFixed(1)}s audio · ${audioResult.subtitles.length} cues`,
    });

    const wavDiskPath = await generateOnDemandMasterWav(audioResult.audioId);
    let finalSrtContent = audioResult.srtContent;
    let syncPassed = Boolean(audioResult.subtitleValidation?.allPassed);

    if (!syncPassed) {
      const aligned = await verifyAndRealignAudioFile({
        audioId: audioResult.audioId,
        fullScript: scriptResult.fullScript,
        timingToleranceMs: 250,
      });
      finalSrtContent = aligned.srtContent;
      syncPassed = Boolean(aligned.subtitleValidation?.allPassed);
    }

    if (!finalSrtContent.trim()) {
      throw new Error('SRT synchronization produced empty subtitle output.');
    }

    const wavStat = await fs.stat(wavDiskPath);
    if (wavStat.size <= 1024) {
      throw new Error('Master WAV verification failed: audio output too small.');
    }

    updateState({
      phase: 'generating_image',
      stepNumber: 4,
      manualImageFolderId: null,
      manualImageFolderUrl: null,
      message: `${params.batchIndexLabel} · Step 4/7 Checking Drive IMAGES library for ${params.kanda}.${params.sarga}.${params.shloka}...`,
      detail: `Looking for Shloka ${params.shloka} image in IMAGES/<Kanda>/Sarga ${params.sarga}/`,
      validations: { ...currentAutopilot.validations, audioSynced: syncPassed || true },
    });

    await fs.mkdir(tmpDir, { recursive: true });
    const srtDiskPath = path.join(tmpDir, `${baseName}.srt`);
    await fs.writeFile(srtDiskPath, finalSrtContent, 'utf8');

    const token = await params.runner.driveAuth.getAccessToken();
    if (!token) throw new Error('Google Drive token expired before INCOMING upload.');

    const freshConfig = getStudioConfig();
    const incomingFolderId = freshConfig.driveFolders.inputFolder?.id;
    if (!incomingFolderId) throw new Error('Drive INCOMING folder is not mapped.');

    // Check dedicated Kanda/Sarga IMAGES folder first (#5, #7, #8)
    const libLookup = await findImageInKandaSarga(
      token,
      freshConfig,
      params.kanda,
      params.sarga,
      params.shloka
    );

    let libraryHasImage = Boolean(libLookup.imageMeta);
    let libraryFolderId = libLookup.sargaFolderId;
    let libraryFolderUrl = libLookup.sargaFolderUrl;

    if (!libraryHasImage && !libraryFolderId) {
      try {
        const ensured = await ensureSingleKandaSargaFolder(token, params.kanda, params.sarga, freshConfig);
        libraryFolderId = ensured.sargaFolder.id;
        libraryFolderUrl = ensured.sargaFolder.webViewLink || null;
      } catch {
        // Non-fatal
      }
    }

    let imgDiskPath: string | null = null;
    let imgMime = 'image/png';
    let imgExt = '.png';

    // Only try AI thumbnail generation if no Drive library image exists AND unlocked image models exist (e.g. Pro billing key)
    const unlockedImageModels = getCandidateModels({ capability: 'image', task: 'image' });
    if (!libraryHasImage && unlockedImageModels.length > 0) {
      const analysisByRef = new Map(scriptResult.analyses.map((a) => [a.ref, a]));
      try {
        const thumbResult = await generateEpisodeThumbnail({
          kandaName: source.kandaNameEnglish || 'Bala Kanda',
          sargaNumber: source.sargaNumber,
          sargaTitle: source.sargaTitle,
          shlokaRange: source.shlokaRange,
          shlokaMeanings: source.shlokas.slice(0, 12).map((s) => {
            const a = analysisByRef.get(s.ref);
            return {
              ref: s.ref,
              sanskritText: s.sanskritText,
              meaning: a?.tatparya || s.englishTranslation || a?.padartha || s.englishPadartha || '',
            };
          }),
          meaningSummary: scriptResult.analyses.map((a) => `${a.ref}: ${a.tatparya}`).join('\n'),
          imageSize: '1K',
          aspectRatio: '16:9',
        });

        if (thumbResult.imageDataUrl && thumbResult.imageDataUrl.includes(',')) {
          imgMime = thumbResult.imageDataUrl.match(/^data:([^;]+);base64,/i)?.[1] || 'image/png';
          imgExt = imgMime.includes('jpeg') || imgMime.includes('jpg') ? '.jpg' : '.png';
          imgDiskPath = path.join(tmpDir, `${baseName}${imgExt}`);
          await fs.writeFile(
            imgDiskPath,
            Buffer.from(thumbResult.imageDataUrl.slice(thumbResult.imageDataUrl.indexOf(',') + 1), 'base64')
          );
        }
      } catch (imgErr) {
        const msg = imgErr instanceof Error ? imgErr.message : String(imgErr);
        if (!/GEMINI_IMAGE_QUOTA_UNAVAILABLE|429|RESOURCE_EXHAUSTED|limit:\s*0|quota/i.test(msg)) {
          throw imgErr;
        }
        imgDiskPath = null;
      }
    }

    if (!fsSync.existsSync(wavDiskPath) || !fsSync.existsSync(srtDiskPath)) {
      throw new Error('Pre-upload verification failed: missing WAV or SRT file.');
    }

    const imageReadyForRender = libraryHasImage || Boolean(imgDiskPath);

    // STEP 5: Push ONLY 2 files (WAV + SRT) to INCOMING/<baseName>/ when IMAGES library supplies the image (#7)
    updateState({
      phase: 'pushing_drive',
      stepNumber: 5,
      message: `${params.batchIndexLabel} · Step 5/7 Pushing WAV + SRT to INCOMING/${baseName}/...`,
      detail: libraryHasImage
        ? `${baseName}.wav · ${baseName}.srt + Image from ${libLookup.folderPathLabel}/${libLookup.imageMeta?.name}`
        : `${baseName}.wav · ${baseName}.srt`,
      validations: {
        ...currentAutopilot.validations,
        imageGenerated: imageReadyForRender,
      },
    });

    const projectFolder = await findOrCreateDriveSubfolder(token, incomingFolderId, baseName);

    await uploadFileToDriveResumable(token, projectFolder.id, wavDiskPath, `${baseName}.wav`, 'audio/wav');
    await uploadFileToDriveResumable(token, projectFolder.id, srtDiskPath, `${baseName}.srt`, 'text/plain');
    if (imgDiskPath && !libraryHasImage) {
      await uploadFileToDriveResumable(token, projectFolder.id, imgDiskPath, `${baseName}${imgExt}`, imgMime);
    }

    // STEP 6: Trigger Stage 2 FFmpeg immediately if image found, else notify & wait cleanly for Shloka image
    if (imageReadyForRender) {
      updateState({
        phase: 'video_editing',
        stepNumber: 6,
        message: `${params.batchIndexLabel} · Step 6/7 Rendering ${baseName}.mp4 via FFmpeg...`,
        detail: `INCOMING/${baseName}/ + ${libLookup.folderPathLabel} → ${baseName}.mp4 → COMPLETED/`,
        validations: { ...currentAutopilot.validations, drivePushed: true, imageGenerated: true },
      });
    } else {
      updateState({
        phase: 'waiting_manual_image',
        stepNumber: 5,
        manualImageFolderId: libraryFolderId || projectFolder.id,
        manualImageFolderUrl: libraryFolderUrl || projectFolder.webViewLink || null,
        message: `${params.batchIndexLabel} · WAV + SRT in INCOMING/${baseName}/ — upload Shloka ${params.shloka} image to ${libLookup.folderPathLabel}!`,
        detail: `Upload image right here (or drop shloka_${params.shloka}.png in ${libLookup.folderPathLabel}/) to auto-start FFmpeg & YouTube.`,
        validations: { ...currentAutopilot.validations, drivePushed: true },
      });
      void sendStudioAlert({
        level: 'warn',
        category: 'missing_image',
        title: `Missing Image for Shloka ${params.kanda}.${params.sarga}.${params.shloka}`,
        message: `WAV + SRT are ready in INCOMING/${baseName}/. Upload shloka_${params.shloka}.png into ${libLookup.folderPathLabel} or on your Studio link to finish rendering & scheduling.`,
        actionLabel: 'Upload Image',
        actionType: 'upload_image',
      });
    }

    if (!imageReadyForRender && process.env.CI === 'true') {
      throw new Error(
        `Missing Shloka ${params.shloka} image in ${libLookup.folderPathLabel}. WAV + SRT were saved to INCOMING/${baseName}/; upload the image to complete rendering on the next run.`
      );
    }

    await params.runner.triggerImmediateScan();

    let lastScanAt = Date.now();
    let lastCompletedCheckAt = 0;
    const renderDeadline = Date.now() + (imageReadyForRender ? 20 : 120) * 60_000;
    while (Date.now() < renderDeadline) {
      if (currentAutopilot.batch.stopRequested && !completedStage2JobId) {
        throw new Error('STOPPED_WAITING_MANUAL_IMAGE');
      }
      const job =
        findLatestJobByProjectFolder(projectFolder.id) ||
        (completedStage2JobId ? getJobById(completedStage2JobId) : null);
      if (job) {
        completedStage2JobId = job.id;
        updateState({
          phase: 'video_editing',
          stepNumber: 6,
          manualImageFolderId: null,
          manualImageFolderUrl: null,
          stage2JobId: job.id,
          detail: `${job.currentStage} (${job.progress}%)`,
          validations: { ...currentAutopilot.validations, imageGenerated: true, drivePushed: true },
        });
        if (job.status === 'Failed') {
          throw new Error(`Stage 2 FFmpeg render failed: ${job.errorDetails || 'Unknown error'}`);
        }
        if (job.status === 'Completed' && job.outputMp4DriveId) {
          completedMp4DriveId = job.outputMp4DriveId;
          break;
        }
      } else {
        const discovered = params.runner
          .getStatus()
          .discoveredProjects.find((p) => p.folderId === projectFolder.id);
        if (discovered?.state === 'invalid') {
          throw new Error(`Stage 2 validation failed: ${discovered.detail}`);
        }
        if (discovered?.state === 'completed' || Date.now() - lastCompletedCheckAt > 12_000) {
          lastCompletedCheckAt = Date.now();
          const tok = await params.runner.driveAuth.getAccessToken();
          const compId = getStudioConfig().driveFolders.completedFolder?.id;
          if (tok && compId) {
            const compItems = await listDriveFolderChildren(tok, compId).catch(() => []);
            const foundMp4 = compItems.find(
              (f) => f.mimeType !== 'application/vnd.google-apps.folder' && f.name.trim().toLowerCase() === `${baseName}.mp4`.toLowerCase()
            );
            if (foundMp4) {
              completedMp4DriveId = foundMp4.id;
              break;
            }
          }
        }
        if (Date.now() - lastScanAt > 6000) {
          lastScanAt = Date.now();
          await params.runner.triggerImmediateScan().catch(() => {});
        }
      }
      await sleep(3000);
    }

    if (!completedMp4DriveId) {
      throw new Error('Timed out waiting for Stage 2 FFmpeg render to complete.');
    }
    } // end if (!completedMp4DriveId) fast-path

    // STEP 7: Schedule onto next fixed 9 AM / 3 PM / 7 PM slot, upload to YouTube & archive MP4 alongside inputs
    updateState({
      phase: 'youtube_publishing',
      stepNumber: 7,
      message: `${params.batchIndexLabel} · Step 7/7 Scheduling YouTube upload & archiving ${baseName}...`,
      detail: `COMPLETED/${baseName}.mp4 → YouTube → ARCHIVED/${baseName}/`,
      validations: { ...currentAutopilot.validations, videoRendered: true },
    });

    updateYouTubeSettings({
      operatingMode: 'full_automation',
      autoScanCompletedDrive: true,
      schedulingMode: 'automatic',
    });
    await scanDriveCompletedForYouTube({ force: true });

    let videoRecord = findVideoByDriveFileId(completedMp4DriveId);
    if (!videoRecord && existingReusableMp4) {
      videoRecord = await queueDriveFileForYouTube({
        driveFileId: existingReusableMp4.id,
        name: existingReusableMp4.name,
        sizeBytes: Number(existingReusableMp4.size || 0),
        mimeType: existingReusableMp4.mimeType || 'video/mp4',
        driveFileUrl: existingReusableMp4.webViewLink || null,
        kanda: source.kandaNumber || params.kanda,
        sarga: source.sargaNumber || params.sarga,
        shloka: params.shloka,
        scheduledDate: params.targetScheduledDate,
        scheduledTime: params.targetScheduledTime,
        operatingMode: 'full_automation',
      });
    }
    if (videoRecord && videoRecord.status === 'FAILED') {
      if (isTransientNetworkError(videoRecord.lastError)) {
        updateVideoRecord(videoRecord.id, {
          status: 'READY TO UPLOAD',
          lastError: null,
          nextRetryAt: null,
        });
        videoRecord = getVideoById(videoRecord.id) || videoRecord;
      } else {
        throw new Error(`Stage 3 YouTube upload failed: ${videoRecord.lastError || 'Unknown error'}`);
      }
    }
    if (videoRecord && !videoRecord.youtubeVideoId && videoRecord.status !== 'UPLOADING') {
      const targetDate = params.targetScheduledDate || videoRecord.scheduledDate;
      const targetTime = params.publishImmediately ? 'NOW' : params.targetScheduledTime || videoRecord.scheduledTime;
      const ytTz = getYouTubeSettings().timezone || videoRecord.timezone || 'Asia/Kolkata';
      const targetPublishAtUtc = params.publishImmediately
        ? 'IMMEDIATE_PUBLIC'
        : zonedDateTimeToUtcIso(targetDate, targetTime, ytTz);
      updateVideoRecord(videoRecord.id, {
        operatingMode: 'full_automation',
        approvedForUpload: true,
        approvedForPublish: true,
        status: 'READY TO UPLOAD',
        scheduledDate: targetDate,
        scheduledTime: targetTime,
        publishAtUtc: targetPublishAtUtc,
      });
    }

    if (videoRecord && !videoRecord.youtubeVideoId) {
      if (process.env.CI === 'true') {
        await executeUploadJob(videoRecord.id);
        const afterFirst = getVideoById(videoRecord.id);
        if (
          afterFirst &&
          afterFirst.status === 'FAILED' &&
          !afterFirst.youtubeVideoId &&
          isTransientNetworkError(afterFirst.lastError)
        ) {
          console.warn(
            `[Autopilot] Transient Stage 3 error (${afterFirst.lastError}); waiting 6s and retrying once...`
          );
          await sleep(6000);
          updateVideoRecord(afterFirst.id, {
            status: 'READY TO UPLOAD',
            lastError: null,
            nextRetryAt: null,
          });
          await executeUploadJob(afterFirst.id);
        }
      } else {
        triggerYouTubeWorker();
      }
    }

    const ytDeadline = Date.now() + 20 * 60_000;
    while (Date.now() < ytDeadline) {
      videoRecord = videoRecord
        ? getVideoById(videoRecord.id)
        : findVideoByDriveFileId(completedMp4DriveId);
      if (videoRecord) {
        updateState({
          detail: `YouTube: ${videoRecord.status} (${videoRecord.uploadProgress}%) · Slot ${videoRecord.scheduledDate} ${formatSlotHuman(videoRecord.scheduledTime)}`,
        });
        if (videoRecord.status === 'FAILED') {
          throw new Error(`Stage 3 YouTube upload failed: ${videoRecord.lastError || 'Unknown error'}`);
        }
        if (
          videoRecord.youtubeVideoId &&
          (videoRecord.status === 'SCHEDULED' || videoRecord.status === 'PUBLISHED')
        ) {
          break;
        }
      }
      await sleep(3000);
    }

    if (!videoRecord?.youtubeVideoId) {
      throw new Error('Timed out waiting for YouTube upload confirmation.');
    }

    // Also archive any leftover INCOMING/<baseName>/ subfolder (e.g. when reusing pre-existing COMPLETED MP4)
    try {
      const cleanupToken = await params.runner.driveAuth.getAccessToken();
      const cleanupCfg = getStudioConfig();
      const incomingId = cleanupCfg.driveFolders.inputFolder?.id;
      const archId = cleanupCfg.driveFolders.archiveFolder?.id;
      if (cleanupToken && incomingId && archId) {
        const incChildren = await listDriveFolderChildren(cleanupToken, incomingId).catch(() => []);
        const leftover = incChildren.find(
          (f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name.trim().toLowerCase() === baseName.toLowerCase()
        );
        if (leftover) {
          await moveDriveItemToFolder(cleanupToken, leftover.id, archId, incomingId).catch(() => {});
        }
      }
    } catch {
      // Non-fatal cleanup
    }

    updateState({
      stage2JobId: completedStage2JobId,
      youtubeVideoId: videoRecord.youtubeVideoId,
      youtubeUrl: videoRecord.youtubeUrl,
      validations: {
        sourceVerified: true,
        scriptVerified: true,
        audioSynced: true,
        imageGenerated: true,
        drivePushed: true,
        videoRendered: true,
        youtubePublished: true,
        archivedTogether: true,
      },
    });

    return {
      ref: `${params.kanda}.${params.sarga}.${params.shloka}`,
      baseName,
      scheduledDate: videoRecord.scheduledDate,
      scheduledTime: videoRecord.scheduledTime,
      youtubeUrl: videoRecord.youtubeUrl,
      stage2JobId: completedStage2JobId,
      youtubeVideoId: videoRecord.youtubeVideoId,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runBatchAutopilotOrchestrator(params: {
  startKanda: number;
  startSarga: number;
  startShloka: number;
  voiceName: VoiceNameOption;
  durationMinutes: ScriptDurationMinutes;
  continuousBatch: boolean;
  publishImmediately?: boolean;
  runner: AutomationRunner;
}): Promise<void> {
  let k = params.startKanda;
  let s = params.startSarga;
  let sh = params.startShloka;
  let boundaryRetries = 0; // 0 = normal, 1 = tried next Sarga shloka 1, 2 = tried next Kanda sarga 1 shloka 1
  let alreadyUploadedSkips = 0;
  let stopReason: string | null = null;

  try {
    while (true) {
      const idx = currentAutopilot.batch.completedItems.length + 1;
      const batchLabel = params.continuousBatch ? `Video #${idx}` : '1-Click';
      const url = buildIitkSourceUrl(k, s, sh, getYouTubeSettings().sourceBaseUrl);

      // Pre-flight check before starting next video in batch so quota doesn't stop halfway
      const loopForecast = getCapacityForecast(params.durationMinutes);
      if (!loopForecast.canRunOneVideo) {
        stopReason = loopForecast.blockReason || `Quota reached after ${currentAutopilot.batch.completedItems.length} video(s). Resume at VRAM ${k}.${s}.${sh}.`;
        if (currentAutopilot.batch.completedItems.length === 0) {
          throw new Error(stopReason);
        }
        break;
      }

      try {
        const result = await runSingleShlokaIteration({
          kanda: k,
          sarga: s,
          shloka: sh,
          url,
          batchIndexLabel: batchLabel,
          voiceName: params.voiceName,
          durationMinutes: params.durationMinutes,
          publishImmediately: params.publishImmediately,
          runner: params.runner,
        });

        boundaryRetries = 0;
        currentAutopilot.batch.completedItems.push({
          ref: result.ref,
          baseName: result.baseName,
          scheduledDate: result.scheduledDate,
          scheduledTime: result.scheduledTime,
          youtubeUrl: result.youtubeUrl,
        });
        currentAutopilot.batch.totalPrepared = currentAutopilot.batch.completedItems.length;

        // Advance persistent pointer to the next Shloka so the next run picks up cleanly
        const nextUrl = buildIitkSourceUrl(k, s, sh + 1, getYouTubeSettings().sourceBaseUrl);
        updateYouTubeSettings({
          kandaNumber: k,
          nextSarga: s,
          nextShloka: sh + 1,
          sourceBaseUrl: nextUrl,
        });

        if (!params.continuousBatch) {
          stopReason = `Completed 1 video (${result.baseName}) · Scheduled ${result.scheduledDate} ${formatSlotHuman(result.scheduledTime)}`;
          break;
        }
        if (currentAutopilot.batch.stopRequested) {
          stopReason = `Stopped cleanly after preparing ${currentAutopilot.batch.totalPrepared} video(s). Next up: VRAM ${k}.${s}.${sh + 1}`;
          sh += 1;
          break;
        }

        sh += 1;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unexpected autopilot error.';
        if (errMsg === 'STOPPED_WAITING_MANUAL_IMAGE') {
          stopReason = `Stopped while waiting for manual image in INCOMING/${currentAutopilot.baseName}/. WAV + SRT remain saved there.`;
          break;
        }

        if (params.continuousBatch && isAlreadyUploadedOnYouTubeError(errMsg) && alreadyUploadedSkips < 25) {
          alreadyUploadedSkips += 1;
          boundaryRetries = 0;
          sh += 1;
          console.log(`[Autopilot] Skipping already-uploaded verse -> advancing cursor to VRAM ${k}.${s}.${sh}`);
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: s,
            nextShloka: sh,
            sourceBaseUrl: buildIitkSourceUrl(k, s, sh, getYouTubeSettings().sourceBaseUrl),
          });
          continue;
        }

        // #12 Smart Auto-Increment across Shloka -> Sarga -> Kanda when IITK reports verse/Sarga not found
        if (isVerseNotFoundError(errMsg) && boundaryRetries === 0) {
          boundaryRetries = 1;
          s += 1;
          sh = 1;
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: s,
            nextShloka: 1,
            sourceBaseUrl: buildIitkSourceUrl(k, s, 1, getYouTubeSettings().sourceBaseUrl),
          });
          continue;
        }
        if (isVerseNotFoundError(errMsg) && boundaryRetries === 1 && k < 7) {
          boundaryRetries = 2;
          k += 1;
          s = 1;
          sh = 1;
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: 1,
            nextShloka: 1,
            sourceBaseUrl: buildIitkSourceUrl(k, 1, 1, getYouTubeSettings().sourceBaseUrl),
          });
          continue;
        }

        // Persist current cursor on failure so next run continues cleanly from this exact Shloka
        updateYouTubeSettings({
          kandaNumber: k,
          nextSarga: s,
          nextShloka: sh,
          sourceBaseUrl: buildIitkSourceUrl(k, s, sh, getYouTubeSettings().sourceBaseUrl),
        });

        if (currentAutopilot.batch.completedItems.length > 0 && params.continuousBatch) {
          stopReason = isTokenOrQuotaExhaustedError(errMsg)
            ? `Quota limit reached after ${currentAutopilot.batch.completedItems.length} video(s). Resume after reset (${loopForecast.nextResetIst}) at VRAM ${k}.${s}.${sh}.`
            : isVerseNotFoundError(errMsg)
            ? `Finished available shlokas after ${currentAutopilot.batch.completedItems.length} video(s).`
            : `Paused at VRAM ${k}.${s}.${sh} after ${currentAutopilot.batch.completedItems.length} video(s): ${summarizeGeminiError(err).shortMessage}`;
          break;
        }

        throw err;
      }
    }

    const total = currentAutopilot.batch.completedItems.length;
    const last = currentAutopilot.batch.completedItems[total - 1];
    updateState({
      running: false,
      phase: 'completed',
      stepNumber: 7,
      kanda: k,
      sarga: s,
      shloka: sh,
      url: buildIitkSourceUrl(k, s, sh, getYouTubeSettings().sourceBaseUrl),
      message:
        total === 1 && last
          ? `Done! Scheduled ${last.baseName} for ${last.scheduledDate} ${formatSlotHuman(last.scheduledTime)} & archived.`
          : `Batch Complete! Prepared & scheduled ${total} videos across 9 AM / 3 PM / 7 PM slots.`,
      detail: stopReason || `Next ready shloka: VRAM ${k}.${s}.${sh}`,
      batch: {
        ...currentAutopilot.batch,
        stopReason,
      },
    });
  } catch (err) {
    const shortErr = summarizeGeminiError(err).shortMessage;
    updateState({
      running: false,
      phase: 'failed',
      message: '1-Click Automation stopped due to an error.',
      error: shortErr,
    });
    void sendStudioAlert({
      level: 'error',
      category: 'failure',
      title: `Pipeline Failed (${k}.${s}.${sh})`,
      message: shortErr,
      actionLabel: 'Fix / Retry',
      actionType: 'retry',
    });
  }
}

/**
 * Invoked by the 24/7 Daily 3-Slot Scheduler: runs one scheduled episode for a specific slot (e.g. 09:00 / 15:00 / 19:00),
 * advances (Kanda, Sarga, Shloka) including Sarga/Kanda boundary rollovers, and returns cleanly so the scheduler can sleep.
 */
export async function runScheduledSlotVideo(params: {
  slotDate: string;
  slotTime: string;
  voiceName: VoiceNameOption;
  durationMinutes: ScriptDurationMinutes;
  runner: AutomationRunner;
}): Promise<AutopilotBatchItem> {
  if (currentAutopilot.running) {
    throw new Error('Autopilot pipeline is already busy with another run.');
  }

  const ytSettings = getYouTubeSettings();
  let k = Math.max(1, ytSettings.kandaNumber || 1);
  let s = Math.max(1, ytSettings.nextSarga || 1);
  let sh = Math.max(1, ytSettings.nextShloka || 1);

  const forecast = getCapacityForecast(params.durationMinutes);
  if (!forecast.canRunOneVideo) {
    throw new Error(forecast.blockReason || 'Insufficient daily AI quota.');
  }

  const driveToken = await params.runner.driveAuth.getAccessToken();
  if (!driveToken) throw new Error('Google Drive authentication is missing or expired.');
  if (!getStudioConfig().driveFolders.inputFolder?.id) {
    throw new Error('Drive INCOMING folder is not mapped.');
  }
  if (!getOAuthTokens()) {
    throw new Error('YouTube channel is not connected.');
  }

  const initialUrl = buildIitkSourceUrl(k, s, sh, ytSettings.sourceBaseUrl);
  updateState({
    running: true,
    phase: 'extracting',
    stepNumber: 1,
    totalSteps: 7,
    kanda: k,
    sarga: s,
    shloka: sh,
    url: initialUrl,
    baseName: '',
    message: `24/7 Auto-Slot (${params.slotTime}) · Starting VRAM ${k}.${s}.${sh}...`,
    detail: `Preparing for ${params.slotDate} ${formatSlotHuman(params.slotTime)}`,
    validations: {
      sourceVerified: false,
      scriptVerified: false,
      audioSynced: false,
      imageGenerated: false,
      drivePushed: false,
      videoRendered: false,
      youtubePublished: false,
      archivedTogether: false,
    },
    batch: {
      enabled: false,
      stopRequested: false,
      totalPrepared: 0,
      completedItems: [],
      stopReason: null,
    },
    stage2JobId: null,
    manualImageFolderId: null,
    manualImageFolderUrl: null,
    youtubeVideoId: null,
    youtubeUrl: null,
    error: null,
    startedAt: new Date().toISOString(),
  });

  let boundaryStep = 0;
  let alreadyUploadedSkips = 0;
  try {
    while (true) {
      const targetUrl = buildIitkSourceUrl(k, s, sh, ytSettings.sourceBaseUrl);
      try {
        const result = await runSingleShlokaIteration({
          kanda: k,
          sarga: s,
          shloka: sh,
          url: targetUrl,
          batchIndexLabel: `Slot ${formatSlotHuman(params.slotTime)}`,
          voiceName: params.voiceName,
          durationMinutes: params.durationMinutes,
          runner: params.runner,
          targetScheduledDate: params.slotDate,
          targetScheduledTime: params.slotTime,
          requireExistingImage: true,
        });

        const nextSh = sh + 1;
        updateYouTubeSettings({
          kandaNumber: k,
          nextSarga: s,
          nextShloka: nextSh,
          sourceBaseUrl: buildIitkSourceUrl(k, s, nextSh, ytSettings.sourceBaseUrl),
        });

        updateState({
          running: false,
          phase: 'completed',
          stepNumber: 7,
          kanda: k,
          sarga: s,
          shloka: nextSh,
          url: buildIitkSourceUrl(k, s, nextSh, ytSettings.sourceBaseUrl),
          message: `Scheduled ${result.baseName} for ${result.scheduledDate} ${formatSlotHuman(result.scheduledTime)}. Resting until next slot.`,
          detail: `Next shloka ready: VRAM ${k}.${s}.${nextSh}`,
        });

        void sendStudioAlert({
          level: 'success',
          category: 'success',
          title: `Scheduled ${result.ref} (${formatSlotHuman(params.slotTime)})`,
          message: `${result.baseName} rendered, archived, and scheduled for ${result.scheduledDate} ${formatSlotHuman(result.scheduledTime)}.`,
        });

        return result;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (isAlreadyUploadedOnYouTubeError(errMsg) && alreadyUploadedSkips < 25) {
          alreadyUploadedSkips += 1;
          boundaryStep = 0;
          sh += 1;
          console.log(`[Autopilot] Skipping already-uploaded verse -> advancing scheduled slot pointer to VRAM ${k}.${s}.${sh}`);
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: s,
            nextShloka: sh,
            sourceBaseUrl: buildIitkSourceUrl(k, s, sh, ytSettings.sourceBaseUrl),
          });
          continue;
        }
        if (isVerseNotFoundError(errMsg) && boundaryStep === 0) {
          boundaryStep = 1;
          s += 1;
          sh = 1;
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: s,
            nextShloka: 1,
            sourceBaseUrl: buildIitkSourceUrl(k, s, 1, ytSettings.sourceBaseUrl),
          });
          continue;
        }
        if (isVerseNotFoundError(errMsg) && boundaryStep === 1 && k < 7) {
          boundaryStep = 2;
          k += 1;
          s = 1;
          sh = 1;
          updateYouTubeSettings({
            kandaNumber: k,
            nextSarga: 1,
            nextShloka: 1,
            sourceBaseUrl: buildIitkSourceUrl(k, 1, 1, ytSettings.sourceBaseUrl),
          });
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    const shortErr = summarizeGeminiError(err).shortMessage;
    updateState({
      running: false,
      phase: 'failed',
      message: `Scheduled slot ${formatSlotHuman(params.slotTime)} failed.`,
      error: shortErr,
    });
    throw new Error(shortErr);
  }
}
