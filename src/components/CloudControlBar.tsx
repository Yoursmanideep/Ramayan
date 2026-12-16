import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import {
  cancelActiveCloudRun,
  clearCloudCredentials,
  dispatchCloudWorkflow,
  getCloudBridgeState,
  getQuickTransferLink,
  refreshCloudTelemetry,
  saveCloudCredentials,
  setCloudWorkflowEnabled,
  subscribeCloudBridge,
  type CloudBridgeUiState,
} from '../services/cloudPagesBridge';

export function CloudControlBar() {
  const [state, setState] = useState<CloudBridgeUiState>(() => getCloudBridgeState());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedTransfer, setCopiedTransfer] = useState(false);
  const [patDraft, setPatDraft] = useState('');
  const [repoDraft, setRepoDraft] = useState(() => getCloudBridgeState().repo);
  const [branchDraft, setBranchDraft] = useState(() => getCloudBridgeState().branch);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeCloudBridge(() => {
      const next = getCloudBridgeState();
      setState(next);
    });
  }, []);

  if (!state.active) return null;

  const isRunning =
    state.latestRun?.status === 'in_progress' || state.latestRun?.status === 'queued';
  const isCronActive = state.workflowState !== 'disabled_manually';

  useEffect(() => {
    if (!state.active || !state.hasToken) return;
    const ms = isRunning ? 5000 : 20000;
    const id = window.setInterval(() => {
      void refreshCloudTelemetry(true);
    }, ms);
    return () => window.clearInterval(id);
  }, [state.active, state.hasToken, isRunning]);

  const runSafe = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="sticky top-0 z-50 border-b border-purple-500/30 bg-[#08060E]/95 backdrop-blur-md text-[#EEEAF8]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/40 bg-purple-600/20 px-2.5 py-1 text-xs font-semibold text-purple-200">
            <Cloud className="h-3.5 w-3.5 text-purple-400" />
            Cloud Studio Online
          </span>

          {state.hasToken ? (
            <>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                  isCronActive
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    isRunning
                      ? 'animate-pulse bg-purple-400'
                      : isCronActive
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                />
                {isRunning
                  ? `Running #${state.latestRun?.run_number}`
                  : isCronActive
                  ? '24/7 Schedule Active'
                  : '24/7 Schedule Paused'}
              </span>

              {state.latestRun && (
                <a
                  href={state.latestRun.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs text-purple-200 hover:bg-white/10"
                >
                  {state.latestRun.conclusion === 'success' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : state.latestRun.conclusion === 'failure' ? (
                    <XCircle className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-purple-300" />
                  )}
                  Run #{state.latestRun.run_number}:{' '}
                  {state.latestRun.conclusion || state.latestRun.status}
                  <ExternalLink className="h-3 w-3 opacity-70" />
                </a>
              )}

              {state.snapshotGeneratedAt && (
                <span className="text-[11px] text-[#9A93B5]">
                  Telemetry: {new Date(state.snapshotGeneratedAt).toLocaleString()}
                </span>
              )}
            </>
          ) : (
            <span className="text-xs text-amber-300">
              {state.snapshotGeneratedAt
                ? `Read-Only Live View (${new Date(state.snapshotGeneratedAt).toLocaleTimeString()}) · Click "Connect GitHub" to Run / Pause / Save Settings`
                : 'Connect your GitHub Token once here to Run / Pause / Save Settings on this browser'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={state.syncing || busyAction !== null}
            onClick={() => void runSafe('sync', () => refreshCloudTelemetry(true))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/30 bg-[#141022] px-2.5 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-500/15 disabled:opacity-50"
            title="Pull latest status & logs from Yoursmanideep/Ramayan"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${state.syncing ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {state.hasToken && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void runSafe('run', () => dispatchCloudWorkflow('serverless', 'auto'))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                Run Next Slot
              </button>

              {isRunning && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void runSafe('cancel', cancelActiveCloudRun)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancel Run
                </button>
              )}

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() =>
                  void runSafe('toggle', () => setCloudWorkflowEnabled(!isCronActive))
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  isCronActive
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                }`}
              >
                {isCronActive ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    Pause 24/7 Flow
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Resume 24/7 Flow
                  </>
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-[#E5E0F5] hover:bg-white/10"
          >
            <KeyRound className="h-3.5 w-3.5 text-purple-300" />
            {state.hasToken ? 'GitHub Key' : 'Connect GitHub'}
          </button>
        </div>
      </div>

      {isRunning && state.liveJobSteps.length > 0 && (
        <div className="border-t border-purple-500/20 bg-[#0B0814] px-4 py-1.5">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold text-purple-300">Live Runner:</span>
            {state.liveJobSteps
              .filter((s) => s.status !== 'completed' || /Execute|FFmpeg/i.test(s.name))
              .slice(0, 6)
              .map((step) => (
                <span
                  key={step.number}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                    step.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : step.status === 'in_progress'
                      ? 'border border-purple-500/40 bg-purple-600/25 text-purple-100 font-medium'
                      : 'bg-white/5 text-[#8A83A8]'
                  }`}
                >
                  {step.status === 'in_progress' ? (
                    <RefreshCw className="h-2.5 w-2.5 animate-spin text-purple-300" />
                  ) : step.status === 'completed' ? (
                    <CheckCircle2 className="h-2.5 w-2.5 text-emerald-400" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-white/30" />
                  )}
                  <span className="max-w-[220px] truncate">{step.name}</span>
                </span>
              ))}
          </div>
        </div>
      )}

      {(actionError || state.error || state.actionBanner) && (
        <div
          className={`border-t px-4 py-1.5 text-xs ${
            actionError || state.error
              ? 'border-rose-500/30 bg-rose-950/50 text-rose-200'
              : 'border-purple-500/25 bg-purple-950/40 text-purple-200'
          }`}
        >
          <div className="mx-auto max-w-[1440px]">
            {actionError || state.error || state.actionBanner}
          </div>
        </div>
      )}

      {drawerOpen && (
        <div className="border-t border-purple-500/25 bg-[#0E0B18] px-4 py-3">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-3 md:flex-row md:items-end">
            <div className="flex-1 space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                GitHub Fine-Grained Token (Stored only in this browser, never committed)
              </label>
              <input
                type="password"
                value={patDraft}
                onChange={(e) => setPatDraft(e.target.value)}
                placeholder="github_pat_... (Repository: Yoursmanideep/Ramayan → Actions R/W + Contents R/W)"
                className="w-full rounded-lg border border-purple-500/30 bg-[#07050C] px-3 py-1.5 text-xs text-white placeholder:text-[#6E678A] focus:border-purple-400 focus:outline-none"
              />
            </div>

            <div className="w-full md:w-56 space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                Private Automation Repo
              </label>
              <input
                type="text"
                value={repoDraft}
                onChange={(e) => setRepoDraft(e.target.value)}
                className="w-full rounded-lg border border-purple-500/30 bg-[#07050C] px-3 py-1.5 text-xs text-white focus:border-purple-400 focus:outline-none"
              />
            </div>

            <div className="w-full md:w-28 space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                Branch
              </label>
              <input
                type="text"
                value={branchDraft}
                onChange={(e) => setBranchDraft(e.target.value)}
                className="w-full rounded-lg border border-purple-500/30 bg-[#07050C] px-3 py-1.5 text-xs text-white focus:border-purple-400 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  saveCloudCredentials({ pat: patDraft, repo: repoDraft, branch: branchDraft });
                  setPatDraft('');
                  setDrawerOpen(false);
                }}
                disabled={!patDraft.trim() && !state.hasToken}
                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
              >
                Save & Connect
              </button>
              {state.hasToken && (
                <button
                  type="button"
                  onClick={() => {
                    const link = getQuickTransferLink();
                    if (link && navigator.clipboard) {
                      void navigator.clipboard.writeText(link);
                      setCopiedTransfer(true);
                      window.setTimeout(() => setCopiedTransfer(false), 3000);
                    }
                  }}
                  title="Copies a private 1-click link containing your token to open Studio on your phone or Chrome (keep private; clears automatically from URL bar)"
                  className="inline-flex items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-600/20 px-2.5 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-600/30"
                >
                  <Copy className="h-3 w-3" />
                  {copiedTransfer ? 'Copied Private Link!' : 'Copy Phone/Chrome Link'}
                </button>
              )}
              {state.hasToken && (
                <button
                  type="button"
                  onClick={() => {
                    clearCloudCredentials();
                    setPatDraft('');
                  }}
                  className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
                >
                  Disconnect
                </button>
              )}
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-purple-200 hover:bg-white/10"
              >
                Create Token <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
