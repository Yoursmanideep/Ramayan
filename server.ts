import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  claimNextQueuedJob,
  clearDriveCredentials,
  createJob,
  findDuplicateJobByFingerprint,
  generateAndStoreWorkerKey,
  getAppSecret,
  getDashboardSummary,
  getJobById,
  getStudioConfig,
  getWorkerStatus,
  isWorkerKeyConfigured,
  listJobs,
  resetStudioConfig,
  saveAsCustomDefaultConfig,
  saveDriveCredentials,
  saveStudioConfig,
  setAppSecret,
  updateJob,
  upsertWorkerStatus,
  verifyWorkerKey,
} from './server/db';
import { AutomationRunner } from './server/automationRunner';
import { registerAudioStudioRoutes } from './server/audioRoutes';
import {
  getAutopilotStatus,
  requestAutopilotStop,
  startAutopilotPipeline,
  uploadManualImageForAutopilot,
} from './server/autopilot';
import { registerYouTubeStudioRoutes } from './server/youtubeRoutes';
import {
  getOAuthTokens as getYouTubeOAuthTokens,
  getSettings as getYouTubeSettings,
  listVideos as listYouTubeVideos,
} from './server/youtubeStudio/db';
import { startBackgroundWorker as startYouTubeBackgroundWorker } from './server/youtubeStudio/worker';
import {
  getAiModelPreferences,
  getCapacityForecast,
  getModelRuntimeStatuses,
  refreshDiscoveredModels,
  resetQuotaTrackingToday,
  saveAiModelPreferences,
} from './server/modelManager';
import {
  fetchIitkKandaSargaStructure,
  findImageInKandaSarga,
  getImageFolderSyncStatus,
  startSyncAllKandaSargaFolders,
  uploadShlokaImageToLibrary,
} from './server/imageLibraryManager';
import {
  acknowledgeNotifications,
  getNotifications,
  getNotifierSettings,
  saveNotifierSettings,
} from './server/notifier';
import {
  getDailySchedulerStatus,
  saveDailySchedulerSettings,
  startDailyScheduler,
  triggerNextOpenSlotNow,
} from './server/dailyScheduler';
import {
  autoStartTunnelIfEnabled,
  getTunnelSettings,
  getTunnelStatus,
  saveTunnelSettings,
  startUniversalTunnel,
  stopUniversalTunnel,
} from './server/tunnelManager';
import {
  backupCloudStateToDrive,
  bootstrapCloudEnvironment,
  exportCloudSecretsBundle,
  restoreCloudStateFromDrive,
} from './server/cloudStateSync';
import { isOAuthConfigured } from './server/youtubeStudio/youtube';
import type { ScriptDurationMinutes, VoiceNameOption } from './src/types/ramayana';
import {
  autoDiscoverVideoAutomationFolders,
  listDriveFolderChildren,
} from './server/driveClient';
import { classifyInputFileRole, validateInputFileSet } from './src/shared/inputValidator';
import { parseAndValidateSrt } from './src/shared/srtParser';
import { calculateTimelinePlan, deriveOutputNames, deriveProjectOutputNames } from './src/shared/timelineRules';
import type {
  DriveItemRef,
  InputFileMeta,
  JobRecord,
  JobStatus,
  StudioConfig,
  WorkerStatus,
} from './src/shared/types';

const VALID_JOB_STATUSES = new Set<JobStatus>([
  'Waiting for files',
  'Validating inputs',
  'Downloading files',
  'Opening Resolve',
  'Replacing image',
  'Replacing audio',
  'Adjusting timeline',
  'Importing subtitles',
  'Saving project',
  'Rendering video',
  'Uploading outputs',
  'Completed',
  'Failed',
]);

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 10 ? token : null;
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function requireWorkerAuth(req: Request, res: Response, next: NextFunction) {
  const key = req.header('X-Worker-Key');
  if (!verifyWorkerKey(key)) {
    res.status(401).json({ error: 'Invalid or missing X-Worker-Key credential.' });
    return;
  }
  next();
}

async function fetchDriveFiles(
  accessToken: string,
  folderId: string,
  kind: 'folders' | 'drp' | 'all'
): Promise<InputFileMeta[]> {
  if (folderId !== 'root' && !DRIVE_ID_REGEX.test(folderId)) {
    throw new Error('Invalid Google Drive folder ID format.');
  }

  let q = `'${folderId}' in parents and trashed = false`;
  if (kind === 'folders') {
    q = `mimeType = 'application/vnd.google-apps.folder' and '${folderId}' in parents and trashed = false`;
  } else if (kind === 'drp') {
    q = `('${folderId}' in parents or mimeType = 'application/vnd.google-apps.folder') and trashed = false`;
  }

  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
    orderBy: 'folder,name',
    pageSize: '100',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const driveRes = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!driveRes.ok) {
    const text = await driveRes.text();
    throw new Error(`Google Drive API error (${driveRes.status}): ${text.slice(0, 220)}`);
  }

  const data = (await driveRes.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      modifiedTime?: string;
      webViewLink?: string;
    }>;
  };

  const items = (data.files ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    size: Number(f.size ?? 0),
    modifiedTime: f.modifiedTime ?? new Date().toISOString(),
    role: classifyInputFileRole(f.name, f.mimeType),
    webViewLink: isSafeHttpsUrl(f.webViewLink) ? f.webViewLink : undefined,
  }));

  if (kind === 'drp') {
    return items.filter(
      (item) =>
        item.mimeType === 'application/vnd.google-apps.folder' ||
        item.name.toLowerCase().endsWith('.drp')
    );
  }
  return items;
}

async function fetchDriveTextFile(accessToken: string, fileId: string): Promise<string> {
  if (!DRIVE_ID_REGEX.test(fileId)) {
    throw new Error('Invalid Google Drive file ID format.');
  }
  const driveRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!driveRes.ok) {
    throw new Error(`Unable to download SRT from Google Drive (${driveRes.status}).`);
  }
  return driveRes.text();
}

