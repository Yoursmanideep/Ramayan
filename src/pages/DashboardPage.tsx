import { ArrowRight, ExternalLink, Play, Settings2 } from 'lucide-react';
import type { DashboardSummary, NavPageId, StudioConfig } from '../shared/types';
import { formatTimecode } from '../shared/timelineRules';

interface DashboardPageProps {
  summary: DashboardSummary | null;
  config: StudioConfig | null;
  driveConnected: boolean;
  driveUserEmail: string | null;
  onStartProcessing: () => void;
  onNavigate: (page: NavPageId) => void;
}

export function DashboardPage({
  summary,
  config,
  driveConnected,
  driveUserEmail,
  onStartProcessing,
  onNavigate,
}: DashboardPageProps) {
  const totalProcessed = summary?.totalProcessed ?? 0;
  const completedCount = summary?.completedCount ?? 0;
  const processingCount = summary?.processingCount ?? 0;
  const failedCount = summary?.failedCount ?? 0;
  const worker = summary?.worker;

  const foldersConfigured = Boolean(
    config?.driveFolders.inputFolder &&
      config?.driveFolders.completedFolder &&
      config?.driveFolders.templateFile
  );

  return (
    <div className="space-y-8">
      {/* Hero / Primary Action Band */}
      <section className="flex flex-col justify-between gap-6 rounded-xl border border-[#242A38] bg-[#141821] p-6 lg:flex-row lg:items-center">
        <div className="max-w-2xl">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F8FAFC] text-balance">
            Ramayana Video Automation Studio
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#94A3B8]">
            Automated 3-file production pipeline for DaVinci Resolve. Validate one image, one main
            audio file, and one SRT subtitle file, compute exact timeline bounds, and queue renders
            for your local Resolve workstation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2D3548] bg-[#1A202C] px-4 py-2.5 text-sm font-medium text-[#E2E8F0] transition-colors hover:bg-[#242A38] whitespace-nowrap"
          >
            <Settings2 className="h-4 w-4 text-[#94A3B8]" />
            <span>Open Settings</span>
          </button>
          <button
            type="button"
            onClick={onStartProcessing}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            <span>Start Processing</span>
          </button>
        </div>
      </section>

      {/* 4-column KPI Strip */}
      <section aria-label="Production metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">Total Videos Processed</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F8FAFC]">
            {totalProcessed}
          </div>
          <div className="mt-2 text-xs text-[#64748B]">
            Completed plus failed terminal jobs
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">Completed Jobs</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-emerald-400">
            {completedCount}
          </div>
          <div className="mt-2 text-xs text-[#64748B]">
            Verified .drp and .mp4 uploaded
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">Processing Jobs</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-blue-400">
            {processingCount}
          </div>
          <div className="mt-2 text-xs text-[#64748B] tabular-nums">
            {summary?.queuedCount ?? 0} waiting in queue
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-5">
          <div className="text-xs font-medium text-[#94A3B8]">Failed Jobs</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-red-400">
            {failedCount}
          </div>
          <div className="mt-2 text-xs text-[#64748B]">
            Inputs &amp; logs preserved for retry
          </div>
        </div>
      </section>

      {/* Connection & Worker Status Row */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">Google Drive Connection</h2>
            <span
              className={`text-xs font-medium ${
                driveConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {driveConnected ? 'Connected' : 'Not Connected'}
            </span>
          </div>

          <div className="mt-3 space-y-1.5 text-sm text-[#94A3B8]">
            <div>
              Account: <span className="text-[#E2E8F0]">{driveUserEmail ?? 'Sign in via Input Files or top bar'}</span>
            </div>
            <div>
              Folder Mapping:{' '}
              <span className="text-[#E2E8F0]">
                {foldersConfigured ? 'Input, Template, and Output folders selected' : 'Folders not fully mapped yet'}
              </span>
            </div>
          </div>

          <div className="mt-5">
            <button
              type="button"
              onClick={() => onNavigate('inputs')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-400 hover:text-blue-300"
            >
              <span>Manage Drive folders &amp; inputs</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">DaVinci Resolve Worker</h2>
            <span
              className={`text-xs font-medium ${
                worker?.status === 'online'
                  ? 'text-emerald-400'
                  : worker?.status === 'busy'
                    ? 'text-blue-400'
                    : 'text-amber-400'
              }`}
            >
              {worker?.status === 'online'
                ? 'Online & Ready'
                : worker?.status === 'busy'
                  ? 'Rendering Active Job'
                  : 'Worker Offline'}
            </span>
          </div>

          <div className="mt-3 space-y-1.5 text-sm text-[#94A3B8]">
            <div>
              Workstation: <span className="text-[#E2E8F0]">{worker?.hostname ?? 'Not connected'}</span>
            </div>
            <div>
              Resolve API:{' '}
              <span className="text-[#E2E8F0]">
                {worker?.resolveConnected
                  ? worker.resolveVersion
                  : 'Requires separate local Python worker on a Resolve workstation'}
              </span>
            </div>
          </div>

          <div className="mt-5">
            <button
              type="button"
              onClick={() => onNavigate('worker')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-purple-400 hover:text-purple-300"
            >
              <span>Open Worker Setup &amp; Health</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Latest Completed & Next Queued */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Latest Completed Video</h2>
          {summary?.latestCompleted ? (
            <div className="mt-4 space-y-3">
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-medium text-[#F8FAFC]">{summary.latestCompleted.outputMp4Name}</span>
                <span className="font-mono text-xs tabular-nums text-[#94A3B8]">
                  {summary.latestCompleted.timelineSummary
                    ? formatTimecode(summary.latestCompleted.timelineSummary.finalVideoDurationSec)
                    : 'Verified'}
                </span>
              </div>
              <div className="text-xs text-[#94A3B8]">
                <span>{summary.latestCompleted.outputDrpName}</span>
                <span className="mx-2" aria-hidden="true">·</span>
                <span className="tabular-nums">
                  Completed {summary.latestCompleted.completedAt ? new Date(summary.latestCompleted.completedAt).toLocaleString() : ''}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 pt-1">
                {summary.latestCompleted.outputMp4Url && (
                  <a
                    href={summary.latestCompleted.outputMp4Url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300"
                  >
                    <span>Open MP4 in Drive</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {summary.latestCompleted.outputDrpUrl && (
                  <a
                    href={summary.latestCompleted.outputDrpUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-400 hover:text-purple-300"
                  >
                    <span>Open .drp Project</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-4 text-sm text-[#64748B]">
              No completed renders yet. Outputs appear here only after the DaVinci Resolve worker
              verifies both the rendered MP4 and saved .drp upload in Google Drive.
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Next Queued Job</h2>
          {summary?.nextQueued ? (
            <div className="mt-4 space-y-2.5">
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-medium text-[#F8FAFC]">{summary.nextQueued.baseName}</span>
                <span className="font-mono text-xs tabular-nums text-blue-400">
                  {summary.nextQueued.status}
                </span>
              </div>
              <div className="text-xs text-[#94A3B8]">
                <span>{summary.nextQueued.imageFile.name}</span>
                <span className="mx-2" aria-hidden="true">·</span>
                <span>{summary.nextQueued.audioFile.name}</span>
                <span className="mx-2" aria-hidden="true">·</span>
                <span>{summary.nextQueued.srtFile.name}</span>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('queue')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300"
                >
                  <span>Inspect queue &amp; stage logs</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 text-sm text-[#64748B]">
              Queue is empty. Validate a 3-file input set (1 image, 1 audio, 1 SRT) in Input Files to
              add a production job.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
