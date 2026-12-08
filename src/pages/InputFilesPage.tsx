import { useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DriveBrowserModal } from '../components/DriveBrowserModal';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { queueJob, scanDriveInputFolder } from '../services/apiClient';
import { classifyInputFileRole, formatBytes, validateInputFileSet } from '../shared/inputValidator';
import { parseAndValidateSrt } from '../shared/srtParser';
import { calculateTimelinePlan, deriveOutputNames, formatTimecode } from '../shared/timelineRules';
import type {
  DriveFolderMapping,
  DriveItemRef,
  InputFileMeta,
  InputValidationResult,
  JobRecord,
  SrtValidationResult,
  StudioConfig,
} from '../shared/types';

interface InputFilesPageProps {
  config: StudioConfig;
  driveConnected: boolean;
  driveUserEmail: string | null;
  onSignInDrive: () => Promise<void>;
  onSignOutDrive: () => Promise<void>;
  onUpdateFolders: (folders: DriveFolderMapping) => Promise<void>;
  onJobQueued: (job: JobRecord) => void;
}

type FolderSlotKey = keyof DriveFolderMapping;

const FOLDER_SLOTS: Array<{
  key: FolderSlotKey;
  label: string;
  mode: 'folder' | 'drp';
  hint: string;
}> = [
  {
    key: 'mainFolder',
    label: 'Main Automation Folder',
    mode: 'folder',
    hint: 'Top-level Google Drive folder containing your episode workflow.',
  },
  {
    key: 'inputFolder',
    label: 'Input Folder',
    mode: 'folder',
    hint: 'Must contain strictly 1 image, 1 main audio, and 1 SRT file.',
  },
  {
    key: 'templateFile',
    label: 'Original DaVinci Resolve Template (.drp)',
    mode: 'drp',
    hint: 'Preserved read-only; worker always edits a separate working copy.',
  },
  {
    key: 'processingFolder',
    label: 'Processing Folder',
    mode: 'folder',
    hint: 'Active working files during download and render stages.',
  },
  {
    key: 'completedFolder',
    label: 'Completed Output Folder',
    mode: 'folder',
    hint: 'Destination for verified _Project.drp and _Final.mp4 outputs.',
  },
  {
    key: 'failedFolder',
    label: 'Failed Jobs Folder',
    mode: 'folder',
    hint: 'Preserves inputs and logs when a render fails for safe retry.',
  },
];

