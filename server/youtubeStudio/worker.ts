import {
  addJobLog,
  createVideoRecord,
  findVideoByDriveFileId,
  getNextUploadCandidate,
  getOAuthTokens,
  getPlaylistsCache,
  getQueuedPublishTimes,
  getScheduledVideosDueForCheck,
  getSettings,
  getVideoById,
  recoverInterruptedJobs,
  updateSettings,
  updateVideoRecord,
} from './db';
import {
  addVideoToYouTubePlaylistAndVerify,
  getValidYouTubeAccessToken,
  syncYouTubePlaylists,
  uploadVideoToYouTubeResumable,
  verifyYouTubeVideo,
} from './youtube';
import { fetchIitkVerse } from './iitk';
import { generateTeluguMeaningAndExplanation } from './gemini';
import { DriveAuthManager, findOrCreateDriveSubfolder, listDriveFolderChildren, moveDriveItemToFolder } from '../driveClient';
import { findJobByOutputMp4DriveId, getStudioConfig, saveStudioConfig } from '../db';
import {
  VideoQueueItem,
  buildIitkSourceUrl,
  computeNextNumberingPointer,
  computeNextScheduledSlot,
  formatYouTubeDescription,
  formatYouTubeTitle,
  parseVerseFromDriveFilename,
  zonedDateTimeToUtcIso,
} from '../../src/lib/ramayanam';

let workerTimer: NodeJS.Timeout | null = null;
let isRunning = false;
let isScanningDrive = false;
let driveAuthManager: DriveAuthManager | null = null;

export function getYouTubeDriveAuthManager(): DriveAuthManager | null {
  return driveAuthManager;
}

export async function runVerseAnalysisAndMetadata(
  videoId: string,
  overrides?: {
    sarga?: number;
    shloka?: number;
    kanda?: number;
    titleTemplate?: string;
    descriptionTemplate?: string;
    tags?: string[];
  }
) {
  const video = getVideoById(videoId);
  if (!video) throw new Error('Video record not found.');

  const settings = getSettings();
  const kanda = overrides?.kanda ?? video.kanda ?? settings.kandaNumber;
  const sarga = overrides?.sarga ?? video.sarga;
  const shloka = overrides?.shloka ?? video.shloka;

  updateVideoRecord(videoId, {
    status: 'ANALYZING',
    kanda,
    sarga,
    shloka,
    sourceUrl: buildIitkSourceUrl(kanda, sarga, shloka, settings.sourceBaseUrl),
    lastError: null,
  });

  try {
    addJobLog(videoId, 'iitk_fetch', 'info', `Fetching IIT Kanpur Heritage page VRAM ${kanda}.${sarga}.${shloka}`);
    const verse = await fetchIitkVerse(kanda, sarga, shloka, settings.sourceBaseUrl);

    addJobLog(videoId, 'gemini_translate', 'info', `Generating Telugu meaning and explanation for ${verse.identifier}`);
    const telugu = await generateTeluguMeaningAndExplanation(verse);

    const title = formatYouTubeTitle(
      overrides?.titleTemplate ?? settings.titleTemplate,
      sarga,
      shloka
    );
    const description = formatYouTubeDescription(
      overrides?.descriptionTemplate ?? settings.descriptionTemplate,
      {
        sarga,
        shloka,
        sanskritShloka: verse.sanskritShloka,
        teluguMeaning: telugu.teluguMeaning,
        teluguExplanation: telugu.teluguExplanation,
        sourceUrl: verse.sourceUrl,
      }
    );
    const tags = overrides?.tags ?? video.tags ?? settings.defaultTags;

    const autoApproveUpload = video.operatingMode === 'full_automation';
    const nextStatus = autoApproveUpload ? 'READY TO UPLOAD' : 'METADATA READY';

    const updated = updateVideoRecord(videoId, {
      kanda,
      sarga,
      shloka,
      sourceUrl: verse.sourceUrl,
      sanskritShloka: verse.sanskritShloka,
      padaccheda: verse.padaccheda,
      wordMeanings: verse.wordMeanings,
      englishMeaning: verse.englishMeaning,
      verseContext: verse.verseContext,
      chapterInfo: verse.chapterInfo,
      teluguMeaning: telugu.teluguMeaning,
      teluguExplanation: telugu.teluguExplanation,
      title,
      description,
      tags,
      approvedForUpload: autoApproveUpload,
      status: nextStatus,
      lastError: null,
    });

    if (settings.numberingMode === 'automatic' && !video.numberingCommitted) {
      const nextNum = computeNextNumberingPointer({
        currentSarga: settings.nextSarga,
        currentShloka: settings.nextShloka,
        usedSarga: sarga,
        usedShloka: shloka,
        alreadyCommitted: false,
      });
      updateSettings({
        nextSarga: nextNum.nextSarga,
        nextShloka: nextNum.nextShloka,
      });
      updateVideoRecord(videoId, { numberingCommitted: true });
    }

    addJobLog(
      videoId,
      'metadata_ready',
      'success',
      autoApproveUpload
        ? `Metadata generated for ${verse.identifier}; queued for automatic YouTube upload.`
        : `Metadata generated for ${verse.identifier}; ready for review.`
    );

    if (autoApproveUpload) {
      triggerWorkerNow();
    }

    return updated;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to extract verse metadata';
    updateVideoRecord(videoId, {
      status: 'FAILED',
      lastError: msg,
    });
    addJobLog(videoId, 'metadata_error', 'error', msg);
    throw err;
  }
}

