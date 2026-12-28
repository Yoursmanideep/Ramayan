import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getAppSecret,
  getDashboardSummary,
  getDriveCredentials,
  getStudioConfig,
  listJobs,
  saveAsCustomDefaultConfig,
  saveDriveCredentials,
  saveStudioConfig,
  setAppSecret,
  upsertDailySlotRun,
  listRecentDailySlotRuns,
} from './db';
import { getAutopilotStatus } from './autopilot';
import { getImageFolderSyncStatus } from './imageLibraryManager';
import {
  autoDiscoverVideoAutomationFolders,
  findOrCreateDriveSubfolder,
  listDriveFolderChildren,
  trashDriveItem,
  updateDriveFileContent,
  uploadFileToDriveResumable,
  type DriveAuthManager,
} from './driveClient';
import {
  getDailySchedulerSettings,
  getDailySchedulerStatus,
  saveDailySchedulerSettings,
  type DailySchedulerSettings,
} from './dailyScheduler';
import {
  getAiModelPreferences,
  getCapacityForecast,
  getModelRuntimeStatuses,
  saveAiModelPreferences,
  type AiModelPreferences,
} from './modelManager';
import {
  getNotifications,
  getNotifierSettings,
  saveNotifierSettings,
  type NotifierSettings,
} from './notifier';
import { getTunnelSettings, saveTunnelSettings } from './tunnelManager';
import {
  getOAuthTokens as getYouTubeOAuthTokens,
  getPlaylistsCache,
  getSettings as getYouTubeSettings,
  listVideos as listYouTubeVideos,
  saveOAuthTokens as saveYouTubeOAuthTokens,
  updateSettings as updateYouTubeSettings,
} from './youtubeStudio/db';
import type { DriveMonitorStatus, StudioConfig } from '../src/shared/types';

interface CloudStateSnapshot {
  version: number;
  savedAt: string;
  studioConfig: StudioConfig;
  aiPreferences: AiModelPreferences;
  schedulerSettings: DailySchedulerSettings;
  notifierSettings: NotifierSettings;
  youtubeSettings: Partial<ReturnType<typeof getYouTubeSettings>>;
  recentSlotRuns: ReturnType<typeof listRecentDailySlotRuns>;
}

const CLOUD_STATE_FOLDER_NAME = '_CLOUD_STATE';
const CLOUD_STATE_FILENAME = 'studio_state.json';

let lastBackupAt = 0;

