import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import {
  CachedPlaylist,
  getOAuthTokens,
  getSettings,
  replacePlaylistsCache,
  saveOAuthTokens,
  updateSettings,
} from './db';
import { DriveAuthManager, downloadDriveFileToDisk, fetchWithRetry } from '../driveClient';
import { getAppSecret, saveDriveCredentials, setAppSecret } from '../db';
import { VideoQueueItem, buildYouTubeUploadResource } from '../../src/lib/ramayanam';

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export const DRIVE_OAUTH_SCOPES = ['https://www.googleapis.com/auth/drive'];

export type OAuthPurpose = 'youtube' | 'drive';

const pendingStates = new Map<
  string,
  { redirectUri: string; purpose: OAuthPurpose; createdAt: number }
>();

function getGoogleClientCreds(): { clientId: string; clientSecret: string } {
  const clientId = (process.env.GOOGLE_CLIENT_ID || getAppSecret('GOOGLE_CLIENT_ID') || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || getAppSecret('GOOGLE_CLIENT_SECRET') || '').trim();
  return { clientId, clientSecret };
}

export function isOAuthConfigured(): boolean {
  const { clientId, clientSecret } = getGoogleClientCreds();
  return Boolean(clientId && clientSecret);
}

export function getAppBaseUrl(requestOrigin?: string): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    return requestOrigin.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function createGoogleOAuthUrl(
  requestOrigin?: string,
  purpose: OAuthPurpose = 'youtube'
): { url: string; redirectUri: string; purpose: OAuthPurpose } {
  const { clientId, clientSecret } = getGoogleClientCreds();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Google OAuth credentials (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET) are not configured yet. Enter them in the Dashboard Connection dialog for permanent non-expiring Drive + YouTube login.'
    );
  }

  const baseUrl = getAppBaseUrl(requestOrigin);
  const redirectUri = `${baseUrl}/auth/youtube/callback`;
  const state = crypto.randomBytes(24).toString('hex');

  // Prune stale states (> 15 mins)
  const cutoff = Date.now() - 15 * 60_000;
  for (const [k, v] of pendingStates.entries()) {
    if (v.createdAt < cutoff) pendingStates.delete(k);
  }
  pendingStates.set(state, { redirectUri, purpose, createdAt: Date.now() });

  // Google forbids combining YouTube & Drive scopes in one consent screen, and
  // include_granted_scopes=true pulls prior Drive/YouTube grants together -> Error 400.
  const scopes = purpose === 'drive' ? DRIVE_OAUTH_SCOPES : YOUTUBE_SCOPES;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent select_account',
    include_granted_scopes: 'false',
    state,
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    redirectUri,
    purpose,
  };
}

export type OAuthCallbackResult =
  | {
      purpose: 'youtube';
      channel: {
        id: string;
        title: string;
        thumbnail: string;
        subscriberCount: string;
      };
    }
  | {
      purpose: 'drive';
      email: string;
    };