export async function queueDriveFileForYouTube(params: {
  driveFileId: string;
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  driveFileUrl?: string | null;
  kanda?: number;
  sarga?: number;
  shloka?: number;
  scheduledDate?: string;
  scheduledTime?: string;
  operatingMode?: 'review' | 'full_automation';
}): Promise<VideoQueueItem> {
  const existing = findVideoByDriveFileId(params.driveFileId);
  if (existing) {
    return existing;
  }

  const settings = getSettings();
  const stage2Job = findJobByOutputMp4DriveId(params.driveFileId);
  const parsedFromFile = parseVerseFromDriveFilename(params.name);
  const parsedFromFolder = stage2Job?.projectFolderName
    ? parseVerseFromDriveFilename(stage2Job.projectFolderName)
    : {};
  const parsedFromSrt = stage2Job?.srtFile?.name
    ? parseVerseFromDriveFilename(stage2Job.srtFile.name)
    : {};

  const kanda = Number(
    params.kanda ||
      parsedFromFile.kanda ||
      parsedFromFolder.kanda ||
      parsedFromSrt.kanda ||
      settings.kandaNumber ||
      1
  );
  const sarga = Number(
    params.sarga ||
      parsedFromFile.sarga ||
      parsedFromFolder.sarga ||
      parsedFromSrt.sarga ||
      settings.nextSarga ||
      1
  );
  const shloka = Number(
    params.shloka ||
      parsedFromFile.shloka ||
      parsedFromFolder.shloka ||
      parsedFromSrt.shloka ||
      settings.nextShloka ||
      1
  );
  const mode = params.operatingMode || settings.operatingMode;

  let slot: { scheduledDate: string; scheduledTime: string; publishAtUtc: string };
  if (settings.schedulingMode === 'manual' && params.scheduledDate && params.scheduledTime) {
    slot = {
      scheduledDate: params.scheduledDate,
      scheduledTime: params.scheduledTime,
      publishAtUtc: zonedDateTimeToUtcIso(
        params.scheduledDate,
        params.scheduledTime,
        settings.timezone
      ),
    };
  } else {
    slot = computeNextScheduledSlot({
      existingPublishAtUtcList: getQueuedPublishTimes(),
      dailyTime: settings.dailyTime,
      timezone: settings.timezone,
      frequencyDays: settings.frequencyDays,
    });
  }

  const created = createVideoRecord({
    filename: params.name,
    originalFilename: params.name,
    filePath: '',
    fileSize: Number(params.sizeBytes || 0),
    mimeType: params.mimeType || 'video/mp4',
    kanda,
    sarga,
    shloka,
    sourceUrl: buildIitkSourceUrl(kanda, sarga, shloka, settings.sourceBaseUrl),
    playlistId: settings.defaultPlaylistId,
    playlistTitle: settings.defaultPlaylistTitle,
    madeForKids: settings.madeForKids,
    schedulingMode: settings.schedulingMode,
    scheduledDate: slot.scheduledDate,
    scheduledTime: slot.scheduledTime,
    timezone: settings.timezone,
    publishAtUtc: slot.publishAtUtc,
    operatingMode: mode,
    tags: [...settings.defaultTags],
    status: 'DRAFT',
    numberingCommitted: false,
    driveFileId: params.driveFileId,
    driveFileUrl: params.driveFileUrl ?? null,
  });

  addJobLog(created.id, 'drive_queue', 'info', `Queued "${params.name}" from Google Drive COMPLETED/.`);

  // Run verse extraction + Gemini Telugu synthesis cleanly (fallback stays in queue with error details)
  try {
    await runVerseAnalysisAndMetadata(created.id);
  } catch {
    // Error is recorded on item
  }

  return getVideoById(created.id) || created;
}