export async function bootstrapCloudEnvironment(driveAuth: DriveAuthManager): Promise<{
  restoredFromEnv: string[];
  restoredFromDrive: boolean;
}> {
  const restoredFromEnv: string[] = [];

  if (process.env.GEMINI_API_KEY?.trim() && !getAppSecret('GEMINI_API_KEY')) {
    setAppSecret('GEMINI_API_KEY', process.env.GEMINI_API_KEY.trim());
    restoredFromEnv.push('GEMINI_API_KEY');
  }

  const clientId = (process.env.GOOGLE_CLIENT_ID || getAppSecret('GOOGLE_CLIENT_ID') || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || getAppSecret('GOOGLE_CLIENT_SECRET') || '').trim();
  if (clientId && !getAppSecret('GOOGLE_CLIENT_ID')) {
    setAppSecret('GOOGLE_CLIENT_ID', clientId);
    restoredFromEnv.push('GOOGLE_CLIENT_ID');
  }
  if (clientSecret && !getAppSecret('GOOGLE_CLIENT_SECRET')) {
    setAppSecret('GOOGLE_CLIENT_SECRET', clientSecret);
    restoredFromEnv.push('GOOGLE_CLIENT_SECRET');
  }

  // Bootstrap persistent Google Drive auth in fresh cloud container from env refresh token or service account JSON
  const existingDrive = getDriveCredentials();
  if (!existingDrive || existingDrive.type === 'oauth-session') {
    const driveServiceJson = process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim();
    const driveRefresh = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();

    if (driveServiceJson) {
      try {
        const parsed = JSON.parse(driveServiceJson) as {
          client_email?: string;
          private_key?: string;
          token_uri?: string;
        };
        if (parsed.client_email && parsed.private_key) {
          saveDriveCredentials({
            type: 'service-account',
            clientEmail: parsed.client_email,
            privateKey: parsed.private_key,
            tokenUri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
          });
          driveAuth.invalidatePersistentCache();
          restoredFromEnv.push('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON');
        }
      } catch {
        // ignore invalid env json
      }
    } else if (clientId && clientSecret && driveRefresh) {
      saveDriveCredentials({
        type: 'oauth-refresh',
        clientId,
        clientSecret,
        refreshToken: driveRefresh,
        email: 'Cloud Auto-Auth',
      });
      driveAuth.invalidatePersistentCache();
      restoredFromEnv.push('GOOGLE_DRIVE_REFRESH_TOKEN');
    }
  }

  // Bootstrap YouTube OAuth token in fresh cloud container
  const ytRefresh = (process.env.YOUTUBE_REFRESH_TOKEN || '').trim();
  if (!getYouTubeOAuthTokens() && clientId && clientSecret && ytRefresh) {
    saveYouTubeOAuthTokens({
      accessToken: '',
      refreshToken: ytRefresh,
      expiryDate: 0,
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube https://www.googleapis.com/auth/youtube.readonly',
      channelId: process.env.YOUTUBE_CHANNEL_ID?.trim() || '',
      channelTitle: process.env.YOUTUBE_CHANNEL_TITLE?.trim() || 'Connected Cloud Channel',
      channelThumbnail: '',
      subscriberCount: '',
      connectedAt: new Date().toISOString(),
    });
    restoredFromEnv.push('YOUTUBE_REFRESH_TOKEN');
  }

  if (process.env.REMOTE_PASSCODE?.trim() && !getTunnelSettings().remotePasscode) {
    saveTunnelSettings({ remotePasscode: process.env.REMOTE_PASSCODE.trim() });
    restoredFromEnv.push('REMOTE_PASSCODE');
  }

  let restoredFromDrive = false;
  try {
    const token = await driveAuth.getAccessToken();
    if (token) {
      const rootIdEnv = process.env.DRIVE_ROOT_FOLDER_ID?.trim();
      const cfg = getStudioConfig();
      if (rootIdEnv && !cfg.driveFolders.mainFolder?.id) {
        const discovered = await autoDiscoverVideoAutomationFolders(
          token,
          { id: rootIdEnv, name: 'VIDEO_AUTOMATION' },
          cfg.driveFolders
        );
        saveStudioConfig({ ...cfg, driveFolders: discovered.mapping });
        restoredFromEnv.push('DRIVE_ROOT_FOLDER_ID');
      }
      restoredFromDrive = await restoreCloudStateFromDrive(token);
    }
  } catch {
    // Non-fatal during startup
  }

  return { restoredFromEnv, restoredFromDrive };
}

