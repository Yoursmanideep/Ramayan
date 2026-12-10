import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { DriveUploadRecord } from '../types/ramayana';
import {
  escapeDriveQueryLiteral,
  parseDriveFolderInput,
} from './drivePathUtils';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
];
export const GOOGLE_CLOUD_PROJECT_ID = firebaseConfig.projectId;
export const GOOGLE_TEST_USERS_CONSOLE_URL = `https://console.cloud.google.com/auth/audience?project=${encodeURIComponent(
  firebaseConfig.projectId
)}`;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Always allow selecting another Google account cleanly for Drive uploads
const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_DRIVE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({
  prompt: 'select_account consent',
});

export class DriveScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveScopeError';
  }
}

export const GOOGLE_DRIVE_API_ENABLE_URL = `https://console.cloud.google.com/apis/library/drive.googleapis.com?project=${encodeURIComponent(
  firebaseConfig.projectId
)}`;

function parseDriveApiErrorPayload(payload: unknown): {
  message: string;
  reasonText: string;
} {
  if (typeof payload === 'string') {
    return { message: payload, reasonText: payload };
  }
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const errObj = (payload as { error?: Record<string, unknown> }).error;
    const message =
      typeof errObj?.message === 'string' ? errObj.message : '';
    const reasonText = JSON.stringify(errObj ?? {});
    return { message, reasonText };
  }
  return { message: '', reasonText: '' };
}

function buildDriveHttpError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
  accountEmail?: string | null,
  grantedScopesSummary?: string
): Error {
  const { message, reasonText } = parseDriveApiErrorPayload(payload);
  const combined = `${message} ${reasonText}`;

  if (status === 401) {
    cachedAccessToken = null;
    cachedGrantedScopes = [];
    persistSessionToken(null);
    return new Error(
      'Google Drive session expired. Please reconnect your Google Drive account.'
    );
  }

  if (
    status === 403 &&
    /insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions/i.test(
      combined
    )
  ) {
    cachedAccessToken = null;
    cachedGrantedScopes = [];
    const acctLabel = accountEmail ? ` for ${accountEmail}` : '';
    const scopeHint = grantedScopesSummary
      ? ` (Granted scopes: ${grantedScopesSummary})`
      : '';
    return new DriveScopeError(
      `Google Drive permission was not granted${acctLabel}${scopeHint}. Click "Reconnect Drive", and on Google's permission screen make sure to CHECK all Google Drive permission boxes (or "Select all") before clicking Continue.`
    );
  }

  if (
    status === 403 &&
    /accessNotConfigured|has not been used in project|API has not been used|is disabled/i.test(
      combined
    )
  ) {
    cachedAccessToken = null;
    cachedGrantedScopes = [];
    return new Error(
      `Google Drive API is not enabled in Google Cloud project ${GOOGLE_CLOUD_PROJECT_ID}. Enable it at ${GOOGLE_DRIVE_API_ENABLE_URL} and reconnect.`
    );
  }

  return new Error(message || fallbackMessage);
}

// Persist active Drive OAuth token across reloads via sessionStorage + SQLite backend sync
const SESSION_TOKEN_KEY = 'ramayana_drive_access_token';
const SESSION_EMAIL_KEY = 'ramayana_drive_email';

let isSigningIn = false;
let cachedAccessToken: string | null = (() => {
  try {
    return typeof window !== 'undefined'
      ? window.sessionStorage.getItem(SESSION_TOKEN_KEY)
      : null;
  } catch {
    return null;
  }
})();
let cachedGrantedScopes: string[] = [];

function persistSessionToken(token: string | null, email?: string | null) {
  try {
    if (typeof window === 'undefined') return;
    if (token) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      if (email) {
        window.sessionStorage.setItem(SESSION_EMAIL_KEY, email);
      }
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
      window.sessionStorage.removeItem(SESSION_EMAIL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function syncDriveTokenToBackend(token: string, email?: string | null) {
  try {
    await fetch('/api/drive/credentials/browser-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken: token,
        email: email || undefined,
      }),
    });
  } catch {
    // Non-fatal
  }
}

