import React, { useState } from 'react';
import {
  Bell,
  CheckCheck,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Smartphone,
  Square,
  UploadCloud,
  X,
} from 'lucide-react';

export interface StudioNotificationItem {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  title: string;
  message: string;
  actionLabel: string | null;
  actionType: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotifierConfig {
  enabled: boolean;
  ntfyTopic: string;
  ntfyServerUrl: string;
  webhookUrl: string;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  notifyOnMissingImage: boolean;
}

export interface TunnelStatusInfo {
  installed: boolean;
  binaryPath: string | null;
  running: boolean;
  installing: boolean;
  publicUrl: string | null;
  mode: 'quick' | 'named';
  lastError: string | null;
  startedAt: string | null;
  settings: {
    autoStart: boolean;
    mode: 'quick' | 'named';
    namedToken: string;
    customPublicUrl: string;
    remotePasscode: string;
  };
}

interface RemoteLinkAlertsModalProps {
  openTab: 'remote' | 'alerts' | null;
  onClose: () => void;
  tunnel: TunnelStatusInfo | null;
  notifications: StudioNotificationItem[];
  notifierSettings: NotifierConfig | null;
  onRefresh: () => Promise<void> | void;
  onActionType?: (actionType: string) => void;
}

export const RemoteLinkAlertsModal: React.FC<RemoteLinkAlertsModalProps> = ({
  openTab,
  onClose,
  tunnel,
  notifications,
  notifierSettings,
  onRefresh,
  onActionType,
}) => {
  const [tab, setTab] = useState<'remote' | 'cloud' | 'alerts'>(openTab || 'remote');
  const [startingTunnel, setStartingTunnel] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [cloudSecrets, setCloudSecrets] = useState<{
    readyForCloud: boolean;
    missing: string[];
    envLines: string;
  } | null>(null);
  const [loadingSecrets, setLoadingSecrets] = useState(false);
  const [copiedSecrets, setCopiedSecrets] = useState(false);
  const [copiedSecretKey, setCopiedSecretKey] = useState<string | null>(null);

  const [passcodeDraft, setPasscodeDraft] = useState(tunnel?.settings?.remotePasscode || '');
  const [namedTokenDraft, setNamedTokenDraft] = useState(tunnel?.settings?.namedToken || '');
  const [customUrlDraft, setCustomUrlDraft] = useState(tunnel?.settings?.customPublicUrl || '');
  const [autoStartDraft, setAutoStartDraft] = useState(Boolean(tunnel?.settings?.autoStart));
  const [modeDraft, setModeDraft] = useState<'quick' | 'named'>(tunnel?.settings?.mode || 'quick');

  const [ntfyTopicDraft, setNtfyTopicDraft] = useState(notifierSettings?.ntfyTopic || '');
  const [webhookDraft, setWebhookDraft] = useState(notifierSettings?.webhookUrl || '');
  const [savingMsg, setSavingMsg] = useState<string | null>(null);

  React.useEffect(() => {
    if (openTab) setTab(openTab);
  }, [openTab]);

  React.useEffect(() => {
    if (tunnel?.settings) {
      setPasscodeDraft(tunnel.settings.remotePasscode || '');
      setNamedTokenDraft(tunnel.settings.namedToken || '');
      setCustomUrlDraft(tunnel.settings.customPublicUrl || '');
      setAutoStartDraft(Boolean(tunnel.settings.autoStart));
      setModeDraft(tunnel.settings.mode || 'quick');
    }
  }, [tunnel?.settings]);

  React.useEffect(() => {
    if (notifierSettings) {
      setNtfyTopicDraft(notifierSettings.ntfyTopic || '');
      setWebhookDraft(notifierSettings.webhookUrl || '');
    }
  }, [notifierSettings]);

  if (!openTab) return null;

  const handleToggleTunnel = async () => {
    setStartingTunnel(true);
    setSavingMsg(null);
    try {
      const endpoint = tunnel?.running ? '/api/tunnel/stop' : '/api/tunnel/start';
      const res = await fetch(endpoint, { method: 'POST' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Tunnel action failed.');
      await onRefresh();
    } catch (err) {
      setSavingMsg(err instanceof Error ? err.message : 'Failed updating tunnel.');
    } finally {
      setStartingTunnel(false);
    }
  };

  const handleSaveTunnelSettings = async () => {
    setSavingMsg(null);
    const res = await fetch('/api/tunnel/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        autoStart: autoStartDraft,
        mode: modeDraft,
        namedToken: namedTokenDraft,
        customPublicUrl: customUrlDraft,
        remotePasscode: passcodeDraft,
      }),
    });
    if (res.ok) {
      setSavingMsg('Remote link settings saved.');
      await onRefresh();
    }
  };