export function InputFilesPage({
  config,
  driveConnected,
  driveUserEmail,
  onSignInDrive,
  onSignOutDrive,
  onUpdateFolders,
  onJobQueued,
}: InputFilesPageProps) {
  const [browserTarget, setBrowserTarget] = useState<{
    key: FolderSlotKey;
    label: string;
    mode: 'folder' | 'drp';
  } | null>(null);

  const [scanningDrive, setScanningDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);

  const [files, setFiles] = useState<InputFileMeta[]>([]);
  const [validation, setValidation] = useState<InputValidationResult | null>(null);
  const [srtValidation, setSrtValidation] = useState<SrtValidationResult | null>(null);
  const [srtRawText, setSrtRawText] = useState<string>('');
  const [mainAudioDurationSec, setMainAudioDurationSec] = useState<number>(240);
  const [customJobName, setCustomJobName] = useState<string>('');
  const [allowRerun, setAllowRerun] = useState<boolean>(false);
  const [duplicateJob, setDuplicateJob] = useState<JobRecord | null>(null);

  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueSuccess, setQueueSuccess] = useState<string | null>(null);
  const [confirmQueueOpen, setConfirmQueueOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSelectDriveItem = async (item: DriveItemRef) => {
    if (!browserTarget) return;
    const nextFolders: DriveFolderMapping = {
      ...config.driveFolders,
      [browserTarget.key]: item,
    };
    setBrowserTarget(null);
    await onUpdateFolders(nextFolders);
  };

  const handleScanDriveFolder = async () => {
    if (!config.driveFolders.inputFolder) {
      setDriveError('Select an Input Folder first.');
      return;
    }
    setScanningDrive(true);
    setDriveError(null);
    setQueueError(null);
    setQueueSuccess(null);

    try {
      const result = await scanDriveInputFolder(config.driveFolders.inputFolder.id);
      setFiles(result.files);
      setValidation(result.validation);
      setSrtValidation(result.srtValidation);
      setSrtRawText(result.srtValidation?.rawText ?? '');
      setDuplicateJob(result.duplicateJob);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to scan Google Drive Input Folder.');
    } finally {
      setScanningDrive(false);
    }
  };

  const readAudioDuration = (file: File): Promise<number> => {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
        URL.revokeObjectURL(url);
        resolve(dur > 0 ? dur : 240);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(240);
      };
      audio.src = url;
    });
  };

  const handleLocalFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    if (selected.length === 0) return;

    setDriveError(null);
    setQueueError(null);
    setQueueSuccess(null);
    setDuplicateJob(null);

    const metas: InputFileMeta[] = [];
    let detectedAudioDuration = mainAudioDurationSec;
    let detectedSrtText = '';

    for (const f of selected) {
      const role = classifyInputFileRole(f.name, f.type);
      const meta: InputFileMeta = {
        id: `local_${f.name}_${f.size}_${f.lastModified}`,
        name: f.name,
        mimeType: f.type || 'application/octet-stream',
        size: f.size,
        modifiedTime: new Date(f.lastModified).toISOString(),
        role,
      };
      if (role === 'audio') {
        detectedAudioDuration = await readAudioDuration(f);
        meta.durationSec = detectedAudioDuration;
      }
      if (role === 'srt') {
        detectedSrtText = await f.text();
      }
      metas.push(meta);
    }

    const fileVal = validateInputFileSet(metas);
    const srtVal = detectedSrtText
      ? parseAndValidateSrt(detectedSrtText, detectedAudioDuration)
      : null;

    setFiles(metas);
    setValidation(fileVal);
    setMainAudioDurationSec(detectedAudioDuration);
    setSrtRawText(detectedSrtText);
    setSrtValidation(srtVal);
    event.target.value = '';
  };

  const handleLoadValidationFixture = () => {
    const sampleSrt = [
      '1',
      '00:00:02,000 --> 00:00:06,500',
      'In the radiant city of Ayodhya on the banks of the Sarayu,',
      '',
      '2',
      '00:00:07,000 --> 00:00:12,000',
      'Sri Rama stood with calm resolve before the royal assembly.',
    ].join('\n');

    const now = new Date().toISOString();
    const fixtureFiles: InputFileMeta[] = [
      {
        id: 'fixture_img_s1_sh3',
        name: 'S1_Sh3.png',
        mimeType: 'image/png',
        size: 3_420_160,
        modifiedTime: now,
        role: 'image',
      },
      {
        id: 'fixture_aud_s1_sh3',
        name: 'S1_Sh3_Narration.wav',
        mimeType: 'audio/wav',
        size: 23_040_000,
        modifiedTime: now,
        role: 'audio',
        durationSec: 240,
      },
      {
        id: 'fixture_srt_s1_sh3',
        name: 'S1_Sh3.srt',
        mimeType: 'application/x-subrip',
        size: new Blob([sampleSrt]).size,
        modifiedTime: now,
        role: 'srt',
      },
    ];

    setFiles(fixtureFiles);
    setValidation(validateInputFileSet(fixtureFiles));
    setMainAudioDurationSec(240);
    setSrtRawText(sampleSrt);
    setSrtValidation(parseAndValidateSrt(sampleSrt, 240));
    setDuplicateJob(null);
    setQueueError(null);
    setQueueSuccess(null);
  };

  const timelinePlan = calculateTimelinePlan({
    introDurationSec: config.templateMapping.introDurationSec,
    mainAudioDurationSec,
    conclusionDurationSec: config.templateMapping.conclusionDurationSec,
    secondAudioStartSec: config.templateMapping.secondAudioStartSec,
    secondAudioDurationSec: config.templateMapping.secondAudioDurationSec,
    overlayTracks: config.templateMapping.overlayTracks,
    templateMapping: config.templateMapping,
  });

  const canQueue = Boolean(
    validation?.valid &&
      srtValidation?.valid &&
      timelinePlan.valid &&
      (!duplicateJob || allowRerun)
  );

  const outputPreview = validation?.imageFile
    ? deriveOutputNames(validation.imageFile.name, customJobName)
    : null;

  const handleConfirmQueue = async () => {
    setConfirmQueueOpen(false);
    setSubmitting(true);
    setQueueError(null);
    setQueueSuccess(null);

    try {
      const job = await queueJob({
        files,
        mainAudioDurationSec,
        srtRawText,
        customJobName: customJobName.trim() || undefined,
        allowRerun,
      });
      setQueueSuccess(
        `Job "${job.baseName}" validated and added to queue (${job.outputDrpName} & ${job.outputMp4Name}).`
      );
      onJobQueued(job);
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : 'Failed to queue job.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Google Drive OAuth 2.0 Connection */}
      <section className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
              Google Drive Connection &amp; Folder Mapping
            </h1>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Connect with Google OAuth 2.0 to browse Drive folders, select your master .drp
              template, and scan incoming 3-file sets.
            </p>
          </div>

          <div className="shrink-0">
            {driveConnected ? (
              <div className="flex items-center gap-3">
                <span className="text-xs text-emerald-400">
                  Connected · {driveUserEmail}
                </span>
                <button
                  type="button"
                  onClick={onSignOutDrive}
                  className="rounded-lg border border-[#2D3548] bg-[#1A202C] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#242A38]"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <GoogleSignInButton onClick={onSignInDrive} />
            )}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {FOLDER_SLOTS.map((slot) => {
            const selected = config.driveFolders[slot.key];
            return (
              <div
                key={slot.key}
                className="flex flex-col justify-between rounded-lg border border-[#242A38] bg-[#10131A] p-4"
              >
                <div>
                  <div className="text-sm font-medium text-[#E2E8F0]">{slot.label}</div>
                  <div className="mt-1 text-xs text-[#64748B]">{slot.hint}</div>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#1E2433] pt-3">
                  <span className="truncate font-mono text-xs text-[#CBD5E1]">
                    {selected ? selected.name : 'Not selected'}
                  </span>
                  <button
                    type="button"
                    disabled={!driveConnected}
                    onClick={() => setBrowserTarget(slot)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#2D3548] bg-[#1A202C] px-2.5 py-1 text-xs font-medium text-[#E2E8F0] hover:bg-[#242A38] disabled:cursor-not-allowed disabled:opacity-45 shrink-0"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-blue-400" />
                    <span>Browse</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Input Set Inspection & Strict 3-File Validation */}
      <section className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-lg font-semibold text-[#F8FAFC]">
              Input Set Validation (1 Image · 1 Main Audio · 1 SRT)
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Refuses to silently select from multiple files or stale uploads. Every file type, SRT
              timestamp, and timeline duration must pass before queueing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={!driveConnected || !config.driveFolders.inputFolder || scanningDrive}
              onClick={handleScanDriveFolder}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningDrive ? 'animate-spin' : ''}`} />
              <span>Scan Drive Input Folder</span>
            </button>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#2D3548] bg-[#1A202C] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#242A38]">
              <Upload className="h-3.5 w-3.5 text-purple-400" />
              <span>Inspect Local 3-File Set</span>
              <input
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.mp3,.wav,.srt"
                onChange={handleLocalFilesSelected}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={handleLoadValidationFixture}
              className="rounded-lg border border-[#2D3548] bg-[#1A202C] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:bg-[#242A38] hover:text-[#E2E8F0]"
            >
              Load Sample 3-File Kit
            </button>
          </div>
        </div>

        {driveError && (
          <div className="mt-4 rounded-lg border border-red-500/30 bg-red-950/25 p-3.5 text-sm text-red-300">
            {driveError}
          </div>
        )}

        {/* File Table */}
        <div className="mt-6 overflow-x-auto rounded-lg border border-[#242A38]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-[#242A38] bg-[#10131A] text-xs font-medium text-[#94A3B8]">
              <tr>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Filename</th>
                <th className="px-4 py-3 text-right">Size</th>
                <th className="px-4 py-3">Modified</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38] bg-[#12161F]">
              {files.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-[#64748B]">
                    No files inspected yet. Scan your Google Drive Input Folder or select 3 local
                    files (PNG/JPG, MP3/WAV, SRT) to validate.
                  </td>
                </tr>
              ) : (
                files.map((file) => {
                  const isSupported = file.role !== 'unsupported';
                  return (
                    <tr key={file.id} className="hover:bg-[#171C28]">
                      <td className="px-4 py-3 font-mono text-xs uppercase text-[#CBD5E1]">
                        {file.role}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#F1F5F9]">{file.name}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#94A3B8]">
                        {formatBytes(file.size)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-[#94A3B8]">
                        {new Date(file.modifiedTime).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {isSupported ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Accepted</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-red-400">
                            <AlertCircle className="h-3.5 w-3.5" />
                            <span>Unsupported file type</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Duration, Naming & Validation Diagnostics */}
        {validation && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-4 rounded-lg border border-[#242A38] bg-[#10131A] p-5">
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Audio Duration &amp; Output Naming
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="input-audio-duration"
                    className="block text-xs font-medium text-[#94A3B8]"
                  >
                    Main Audio Duration (seconds)
                  </label>
                  <input
                    id="input-audio-duration"
                    type="number"
                    min={1}
                    value={mainAudioDurationSec}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setMainAudioDurationSec(val);
                      if (srtRawText) {
                        setSrtValidation(parseAndValidateSrt(srtRawText, val));
                      }
                    }}
                    className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#161B26] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC] focus:border-blue-500 focus:outline-none"
                  />
                  <div className="mt-1 font-mono text-xs tabular-nums text-[#64748B]">
                    Timecode: {formatTimecode(mainAudioDurationSec)} · Intro:{' '}
                    {formatTimecode(config.templateMapping.introDurationSec)}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="custom-job-name"
                    className="block text-xs font-medium text-[#94A3B8]"
                  >
                    Output Base Name (optional override)
                  </label>
                  <input
                    id="custom-job-name"
                    type="text"
                    placeholder={validation.imageFile?.name.replace(/\.[^/.]+$/, '') || 'S1_Sh3'}
                    value={customJobName}
                    onChange={(e) => setCustomJobName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#161B26] px-3 py-2 text-sm text-[#F8FAFC] focus:border-blue-500 focus:outline-none"
                  />
                  {outputPreview && (
                    <div className="mt-1 font-mono text-xs text-[#94A3B8]">
                      {outputPreview.drpName} · {outputPreview.mp4Name}
                    </div>
                  )}
                </div>
              </div>

              {duplicateJob && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 p-3 text-xs text-amber-300">
                  <div>
                    Duplicate set detected: already queued/completed as{' '}
                    <span className="font-semibold">{duplicateJob.baseName}</span> (
                    {duplicateJob.status}).
                  </div>
                  <label className="mt-2 inline-flex items-center gap-2 font-medium text-amber-200">
                    <input
                      type="checkbox"
                      checked={allowRerun}
                      onChange={(e) => setAllowRerun(e.target.checked)}
                      className="rounded border-amber-500 bg-transparent"
                    />
                    <span>Explicitly allow rerun for this identical input set</span>
                  </label>
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-lg border border-[#242A38] bg-[#10131A] p-5">
              <h3 className="text-sm font-semibold text-[#F1F5F9]">Validation Report</h3>

              <ul className="space-y-2 text-xs">
                {validation.errors.map((err) => (
                  <li key={err} className="flex items-start gap-2 text-red-400">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{err}</span>
                  </li>
                ))}

                {srtValidation && !srtValidation.valid &&
                  srtValidation.errors.map((err) => (
                    <li key={err} className="flex items-start gap-2 text-red-400">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>SRT: {err}</span>
                    </li>
                  ))}

                {!timelinePlan.valid && timelinePlan.error && (
                  <li className="flex items-start gap-2 text-red-400">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{timelinePlan.error}</span>
                  </li>
                )}

                {validation.valid && srtValidation?.valid && timelinePlan.valid && (
                  <>
                    <li className="flex items-start gap-2 text-emerald-400">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>Exact 3-file input set validated (1 image, 1 audio, 1 SRT).</span>
                    </li>
                    <li className="flex items-start gap-2 text-emerald-400">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="tabular-nums">
                        SRT validated cleanly: {srtValidation.cues.length} cues preserved verbatim.
                      </span>
                    </li>
                    <li className="flex items-start gap-2 text-emerald-400">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="tabular-nums">
                        Timeline ready: Middle image = {formatTimecode(timelinePlan.middleImageDurationSec)},
                        Total = {formatTimecode(timelinePlan.finalVideoDurationSec)}.
                      </span>
                    </li>
                  </>
                )}
              </ul>

              {queueError && (
                <div className="rounded-md border border-red-500/30 bg-red-950/30 p-2.5 text-xs text-red-300">
                  {queueError}
                </div>
              )}
              {queueSuccess && (
                <div className="rounded-md border border-emerald-500/30 bg-emerald-950/30 p-2.5 text-xs text-emerald-300">
                  {queueSuccess}
                </div>
              )}

              <div className="pt-2">
                <button
                  type="button"
                  disabled={!canQueue || submitting}
                  onClick={() => setConfirmQueueOpen(true)}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submitting ? 'Queueing Job...' : 'Queue Validated Job'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <DriveBrowserModal
        open={Boolean(browserTarget)}
        title={browserTarget ? `Select ${browserTarget.label}` : ''}
        mode={browserTarget?.mode ?? 'folder'}
        onSelect={handleSelectDriveItem}
        onClose={() => setBrowserTarget(null)}
      />

      <ConfirmDialog
        open={confirmQueueOpen}
        title="Queue Verified Automation Job?"
        description={
          outputPreview
            ? `This will queue ${outputPreview.baseName} using a separate copy of the .drp template and generate ${outputPreview.drpName} and ${outputPreview.mp4Name}. The original template will never be overwritten.`
            : 'Queue this validated job?'
        }
        confirmLabel="Queue Job"
        onConfirm={handleConfirmQueue}
        onCancel={() => setConfirmQueueOpen(false)}
      />
    </div>
  );
}