export async function handleOAuthCallback(
  code: string,
  state: string,
  fallbackOrigin?: string
): Promise<OAuthCallbackResult> {
  const stateEntry = pendingStates.get(state);
  if (!stateEntry) {
    throw new Error('Invalid or expired OAuth state parameter. Please start the Google connection again.');
  }
  pendingStates.delete(state);
  const purpose: OAuthPurpose = stateEntry.purpose || 'youtube';

  const { clientId, clientSecret } = getGoogleClientCreds();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth client credentials are missing on the server.');
  }

  const redirectUri = stateEntry.redirectUri || `${getAppBaseUrl(fallbackOrigin)}/auth/youtube/callback`;

  const tokenRes = await fetchWithRetry('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  }, 3, 25_000);

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      `Google OAuth token exchange failed: ${tokenData.error_description || tokenData.error || tokenRes.statusText}`
    );
  }

  if (purpose === 'drive') {
    let email = 'Permanent Drive OAuth';
    try {
      const aboutRes = await fetchWithRetry(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
        { headers: { Authorization: `Bearer ${tokenData.access_token}` } },
        3,
        20_000
      );
      if (aboutRes.ok) {
        const about = (await aboutRes.json()) as {
          user?: { emailAddress?: string; displayName?: string };
        };
        email = about.user?.emailAddress || about.user?.displayName || email;
      }
    } catch {
      // Non-fatal Drive profile lookup
    }

    const existingDriveRefresh = getAppSecret('DRIVE_CREDENTIALS_JSON');
    let fallbackRefresh = '';
    if (existingDriveRefresh) {
      try {
        const parsed = JSON.parse(existingDriveRefresh) as {
          type?: string;
          refreshToken?: string;
        };
        if (parsed.type === 'oauth-refresh' && parsed.refreshToken) {
          fallbackRefresh = parsed.refreshToken;
        }
      } catch {
        // Ignore parse failure
      }
    }
    const effectiveDriveRefresh = tokenData.refresh_token || fallbackRefresh;
    if (!effectiveDriveRefresh) {
      throw new Error(
        'Google did not return a Drive Refresh Token. Revoke prior access in your Google Account security permissions and reconnect.'
      );
    }

    saveDriveCredentials({
      type: 'oauth-refresh',
      clientId,
      clientSecret,
      refreshToken: effectiveDriveRefresh,
      email,
    });

    return { purpose: 'drive', email };
  }

  const expiryDate = Date.now() + Number(tokenData.expires_in || 3600) * 1000;
  const channel = await fetchConnectedChannel(tokenData.access_token);
  const existing = getOAuthTokens();
  const effectiveRefresh = tokenData.refresh_token || existing?.refreshToken || '';

  saveOAuthTokens({
    accessToken: tokenData.access_token,
    refreshToken: effectiveRefresh,
    expiryDate,
    scope: tokenData.scope || YOUTUBE_SCOPES.join(' '),
    channelId: channel.id,
    channelTitle: channel.title,
    channelThumbnail: channel.thumbnail,
    subscriberCount: channel.subscriberCount,
    connectedAt: new Date().toISOString(),
  });

  // Update saved channel defaults & sync real playlists
  const settings = getSettings();
  updateSettings({
    channelId: channel.id,
    channelTitle: channel.title,
  });

  try {
    const playlists = await syncYouTubePlaylists();
    if (!settings.defaultPlaylistId) {
      const target = playlists.find(
        (p) => p.title.trim().toLowerCase() === settings.defaultPlaylistTitle.trim().toLowerCase()
      );
      if (target) {
        updateSettings({
          defaultPlaylistId: target.id,
          defaultPlaylistTitle: target.title,
        });
      }
    }
  } catch {
    // Playlists sync error shouldn't block OAuth completion
  }

  return { purpose: 'youtube', channel };
}

export async function connectWithPermanentRefreshToken(params: {
  clientId?: string;
  clientSecret?: string;
  refreshToken: string;
}) {
  const existingCreds = getGoogleClientCreds();
  const clientId = (params.clientId || existingCreds.clientId).trim();
  const clientSecret = (params.clientSecret || existingCreds.clientSecret).trim();
  const refreshToken = params.refreshToken.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Client ID, Client Secret, and Refresh Token are all required.');
  }

  const tokenRes = await fetchWithRetry('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  }, 3, 25_000);
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      `Refresh token validation failed (${tokenData.error || tokenRes.status}): ${tokenData.error_description || 'Check Client ID, Secret & Refresh Token.'}`
    );
  }

  setAppSecret('GOOGLE_CLIENT_ID', clientId);
  setAppSecret('GOOGLE_CLIENT_SECRET', clientSecret);
  process.env.GOOGLE_CLIENT_ID = clientId;
  process.env.GOOGLE_CLIENT_SECRET = clientSecret;

  const channel = await fetchConnectedChannel(tokenData.access_token);
  saveOAuthTokens({
    accessToken: tokenData.access_token,
    refreshToken,
    expiryDate: Date.now() + Number(tokenData.expires_in || 3600) * 1000,
    scope: tokenData.scope || YOUTUBE_SCOPES.join(' '),
    channelId: channel.id,
    channelTitle: channel.title,
    channelThumbnail: channel.thumbnail,
    subscriberCount: channel.subscriberCount,
    connectedAt: new Date().toISOString(),
  });

  // Also test/enable Drive refresh token if Drive scope was included
  if ((tokenData.scope || '').includes('drive')) {
    saveDriveCredentials({
      type: 'oauth-refresh',
      clientId,
      clientSecret,
      refreshToken,
      email: channel.title || 'Permanent Google OAuth',
    });
  }

  updateSettings({ channelId: channel.id, channelTitle: channel.title });
  let playlists: CachedPlaylist[] = [];
  try {
    playlists = await syncYouTubePlaylists();
  } catch {
    // Non-fatal
  }
  return { channel, playlists, driveLinked: (tokenData.scope || '').includes('drive') };
}

