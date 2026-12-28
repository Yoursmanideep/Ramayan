import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clearDriveCredentials, getDriveCredentials, saveDriveCredentials, type StoredDriveCredentials } from './db';
import type { DriveFolderMapping, DriveItemRef } from '../src/shared/types';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  md5Checksum?: string;
  webViewLink?: string;
}

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  attempts = 3,
  timeoutMs = 25_000
): Promise<Response> {
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    const reqInit: RequestInit = init.signal
      ? init
      : { ...init, signal: AbortSignal.timeout(timeoutMs) };
    try {
      const res = await fetch(url, reqInit);
      if (res.status === 429 || (res.status >= 500 && res.status <= 504)) {
        if (i < attempts - 1) {
          const jitter = Math.floor(Math.random() * 350);
          await new Promise((r) => setTimeout(r, 900 * 2 ** i + jitter));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        const jitter = Math.floor(Math.random() * 350);
        await new Promise((r) => setTimeout(r, 900 * 2 ** i + jitter));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Google network request failed.');
}

export function isDriveUnauthorizedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\(401\)|invalid authentication credentials|Invalid Credentials|UNAUTHENTICATED/i.test(msg);
}

export class DriveAuthManager {
  private sessionToken: { token: string; expiresAt: number; email?: string } | null = null;
  private cachedPersistentToken: { token: string; expiresAt: number; mode: 'service-account' | 'oauth-refresh' } | null = null;
  private invalidatedSessionTokens = new Set<string>();
  private lastValidatedToken: { token: string; checkedAt: number } | null = null;

  isTokenInvalidated(token: string): boolean {
    return this.invalidatedSessionTokens.has(token);
  }

  setSessionToken(token: string | null, email?: string) {
    if (token) {
      if (this.invalidatedSessionTokens.has(token)) {
        return;
      }
      const expiresAt = Date.now() + 55 * 60 * 1000;
      this.sessionToken = { token, expiresAt, email };
      const existing = getDriveCredentials();
      if (!existing || existing.type === 'oauth-session') {
        saveDriveCredentials({
          type: 'oauth-session',
          accessToken: token,
          expiresAt,
          email: email || (existing?.type === 'oauth-session' ? existing.email : undefined),
        });
      }
    } else {
      this.sessionToken = null;
    }
  }

  clearExpiredSessionToken(failedToken?: string) {
    if (failedToken) {
      this.invalidatedSessionTokens.add(failedToken);
      if (this.lastValidatedToken?.token === failedToken) {
        this.lastValidatedToken = null;
      }
    }
    if (!failedToken || this.sessionToken?.token === failedToken) {
      this.sessionToken = null;
    }
    const stored = getDriveCredentials();
    if (stored?.type === 'oauth-session' && (!failedToken || stored.accessToken === failedToken)) {
      clearDriveCredentials();
    }
  }

  async getValidatedAccessToken(forceCheck = false): Promise<string | null> {
    const token = await this.getAccessToken();
    if (!token) return null;

    const summary = this.getAuthSummary();
    if (summary.authMode === 'service-account' || summary.authMode === 'oauth-refresh') {
      return token;
    }

    if (
      !forceCheck &&
      this.lastValidatedToken?.token === token &&
      Date.now() - this.lastValidatedToken.checkedAt < 60_000
    ) {
      return token;
    }

    try {
      const checkRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (checkRes.ok) {
        this.lastValidatedToken = { token, checkedAt: Date.now() };
        return token;
      }
      if (checkRes.status === 401) {
        this.clearExpiredSessionToken(token);
        return null;
      }
    } catch {
      // Transient network hiccup — keep token
    }
    return token;
  }

  invalidatePersistentCache() {
    this.cachedPersistentToken = null;
  }

  getAuthSummary(): {
    authMode: 'service-account' | 'oauth-refresh' | 'session-token' | 'none';
    detail: string;
  } {
    const stored = getDriveCredentials();
    if (stored?.type === 'service-account') {
      return {
        authMode: 'service-account',
        detail: `Unattended Service Account (${stored.clientEmail})`,
      };
    }
    if (stored?.type === 'oauth-refresh') {
      return {
        authMode: 'oauth-refresh',
        detail: `Unattended OAuth Refresh Token${stored.email ? ` (${stored.email})` : ''}`,
      };
    }
    if (stored?.type === 'oauth-session' && stored.accessToken && Date.now() < stored.expiresAt) {
      return {
        authMode: 'session-token',
        detail: stored.email ? `${stored.email} (Active session)` : 'Google Drive Connected (Active session)',
      };
    }
    if (this.sessionToken && Date.now() < this.sessionToken.expiresAt) {
      return {
        authMode: 'session-token',
        detail: this.sessionToken.email
          ? `${this.sessionToken.email} (Active session)`
          : 'Google Drive Connected (Active session)',
      };
    }
    return {
      authMode: 'none',
      detail: 'No Drive authentication active. Click Drive icon to connect.',
    };
  }

  async getAccessToken(): Promise<string | null> {
    const stored = getDriveCredentials();
    if (stored) {
      if (stored.type === 'oauth-session') {
        if (stored.accessToken && Date.now() < stored.expiresAt) {
          return stored.accessToken;
        }
        return null;
      }
      if (this.cachedPersistentToken && Date.now() < this.cachedPersistentToken.expiresAt - 60_000) {
        return this.cachedPersistentToken.token;
      }
      const fresh = await this.mintTokenFromStored(stored);
      this.cachedPersistentToken = fresh;
      return fresh.token;
    }

    if (this.sessionToken && Date.now() < this.sessionToken.expiresAt) {
      return this.sessionToken.token;
    }
    this.sessionToken = null;
    return null;
  }

  private async mintTokenFromStored(creds: StoredDriveCredentials): Promise<{
    token: string;
    expiresAt: number;
    mode: 'service-account' | 'oauth-refresh';
  }> {
    if (creds.type === 'service-account') {
      const iat = Math.floor(Date.now() / 1000);
      const exp = iat + 3600;
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          iss: creds.clientEmail,
          scope: 'https://www.googleapis.com/auth/drive',
          aud: creds.tokenUri || 'https://oauth2.googleapis.com/token',
          iat,
          exp,
        })
      ).toString('base64url');
      const signingInput = `${header}.${payload}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(signingInput);
      const sig = signer.sign(creds.privateKey).toString('base64url');
      const assertion = `${signingInput}.${sig}`;

      const res = await fetch(creds.tokenUri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Service account token exchange failed (${res.status}): ${text.slice(0, 200)}`);
      }
      const data = (await res.json()) as { access_token: string; expires_in?: number };
      return {
        token: data.access_token,
        expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
        mode: 'service-account',
      };
    }

    if (creds.type !== 'oauth-refresh') {
      throw new Error('Cannot mint refresh token from non-refresh Drive credential.');
    }

    // OAuth2 refresh token
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OAuth refresh token exchange failed (${res.status}): ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as { access_token: string; expires_in?: number };
    return {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      mode: 'oauth-refresh',
    };
  }
}

