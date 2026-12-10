import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request } from 'express';
import {
  addJobLog,
  clearOAuthTokens,
  deleteVideoRecord,
  getJobLogs,
  getOAuthTokens,
  getPlaylistsCache,
  getSettings,
  getVideoById,
  listVideos,
  updateSettings,
  updateVideoRecord,
} from './youtubeStudio/db';
import { generateTeluguMeaningAndExplanation } from './youtubeStudio/gemini';
import { assertSafePublicHttpUrl, fetchIitkVerse } from './youtubeStudio/iitk';
import {
  getYouTubeDriveAuthManager,
  queueDriveFileForYouTube,
  runVerseAnalysisAndMetadata,
  scanDriveCompletedForYouTube,
  triggerWorkerNow,
} from './youtubeStudio/worker';
import {
  connectWithPermanentRefreshToken,
  connectYouTubeWithBearerToken,
  createGoogleOAuthUrl,
  getAppBaseUrl,
  handleOAuthCallback,
  isOAuthConfigured,
  syncYouTubePlaylists,
  updateYouTubeVideo,
} from './youtubeStudio/youtube';
import { isDriveUnauthorizedError, listDriveFolderChildren } from './driveClient';
import { getStudioConfig } from './db';
import {
  buildIitkSourceUrl,
  formatYouTubeDescription,
  formatYouTubeTitle,
  validateYouTubeTags,
  zonedDateTimeToUtcIso,
} from '../src/lib/ramayanam';