export async function connectYouTubeWithBearerToken(accessToken: string) {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    throw new Error('Missing Google OAuth access token.');
  }

  const channel = await fetchConnectedChannel(cleanToken);
  const expiryDate = Date.now() + 55 * 60_000;

  saveOAuthTokens({
    accessToken: cleanToken,
    refreshToken: '',
    expiryDate,
    scope: YOUTUBE_SCOPES.join(' '),
    channelId: channel.id,
    channelTitle: channel.title,
    channelThumbnail: channel.thumbnail,
    subscriberCount: channel.subscriberCount,
    connectedAt: new Date().toISOString(),
  });

  const settings = getSettings();
  updateSettings({
    channelId: channel.id,
    channelTitle: channel.title,
  });

  let playlists: CachedPlaylist[] = [];
  try {
    playlists = await syncYouTubePlaylists();
    if (!settings.defaultPlaylistId) {
      const target = playlists.find(
        (p) => p.title.trim().toLowerCase() === settings.defaultPlaylistTitle.trim().toLowerCase()
      );
      if (target) {
        updateSettings({
          defaultPlaylistId: target.id,
          defaultPlaylistTitle: target.title,
        });
      }
    }
  } catch {
    // Playlists sync error shouldn't block channel connection
  }

  return { channel, playlists };
}

async function fetchConnectedChannel(accessToken: string): Promise<{
  id: string;
  title: string;
  thumbnail: string;
  subscriberCount: string;
}> {
  const res = await fetchWithRetry(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    4,
    25_000
  );
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
      statistics?: { subscriberCount?: string };
    }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(data.error?.message || `YouTube channels.list failed (${res.status})`);
  }

  const ch = data.items?.[0];
  if (!ch) {
    throw new Error('No YouTube channel found for the signed-in Google account.');
  }

  return {
    id: ch.id,
    title: ch.snippet?.title || 'Connected YouTube Channel',
    thumbnail: ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url || '',
    subscriberCount: ch.statistics?.subscriberCount || '0',
  };
}

export async function getValidYouTubeAccessToken(): Promise<string> {
  const tokens = getOAuthTokens();
  if (!tokens) {
    throw new Error('YouTube channel is not connected. Authorize your YouTube account first.');
  }

  // Refresh if expired or within 2 minutes of expiry
  if (tokens.expiryDate > Date.now() + 120_000) {
    return tokens.accessToken;
  }

  if (!tokens.refreshToken) {
    throw new Error(
      'YouTube access token expired and no refresh token is stored. Please reconnect your YouTube channel.'
    );
  }

  const { clientId, clientSecret } = getGoogleClientCreds();
  if (!clientId || !clientSecret) {
    throw new Error('Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET to refresh YouTube token.');
  }

  const res = await fetchWithRetry(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
      }),
    },
    4,
    25_000
  );

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(
      `Failed to refresh YouTube OAuth token (${data.error || res.status}): ${data.error_description || 'Reconnect YouTube channel.'}`
    );
  }

  let resolvedChannel: {
    id: string;
    title: string;
    thumbnail: string;
    subscriberCount: string;
  } | null = null;
  if (!tokens.channelId) {
    try {
      resolvedChannel = await fetchConnectedChannel(data.access_token);
    } catch {
      // Non-fatal
    }
  }

  saveOAuthTokens({
    ...tokens,
    accessToken: data.access_token,
    expiryDate: Date.now() + Number(data.expires_in || 3600) * 1000,
    scope: data.scope || tokens.scope,
    ...(resolvedChannel
      ? {
          channelId: resolvedChannel.id,
          channelTitle: resolvedChannel.title,
          channelThumbnail: resolvedChannel.thumbnail,
          subscriberCount: resolvedChannel.subscriberCount,
        }
      : {}),
  });

  if (resolvedChannel) {
    updateSettings({ channelId: resolvedChannel.id, channelTitle: resolvedChannel.title });
  }

  return data.access_token;
}

