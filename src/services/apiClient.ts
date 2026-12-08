import { getInMemoryAccessToken } from './driveAuth';
import type {
  DashboardSummary,
  InputFileMeta,
  InputValidationResult,
  JobRecord,
  SrtValidationResult,
  StudioConfig,
  WorkerStatus,
} from '../shared/types';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const rawText = await res.text();
  let data: unknown = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      if (res.ok) {
        throw new Error('Studio API returned non-JSON response. Please refresh the page.');
      }
      data = null;
    }
  }
  if (!res.ok) {
    const errObj = data && typeof data === 'object' ? (data as { error?: unknown }) : {};
    const message =
      typeof errObj.error === 'string' ? errObj.error : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  if (data === null || typeof data !== 'object') {
    throw new Error('Studio API returned an empty or invalid response.');
  }
  return data as T;
}

function getDriveAuthHeaders(): Record<string, string> {
  const token = getInMemoryAccessToken();
  if (!token) {
    throw new Error('Sign in with Google Drive first to access Drive folders.');
  }
  return { Authorization: `Bearer ${token}` };
}

export async function fetchDashboard(): Promise<DashboardSummary> {
  const res = await fetch('/api/dashboard');
  return parseJsonOrThrow<DashboardSummary>(res);
}

export async function fetchConfig(): Promise<StudioConfig> {
  const res = await fetch('/api/config');
  return parseJsonOrThrow<StudioConfig>(res);
}

export async function saveConfig(config: StudioConfig): Promise<StudioConfig> {
  const res = await fetch('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return parseJsonOrThrow<StudioConfig>(res);
}

export async function resetConfig(): Promise<StudioConfig> {
  const res = await fetch('/api/config/reset', { method: 'POST' });
  return parseJsonOrThrow<StudioConfig>(res);
}

export async function fetchJobs(): Promise<JobRecord[]> {
  const res = await fetch('/api/jobs');
  const data = await parseJsonOrThrow<{ jobs?: JobRecord[] }>(res);
  return Array.isArray(data.jobs) ? data.jobs : [];
}

export async function queueJob(payload: {
  files: InputFileMeta[];
  mainAudioDurationSec: number;
  srtRawText: string;
  customJobName?: string;
  allowRerun?: boolean;
}): Promise<JobRecord> {
  const res = await fetch('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function retryJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' });
  const data = await parseJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function cancelJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  const data = await parseJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function listDriveFolder(
  folderId: string,
  kind: 'folders' | 'drp' | 'all'
): Promise<InputFileMeta[]> {
  const params = new URLSearchParams({ folderId, kind });
  const res = await fetch(`/api/drive/files?${params.toString()}`, {
    headers: getDriveAuthHeaders(),
  });
  const data = await parseJsonOrThrow<{ files?: InputFileMeta[] }>(res);
  return Array.isArray(data.files) ? data.files : [];
}

export async function scanDriveInputFolder(inputFolderId: string): Promise<{
  files: InputFileMeta[];
  validation: InputValidationResult;
  srtValidation: SrtValidationResult | null;
  duplicateJob: JobRecord | null;
}> {
  const res = await fetch('/api/drive/validate-input', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getDriveAuthHeaders(),
    },
    body: JSON.stringify({ inputFolderId }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchWorkerStatus(): Promise<{
  worker: WorkerStatus;
  workerKeyConfigured: boolean;
  envKeyOverride: boolean;
}> {
  const res = await fetch('/api/worker/status');
  return parseJsonOrThrow(res);
}

export async function bootstrapWorkerKey(): Promise<{
  workerApiKey: string;
  message: string;
}> {
  const res = await fetch('/api/worker/bootstrap-key', { method: 'POST' });
  return parseJsonOrThrow(res);
}

export async function linkDriveToWorker(accessToken: string): Promise<void> {
  await fetch('/api/worker/link-drive', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function unlinkDriveFromWorker(): Promise<void> {
  await fetch('/api/worker/unlink-drive', { method: 'POST' });
}
