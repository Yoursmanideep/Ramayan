import { getInMemoryAccessToken } from '../services/driveAuth';
import {
  computeChunkRanges,
  type AppSettings,
  type ExtractedIitkVerse,
  type OperatingMode,
  type SchedulingMode,
  type VideoQueueItem,
} from '../lib/ramayanam';

export interface YouTubeChannelSummary {
  id: string;
  title: string;
  thumbnail: string;
  subscriberCount: string;
  connectedAt: string;
  hasRefreshToken: boolean;
  expiresAt: string;
}

export interface YouTubePlaylist {
  id: string;
  title: string;
  description: string;
  itemCount: number;
  privacyStatus: string;
  thumbnailUrl: string;
  syncedAt: string;
}

export interface YouTubeStatusResponse {
  oauthConfigured: boolean;
  offlineOAuthConfigured?: boolean;
  quickSignInAvailable?: boolean;
  callbackUrl: string;
  connected: boolean;
  channel: YouTubeChannelSummary | null;
  playlists: YouTubePlaylist[];
}

export interface JobLogEntry {
  id: number;
  videoId: string;
  step: string;
  status: string;
  message: string;
  createdAt: string;
}

export interface VersePreviewResponse {
  verse: ExtractedIitkVerse;
  teluguMeaning: string;
  teluguExplanation: string;
  title: string;
  description: string;
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && /Google Drive/i.test(data.error || '')) {
    try {
      window.sessionStorage.removeItem('ramayana_drive_access_token');
      window.sessionStorage.removeItem('ramayana_drive_email');
    } catch {
      // ignore storage error
    }
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data;
}

export interface DriveCompletedFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string | null;
  queuedVideo: { id: string; status: string } | null;
}