export async function backupCloudStateToDrive(accessToken: string, force = false): Promise<boolean> {
  if (!force && Date.now() - lastBackupAt < 15_000) {
    return false;
  }
  const config = getStudioConfig();
  const mainFolderId = config.driveFolders.mainFolder?.id;
  if (!mainFolderId) return false;

  const yt = getYouTubeSettings();
  const snapshot: CloudStateSnapshot = {
    version: 1,
    savedAt: new Date().toISOString(),
    studioConfig: config,
    aiPreferences: getAiModelPreferences(),
    schedulerSettings: getDailySchedulerSettings(),
    notifierSettings: getNotifierSettings(),
    youtubeSettings: {
      channelId: yt.channelId,
      channelTitle: yt.channelTitle,
      defaultPlaylistId: yt.defaultPlaylistId,
      defaultPlaylistTitle: yt.defaultPlaylistTitle,
      kandaNumber: yt.kandaNumber,
      nextSarga: yt.nextSarga,
      nextShloka: yt.nextShloka,
      sourceBaseUrl: yt.sourceBaseUrl,
      titleTemplate: yt.titleTemplate,
      descriptionTemplate: yt.descriptionTemplate,
      defaultTags: yt.defaultTags,
      operatingMode: yt.operatingMode,
      schedulingMode: yt.schedulingMode,
    },
    recentSlotRuns: listRecentDailySlotRuns(45),
  };

  const stateFolder = await findOrCreateDriveSubfolder(accessToken, mainFolderId, CLOUD_STATE_FOLDER_NAME);
  const tmpDir = path.resolve(process.cwd(), 'data', 'audio_studio_tmp', 'cloud_state', crypto.randomUUID().slice(0, 6));
  await fs.mkdir(tmpDir, { recursive: true });
  try {
    const tmpFile = path.join(tmpDir, CLOUD_STATE_FILENAME);
    await fs.writeFile(tmpFile, JSON.stringify(snapshot, null, 2), 'utf8');

    const existing = (await listDriveFolderChildren(accessToken, stateFolder.id).catch(() => []))
      .filter((f) => f.name.trim() === CLOUD_STATE_FILENAME)
      .sort((a, b) => Date.parse(b.modifiedTime || '') - Date.parse(a.modifiedTime || ''));

    if (existing.length > 0) {
      await updateDriveFileContent(accessToken, existing[0].id, tmpFile, 'application/json');
      // Prune older duplicate copies of studio_state.json
      for (const stale of existing.slice(1)) {
        await trashDriveItem(accessToken, stale.id);
      }
    } else {
      await uploadFileToDriveResumable(accessToken, stateFolder.id, tmpFile, CLOUD_STATE_FILENAME, 'application/json');
    }
    lastBackupAt = Date.now();
    return true;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function restoreCloudStateFromDrive(accessToken: string): Promise<boolean> {
  const config = getStudioConfig();
  const mainFolderId = config.driveFolders.mainFolder?.id;
  if (!mainFolderId) return false;

  const children = await listDriveFolderChildren(accessToken, mainFolderId);
  const stateFolder = children.find(
    (c) =>
      c.mimeType === 'application/vnd.google-apps.folder' &&
      c.name.trim() === CLOUD_STATE_FOLDER_NAME
  );
  if (!stateFolder) return false;

  const stateFiles = await listDriveFolderChildren(accessToken, stateFolder.id);
  const snapshotFile = stateFiles
    .filter((f) => f.name.trim() === CLOUD_STATE_FILENAME)
    .sort((a, b) => Date.parse(b.modifiedTime || '') - Date.parse(a.modifiedTime || ''))[0];
  if (!snapshotFile) return false;

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(snapshotFile.id)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) }
  );
  if (!res.ok) return false;

  const snapshot = (await res.json()) as CloudStateSnapshot;
  if (!snapshot || typeof snapshot !== 'object') return false;

  if (snapshot.studioConfig?.templateMapping) {
    saveStudioConfig(snapshot.studioConfig);
  }
  if (snapshot.aiPreferences) {
    saveAiModelPreferences(snapshot.aiPreferences);
  }
  if (snapshot.schedulerSettings) {
    saveDailySchedulerSettings(snapshot.schedulerSettings);
  }
  if (snapshot.notifierSettings) {
    saveNotifierSettings(snapshot.notifierSettings);
  }
  if (snapshot.youtubeSettings) {
    updateYouTubeSettings(snapshot.youtubeSettings);
  }
  if (Array.isArray(snapshot.recentSlotRuns)) {
    for (const run of snapshot.recentSlotRuns) {
      upsertDailySlotRun({
        slotKey: run.slotKey,
        slotDate: run.slotDate,
        slotTime: run.slotTime,
        status: run.status === 'running' ? 'failed' : run.status,
        verseRef: run.verseRef,
        baseName: run.baseName,
        youtubeUrl: run.youtubeUrl,
        errorMessage: run.errorMessage,
        notifiedFailure: run.notifiedFailure,
        updatedAt: run.updatedAt,
      });
    }
  }
  return true;
}