async function startServer() {
  // Hydrate persisted secrets from SQLite on server startup
  if (!process.env.GEMINI_API_KEY?.trim()) {
    const dbGemini = getAppSecret('GEMINI_API_KEY');
    if (dbGemini) process.env.GEMINI_API_KEY = dbGemini;
  }
  if (!process.env.GOOGLE_CLIENT_ID?.trim()) {
    const dbClientId = getAppSecret('GOOGLE_CLIENT_ID');
    if (dbClientId) process.env.GOOGLE_CLIENT_ID = dbClientId;
  }
  if (!process.env.GOOGLE_CLIENT_SECRET?.trim()) {
    const dbClientSecret = getAppSecret('GOOGLE_CLIENT_SECRET');
    if (dbClientSecret) process.env.GOOGLE_CLIENT_SECRET = dbClientSecret;
  }

  const app = express();
  const PORT = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  const runner = new AutomationRunner();

  app.use(express.json({ limit: '30mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Optional Remote Passcode Gate for external Cloudflare Tunnel requests (localhost always bypasses automatically)
  const validRemoteSessions = new Set<string>();
  const isLocalRequest = (req: Request): boolean => {
    const host = (req.hostname || '').toLowerCase();
    const forwarded = req.header('cf-connecting-ip') || req.header('x-forwarded-for');
    if (forwarded) return false;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  };
  const parseCookies = (raw: string | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const part of (raw || '').split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
    return out;
  };

  app.get('/api/auth/remote-status', (req, res) => {
    const passcode = getTunnelSettings().remotePasscode;
    const isLocal = isLocalRequest(req);
    const cookieToken = parseCookies(req.headers.cookie).ramayana_remote_pin;
    const unlocked =
      isLocal || !passcode || (cookieToken ? validRemoteSessions.has(cookieToken) : false);
    res.json({ required: Boolean(passcode) && !isLocal, unlocked, isLocal });
  });

  app.post('/api/auth/remote-unlock', (req, res) => {
    const passcode = getTunnelSettings().remotePasscode;
    const candidate = String((req.body as { passcode?: string })?.passcode || '').trim();
    if (!passcode || candidate === passcode) {
      const token = crypto.randomBytes(24).toString('hex');
      validRemoteSessions.add(token);
      res.setHeader(
        'Set-Cookie',
        `ramayana_remote_pin=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.json({ ok: true, unlocked: true });
      return;
    }
    res.status(401).json({ error: 'Incorrect remote passcode.' });
  });

  app.use('/api', (req, res, next) => {
    if (
      req.path === '/health' ||
      req.path === '/auth/remote-status' ||
      req.path === '/auth/remote-unlock' ||
      req.path.startsWith('/worker/')
    ) {
      next();
      return;
    }
    const passcode = getTunnelSettings().remotePasscode;
    if (!passcode || isLocalRequest(req)) {
      next();
      return;
    }
    const cookieToken = parseCookies(req.headers.cookie).ramayana_remote_pin;
    const headerPin = req.header('x-remote-passcode')?.trim();
    if ((cookieToken && validRemoteSessions.has(cookieToken)) || (headerPin && headerPin === passcode)) {
      next();
      return;
    }
    res.status(401).json({ error: 'REMOTE_PIN_REQUIRED' });
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'ramayana-video-automation-studio',
      time: new Date().toISOString(),
      monitor: runner.getStatus(),
    });
  });

  app.get('/api/dashboard', (_req, res) => {
    res.json(getDashboardSummary(runner.getStatus()));
  });

  app.get('/api/unified-overview', async (_req, res) => {
    const ytTokens = getYouTubeOAuthTokens();
    const ytVideos = listYouTubeVideos();
    const ytSettings = getYouTubeSettings();
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY?.trim() || getAppSecret('GEMINI_API_KEY')
    );
    const scheduler = getDailySchedulerStatus();
    const capacityForecast = getCapacityForecast(scheduler.settings.durationMinutes);
    const tunnel = await getTunnelStatus();

    res.json({
      dashboard: getDashboardSummary(runner.getStatus()),
      autopilot: getAutopilotStatus(),
      geminiConfigured,
      capacityForecast,
      scheduler,
      notifications: getNotifications(20),
      notifierSettings: getNotifierSettings(),
      imageSync: getImageFolderSyncStatus(),
      tunnel,
      youtube: {
        connected: Boolean(ytTokens),
        hasRefreshToken: Boolean(ytTokens?.refreshToken),
        offlineOAuthConfigured: isOAuthConfigured(),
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
        recentVideos: ytVideos.slice(0, 5),
      },
    });
  });

  // Model Manager & Quota / Capacity APIs
  app.get('/api/models/status', (req, res) => {
    const durRaw = Number(req.query.durationMinutes || 5);
    const duration = ([3, 5, 8, 10].includes(durRaw) ? durRaw : 5) as ScriptDurationMinutes;
    res.json({
      preferences: getAiModelPreferences(),
      models: getModelRuntimeStatuses(),
      forecast: getCapacityForecast(duration),
    });
  });

  app.post('/api/models/refresh', async (_req, res) => {
    const refreshed = await refreshDiscoveredModels(true);
    res.json({
      ...refreshed,
      preferences: getAiModelPreferences(),
      models: getModelRuntimeStatuses(),
      forecast: getCapacityForecast(getDailySchedulerStatus().settings.durationMinutes),
    });
  });

  app.put('/api/models/preferences', (req, res) => {
    const updated = saveAiModelPreferences((req.body ?? {}) as Record<string, unknown>);
    res.json({
      preferences: updated,
      models: getModelRuntimeStatuses(),
      forecast: getCapacityForecast(getDailySchedulerStatus().settings.durationMinutes),
    });
  });

  app.post('/api/models/reset-quota', (_req, res) => {
    resetQuotaTrackingToday();
    res.json({
      ok: true,
      models: getModelRuntimeStatuses(),
      forecast: getCapacityForecast(getDailySchedulerStatus().settings.durationMinutes),
    });
  });

  // Kanda / Sarga Image Library APIs
  app.get('/api/images/structure', async (_req, res) => {
    try {
      const kandas = await fetchIitkKandaSargaStructure();
      res.json({ kandas, sync: getImageFolderSyncStatus() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed fetching Kanda/Sarga map.' });
    }
  });

  app.post('/api/images/sync-folders', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required first.' });
      return;
    }
    const onlyKanda = req.body?.kandaNumber ? Number(req.body.kandaNumber) : undefined;
    const status = await startSyncAllKandaSargaFolders(token, onlyKanda);
    res.json({ sync: status });
  });

  app.get('/api/images/check', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }
    const kanda = Math.max(1, Number(req.query.kanda || 1));
    const sarga = Math.max(1, Number(req.query.sarga || 1));
    const shloka = Math.max(1, Number(req.query.shloka || 1));
    try {
      const result = await findImageInKandaSarga(token, getStudioConfig(), kanda, sarga, shloka);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Drive image check failed.' });
    }
  });

  app.post('/api/images/upload', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }
    const { kanda, sarga, shloka, imageDataUrl, imageMimeType } = (req.body ?? {}) as {
      kanda?: number;
      sarga?: number;
      shloka?: number;
      imageDataUrl?: string;
      imageMimeType?: string;
    };
    try {
      const uploaded = await uploadShlokaImageToLibrary({
        accessToken: token,
        kandaNumber: Math.max(1, Number(kanda || 1)),
        sargaNumber: Math.max(1, Number(sarga || 1)),
        shlokaNumber: Math.max(1, Number(shloka || 1)),
        imageDataUrl: String(imageDataUrl || ''),
        imageMimeType,
      });
      void runner.triggerImmediateScan();
      res.json(uploaded);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed uploading Shloka image.' });
    }
  });

  // Cloud Hosting ($0 Laptop-Off) State Sync & Secrets Bundle APIs
  app.get('/api/cloud/export-secrets', (_req, res) => {
    res.json(exportCloudSecretsBundle());
  });

  app.post('/api/cloud/backup-now', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Connect Google Drive first.' });
      return;
    }
    try {
      const ok = await backupCloudStateToDrive(token, true);
      res.json({ ok, message: ok ? 'Backed up Studio config, OAuth state & Shloka pointer to Drive _CLOUD_STATE/.' : 'Map VIDEO_AUTOMATION root folder first.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cloud backup failed.' });
    }
  });

  app.post('/api/cloud/restore-now', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Connect Google Drive first.' });
      return;
    }
    try {
      const ok = await restoreCloudStateFromDrive(token);
      res.json({ ok, message: ok ? 'Restored latest Studio state from Drive _CLOUD_STATE/.' : 'No _CLOUD_STATE snapshot found in Drive yet.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cloud restore failed.' });
    }
  });

  // 24/7 Daily 3-Video Scheduler & Notifications APIs
  app.get('/api/scheduler/status', (_req, res) => {
    res.json(getDailySchedulerStatus());
  });

  app.put('/api/scheduler/settings', (req, res) => {
    saveDailySchedulerSettings((req.body ?? {}) as Record<string, unknown>);
    res.json(getDailySchedulerStatus());
  });

  app.post('/api/scheduler/run-next', async (_req, res) => {
    try {
      const run = await triggerNextOpenSlotNow();
      res.json({ run, scheduler: getDailySchedulerStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not trigger slot now.' });
    }
  });

  app.get('/api/notifications', (_req, res) => {
    res.json({ notifications: getNotifications(30), settings: getNotifierSettings() });
  });

  app.post('/api/notifications/read-all', (_req, res) => {
    acknowledgeNotifications();
    res.json({ ok: true });
  });

  app.put('/api/notifications/settings', (req, res) => {
    const saved = saveNotifierSettings((req.body ?? {}) as Record<string, unknown>);
    res.json({ settings: saved });
  });

  // Free Universal Link (Cloudflare Tunnel) APIs
  app.get('/api/tunnel/status', async (_req, res) => {
    res.json(await getTunnelStatus());
  });

  app.put('/api/tunnel/settings', async (req, res) => {
    saveTunnelSettings((req.body ?? {}) as Record<string, unknown>);
    res.json(await getTunnelStatus());
  });

  app.post('/api/tunnel/start', async (_req, res) => {
    try {
      const status = await startUniversalTunnel(PORT);
      res.json(status);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed starting tunnel.' });
    }
  });

  app.post('/api/tunnel/stop', async (_req, res) => {
    res.json(await stopUniversalTunnel());
  });

  // Persistent Google OAuth Web Client credentials for non-expiring Drive + YouTube login
  app.get('/api/google-oauth/credentials', (_req, res) => {
    const clientId = (process.env.GOOGLE_CLIENT_ID || getAppSecret('GOOGLE_CLIENT_ID') || '').trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || getAppSecret('GOOGLE_CLIENT_SECRET') || '').trim();
    res.json({
      configured: Boolean(clientId && clientSecret),
      maskedClientId: clientId ? `${clientId.slice(0, 12)}...${clientId.slice(-10)}` : null,
    });
  });

  app.put('/api/google-oauth/credentials', (req, res) => {
    const { clientId, clientSecret } = (req.body ?? {}) as {
      clientId?: string;
      clientSecret?: string;
    };
    const id = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!id || !secret) {
      res.status(400).json({ error: 'Both Google Client ID and Client Secret are required.' });
      return;
    }
    setAppSecret('GOOGLE_CLIENT_ID', id);
    setAppSecret('GOOGLE_CLIENT_SECRET', secret);
    process.env.GOOGLE_CLIENT_ID = id;
    process.env.GOOGLE_CLIENT_SECRET = secret;
    res.json({
      ok: true,
      configured: true,
      maskedClientId: `${id.slice(0, 12)}...${id.slice(-10)}`,
    });
  });

  app.get('/api/autopilot/status', (_req, res) => {
    res.json(getAutopilotStatus());
  });

  app.post('/api/autopilot/stop', (_req, res) => {
    res.json(requestAutopilotStop());
  });

  app.post('/api/autopilot/upload-manual-image', async (req, res) => {
    const bearer = extractBearerToken(req);
    const { imageDataUrl, imageMimeType } = (req.body ?? {}) as {
      imageDataUrl?: string;
      imageMimeType?: string;
    };
    try {
      const state = await uploadManualImageForAutopilot({
        runner,
        imageDataUrl: String(imageDataUrl || ''),
        imageMimeType,
        bearerToken: bearer,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed uploading image to Drive INCOMING.',
      });
    }
  });

  app.post('/api/autopilot/start', async (req, res) => {
    const bearer = extractBearerToken(req);
    if (bearer) {
      runner.driveAuth.setSessionToken(bearer);
    }
    const { kanda, sarga, shloka, url, voiceName, durationMinutes, continuousBatch, publishImmediately } = (req.body ?? {}) as {
      kanda?: number;
      sarga?: number;
      shloka?: number;
      url?: string;
      voiceName?: VoiceNameOption;
      durationMinutes?: ScriptDurationMinutes;
      continuousBatch?: boolean;
      publishImmediately?: boolean;
    };
    try {
      const state = await startAutopilotPipeline({
        kanda,
        sarga,
        shloka,
        url,
        voiceName,
        durationMinutes,
        continuousBatch,
        publishImmediately,
        runner,
        bearerToken: bearer,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start 1-Click Automation.',
      });
    }
  });

  app.get('/api/monitor/status', (_req, res) => {
    res.json({ monitor: runner.getStatus() });
  });

  app.post('/api/monitor/scan', async (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      runner.driveAuth.setSessionToken(token);
    }
    const monitor = await runner.triggerImmediateScan();
    res.json({ monitor });
  });

  app.get('/api/config', (_req, res) => {
    res.json(getStudioConfig());
  });

  app.put('/api/config', (req, res) => {
    const incoming = req.body as StudioConfig | undefined;
    if (!incoming || !incoming.templateMapping || !incoming.subtitleSettings || !incoming.generalSettings) {
      res.status(400).json({ error: 'Incomplete configuration payload.' });
      return;
    }

    const { introDurationSec, conclusionDurationSec, fps } = incoming.templateMapping;
    if (introDurationSec < 0 || conclusionDurationSec < 0 || fps <= 0) {
      res.status(400).json({ error: 'Template durations must be non-negative and FPS must be positive.' });
      return;
    }

    const saved = saveStudioConfig(incoming);
    res.json(saved);
  });

  app.post('/api/config/save-defaults', (req, res) => {
    const incoming = req.body as StudioConfig | undefined;
    if (!incoming || !incoming.templateMapping || !incoming.subtitleSettings || !incoming.generalSettings) {
      res.status(400).json({ error: 'Incomplete configuration payload.' });
      return;
    }
    const saved = saveAsCustomDefaultConfig(incoming);
    res.json(saved);
  });

  app.post('/api/config/reset', (req, res) => {
    const mode = req.body?.mode === 'factory' ? 'factory' : 'custom';
    res.json(resetStudioConfig(mode));
  });

  // Persistent Drive credentials for unattended Windows startup monitoring
  app.get('/api/drive/auth-status', (_req, res) => {
    res.json(runner.driveAuth.getAuthSummary());
  });

  app.get('/api/drive/session-token', async (_req, res) => {
    try {
      const token = await runner.driveAuth.getValidatedAccessToken(true);
      const summary = runner.driveAuth.getAuthSummary();
      res.json({
        connected: Boolean(token),
        accessToken: token,
        authMode: summary.authMode,
        detail: summary.detail,
      });
    } catch {
      const summary = runner.driveAuth.getAuthSummary();
      res.json({
        connected: false,
        accessToken: null,
        authMode: summary.authMode,
        detail: summary.detail,
      });
    }
  });

  app.post('/api/drive/credentials/browser-session', async (req, res) => {
    const { accessToken, email } = (req.body ?? {}) as {
      accessToken?: string;
      email?: string;
    };
    const token = String(accessToken || '').trim();
    if (!token) {
      res.status(400).json({ error: 'accessToken is required.' });
      return;
    }
    try {
      const checkRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (checkRes.status === 401) {
        runner.driveAuth.clearExpiredSessionToken(token);
        res.status(401).json({ error: 'Google Drive session token is expired. Please sign in again.' });
        return;
      }
    } catch {
      // Transient check failure tolerated
    }
    runner.driveAuth.setSessionToken(token, typeof email === 'string' ? email : undefined);
    void runner.triggerImmediateScan();
    res.json({ ok: true, auth: runner.driveAuth.getAuthSummary() });
  });

  app.post('/api/drive/credentials/service-account', async (req, res) => {
    const body = (req.body ?? {}) as { jsonText?: string };
    if (!body.jsonText || typeof body.jsonText !== 'string') {
      res.status(400).json({ error: 'Paste the full service-account.json contents.' });
      return;
    }
    try {
      const parsed = JSON.parse(body.jsonText) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!parsed.client_email || !parsed.private_key) {
        res.status(400).json({ error: 'Invalid service account JSON: client_email and private_key are required.' });
        return;
      }
      saveDriveCredentials({
        type: 'service-account',
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key,
        tokenUri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
      });
      runner.driveAuth.invalidatePersistentCache();
      const token = await runner.driveAuth.getAccessToken();
      if (!token) {
        throw new Error('Could not mint an access token from the provided service account JSON.');
      }
      void runner.triggerImmediateScan();
      res.json({ ok: true, auth: runner.driveAuth.getAuthSummary() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to validate service account JSON.',
      });
    }
  });

  app.post('/api/drive/credentials/oauth-refresh', async (req, res) => {
    const body = (req.body ?? {}) as {
      clientId?: string;
      clientSecret?: string;
      refreshToken?: string;
      email?: string;
    };
    if (!body.clientId?.trim() || !body.clientSecret?.trim() || !body.refreshToken?.trim()) {
      res.status(400).json({ error: 'clientId, clientSecret, and refreshToken are required.' });
      return;
    }
    try {
      saveDriveCredentials({
        type: 'oauth-refresh',
        clientId: body.clientId.trim(),
        clientSecret: body.clientSecret.trim(),
        refreshToken: body.refreshToken.trim(),
        email: body.email?.trim() || undefined,
      });
      runner.driveAuth.invalidatePersistentCache();
      const token = await runner.driveAuth.getAccessToken();
      if (!token) {
        throw new Error('OAuth refresh token exchange did not return a valid access token.');
      }
      void runner.triggerImmediateScan();
      res.json({ ok: true, auth: runner.driveAuth.getAuthSummary() });
    } catch (err) {
      clearDriveCredentials();
      res.status(400).json({
        error: err instanceof Error ? err.message : 'OAuth refresh token validation failed.',
      });
    }
  });

  app.delete('/api/drive/credentials', (_req, res) => {
    clearDriveCredentials();
    runner.driveAuth.invalidatePersistentCache();
    res.json({ ok: true, auth: runner.driveAuth.getAuthSummary() });
  });

  // Google Drive proxy routes (accepts either Bearer header OR persistent server credentials)
  async function resolveDriveToken(req: Request): Promise<string | null> {
    const bearer = extractBearerToken(req);
    if (bearer && !runner.driveAuth.isTokenInvalidated(bearer)) {
      runner.driveAuth.setSessionToken(bearer);
      return bearer;
    }
    return runner.driveAuth.getValidatedAccessToken(false);
  }

  app.get('/api/secrets/gemini-key', (_req, res) => {
    const dbKey = getAppSecret('GEMINI_API_KEY');
    const activeKey = process.env.GEMINI_API_KEY?.trim() || dbKey || '';
    res.json({
      configured: Boolean(activeKey),
      source: dbKey ? 'database' : activeKey ? 'env' : 'none',
      masked: activeKey ? `${activeKey.slice(0, 6)}...${activeKey.slice(-4)}` : null,
    });
  });

  app.put('/api/secrets/gemini-key', (req, res) => {
    const { apiKey } = (req.body ?? {}) as { apiKey?: string };
    const trimmed = String(apiKey || '').trim();
    if (!trimmed) {
      setAppSecret('GEMINI_API_KEY', '');
      res.json({ ok: true, configured: Boolean(process.env.GEMINI_API_KEY?.trim()), source: 'env' });
      return;
    }
    setAppSecret('GEMINI_API_KEY', trimmed);
    process.env.GEMINI_API_KEY = trimmed;
    res.json({
      ok: true,
      configured: true,
      source: 'database',
      masked: `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`,
    });
  });

  await registerAudioStudioRoutes(app, runner, resolveDriveToken);
  registerYouTubeStudioRoutes(app, resolveDriveToken);

  app.get('/api/drive/files', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }

    const folderId = typeof req.query.folderId === 'string' && req.query.folderId ? req.query.folderId : 'root';
    const rawKind = req.query.kind;
    const kind = rawKind === 'folders' || rawKind === 'drp' ? rawKind : 'all';

    try {
      const files = await fetchDriveFiles(token, folderId, kind);
      res.json({ files });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Drive listing failed.' });
    }
  });

  app.post('/api/drive/discover-structure', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }
    const { rootFolder } = (req.body ?? {}) as { rootFolder?: DriveItemRef };
    if (!rootFolder?.id || !DRIVE_ID_REGEX.test(rootFolder.id)) {
      res.status(400).json({ error: 'Select a valid VIDEO_AUTOMATION root folder first.' });
      return;
    }
    try {
      const current = getStudioConfig();
      const result = await autoDiscoverVideoAutomationFolders(token, rootFolder, current.driveFolders);
      const saved = saveStudioConfig({ ...current, driveFolders: result.mapping });
      const monitor = await runner.triggerImmediateScan();
      res.json({ config: saved, warnings: result.warnings, monitor });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to discover VIDEO_AUTOMATION subfolders.',
      });
    }
  });

  app.get('/api/drive/file/:fileId/srt', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }

    try {
      const text = await fetchDriveTextFile(token, req.params.fileId);
      const audioDurationSec = req.query.audioDurationSec ? Number(req.query.audioDurationSec) : undefined;
      const validation = parseAndValidateSrt(text, audioDurationSec);
      res.json(validation);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse Drive SRT file.' });
    }
  });

  app.post('/api/drive/validate-input', async (req, res) => {
    const token = await resolveDriveToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive authentication is required.' });
      return;
    }

    const { inputFolderId } = (req.body ?? {}) as { inputFolderId?: string };
    if (!inputFolderId || !DRIVE_ID_REGEX.test(inputFolderId)) {
      res.status(400).json({ error: 'Select a valid Google Drive Input Folder before scanning.' });
      return;
    }

    try {
      const rawFiles = await fetchDriveFiles(token, inputFolderId, 'all');
      const files = rawFiles.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder');
      const validation = validateInputFileSet(files);
      const duplicateJob = validation.fingerprint
        ? findDuplicateJobByFingerprint(validation.fingerprint)
        : null;

      let srtValidation = null;
      if (validation.srtFile) {
        const srtText = await fetchDriveTextFile(token, validation.srtFile.id);
        srtValidation = parseAndValidateSrt(srtText);
      }

      res.json({
        files,
        validation,
        srtValidation,
        duplicateJob,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Drive input scan failed.' });
    }
  });

  // Job Queue endpoints
  app.get('/api/jobs', (_req, res) => {
    res.json({ jobs: listJobs() });
  });

  app.post('/api/jobs', (req, res) => {
    const body = (req.body ?? {}) as {
      files?: InputFileMeta[];
      mainAudioDurationSec?: number;
      srtRawText?: string;
      customJobName?: string;
      allowRerun?: boolean;
    };

    const files = Array.isArray(body.files) ? body.files : [];
    const normalizedFiles = files.map((f) => ({
      ...f,
      role: classifyInputFileRole(f.name, f.mimeType),
    }));

    const fileValidation = validateInputFileSet(normalizedFiles);
    if (!fileValidation.valid || !fileValidation.imageFile || !fileValidation.audioFile || !fileValidation.srtFile || !fileValidation.fingerprint) {
      res.status(400).json({
        error: fileValidation.errors[0] || 'Input validation failed.',
        errors: fileValidation.errors,
      });
      return;
    }

    const duplicate = findDuplicateJobByFingerprint(fileValidation.fingerprint);
    if (duplicate && !body.allowRerun) {
      res.status(409).json({
        error: `This exact 3-file input set was already queued/processed as job "${duplicate.baseName}" (${duplicate.status}). Enable explicit rerun to process again.`,
        duplicateJobId: duplicate.id,
      });
      return;
    }

    const mainAudioDurationSec = Number(body.mainAudioDurationSec ?? 0);
    if (!Number.isFinite(mainAudioDurationSec) || mainAudioDurationSec <= 0) {
      res.status(400).json({
        error: 'Main audio duration (in seconds) is required and must be greater than 0.',
      });
      return;
    }

    if (typeof body.srtRawText !== 'string' || !body.srtRawText.trim()) {
      res.status(400).json({ error: 'SRT subtitle content must be validated before queuing.' });
      return;
    }

    const srtCheck = parseAndValidateSrt(body.srtRawText, mainAudioDurationSec);
    if (!srtCheck.valid) {
      res.status(400).json({
        error: srtCheck.errors[0] || 'SRT subtitle validation failed.',
        errors: srtCheck.errors,
      });
      return;
    }

    const config = getStudioConfig();
    const timelinePlan = calculateTimelinePlan({
      introDurationSec: config.templateMapping.introDurationSec,
      mainAudioDurationSec,
      conclusionDurationSec: config.templateMapping.conclusionDurationSec,
      dynamicLayerMode: true,
      templateMapping: config.templateMapping,
    });

    if (!timelinePlan.valid) {
      res.status(400).json({ error: timelinePlan.error });
      return;
    }

    const names = body.customJobName?.trim()
      ? deriveOutputNames(fileValidation.imageFile.name, body.customJobName)
      : deriveProjectOutputNames(
          fileValidation.srtFile.name,
          config.generalSettings.executionMode,
          fileValidation.srtFile.name,
          config.generalSettings.outputNamingConvention
        );
    const mp4Name =
      config.generalSettings.executionMode === 'ffmpeg' ? `${names.baseName}.mp4` : names.mp4Name;
    const now = new Date().toISOString();
    const worker = getWorkerStatus();

    const job: JobRecord = {
      id: `job_${crypto.randomUUID().slice(0, 8)}`,
      baseName: names.baseName,
      inputFingerprint: fileValidation.fingerprint,
      status: 'Waiting for files',
      progress: 5,
      currentStage:
        config.generalSettings.executionMode === 'ffmpeg'
          ? 'Validated & queued for local FFmpeg pipeline'
          : worker.status === 'offline'
            ? 'Validated & queued (waiting for external DaVinci Resolve worker)'
            : 'Validated & queued for DaVinci Resolve worker pickup',
      startedAt: null,
      completedAt: null,
      createdAt: now,
      errorDetails: null,
      imageFile: fileValidation.imageFile,
      audioFile: fileValidation.audioFile,
      srtFile: fileValidation.srtFile,
      mainAudioDurationSec,
      timelineSummary: timelinePlan,
      outputDrpName: config.generalSettings.executionMode === 'ffmpeg' ? '' : names.drpName,
      outputDrpDriveId: null,
      outputDrpUrl: null,
      outputMp4Name: mp4Name,
      outputMp4DriveId: null,
      outputMp4Url: null,
      logs: [
        {
          timestamp: now,
          stage: 'Validating inputs',
          level: 'info',
          message: `Validated exact 3-file set: ${fileValidation.imageFile.name}, ${fileValidation.audioFile.name}, ${fileValidation.srtFile.name}.`,
        },
      ],
    };

    createJob(job, Boolean(body.allowRerun));
    void runner.processNextJob();
    res.status(201).json({ job });
  });

  app.post('/api/jobs/:id/retry', (req, res) => {
    const existing = getJobById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = updateJob(
      existing.id,
      {
        status: 'Waiting for files',
        progress: 5,
        currentStage: 'Re-queued for processing',
        errorDetails: null,
        completedAt: null,
      },
      {
        timestamp: now,
        stage: 'Waiting for files',
        level: 'info',
        message: 'Operator triggered retry; original input metadata and prior logs preserved.',
      }
    );

    void runner.processNextJob();
    res.json({ job: updated });
  });

  app.post('/api/jobs/:id/cancel', (req, res) => {
    const existing = getJobById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    if (existing.status === 'Completed') {
      res.status(400).json({ error: 'Completed jobs cannot be cancelled.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = updateJob(
      existing.id,
      {
        status: 'Failed',
        currentStage: 'Cancelled by operator',
        errorDetails: 'Job cancelled by operator prior to render completion.',
        completedAt: now,
      },
      {
        timestamp: now,
        stage: 'Failed',
        level: 'warn',
        message: 'Job cancelled by operator.',
      }
    );
    res.json({ job: updated });
  });

  // Worker status & bootstrap endpoints
  app.get('/api/worker/status', (_req, res) => {
    res.json({
      worker: getWorkerStatus(),
      workerKeyConfigured: isWorkerKeyConfigured(),
      envKeyOverride: false,
      monitor: runner.getStatus(),
    });
  });

  app.post('/api/worker/bootstrap-key', (_req, res) => {
    const result = generateAndStoreWorkerKey();
    res.json({
      workerApiKey: result.plaintextKey,
      message: 'Download worker_config.json or copy this key into your worker folder.',
    });
  });

  const WORKER_FILES_ALLOWLIST = new Set([
    'ffmpeg_renderer.py',
    'resolve_worker.py',
    'internal_console_runner.py',
    'timeline_math.py',
    'srt_utils.py',
    'requirements.txt',
    'README_SETUP.md',
  ]);

  app.get('/api/worker/bundle', (_req, res) => {
    const workerDir = path.resolve(process.cwd(), 'worker');
    const files: Record<string, string> = {};
    for (const filename of WORKER_FILES_ALLOWLIST) {
      const resolved = path.resolve(workerDir, filename);
      if (resolved.startsWith(workerDir + path.sep) && fs.existsSync(resolved)) {
        files[filename] = fs.readFileSync(resolved, 'utf-8');
      }
    }
    res.json({ files });
  });

  app.get('/api/worker/files/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!WORKER_FILES_ALLOWLIST.has(filename)) {
      res.status(404).json({ error: 'Requested worker file is not available for download.' });
      return;
    }
    const workerDir = path.resolve(process.cwd(), 'worker');
    const resolved = path.resolve(workerDir, filename);
    if (!resolved.startsWith(workerDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Worker file not found.' });
      return;
    }
    if (req.query.inline === '1') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(fs.readFileSync(resolved, 'utf-8'));
      return;
    }
    res.download(resolved, filename);
  });

  app.post('/api/worker/link-drive', (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive Bearer token required.' });
      return;
    }
    runner.driveAuth.setSessionToken(token);
    void runner.triggerImmediateScan();
    res.json({ linked: true });
  });

  app.post('/api/worker/unlink-drive', (_req, res) => {
    runner.driveAuth.setSessionToken(null);
    res.json({ linked: false });
  });

  app.get('/api/worker/drive/assets', requireWorkerAuth, async (_req, res) => {
    const token = await runner.driveAuth.getAccessToken();
    if (!token) {
      res.status(401).json({ error: 'No active Google Drive authentication on server.' });
      return;
    }
    const config = getStudioConfig();
    const folders = config.driveFolders;
    if (!folders.introFolder || !folders.outroFolder) {
      res.status(400).json({ error: 'STATIC/intro and STATIC/outro folders are not configured.' });
      return;
    }
    try {
      const introItems = await listDriveFolderChildren(token, folders.introFolder.id);
      const outroItems = await listDriveFolderChildren(token, folders.outroFolder.id);
      const layerItems = folders.layerFolder
        ? await listDriveFolderChildren(token, folders.layerFolder.id)
        : [];

      const intro =
        introItems.find((f) => f.name.toLowerCase() === 'intro.mp4') ??
        introItems.find((f) => f.mimeType.startsWith('video/') || f.name.toLowerCase().endsWith('.mp4')) ??
        null;
      const outro =
        outroItems.find((f) => f.name.toLowerCase() === 'outro1.mp4') ??
        outroItems.find((f) => f.mimeType.startsWith('video/') || f.name.toLowerCase().endsWith('.mp4')) ??
        null;
      const layerAudio =
        layerItems.find((f) => f.name.toLowerCase() === 'layer_audio.mp3') ??
        layerItems.find((f) => f.mimeType.startsWith('audio/') || /\.(mp3|wav)$/i.test(f.name)) ??
        null;
      const layerVideo =
        layerItems.find((f) => f.name.toLowerCase() === 'layer_video.mp4') ??
        layerItems.find((f) => f.mimeType.startsWith('video/') || /\.(mp4|mov)$/i.test(f.name)) ??
        null;

      res.json({ intro, outro, layerAudio, layerVideo });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list STATIC/LAYER assets.' });
    }
  });

  app.get('/api/worker/drive/download/:fileId', requireWorkerAuth, async (req, res) => {
    const token = await runner.driveAuth.getAccessToken();
    if (!token) {
      res.status(401).json({
        error: 'No active Google Drive session on server. Click Connect Drive or configure persistent Drive auth.',
      });
      return;
    }
    const fileId = req.params.fileId;
    if (!DRIVE_ID_REGEX.test(fileId)) {
      res.status(400).json({ error: 'Invalid Drive file ID.' });
      return;
    }
    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!driveRes.ok || !driveRes.body) {
      res.status(driveRes.status || 502).json({ error: 'Failed to stream file from Google Drive.' });
      return;
    }
    const buf = Buffer.from(await driveRes.arrayBuffer());
    res.setHeader('Content-Type', driveRes.headers.get('content-type') || 'application/octet-stream');
    res.send(buf);
  });

  app.post(
    '/api/worker/drive/upload',
    requireWorkerAuth,
    express.raw({ type: '*/*', limit: '500mb' }),
    async (req, res) => {
      const token = await runner.driveAuth.getAccessToken();
      if (!token) {
        res.status(401).json({
          error: 'No active Google Drive session on server.',
        });
        return;
      }
      const folderId = req.header('X-Folder-Id') || '';
      const fileName = path.basename(req.header('X-File-Name') || 'output.bin');
      const mimeType = req.header('X-Mime-Type') || 'application/octet-stream';
      if (!DRIVE_ID_REGEX.test(folderId)) {
        res.status(400).json({ error: 'Valid X-Folder-Id header is required.' });
        return;
      }
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);
      if (bodyBuffer.length <= 0) {
        res.status(400).json({ error: 'Upload payload is empty.' });
        return;
      }

      const boundary = `rvas_${crypto.randomBytes(12).toString('hex')}`;
      const metadataPart = JSON.stringify({ name: fileName, parents: [folderId] });
      const head = Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
        'utf-8'
      );
      const tail = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
      const multipartBody = Buffer.concat([head, bodyBuffer, tail]);

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,webViewLink&supportsAllDrives=true',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        }
      );

      if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        res.status(uploadRes.status).json({ error: `Drive upload failed: ${errText.slice(0, 200)}` });
        return;
      }

      const uploaded = await uploadRes.json();
      res.json(uploaded);
    }
  );

  // External Python Worker API (authenticated with X-Worker-Key)
  app.post('/api/worker/heartbeat', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as Partial<WorkerStatus>;
    if (!body.workerId || !body.hostname) {
      res.status(400).json({ error: 'workerId and hostname are required.' });
      return;
    }

    const saved = upsertWorkerStatus({
      workerId: String(body.workerId),
      hostname: String(body.hostname),
      resolveVersion: String(body.resolveVersion ?? 'FFmpeg / Resolve Worker'),
      resolveConnected: Boolean(body.resolveConnected),
      status: body.activeJobId ? 'busy' : 'online',
      lastHeartbeatAt: new Date().toISOString(),
      activeJobId: body.activeJobId ? String(body.activeJobId) : null,
      osPlatform: String(body.osPlatform ?? 'Windows'),
      pythonVersion: String(body.pythonVersion ?? '3.11'),
      workDir: String(body.workDir ?? './resolve_workdir'),
    });

    res.json({ worker: saved });
  });

  app.post('/api/worker/poll', requireWorkerAuth, (_req, res) => {
    const config = getStudioConfig();
    const job = config.generalSettings.executionMode === 'resolve' ? claimNextQueuedJob() : null;
    res.json({ job, config });
  });

  app.post('/api/worker/jobs/:id/progress', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as {
      status?: JobStatus;
      progress?: number;
      currentStage?: string;
      message?: string;
      level?: 'info' | 'warn' | 'error';
      timelineSummary?: JobRecord['timelineSummary'];
    };

    if (!body.status || !VALID_JOB_STATUSES.has(body.status) || body.status === 'Completed') {
      res.status(400).json({ error: 'Valid non-terminal progress status is required.' });
      return;
    }

    const now = new Date().toISOString();
    const updated = updateJob(
      req.params.id,
      {
        status: body.status,
        progress: Math.max(0, Math.min(99, Number(body.progress ?? 0))),
        currentStage: String(body.currentStage ?? body.status),
        ...(body.timelineSummary ? { timelineSummary: body.timelineSummary } : {}),
      },
      body.message
        ? {
            timestamp: now,
            stage: body.status,
            level: body.level ?? 'info',
            message: String(body.message),
          }
        : undefined
    );

    if (!updated) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ job: updated });
  });

  app.post('/api/worker/jobs/:id/complete', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as {
      outputDrpDriveId?: string;
      outputDrpUrl?: string;
      drpSizeBytes?: number;
      outputMp4DriveId?: string;
      outputMp4Url?: string;
      mp4SizeBytes?: number;
      timelineSummary?: JobRecord['timelineSummary'];
    };

    if (
      !body.outputMp4DriveId ||
      !isSafeHttpsUrl(body.outputMp4Url) ||
      Number(body.mp4SizeBytes ?? 0) <= 0
    ) {
      res.status(400).json({
        error: 'Completion refused: MP4 Drive ID, https:// link, and positive verified file size are mandatory.',
      });
      return;
    }

    const now = new Date().toISOString();
    const updated = updateJob(
      req.params.id,
      {
        status: 'Completed',
        progress: 100,
        currentStage: body.outputDrpDriveId
          ? 'Completed — .drp and .mp4 verified & uploaded to Google Drive'
          : 'Completed — .mp4 verified & uploaded to Google Drive COMPLETED/',
        completedAt: now,
        outputDrpDriveId: body.outputDrpDriveId ?? null,
        outputDrpUrl: isSafeHttpsUrl(body.outputDrpUrl) ? body.outputDrpUrl : null,
        outputMp4DriveId: body.outputMp4DriveId,
        outputMp4Url: body.outputMp4Url,
        ...(body.timelineSummary ? { timelineSummary: body.timelineSummary } : {}),
      },
      {
        timestamp: now,
        stage: 'Completed',
        level: 'info',
        message: `Verified MP4 uploaded to Google Drive (MP4: ${body.mp4SizeBytes} bytes).`,
      }
    );

    if (!updated) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ job: updated });
  });

  app.post('/api/worker/jobs/:id/fail', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as { errorDetails?: string; stage?: JobStatus };
    const now = new Date().toISOString();
    const errText = String(body.errorDetails || 'Worker reported an unspecified failure.');

    const updated = updateJob(
      req.params.id,
      {
        status: 'Failed',
        currentStage: body.stage ? `Failed during ${body.stage}` : 'Failed',
        errorDetails: errText,
        completedAt: now,
      },
      {
        timestamp: now,
        stage: 'Failed',
        level: 'error',
        message: errText,
      }
    );

    if (!updated) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ job: updated });
  });

  app.post('/api/worker/template-inspect', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as Partial<StudioConfig['templateMapping']>;
    const current = getStudioConfig();
    const updated = saveStudioConfig({
      ...current,
      templateMapping: {
        ...current.templateMapping,
        ...body,
        inspectedAt: new Date().toISOString(),
      },
    });
    res.json({ templateMapping: updated.templateMapping });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await bootstrapCloudEnvironment(runner.driveAuth).catch(() => {});
  await runner.checkFfmpegAvailability();

  // Pull latest cloud state from Drive before opening so local DB never stays stale behind GitHub Actions
  await runner.driveAuth
    .getAccessToken()
    .then((tok) => (tok ? restoreCloudStateFromDrive(tok) : false))
    .catch(() => false);

  const localAutopilotEnabled = process.env.ENABLE_LOCAL_AUTOPILOT === 'true';

  app.listen(PORT, () => {
    console.log(`Ramayana Video Automation Studio listening on http://localhost:${PORT}`);
    void refreshDiscoveredModels(false);
    if (localAutopilotEnabled) {
      void runner.start();
      startYouTubeBackgroundWorker(runner.driveAuth);
      startDailyScheduler(runner);
    } else {
      console.log(
        '[Local Studio] Background 24/7 scheduler disabled by default so localhost does not race GitHub Actions Cloud (set ENABLE_LOCAL_AUTOPILOT=true to run locally).'
      );
    }
    void autoStartTunnelIfEnabled(PORT);
  });
}

startServer().catch((err) => {
  console.error('Failed to start studio server:', err);
  process.exit(1);
});
