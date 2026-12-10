import { useState, type ChangeEvent } from 'react';
import { CheckCircle2, Copy, Download, KeyRound, RefreshCw, ShieldCheck, Terminal, Trash2 } from 'lucide-react';
import {
  bootstrapWorkerKey,
  clearPersistentDriveCredentials,
  saveOAuthRefreshCredentials,
  saveServiceAccountCredentials,
} from '../services/apiClient';
import type { DriveMonitorStatus, WorkerStatus } from '../shared/types';

interface WorkerStatusPageProps {
  worker: WorkerStatus;
  monitor: DriveMonitorStatus | null;
  workerKeyConfigured: boolean;
  envKeyOverride: boolean;
  onRefresh: () => Promise<void>;
}

const WORKER_FILES = [
  {
    name: 'ffmpeg_renderer.py',
    description: 'Local FFmpeg timeline & subtitle renderer',
  },
  {
    name: 'resolve_worker.py',
    description: 'Standalone worker (FFmpeg / Resolve)',
  },
  {
    name: 'internal_console_runner.py',
    description: 'DaVinci Resolve Py3 Console runner',
  },
  {
    name: 'timeline_math.py',
    description: 'Exact timeline duration rules',
  },
  {
    name: 'srt_utils.py',
    description: 'Verbatim SRT validation',
  },
  {
    name: 'requirements.txt',
    description: 'Python packages to install',
  },
];

type WorkerOs = 'windows' | 'macos' | 'linux';