export async function scanDriveCompletedForYouTube(options?: { force?: boolean }): Promise<{
  scanned: number;
  queued: number;
  skipped: number;
  items: VideoQueueItem[];
  warning?: string;
}> {
  if (isScanningDrive) {
    return { scanned: 0, queued: 0, skipped: 0, items: [], warning: 'Drive COMPLETED scan already in progress.' };
  }
  const settings = getSettings();
  if (!options?.force && !settings.autoScanCompletedDrive) {
    return { scanned: 0, queued: 0, skipped: 0, items: [] };
  }
  if (!driveAuthManager) {
    return { scanned: 0, queued: 0, skipped: 0, items: [], warning: 'Drive auth manager is not initialized.' };
  }

  const studioConfig = getStudioConfig();
  const completedFolderId = studioConfig.driveFolders.completedFolder?.id;
  if (!completedFolderId) {
    return { scanned: 0, queued: 0, skipped: 0, items: [], warning: 'Google Drive COMPLETED folder is not mapped.' };
  }

  isScanningDrive = true;
  try {
    const token = await driveAuthManager.getAccessToken();
    if (!token) {
      return { scanned: 0, queued: 0, skipped: 0, items: [], warning: 'Google Drive is not connected.' };
    }

    const children = await listDriveFolderChildren(token, completedFolderId);
    const mp4s = children.filter(
      (f) => f.mimeType !== 'application/vnd.google-apps.folder' && f.name.toLowerCase().endsWith('.mp4')
    );

    const queuedItems: VideoQueueItem[] = [];
    let skipped = 0;

    for (const file of mp4s) {
      const existing = findVideoByDriveFileId(file.id);
      if (existing) {
        if (
          existing.youtubeVideoId &&
          (existing.status === 'PUBLISHED' || existing.status === 'SCHEDULED')
        ) {
          await archiveDriveCompletedMp4(existing);
        }
        skipped += 1;
        continue;
      }
      const item = await queueDriveFileForYouTube({
        driveFileId: file.id,
        name: file.name,
        sizeBytes: Number(file.size || 0),
        mimeType: file.mimeType || 'video/mp4',
        driveFileUrl: file.webViewLink || null,
      });
      queuedItems.push(item);
    }

    return {
      scanned: mp4s.length,
      queued: queuedItems.length,
      skipped,
      items: queuedItems,
    };
  } finally {
    isScanningDrive = false;
  }
}

export function startBackgroundWorker(driveAuth?: DriveAuthManager): void {
  if (driveAuth) {
    driveAuthManager = driveAuth;
  }
  recoverInterruptedJobs();
  if (workerTimer) return;

  workerTimer = setInterval(() => {
    void processQueueTick();
  }, 15_000);

  // Proactive 25-minute background token keep-alive so YouTube & Drive refresh before expiry
  setInterval(() => {
    void getValidYouTubeAccessToken().catch(() => {});
    void driveAuthManager?.getAccessToken().catch(() => {});
  }, 25 * 60_000);

  // Run an initial tick shortly after boot
  setTimeout(() => {
    void processQueueTick();
  }, 2_500);
}

export function triggerWorkerNow(): void {
  setTimeout(() => {
    void processQueueTick();
  }, 100);
}

export async function processQueueTick(): Promise<void> {
  if (isRunning) return;
  isRunning = true;

  try {
    // 0. Auto-discover completed MP4 videos from Google Drive COMPLETED/
    try {
      await scanDriveCompletedForYouTube();
    } catch {
      // Non-fatal: continue queue checks even if Drive scan hits a transient error
    }

    const nowIso = new Date().toISOString();
    const tokens = getOAuthTokens();

    // 1. Check if any scheduled videos have passed their publishAtUtc and are now public on YouTube
    if (tokens) {
      const dueVideos = getScheduledVideosDueForCheck(nowIso);
      for (const vid of dueVideos) {
        if (!vid.youtubeVideoId) continue;
        try {
          const check = await verifyYouTubeVideo(vid.youtubeVideoId);
          if (check.exists && check.privacyStatus === 'public') {
            updateVideoRecord(vid.id, {
              status: 'PUBLISHED',
              lastError: null,
            });
            addJobLog(
              vid.id,
              'publish_verify',
              'success',
              `Confirmed video ${vid.youtubeVideoId} is published publicly on YouTube.`
            );
          }
        } catch {
          // Will re-check on next tick
        }
      }
    }

    // 2. Process next video ready for upload
    const candidate = getNextUploadCandidate(nowIso);
    if (!candidate) return;

    if (!tokens) {
      updateVideoRecord(candidate.id, {
        lastError:
          'Awaiting YouTube Channel connection. Connect your YouTube account in YouTube Connection to upload.',
      });
      return;
    }

    await executeUploadJob(candidate.id);
  } finally {
    isRunning = false;
  }
}