export async function syncYouTubePlaylists(): Promise<CachedPlaylist[]> {
  const accessToken = await getValidYouTubeAccessToken();
  const playlists: CachedPlaylist[] = [];
  let pageToken = '';
  const syncedAt = new Date().toISOString();

  do {
    const url = new URL('https://www.googleapis.com/youtube/v3/playlists');
    url.searchParams.set('part', 'snippet,contentDetails,status');
    url.searchParams.set('mine', 'true');
    url.searchParams.set('maxResults', '50');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetchWithRetry(
      url.toString(),
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      4,
      25_000
    );
    const data = (await res.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          description?: string;
          thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
        };
        contentDetails?: { itemCount?: number };
        status?: { privacyStatus?: string };
      }>;
      nextPageToken?: string;
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    };

    if (!res.ok) {
      const reason = data.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded') {
        throw new Error('YouTube Data API v3 daily quota exceeded while listing playlists.');
      }
      throw new Error(data.error?.message || `YouTube playlists.list failed (${res.status})`);
    }

    for (const item of data.items || []) {
      playlists.push({
        id: item.id,
        title: item.snippet?.title || 'Untitled Playlist',
        description: item.snippet?.description || '',
        itemCount: item.contentDetails?.itemCount || 0,
        privacyStatus: item.status?.privacyStatus || 'public',
        thumbnailUrl:
          item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || '',
        syncedAt,
      });
    }

    pageToken = data.nextPageToken || '';
  } while (pageToken);

  replacePlaylistsCache(playlists);
  return playlists;
}

function describeHttpError(err: unknown): string {
  if (!(err instanceof Error)) return String(err ?? 'Unknown network error');
  const anyErr = err as Error & { code?: string; cause?: { code?: string; message?: string } };
  const causePart = anyErr.cause?.code || anyErr.cause?.message || anyErr.code;
  return causePart && !anyErr.message.includes(causePart)
    ? `${anyErr.message} (${causePart})`
    : anyErr.message;
}

interface HttpsSimpleResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
}

/**
 * Direct TLS request using `node:https` with `agent: false` (no stale keep-alive
 * reuse) and an idle socket timeout so large resumable chunk PUTs do not hang or
 * trip Node undici socket-reuse errors.
 */
function httpsRequest(
  targetUrl: string,
  options: {
    method: 'POST' | 'PUT';
    headers: Record<string, string>;
    body?: Buffer | string;
    timeoutMs?: number;
  }
): Promise<HttpsSimpleResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const req = https.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method,
        agent: false,
        headers: {
          ...options.headers,
          Connection: 'close',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') headers[k.toLowerCase()] = v;
            else if (Array.isArray(v) && v.length > 0) headers[k.toLowerCase()] = v.join(', ');
          }
          resolve({
            status: res.statusCode || 0,
            headers,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => reject(err));
      }
    );

    req.setTimeout(options.timeoutMs ?? 90_000, () => {
      req.destroy(new Error(`HTTPS ${options.method} socket idle timeout after ${(options.timeoutMs ?? 90_000) / 1000}s`));
    });
    req.on('error', (err) => reject(err));

    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