export function registerYouTubeStudioRoutes(
  app: Express,
  resolveDriveToken: (req: Request) => Promise<string | null>
): void {
  const hasFirebaseConfig = () =>
    fs.existsSync(path.resolve(process.cwd(), 'firebase-applet-config.json'));

  // Settings
  app.get('/api/youtube/settings', (_req, res) => {
    res.json(getSettings());
  });

  app.put('/api/youtube/settings', (req, res) => {
    const body = { ...(req.body as Record<string, unknown>) };
    if (typeof body.sourceBaseUrl === 'string' && body.sourceBaseUrl.trim()) {
      try {
        assertSafePublicHttpUrl(body.sourceBaseUrl.trim());
        body.sourceBaseUrl = body.sourceBaseUrl.trim();
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid Source URL.',
        });
      }
    }

    if (Array.isArray(body.defaultTags)) {
      const tagCheck = validateYouTubeTags(body.defaultTags.map(String));
      if (!tagCheck.valid) {
        return res.status(400).json({ error: tagCheck.errors.join(' ') });
      }
      body.defaultTags = tagCheck.tags;
    }

    const updated = updateSettings(body);
    res.json(updated);
  });

  // YouTube OAuth & Connection status
  app.get('/api/youtube/status', (req, res) => {
    const tokens = getOAuthTokens();
    const playlists = getPlaylistsCache();
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    const callbackUrl = `${getAppBaseUrl(requestOrigin)}/auth/youtube/callback`;
    const offlineOAuthConfigured = isOAuthConfigured();
    const quickSignInAvailable = hasFirebaseConfig();

    res.json({
      oauthConfigured: offlineOAuthConfigured || quickSignInAvailable,
      offlineOAuthConfigured,
      quickSignInAvailable,
      callbackUrl,
      connected: Boolean(tokens),
      channel: tokens
        ? {
            id: tokens.channelId,
            title: tokens.channelTitle,
            thumbnail: tokens.channelThumbnail,
            subscriberCount: tokens.subscriberCount,
            connectedAt: tokens.connectedAt,
            hasRefreshToken: Boolean(tokens.refreshToken),
            expiresAt: new Date(tokens.expiryDate).toISOString(),
          }
        : null,
      playlists,
    });
  });

  app.post('/api/youtube/connect-token', async (req, res) => {
    try {
      const authHeader = String(req.header('authorization') || '');
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : String(req.body?.accessToken || '').trim();

      if (!bearerToken) {
        return res.status(401).json({ error: 'Missing Google OAuth Bearer token.' });
      }

      const result = await connectYouTubeWithBearerToken(bearerToken);
      triggerWorkerNow();
      res.json({
        connected: true,
        channel: result.channel,
        playlists: result.playlists,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to connect YouTube channel.',
      });
    }
  });

  app.post('/api/youtube/connect-refresh-token', async (req, res) => {
    const { clientId, clientSecret, refreshToken } = (req.body ?? {}) as {
      clientId?: string;
      clientSecret?: string;
      refreshToken?: string;
    };
    try {
      const result = await connectWithPermanentRefreshToken({
        clientId,
        clientSecret,
        refreshToken: String(refreshToken || ''),
      });
      triggerWorkerNow();
      res.json({
        connected: true,
        hasRefreshToken: true,
        driveLinked: result.driveLinked,
        channel: result.channel,
        playlists: result.playlists,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed connecting with Refresh Token.',
      });
    }
  });

  app.get('/api/youtube/auth/url', (req, res) => {
    try {
      const requestOrigin = `${req.protocol}://${req.get('host')}`;
      const purpose = req.query.purpose === 'drive' ? 'drive' : 'youtube';
      const result = createGoogleOAuthUrl(requestOrigin, purpose);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create Google OAuth URL.',
      });
    }
  });

  app.get('/api/drive/oauth/url', (req, res) => {
    try {
      const requestOrigin = `${req.protocol}://${req.get('host')}`;
      const result = createGoogleOAuthUrl(requestOrigin, 'drive');
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create Google Drive OAuth URL.',
      });
    }
  });

  app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], async (req, res) => {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const error = String(req.query.error || '');

    if (!code && !state && !error) {
      return res.status(200).send(`
        <html><body style="font-family:sans-serif;background:#08080D;color:#F5F5FA;padding:32px;max-width:640px;margin:auto">
          <h2 style="color:#c084fc">YouTube &amp; Drive OAuth Redirect Endpoint</h2>
          <p>This URL is your OAuth callback endpoint. Do not open it directly in the browser—add it under <b>Authorized redirect URIs</b> in Google Cloud Console, then click <b>Connect YouTube &amp; Drive</b> from the Studio.</p>
          <p><a href="/" style="color:#a855f7">← Return to Ramayana Studio</a></p>
        </body></html>
      `);
    }

    if (error) {
      return res.status(400).send(`
        <html><body style="font-family:sans-serif;background:#0b0f17;color:#f1f5f9;padding:32px">
          <h2>Google Authorization Cancelled</h2>
          <p>${error.replace(/[<>&]/g, '')}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', error: ${JSON.stringify(error)} }, '*');
              window.opener.postMessage({ type: 'DRIVE_OAUTH_ERROR', error: ${JSON.stringify(error)} }, '*');
              setTimeout(() => window.close(), 1200);
            }
          </script>
        </body></html>
      `);
    }

    try {
      const requestOrigin = `${req.protocol}://${req.get('host')}`;
      const outcome = await handleOAuthCallback(code, state, requestOrigin);
      if (outcome.purpose === 'drive') {
        getYouTubeDriveAuthManager()?.invalidatePersistentCache();
        void scanDriveCompletedForYouTube().catch(() => {});
        triggerWorkerNow();
        return res.send(`
          <html><body style="font-family:sans-serif;background:#0b0f17;color:#f1f5f9;padding:32px">
            <h2>Google Drive Connected Forever</h2>
            <p>Permanent offline refresh session saved for ${outcome.email.replace(/[<>&]/g, '')}. You may close this window.</p>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'DRIVE_OAUTH_SUCCESS', email: ${JSON.stringify(outcome.email)} }, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
          </body></html>
        `);
      }

      triggerWorkerNow();
      res.send(`
        <html><body style="font-family:sans-serif;background:#0b0f17;color:#f1f5f9;padding:32px">
          <h2>YouTube Channel Connected</h2>
          <p>Connected channel: ${outcome.channel.title.replace(/[<>&]/g, '')}. You may close this window.</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'YOUTUBE_OAUTH_SUCCESS', channel: ${JSON.stringify(outcome.channel)} }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
        </body></html>
      `);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth callback failed';
      res.status(400).send(`
        <html><body style="font-family:sans-serif;background:#0b0f17;color:#f1f5f9;padding:32px">
          <h2>Google Connection Failed</h2>
          <p>${msg.replace(/[<>&]/g, '')}</p>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'YOUTUBE_OAUTH_ERROR', error: ${JSON.stringify(msg)} }, '*');
              window.opener.postMessage({ type: 'DRIVE_OAUTH_ERROR', error: ${JSON.stringify(msg)} }, '*');
            }
          </script>
        </body></html>
      `);
    }
  });

  app.post('/api/youtube/disconnect', (_req, res) => {
    clearOAuthTokens();
    updateSettings({ channelId: '', defaultPlaylistId: '' });
    res.json({ ok: true });
  });

  app.post('/api/youtube/playlists/sync', async (_req, res) => {
    try {
      const playlists = await syncYouTubePlaylists();
      const settings = getSettings();
      if (!settings.defaultPlaylistId) {
        const match = playlists.find(
          (p) => p.title.trim().toLowerCase() === settings.defaultPlaylistTitle.trim().toLowerCase()
        );
        if (match) {
          updateSettings({ defaultPlaylistId: match.id, defaultPlaylistTitle: match.title });
        }
      }
      res.json({ playlists });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to sync playlists.',
      });
    }
  });

  app.post('/api/youtube/iitk/preview', async (req, res) => {
    try {
      const kanda = Math.max(1, Number(req.body.kanda || 1));
      const sarga = Math.max(1, Number(req.body.sarga || 1));
      const shloka = Math.max(1, Number(req.body.shloka || 1));
      const includeGemini = Boolean(req.body.includeGemini ?? true);

      const settings = getSettings();
      const sourceBaseUrl =
        typeof req.body.sourceBaseUrl === 'string' && req.body.sourceBaseUrl.trim()
          ? req.body.sourceBaseUrl.trim()
          : settings.sourceBaseUrl;
      const verse = await fetchIitkVerse(kanda, sarga, shloka, sourceBaseUrl);
      let teluguMeaning = '';
      let teluguExplanation = '';

      if (includeGemini) {
        const telugu = await generateTeluguMeaningAndExplanation(verse);
        teluguMeaning = telugu.teluguMeaning;
        teluguExplanation = telugu.teluguExplanation;
      }

      const title = formatYouTubeTitle(
        String(req.body.titleTemplate || settings.titleTemplate),
        sarga,
        shloka
      );
      const description = includeGemini
        ? formatYouTubeDescription(String(req.body.descriptionTemplate || settings.descriptionTemplate), {
            sarga,
            shloka,
            sanskritShloka: verse.sanskritShloka,
            teluguMeaning,
            teluguExplanation,
            sourceUrl: verse.sourceUrl,
          })
        : '';

      res.json({
        verse,
        teluguMeaning,
        teluguExplanation,
        title,
        description,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to extract verse from IIT Kanpur Heritage.',
      });
    }
  });

  // Google Drive COMPLETED/ -> YouTube Queue Integration (no local file uploads required)
  app.get('/api/youtube/drive-completed', async (req, res) => {
    const completedFolder = getStudioConfig().driveFolders.completedFolder;
    if (!completedFolder?.id) {
      return res.json({
        files: [],
        folder: { folderId: '', folderName: '' },
        warning: 'Google Drive COMPLETED folder is not mapped yet.',
      });
    }

    const token = await resolveDriveToken(req);
    if (!token) {
      return res.status(401).json({
        error: 'Google Drive authentication is required to list COMPLETED/ videos.',
      });
    }

    try {
      const children = await listDriveFolderChildren(token, completedFolder.id);
      const existingByDriveId = new Map(
        listVideos()
          .filter((v) => v.driveFileId)
          .map((v) => [v.driveFileId as string, { id: v.id, status: v.status }])
      );

      const files = children
        .filter((f) => f.mimeType !== 'application/vnd.google-apps.folder' && f.name.toLowerCase().endsWith('.mp4'))
        .map((f) => ({
          id: f.id,
          name: f.name,
          size: Number(f.size || 0),
          mimeType: f.mimeType || 'video/mp4',
          modifiedTime: f.modifiedTime || '',
          webViewLink: f.webViewLink || null,
          queuedVideo: existingByDriveId.get(f.id) || null,
        }));

      res.json({
        files,
        folder: { folderId: completedFolder.id, folderName: completedFolder.name },
      });
    } catch (err) {
      if (isDriveUnauthorizedError(err)) {
        getYouTubeDriveAuthManager()?.clearExpiredSessionToken(token);
        return res.status(401).json({
          error: 'Google Drive session expired — click Drive / Connect Drive to reconnect.',
        });
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to list Google Drive COMPLETED folder.',
      });
    }
  });

  app.post('/api/youtube/queue-from-drive', async (req, res) => {
    const {
      files,
      kanda,
      sarga,
      shloka,
      scheduledDate,
      scheduledTime,
      operatingMode,
    } = req.body as {
      files?: Array<{ driveFileId: string; name: string; sizeBytes?: number; mimeType?: string; driveFileUrl?: string | null }>;
      kanda?: number;
      sarga?: number;
      shloka?: number;
      scheduledDate?: string;
      scheduledTime?: string;
      operatingMode?: 'review' | 'full_automation';
    };

    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'Select one or more MP4 files from Google Drive COMPLETED/.' });
    }

    try {
      const created = [];
      let nextShlokaCursor = shloka ? Number(shloka) : undefined;
      for (const f of files) {
        const item = await queueDriveFileForYouTube({
          driveFileId: f.driveFileId,
          name: f.name,
          sizeBytes: f.sizeBytes,
          mimeType: f.mimeType,
          driveFileUrl: f.driveFileUrl,
          kanda,
          sarga,
          shloka: nextShlokaCursor,
          scheduledDate,
          scheduledTime,
          operatingMode,
        });
        created.push(item);
        if (nextShlokaCursor !== undefined) {
          nextShlokaCursor += 1;
        }
      }

      res.json({
        videos: created,
        settings: getSettings(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to queue Drive MP4 for YouTube.',
      });
    }
  });

  app.post('/api/youtube/scan-drive-completed', async (_req, res) => {
    try {
      const summary = await scanDriveCompletedForYouTube({ force: true });
      res.json({
        ...summary,
        videos: listVideos(),
        settings: getSettings(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Drive COMPLETED scan failed.',
      });
    }
  });

  // Queue & Videos endpoints
  app.get('/api/youtube/videos', (_req, res) => {
    res.json({
      videos: listVideos(),
      logs: getJobLogs(undefined, 80),
    });
  });

  app.post('/api/youtube/videos/:id/analyze', async (req, res) => {
    try {
      const video = getVideoById(req.params.id);
      if (!video) return res.status(404).json({ error: 'Video not found.' });

      const kanda = req.body.kanda !== undefined ? Math.min(7, Math.max(1, Number(req.body.kanda))) : video.kanda;
      const sarga = req.body.sarga !== undefined ? Math.max(1, Number(req.body.sarga)) : video.sarga;
      const shloka = req.body.shloka !== undefined ? Math.max(1, Number(req.body.shloka)) : video.shloka;

      const updated = await runVerseAnalysisAndMetadata(video.id, { kanda, sarga, shloka });
      res.json({ video: updated, settings: getSettings() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Analysis failed.',
        video: getVideoById(req.params.id),
      });
    }
  });

  app.put('/api/youtube/videos/:id', async (req, res) => {
    const existing = getVideoById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Video not found.' });

    const body = req.body as Record<string, unknown>;
    const patch: Partial<typeof existing> = {};

    if (typeof body.title === 'string') patch.title = body.title;
    if (typeof body.description === 'string') patch.description = body.description;
    if (typeof body.teluguMeaning === 'string') patch.teluguMeaning = body.teluguMeaning;
    if (typeof body.teluguExplanation === 'string') patch.teluguExplanation = body.teluguExplanation;
    if (typeof body.madeForKids === 'boolean') patch.madeForKids = body.madeForKids;
    if (typeof body.playlistId === 'string') patch.playlistId = body.playlistId;
    if (typeof body.playlistTitle === 'string') patch.playlistTitle = body.playlistTitle;
    if (body.kanda !== undefined) patch.kanda = Math.min(7, Math.max(1, Number(body.kanda)));
    if (body.sarga !== undefined) patch.sarga = Math.max(1, Number(body.sarga));
    if (body.shloka !== undefined) patch.shloka = Math.max(1, Number(body.shloka));
    if (patch.kanda !== undefined || patch.sarga !== undefined || patch.shloka !== undefined) {
      const currentSettings = getSettings();
      patch.sourceUrl = buildIitkSourceUrl(
        patch.kanda ?? existing.kanda,
        patch.sarga ?? existing.sarga,
        patch.shloka ?? existing.shloka,
        currentSettings.sourceBaseUrl
      );
    }

    if (Array.isArray(body.tags)) {
      const validation = validateYouTubeTags(body.tags.map(String));
      if (!validation.valid) {
        return res.status(400).json({ error: validation.errors.join(' ') });
      }
      patch.tags = validation.tags;
    }

    if (body.scheduledDate && body.scheduledTime) {
      const tz = String(body.timezone || existing.timezone);
      patch.scheduledDate = String(body.scheduledDate);
      patch.scheduledTime = String(body.scheduledTime);
      patch.timezone = tz;
      patch.publishAtUtc = zonedDateTimeToUtcIso(patch.scheduledDate, patch.scheduledTime, tz);
      patch.schedulingMode = 'manual';
    }

    const updated = updateVideoRecord(existing.id, patch);

    if (updated?.youtubeVideoId && updated.status === 'SCHEDULED') {
      try {
        const settings = getSettings();
        const canPublishAt = !settings.requirePublishApproval || updated.approvedForPublish;
        await updateYouTubeVideo({
          youtubeVideoId: updated.youtubeVideoId,
          title: updated.title,
          description: updated.description,
          tags: updated.tags,
          madeForKids: updated.madeForKids,
          privacyStatus: 'private',
          publishAtUtc: canPublishAt ? updated.publishAtUtc : undefined,
        });
        addJobLog(updated.id, 'youtube_update', 'success', 'Updated metadata/schedule on YouTube.');
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Saved locally, but YouTube update failed.',
          video: updated,
        });
      }
    }

    res.json({ video: updated });
  });

  app.post('/api/youtube/videos/:id/approve-upload', (req, res) => {
    const existing = getVideoById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Video not found.' });

    const validation = validateYouTubeTags(existing.tags);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.errors.join(' ') });
    }
    if (!existing.sanskritShloka || !existing.teluguMeaning || !existing.title) {
      return res.status(400).json({ error: 'Analyze verse and generate metadata before approving upload.' });
    }

    const updated = updateVideoRecord(existing.id, {
      approvedForUpload: true,
      status: existing.youtubeVideoId ? existing.status : 'READY TO UPLOAD',
      lastError: null,
      nextRetryAt: null,
    });
    addJobLog(existing.id, 'approved_upload', 'success', 'Approved for YouTube upload.');
    triggerWorkerNow();
    res.json({ video: updated });
  });

  app.post('/api/youtube/videos/:id/approve-publish', async (req, res) => {
    const existing = getVideoById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Video not found.' });

    const updated = updateVideoRecord(existing.id, { approvedForPublish: true });

    if (updated?.youtubeVideoId) {
      try {
        await updateYouTubeVideo({
          youtubeVideoId: updated.youtubeVideoId,
          title: updated.title,
          description: updated.description,
          tags: updated.tags,
          madeForKids: updated.madeForKids,
          privacyStatus: 'private',
          publishAtUtc: updated.publishAtUtc,
        });
        addJobLog(
          updated.id,
          'approved_publish',
          'success',
          `Confirmed scheduled YouTube publication for ${updated.scheduledDate} ${updated.scheduledTime} (${updated.timezone}).`
        );
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to attach scheduled publishAt on YouTube.',
        });
      }
    }

    res.json({ video: getVideoById(existing.id) });
  });

  app.post('/api/youtube/videos/:id/retry', async (req, res) => {
    const existing = getVideoById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Video not found.' });

    if (!existing.sanskritShloka || !existing.teluguMeaning) {
      try {
        const analyzed = await runVerseAnalysisAndMetadata(existing.id);
        return res.json({ video: analyzed });
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Retry failed.',
          video: getVideoById(existing.id),
        });
      }
    }

    const updated = updateVideoRecord(existing.id, {
      status: existing.youtubeVideoId ? 'SCHEDULED' : 'READY TO UPLOAD',
      approvedForUpload: true,
      nextRetryAt: null,
      lastError: null,
    });
    addJobLog(existing.id, 'manual_retry', 'info', 'Queued safe retry without modifying Sarga/Shloka numbering.');
    triggerWorkerNow();
    res.json({ video: updated });
  });

  app.delete('/api/youtube/videos/:id', (req, res) => {
    const deleted = deleteVideoRecord(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Video not found.' });
    res.json({ ok: true });
  });
}