  const handleSaveAlertsSettings = async () => {
    setSavingMsg(null);
    const res = await fetch('/api/notifications/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        ntfyTopic: ntfyTopicDraft,
        webhookUrl: webhookDraft,
      }),
    });
    if (res.ok) {
      setSavingMsg('Phone alert settings saved.');
      await onRefresh();
    }
  };

  const handleMarkAllRead = async () => {
    await fetch('/api/notifications/read-all', { method: 'POST' });
    await onRefresh();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-purple-500/35 bg-[#0C0C12] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('cloud')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                tab === 'cloud'
                  ? 'bg-purple-600 text-white'
                  : 'bg-[#13131C] text-[#9494B0] hover:text-white'
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>Cloud Host ($0 · Laptop Off)</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('remote')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                tab === 'remote'
                  ? 'bg-purple-600 text-white'
                  : 'bg-[#13131C] text-[#9494B0] hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Tunnel Link</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('alerts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                tab === 'alerts'
                  ? 'bg-purple-600 text-white'
                  : 'bg-[#13131C] text-[#9494B0] hover:text-white'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              <span>Alerts ({notifications.filter((n) => !n.read).length})</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-[#9494B0] hover:bg-[#13131C] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {savingMsg && (
          <div className="rounded-lg border border-purple-500/35 bg-purple-950/25 px-3 py-2 text-xs text-purple-200">
            {savingMsg}
          </div>
        )}

        {tab === 'remote' ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[#9494B0]">Local URL (Always On)</span>
                <span className="font-mono text-emerald-300">http://localhost:3000</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9494B0]">Phone / Laptop Anywhere URL</span>
                {tunnel?.publicUrl ? (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <a
                      href={tunnel.publicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-purple-300 hover:underline truncate max-w-[230px]"
                    >
                      {tunnel.publicUrl}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(tunnel.publicUrl || '');
                        setCopiedUrl(true);
                        setTimeout(() => setCopiedUrl(false), 1800);
                      }}
                      className="rounded border border-[#242438] bg-[#13131C] p-1 text-[#C4C4DC] hover:text-white cursor-pointer"
                      title="Copy Universal URL"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <a
                      href={tunnel.publicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded border border-[#242438] bg-[#13131C] p-1 text-purple-300 hover:text-white"
                      title="Open URL"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ) : (
                  <span className="text-[#686884]">Not started</span>
                )}
              </div>
              {copiedUrl && <div className="text-[11px] text-emerald-300">Copied URL to clipboard!</div>}
              {tunnel?.lastError && (
                <div className="text-[11px] text-rose-300">{tunnel.lastError}</div>
              )}

              <div className="pt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={startingTunnel}
                  onClick={() => void handleToggleTunnel()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white cursor-pointer ${
                    tunnel?.running
                      ? 'border border-rose-500/45 bg-rose-950/35 text-rose-200 hover:bg-rose-950/60'
                      : 'bg-purple-600 hover:bg-purple-500'
                  }`}
                >
                  {startingTunnel ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{tunnel?.installed ? 'Starting Tunnel...' : 'Downloading Free Cloudflared...'}</span>
                    </>
                  ) : tunnel?.running ? (
                    <>
                      <Square className="h-3.5 w-3.5" />
                      <span>Stop Universal Link</span>
                    </>
                  ) : (
                    <>
                      <Smartphone className="h-3.5 w-3.5" />
                      <span>Start Free Phone Link ($0 Cloudflare Tunnel)</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-3">
              <div className="font-semibold text-[#F5F5FA] inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-purple-400" /> Security &amp; Permanent Custom Domain (Optional)
              </div>

              <div>
                <label className="block text-[11px] text-[#9494B0]">
                  Remote Passcode PIN (Required ONLY on phone/public link; localhost skips PIN)
                </label>
                <input
                  type="password"
                  value={passcodeDraft}
                  onChange={(e) => setPasscodeDraft(e.target.value)}
                  placeholder="Enter optional 4–8 digit PIN..."
                  className="mt-1 w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-3 py-1.5 font-mono text-xs text-[#F5F5FA]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setModeDraft('quick')}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                    modeDraft === 'quick'
                      ? 'border-purple-500/60 bg-purple-600/20 text-purple-200'
                      : 'border-[#242438] bg-[#0C0C12] text-[#9494B0]'
                  }`}
                >
                  Quick Free URL (Instant)
                </button>
                <button
                  type="button"
                  onClick={() => setModeDraft('named')}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                    modeDraft === 'named'
                      ? 'border-purple-500/60 bg-purple-600/20 text-purple-200'
                      : 'border-[#242438] bg-[#0C0C12] text-[#9494B0]'
                  }`}
                >
                  Fixed Free Named Tunnel
                </button>
              </div>

              {modeDraft === 'named' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={customUrlDraft}
                    onChange={(e) => setCustomUrlDraft(e.target.value)}
                    placeholder="Your permanent HTTPS URL (e.g. https://studio.yourdomain.com)"
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-3 py-1.5 font-mono text-xs text-[#F5F5FA]"
                  />
                  <input
                    type="password"
                    value={namedTokenDraft}
                    onChange={(e) => setNamedTokenDraft(e.target.value)}
                    placeholder="Cloudflare Tunnel Token (eyJ...)"
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-3 py-1.5 font-mono text-xs text-[#F5F5FA]"
                  />
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-[#C4C4DC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStartDraft}
                  onChange={(e) => setAutoStartDraft(e.target.checked)}
                  className="h-3.5 w-3.5 accent-purple-500"
                />
                <span>Auto-start Universal Link whenever Windows starts the studio</span>
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => void handleSaveTunnelSettings()}
                  className="rounded-lg bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
                >
                  Save Remote Link Settings
                </button>
              </div>
            </div>
          </div>
        ) : tab === 'cloud' ? (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-purple-500/30 bg-[#050507] p-4 space-y-2.5">
              <div className="font-semibold text-[#F5F5FA] flex items-center gap-2">
                <Cloud className="h-4 w-4 text-purple-400" />
                <span>Run 24/7 in GitHub Actions ($0 Forever · Laptop Completely OFF)</span>
              </div>
              <p className="text-[11px] text-[#C4C4DC] leading-relaxed">
                Runs your complete 3x/day pipeline (9 AM, 3 PM &amp; 7 PM IST) on GitHub’s free Linux runner with Node 22, Python 3 &amp; FFmpeg, synced with Drive <code className="text-purple-300">_CLOUD_STATE/</code>:
              </p>
              <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#9494B0]">
                <li>Click <strong>Sync State to Drive</strong> below so your folders, 3x/day schedule &amp; Shloka pointer are saved in Drive.</li>
                <li>Click <strong>Show All 6 Cloud Secrets</strong> below — each key gets its own 1-click <strong>Copy Name</strong> &amp; <strong>Copy Value</strong> button here in one place.</li>
                <li>In GitHub go to <strong>Settings → Secrets and variables → Actions → Repository secrets</strong> (not <em>Environments</em>) and add each key using <strong>New repository secret</strong>.</li>
                <li>Open GitHub <strong>Actions → Ramayana Cloud 24-7 Serverless Autopilot → Run workflow</strong> to test your first run.</li>
              </ol>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    setSavingMsg(null);
                    const res = await fetch('/api/cloud/backup-now', { method: 'POST' });
                    const d = (await res.json()) as { message?: string; error?: string };
                    setSavingMsg(d.message || d.error || 'Backup done.');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/45 bg-[#13131C] px-3 py-1.5 text-xs font-semibold text-purple-200 hover:border-purple-400 cursor-pointer"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>Sync State to Drive</span>
                </button>

                <button
                  type="button"
                  disabled={loadingSecrets}
                  onClick={async () => {
                    setLoadingSecrets(true);
                    try {
                      const res = await fetch('/api/cloud/export-secrets');
                      if (res.ok) {
                        setCloudSecrets(await res.json());
                      }
                    } finally {
                      setLoadingSecrets(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
                >
                  <span>{loadingSecrets ? 'Preparing...' : 'Show All 6 Cloud Secrets'}</span>
                </button>
              </div>
            </div>

            {cloudSecrets && (
              <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className={cloudSecrets.readyForCloud ? 'text-[11px] font-semibold text-emerald-300' : 'text-[11px] font-semibold text-amber-300'}>
                    {cloudSecrets.readyForCloud
                      ? 'All required keys are ready! Copy each one into GitHub → Repository secrets:'
                      : `Missing first: ${cloudSecrets.missing.join(' · ')}`}
                  </span>
                </div>

                <div className="space-y-2">
                  {cloudSecrets.envLines
                    .split('\n')
                    .map((line) => {
                      const idx = line.indexOf('=');
                      return idx > 0
                        ? { name: line.slice(0, idx), value: line.slice(idx + 1) }
                        : null;
                    })
                    .filter((item): item is { name: string; value: string } => Boolean(item))
                    .map((item) => {
                      const hasVal = item.value.length > 0;
                      const masked = hasVal
                        ? item.value.length > 12
                          ? `${item.value.slice(0, 6)}••••••${item.value.slice(-4)}`
                          : '••••••'
                        : '(empty)';
                      return (
                        <div
                          key={item.name}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] font-semibold text-purple-200">
                              {item.name}
                            </div>
                            <div className="font-mono text-[10px] text-[#9494B0]">
                              {hasVal ? `${masked} (${item.value.length} chars)` : 'Missing'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(item.name);
                                setCopiedSecretKey(`${item.name}:name`);
                                setTimeout(() => setCopiedSecretKey(null), 1500);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-[#242438] bg-[#13131C] px-2 py-1 text-[10px] text-[#C4C4DC] hover:border-purple-500/50 cursor-pointer"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{copiedSecretKey === `${item.name}:name` ? 'Copied!' : 'Copy Name'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!hasVal}
                              onClick={() => {
                                void navigator.clipboard.writeText(item.value);
                                setCopiedSecretKey(`${item.name}:val`);
                                setTimeout(() => setCopiedSecretKey(null), 1500);
                              }}
                              className="inline-flex items-center gap-1 rounded bg-purple-600/85 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40 cursor-pointer"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{copiedSecretKey === `${item.name}:val` ? 'Copied!' : 'Copy Value'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(cloudSecrets.envLines);
                      setCopiedSecrets(true);
                      setTimeout(() => setCopiedSecrets(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#13131C] px-3 py-1.5 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{copiedSecrets ? 'Copied Full Bundle!' : 'Copy Full .env Bundle'}</span>
                  </button>
                  <a
                    href="https://github.com/Yoursmanideep/Ramayan/settings/secrets/actions"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-950/30 px-3 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-900/40"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Open GitHub Actions Secrets</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-2.5">
              <div className="font-semibold text-[#F5F5FA]">
                Phone Push Reminders (Free at $0 via ntfy.sh)
              </div>
              <p className="text-[11px] text-[#9494B0]">
                Install the free <strong>ntfy</strong> app on Android/iPhone and subscribe to a private topic name below to get instant phone alerts whenever an image is missing or a scheduled slot fails.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={ntfyTopicDraft}
                  onChange={(e) => setNtfyTopicDraft(e.target.value)}
                  placeholder="ntfy topic (e.g. ramayana-studio-alerts)"
                  className="rounded-lg border border-[#242438] bg-[#0C0C12] px-3 py-1.5 font-mono text-xs text-[#F5F5FA]"
                />
                <input
                  type="text"
                  value={webhookDraft}
                  onChange={(e) => setWebhookDraft(e.target.value)}
                  placeholder="Optional Discord / Webhook URL"
                  className="rounded-lg border border-[#242438] bg-[#0C0C12] px-3 py-1.5 font-mono text-xs text-[#F5F5FA]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSaveAlertsSettings()}
                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
              >
                Save Notification Settings
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#F5F5FA]">Recent Alerts</span>
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="inline-flex items-center gap-1 text-[11px] text-purple-300 hover:underline cursor-pointer"
                >
                  <CheckCheck className="h-3 w-3" /> Mark all read
                </button>
              </div>

              {notifications.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#1F1F2E] bg-[#050507] p-5 text-center text-[#686884]">
                  No notifications yet.
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-xl border p-3 space-y-1 ${
                        n.level === 'error'
                          ? 'border-rose-500/35 bg-rose-950/20'
                          : n.level === 'warn'
                          ? 'border-amber-500/35 bg-amber-950/20'
                          : n.level === 'success'
                          ? 'border-emerald-500/35 bg-emerald-950/15'
                          : 'border-[#1F1F2E] bg-[#050507]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#F5F5FA]">{n.title}</span>
                        <span className="font-mono text-[10px] text-[#9494B0]">
                          {new Date(n.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#C4C4DC]">{n.message}</p>
                      {n.actionLabel && n.actionType && onActionType && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onActionType(n.actionType!);
                          }}
                          className="mt-1 rounded bg-purple-600/80 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-purple-500 cursor-pointer"
                        >
                          {n.actionLabel}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