export function WorkerStatusPage({
  worker,
  monitor,
  workerKeyConfigured,
  onRefresh,
}: WorkerStatusPageProps) {
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [selectedOs, setSelectedOs] = useState<WorkerOs>('windows');
  const [workerFolderPath, setWorkerFolderPath] = useState(
    'C:\\Users\\Yours Manideep\\Downloads\\abc'
  );
  const [copiedConsoleCmd, setCopiedConsoleCmd] = useState(false);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Persistent Drive Auth state
  const [authTab, setAuthTab] = useState<'service-account' | 'oauth-refresh'>('service-account');
  const [saJsonText, setSaJsonText] = useState('');
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRefreshToken, setOauthRefreshToken] = useState('');
  const [oauthEmail, setOauthEmail] = useState('');
  const [authSaving, setAuthSaving] = useState(false);
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState<string | null>(null);

  const cleanWorkerFolder =
    workerFolderPath.trim().replace(/^["']|["']$/g, '').replace(/[\\/]+$/, '') || 'C:\\resolve-worker';
  const sep = cleanWorkerFolder.includes('/') && !cleanWorkerFolder.includes('\\') ? '/' : '\\';
  const singleLineConsoleCommand = `import sys; sys.path.insert(0, r"${cleanWorkerFolder}"); import internal_console_runner; internal_console_runner.run_once(r"${cleanWorkerFolder}${sep}worker_config.json", resolve)`;

  const handleServiceAccountFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSaJsonText(text);
    e.target.value = '';
  };

  const handleSaveServiceAccount = async () => {
    setAuthSaving(true);
    setAuthErr(null);
    setAuthFeedback(null);
    try {
      const res = await saveServiceAccountCredentials(saJsonText);
      setAuthFeedback(`Saved & verified: ${res.auth.detail}`);
      setSaJsonText('');
      await onRefresh();
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Failed to save Service Account JSON.');
    } finally {
      setAuthSaving(false);
    }
  };

  const handleSaveOAuthRefresh = async () => {
    setAuthSaving(true);
    setAuthErr(null);
    setAuthFeedback(null);
    try {
      const res = await saveOAuthRefreshCredentials({
        clientId: oauthClientId,
        clientSecret: oauthClientSecret,
        refreshToken: oauthRefreshToken,
        email: oauthEmail,
      });
      setAuthFeedback(`Saved & verified: ${res.auth.detail}`);
      setOauthRefreshToken('');
      await onRefresh();
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Failed to save OAuth Refresh Token.');
    } finally {
      setAuthSaving(false);
    }
  };

  const handleClearDriveCredentials = async () => {
    await clearPersistentDriveCredentials();
    setAuthFeedback('Cleared stored unattended Drive credentials.');
    await onRefresh();
  };

  const triggerTextBlobDownload = (filename: string, content: string) => {
    const trimmed = content.trimStart().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      throw new Error(`Received HTML instead of ${filename}. Please reload the app and try again.`);
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadWorkerFile = async (filename: string) => {
    setDownloadingFile(filename);
    setDownloadError(null);
    setDownloadFeedback(null);
    try {
      const res = await fetch(`/api/worker/files/${encodeURIComponent(filename)}?inline=1`);
      if (!res.ok) {
        throw new Error(`Failed to fetch ${filename} (${res.status}).`);
      }
      const text = await res.text();
      triggerTextBlobDownload(filename, text);
      setDownloadFeedback(`Downloaded verified ${filename} (${text.length} bytes).`);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : `Unable to download ${filename}.`);
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleDownloadAllWorkerFiles = async () => {
    setDownloadingFile('all');
    setDownloadError(null);
    setDownloadFeedback(null);
    try {
      const res = await fetch('/api/worker/bundle');
      if (!res.ok) {
        throw new Error(`Failed to fetch worker bundle (${res.status}).`);
      }
      const data = (await res.json()) as { files?: Record<string, string> };
      const files = data.files ?? {};
      for (const item of WORKER_FILES) {
        const content = files[item.name];
        if (!content) {
          throw new Error(`Missing ${item.name} in worker bundle.`);
        }
        triggerTextBlobDownload(item.name, content);
        await new Promise((r) => setTimeout(r, 120));
      }
      setDownloadFeedback(`Downloaded all ${WORKER_FILES.length} verified worker files.`);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download worker files.');
    } finally {
      setDownloadingFile(null);
    }
  };

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const handleGenerateKey = async () => {
    setGenerating(true);
    setKeyError(null);
    try {
      const res = await bootstrapWorkerKey();
      setGeneratedKey(res.workerApiKey);
      await onRefresh();
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : 'Unable to generate worker key.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadConfigJson = () => {
    if (!generatedKey) return;
    const payload = JSON.stringify(
      {
        studio_api_url: origin,
        worker_api_key: generatedKey,
        work_dir: './resolve_workdir',
        google_service_account_json: './service-account.json',
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'worker_config.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const osCommands: Record<WorkerOs, string> = {
    windows: `cd resolve-worker
python -m venv .venv
.venv\\Scripts\\activate
pip install -r requirements.txt
python resolve_worker.py`,
    macos: `cd resolve-worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python resolve_worker.py`,
    linux: `cd resolve-worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python resolve_worker.py`,
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            System, FFmpeg Engine &amp; Unattended Drive Auth
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Local Python + FFmpeg rendering runs automatically inside this Windows Studio service.
            Configure persistent Google Drive credentials below so monitoring resumes automatically
            after every reboot.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-lg border border-[#242438] bg-[#141420] px-4 py-2 text-sm font-medium text-[#E2E8F0] hover:bg-[#1F1F2E] shrink-0"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Refresh Health</span>
        </button>
      </section>

      {/* Live Engine & Monitor Telemetry */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5">
          <div className="text-xs text-[#94A3B8]">Local FFmpeg Engine</div>
          <div
            className={`mt-2 text-xl font-semibold ${
              monitor?.ffmpegAvailable ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {monitor?.ffmpegAvailable ? 'Ready' : 'Not Detected'}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#64748B]">
            {monitor?.ffmpegVersion ?? 'Checking...'}
          </div>
        </div>

        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5">
          <div className="text-xs text-[#94A3B8]">Drive Auto-Monitor</div>
          <div
            className={`mt-2 text-xl font-semibold ${
              monitor?.monitoringActive ? 'text-emerald-400' : 'text-purple-400'
            }`}
          >
            {monitor?.monitoringActive ? 'Monitoring' : 'Waiting Auth/Folders'}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#64748B]">
            {monitor?.lastScanAt
              ? `Last scan: ${new Date(monitor.lastScanAt).toLocaleTimeString()}`
              : 'Not scanned yet'}
          </div>
        </div>

        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5">
          <div className="text-xs text-[#94A3B8]">Drive Auth Persistence</div>
          <div className="mt-2 truncate text-lg font-semibold text-[#F8FAFC]">
            {monitor?.authMode === 'service-account'
              ? 'Service Account'
              : monitor?.authMode === 'oauth-refresh'
                ? 'OAuth Refresh'
                : monitor?.authMode === 'session-token'
                  ? 'Browser Session'
                  : 'None'}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#64748B]">
            {monitor?.authMode === 'service-account' || monitor?.authMode === 'oauth-refresh'
              ? 'Survives Windows reboots'
              : 'Expires when session ends'}
          </div>
        </div>

        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5">
          <div className="text-xs text-[#94A3B8]">External Resolve Worker</div>
          <div className="mt-2 text-lg font-semibold text-[#F8FAFC]">
            {worker.resolveConnected ? worker.resolveVersion : worker.status}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#64748B]">
            Optional (only needed in Resolve mode)
          </div>
        </div>
      </section>

      {/* Unattended Google Drive Auth (Survives Windows Reboot) */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Unattended Google Drive Credentials (Auto-Start Ready)
              </h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Browser sign-in tokens expire after ~1 hour. Save a Google{' '}
                <strong>Service Account JSON</strong> (and share{' '}
                <code className="font-mono">VIDEO_AUTOMATION</code> with its{' '}
                <code className="font-mono">client_email</code>) or an{' '}
                <strong>OAuth2 Refresh Token</strong> so monitoring runs continuously after Windows
                starts.
              </p>
            </div>
          </div>

          {(monitor?.authMode === 'service-account' || monitor?.authMode === 'oauth-refresh') && (
            <button
              type="button"
              onClick={handleClearDriveCredentials}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-950/20 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/40 shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Stored Auth</span>
            </button>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setAuthTab('service-account')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              authTab === 'service-account'
                ? 'bg-blue-600 text-white'
                : 'border border-[#242438] bg-[#0A0A10] text-[#94A3B8]'
            }`}
          >
            Service Account JSON
          </button>
          <button
            type="button"
            onClick={() => setAuthTab('oauth-refresh')}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              authTab === 'oauth-refresh'
                ? 'bg-blue-600 text-white'
                : 'border border-[#242438] bg-[#0A0A10] text-[#94A3B8]'
            }`}
          >
            OAuth2 Refresh Token
          </button>
        </div>

        {authFeedback && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-3 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{authFeedback}</span>
          </div>
        )}
        {authErr && (
          <div className="mt-4 rounded-lg border border-red-500/30 bg-red-950/25 p-3 text-xs text-red-300">
            {authErr}
          </div>
        )}

        {authTab === 'service-account' ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#242438] bg-[#141420] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1F1F2E]">
                <span>Load service-account.json File</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleServiceAccountFile}
                  className="sr-only"
                />
              </label>
              <span className="text-xs text-[#64748B]">
                Stored securely inside local SQLite (<code className="font-mono">data/studio.db</code>).
              </span>
            </div>
            <textarea
              rows={4}
              placeholder='Paste service-account.json contents here...'
              value={saJsonText}
              onChange={(e) => setSaJsonText(e.target.value)}
              className="w-full rounded-lg border border-[#242438] bg-[#0D1016] p-3 font-mono text-xs text-[#E2E8F0] focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={authSaving || !saJsonText.trim()}
              onClick={handleSaveServiceAccount}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {authSaving ? 'Verifying...' : 'Save & Verify Service Account'}
            </button>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Google OAuth Client ID"
              value={oauthClientId}
              onChange={(e) => setOauthClientId(e.target.value)}
              className="rounded-lg border border-[#242438] bg-[#0D1016] px-3 py-2 font-mono text-xs text-[#E2E8F0]"
            />
            <input
              type="password"
              placeholder="Google OAuth Client Secret"
              value={oauthClientSecret}
              onChange={(e) => setOauthClientSecret(e.target.value)}
              className="rounded-lg border border-[#242438] bg-[#0D1016] px-3 py-2 font-mono text-xs text-[#E2E8F0]"
            />
            <input
              type="password"
              placeholder="OAuth2 Refresh Token"
              value={oauthRefreshToken}
              onChange={(e) => setOauthRefreshToken(e.target.value)}
              className="rounded-lg border border-[#242438] bg-[#0D1016] px-3 py-2 font-mono text-xs text-[#E2E8F0]"
            />
            <input
              type="email"
              placeholder="Account Email (optional label)"
              value={oauthEmail}
              onChange={(e) => setOauthEmail(e.target.value)}
              className="rounded-lg border border-[#242438] bg-[#0D1016] px-3 py-2 text-xs text-[#E2E8F0]"
            />
            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={
                  authSaving ||
                  !oauthClientId.trim() ||
                  !oauthClientSecret.trim() ||
                  !oauthRefreshToken.trim()
                }
                onClick={handleSaveOAuthRefresh}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {authSaving ? 'Verifying...' : 'Save & Verify OAuth Refresh Token'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Download Worker Bundle Directly */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              Python Worker &amp; Renderer Files
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Download verified renderer and DaVinci Resolve runner scripts for your worker folder.
            </p>
          </div>
          <button
            type="button"
            disabled={downloadingFile !== null}
            onClick={handleDownloadAllWorkerFiles}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-600/20 px-3.5 py-2 text-xs font-medium text-blue-200 hover:bg-blue-600/30 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {downloadingFile === 'all'
                ? 'Downloading...'
                : `Download All ${WORKER_FILES.length} Files`}
            </span>
          </button>
        </div>

        {downloadError && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-950/25 px-3 py-2 text-xs text-red-300">
            {downloadError}
          </div>
        )}
        {downloadFeedback && (
          <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-3 py-2 text-xs text-emerald-300">
            {downloadFeedback}
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {WORKER_FILES.map((file) => (
            <button
              key={file.name}
              type="button"
              disabled={downloadingFile !== null}
              onClick={() => handleDownloadWorkerFile(file.name)}
              className="flex flex-col justify-between rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3.5 text-left transition-colors hover:border-blue-500/40 hover:bg-[#161B26] disabled:opacity-60"
            >
              <div>
                <div className="break-all font-mono text-[11px] font-semibold text-[#F1F5F9]">
                  {file.name}
                </div>
                <div className="mt-1 text-xs text-[#64748B]">{file.description}</div>
              </div>
              <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-blue-400">
                <Download className="h-3.5 w-3.5" />
                <span>{downloadingFile === file.name ? 'Saving...' : 'Download'}</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Optional Worker Key & External Resolve Setup */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-blue-400" />
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              Optional External Worker Key (Resolve Mode)
            </h2>
          </div>

          <div className="text-xs text-[#CBD5E1]">
            Credential state:{' '}
            <span className={workerKeyConfigured ? 'text-emerald-400' : 'text-purple-400'}>
              {workerKeyConfigured ? 'Worker key active in studio database' : 'Not generated yet'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={generating}
              onClick={handleGenerateKey}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {generating
                ? 'Generating...'
                : workerKeyConfigured
                  ? 'Generate New Worker Key'
                  : 'Generate Worker Key'}
            </button>

            {generatedKey && (
              <button
                type="button"
                onClick={handleDownloadConfigJson}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-4 py-2 text-sm font-medium text-emerald-300 hover:bg-emerald-950/50"
              >
                <Download className="h-4 w-4" />
                <span>Download worker_config.json</span>
              </button>
            )}
          </div>

          {keyError && (
            <div className="rounded-lg border border-red-500/30 bg-red-950/25 p-3 text-xs text-red-300">
              {keyError}
            </div>
          )}

          {generatedKey && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-4">
              <div className="text-xs font-medium text-emerald-300">
                Worker Key generated:
              </div>
              <div className="flex items-center justify-between gap-2 rounded border border-[#1F1F2E] bg-[#050507] px-3 py-2 font-mono text-xs text-[#F8FAFC]">
                <span className="truncate">{generatedKey}</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(generatedKey)}
                  aria-label="Copy worker API key"
                  className="rounded p-1 text-[#94A3B8] hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-purple-400" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Optional DaVinci Resolve Runner
              </h2>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#0A0A10] p-1 border border-[#1F1F2E]">
              {(['windows', 'macos', 'linux'] as WorkerOs[]).map((os) => (
                <button
                  key={os}
                  type="button"
                  aria-pressed={selectedOs === os}
                  onClick={() => setSelectedOs(os)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                    selectedOs === os
                      ? 'bg-blue-600 text-white'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {os === 'macos' ? 'macOS' : os}
                </button>
              ))}
            </div>
          </div>

          <pre className="overflow-x-auto rounded-lg border border-[#1F1F2E] bg-[#050507] p-4 font-mono text-xs leading-relaxed text-[#CBD5E1]">
            {osCommands[selectedOs]}
          </pre>

          <div className="space-y-2 rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3 text-xs text-[#94A3B8]">
            <label htmlFor="worker-folder-input" className="block text-[11px] font-medium text-[#CBD5E1]">
              Resolve Py3 Console command (folder path):
            </label>
            <input
              id="worker-folder-input"
              type="text"
              value={workerFolderPath}
              onChange={(e) => setWorkerFolderPath(e.target.value)}
              className="w-full rounded border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F8FAFC]"
            />
            <div className="flex items-start justify-between gap-2 rounded border border-[#1F1F2E] bg-[#050507] p-2">
              <code className="break-all font-mono text-[11px] text-[#E2E8F0]">
                {singleLineConsoleCommand}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(singleLineConsoleCommand);
                  setCopiedConsoleCmd(true);
                  setTimeout(() => setCopiedConsoleCmd(false), 2000);
                }}
                className="shrink-0 rounded border border-[#242438] bg-[#0C0C12] px-2 py-1 text-[11px] font-medium text-[#E2E8F0]"
              >
                {copiedConsoleCmd ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