export async function uploadVideoToYouTubeResumable(
  item: VideoQueueItem,
  requirePublishApproval: boolean,
  onProgress: (percent: number) => void,
  driveAuth?: DriveAuthManager
): Promise<{ youtubeVideoId: string; youtubeUrl: string }> {
  if (item.youtubeVideoId) {
    return {
      youtubeVideoId: item.youtubeVideoId,
      youtubeUrl: item.youtubeUrl || `https://www.youtube.com/watch?v=${item.youtubeVideoId}`,
    };
  }

  let localUploadPath = item.filePath && fs.existsSync(item.filePath) ? item.filePath : '';
  let transientDrivePath = '';

  if (!localUploadPath && item.driveFileId) {
    if (!driveAuth) {
      throw new Error('Google Drive authentication is required to stream the video from Drive COMPLETED/.');
    }
    const driveToken = await driveAuth.getAccessToken();
    if (!driveToken) {
      throw new Error('Google Drive is disconnected. Connect Google Drive in the header to upload Drive videos.');
    }
    const tmpDir = path.resolve(process.cwd(), 'data', 'youtube_tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const safeName = item.originalFilename.replace(/[^a-zA-Z0-9._-]+/g, '_') || `${item.id}.mp4`;
    transientDrivePath = path.join(tmpDir, `${item.id}_${safeName}`);
    onProgress(5);
    console.log(`[YouTubeUpload] Downloading ${item.originalFilename} from Drive (${item.driveFileId})...`);
    const dlStart = Date.now();
    try {
      const dlBytes = await downloadDriveFileToDisk(driveToken, item.driveFileId, transientDrivePath);
      console.log(
        `[YouTubeUpload] Downloaded ${(dlBytes / (1024 * 1024)).toFixed(1)} MB in ${((Date.now() - dlStart) / 1000).toFixed(1)}s.`
      );
    } catch (dlErr) {
      throw new Error(`Drive download before YouTube upload failed: ${describeHttpError(dlErr)}`);
    }
    localUploadPath = transientDrivePath;
  }

  if (!localUploadPath || !fs.existsSync(localUploadPath)) {
    throw new Error(`Video source is missing both in Google Drive and local disk (${item.originalFilename}).`);
  }

  try {
    const stat = fs.statSync(localUploadPath);
    const totalBytes = stat.size;
    if (totalBytes <= 0) {
      throw new Error('Video file is empty (0 bytes).');
    }

    const accessToken = await getValidYouTubeAccessToken();
    const resource = buildYouTubeUploadResource({
      title: item.title,
      description: item.description,
      tags: item.tags,
      madeForKids: item.madeForKids,
      publishAtUtc: item.publishAtUtc,
      requirePublishApproval,
      approvedForPublish: item.approvedForPublish,
    });
    const resourceBody = Buffer.from(JSON.stringify(resource), 'utf8');

    // Step 1: Initiate YouTube Resumable Upload session
    let initRes: HttpsSimpleResponse | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        initRes = await httpsRequest(
          'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json; charset=UTF-8',
              'Content-Length': String(resourceBody.length),
              'X-Upload-Content-Length': String(totalBytes),
              'X-Upload-Content-Type': item.mimeType || 'video/mp4',
            },
            body: resourceBody,
            timeoutMs: 45_000,
          }
        );
        if (initRes.status >= 500 && initRes.status < 600 && attempt < 3) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          continue;
        }
        break;
      } catch (netErr) {
        if (attempt === 3) {
          throw new Error(`YouTube init failed: ${describeHttpError(netErr)}`);
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    if (!initRes) {
      throw new Error('YouTube resumable upload initialization received no response.');
    }

    if (initRes.status < 200 || initRes.status >= 300) {
      if (initRes.bodyText.includes('quotaExceeded')) {
        throw new Error('YouTube Data API v3 upload quota exceeded. Retry after quota reset.');
      }
      throw new Error(`YouTube resumable upload initialization failed (${initRes.status}): ${initRes.bodyText}`);
    }

    const uploadSessionUrl = initRes.headers['location'];
    if (!uploadSessionUrl) {
      throw new Error('YouTube did not return a resumable upload session Location header.');
    }
    console.log(
      `[YouTubeUpload] Initialized resumable upload session (${(totalBytes / (1024 * 1024)).toFixed(1)} MB total).`
    );

    // Step 2: Upload in 8 MB chunks via fresh TLS connections + resume probing
    const chunkSize = 8 * 1024 * 1024;
    const fd = fs.openSync(localUploadPath, 'r');

    try {
      let offset = 0;
      let chunkNumber = 0;
      while (offset < totalBytes) {
        chunkNumber += 1;
        const end = Math.min(offset + chunkSize, totalBytes);
        const length = end - offset;
        const buffer = Buffer.alloc(length);
        fs.readSync(fd, buffer, 0, length, offset);

        let putRes: HttpsSimpleResponse | null = null;
        for (let chunkAttempt = 1; chunkAttempt <= 5; chunkAttempt++) {
          try {
            putRes = await httpsRequest(uploadSessionUrl, {
              method: 'PUT',
              headers: {
                'Content-Length': String(length),
                'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
                'Content-Type': item.mimeType || 'video/mp4',
              },
              body: buffer,
              timeoutMs: 90_000,
            });
            if (putRes.status >= 500 && putRes.status < 600 && chunkAttempt < 5) {
              console.warn(`[YouTubeUpload] Chunk ${chunkNumber} HTTP ${putRes.status}; retrying...`);
              await new Promise((r) => setTimeout(r, 2000 * chunkAttempt));
              continue;
            }
            break;
          } catch (chunkNetErr) {
            console.warn(
              `[YouTubeUpload] Chunk ${chunkNumber} attempt ${chunkAttempt}/5 error: ${describeHttpError(chunkNetErr)}`
            );
            try {
              const probeRes = await httpsRequest(uploadSessionUrl, {
                method: 'PUT',
                headers: {
                  'Content-Length': '0',
                  'Content-Range': `bytes */${totalBytes}`,
                },
                timeoutMs: 30_000,
              });
              if (probeRes.status === 308) {
                const rHdr = probeRes.headers['range'];
                const m = rHdr?.match(/bytes=0-(\d+)/);
                if (m) {
                  offset = Number(m[1]) + 1;
                }
              } else if (probeRes.status === 200 || probeRes.status === 201) {
                putRes = probeRes;
                break;
              }
            } catch {
              // Ignore probe failure and retry backoff
            }
            if (chunkAttempt === 5) {
              throw new Error(`YouTube chunk ${chunkNumber} failed after 5 attempts: ${describeHttpError(chunkNetErr)}`);
            }
            await new Promise((r) => setTimeout(r, 2000 * chunkAttempt));
          }
        }
        if (!putRes) {
          throw new Error('YouTube chunk PUT received no response.');
        }

        if (putRes.status === 308) {
          const rangeHeader = putRes.headers['range'];
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=0-(\d+)/);
            if (match) {
              offset = Number(match[1]) + 1;
            } else {
              offset = end;
            }
          } else {
            offset = end;
          }
          const pct = Math.min(99, Math.max(10, Math.round((offset / totalBytes) * 100)));
          if (chunkNumber % 4 === 0 || offset >= totalBytes) {
            console.log(`[YouTubeUpload] Progress ${pct}% (${(offset / (1024 * 1024)).toFixed(1)}/${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`);
          }
          onProgress(pct);
          continue;
        }

        if (putRes.status === 200 || putRes.status === 201) {
          const uploaded = JSON.parse(putRes.bodyText || '{}') as { id?: string };
          if (!uploaded.id) {
            throw new Error('YouTube upload completed without returning a video ID.');
          }
          console.log(`[YouTubeUpload] Uploaded cleanly -> https://www.youtube.com/watch?v=${uploaded.id}`);
          onProgress(100);
          return {
            youtubeVideoId: uploaded.id,
            youtubeUrl: `https://www.youtube.com/watch?v=${uploaded.id}`,
          };
        }

        throw new Error(`YouTube chunk upload failed (${putRes.status}): ${putRes.bodyText}`);
      }
    } finally {
      fs.closeSync(fd);
    }

    throw new Error('Upload loop exited unexpectedly without confirmation from YouTube.');
  } finally {
    if (transientDrivePath && fs.existsSync(transientDrivePath)) {
      try {
        fs.unlinkSync(transientDrivePath);
      } catch {
        // Ignore temp file cleanup error
      }
    }
  }
}