export function exportCloudSecretsBundle(): {
  readyForCloud: boolean;
  missing: string[];
  envLines: string;
} {
  const geminiKey = (process.env.GEMINI_API_KEY || getAppSecret('GEMINI_API_KEY') || '').trim();
  const clientId = (process.env.GOOGLE_CLIENT_ID || getAppSecret('GOOGLE_CLIENT_ID') || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || getAppSecret('GOOGLE_CLIENT_SECRET') || '').trim();
  const driveCreds = getDriveCredentials();
  const ytCreds = getYouTubeOAuthTokens();
  const cfg = getStudioConfig();
  const driveRefresh =
    driveCreds?.type === 'oauth-refresh' ? driveCreds.refreshToken : '';
  const driveSaJson =
    driveCreds?.type === 'service-account'
      ? JSON.stringify({
          type: 'service_account',
          client_email: driveCreds.clientEmail,
          private_key: driveCreds.privateKey,
          token_uri: driveCreds.tokenUri,
        })
      : '';
  const ytRefresh = ytCreds?.refreshToken || '';
  const rootId = cfg.driveFolders.mainFolder?.id || '';
  const passcode = getTunnelSettings().remotePasscode || '';

  const missing: string[] = [];
  if (!geminiKey) missing.push('GEMINI_API_KEY');
  if (!clientId || !clientSecret) missing.push('GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET');
  if (!driveRefresh && !driveSaJson) missing.push('Permanent Drive Auth (Click Drive -> Connect Drive Forever)');
  if (!ytRefresh) missing.push('YOUTUBE_REFRESH_TOKEN');
  if (!rootId) missing.push('DRIVE_ROOT_FOLDER_ID (Map VIDEO_AUTOMATION folder)');

  const lines = [
    `GEMINI_API_KEY=${geminiKey}`,
    `GOOGLE_CLIENT_ID=${clientId}`,
    `GOOGLE_CLIENT_SECRET=${clientSecret}`,
    driveRefresh ? `GOOGLE_DRIVE_REFRESH_TOKEN=${driveRefresh}` : '',
    driveSaJson ? `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON=${driveSaJson}` : '',
    `YOUTUBE_REFRESH_TOKEN=${ytRefresh}`,
    `DRIVE_ROOT_FOLDER_ID=${rootId}`,
    passcode ? `REMOTE_PASSCODE=${passcode}` : 'REMOTE_PASSCODE=1234',
  ].filter(Boolean);

  return {
    readyForCloud: missing.length === 0,
    missing,
    envLines: lines.join('\n'),
  };
}

export interface CloudPendingRunRequest {
  nonce: string;
  mode: 'slot' | 'single' | 'batch';
  kanda?: number;
  sarga?: number;
  shloka?: number;
  url?: string;
  voiceName?: string;
  durationMinutes?: number;
  publishImmediately?: boolean;
  requestedAt: string;
}

export interface CloudPendingImageUpload {
  nonce: string;
  kanda: number;
  sarga: number;
  shloka: number;
  filename?: string;
  imageDataUrl: string;
  imageMimeType?: string;
  uploadedAt: string;
}

export interface CloudControlOverrides {
  updatedAt?: string;
  youtubePointer?: Record<string, unknown> & {
    kandaNumber?: number;
    nextSarga?: number;
    nextShloka?: number;
    defaultPlaylistId?: string | null;
  };
  scheduler?: Partial<DailySchedulerSettings>;
  aiPreferences?: Partial<AiModelPreferences>;
  notifierSettings?: Partial<NotifierSettings>;
  studioConfig?: Partial<StudioConfig>;
  saveAsDefaultStudioConfig?: boolean;
  pendingRun?: CloudPendingRunRequest;
}