export function initDriveAuth(
  onAuthReady: (user: User, hasActiveToken: boolean) => void,
  onAuthSignedOut: () => void
): () => void {
  // Verify persistent backend token on boot so expired 401 tokens are purged immediately
  void fetch('/api/drive/session-token')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { connected?: boolean; accessToken?: string } | null) => {
      if (data && data.connected === false) {
        cachedAccessToken = null;
        cachedGrantedScopes = [];
        persistSessionToken(null);
        if (auth.currentUser) {
          onAuthReady(auth.currentUser, false);
        }
        return;
      }
      if (data?.connected && data.accessToken) {
        cachedAccessToken = data.accessToken;
        persistSessionToken(data.accessToken);
        if (auth.currentUser) {
          onAuthReady(auth.currentUser, true);
        }
      }
    })
    .catch(() => {});

  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onAuthReady(user, Boolean(cachedAccessToken));
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      cachedGrantedScopes = [];
      onAuthSignedOut();
    }
  });
}

async function fetchGrantedTokenScopes(accessToken: string): Promise<string[]> {
  try {
    const res = await fetch('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `access_token=${encodeURIComponent(accessToken)}`,
    });
    if (!res.ok) return [];
    const info = (await res.json().catch(() => ({}))) as { scope?: string };
    return typeof info.scope === 'string'
      ? info.scope.split(/\s+/).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

async function verifyDriveTokenAccess(
  accessToken: string,
  accountEmail?: string | null
): Promise<string[]> {
  const granted = await fetchGrantedTokenScopes(accessToken);
  const shortScopes = granted
    .map((s) => s.replace('https://www.googleapis.com/auth/', ''))
    .join(', ');

  if (
    granted.length > 0 &&
    !granted.includes('https://www.googleapis.com/auth/drive') &&
    !granted.includes('https://www.googleapis.com/auth/drive.file')
  ) {
    cachedAccessToken = null;
    cachedGrantedScopes = [];
    throw new DriveScopeError(
      `Google signed into ${accountEmail || 'your account'}, but Google Drive file access was not checked (granted: ${shortScopes || 'profile only'}). Click "Reconnect Drive" and check the Google Drive permission boxes (or "Select all") before clicking Continue.`
    );
  }

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.ok) {
    cachedGrantedScopes = granted;
    return granted;
  }

  const errPayload = await res.json().catch(() => ({}));
  throw buildDriveHttpError(
    res.status,
    errPayload,
    `Google Drive permission verification failed (${res.status}).`,
    accountEmail,
    shortScopes
  );
}

export async function signInDriveAccount(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google Sign-In succeeded, but no Google Drive access token was returned.'
      );
    }
    await verifyDriveTokenAccess(credential.accessToken, result.user.email);
    cachedAccessToken = credential.accessToken;
    persistSessionToken(cachedAccessToken, result.user.email);
    await syncDriveTokenToBackend(cachedAccessToken, result.user.email);
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err: unknown) {
    if (err instanceof DriveScopeError) {
      throw err;
    }
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const msg = err instanceof Error ? err.message : String(err ?? '');

    if (/Google Drive API is not enabled/i.test(msg)) {
      throw err;
    }
    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      /access_denied|403|verification/i.test(msg)
    ) {
      throw new Error(
        'Google sign-in did not complete. If Google showed "Error 403: access_denied (has not completed the Google verification process)" for a second Gmail account, either add that email under Test Users in Google Cloud Console or use the Shared Folder workaround below.'
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.'
      );
    }
    throw err instanceof Error
      ? err
      : new Error('Failed to sign in with Google Drive.');
  } finally {
    isSigningIn = false;
  }
}

