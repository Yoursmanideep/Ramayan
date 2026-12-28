import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createDefaultStudioConfig, createOfflineWorkerStatus } from './defaults';
import type {
  DashboardSummary,
  DriveMonitorStatus,
  JobLogEntry,
  JobRecord,
  JobStatus,
  StudioConfig,
  WorkerStatus,
} from '../src/shared/types';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'studio.db');
const RESOLVED_DB_PATH = process.env.DATABASE_PATH
  ? path.resolve(process.cwd(), process.env.DATABASE_PATH)
  : DEFAULT_DB_PATH;

fs.mkdirSync(path.dirname(RESOLVED_DB_PATH), { recursive: true });

const db = new DatabaseSync(RESOLVED_DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS studio_config (
    id TEXT PRIMARY KEY,
    config_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    base_name TEXT NOT NULL,
    project_folder_id TEXT,
    project_folder_name TEXT,
    input_fingerprint TEXT NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    current_stage TEXT NOT NULL,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    error_details TEXT,
    image_file_json TEXT NOT NULL,
    audio_file_json TEXT NOT NULL,
    srt_file_json TEXT NOT NULL,
    main_audio_duration_sec REAL NOT NULL,
    timeline_summary_json TEXT,
    output_drp_name TEXT NOT NULL,
    output_drp_drive_id TEXT,
    output_drp_url TEXT,
    output_mp4_name TEXT NOT NULL,
    output_mp4_drive_id TEXT,
    output_mp4_url TEXT,
    logs_json TEXT NOT NULL,
    allow_rerun INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_jobs_fingerprint ON jobs(input_fingerprint);

  CREATE TABLE IF NOT EXISTS worker_state (
    worker_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    last_heartbeat_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS worker_auth (
    id TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS drive_auth_credentials (
    id TEXT PRIMARY KEY,
    auth_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_catalog_cache (
    id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_daily_usage (
    model_id TEXT NOT NULL,
    pacific_date TEXT NOT NULL,
    used_count INTEGER NOT NULL DEFAULT 0,
    exhausted_today INTEGER NOT NULL DEFAULT 0,
    locked_zero INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (model_id, pacific_date)
  );

  CREATE TABLE IF NOT EXISTS daily_slot_runs (
    slot_key TEXT PRIMARY KEY,
    slot_date TEXT NOT NULL,
    slot_time TEXT NOT NULL,
    status TEXT NOT NULL,
    verse_ref TEXT,
    base_name TEXT,
    youtube_url TEXT,
    error_message TEXT,
    notified_failure INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS studio_notifications (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    action_label TEXT,
    action_type TEXT,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

try {
  const row = db.prepare('SELECT value FROM app_secrets WHERE key = ?').get('GEMINI_API_KEY') as
    | { value: string }
    | undefined;
  if (row?.value?.trim()) {
    process.env.GEMINI_API_KEY = row.value.trim();
  }
} catch {
  // Ignore startup secret read error
}

function ensureJobColumns() {
  const cols = db.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('project_folder_id')) {
    db.exec('ALTER TABLE jobs ADD COLUMN project_folder_id TEXT');
  }
  if (!names.has('project_folder_name')) {
    db.exec('ALTER TABLE jobs ADD COLUMN project_folder_name TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_project_folder ON jobs(project_folder_id)');
}

ensureJobColumns();

export function getStudioConfig(): StudioConfig {
  const row = db
    .prepare('SELECT config_json FROM studio_config WHERE id = ?')
    .get('default') as { config_json: string } | undefined;

  if (!row) {
    const initial = getSavedDefaultConfig() ?? createDefaultStudioConfig();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO studio_config (id, config_json, updated_at) VALUES (?, ?, ?)').run(
      'default',
      JSON.stringify(initial),
      now
    );
    return initial;
  }

  const defaults = createDefaultStudioConfig();
  const parsed = JSON.parse(row.config_json) as Partial<StudioConfig>;
  return {
    driveFolders: { ...defaults.driveFolders, ...(parsed.driveFolders ?? {}) },
    templateMapping: { ...defaults.templateMapping, ...(parsed.templateMapping ?? {}) },
    layerSettings: {
      audio: { ...defaults.layerSettings.audio, ...(parsed.layerSettings?.audio ?? {}) },
      video: { ...defaults.layerSettings.video, ...(parsed.layerSettings?.video ?? {}) },
    },
    subtitleSettings: { ...defaults.subtitleSettings, ...(parsed.subtitleSettings ?? {}) },
    generalSettings: { ...defaults.generalSettings, ...(parsed.generalSettings ?? {}) },
    lastSavedAt: parsed.lastSavedAt ?? null,
  };
}

export function getSavedDefaultConfig(): StudioConfig | null {
  const row = db
    .prepare('SELECT config_json FROM studio_config WHERE id = ?')
    .get('custom_default') as { config_json: string } | undefined;
  if (!row) return null;
  const defaults = createDefaultStudioConfig();
  const parsed = JSON.parse(row.config_json) as Partial<StudioConfig>;
  return {
    driveFolders: { ...defaults.driveFolders, ...(parsed.driveFolders ?? {}) },
    templateMapping: { ...defaults.templateMapping, ...(parsed.templateMapping ?? {}) },
    layerSettings: {
      audio: { ...defaults.layerSettings.audio, ...(parsed.layerSettings?.audio ?? {}) },
      video: { ...defaults.layerSettings.video, ...(parsed.layerSettings?.video ?? {}) },
    },
    subtitleSettings: { ...defaults.subtitleSettings, ...(parsed.subtitleSettings ?? {}) },
    generalSettings: { ...defaults.generalSettings, ...(parsed.generalSettings ?? {}) },
    lastSavedAt: parsed.lastSavedAt ?? null,
  };
}

export function saveAsCustomDefaultConfig(nextConfig: StudioConfig): StudioConfig {
  const saved = saveStudioConfig(nextConfig);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO studio_config (id, config_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
  ).run('custom_default', JSON.stringify(saved), now);
  return saved;
}

export function hasCustomDefaultConfig(): boolean {
  const row = db.prepare('SELECT id FROM studio_config WHERE id = ?').get('custom_default');
  return Boolean(row);
}

export function saveStudioConfig(nextConfig: StudioConfig): StudioConfig {
  const now = new Date().toISOString();
  const defaults = createDefaultStudioConfig();
  const stamped: StudioConfig = {
    ...defaults,
    ...nextConfig,
    driveFolders: { ...defaults.driveFolders, ...(nextConfig.driveFolders ?? {}) },
    templateMapping: { ...defaults.templateMapping, ...(nextConfig.templateMapping ?? {}) },
    layerSettings: {
      audio: { ...defaults.layerSettings.audio, ...(nextConfig.layerSettings?.audio ?? {}) },
      video: { ...defaults.layerSettings.video, ...(nextConfig.layerSettings?.video ?? {}) },
    },
    subtitleSettings: { ...defaults.subtitleSettings, ...(nextConfig.subtitleSettings ?? {}) },
    generalSettings: { ...defaults.generalSettings, ...(nextConfig.generalSettings ?? {}) },
    lastSavedAt: now,
  };
  db.prepare(
    `INSERT INTO studio_config (id, config_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
  ).run('default', JSON.stringify(stamped), now);
  return stamped;
}

export function resetStudioConfig(mode: 'custom' | 'factory' = 'custom'): StudioConfig {
  const current = getStudioConfig();
  const custom = mode === 'custom' ? getSavedDefaultConfig() : null;
  const fresh = custom ?? createDefaultStudioConfig();
  return saveStudioConfig({
    ...fresh,
    driveFolders: current.driveFolders,
  });
}

interface RawJobRow {
  id: string;
  base_name: string;
  project_folder_id: string | null;
  project_folder_name: string | null;
  input_fingerprint: string;
  status: string;
  progress: number;
  current_stage: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  error_details: string | null;
  image_file_json: string;
  audio_file_json: string;
  srt_file_json: string;
  main_audio_duration_sec: number;
  timeline_summary_json: string | null;
  output_drp_name: string;
  output_drp_drive_id: string | null;
  output_drp_url: string | null;
  output_mp4_name: string;
  output_mp4_drive_id: string | null;
  output_mp4_url: string | null;
  logs_json: string;
}

function mapJobRow(row: RawJobRow): JobRecord {
  return {
    id: row.id,
    baseName: row.base_name,
    projectFolderId: row.project_folder_id,
    projectFolderName: row.project_folder_name,
    inputFingerprint: row.input_fingerprint,
    status: row.status as JobStatus,
    progress: row.progress,
    currentStage: row.current_stage,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    errorDetails: row.error_details,
    imageFile: JSON.parse(row.image_file_json),
    audioFile: JSON.parse(row.audio_file_json),
    srtFile: JSON.parse(row.srt_file_json),
    mainAudioDurationSec: row.main_audio_duration_sec,
    timelineSummary: row.timeline_summary_json ? JSON.parse(row.timeline_summary_json) : null,
    outputDrpName: row.output_drp_name,
    outputDrpDriveId: row.output_drp_drive_id,
    outputDrpUrl: row.output_drp_url,
    outputMp4Name: row.output_mp4_name,
    outputMp4DriveId: row.output_mp4_drive_id,
    outputMp4Url: row.output_mp4_url,
    logs: JSON.parse(row.logs_json),
  };
}

export function listJobs(): JobRecord[] {
  const rows = db.prepare('SELECT * FROM jobs ORDER BY created_at DESC').all() as unknown as RawJobRow[];
  return rows.map(mapJobRow);
}

export function getJobById(id: string): JobRecord | null {
  const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as RawJobRow | undefined;
  return row ? mapJobRow(row) : null;
}

export function findDuplicateJobByFingerprint(fingerprint: string): JobRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM jobs
       WHERE input_fingerprint = ? AND status != 'Failed'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(fingerprint) as unknown as RawJobRow | undefined;
  return row ? mapJobRow(row) : null;
}

export function findLatestJobByProjectFolder(projectFolderId: string): JobRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM jobs
       WHERE project_folder_id = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(projectFolderId) as unknown as RawJobRow | undefined;
  return row ? mapJobRow(row) : null;
}

export function findJobByOutputMp4DriveId(mp4DriveId: string): JobRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM jobs
       WHERE output_mp4_drive_id = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(mp4DriveId) as unknown as RawJobRow | undefined;
  return row ? mapJobRow(row) : null;
}

export function createJob(job: JobRecord, allowRerun = false): JobRecord {
  db.prepare(
    `INSERT INTO jobs (
      id, base_name, project_folder_id, project_folder_name,
      input_fingerprint, status, progress, current_stage,
      started_at, completed_at, created_at, error_details,
      image_file_json, audio_file_json, srt_file_json,
      main_audio_duration_sec, timeline_summary_json,
      output_drp_name, output_drp_drive_id, output_drp_url,
      output_mp4_name, output_mp4_drive_id, output_mp4_url,
      logs_json, allow_rerun
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    job.id,
    job.baseName,
    job.projectFolderId ?? null,
    job.projectFolderName ?? null,
    job.inputFingerprint,
    job.status,
    job.progress,
    job.currentStage,
    job.startedAt,
    job.completedAt,
    job.createdAt,
    job.errorDetails,
    JSON.stringify(job.imageFile),
    JSON.stringify(job.audioFile),
    JSON.stringify(job.srtFile),
    job.mainAudioDurationSec,
    job.timelineSummary ? JSON.stringify(job.timelineSummary) : null,
    job.outputDrpName,
    job.outputDrpDriveId,
    job.outputDrpUrl,
    job.outputMp4Name,
    job.outputMp4DriveId,
    job.outputMp4Url,
    JSON.stringify(job.logs),
    allowRerun ? 1 : 0
  );
  return job;
}

export function updateJob(
  id: string,
  patch: Partial<
    Pick<
      JobRecord,
      | 'status'
      | 'progress'
      | 'currentStage'
      | 'startedAt'
      | 'completedAt'
      | 'errorDetails'
      | 'mainAudioDurationSec'
      | 'timelineSummary'
      | 'outputDrpDriveId'
      | 'outputDrpUrl'
      | 'outputMp4DriveId'
      | 'outputMp4Url'
    >
  >,
  appendLog?: JobLogEntry
): JobRecord | null {
  const existing = getJobById(id);
  if (!existing) return null;

  const nextLogs = appendLog ? [...existing.logs, appendLog] : existing.logs;
  const updated: JobRecord = {
    ...existing,
    ...patch,
    logs: nextLogs,
  };

  db.prepare(
    `UPDATE jobs SET
      status = ?, progress = ?, current_stage = ?,
      started_at = ?, completed_at = ?, error_details = ?,
      main_audio_duration_sec = ?, timeline_summary_json = ?,
      output_drp_drive_id = ?, output_drp_url = ?,
      output_mp4_drive_id = ?, output_mp4_url = ?,
      logs_json = ?
     WHERE id = ?`
  ).run(
    updated.status,
    updated.progress,
    updated.currentStage,
    updated.startedAt,
    updated.completedAt,
    updated.errorDetails,
    updated.mainAudioDurationSec,
    updated.timelineSummary ? JSON.stringify(updated.timelineSummary) : null,
    updated.outputDrpDriveId,
    updated.outputDrpUrl,
    updated.outputMp4DriveId,
    updated.outputMp4Url,
    JSON.stringify(updated.logs),
    id
  );

  return updated;
}

export function recoverInterruptedJobs(): number {
  const activeRows = db
    .prepare(
      `SELECT * FROM jobs
       WHERE status NOT IN ('Waiting for files', 'Completed', 'Failed')`
    )
    .all() as unknown as RawJobRow[];

  const now = new Date().toISOString();
  for (const row of activeRows) {
    updateJob(
      row.id,
      {
        status: 'Waiting for files',
        progress: 5,
        currentStage: 'Recovered unfinished job after restart — queued for processing',
        errorDetails: null,
      },
      {
        timestamp: now,
        stage: 'Waiting for files',
        level: 'warn',
        message: `Recovered job from interrupted state "${row.status}" on startup.`,
      }
    );
  }
  return activeRows.length;
}

export function hasActiveProcessingJob(): boolean {
  const row = db
    .prepare(
      `SELECT id FROM jobs
       WHERE status NOT IN ('Waiting for files', 'Completed', 'Failed')
       LIMIT 1`
    )
    .get() as { id: string } | undefined;
  return Boolean(row);
}

export function claimNextQueuedJob(): JobRecord | null {
  if (hasActiveProcessingJob()) {
    return null;
  }

  const row = db
    .prepare(
      `SELECT * FROM jobs
       WHERE status = 'Waiting for files'
       ORDER BY created_at ASC LIMIT 1`
    )
    .get() as unknown as RawJobRow | undefined;

  if (!row) return null;
  const now = new Date().toISOString();
  return updateJob(
    row.id,
    {
      status: 'Downloading files',
      progress: 12,
      currentStage: 'Claimed queued job and started downloading Drive assets',
      startedAt: row.started_at ?? now,
    },
    {
      timestamp: now,
      stage: 'Downloading files',
      level: 'info',
      message: 'Local automation worker claimed job from SQLite queue.',
    }
  );
}

export function upsertWorkerStatus(status: WorkerStatus): WorkerStatus {
  const now = new Date().toISOString();
  const stamped: WorkerStatus = {
    ...status,
    lastHeartbeatAt: now,
  };
  db.prepare(
    `INSERT INTO worker_state (worker_id, payload_json, last_heartbeat_at)
     VALUES (?, ?, ?)
     ON CONFLICT(worker_id) DO UPDATE SET payload_json = excluded.payload_json, last_heartbeat_at = excluded.last_heartbeat_at`
  ).run(stamped.workerId, JSON.stringify(stamped), now);
  return stamped;
}

export function getWorkerStatus(): WorkerStatus {
  const row = db
    .prepare('SELECT payload_json, last_heartbeat_at FROM worker_state ORDER BY last_heartbeat_at DESC LIMIT 1')
    .get() as { payload_json: string; last_heartbeat_at: string } | undefined;

  if (!row) {
    return createOfflineWorkerStatus();
  }

  const parsed = JSON.parse(row.payload_json) as WorkerStatus;
  const ageMs = Date.now() - Date.parse(row.last_heartbeat_at);
  if (!Number.isFinite(ageMs) || ageMs > 45_000) {
    return {
      ...parsed,
      status: 'offline',
      resolveConnected: false,
      activeJobId: null,
    };
  }
  return parsed;
}

export function getDefaultMonitorStatus(): DriveMonitorStatus {
  return {
    monitoringActive: false,
    scanning: false,
    authMode: 'none',
    authDetail: 'Not connected to Google Drive yet.',
    lastScanAt: null,
    nextScanAt: null,
    lastError: null,
    staticAssets: {
      introName: null,
      outroName: null,
      layerAudioName: null,
      layerVideoName: null,
      ready: false,
      error: 'STATIC and LAYER folders not scanned yet.',
    },
    discoveredProjects: [],
    ffmpegAvailable: false,
    ffmpegVersion: null,
  };
}

export function getDashboardSummary(monitorStatus?: DriveMonitorStatus): DashboardSummary {
  const jobs = listJobs();
  const completed = jobs.filter((j) => j.status === 'Completed');
  const failed = jobs.filter((j) => j.status === 'Failed');
  const queued = jobs.filter((j) => j.status === 'Waiting for files');
  const processing = jobs.filter(
    (j) => j.status !== 'Completed' && j.status !== 'Failed' && j.status !== 'Waiting for files'
  );

  return {
    totalProcessed: completed.length + failed.length,
    completedCount: completed.length,
    processingCount: processing.length,
    failedCount: failed.length,
    queuedCount: queued.length,
    latestCompleted: completed[0] ?? null,
    nextQueued: queued[queued.length - 1] ?? null,
    worker: getWorkerStatus(),
    monitor: monitorStatus ?? getDefaultMonitorStatus(),
  };
}

export function isWorkerKeyConfigured(): boolean {
  const row = db.prepare('SELECT id FROM worker_auth WHERE id = ?').get('primary');
  if (row) return true;
  const envKey = process.env.WORKER_API_KEY?.trim();
  return Boolean(envKey && !envKey.startsWith('MY_'));
}

export function generateAndStoreWorkerKey(): { plaintextKey: string; source: 'database' } {
  const plaintextKey = `rvas_wk_${crypto.randomBytes(24).toString('hex')}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(plaintextKey, salt, 64).toString('hex');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO worker_auth (id, salt, key_hash, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET salt = excluded.salt, key_hash = excluded.key_hash, created_at = excluded.created_at`
  ).run('primary', salt, hash, now);

  return { plaintextKey, source: 'database' };
}

export function verifyWorkerKey(candidate: string | undefined): boolean {
  if (!candidate || typeof candidate !== 'string') return false;

  const row = db
    .prepare('SELECT salt, key_hash FROM worker_auth WHERE id = ?')
    .get('primary') as { salt: string; key_hash: string } | undefined;

  if (row) {
    const computed = crypto.scryptSync(candidate, row.salt, 64);
    const stored = Buffer.from(row.key_hash, 'hex');
    if (computed.length === stored.length && crypto.timingSafeEqual(computed, stored)) {
      return true;
    }
  }

  const envKey = process.env.WORKER_API_KEY?.trim();
  if (envKey && !envKey.startsWith('MY_')) {
    const a = Buffer.from(candidate);
    const b = Buffer.from(envKey);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return false;
}

export type StoredDriveCredentials =
  | {
      type: 'service-account';
      clientEmail: string;
      privateKey: string;
      tokenUri: string;
    }
  | {
      type: 'oauth-refresh';
      clientId: string;
      clientSecret: string;
      refreshToken: string;
      email?: string;
    }
  | {
      type: 'oauth-session';
      accessToken: string;
      expiresAt: number;
      email?: string;
    };

export function saveDriveCredentials(creds: StoredDriveCredentials): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO drive_auth_credentials (id, auth_type, payload_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET auth_type = excluded.auth_type, payload_json = excluded.payload_json, updated_at = excluded.updated_at`
  ).run('primary', creds.type, JSON.stringify(creds), now);
}

export function getDriveCredentials(): StoredDriveCredentials | null {
  const row = db
    .prepare('SELECT payload_json FROM drive_auth_credentials WHERE id = ?')
    .get('primary') as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as StoredDriveCredentials;
  } catch {
    return null;
  }
}

export function clearDriveCredentials(): void {
  db.prepare('DELETE FROM drive_auth_credentials WHERE id = ?').run('primary');
}

export function getAppSecret(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_secrets WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value?.trim() || null;
}

export function setAppSecret(key: string, value: string): void {
  const trimmed = value.trim();
  if (!trimmed) {
    db.prepare('DELETE FROM app_secrets WHERE key = ?').run(key);
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_secrets (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, trimmed, now);
}

export function getJsonSetting<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM app_secrets WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row?.value) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export function setJsonSetting<T>(key: string, value: T): T {
  setAppSecret(key, JSON.stringify(value));
  return value;
}

export interface StoredModelCatalogCache {
  payloadJson: string;
  fetchedAt: string;
}

export function getStoredModelCatalog(): StoredModelCatalogCache | null {
  const row = db
    .prepare('SELECT payload_json, fetched_at FROM model_catalog_cache WHERE id = ?')
    .get('primary') as { payload_json: string; fetched_at: string } | undefined;
  if (!row) return null;
  return { payloadJson: row.payload_json, fetchedAt: row.fetched_at };
}

export function saveStoredModelCatalog(payloadJson: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO model_catalog_cache (id, payload_json, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at`
  ).run('primary', payloadJson, now);
}

export interface ModelDailyUsageRow {
  modelId: string;
  pacificDate: string;
  usedCount: number;
  exhaustedToday: boolean;
  lockedZero: boolean;
  lastError: string | null;
  updatedAt: string;
}

export function listModelDailyUsage(pacificDate: string): ModelDailyUsageRow[] {
  const rows = db
    .prepare('SELECT * FROM model_daily_usage WHERE pacific_date = ?')
    .all(pacificDate) as Array<{
    model_id: string;
    pacific_date: string;
    used_count: number;
    exhausted_today: number;
    locked_zero: number;
    last_error: string | null;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    modelId: r.model_id,
    pacificDate: r.pacific_date,
    usedCount: r.used_count,
    exhaustedToday: Boolean(r.exhausted_today),
    lockedZero: Boolean(r.locked_zero),
    lastError: r.last_error,
    updatedAt: r.updated_at,
  }));
}

export function upsertModelDailyUsage(params: {
  modelId: string;
  pacificDate: string;
  incrementUsed?: number;
  setUsedMin?: number;
  exhaustedToday?: boolean;
  lockedZero?: boolean;
  lastError?: string | null;
}): void {
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT used_count, exhausted_today, locked_zero, last_error FROM model_daily_usage WHERE model_id = ? AND pacific_date = ?')
    .get(params.modelId, params.pacificDate) as
    | { used_count: number; exhausted_today: number; locked_zero: number; last_error: string | null }
    | undefined;

  let nextUsed = (existing?.used_count ?? 0) + (params.incrementUsed ?? 0);
  if (typeof params.setUsedMin === 'number') {
    nextUsed = Math.max(nextUsed, params.setUsedMin);
  }
  const nextExhausted =
    typeof params.exhaustedToday === 'boolean'
      ? Number(params.exhaustedToday)
      : existing?.exhausted_today ?? 0;
  const nextLocked =
    typeof params.lockedZero === 'boolean'
      ? Number(params.lockedZero)
      : existing?.locked_zero ?? 0;
  const nextErr =
    params.lastError !== undefined ? params.lastError : existing?.last_error ?? null;

  db.prepare(
    `INSERT INTO model_daily_usage (model_id, pacific_date, used_count, exhausted_today, locked_zero, last_error, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(model_id, pacific_date) DO UPDATE SET
       used_count = excluded.used_count,
       exhausted_today = excluded.exhausted_today,
       locked_zero = excluded.locked_zero,
       last_error = excluded.last_error,
       updated_at = excluded.updated_at`
  ).run(params.modelId, params.pacificDate, nextUsed, nextExhausted, nextLocked, nextErr, now);
}

export function resetModelDailyUsage(pacificDate: string): void {
  db.prepare('DELETE FROM model_daily_usage WHERE pacific_date = ?').run(pacificDate);
}

export interface DailySlotRunRow {
  slotKey: string;
  slotDate: string;
  slotTime: string;
  status: 'running' | 'scheduled' | 'waiting_image' | 'failed';
  verseRef: string | null;
  baseName: string | null;
  youtubeUrl: string | null;
  errorMessage: string | null;
  notifiedFailure: boolean;
  updatedAt: string;
}

export function getDailySlotRun(slotKey: string): DailySlotRunRow | null {
  const r = db
    .prepare('SELECT * FROM daily_slot_runs WHERE slot_key = ?')
    .get(slotKey) as
    | {
        slot_key: string;
        slot_date: string;
        slot_time: string;
        status: DailySlotRunRow['status'];
        verse_ref: string | null;
        base_name: string | null;
        youtube_url: string | null;
        error_message: string | null;
        notified_failure: number;
        updated_at: string;
      }
    | undefined;
  if (!r) return null;
  return {
    slotKey: r.slot_key,
    slotDate: r.slot_date,
    slotTime: r.slot_time,
    status: r.status,
    verseRef: r.verse_ref,
    baseName: r.base_name,
    youtubeUrl: r.youtube_url,
    errorMessage: r.error_message,
    notifiedFailure: Boolean(r.notified_failure),
    updatedAt: r.updated_at,
  };
}

export function listRecentDailySlotRuns(limit = 30): DailySlotRunRow[] {
  const rows = db
    .prepare('SELECT * FROM daily_slot_runs ORDER BY slot_date DESC, slot_time DESC, updated_at DESC LIMIT ?')
    .all(limit) as Array<{
    slot_key: string;
    slot_date: string;
    slot_time: string;
    status: DailySlotRunRow['status'];
    verse_ref: string | null;
    base_name: string | null;
    youtube_url: string | null;
    error_message: string | null;
    notified_failure: number;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    slotKey: r.slot_key,
    slotDate: r.slot_date,
    slotTime: r.slot_time,
    status: r.status,
    verseRef: r.verse_ref,
    baseName: r.base_name,
    youtubeUrl: r.youtube_url,
    errorMessage: r.error_message,
    notifiedFailure: Boolean(r.notified_failure),
    updatedAt: r.updated_at,
  }));
}

export function upsertDailySlotRun(
  run: Omit<DailySlotRunRow, 'updatedAt'> & { updatedAt?: string }
): DailySlotRunRow {
  const now = run.updatedAt && !Number.isNaN(Date.parse(run.updatedAt))
    ? run.updatedAt
    : new Date().toISOString();
  db.prepare(
    `INSERT INTO daily_slot_runs (
      slot_key, slot_date, slot_time, status, verse_ref, base_name, youtube_url, error_message, notified_failure, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slot_key) DO UPDATE SET
      status = excluded.status,
      verse_ref = excluded.verse_ref,
      base_name = excluded.base_name,
      youtube_url = excluded.youtube_url,
      error_message = excluded.error_message,
      notified_failure = excluded.notified_failure,
      updated_at = excluded.updated_at`
  ).run(
    run.slotKey,
    run.slotDate,
    run.slotTime,
    run.status,
    run.verseRef,
    run.baseName,
    run.youtubeUrl,
    run.errorMessage,
    Number(run.notifiedFailure),
    now
  );
  return { ...run, updatedAt: now };
}

export interface StudioNotificationRow {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  title: string;
  message: string;
  actionLabel: string | null;
  actionType: string | null;
  read: boolean;
  createdAt: string;
}

export function addStudioNotification(params: {
  level: 'info' | 'warn' | 'error' | 'success';
  title: string;
  message: string;
  actionLabel?: string | null;
  actionType?: string | null;
}): StudioNotificationRow {
  const id = `notif_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO studio_notifications (id, level, title, message, action_label, action_type, read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(id, params.level, params.title, params.message, params.actionLabel ?? null, params.actionType ?? null, now);

  // Keep latest 60 notifications
  db.prepare(
    `DELETE FROM studio_notifications
     WHERE id NOT IN (SELECT id FROM studio_notifications ORDER BY created_at DESC LIMIT 60)`
  ).run();

  return {
    id,
    level: params.level,
    title: params.title,
    message: params.message,
    actionLabel: params.actionLabel ?? null,
    actionType: params.actionType ?? null,
    read: false,
    createdAt: now,
  };
}

export function listStudioNotifications(limit = 25): StudioNotificationRow[] {
  const rows = db
    .prepare('SELECT * FROM studio_notifications ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<{
    id: string;
    level: StudioNotificationRow['level'];
    title: string;
    message: string;
    action_label: string | null;
    action_type: string | null;
    read: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    level: r.level,
    title: r.title,
    message: r.message,
    actionLabel: r.action_label,
    actionType: r.action_type,
    read: Boolean(r.read),
    createdAt: r.created_at,
  }));
}

export function markAllNotificationsRead(): void {
  db.prepare('UPDATE studio_notifications SET read = 1 WHERE read = 0').run();
}