const DEFAULT_CLOUD_OVERRIDES_PATH = path.resolve(process.cwd(), 'cloud', 'control_overrides.json');
const DEFAULT_CLOUD_LIVE_STATUS_PATH = path.resolve(process.cwd(), 'cloud', 'live_status.json');

/**
 * Applies settings pushed by the GitHub Pages web UI (`cloud/control_overrides.json`)
 * only when their timestamp is strictly newer than the last applied override, so
 * stale overrides never overwrite auto-incremented episode pointers.
 */
export async function applyCloudControlOverrides(
  overridesPath: string = DEFAULT_CLOUD_OVERRIDES_PATH
): Promise<{
  applied: boolean;
  updatedAt: string | null;
  pendingRun: CloudPendingRunRequest | null;
}> {
  let raw = '';
  try {
    raw = await fs.readFile(overridesPath, 'utf8');
  } catch {
    return { applied: false, updatedAt: null, pendingRun: null };
  }

  let parsed: CloudControlOverrides | null = null;
  try {
    parsed = JSON.parse(raw) as CloudControlOverrides;
  } catch {
    return { applied: false, updatedAt: null, pendingRun: null };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.updatedAt) {
    return { applied: false, updatedAt: null, pendingRun: null };
  }

  // Check if there is an unconsumed 1-click pendingRun nonce
  let pendingRun: CloudPendingRunRequest | null = null;
  if (parsed.pendingRun?.nonce) {
    const lastRunNonce = (getAppSecret('CLOUD_LAST_RUN_NONCE') || '').trim();
    const reqAgeMs = Date.now() - Date.parse(parsed.pendingRun.requestedAt || parsed.updatedAt);
    if (parsed.pendingRun.nonce !== lastRunNonce && (!Number.isFinite(reqAgeMs) || reqAgeMs < 60 * 60_000)) {
      pendingRun = parsed.pendingRun;
      setAppSecret('CLOUD_LAST_RUN_NONCE', parsed.pendingRun.nonce);
    }
  }

  const incomingMs = Date.parse(parsed.updatedAt);
  if (!Number.isFinite(incomingMs)) {
    return { applied: false, updatedAt: null, pendingRun };
  }
  const lastAppliedAt = (getAppSecret('CLOUD_CONTROL_LAST_APPLIED_AT') || '').trim();
  const lastAppliedMs = lastAppliedAt ? Date.parse(lastAppliedAt) : 0;
  if (Number.isFinite(lastAppliedMs) && incomingMs <= lastAppliedMs) {
    return { applied: false, updatedAt: lastAppliedAt || null, pendingRun };
  }

  if (parsed.youtubePointer && typeof parsed.youtubePointer === 'object') {
    const patch: Record<string, unknown> = {};
    const yp = parsed.youtubePointer as Record<string, unknown>;
    const allowedStringKeys = [
      'channelTitle',
      'defaultPlaylistId',
      'defaultPlaylistTitle',
      'schedulingMode',
      'dailyTime',
      'timezone',
      'language',
      'contentSeries',
      'sourceBaseUrl',
      'titleTemplate',
      'descriptionTemplate',
      'numberingMode',
      'operatingMode',
      'publishedFolderId',
      'publishedFolderName',
    ];
    for (const k of allowedStringKeys) {
      if (typeof yp[k] === 'string' || yp[k] === null) {
        patch[k] = yp[k] ?? '';
      }
    }
    if (Array.isArray(yp.defaultTags)) {
      patch.defaultTags = yp.defaultTags;
    }
    if (typeof yp.madeForKids === 'boolean') patch.madeForKids = yp.madeForKids;
    if (typeof yp.requirePublishApproval === 'boolean') patch.requirePublishApproval = yp.requirePublishApproval;
    if (typeof yp.autoScanCompletedDrive === 'boolean') patch.autoScanCompletedDrive = yp.autoScanCompletedDrive;
    if (Number.isFinite(yp.frequencyDays)) patch.frequencyDays = Math.max(1, Math.floor(Number(yp.frequencyDays)));
    if (Number.isFinite(yp.kandaNumber)) {
      patch.kandaNumber = Math.max(1, Math.min(7, Math.floor(Number(yp.kandaNumber))));
    }
    if (Number.isFinite(yp.nextSarga)) {
      patch.nextSarga = Math.max(1, Math.floor(Number(yp.nextSarga)));
    }
    if (Number.isFinite(yp.nextShloka)) {
      patch.nextShloka = Math.max(1, Math.floor(Number(yp.nextShloka)));
    }
    if (Object.keys(patch).length > 0) {
      updateYouTubeSettings(patch);
    }
  }

  if (parsed.scheduler && typeof parsed.scheduler === 'object') {
    saveDailySchedulerSettings(parsed.scheduler as Record<string, unknown>);
  }
  if (parsed.aiPreferences && typeof parsed.aiPreferences === 'object') {
    saveAiModelPreferences(parsed.aiPreferences as Record<string, unknown>);
  }
  if (parsed.notifierSettings && typeof parsed.notifierSettings === 'object') {
    saveNotifierSettings(parsed.notifierSettings as Record<string, unknown>);
  }
  if (parsed.studioConfig && typeof parsed.studioConfig === 'object') {
    const curCfg = getStudioConfig();
    const mergedCfg: StudioConfig = {
      ...curCfg,
      ...parsed.studioConfig,
      driveFolders: curCfg.driveFolders,
      layerSettings: parsed.studioConfig.layerSettings
        ? {
            audio: { ...curCfg.layerSettings.audio, ...parsed.studioConfig.layerSettings.audio },
            video: { ...curCfg.layerSettings.video, ...parsed.studioConfig.layerSettings.video },
          }
        : curCfg.layerSettings,
      subtitleSettings: parsed.studioConfig.subtitleSettings
        ? { ...curCfg.subtitleSettings, ...parsed.studioConfig.subtitleSettings }
        : curCfg.subtitleSettings,
      generalSettings: parsed.studioConfig.generalSettings
        ? { ...curCfg.generalSettings, ...parsed.studioConfig.generalSettings }
        : curCfg.generalSettings,
    };
    if (parsed.saveAsDefaultStudioConfig) {
      saveAsCustomDefaultConfig(mergedCfg);
    } else {
      saveStudioConfig(mergedCfg);
    }
  }

  setAppSecret('CLOUD_CONTROL_LAST_APPLIED_AT', parsed.updatedAt);
  return { applied: true, updatedAt: parsed.updatedAt, pendingRun };
}