export function getCachedDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedDriveGrantedScopes(): string[] {
  return cachedGrantedScopes;
}

export function clearCachedDriveAccessToken(): void {
  cachedAccessToken = null;
  cachedGrantedScopes = [];
}

export async function signOutDriveAccount(): Promise<void> {
  cachedAccessToken = null;
  cachedGrantedScopes = [];
  persistSessionToken(null);
  await auth.signOut();
}

export interface ResolvedDriveFolder {
  folderId: string;
  folderName: string;
  folderPathResolved: string;
  webViewLink?: string;
  createdFoldersCount: number;
}

export interface ExistingDriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

async function driveJsonFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw buildDriveHttpError(
      res.status,
      data,
      `Google Drive request failed (${res.status}).`,
      auth.currentUser?.email
    );
  }
  return data;
}

/**
 * Resolves a Drive folder URL/ID or slash-separated path from "My Drive" root,
 * creating any missing subfolders along the path cleanly.
 */
export async function resolveOrCreateDriveFolderPath(
  accessToken: string,
  rawFolderInput: string
): Promise<ResolvedDriveFolder> {
  const parsed = parseDriveFolderInput(rawFolderInput);

  let currentParentId = 'root';
  let baseFolderName = 'My Drive';
  let currentWebLink: string | undefined = 'https://drive.google.com/drive/my-drive';
  let createdCount = 0;

  if (parsed.mode === 'folder_id' && parsed.folderId) {
    const folder = await driveJsonFetch<{
      id: string;
      name: string;
      mimeType: string;
      webViewLink?: string;
    }>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        parsed.folderId
      )}?fields=id,name,mimeType,webViewLink&supportsAllDrives=true`,
      accessToken
    );

    if (folder.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error(`"${folder.name}" is not a Google Drive folder.`);
    }

    currentParentId = folder.id;
    baseFolderName = folder.name;
    currentWebLink =
      folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`;

    if (parsed.segments.length === 0) {
      return {
        folderId: folder.id,
        folderName: folder.name,
        folderPathResolved: folder.name,
        webViewLink: currentWebLink,
        createdFoldersCount: 0,
      };
    }
  } else if (parsed.segments.length === 0) {
    return {
      folderId: 'root',
      folderName: 'My Drive',
      folderPathResolved: 'My Drive',
      webViewLink: 'https://drive.google.com/drive/my-drive',
      createdFoldersCount: 0,
    };
  }

  for (const segment of parsed.segments) {
    const q = [
      `mimeType = 'application/vnd.google-apps.folder'`,
      `'${escapeDriveQueryLiteral(currentParentId)}' in parents`,
      `name = '${escapeDriveQueryLiteral(segment)}'`,
      `trashed = false`,
    ].join(' and ');

    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,webViewLink)&pageSize=5&includeItemsFromAllDrives=true&supportsAllDrives=true`;

    const found = await driveJsonFetch<{
      files?: Array<{ id: string; name: string; webViewLink?: string }>;
    }>(listUrl, accessToken);

    if (found.files && found.files.length > 0) {
      currentParentId = found.files[0].id;
      currentWebLink =
        found.files[0].webViewLink ||
        `https://drive.google.com/drive/folders/${currentParentId}`;
    } else {
      const created = await driveJsonFetch<{
        id: string;
        name: string;
        webViewLink?: string;
      }>(
        `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true`,
        accessToken,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: segment,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [currentParentId],
          }),
        }
      );
      currentParentId = created.id;
      currentWebLink =
        created.webViewLink ||
        `https://drive.google.com/drive/folders/${currentParentId}`;
      createdCount += 1;
    }
  }

  return {
    folderId: currentParentId,
    folderName: parsed.segments[parsed.segments.length - 1] ?? baseFolderName,
    folderPathResolved:
      parsed.mode === 'folder_id'
        ? `${baseFolderName}/${parsed.segments.join('/')}`
        : parsed.displayPath,
    webViewLink: currentWebLink,
    createdFoldersCount: createdCount,
  };
}

