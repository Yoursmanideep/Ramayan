import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getAppSecret,
  getDriveCredentials,
  getStudioConfig,
  saveDriveCredentials,
  saveStudioConfig,
  setAppSecret,
  upsertDailySlotRun,
  listRecentDailySlotRuns,
} from './db';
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
  saveDailySchedulerSettings,
  type DailySchedulerSettings,
} from './dailyScheduler';
import {
  getAiModelPreferences,
  saveAiModelPreferences,
  type AiModelPreferences,
} from './modelManager';
import {
  getNotifierSettings,
  saveNotifierSettings,
  type NotifierSettings,
} from './notifier';
import { getTunnelSettings, saveTunnelSettings } from './tunnelManager';
import {
  getOAuthTokens as getYouTubeOAuthTokens,
  getSettings as getYouTubeSettings,
  saveOAuthTokens as saveYouTubeOAuthTokens,
  updateSettings as updateYouTubeSettings,
} from './youtubeStudio/db';
import type { StudioConfig } from '../src/shared/types';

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
    recentSlotRuns: listRecentDailySlotRuns(15),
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