export async function verifyYouTubeVideo(youtubeVideoId: string): Promise<{
  exists: boolean;
  privacyStatus: string;
  publishAt: string | null;
  processingStatus: string;
  title: string;
}> {
  const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,status,processingDetails&id=${encodeURIComponent(youtubeVideoId)}`;
  for (let checkAttempt = 1; checkAttempt <= 3; checkAttempt++) {
    const accessToken = await getValidYouTubeAccessToken();
    const res = await fetchWithRetry(
      url,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      4,
      25_000
    );
    const data = (await res.json()) as {
      items?: Array<{
        id: string;
        snippet?: { title?: string };
        status?: { privacyStatus?: string; publishAt?: string };
        processingDetails?: { processingStatus?: string };
      }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(data.error?.message || `YouTube videos.list failed (${res.status})`);
    }

    const vid = data.items?.[0];
    if (vid) {
      return {
        exists: true,
        privacyStatus: vid.status?.privacyStatus || 'private',
        publishAt: vid.status?.publishAt || null,
        processingStatus: vid.processingDetails?.processingStatus || 'processing',
        title: vid.snippet?.title || '',
      };
    }

    if (checkAttempt < 3) {
      await new Promise((r) => setTimeout(r, 2500));
    }
  }

  return {
    exists: false,
    privacyStatus: '',
    publishAt: null,
    processingStatus: '',
    title: '',
  };
}

export async function updateYouTubeVideo(params: {
  youtubeVideoId: string;
  title: string;
  description: string;
  tags: string[];
  madeForKids: boolean;
  privacyStatus: 'private' | 'public' | 'unlisted';
  publishAtUtc?: string;
}): Promise<void> {
  const accessToken = await getValidYouTubeAccessToken();
  const res = await fetchWithRetry(
    'https://www.googleapis.com/youtube/v3/videos?part=snippet,status',
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: params.youtubeVideoId,
        snippet: {
          title: params.title.slice(0, 100),
          description: params.description.slice(0, 5000),
          tags: params.tags,
          categoryId: '22',
          defaultLanguage: 'te',
          defaultAudioLanguage: 'te',
        },
        status: {
          privacyStatus: params.privacyStatus,
          selfDeclaredMadeForKids: Boolean(params.madeForKids),
          ...(params.privacyStatus === 'private' && params.publishAtUtc
            ? { publishAt: params.publishAtUtc }
            : {}),
        },
      }),
    },
    4,
    25_000
  );

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(data.error?.message || `YouTube videos.update failed (${res.status})`);
  }
}

export async function addVideoToYouTubePlaylistAndVerify(
  youtubeVideoId: string,
  playlistId: string
): Promise<{ playlistItemId: string; verified: boolean }> {
  if (!playlistId) {
    throw new Error('No YouTube playlist ID is selected for this video.');
  }

  const accessToken = await getValidYouTubeAccessToken();

  // Check if already in playlist (idempotent)
  const checkUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(
    playlistId
  )}&videoId=${encodeURIComponent(youtubeVideoId)}&maxResults=5`;

  const existingCheck = await fetchWithRetry(
    checkUrl,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    4,
    25_000
  );
  if (existingCheck.ok) {
    const existingData = (await existingCheck.json()) as {
      items?: Array<{ id: string }>;
    };
    if (existingData.items && existingData.items.length > 0) {
      return { playlistItemId: existingData.items[0].id, verified: true };
    }
  }

  const insertRes = await fetchWithRetry(
    'https://www.googleapis.com/youtube/v3/playlistItems?part=snippet',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        snippet: {
          playlistId,
          resourceId: {
            kind: 'youtube#video',
            videoId: youtubeVideoId,
          },
        },
      }),
    },
    4,
    25_000
  );

  const insertData = (await insertRes.json()) as {
    id?: string;
    error?: { message?: string };
  };

  if (!insertRes.ok || !insertData.id) {
    throw new Error(
      insertData.error?.message || `YouTube playlistItems.insert failed (${insertRes.status})`
    );
  }

  // Verify playlist membership via playlistItems.list
  const verifyRes = await fetchWithRetry(
    checkUrl,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    3,
    20_000
  );
  const verifyData = (await verifyRes.json().catch(() => ({}))) as {
    items?: Array<{ id: string }>;
  };
  const verified = Boolean(verifyRes.ok && verifyData.items && verifyData.items.length > 0);

  return {
    playlistItemId: insertData.id,
    verified,
  };
}