/**
 * Builds a sanitized, secret-free JSON telemetry snapshot (`cloud/live_status.json`)
 * mirroring `/api/unified-overview` plus YouTube queue/model telemetry for the online UI.
 */
export function buildCloudLiveStatusSnapshot(monitorStatus?: DriveMonitorStatus) {
  const ytTokens = getYouTubeOAuthTokens();
  const ytVideos = listYouTubeVideos();
  const ytSettings = getYouTubeSettings();
  const geminiConfigured = Boolean(
    process.env.GEMINI_API_KEY?.trim() || getAppSecret('GEMINI_API_KEY')
  );
  const clientId = (process.env.GOOGLE_CLIENT_ID || getAppSecret('GOOGLE_CLIENT_ID') || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || getAppSecret('GOOGLE_CLIENT_SECRET') || '').trim();
  const scheduler = getDailySchedulerStatus();
  const capacityForecast = getCapacityForecast(scheduler.settings.durationMinutes);
  const notifierSettings = getNotifierSettings();
  const sanitizedNotifier: NotifierSettings = {
    ...notifierSettings,
    webhookUrl: notifierSettings.webhookUrl ? 'configured' : '',
  };
  const rawAutopilot = getAutopilotStatus();
  const effectiveAutopilot = rawAutopilot.running
    ? rawAutopilot
    : {
        ...rawAutopilot,
        kanda: ytSettings.kandaNumber || 1,
        sarga: ytSettings.nextSarga || 1,
        shloka: ytSettings.nextShloka || 1,
        url: ytSettings.sourceBaseUrl || rawAutopilot.url,
      };

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: 'github-actions' as const,
    lastControlAppliedAt: getAppSecret('CLOUD_CONTROL_LAST_APPLIED_AT') || null,
    overview: {
      dashboard: getDashboardSummary(monitorStatus),
      autopilot: effectiveAutopilot,
      geminiConfigured,
      capacityForecast,
      scheduler,
      notifications: getNotifications(25),
      notifierSettings: sanitizedNotifier,
      imageSync: getImageFolderSyncStatus(),
      tunnel: {
        installed: false,
        binaryPath: null,
        running: true,
        installing: false,
        publicUrl: 'https://yoursmanideep.github.io/studio/',
        mode: 'named',
        lastError: null,
        startedAt: null,
        settings: {
          autoStart: false,
          mode: 'named',
          namedToken: '',
          customPublicUrl: 'https://yoursmanideep.github.io/studio/',
          remotePasscode: '',
        },
      },
      youtube: {
        connected: Boolean(ytTokens),
        hasRefreshToken: Boolean(ytTokens?.refreshToken),
        offlineOAuthConfigured: Boolean(clientId && clientSecret),
        channelTitle: ytTokens?.channelTitle || null,
        channelThumbnail: ytTokens?.channelThumbnail || null,
        kandaNumber: ytSettings.kandaNumber || 1,
        nextSarga: ytSettings.nextSarga || 1,
        nextShloka: ytSettings.nextShloka || 1,
        totalQueued: ytVideos.length,
        activeUpload: ytVideos.find((v) => v.status === 'UPLOADING') || null,
        scheduledCount: ytVideos.filter((v) => v.status === 'SCHEDULED').length,
        publishedCount: ytVideos.filter((v) => v.status === 'PUBLISHED').length,
        failedCount: ytVideos.filter((v) => v.status === 'FAILED').length,
        recentVideos: ytVideos.slice(0, 12),
      },
    },
    modelsStatus: {
      preferences: getAiModelPreferences(),
      models: getModelRuntimeStatuses(),
      forecast: capacityForecast,
    },
    youtubeSettings: {
      ...ytSettings,
      kandaNumber: ytSettings.kandaNumber || 1,
      nextSarga: ytSettings.nextSarga || 1,
      nextShloka: ytSettings.nextShloka || 1,
      defaultPlaylistId: ytSettings.defaultPlaylistId || '',
      playlists: getPlaylistsCache(),
    },
    youtubeVideos: ytVideos.slice(0, 25),
    youtubeLogs: [],
    jobs: listJobs().slice(0, 25),
    studioConfig: getStudioConfig(),
  };
}

