import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AppSettings,
  DEFAULT_SETTINGS_SEED,
  VideoQueueItem,
  VideoStatus,
  SchedulingMode,
  OperatingMode,
  NumberingMode,
} from '../../src/lib/ramayanam';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const DB_PATH = path.resolve(DATA_DIR, 'ramayanam.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    channel_id TEXT NOT NULL DEFAULT '',
    channel_title TEXT NOT NULL DEFAULT 'My Connected YouTube Channel',
    default_playlist_id TEXT NOT NULL DEFAULT '',
    default_playlist_title TEXT NOT NULL DEFAULT 'Bala Kanda Telugu',
    scheduling_mode TEXT NOT NULL DEFAULT 'automatic',
    daily_time TEXT NOT NULL DEFAULT '06:00',
    frequency_days INTEGER NOT NULL DEFAULT 1,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    language TEXT NOT NULL DEFAULT 'Telugu',
    content_series TEXT NOT NULL DEFAULT 'Valmiki Ramayanam',
    made_for_kids INTEGER NOT NULL DEFAULT 0,
    source_base_url TEXT NOT NULL DEFAULT 'https://heritage.iitk.ac.in/VRAM/1.1.1',
    kanda_number INTEGER NOT NULL DEFAULT 1,
    title_template TEXT NOT NULL,
    description_template TEXT NOT NULL,
    default_tags_json TEXT NOT NULL,
    numbering_mode TEXT NOT NULL DEFAULT 'automatic',
    next_sarga INTEGER NOT NULL DEFAULT 1,
    next_shloka INTEGER NOT NULL DEFAULT 1,
    operating_mode TEXT NOT NULL DEFAULT 'review',
    require_publish_approval INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS oauth_tokens (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    access_token TEXT NOT NULL DEFAULT '',
    refresh_token TEXT NOT NULL DEFAULT '',
    expiry_date INTEGER NOT NULL DEFAULT 0,
    scope TEXT NOT NULL DEFAULT '',
    channel_id TEXT NOT NULL DEFAULT '',
    channel_title TEXT NOT NULL DEFAULT '',
    channel_thumbnail TEXT NOT NULL DEFAULT '',
    subscriber_count TEXT NOT NULL DEFAULT '',
    connected_at TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS playlists_cache (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    item_count INTEGER NOT NULL DEFAULT 0,
    privacy_status TEXT NOT NULL DEFAULT 'public',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    mime_type TEXT NOT NULL DEFAULT 'video/mp4',
    kanda INTEGER NOT NULL DEFAULT 1,
    sarga INTEGER NOT NULL,
    shloka INTEGER NOT NULL,
    source_url TEXT NOT NULL DEFAULT '',
    sanskrit_shloka TEXT NOT NULL DEFAULT '',
    padaccheda TEXT NOT NULL DEFAULT '',
    word_meanings TEXT NOT NULL DEFAULT '',
    english_meaning TEXT NOT NULL DEFAULT '',
    verse_context TEXT NOT NULL DEFAULT '',
    chapter_info TEXT NOT NULL DEFAULT '',
    telugu_meaning TEXT NOT NULL DEFAULT '',
    telugu_explanation TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    playlist_id TEXT NOT NULL DEFAULT '',
    playlist_title TEXT NOT NULL DEFAULT '',
    made_for_kids INTEGER NOT NULL DEFAULT 0,
    scheduling_mode TEXT NOT NULL DEFAULT 'automatic',
    scheduled_date TEXT NOT NULL DEFAULT '',
    scheduled_time TEXT NOT NULL DEFAULT '',
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    publish_at_utc TEXT NOT NULL DEFAULT '',
    operating_mode TEXT NOT NULL DEFAULT 'review',
    approved_for_upload INTEGER NOT NULL DEFAULT 0,
    approved_for_publish INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'DRAFT',
    upload_progress INTEGER NOT NULL DEFAULT 0,
    youtube_video_id TEXT,
    youtube_url TEXT,
    playlist_item_id TEXT,
    playlist_verified INTEGER NOT NULL DEFAULT 0,
    retry_count INTEGER NOT NULL DEFAULT 0,
    next_retry_at TEXT,
    last_error TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    numbering_committed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS job_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    step TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

function ensureColumnExists(tableName: string, columnName: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

ensureColumnExists('settings', 'auto_scan_completed_drive', 'INTEGER NOT NULL DEFAULT 1');
ensureColumnExists('settings', 'published_folder_id', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('settings', 'published_folder_name', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('videos', 'drive_file_id', 'TEXT');
ensureColumnExists('videos', 'drive_file_url', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_videos_drive_file_id ON videos(drive_file_id)');

// Seed singleton settings row if absent
const existingSettings = db.prepare('SELECT id FROM settings WHERE id = 1').get();
if (!existingSettings) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO settings (
      id, channel_id, channel_title, default_playlist_id, default_playlist_title,
      scheduling_mode, daily_time, frequency_days, timezone, language, content_series,
      made_for_kids, source_base_url, kanda_number, title_template, description_template,
      default_tags_json, numbering_mode, next_sarga, next_shloka, operating_mode,
      require_publish_approval, updated_at
    ) VALUES (
      1, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?
    )
  `).run(
    DEFAULT_SETTINGS_SEED.channelId,
    DEFAULT_SETTINGS_SEED.channelTitle,
    DEFAULT_SETTINGS_SEED.defaultPlaylistId,
    DEFAULT_SETTINGS_SEED.defaultPlaylistTitle,
    DEFAULT_SETTINGS_SEED.schedulingMode,
    DEFAULT_SETTINGS_SEED.dailyTime,
    DEFAULT_SETTINGS_SEED.frequencyDays,
    DEFAULT_SETTINGS_SEED.timezone,
    DEFAULT_SETTINGS_SEED.language,
    DEFAULT_SETTINGS_SEED.contentSeries,
    DEFAULT_SETTINGS_SEED.madeForKids ? 1 : 0,
    DEFAULT_SETTINGS_SEED.sourceBaseUrl,
    DEFAULT_SETTINGS_SEED.kandaNumber,
    DEFAULT_SETTINGS_SEED.titleTemplate,
    DEFAULT_SETTINGS_SEED.descriptionTemplate,
    JSON.stringify(DEFAULT_SETTINGS_SEED.defaultTags),
    DEFAULT_SETTINGS_SEED.numberingMode,
    DEFAULT_SETTINGS_SEED.nextSarga,
    DEFAULT_SETTINGS_SEED.nextShloka,
    DEFAULT_SETTINGS_SEED.operatingMode,
    DEFAULT_SETTINGS_SEED.requirePublishApproval ? 1 : 0,
    now
  );
}

function mapSettingsRow(row: Record<string, unknown>): AppSettings {
  return {
    id: Number(row.id),
    channelId: String(row.channel_id ?? ''),
    channelTitle: String(row.channel_title ?? ''),
    defaultPlaylistId: String(row.default_playlist_id ?? ''),
    defaultPlaylistTitle: String(row.default_playlist_title ?? 'Bala Kanda Telugu'),
    schedulingMode: (row.scheduling_mode as SchedulingMode) || 'automatic',
    dailyTime: String(row.daily_time ?? '06:00'),
    frequencyDays: Number(row.frequency_days ?? 1),
    timezone: String(row.timezone ?? 'Asia/Kolkata'),
    language: String(row.language ?? 'Telugu'),
    contentSeries: String(row.content_series ?? 'Valmiki Ramayanam'),
    madeForKids: Boolean(row.made_for_kids),
    sourceBaseUrl: String(row.source_base_url ?? 'https://heritage.iitk.ac.in/VRAM/1.1.1'),
    kandaNumber: Number(row.kanda_number ?? 1),
    titleTemplate: String(row.title_template),
    descriptionTemplate: String(row.description_template),
    defaultTags: JSON.parse(String(row.default_tags_json || '[]')) as string[],
    numberingMode: (row.numbering_mode as NumberingMode) || 'automatic',
    nextSarga: Number(row.next_sarga ?? 1),
    nextShloka: Number(row.next_shloka ?? 1),
    operatingMode: (row.operating_mode as OperatingMode) || 'review',
    requirePublishApproval: Boolean(row.require_publish_approval),
    autoScanCompletedDrive:
      row.auto_scan_completed_drive === undefined ? true : Boolean(row.auto_scan_completed_drive),
    publishedFolderId: String(row.published_folder_id ?? ''),
    publishedFolderName: String(row.published_folder_name ?? ''),
    updatedAt: String(row.updated_at),
  };
}

export function getSettings(): AppSettings {
  const row = db.prepare('SELECT * FROM settings WHERE id = 1').get() as Record<string, unknown>;
  return mapSettingsRow(row);
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const current = getSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    id: 1,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(`
    UPDATE settings SET
      channel_id = ?,
      channel_title = ?,
      default_playlist_id = ?,
      default_playlist_title = ?,
      scheduling_mode = ?,
      daily_time = ?,
      frequency_days = ?,
      timezone = ?,
      language = ?,
      content_series = ?,
      made_for_kids = ?,
      source_base_url = ?,
      kanda_number = ?,
      title_template = ?,
      description_template = ?,
      default_tags_json = ?,
      numbering_mode = ?,
      next_sarga = ?,
      next_shloka = ?,
      operating_mode = ?,
      require_publish_approval = ?,
      auto_scan_completed_drive = ?,
      published_folder_id = ?,
      published_folder_name = ?,
      updated_at = ?
    WHERE id = 1
  `).run(
    next.channelId,
    next.channelTitle,
    next.defaultPlaylistId,
    next.defaultPlaylistTitle,
    next.schedulingMode,
    next.dailyTime,
    Math.max(1, Math.floor(next.frequencyDays || 1)),
    next.timezone,
    next.language,
    next.contentSeries,
    next.madeForKids ? 1 : 0,
    next.sourceBaseUrl,
    Math.max(1, Math.floor(next.kandaNumber || 1)),
    next.titleTemplate,
    next.descriptionTemplate,
    JSON.stringify(next.defaultTags),
    next.numberingMode,
    Math.max(1, Math.floor(next.nextSarga || 1)),
    Math.max(1, Math.floor(next.nextShloka || 1)),
    next.operatingMode,
    next.requirePublishApproval ? 1 : 0,
    next.autoScanCompletedDrive ? 1 : 0,
    next.publishedFolderId || '',
    next.publishedFolderName || '',
    next.updatedAt
  );

  return getSettings();
}

export interface StoredOAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiryDate: number;
  scope: string;
  channelId: string;
  channelTitle: string;
  channelThumbnail: string;
  subscriberCount: string;
  connectedAt: string;
}

export function getOAuthTokens(): StoredOAuthTokens | null {
  const row = db.prepare('SELECT * FROM oauth_tokens WHERE id = 1').get() as
    | Record<string, unknown>
    | undefined;
  if (!row || (!row.access_token && !row.refresh_token)) return null;
  return {
    accessToken: String(row.access_token),
    refreshToken: String(row.refresh_token || ''),
    expiryDate: Number(row.expiry_date || 0),
    scope: String(row.scope || ''),
    channelId: String(row.channel_id || ''),
    channelTitle: String(row.channel_title || ''),
    channelThumbnail: String(row.channel_thumbnail || ''),
    subscriberCount: String(row.subscriber_count || ''),
    connectedAt: String(row.connected_at || ''),
  };
}

export function saveOAuthTokens(tokens: StoredOAuthTokens): void {
  const existing = getOAuthTokens();
  const refreshToken = tokens.refreshToken || existing?.refreshToken || '';
  db.prepare(`
    INSERT INTO oauth_tokens (
      id, access_token, refresh_token, expiry_date, scope,
      channel_id, channel_title, channel_thumbnail, subscriber_count, connected_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      expiry_date = excluded.expiry_date,
      scope = excluded.scope,
      channel_id = excluded.channel_id,
      channel_title = excluded.channel_title,
      channel_thumbnail = excluded.channel_thumbnail,
      subscriber_count = excluded.subscriber_count,
      connected_at = excluded.connected_at
  `).run(
    tokens.accessToken,
    refreshToken,
    tokens.expiryDate,
    tokens.scope,
    tokens.channelId,
    tokens.channelTitle,
    tokens.channelThumbnail,
    tokens.subscriberCount,
    tokens.connectedAt
  );
}

export function clearOAuthTokens(): void {
  db.prepare('DELETE FROM oauth_tokens WHERE id = 1').run();
  db.prepare('DELETE FROM playlists_cache').run();
}

export interface CachedPlaylist {
  id: string;
  title: string;
  description: string;
  itemCount: number;
  privacyStatus: string;
  thumbnailUrl: string;
  syncedAt: string;
}

export function replacePlaylistsCache(items: CachedPlaylist[]): void {
  db.prepare('DELETE FROM playlists_cache').run();
  const stmt = db.prepare(`
    INSERT INTO playlists_cache (id, title, description, item_count, privacy_status, thumbnail_url, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const item of items) {
    stmt.run(
      item.id,
      item.title,
      item.description,
      item.itemCount,
      item.privacyStatus,
      item.thumbnailUrl,
      item.syncedAt
    );
  }
}

export function getPlaylistsCache(): CachedPlaylist[] {
  const rows = db.prepare('SELECT * FROM playlists_cache ORDER BY title ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    description: String(r.description || ''),
    itemCount: Number(r.item_count || 0),
    privacyStatus: String(r.privacy_status || 'public'),
    thumbnailUrl: String(r.thumbnail_url || ''),
    syncedAt: String(r.synced_at || ''),
  }));
}

function mapVideoRow(row: Record<string, unknown>): VideoQueueItem {
  return {
    id: String(row.id),
    filename: String(row.filename),
    originalFilename: String(row.original_filename),
    filePath: String(row.file_path),
    fileSize: Number(row.file_size || 0),
    mimeType: String(row.mime_type || 'video/mp4'),
    kanda: Number(row.kanda || 1),
    sarga: Number(row.sarga),
    shloka: Number(row.shloka),
    sourceUrl: String(row.source_url || ''),
    sanskritShloka: String(row.sanskrit_shloka || ''),
    padaccheda: String(row.padaccheda || ''),
    wordMeanings: String(row.word_meanings || ''),
    englishMeaning: String(row.english_meaning || ''),
    verseContext: String(row.verse_context || ''),
    chapterInfo: String(row.chapter_info || ''),
    teluguMeaning: String(row.telugu_meaning || ''),
    teluguExplanation: String(row.telugu_explanation || ''),
    title: String(row.title || ''),
    description: String(row.description || ''),
    tags: JSON.parse(String(row.tags_json || '[]')) as string[],
    playlistId: String(row.playlist_id || ''),
    playlistTitle: String(row.playlist_title || ''),
    madeForKids: Boolean(row.made_for_kids),
    schedulingMode: (row.scheduling_mode as SchedulingMode) || 'automatic',
    scheduledDate: String(row.scheduled_date || ''),
    scheduledTime: String(row.scheduled_time || ''),
    timezone: String(row.timezone || 'Asia/Kolkata'),
    publishAtUtc: String(row.publish_at_utc || ''),
    operatingMode: (row.operating_mode as OperatingMode) || 'review',
    approvedForUpload: Boolean(row.approved_for_upload),
    approvedForPublish: Boolean(row.approved_for_publish),
    status: (row.status as VideoStatus) || 'DRAFT',
    uploadProgress: Number(row.upload_progress || 0),
    youtubeVideoId: row.youtube_video_id ? String(row.youtube_video_id) : null,
    youtubeUrl: row.youtube_url ? String(row.youtube_url) : null,
    playlistItemId: row.playlist_item_id ? String(row.playlist_item_id) : null,
    playlistVerified: Boolean(row.playlist_verified),
    retryCount: Number(row.retry_count || 0),
    nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    idempotencyKey: String(row.idempotency_key),
    numberingCommitted: Boolean(row.numbering_committed),
    driveFileId: row.drive_file_id ? String(row.drive_file_id) : null,
    driveFileUrl: row.drive_file_url ? String(row.drive_file_url) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function findVideoByDriveFileId(driveFileId: string): VideoQueueItem | null {
  const row = db.prepare('SELECT * FROM videos WHERE drive_file_id = ? LIMIT 1').get(driveFileId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapVideoRow(row) : null;
}

export function listVideos(): VideoQueueItem[] {
  const rows = db
    .prepare("SELECT * FROM videos ORDER BY CASE WHEN publish_at_utc != '' THEN publish_at_utc ELSE created_at END ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapVideoRow);
}

export function getVideoById(id: string): VideoQueueItem | null {
  const row = db.prepare('SELECT * FROM videos WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapVideoRow(row) : null;
}

export function getQueuedPublishTimes(excludeVideoId?: string): string[] {
  const rows = db
    .prepare(
      `SELECT publish_at_utc FROM videos
       WHERE status IN ('DRAFT', 'METADATA READY', 'READY TO UPLOAD', 'UPLOADING', 'SCHEDULED')
         AND publish_at_utc != ''
         AND (? IS NULL OR id != ?)`
    )
    .all(excludeVideoId ?? null, excludeVideoId ?? null) as Array<Record<string, unknown>>;
  return rows.map((r) => String(r.publish_at_utc));
}

export function createVideoRecord(input: {
  filename: string;
  originalFilename: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
  kanda: number;
  sarga: number;
  shloka: number;
  sourceUrl: string;
  playlistId: string;
  playlistTitle: string;
  madeForKids: boolean;
  schedulingMode: SchedulingMode;
  scheduledDate: string;
  scheduledTime: string;
  timezone: string;
  publishAtUtc: string;
  operatingMode: OperatingMode;
  tags: string[];
  status?: VideoStatus;
  numberingCommitted?: boolean;
  driveFileId?: string | null;
  driveFileUrl?: string | null;
}): VideoQueueItem {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const idempotencyKey = `${input.kanda}.${input.sarga}.${input.shloka}-${crypto.randomUUID()}`;

  db.prepare(`
    INSERT INTO videos (
      id, filename, original_filename, file_path, file_size, mime_type,
      kanda, sarga, shloka, source_url, tags_json, playlist_id, playlist_title,
      made_for_kids, scheduling_mode, scheduled_date, scheduled_time, timezone,
      publish_at_utc, operating_mode, status, idempotency_key, numbering_committed,
      drive_file_id, drive_file_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.filename,
    input.originalFilename,
    input.filePath,
    input.fileSize,
    input.mimeType,
    input.kanda,
    input.sarga,
    input.shloka,
    input.sourceUrl,
    JSON.stringify(input.tags),
    input.playlistId,
    input.playlistTitle,
    input.madeForKids ? 1 : 0,
    input.schedulingMode,
    input.scheduledDate,
    input.scheduledTime,
    input.timezone,
    input.publishAtUtc,
    input.operatingMode,
    input.status || 'DRAFT',
    idempotencyKey,
    input.numberingCommitted ? 1 : 0,
    input.driveFileId ?? null,
    input.driveFileUrl ?? null,
    now,
    now
  );

  return getVideoById(id)!;
}

export function updateVideoRecord(id: string, patch: Partial<VideoQueueItem>): VideoQueueItem | null {
  const existing = getVideoById(id);
  if (!existing) return null;

  const next: VideoQueueItem = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  db.prepare(`
    UPDATE videos SET
      kanda = ?,
      sarga = ?,
      shloka = ?,
      source_url = ?,
      sanskrit_shloka = ?,
      padaccheda = ?,
      word_meanings = ?,
      english_meaning = ?,
      verse_context = ?,
      chapter_info = ?,
      telugu_meaning = ?,
      telugu_explanation = ?,
      title = ?,
      description = ?,
      tags_json = ?,
      playlist_id = ?,
      playlist_title = ?,
      made_for_kids = ?,
      scheduling_mode = ?,
      scheduled_date = ?,
      scheduled_time = ?,
      timezone = ?,
      publish_at_utc = ?,
      operating_mode = ?,
      approved_for_upload = ?,
      approved_for_publish = ?,
      status = ?,
      upload_progress = ?,
      youtube_video_id = ?,
      youtube_url = ?,
      playlist_item_id = ?,
      playlist_verified = ?,
      retry_count = ?,
      next_retry_at = ?,
      last_error = ?,
      numbering_committed = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    next.kanda,
    next.sarga,
    next.shloka,
    next.sourceUrl,
    next.sanskritShloka,
    next.padaccheda,
    next.wordMeanings,
    next.englishMeaning,
    next.verseContext,
    next.chapterInfo,
    next.teluguMeaning,
    next.teluguExplanation,
    next.title,
    next.description,
    JSON.stringify(next.tags),
    next.playlistId,
    next.playlistTitle,
    next.madeForKids ? 1 : 0,
    next.schedulingMode,
    next.scheduledDate,
    next.scheduledTime,
    next.timezone,
    next.publishAtUtc,
    next.operatingMode,
    next.approvedForUpload ? 1 : 0,
    next.approvedForPublish ? 1 : 0,
    next.status,
    next.uploadProgress,
    next.youtubeVideoId,
    next.youtubeUrl,
    next.playlistItemId,
    next.playlistVerified ? 1 : 0,
    next.retryCount,
    next.nextRetryAt,
    next.lastError,
    next.numberingCommitted ? 1 : 0,
    next.updatedAt,
    id
  );

  return getVideoById(id);
}

export function deleteVideoRecord(id: string): boolean {
  const existing = getVideoById(id);
  if (!existing) return false;
  if (existing.filePath) {
    const resolved = path.resolve(existing.filePath);
    if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
  db.prepare('DELETE FROM job_logs WHERE video_id = ?').run(id);
  db.prepare('DELETE FROM videos WHERE id = ?').run(id);
  return true;
}

export function addJobLog(videoId: string, step: string, status: 'info' | 'success' | 'error', message: string): void {
  db.prepare(`
    INSERT INTO job_logs (video_id, step, status, message, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(videoId, step, status, message, new Date().toISOString());
}

export function getJobLogs(videoId?: string, limit = 50): Array<{
  id: number;
  videoId: string;
  step: string;
  status: string;
  message: string;
  createdAt: string;
}> {
  const rows = videoId
    ? (db
        .prepare('SELECT * FROM job_logs WHERE video_id = ? ORDER BY id DESC LIMIT ?')
        .all(videoId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare('SELECT * FROM job_logs ORDER BY id DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: Number(r.id),
    videoId: String(r.video_id),
    step: String(r.step),
    status: String(r.status),
    message: String(r.message),
    createdAt: String(r.created_at),
  }));
}

export function recoverInterruptedJobs(): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE videos
    SET status = 'READY TO UPLOAD', last_error = 'Recovered after server restart; ready to resume safely.', updated_at = ?
    WHERE status = 'UPLOADING'
  `).run(now);
  db.prepare(`
    UPDATE videos
    SET status = 'DRAFT', last_error = 'Metadata extraction interrupted by restart; ready to retry.', updated_at = ?
    WHERE status = 'ANALYZING'
  `).run(now);
}

export function getNextUploadCandidate(nowIso: string): VideoQueueItem | null {
  const row = db
    .prepare(`
      SELECT * FROM videos
      WHERE status = 'READY TO UPLOAD'
        AND approved_for_upload = 1
        AND youtube_video_id IS NULL
        AND (next_retry_at IS NULL OR next_retry_at <= ?)
      ORDER BY created_at ASC
      LIMIT 1
    `)
    .get(nowIso) as Record<string, unknown> | undefined;
  return row ? mapVideoRow(row) : null;
}

export function getScheduledVideosDueForCheck(nowIso: string): VideoQueueItem[] {
  const rows = db
    .prepare(`
      SELECT * FROM videos
      WHERE status = 'SCHEDULED'
        AND youtube_video_id IS NOT NULL
        AND publish_at_utc != ''
        AND publish_at_utc <= ?
      ORDER BY publish_at_utc ASC
    `)
    .all(nowIso) as Array<Record<string, unknown>>;
  return rows.map(mapVideoRow);
}