/**
 * Checks if any target filenames already exist inside the Drive destination folder
 * so we NEVER silently overwrite user data without explicit confirmation.
 */
export async function checkExistingFilesInFolder(
  accessToken: string,
  folderId: string,
  filenames: string[]
): Promise<ExistingDriveFile[]> {
  if (filenames.length === 0) return [];
  const nameClauses = filenames
    .map((n) => `name = '${escapeDriveQueryLiteral(n)}'`)
    .join(' or ');
  const q = `'${escapeDriveQueryLiteral(
    folderId
  )}' in parents and trashed = false and (${nameClauses})`;

  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,webViewLink)&pageSize=20&includeItemsFromAllDrives=true&supportsAllDrives=true`;

  const res = await driveJsonFetch<{ files?: ExistingDriveFile[] }>(
    url,
    accessToken
  );
  return res.files ?? [];
}

/**
 * Uploads a Blob cleanly via Google Drive Resumable Upload (supports both small SRT & large MKV).
 */
export async function uploadBlobToDriveResumable(params: {
  accessToken: string;
  folderId: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  existingFileId?: string;
  onProgress?: (pct: number) => void;
}): Promise<{ id: string; name: string; webViewLink?: string }> {
  const {
    accessToken,
    folderId,
    filename,
    mimeType,
    blob,
    existingFileId,
    onProgress,
  } = params;

  const isUpdate = Boolean(existingFileId);
  const initEndpoint = isUpdate
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId!
      )}?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink`;

  const metadata = isUpdate
    ? { name: filename, mimeType }
    : { name: filename, mimeType, parents: [folderId] };

  const startRes = await fetch(initEndpoint, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(blob.size),
    },
    body: JSON.stringify(metadata),
  });

  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    let errPayload: unknown = errText;
    try {
      errPayload = JSON.parse(errText);
    } catch {
      // keep raw text
    }
    throw buildDriveHttpError(
      startRes.status,
      errPayload,
      `Failed to initiate Drive upload for ${filename} (${startRes.status}): ${errText.slice(0, 180)}`,
      auth.currentUser?.email
    );
  }

  const uploadUrl = startRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error(`Google Drive did not return an upload session URL for ${filename}.`);
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress?.(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            id: string;
            name: string;
            webViewLink?: string;
          };
          onProgress?.(100);
          resolve({
            id: parsed.id,
            name: parsed.name || filename,
            webViewLink:
              parsed.webViewLink || `https://drive.google.com/file/d/${parsed.id}/view`,
          });
        } catch {
          reject(new Error(`Unexpected Google Drive upload response for ${filename}.`));
        }
      } else {
        let errPayload: unknown = xhr.responseText;
        try {
          errPayload = JSON.parse(xhr.responseText);
        } catch {
          // keep raw text
        }
        reject(
          buildDriveHttpError(
            xhr.status,
            errPayload,
            `Google Drive upload failed for ${filename} (${xhr.status}): ${xhr.responseText.slice(0, 180)}`,
            auth.currentUser?.email
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error(`Network error while uploading ${filename} to Google Drive.`));
    };

    xhr.send(blob);
  });
}

function appendUniqueSuffix(filename: string, stamp: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return `${filename}_${stamp}`;
  return `${filename.slice(0, dot)}_${stamp}${filename.slice(dot)}`;
}

export type DriveUploadCollisionResult =
  | {
      status: 'collision';
      folder: ResolvedDriveFolder;
      existingFiles: ExistingDriveFile[];
      pendingNames: {
        srtFilename: string;
        audioFilename: string;
        imageFilename: string;
        mp3Filename?: string;
        mkvFilename?: string;
      };
    }
  | {
      status: 'uploaded';
      record: DriveUploadRecord;
    };