export async function writeCloudLiveStatusSnapshot(
  outFilePath: string = DEFAULT_CLOUD_LIVE_STATUS_PATH,
  monitorStatus?: DriveMonitorStatus
): Promise<string> {
  const snapshot = buildCloudLiveStatusSnapshot(monitorStatus);
  await fs.mkdir(path.dirname(outFilePath), { recursive: true });
  await fs.writeFile(outFilePath, JSON.stringify(snapshot, null, 2), 'utf8');
  return outFilePath;
}

const TELEMETRY_BRANCH = 'live-telemetry';
let telemetryBranchEnsured = false;
let telemetryLiveFileSha: string | null = null;

async function ensureTelemetryBranchExists(token: string, repo: string): Promise<boolean> {
  if (telemetryBranchEnsured) return true;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const check = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${TELEMETRY_BRANCH}`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (check?.ok) {
    telemetryBranchEnsured = true;
    return true;
  }

  let baseSha = (process.env.GITHUB_SHA || '').trim();
  if (!baseSha) {
    const mainRef = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/main`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (mainRef?.ok) {
      const refData = (await mainRef.json()) as { object?: { sha?: string } };
      baseSha = refData.object?.sha || '';
    }
  }
  if (!baseSha) return false;

  const createRes = await fetch(`https://api.github.com/repos/${repo}/git/refs`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: `refs/heads/${TELEMETRY_BRANCH}`, sha: baseSha }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (createRes?.ok || createRes?.status === 422) {
    telemetryBranchEnsured = true;
    return true;
  }
  return false;
}

