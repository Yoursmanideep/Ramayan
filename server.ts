import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  claimNextQueuedJob,
  createJob,
  findDuplicateJobByFingerprint,
  generateAndStoreWorkerKey,
  getDashboardSummary,
  getJobById,
  getStudioConfig,
  getWorkerStatus,
  isWorkerKeyConfigured,
  listJobs,
  resetStudioConfig,
  saveStudioConfig,
  updateJob,
  upsertWorkerStatus,
  verifyWorkerKey,
} from './server/db';
import { classifyInputFileRole, validateInputFileSet } from './src/shared/inputValidator';
import { parseAndValidateSrt } from './src/shared/srtParser';
import { calculateTimelinePlan, deriveOutputNames } from './src/shared/timelineRules';
import type { InputFileMeta, JobRecord, JobStatus, StudioConfig, WorkerStatus } from './src/shared/types';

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
  const app = express();
  const PORT = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '2mb' }));

  // In-memory short-lived session Drive token so the local Resolve worker can download/upload without needing a GCP service account JSON
  let activeDriveSession: { token: string; expiresAt: number } | null = null;
  const cacheSessionDriveToken = (token: string | null) => {
    if (token) {
      activeDriveSession = { token, expiresAt: Date.now() + 55 * 60 * 1000 };
    }
  };
  const getValidSessionDriveToken = (): string | null => {
    if (!activeDriveSession || Date.now() > activeDriveSession.expiresAt) {
      activeDriveSession = null;
      return null;
    }
    return activeDriveSession.token;
  };

  // Security headers for studio server
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'ramayana-video-automation-studio', time: new Date().toISOString() });
  });

  app.get('/api/dashboard', (_req, res) => {
    res.json(getDashboardSummary());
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

  app.post('/api/config/reset', (_req, res) => {
    res.json(resetStudioConfig());
  });

  // Google Drive proxy routes using client OAuth Bearer token
  app.get('/api/drive/files', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive OAuth Bearer token is required.' });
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

  app.get('/api/drive/file/:fileId/srt', async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive OAuth Bearer token is required.' });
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
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Google Drive OAuth Bearer token is required.' });
      return;
    }

  const { inputFolderId } = (req.body ?? {}) as { inputFolderId?: string };
    if (!inputFolderId || !DRIVE_ID_REGEX.test(inputFolderId)) {
      res.status(400).json({ error: 'Select a valid Google Drive Input Folder before scanning.' });
      return;
    }

    cacheSessionDriveToken(token);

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
      secondAudioStartSec: config.templateMapping.secondAudioStartSec,
      secondAudioDurationSec: config.templateMapping.secondAudioDurationSec,
      overlayTracks: config.templateMapping.overlayTracks,
      templateMapping: config.templateMapping,
    });

    if (!timelinePlan.valid) {
      res.status(400).json({ error: timelinePlan.error });
      return;
    }

    const names = deriveOutputNames(fileValidation.imageFile.name, body.customJobName);
    const now = new Date().toISOString();
    const worker = getWorkerStatus();

    const job: JobRecord = {
      id: `job_${crypto.randomUUID().slice(0, 8)}`,
      baseName: names.baseName,
      inputFingerprint: fileValidation.fingerprint,
      status: 'Waiting for files',
      progress: 5,
      currentStage:
        worker.status === 'offline'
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
      outputDrpName: names.drpName,
      outputDrpDriveId: null,
      outputDrpUrl: null,
      outputMp4Name: names.mp4Name,
      outputMp4DriveId: null,
      outputMp4Url: null,
      logs: [
        {
          timestamp: now,
          stage: 'Validating inputs',
          level: 'info',
          message: `Validated exact 3-file set: ${fileValidation.imageFile.name}, ${fileValidation.audioFile.name}, ${fileValidation.srtFile.name}.`,
        },
        {
          timestamp: now,
          stage: 'Waiting for files',
          level: worker.status === 'offline' ? 'warn' : 'info',
          message:
            worker.status === 'offline'
              ? 'Job queued. Waiting for local DaVinci Resolve Python worker to come online.'
              : `Job queued for worker ${worker.hostname}.`,
        },
      ],
    };

    createJob(job, Boolean(body.allowRerun));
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
        currentStage: 'Re-queued for external DaVinci Resolve worker',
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
    });
  });

  app.post('/api/worker/bootstrap-key', (_req, res) => {
    const result = generateAndStoreWorkerKey();
    res.json({
      workerApiKey: result.plaintextKey,
      message: 'Download worker_config.json or copy this key into your DaVinci Resolve workstation folder.',
    });
  });

  const WORKER_FILES_ALLOWLIST = new Set([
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
    cacheSessionDriveToken(token);
    res.json({ linked: true });
  });

  app.post('/api/worker/unlink-drive', (_req, res) => {
    activeDriveSession = null;
    res.json({ linked: false });
  });

  app.get('/api/worker/drive/download/:fileId', requireWorkerAuth, async (req, res) => {
    const token = getValidSessionDriveToken();
    if (!token) {
      res.status(401).json({
        error: 'No active Google Drive session on server. Click Connect Drive in the web dashboard.',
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
      const token = getValidSessionDriveToken();
      if (!token) {
        res.status(401).json({
          error: 'No active Google Drive session on server. Click Connect Drive in the web dashboard.',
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

  // External Python DaVinci Resolve Worker API (authenticated with X-Worker-Key)
  app.post('/api/worker/heartbeat', requireWorkerAuth, (req, res) => {
    const body = (req.body ?? {}) as Partial<WorkerStatus>;
    if (!body.workerId || !body.hostname) {
      res.status(400).json({ error: 'workerId and hostname are required.' });
      return;
    }

    const saved = upsertWorkerStatus({
      workerId: String(body.workerId),
      hostname: String(body.hostname),
      resolveVersion: String(body.resolveVersion ?? 'DaVinci Resolve Studio'),
      resolveConnected: Boolean(body.resolveConnected),
      status: body.activeJobId ? 'busy' : 'online',
      lastHeartbeatAt: new Date().toISOString(),
      activeJobId: body.activeJobId ? String(body.activeJobId) : null,
      osPlatform: String(body.osPlatform ?? 'Unknown OS'),
      pythonVersion: String(body.pythonVersion ?? '3.11'),
      workDir: String(body.workDir ?? './resolve_workdir'),
    });

    res.json({ worker: saved });
  });

  app.post('/api/worker/poll', requireWorkerAuth, (_req, res) => {
    const job = claimNextQueuedJob();
    const config = getStudioConfig();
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
      !body.outputDrpDriveId ||
      !body.outputMp4DriveId ||
      !isSafeHttpsUrl(body.outputDrpUrl) ||
      !isSafeHttpsUrl(body.outputMp4Url) ||
      Number(body.drpSizeBytes ?? 0) <= 0 ||
      Number(body.mp4SizeBytes ?? 0) <= 0
    ) {
      res.status(400).json({
        error:
          'Completion refused: both .drp and .mp4 Drive IDs, https:// links, and positive verified file sizes are mandatory.',
      });
      return;
    }

    const now = new Date().toISOString();
    const updated = updateJob(
      req.params.id,
      {
        status: 'Completed',
        progress: 100,
        currentStage: 'Completed — .drp and .mp4 verified & uploaded to Google Drive',
        completedAt: now,
        outputDrpDriveId: body.outputDrpDriveId,
        outputDrpUrl: body.outputDrpUrl,
        outputMp4DriveId: body.outputMp4DriveId,
        outputMp4Url: body.outputMp4Url,
        ...(body.timelineSummary ? { timelineSummary: body.timelineSummary } : {}),
      },
      {
        timestamp: now,
        stage: 'Completed',
        level: 'info',
        message: `Verified outputs uploaded to Google Drive (DRP: ${body.drpSizeBytes} bytes, MP4: ${body.mp4SizeBytes} bytes).`,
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
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ramayana Video Automation Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start studio server:', err);
  process.exit(1);
});