export async function uploadEpisodeBundleToDrive(params: {
  accessToken: string;
  folderInput: string;
  srtFilename: string;
  srtContent: string;
  audioFilename: string;
  audioBlob: Blob;
  audioMimeType?: string;
  imageFilename?: string;
  imageBlob?: Blob;
  imageMimeType?: string;
  accountEmail?: string;
  conflictResolution?: 'ask' | 'overwrite' | 'keep_both';
  onProgress?: (label: string, pct: number) => void;
}): Promise<DriveUploadCollisionResult> {
  const {
    accessToken,
    folderInput,
    srtFilename,
    srtContent,
    audioFilename,
    audioBlob,
    audioMimeType = audioFilename.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg',
    imageFilename,
    imageBlob,
    imageMimeType = imageFilename && (imageFilename.endsWith('.jpg') || imageFilename.endsWith('.jpeg'))
      ? 'image/jpeg'
      : 'image/png',
    accountEmail,
    conflictResolution = 'ask',
    onProgress,
  } = params;

  onProgress?.('Resolving Google Drive INCOMING folder...', 5);
  const folder = await resolveOrCreateDriveFolderPath(accessToken, folderInput);

  const filenamesToCheck = [srtFilename, audioFilename, ...(imageFilename && imageBlob ? [imageFilename] : [])];

  onProgress?.('Checking destination folder for existing files...', 10);
  const existingFiles = await checkExistingFilesInFolder(
    accessToken,
    folder.folderId,
    filenamesToCheck
  );

  if (existingFiles.length > 0 && conflictResolution === 'ask') {
    return {
      status: 'collision',
      folder,
      existingFiles,
      pendingNames: {
        srtFilename,
        audioFilename,
        imageFilename: imageFilename ?? '',
      },
    };
  }

  let finalSrtName = srtFilename;
  let finalAudioName = audioFilename;
  let finalImageName = imageFilename ?? '';
  let existingSrtId: string | undefined;
  let existingAudioId: string | undefined;
  let existingImageId: string | undefined;

  if (existingFiles.length > 0) {
    if (conflictResolution === 'overwrite') {
      existingSrtId = existingFiles.find((f) => f.name === srtFilename)?.id;
      existingAudioId = existingFiles.find((f) => f.name === audioFilename)?.id;
      existingImageId = imageFilename ? existingFiles.find((f) => f.name === imageFilename)?.id : undefined;
    } else if (conflictResolution === 'keep_both') {
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 14);
      if (existingFiles.some((f) => f.name === srtFilename)) {
        finalSrtName = appendUniqueSuffix(srtFilename, stamp);
      }
      if (existingFiles.some((f) => f.name === audioFilename)) {
        finalAudioName = appendUniqueSuffix(audioFilename, stamp);
      }
      if (imageFilename && existingFiles.some((f) => f.name === imageFilename)) {
        finalImageName = appendUniqueSuffix(imageFilename, stamp);
      }
    }
  }

  const srtBlob = new Blob([srtContent], { type: 'application/x-subrip;charset=utf-8' });
  onProgress?.(`Uploading ${finalSrtName} to Google Drive...`, 16);
  const uploadedSrt = await uploadBlobToDriveResumable({
    accessToken,
    folderId: folder.folderId,
    filename: finalSrtName,
    mimeType: 'application/x-subrip',
    blob: srtBlob,
    existingFileId: existingSrtId,
    onProgress: (pct) =>
      onProgress?.(`Uploading ${finalSrtName} (${pct}%)...`, 16 + Math.round(pct * 0.14)),
  });

  onProgress?.(`Uploading ${finalAudioName} to Google Drive...`, 32);
  const uploadedAudio = await uploadBlobToDriveResumable({
    accessToken,
    folderId: folder.folderId,
    filename: finalAudioName,
    mimeType: audioMimeType,
    blob: audioBlob,
    existingFileId: existingAudioId,
    onProgress: (pct) =>
      onProgress?.(`Uploading ${finalAudioName} (${pct}%)...`, 32 + Math.round(pct * 0.36)),
  });

  let uploadedImage: ExistingDriveFile | null = null;
  if (imageBlob && finalImageName) {
    onProgress?.(`Uploading ${finalImageName} to Google Drive...`, 70);
    uploadedImage = await uploadBlobToDriveResumable({
      accessToken,
      folderId: folder.folderId,
      filename: finalImageName,
      mimeType: imageMimeType,
      blob: imageBlob,
      existingFileId: existingImageId,
      onProgress: (pct) =>
        onProgress?.(`Uploading ${finalImageName} (${pct}%)...`, 70 + Math.round(pct * 0.30)),
    });
  }

  const isWav = finalAudioName.toLowerCase().endsWith('.wav');

  return {
    status: 'uploaded',
    record: {
      folderId: folder.folderId,
      folderPathResolved: folder.folderPathResolved,
      folderWebViewLink: folder.webViewLink,
      srtFileId: uploadedSrt.id,
      srtFilename: uploadedSrt.name,
      srtWebViewLink: uploadedSrt.webViewLink,
      ...(isWav
        ? {
            wavFileId: uploadedAudio.id,
            wavFilename: uploadedAudio.name,
            wavWebViewLink: uploadedAudio.webViewLink,
          }
        : {
            mp3FileId: uploadedAudio.id,
            mp3Filename: uploadedAudio.name,
            mp3WebViewLink: uploadedAudio.webViewLink,
          }),
      ...(uploadedImage
        ? {
            imageFileId: uploadedImage.id,
            imageFilename: uploadedImage.name,
            imageWebViewLink: uploadedImage.webViewLink,
          }
        : {}),
      uploadedAt: new Date().toISOString(),
      accountEmail,
    },
  };
}