/**
 * Publishes real-time step/substep progress to `live-telemetry` branch cleanly
 * during GitHub Actions execution without cluttering `main` commit history.
 */
export async function pushSnapshotToTelemetryBranch(monitorStatus?: DriveMonitorStatus): Promise<boolean> {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const repo = (process.env.GITHUB_REPOSITORY || 'Yoursmanideep/Ramayan').trim();
  if (!token || !repo) return false;

  const okBranch = await ensureTelemetryBranchExists(token, repo);
  if (!okBranch) return false;

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  if (!telemetryLiveFileSha) {
    const existingRes = await fetch(
      `https://api.github.com/repos/${repo}/contents/cloud/live_status.json?ref=${TELEMETRY_BRANCH}`,
      { headers, signal: AbortSignal.timeout(10_000) }
    ).catch(() => null);
    if (existingRes?.ok) {
      const data = (await existingRes.json()) as { sha?: string };
      telemetryLiveFileSha = data.sha || null;
    }
  }

  const snapshot = buildCloudLiveStatusSnapshot(monitorStatus);
  const contentB64 = Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8').toString('base64');

  const putOnce = async (sha: string | null) =>
    fetch(`https://api.github.com/repos/${repo}/contents/cloud/live_status.json`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: `telemetry: step ${snapshot.overview.autopilot.stepNumber || 0}/7 [skip ci]`,
        content: contentB64,
        branch: TELEMETRY_BRANCH,
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(12_000),
    });

  let putRes = await putOnce(telemetryLiveFileSha).catch(() => null);
  if (putRes?.status === 409) {
    const refetched = await fetch(
      `https://api.github.com/repos/${repo}/contents/cloud/live_status.json?ref=${TELEMETRY_BRANCH}`,
      { headers, signal: AbortSignal.timeout(10_000) }
    ).catch(() => null);
    if (refetched?.ok) {
      const data = (await refetched.json()) as { sha?: string };
      telemetryLiveFileSha = data.sha || null;
      putRes = await putOnce(telemetryLiveFileSha).catch(() => null);
    }
  }
  if (putRes?.ok) {
    const saved = (await putRes.json()) as { content?: { sha?: string } };
    telemetryLiveFileSha = saved.content?.sha || telemetryLiveFileSha;
    return true;
  }
  return false;
}

/**
 * Reads & deletes a pending image upload staged by the web UI at `cloud/pending_image.json`
 * on the `live-telemetry` branch so phone/browser users can upload Shloka images cleanly.
 */
export async function readAndConsumeTelemetryPendingImage(): Promise<CloudPendingImageUpload | null> {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const repo = (process.env.GITHUB_REPOSITORY || 'Yoursmanideep/Ramayan').trim();
  if (!token || !repo) return null;

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const getRes = await fetch(
    `https://api.github.com/repos/${repo}/contents/cloud/pending_image.json?ref=${TELEMETRY_BRANCH}`,
    { headers, signal: AbortSignal.timeout(10_000) }
  ).catch(() => null);
  if (!getRes?.ok) return null;

  const meta = (await getRes.json()) as { sha?: string; content?: string };
  if (!meta.content || !meta.sha) return null;

  const parsed = JSON.parse(Buffer.from(meta.content, 'base64').toString('utf8')) as CloudPendingImageUpload;

  // Clean up immediately from telemetry branch so it is only uploaded once
  await fetch(`https://api.github.com/repos/${repo}/contents/cloud/pending_image.json`, {
    method: 'DELETE',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'chore(telemetry): consume uploaded shloka image [skip ci]',
      sha: meta.sha,
      branch: TELEMETRY_BRANCH,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});

  return parsed;
}
