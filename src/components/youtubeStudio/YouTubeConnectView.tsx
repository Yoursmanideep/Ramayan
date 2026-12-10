import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ListVideo,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Youtube,
} from 'lucide-react';
import type { AppSettings } from '../../lib/ramayanam';
import { signOutFirebaseYouTube } from '../../services/youtubeAuth';
import {
  disconnectYouTube,
  saveSettings,
  syncYouTubePlaylists,
  type YouTubeStatusResponse,
} from '../../types/youtubeApi';

interface YouTubeConnectViewProps {
  settings: AppSettings;
  youtubeStatus: YouTubeStatusResponse | null;
  connectingYouTube: boolean;
  onConnectYouTube: (mode?: 'auto' | 'offline') => void;
  onRefreshStatus: () => Promise<void>;
  onSettingsUpdated: (next: AppSettings) => void;
}

export function YouTubeConnectView({
  settings,
  youtubeStatus,
  connectingYouTube,
  onConnectYouTube,
  onRefreshStatus,
  onSettingsUpdated,
}: YouTubeConnectViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAdvancedOAuth, setShowAdvancedOAuth] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [clientSecretDraft, setClientSecretDraft] = useState('');
  const [refreshTokenDraft, setRefreshTokenDraft] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);

  const handleDisconnect = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await signOutFirebaseYouTube();
      await disconnectYouTube();
      await onRefreshStatus();
      setInfoMsg('Disconnected YouTube channel authorization.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to disconnect YouTube channel.');
    }
  };

  const handleSyncPlaylists = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setSyncing(true);
    try {
      await syncYouTubePlaylists();
      await onRefreshStatus();
      setInfoMsg('Synced playlists from connected YouTube channel.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync playlists.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSelectDefaultPlaylist = async (id: string, title: string) => {
    setErrorMsg(null);
    try {
      const updated = await saveSettings({
        defaultPlaylistId: id,
        defaultPlaylistTitle: title,
      });
      onSettingsUpdated(updated);
      setInfoMsg(`Default playlist updated to "${title}" for all future uploads.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save default playlist.');
    }
  };

  const callbackUrl =
    youtubeStatus?.callbackUrl || `${window.location.origin}/auth/youtube/callback`;

  const handleCopyCallback = async () => {
    await navigator.clipboard.writeText(callbackUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const canConnectAny = Boolean(
    youtubeStatus?.quickSignInAvailable ||
      youtubeStatus?.offlineOAuthConfigured ||
      youtubeStatus?.oauthConfigured
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-['Outfit'] text-xl font-semibold text-slate-50">
            YouTube Channel & OAuth Connection
          </h1>
          <p className="text-xs text-slate-400">
            Authorize your YouTube account in one click so queued videos upload and schedule automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdvancedOAuth((v) => !v)}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 whitespace-nowrap"
        >
          <span>OAuth Setup & Redirect URI</span>
          {showAdvancedOAuth ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {infoMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{infoMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Channel Connection Card */}
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-4 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
              Channel Authorization Status
            </h2>
            <Youtube className="h-4 w-4 text-rose-400" />
          </div>

          {youtubeStatus?.connected && youtubeStatus.channel ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3.5">
                {youtubeStatus.channel.thumbnail ? (
                  <img
                    src={youtubeStatus.channel.thumbnail}
                    alt={youtubeStatus.channel.title}
                    referrerPolicy="no-referrer"
                    className="h-12 w-12 rounded-full border border-slate-700 object-cover shrink-0"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-900 shrink-0">
                    <Youtube className="h-5 w-5 text-rose-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate font-['Outfit'] text-base font-semibold text-slate-50">
                    {youtubeStatus.channel.title}
                  </div>
                  <div className="truncate font-mono text-[11px] text-slate-400">
                    ID: {youtubeStatus.channel.id} · Subscribers: {youtubeStatus.channel.subscriberCount}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-emerald-400">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {youtubeStatus.channel.hasRefreshToken
                        ? 'Offline Refresh Token Active (Unattended uploads enabled)'
                        : 'Google OAuth Session Active (Ready to upload queued videos)'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSyncPlaylists()}
                  disabled={syncing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 whitespace-nowrap"
                >
                  {syncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Sync YouTube Playlists</span>
                </button>
                <button
                  type="button"
                  onClick={() => onConnectYouTube('auto')}
                  disabled={connectingYouTube}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {connectingYouTube ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Youtube className="h-3.5 w-3.5 text-rose-400" />
                  )}
                  <span>Refresh Google Sign-In</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-rose-500/50 hover:text-rose-300 whitespace-nowrap"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              <p className="text-xs leading-relaxed text-slate-300">
                Sign in with your Google account and grant YouTube upload permissions to start uploading queued videos immediately and sync your playlists.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={connectingYouTube || !canConnectAny}
                  onClick={() => onConnectYouTube('auto')}
                  className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 whitespace-nowrap"
                >
                  {connectingYouTube ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Youtube className="h-4 w-4" />
                  )}
                  <span>
                    {connectingYouTube
                      ? 'Connecting Google Account...'
                      : 'Sign in with Google & Connect YouTube'}
                  </span>
                </button>

                {youtubeStatus?.offlineOAuthConfigured && (
                  <button
                    type="button"
                    disabled={connectingYouTube}
                    onClick={() => onConnectYouTube('offline')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <span>Connect Offline Refresh OAuth</span>
                  </button>
                )}
              </div>

              {!canConnectAny && (
                <div className="rounded-lg border border-purple-500/30 bg-purple-950/20 p-3 text-xs text-purple-200">
                  Google OAuth client configuration is unavailable. Add{' '}
                  <span className="font-mono">GOOGLE_CLIENT_ID</span> and{' '}
                  <span className="font-mono">GOOGLE_CLIENT_SECRET</span> in Secrets.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Synced Playlists Card */}
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-3 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                Channel Playlists
              </h2>
              <p className="text-[11px] text-slate-400">
                Active default: <span className="text-purple-300">{settings.defaultPlaylistTitle}</span>
              </p>
            </div>
            <ListVideo className="h-4 w-4 text-slate-400" />
          </div>

          {!youtubeStatus?.playlists || youtubeStatus.playlists.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              {youtubeStatus?.connected
                ? 'No playlists cached yet. Click "Sync YouTube Playlists" to fetch your playlists.'
                : 'Connect your YouTube channel to retrieve and bind your playlists (such as Bala Kanda Telugu).'}
            </div>
          ) : (
            <div className="grid max-h-[260px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {youtubeStatus.playlists.map((pl) => {
                const isDefault =
                  settings.defaultPlaylistId === pl.id ||
                  settings.defaultPlaylistTitle.toLowerCase() === pl.title.toLowerCase();
                return (
                  <div
                    key={pl.id}
                    className={`flex flex-col justify-between rounded-lg border p-3 ${
                      isDefault
                        ? 'border-purple-500/40 bg-purple-950/20'
                        : 'border-slate-800 bg-slate-900/50'
                    }`}
                  >
                    <div>
                      <div className="truncate font-medium text-xs text-slate-100">{pl.title}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {pl.itemCount} videos · {pl.privacyStatus}
                      </div>
                    </div>
                    <div className="mt-2.5">
                      {isDefault ? (
                        <span className="text-[11px] font-medium text-purple-300">
                          Active Default Playlist
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSelectDefaultPlaylist(pl.id, pl.title)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-purple-500/50 hover:text-purple-300"
                        >
                          Set as Default
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Collapsible Google Cloud OAuth Redirect URI & Permanent Token Reference */}
      {showAdvancedOAuth && (
        <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
              Permanent Non-Expiring Google OAuth Setup (YouTube + Drive)
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              {youtubeStatus?.offlineOAuthConfigured
                ? 'Backend Client ID/Secret Configured (Never-Expire OAuth Active)'
                : 'Required so tokens do not expire every 55 minutes'}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Save your Google Cloud Web OAuth Client ID &amp; Secret once, add the Redirect URI below in Google Cloud Console, and click <strong className="text-slate-200">Publish App</strong> on your OAuth Consent Screen (otherwise Google expires tokens after 7 days). Always sign in with your owner <code className="text-purple-300">@gmail.com</code> first, then pick your Brand Channel (e.g. Telugu Kathala Koyila).
          </p>

          <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2">
            <code className="flex-1 truncate font-mono text-xs text-purple-300">
              {callbackUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCallback()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 shrink-0"
            >
              <Copy className="h-3 w-3" />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={clientIdDraft}
              onChange={(e) => setClientIdDraft(e.target.value)}
              placeholder="Google OAuth Client ID..."
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
            <input
              type="password"
              value={clientSecretDraft}
              onChange={(e) => setClientSecretDraft(e.target.value)}
              placeholder="Google OAuth Client Secret..."
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>

          <input
            type="password"
            value={refreshTokenDraft}
            onChange={(e) => setRefreshTokenDraft(e.target.value)}
            placeholder="Optional: Paste permanent Refresh Token (1//0g...) from Google OAuth Playground"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={savingCreds || !clientIdDraft.trim() || !clientSecretDraft.trim()}
              onClick={async () => {
                setSavingCreds(true);
                setErrorMsg(null);
                setInfoMsg(null);
                try {
                  if (refreshTokenDraft.trim()) {
                    const res = await fetch('/api/youtube/connect-refresh-token', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        clientId: clientIdDraft.trim(),
                        clientSecret: clientSecretDraft.trim(),
                        refreshToken: refreshTokenDraft.trim(),
                      }),
                    });
                    const d = (await res.json()) as { error?: string; channel?: { title?: string } };
                    if (!res.ok) throw new Error(d.error || 'Refresh token connect failed.');
                    setInfoMsg(`Permanently connected ${d.channel?.title || 'YouTube'} with non-expiring refresh token!`);
                    setRefreshTokenDraft('');
                  } else {
                    const res = await fetch('/api/google-oauth/credentials', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        clientId: clientIdDraft.trim(),
                        clientSecret: clientSecretDraft.trim(),
                      }),
                    });
                    const d = (await res.json()) as { error?: string };
                    if (!res.ok) throw new Error(d.error || 'Could not save credentials.');
                    setInfoMsg('Saved Client ID & Secret! Now click "Connect Offline Refresh OAuth" above.');
                  }
                  await onRefreshStatus();
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Failed saving OAuth credentials.');
                } finally {
                  setSavingCreds(false);
                }
              }}
              className="rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer"
            >
              {savingCreds
                ? 'Saving...'
                : refreshTokenDraft.trim()
                ? 'Save & Connect Forever with Refresh Token'
                : 'Save OAuth Client Credentials'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