// Keep alias for any external caller
export const uploadSrtAndMkvToDrive = uploadEpisodeBundleToDrive;

export interface DriveFolderEntry {
  id: string;
  name: string;
  webViewLink?: string;
  shared?: boolean;
  ownedByMe?: boolean;
}

/**
 * Lists folders inside the given parent folder (or Shared with Me root) for the Drive Folder Selector modal.
 */
export async function listDriveFolders(params: {
  accessToken: string;
  parentId: string;
  section?: 'my_drive' | 'shared_with_me';
  searchQuery?: string;
}): Promise<DriveFolderEntry[]> {
  const { accessToken, parentId, section = 'my_drive', searchQuery } = params;
  const clauses: string[] = [
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
  ];

  const trimmedSearch = searchQuery?.trim();
  if (section === 'shared_with_me' && parentId === 'root') {
    clauses.push(`sharedWithMe = true`);
  } else if (trimmedSearch && parentId === 'root') {
    // Allow searching folders across My Drive when typing a query at root
    clauses.push(`name contains '${escapeDriveQueryLiteral(trimmedSearch)}'`);
  } else {
    clauses.push(`'${escapeDriveQueryLiteral(parentId)}' in parents`);
    if (trimmedSearch) {
      clauses.push(`name contains '${escapeDriveQueryLiteral(trimmedSearch)}'`);
    }
  }

  if (section === 'shared_with_me' && parentId === 'root' && trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQueryLiteral(trimmedSearch)}'`);
  }

  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    clauses.join(' and ')
  )}&fields=files(id,name,webViewLink,shared,ownedByMe)&orderBy=name&pageSize=100&includeItemsFromAllDrives=true&supportsAllDrives=true`;

  const res = await driveJsonFetch<{ files?: DriveFolderEntry[] }>(
    url,
    accessToken
  );
  return res.files ?? [];
}

/**
 * Creates a new subfolder inside the specified Drive parent folder.
 */
export async function createDriveFolder(params: {
  accessToken: string;
  name: string;
  parentId: string;
}): Promise<DriveFolderEntry> {
  const { accessToken, name, parentId } = params;
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Folder name cannot be empty.');
  }

  return driveJsonFetch<DriveFolderEntry>(
    `https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink,shared,ownedByMe&supportsAllDrives=true`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: trimmed,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );
}

interface GooglePickerGlobal {
  gapi?: {
    load: (
      apiName: string,
      options: { callback: () => void; onerror?: () => void }
    ) => void;
  };
  google?: {
    picker?: {
      ViewId: { FOLDERS: string };
      Action: { PICKED: string; CANCEL: string };
      Feature?: { SUPPORT_DRIVES: string };
      DocsView: new (viewId: string) => {
        setIncludeFolders: (val: boolean) => unknown;
        setSelectFolderEnabled: (val: boolean) => unknown;
      };
      PickerBuilder: new () => {
        addView: (view: unknown) => unknown;
        setOAuthToken: (token: string) => unknown;
        setCallback: (cb: (data: GooglePickerCallbackData) => void) => unknown;
        setOrigin: (origin: string) => unknown;
        enableFeature?: (feature: string) => unknown;
        setTitle?: (title: string) => unknown;
        build: () => { setVisible: (visible: boolean) => void };
      };
    };
  };
}

interface GooglePickerCallbackData {
  action: string;
  docs?: Array<{ id: string; name: string }>;
}

let gapiScriptPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  const g = window as unknown as GooglePickerGlobal;
  if (g.google?.picker) {
    return Promise.resolve();
  }
  if (!gapiScriptPromise) {
    gapiScriptPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://apis.google.com/js/api.js"]'
      );
      const loadPickerModule = () => {
        const gapiObj = (window as unknown as GooglePickerGlobal).gapi;
        if (!gapiObj) {
          gapiScriptPromise = null;
          reject(new Error('Google Picker loader did not initialize.'));
          return;
        }
        gapiObj.load('picker', {
          callback: () => resolve(),
          onerror: () => {
            gapiScriptPromise = null;
            reject(new Error('Failed to load Google Picker module.'));
          },
        });
      };

      if (existing && (window as unknown as GooglePickerGlobal).gapi) {
        loadPickerModule();
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://apis.google.com/js/api.js';
      script.async = true;
      script.defer = true;
      script.onload = loadPickerModule;
      script.onerror = () => {
        gapiScriptPromise = null;
        reject(new Error('Could not load Google Picker script.'));
      };
      document.head.appendChild(script);
    });
  }
  return gapiScriptPromise;
}

/**
 * Opens the official Google Picker folder dialog (without developer key, per workspace_integration).
 * Selecting a folder also grants drive.file read/write permission to that folder.
 */
export async function openGoogleDriveFolderPicker(
  accessToken: string
): Promise<{ folderId: string; folderName: string } | null> {
  await loadGooglePickerApi();

  const g = window as unknown as GooglePickerGlobal;
  const pickerApi = g.google?.picker;
  if (!pickerApi) {
    throw new Error('Google Picker is unavailable in this browser context.');
  }

  const pickerOrigin =
    window.location.ancestorOrigins &&
    window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[
          window.location.ancestorOrigins.length - 1
        ]
      : window.location.origin;

  return new Promise((resolve) => {
    const view = new pickerApi.DocsView(pickerApi.ViewId.FOLDERS);
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(true);

    const builder = new pickerApi.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setTitle?.('Select Google Drive Save Folder');
    if (pickerApi.Feature?.SUPPORT_DRIVES && builder.enableFeature) {
      builder.enableFeature(pickerApi.Feature.SUPPORT_DRIVES);
    }
    builder.setCallback((data: GooglePickerCallbackData) => {
      if (data.action === pickerApi.Action.PICKED && data.docs && data.docs[0]) {
        resolve({
          folderId: data.docs[0].id,
          folderName: data.docs[0].name || 'Selected Drive Folder',
        });
      } else if (data.action === pickerApi.Action.CANCEL) {
        resolve(null);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