export async function executeUploadJob(videoId: string): Promise<void> {
  const item = getVideoById(videoId);
  if (!item) return;

  // Never upload twice if YouTube video ID already exists
  if (item.youtubeVideoId) {
    const verification = await verifyYouTubeVideo(item.youtubeVideoId);
    if (verification.exists) {
      updateVideoRecord(item.id, {
        status: verification.privacyStatus === 'public' ? 'PUBLISHED' : 'SCHEDULED',
        uploadProgress: 100,
        lastError: null,
      });
      return;
    }
  }

  const settings = getSettings();

  updateVideoRecord(item.id, {
    status: 'UPLOADING',
    uploadProgress: Math.max(item.uploadProgress, 2),
    lastError: null,
  });
  addJobLog(item.id, 'upload_start', 'info', `Starting YouTube resumable upload for Sarga ${item.sarga} Shloka ${item.shloka}.`);

  try {
    // Resolve playlist ID if only playlist title was saved
    let targetPlaylistId = item.playlistId || settings.defaultPlaylistId;
    let targetPlaylistTitle = item.playlistTitle || settings.defaultPlaylistTitle;

    if (!targetPlaylistId && targetPlaylistTitle) {
      const cached = getPlaylistsCache();
      let matched = cached.find(
        (p) => p.title.trim().toLowerCase() === targetPlaylistTitle.trim().toLowerCase()
      );
      if (!matched) {
        const refreshed = await syncYouTubePlaylists();
        matched = refreshed.find(
          (p) => p.title.trim().toLowerCase() === targetPlaylistTitle.trim().toLowerCase()
        );
      }
      if (matched) {
        targetPlaylistId = matched.id;
        targetPlaylistTitle = matched.title;
        updateVideoRecord(item.id, {
          playlistId: targetPlaylistId,
          playlistTitle: targetPlaylistTitle,
        });
      }
    }

    const { youtubeVideoId, youtubeUrl } = await uploadVideoToYouTubeResumable(
      item,
      settings.requirePublishApproval,
      (percent) => {
        updateVideoRecord(item.id, { uploadProgress: percent });
      },
      driveAuthManager ?? undefined
    );

    addJobLog(item.id, 'upload_complete', 'success', `Uploaded to YouTube (${youtubeVideoId}). Verifying status...`);

    const verification = await verifyYouTubeVideo(youtubeVideoId);
    if (!verification.exists) {
      throw new Error(`YouTube video ${youtubeVideoId} could not be verified via videos.list.`);
    }

    let playlistItemId = item.playlistItemId;
    let playlistVerified = item.playlistVerified;
    if (targetPlaylistId) {
      const playlistRes = await addVideoToYouTubePlaylistAndVerify(youtubeVideoId, targetPlaylistId);
      playlistItemId = playlistRes.playlistItemId;
      playlistVerified = playlistRes.verified;
      addJobLog(
        item.id,
        'playlist_insert',
        playlistVerified ? 'success' : 'info',
        playlistVerified
          ? `Added and verified in playlist "${targetPlaylistTitle}".`
          : `Inserted into playlist "${targetPlaylistTitle}" (verification pending).`
      );
    }

    const itemAfterMeta: VideoQueueItem = {
      ...item,
      youtubeVideoId,
      youtubeUrl,
      playlistId: targetPlaylistId,
      playlistTitle: targetPlaylistTitle,
      playlistItemId,
      playlistVerified,
    };
    await archiveDriveCompletedMp4(itemAfterMeta);

    updateVideoRecord(item.id, {
      status: verification.privacyStatus === 'public' ? 'PUBLISHED' : 'SCHEDULED',
      uploadProgress: 100,
      youtubeVideoId,
      youtubeUrl,
      playlistId: targetPlaylistId,
      playlistTitle: targetPlaylistTitle,
      playlistItemId,
      playlistVerified,
      lastError: null,
      nextRetryAt: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected upload error';
    console.error(`[YouTubeWorker] Upload failed for ${item.originalFilename}: ${message}`);
    const nextRetryCount = item.retryCount + 1;
    const isPermanent =
      /quotaExceeded|quota exceeded|uploadLimitExceeded|exceeded the number of videos|not connected|reconnect|missing on server disk/i.test(
        message
      );

    if (!isPermanent && nextRetryCount < 3) {
      const backoffMs = Math.pow(2, nextRetryCount) * 60_000; // 2m, 4m
      const nextRetryAt = new Date(Date.now() + backoffMs).toISOString();
      updateVideoRecord(item.id, {
        status: 'READY TO UPLOAD',
        retryCount: nextRetryCount,
        nextRetryAt,
        lastError: `${message} (Retry ${nextRetryCount}/3 scheduled at ${nextRetryAt})`,
      });
      addJobLog(item.id, 'upload_retry', 'error', `${message} — scheduled retry ${nextRetryCount}/3.`);
    } else {
      updateVideoRecord(item.id, {
        status: 'FAILED',
        retryCount: nextRetryCount,
        nextRetryAt: null,
        lastError: message,
      });
      addJobLog(item.id, 'upload_failed', 'error', message);
    }
  }
}

export async function archiveDriveCompletedMp4(item: VideoQueueItem): Promise<void> {
  if (!item.driveFileId || !driveAuthManager) return;
  try {
    const driveToken = await driveAuthManager.getAccessToken();
    if (!driveToken) return;

    const settings = getSettings();
    const studioConfig = getStudioConfig();
    const completedId = studioConfig.driveFolders.completedFolder?.id || undefined;
    const stage2Job = findJobByOutputMp4DriveId(item.driveFileId);

    let targetArchiveId = '';
    let targetArchiveLabel = '';

    // 1. Prefer exact archived input subfolder from Stage 2 job (same folder as its 3 input files)
    if (stage2Job?.projectFolderId) {
      targetArchiveId = stage2Job.projectFolderId;
      targetArchiveLabel = stage2Job.projectFolderName
        ? `ARCHIVED/${stage2Job.projectFolderName}`
        : 'ARCHIVED project subfolder';
    }

    // 2. Otherwise resolve/create ARCHIVED root and match subfolder
    let archiveRootId = studioConfig.driveFolders.archiveFolder?.id || '';
    let archiveRootLabel = studioConfig.driveFolders.archiveFolder?.name || 'ARCHIVED';
    if (!archiveRootId && studioConfig.driveFolders.mainFolder) {
      const createdArch = await findOrCreateDriveSubfolder(
        driveToken,
        studioConfig.driveFolders.mainFolder.id,
        'ARCHIVED'
      );
      archiveRootId = createdArch.id;
      archiveRootLabel = createdArch.name;
      saveStudioConfig({
        ...studioConfig,
        driveFolders: {
          ...studioConfig.driveFolders,
          archiveFolder: {
            id: createdArch.id,
            name: createdArch.name,
            mimeType: createdArch.mimeType,
            webViewLink: createdArch.webViewLink,
          },
        },
      });
    }

    if (!targetArchiveId && archiveRootId) {
      const archChildren = await listDriveFolderChildren(driveToken, archiveRootId);
      const folders = archChildren.filter(
        (c) => c.mimeType === 'application/vnd.google-apps.folder'
      );
      const mp4Stem = item.originalFilename
        .replace(/\.[^/.]+$/, '')
        .replace(/\s*\(\d+\)$/, '')
        .toLowerCase();
      const matchedSubfolder = folders.find((f) => {
        const fname = f.name.toLowerCase();
        if (fname === mp4Stem) return true;
        if (stage2Job?.baseName && fname === stage2Job.baseName.toLowerCase()) return true;
        const parsedFolder = parseVerseFromDriveFilename(f.name);
        return (
          parsedFolder.sarga === item.sarga &&
          parsedFolder.shloka === item.shloka &&
          (parsedFolder.kanda === undefined || parsedFolder.kanda === item.kanda)
        );
      });
      if (matchedSubfolder) {
        targetArchiveId = matchedSubfolder.id;
        targetArchiveLabel = `${archiveRootLabel}/${matchedSubfolder.name}`;
      }
    }

    // 3. Fall back to configured publishedFolderId or ARCHIVED root
    if (!targetArchiveId) {
      targetArchiveId = settings.publishedFolderId?.trim() || archiveRootId;
      targetArchiveLabel =
        settings.publishedFolderName?.trim() || archiveRootLabel || 'ARCHIVED';
    }

    if (targetArchiveId) {
      await moveDriveItemToFolder(
        driveToken,
        item.driveFileId,
        targetArchiveId,
        completedId
      );
      addJobLog(
        item.id,
        'drive_archive',
        'success',
        `Moved uploaded MP4 from COMPLETED/ into Google Drive "${targetArchiveLabel}".`
      );
    }
  } catch (moveErr) {
    addJobLog(
      item.id,
      'drive_archive',
      'error',
      moveErr instanceof Error ? moveErr.message : 'Failed to move Drive file to Archive folder.'
    );
  }
}