export async function listDriveFolderChildren(
  accessToken: string,
  folderId: string
): Promise<DriveFileItem[]> {
  const items: DriveFileItem[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,webViewLink)',
      orderBy: 'folder,name',
      pageSize: '200',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const res = await fetchWithRetry(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Google Drive list error (${res.status}): ${text.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      nextPageToken?: string;
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        size?: string;
        modifiedTime?: string;
        md5Checksum?: string;
        webViewLink?: string;
      }>;
    };
    for (const f of data.files ?? []) {
      items.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        size: Number(f.size ?? 0),
        modifiedTime: f.modifiedTime ?? new Date().toISOString(),
        md5Checksum: f.md5Checksum,
        webViewLink: f.webViewLink,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return items;
}

function findFolderByName(items: DriveFileItem[], targetName: string): DriveItemRef | null {
  const lower = targetName.toLowerCase();
  const match = items.find(
    (item) => item.mimeType === DRIVE_FOLDER_MIME && item.name.trim().toLowerCase() === lower
  );
  if (!match) return null;
  return {
    id: match.id,
    name: match.name,
    mimeType: match.mimeType,
    webViewLink: match.webViewLink,
  };
}

export async function autoDiscoverVideoAutomationFolders(
  accessToken: string,
  rootFolder: DriveItemRef,
  existing: DriveFolderMapping
): Promise<{ mapping: DriveFolderMapping; warnings: string[] }> {
  const warnings: string[] = [];
  const rootChildren = await listDriveFolderChildren(accessToken, rootFolder.id);

  const staticFolder = findFolderByName(rootChildren, 'STATIC');
  const layerFolder = findFolderByName(rootChildren, 'LAYER');
  const incomingFolder = findFolderByName(rootChildren, 'INCOMING');
  const completedFolder = findFolderByName(rootChildren, 'COMPLETED');
  let archiveFolder =
    findFolderByName(rootChildren, 'ARCHIVED') ?? findFolderByName(rootChildren, 'ARCHIVE');
  let imagesFolder = findFolderByName(rootChildren, 'IMAGES');

  if (!archiveFolder) {
    try {
      const created = await findOrCreateDriveSubfolder(accessToken, rootFolder.id, 'ARCHIVED');
      archiveFolder = {
        id: created.id,
        name: created.name,
        mimeType: created.mimeType,
        webViewLink: created.webViewLink,
      };
    } catch {
      warnings.push('Could not auto-create ARCHIVED folder inside VIDEO_AUTOMATION.');
    }
  }

  if (!imagesFolder) {
    try {
      const created = await findOrCreateDriveSubfolder(accessToken, rootFolder.id, 'IMAGES');
      imagesFolder = {
        id: created.id,
        name: created.name,
        mimeType: created.mimeType,
        webViewLink: created.webViewLink,
      };
    } catch {
      warnings.push('Could not auto-create IMAGES folder inside VIDEO_AUTOMATION.');
    }
  }

  let introFolder: DriveItemRef | null = null;
  let outroFolder: DriveItemRef | null = null;

  if (staticFolder) {
    const staticChildren = await listDriveFolderChildren(accessToken, staticFolder.id);
    introFolder = findFolderByName(staticChildren, 'intro');
    outroFolder = findFolderByName(staticChildren, 'outro');
    if (!introFolder) warnings.push('Subfolder STATIC/intro not found.');
    if (!outroFolder) warnings.push('Subfolder STATIC/outro not found.');
  } else {
    warnings.push('Subfolder STATIC not found inside main folder.');
  }

  if (!layerFolder) warnings.push('Subfolder LAYER not found inside main folder.');
  if (!incomingFolder) warnings.push('Subfolder INCOMING not found inside main folder.');
  if (!completedFolder) warnings.push('Subfolder COMPLETED not found inside main folder.');

  return {
    mapping: {
      ...existing,
      mainFolder: rootFolder,
      staticFolder: staticFolder ?? existing.staticFolder,
      introFolder: introFolder ?? existing.introFolder,
      outroFolder: outroFolder ?? existing.outroFolder,
      layerFolder: layerFolder ?? existing.layerFolder,
      inputFolder: incomingFolder ?? existing.inputFolder,
      completedFolder: completedFolder ?? existing.completedFolder,
      archiveFolder: archiveFolder ?? existing.archiveFolder,
      imagesFolder: imagesFolder ?? existing.imagesFolder ?? null,
    },
    warnings,
  };
}

export async function moveDriveItemToFolder(
  accessToken: string,
  itemId: string,
  newParentId: string,
  previousParentId?: string
): Promise<void> {
  const params = new URLSearchParams({
    addParents: newParentId,
    supportsAllDrives: 'true',
    fields: 'id,name,parents',
  });
  if (previousParentId) {
    params.set('removeParents', previousParentId);
  }
  const res = await fetchWithRetry(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to move folder to archive (${res.status}): ${errText.slice(0, 200)}`);
  }
}

export async function downloadDriveFileToDisk(
  accessToken: string,
  fileId: string,
  destPath: PathLike | string
): Promise<number> {
  const outPath = String(destPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.part`;

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    let res: Response;
    try {
      res = await fetchWithRetry(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: controller.signal,
        }
      );
    } catch (err) {
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw err;
    }

    if (!res.ok || !res.body) {
      const err = new Error(`Google Drive download failed (${res.status}) for file ${fileId}`);
      if (res.status >= 500 && attempt < 3) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw err;
    }

    const fileStream = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('Drive download stream stalled (60s idle timeout).')), 60_000);
    };

    try {
      resetTimer();
      while (true) {
        const { done, value } = await reader.read();
        resetTimer();
        if (done) break;
        if (value) {
          await new Promise<void>((resolve, reject) => {
            fileStream.write(value, (err) => (err ? reject(err) : resolve()));
          });
        }
      }
      if (timer) clearTimeout(timer);
      await new Promise<void>((resolve, reject) => {
        fileStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      const stat = fs.statSync(tmpPath);
      if (stat.size <= 0) {
        fs.rmSync(tmpPath, { force: true });
        throw new Error(`Downloaded file ${path.basename(outPath)} is empty (0 bytes).`);
      }
      fs.renameSync(tmpPath, outPath);
      return stat.size;
    } catch (err) {
      if (timer) clearTimeout(timer);
      fileStream.destroy();
      fs.rmSync(tmpPath, { force: true });
      lastErr = err;
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Google Drive download failed.');
}

type PathLike = string;

export async function uploadFileToDriveResumable(
  accessToken: string,
  folderId: string,
  filePath: string,
  fileName: string,
  mimeType: string
): Promise<{ id: string; name: string; size?: string; webViewLink?: string }> {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new Error(`Cannot upload missing or empty file: ${filePath}`);
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      // 1. Initiate resumable upload session
      const initRes = await fetchWithRetry(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,webViewLink&supportsAllDrives=true',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': mimeType,
            'X-Upload-Content-Length': String(stat.size),
          },
          body: JSON.stringify({ name: fileName, parents: [folderId] }),
        },
        3,
        30_000
      );
      if (!initRes.ok) {
        const errText = await initRes.text();
        throw new Error(`Failed to initiate Drive upload (${initRes.status}): ${errText.slice(0, 200)}`);
      }

      const uploadUrl = initRes.headers.get('location');
      if (!uploadUrl) {
        throw new Error('Google Drive resumable upload did not return a Location header.');
      }

      // 2. Stream file bytes to resumable session URL with socket timeout
      const stream = fs.createReadStream(filePath);
      const uploadRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(stat.size),
          'Content-Type': mimeType,
        },
        // @ts-expect-error Node fetch supports duplex streams
        duplex: 'half',
        body: stream as unknown as BodyInit,
        signal: AbortSignal.timeout(300_000),
      });

      if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        const err = new Error(`Google Drive upload failed (${uploadRes.status}): ${errText.slice(0, 200)}`);
        if ((uploadRes.status >= 500 || uploadRes.status === 429) && attempt < 2) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        throw err;
      }

      const uploaded = (await uploadRes.json()) as {
        id: string;
        name: string;
        size?: string;
        webViewLink?: string;
      };
      return uploaded;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Google Drive upload failed.');
}

