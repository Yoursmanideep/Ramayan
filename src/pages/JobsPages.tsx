import { useState } from 'react';
import { ExternalLink, RotateCw, XCircle } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { formatTimecode } from '../shared/timelineRules';
import type { JobRecord, JobStatus } from '../shared/types';

const PIPELINE_STAGES: JobStatus[] = [
  'Waiting for files',
  'Validating inputs',
  'Downloading files',
  'Opening Resolve',
  'Replacing image',
  'Replacing audio',
  'Adjusting timeline',
  'Importing subtitles',
  'Saving project',
  'Rendering video',
  'Uploading outputs',
  'Completed',
  'Failed',
];

interface JobsPageProps {
  mode: 'queue' | 'completed' | 'failed';
  jobs: JobRecord[];
  onRetryJob: (jobId: string) => Promise<void>;
  onCancelJob: (jobId: string) => Promise<void>;
}

export function JobsPage({ mode, jobs, onRetryJob, onCancelJob }: JobsPageProps) {
  const [expandedLogsId, setExpandedLogsId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    type: 'retry' | 'cancel';
    job: JobRecord;
  } | null>(null);

  const filtered = jobs.filter((job) => {
    if (mode === 'completed') return job.status === 'Completed';
    if (mode === 'failed') return job.status === 'Failed';
    return job.status !== 'Completed' && job.status !== 'Failed';
  });

  const heading =
    mode === 'queue'
      ? 'Processing Queue'
      : mode === 'completed'
        ? 'Completed Videos'
        : 'Failed Jobs';

  const subtitle =
    mode === 'queue'
      ? 'Tracks active and queued projects sequentially from INCOMING/ validation through local FFmpeg rendering and COMPLETED/ upload.'
      : mode === 'completed'
        ? 'Verified MP4 outputs uploaded to Google Drive COMPLETED/.'
        : 'Preserved inputs and full diagnostic logs for jobs that stopped or failed validation.';

  const handleConfirm = async () => {
    if (!confirmAction) return;
    const { type, job } = confirmAction;
    setConfirmAction(null);
    if (type === 'retry') {
      await onRetryJob(job.id);
    } else {
      await onCancelJob(job.id);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">{heading}</h1>
        <p className="mt-1 text-sm text-[#94A3B8]">{subtitle}</p>

        {mode === 'queue' && (
          <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#64748B]">
            <span>Pipeline stages:</span>
            {PIPELINE_STAGES.slice(0, -1).map((stage, idx) => (
              <span key={stage}>
                {idx > 0 && <span className="mr-3 text-[#334155]">·</span>}
                {stage}
              </span>
            ))}
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-10 text-center text-sm text-[#64748B]">
          {mode === 'queue'
            ? 'No active or queued jobs. Inspect and queue a 3-file input set from Input Files.'
            : mode === 'completed'
              ? 'No completed videos yet. Jobs appear here only after both .drp and .mp4 uploads are verified.'
              : 'No failed jobs recorded.'}
        </section>
      ) : (
        <div className="space-y-4">
          {filtered.map((job) => {
            const logsOpen = expandedLogsId === job.id;
            return (
              <article
                key={job.id}
                className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5"
              >
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="text-base font-semibold text-[#F8FAFC]">{job.baseName}</h2>
                      <span
                        className={`font-mono text-xs font-medium ${
                          job.status === 'Completed'
                            ? 'text-emerald-400'
                            : job.status === 'Failed'
                              ? 'text-red-400'
                              : 'text-purple-400'
                        }`}
                      >
                        {job.status}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-[#94A3B8]">
                        {job.progress}%
                      </span>
                    </div>

                    <div className="text-xs text-[#94A3B8]">{job.currentStage}</div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs text-[#64748B]">
                      <span>Inputs: {job.imageFile.name} · {job.audioFile.name} · {job.srtFile.name}</span>
                      <span>·</span>
                      <span>
                        Output: {job.outputMp4Name}
                        {job.outputDrpName ? ` · ${job.outputDrpName}` : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-[#64748B]">
                      <span>Created: {new Date(job.createdAt).toLocaleString()}</span>
                      {job.startedAt && <span>Started: {new Date(job.startedAt).toLocaleString()}</span>}
                      {job.completedAt && (
                        <span>Finished: {new Date(job.completedAt).toLocaleString()}</span>
                      )}
                      {job.timelineSummary && (
                        <span>
                          Timeline: {formatTimecode(job.timelineSummary.finalVideoDurationSec)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {job.outputMp4Url && (
                      <a
                        href={job.outputMp4Url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
                      >
                        <span>MP4 in Drive</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    {job.outputDrpUrl && (
                      <a
                        href={job.outputDrpUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#141420] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1F1F2E]"
                      >
                        <span>.drp in Drive</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    {job.status === 'Failed' && (
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ type: 'retry', job })}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        <span>Retry Job</span>
                      </button>
                    )}
                    {job.status !== 'Completed' && job.status !== 'Failed' && (
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ type: 'cancel', job })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-950/20 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/40"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedLogsId(logsOpen ? null : job.id)}
                      className="rounded-lg border border-[#242438] bg-[#141420] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1F1F2E]"
                    >
                      {logsOpen ? 'Hide Logs' : `Logs (${job.logs.length})`}
                    </button>
                  </div>
                </div>

                {/* Progress Bar */}
                {job.status !== 'Completed' && job.status !== 'Failed' && (
                  <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-[#1E2433]">
                    <div
                      className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all"
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>
                )}

                {job.errorDetails && (
                  <div className="mt-3 rounded-lg border border-red-500/30 bg-red-950/25 px-3.5 py-2.5 text-xs text-red-300">
                    {job.errorDetails}
                  </div>
                )}

                {logsOpen && (
                  <div className="mt-4 space-y-1.5 rounded-lg border border-[#1F1F2E] bg-[#0D1016] p-3.5 font-mono text-xs">
                    {job.logs.map((entry, idx) => (
                      <div key={`${entry.timestamp}-${idx}`} className="flex gap-2.5">
                        <span className="shrink-0 tabular-nums text-[#64748B]">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                        <span className="shrink-0 text-purple-400">[{entry.stage}]</span>
                        <span
                          className={
                            entry.level === 'error'
                              ? 'text-red-300'
                              : entry.level === 'warn'
                                ? 'text-purple-300'
                                : 'text-[#CBD5E1]'
                          }
                        >
                          {entry.message}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === 'retry' ? 'Retry Failed Job?' : 'Cancel Active Job?'}
        description={
          confirmAction?.type === 'retry'
            ? `Re-queue "${confirmAction.job.baseName}" with its preserved input files and logs?`
            : `Cancel "${confirmAction?.job.baseName}" and mark it as Failed?`
        }
        confirmLabel={confirmAction?.type === 'retry' ? 'Retry Job' : 'Cancel Job'}
        destructive={confirmAction?.type === 'cancel'}
        onConfirm={handleConfirm}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
