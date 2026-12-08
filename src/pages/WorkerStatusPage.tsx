import { useState } from 'react';
import { Copy, Download, KeyRound, RefreshCw, Terminal } from 'lucide-react';
import { bootstrapWorkerKey } from '../services/apiClient';
import type { WorkerStatus } from '../shared/types';

interface WorkerStatusPageProps {
  worker: WorkerStatus;
  workerKeyConfigured: boolean;
  envKeyOverride: boolean;
  onRefresh: () => Promise<void>;
}

const WORKER_FILES = [
  {
    name: 'resolve_worker.py',
    description: 'External worker (Resolve Studio)',
  },
  {
    name: 'internal_console_runner.py',
    description: 'Internal Py3 Console runner',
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
  workerKeyConfigured,
  onRefresh,
}: WorkerStatusPageProps) {
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [selectedOs, setSelectedOs] = useState<WorkerOs>('windows');
  const [workerFolderPath, setWorkerFolderPath] = useState(
    'C:\\Users\\YourName\\Downloads\\resolve-worker'
  );
  const [copiedConsoleCmd, setCopiedConsoleCmd] = useState(false);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const cleanWorkerFolder =
    workerFolderPath.trim().replace(/^["']|["']$/g, '').replace(/[\\/]+$/, '') || 'C:\\resolve-worker';
  const sep = cleanWorkerFolder.includes('/') && !cleanWorkerFolder.includes('\\') ? '/' : '\\';
  const singleLineConsoleCommand = `import sys; sys.path.insert(0, r"${cleanWorkerFolder}"); import internal_console_runner; internal_console_runner.run_once(r"${cleanWorkerFolder}${sep}worker_config.json", resolve)`;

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
      setDownloadFeedback('Downloaded all 5 verified worker files.');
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
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#242A38] bg-[#141821] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            System &amp; DaVinci Resolve Worker Status
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            You do not need to edit environment files manually. Download the worker files below,
            click <strong>Generate Worker Key</strong>, save <strong>worker_config.json</strong>{' '}
            into the same folder, and run <code className="font-mono text-xs">python resolve_worker.py</code>.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-lg border border-[#2D3548] bg-[#1A202C] px-4 py-2 text-sm font-medium text-[#E2E8F0] hover:bg-[#242A38] shrink-0"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Refresh Health</span>
        </button>
      </section>

      {/* Live Worker Telemetry */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs text-[#94A3B8]">Worker Connection</div>
          <div
            className={`mt-2 text-xl font-semibold ${
              worker.status === 'online'
                ? 'text-emerald-400'
                : worker.status === 'busy'
                  ? 'text-blue-400'
                  : 'text-amber-400'
            }`}
          >
            {worker.status === 'online'
              ? 'Online'
              : worker.status === 'busy'
                ? 'Rendering'
                : 'Offline'}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-[#64748B]">
            {worker.lastHeartbeatAt
              ? `Last heartbeat: ${new Date(worker.lastHeartbeatAt).toLocaleTimeString()}`
              : 'No heartbeat received yet'}
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs text-[#94A3B8]">Workstation Host</div>
          <div className="mt-2 truncate text-lg font-semibold text-[#F8FAFC]">
            {worker.hostname}
          </div>
          <div className="mt-1 font-mono text-xs text-[#64748B]">{worker.osPlatform}</div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs text-[#94A3B8]">DaVinci Resolve Scripting API</div>
          <div className="mt-2 text-lg font-semibold text-[#F8FAFC]">
            {worker.resolveConnected ? worker.resolveVersion : 'Disconnected'}
          </div>
          <div className="mt-1 font-mono text-xs text-[#64748B]">
            Python {worker.pythonVersion}
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs text-[#94A3B8]">Active Job ID</div>
          <div className="mt-2 font-mono text-lg font-semibold text-[#F8FAFC]">
            {worker.activeJobId ?? 'Idle'}
          </div>
          <div className="mt-1 truncate font-mono text-xs text-[#64748B]">{worker.workDir}</div>
        </div>
      </section>

      {/* Step 1: Download Worker Bundle Directly */}
      <section className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              1. Download Worker Files into a Folder (e.g. resolve-worker/)
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Save these 5 verified files into your worker folder (replace any older copies).
            </p>
          </div>
          <button
            type="button"
            disabled={downloadingFile !== null}
            onClick={handleDownloadAllWorkerFiles}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-600/20 px-3.5 py-2 text-xs font-medium text-blue-200 hover:bg-blue-600/30 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{downloadingFile === 'all' ? 'Downloading...' : 'Download All 5 Files'}</span>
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

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {WORKER_FILES.map((file) => (
            <button
              key={file.name}
              type="button"
              disabled={downloadingFile !== null}
              onClick={() => handleDownloadWorkerFile(file.name)}
              className="flex flex-col justify-between rounded-lg border border-[#242A38] bg-[#10131A] p-3.5 text-left transition-colors hover:border-blue-500/40 hover:bg-[#161B26] disabled:opacity-60"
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

      {/* Step 2 & 3 */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-blue-400" />
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              2. Generate Worker Key &amp; Config File
            </h2>
          </div>

          <p className="text-sm text-[#94A3B8]">
            Click below to generate a secure worker key and download a ready-to-use{' '}
            <code className="font-mono text-xs text-[#E2E8F0]">worker_config.json</code> file into
            your <code className="font-mono text-xs text-[#E2E8F0]">resolve-worker/</code> folder.
          </p>

          <div className="text-xs text-[#CBD5E1]">
            Credential state:{' '}
            <span className={workerKeyConfigured ? 'text-emerald-400' : 'text-amber-400'}>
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
                Worker Key generated (click Download worker_config.json above to save it automatically):
              </div>
              <div className="flex items-center justify-between gap-2 rounded border border-[#242A38] bg-[#0B0D11] px-3 py-2 font-mono text-xs text-[#F8FAFC]">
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

          <div className="space-y-2 rounded-lg border border-[#242A38] bg-[#10131A] p-4 text-xs text-[#94A3B8]">
            <div className="font-semibold text-[#E2E8F0]">
              Google Drive Access (Automatic):
            </div>
            <p>
              As soon as you click <strong>Connect Drive</strong> at the top of this app, your
              worker automatically downloads and uploads Drive files through your active session—no
              Google Cloud Console setup needed.
            </p>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-purple-400" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                3. Start the Worker
              </h2>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#10131A] p-1 border border-[#242A38]">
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

          <div className="text-xs text-[#94A3B8]">
            <strong className="text-[#E2E8F0]">DaVinci Resolve Studio:</strong> Turn on{' '}
            <strong>Preferences → System → General → External scripting using: Local</strong> and run{' '}
            <code className="font-mono text-[#CBD5E1]">python resolve_worker.py</code>.
          </div>

          <pre className="overflow-x-auto rounded-lg border border-[#242A38] bg-[#0B0D11] p-4 font-mono text-xs leading-relaxed text-[#CBD5E1]">
            {osCommands[selectedOs]}
          </pre>

          <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3.5 text-xs text-amber-200/90">
            <div className="font-semibold text-amber-200">
              Using DaVinci Resolve Free?
            </div>
            <p>
              External scripting is a <strong>DaVinci Resolve Studio</strong> feature. On the Free
              version, install 64-bit Python 3.11/3.12, click <strong>Py3</strong> (not Py2) in{' '}
              <strong>Workspace → Console</strong>, and test <code className="font-mono">print(resolve)</code>. If it prints a Resolve object, paste your folder path below and copy the single-line command into the Py3 Console:
            </p>
            <div className="space-y-1.5">
              <label htmlFor="worker-folder-input" className="block text-[11px] font-medium text-amber-100">
                Your resolve-worker folder path (in Windows Explorer: right-click folder → Copy as path):
              </label>
              <input
                id="worker-folder-input"
                type="text"
                value={workerFolderPath}
                onChange={(e) => setWorkerFolderPath(e.target.value)}
                className="w-full rounded border border-amber-500/30 bg-[#0B0D11] px-2.5 py-1.5 font-mono text-[11px] text-[#F8FAFC] focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div className="flex items-start justify-between gap-2 rounded border border-amber-500/25 bg-[#0B0D11] p-2.5">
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
                aria-label="Copy Py3 Console command"
                className="shrink-0 rounded border border-[#2D3548] bg-[#141821] px-2 py-1 text-[11px] font-medium text-[#E2E8F0] hover:bg-[#1E2432]"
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