export async function updateDriveFileContent(
  accessToken: string,
  fileId: string,
  filePath: string,
  mimeType: string
): Promise<{ id: string; name: string; webViewLink?: string }> {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new Error(`Cannot update missing or empty file: ${filePath}`);
  }
  const stream = fs.createReadStream(filePath);
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,webViewLink&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Length': String(stat.size),
        'Content-Type': mimeType,
      },
      // @ts-expect-error Node fetch supports duplex streams
      duplex: 'half',
      body: stream as unknown as BodyInit,
      signal: AbortSignal.timeout(60_000),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive update failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return (await res.json()) as { id: string; name: string; webViewLink?: string };
}

export async function trashDriveItem(accessToken: string, itemId: string): Promise<void> {
  await fetchWithRetry(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    }
  ).catch(() => {});
}

export async function findOrCreateDriveSubfolder(
  accessToken: string,
  parentFolderId: string,
  folderName: string
): Promise<DriveFileItem> {
  const existingChildren = await listDriveFolderChildren(accessToken, parentFolderId);
  const existing = existingChildren.find(
    (item) =>
      item.mimeType === 'application/vnd.google-apps.folder' &&
      item.name.trim().toLowerCase() === folderName.trim().toLowerCase()
  );
  if (existing) {
    return existing;
  }

  const createRes = await fetchWithRetry(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: folderName.trim(),
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId],
      }),
    }
  );
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Failed to create Drive folder "${folderName}" (${createRes.status}): ${errText.slice(0, 200)}`);
  }
  return (await createRes.json()) as DriveFileItem;
}