export interface ChannelUploadedVideo {
  videoId: string;
  title: string;
  privacyStatus: string;
  publishedAt: string;
}

let cachedChannelUploads: { fetchedAt: number; items: ChannelUploadedVideo[] } | null = null;

export function invalidateChannelUploadsCache(): void {
  cachedChannelUploads = null;
}

export async function listChannelUploadedVideos(
  maxResults = 40,
  forceRefresh = false
): Promise<ChannelUploadedVideo[]> {
  if (!forceRefresh && cachedChannelUploads && Date.now() - cachedChannelUploads.fetchedAt < 90_000) {
    return cachedChannelUploads.items;
  }

  const accessToken = await getValidYouTubeAccessToken();
  const chRes = await fetchWithRetry(
    'https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true',
    { headers: { Authorization: `Bearer ${accessToken}` } },
    4,
    25_000
  );
  if (!chRes.ok) return [];
  const chData = (await chRes.json()) as {
    items?: Array<{ contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
  };
  const uploadsPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsPlaylistId) return [];

  const plRes = await fetchWithRetry(
    `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,status&maxResults=${Math.min(
      50,
      Math.max(5, maxResults)
    )}&playlistId=${encodeURIComponent(uploadsPlaylistId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    4,
    25_000
  );
  if (!plRes.ok) return [];
  const plData = (await plRes.json()) as {
    items?: Array<{
      snippet?: {
        title?: string;
        publishedAt?: string;
        resourceId?: { videoId?: string };
      };
      status?: { privacyStatus?: string };
    }>;
  };

  const items: ChannelUploadedVideo[] = (plData.items || [])
    .filter((i) => i.snippet?.resourceId?.videoId)
    .map((i) => ({
      videoId: String(i.snippet?.resourceId?.videoId || ''),
      title: String(i.snippet?.title || ''),
      privacyStatus: String(i.status?.privacyStatus || ''),
      publishedAt: String(i.snippet?.publishedAt || ''),
    }));

  cachedChannelUploads = { fetchedAt: Date.now(), items };
  return items;
}

export function findExistingYouTubeEpisodeMatch(
  videos: ChannelUploadedVideo[],
  target: { kanda?: number; sarga: number; shloka: number }
): ChannelUploadedVideo | null {
  const sargaStr = String(target.sarga);
  const shlokaStr = String(target.shloka);
  const shlokaPad = shlokaStr.padStart(2, '0');
  const kandaNames: Record<number, RegExp> = {
    1: /\bbala\s*kanda\b/i,
    2: /\bayodhya\s*kanda\b/i,
    3: /\baranya\s*kanda\b/i,
    4: /\bkishkindha\s*kanda\b/i,
    5: /\bsundara\s*kanda\b/i,
    6: /\byuddha\s*kanda\b/i,
    7: /\buttara\s*kanda\b/i,
  };

  for (const v of videos) {
    const title = v.title || '';
    if (target.kanda && kandaNames[target.kanda]) {
      // Only enforce kanda regex if another kanda name explicitly appears in title
      const otherKandaMentioned = Object.entries(kandaNames).some(
        ([k, rx]) => Number(k) !== target.kanda && rx.test(title)
      );
      if (otherKandaMentioned) continue;
    }

    const sargaShlokaMatch = new RegExp(
      `sarga\\s*0*${sargaStr}\\b[^0-9]{0,20}shloka\\s*0*${shlokaStr}\\b`,
      'i'
    ).test(title);
    const dotRefMatch =
      target.kanda !== undefined
        ? new RegExp(`\\b${target.kanda}\\.${sargaStr}\\.0*${shlokaStr}\\b`).test(title)
        : false;
    const baseMatch = new RegExp(`sarga[_\\s]*0*${sargaStr}[_\\s]+shloka[_\\s]*0*(?:${shlokaStr}|${shlokaPad})\\b`, 'i').test(
      title
    );

    if (sargaShlokaMatch || dotRefMatch || baseMatch) {
      return v;
    }
  }
  return null;
}
