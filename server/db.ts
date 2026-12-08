import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createDefaultStudioConfig, createOfflineWorkerStatus } from './defaults';
import type {
  DashboardSummary,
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
`);

export function getStudioConfig(): StudioConfig {
  const row = db
    .prepare('SELECT config_json FROM studio_config WHERE id = ?')
    .get('default') as { config_json: string } | undefined;

  if (!row) {
    const initial = createDefaultStudioConfig();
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
    subtitleSettings: { ...defaults.subtitleSettings, ...(parsed.subtitleSettings ?? {}) },
    generalSettings: { ...defaults.generalSettings, ...(parsed.generalSettings ?? {}) },
    lastSavedAt: parsed.lastSavedAt ?? null,
  };
}

export function saveStudioConfig(nextConfig: StudioConfig): StudioConfig {
  const now = new Date().toISOString();
  const stamped: StudioConfig = {
    ...nextConfig,
    lastSavedAt: now,
  };
  db.prepare(
    `INSERT INTO studio_config (id, config_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
  ).run('default', JSON.stringify(stamped), now);
  return stamped;
}

export function resetStudioConfig(): StudioConfig {
  const fresh = createDefaultStudioConfig();
  return saveStudioConfig(fresh);
}

interface RawJobRow {
  id: string;
  base_name: string;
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

export function createJob(job: JobRecord, allowRerun = false): JobRecord {
  db.prepare(
    `INSERT INTO jobs (
      id, base_name, input_fingerprint, status, progress, current_stage,
      started_at, completed_at, created_at, error_details,
      image_file_json, audio_file_json, srt_file_json,
      main_audio_duration_sec, timeline_summary_json,
      output_drp_name, output_drp_drive_id, output_drp_url,
      output_mp4_name, output_mp4_drive_id, output_mp4_url,
      logs_json, allow_rerun
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    job.id,
    job.baseName,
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
      timeline_summary_json = ?,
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

export function claimNextQueuedJob(): JobRecord | null {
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
      currentStage: 'Worker claimed job and began downloading validated Drive inputs',
      startedAt: row.started_at ?? now,
    },
    {
      timestamp: now,
      stage: 'Downloading files',
      level: 'info',
      message: 'Resolve rendering worker claimed job from queue.',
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

export function getDashboardSummary(): DashboardSummary {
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