export async function fetchSettings(): Promise<AppSettings> {
  return handleJson<AppSettings>(await fetch('/api/youtube/settings'));
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return handleJson<AppSettings>(
    await fetch('/api/youtube/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  );
}

export async function fetchYouTubeStatus(): Promise<YouTubeStatusResponse> {
  return handleJson<YouTubeStatusResponse>(await fetch('/api/youtube/status'));
}

export async function fetchYouTubeOAuthUrl(): Promise<{ url: string; redirectUri: string }> {
  return handleJson<{ url: string; redirectUri: string }>(await fetch('/api/youtube/auth/url'));
}

export async function disconnectYouTube(): Promise<{ ok: boolean }> {
  return handleJson<{ ok: boolean }>(
    await fetch('/api/youtube/disconnect', { method: 'POST' })
  );
}

export async function syncYouTubePlaylists(): Promise<{ playlists: YouTubePlaylist[] }> {
  return handleJson<{ playlists: YouTubePlaylist[] }>(
    await fetch('/api/youtube/playlists/sync', { method: 'POST' })
  );
}

export async function connectYouTubeWithToken(accessToken: string): Promise<{
  connected: boolean;
  channel: YouTubeChannelSummary;
  playlists: YouTubePlaylist[];
}> {
  return handleJson<{
    connected: boolean;
    channel: YouTubeChannelSummary;
    playlists: YouTubePlaylist[];
  }>(
    await fetch('/api/youtube/connect-token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({}),
    })
  );
}

export async function previewIitkVerse(params: {
  kanda: number;
  sarga: number;
  shloka: number;
  includeGemini?: boolean;
  titleTemplate?: string;
  descriptionTemplate?: string;
  sourceBaseUrl?: string;
}): Promise<VersePreviewResponse> {
  return handleJson<VersePreviewResponse>(
    await fetch('/api/youtube/iitk/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
  );
}

export async function fetchVideos(): Promise<{
  videos: VideoQueueItem[];
  logs: JobLogEntry[];
}> {
  return handleJson<{ videos: VideoQueueItem[]; logs: JobLogEntry[] }>(
    await fetch('/api/youtube/videos')
  );
}

export async function listDriveCompletedForYouTube(): Promise<{
  files: DriveCompletedFile[];
  folder: { folderId: string; folderName: string };
  warning?: string;
}> {
  const token = getInMemoryAccessToken();
  return handleJson(
    await fetch('/api/youtube/drive-completed', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  );
}

export async function queueDriveMp4sForYouTube(params: {
  files: Array<{
    driveFileId: string;
    name: string;
    sizeBytes?: number;
    mimeType?: string;
    driveFileUrl?: string | null;
  }>;
  kanda?: number;
  sarga?: number;
  shloka?: number;
  scheduledDate?: string;
  scheduledTime?: string;
  operatingMode?: OperatingMode;
}): Promise<{
  videos: VideoQueueItem[];
  settings: AppSettings;
}> {
  return handleJson(
    await fetch('/api/youtube/queue-from-drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
  );
}

export async function scanDriveCompletedForYouTube(): Promise<{
  scanned: number;
  queued: number;
  skipped: number;
  videos: VideoQueueItem[];
  settings: AppSettings;
  warning?: string;
}> {
  return handleJson(
    await fetch('/api/youtube/scan-drive-completed', {
      method: 'POST',
    })
  );
}

export interface ChunkedUploadParams {
  file: File;
  kanda: number;
  sarga: number;
  shloka: number;
  schedulingMode: SchedulingMode;
  operatingMode: OperatingMode;
  madeForKids: boolean;
  playlistId: string;
  playlistTitle: string;
  timezone: string;
  titleTemplate: string;
  tags: string[];
  scheduledDate?: string;
  scheduledTime?: string;
  autoAnalyze?: boolean;
}

export async function uploadVideoChunked(
  params: ChunkedUploadParams,
  onProgress?: (progress: { percent: number; phase: 'uploading' | 'analyzing' }) => void
): Promise<{
  video: VideoQueueItem;
  settings: AppSettings;
  analysisError?: string;
}> {
  const { file, ...metadata } = params;
  onProgress?.({ percent: 0, phase: 'uploading' });

  const init = await handleJson<{ uploadId: string; chunkSize: number }>(
    await fetch('/api/videos/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        fileSize: file.size,
        mimeType: file.type || 'video/mp4',
      }),
    })
  );

  const ranges = computeChunkRanges(file.size, init.chunkSize);

  try {
    for (const range of ranges) {
      const slice = file.slice(range.start, range.end);
      await handleJson<{ receivedBytes: number; fileSize: number }>(
        await fetch(`/api/videos/upload/chunk/${encodeURIComponent(init.uploadId)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-upload-offset': String(range.start),
          },
          body: slice,
        })
      );
      const percent = Math.min(100, Math.round((range.end / file.size) * 100));
      onProgress?.({ percent, phase: 'uploading' });
    }

    onProgress?.({ percent: 100, phase: 'analyzing' });
    return await handleJson<{
      video: VideoQueueItem;
      settings: AppSettings;
      analysisError?: string;
    }>(
      await fetch(`/api/videos/upload/complete/${encodeURIComponent(init.uploadId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...metadata,
          autoAnalyze: metadata.autoAnalyze ?? true,
        }),
      })
    );
  } catch (err) {
    // Clean up abandoned server session best-effort
    fetch(`/api/videos/upload/${encodeURIComponent(init.uploadId)}`, {
      method: 'DELETE',
    }).catch(() => {});
    throw err;
  }
}

export async function uploadVideoToQueue(formData: FormData): Promise<{
  video: VideoQueueItem;
  settings: AppSettings;
  analysisError?: string;
}> {
  return handleJson<{
    video: VideoQueueItem;
    settings: AppSettings;
    analysisError?: string;
  }>(
    await fetch('/api/videos/upload', {
      method: 'POST',
      body: formData,
    })
  );
}

export async function analyzeQueueVideo(
  id: string,
  params?: { sarga?: number; shloka?: number }
): Promise<{ video: VideoQueueItem; settings: AppSettings }> {
  return handleJson<{ video: VideoQueueItem; settings: AppSettings }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {}),
    })
  );
}

export async function updateQueueVideo(
  id: string,
  patch: Partial<VideoQueueItem>
): Promise<{ video: VideoQueueItem }> {
  return handleJson<{ video: VideoQueueItem }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  );
}

export async function approveVideoUpload(id: string): Promise<{ video: VideoQueueItem }> {
  return handleJson<{ video: VideoQueueItem }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}/approve-upload`, {
      method: 'POST',
    })
  );
}

export async function approveVideoPublish(id: string): Promise<{ video: VideoQueueItem }> {
  return handleJson<{ video: VideoQueueItem }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}/approve-publish`, {
      method: 'POST',
    })
  );
}

export async function retryQueueVideo(id: string): Promise<{ video: VideoQueueItem }> {
  return handleJson<{ video: VideoQueueItem }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    })
  );
}

export async function deleteQueueVideo(id: string): Promise<{ ok: boolean }> {
  return handleJson<{ ok: boolean }>(
    await fetch(`/api/youtube/videos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  );
}
