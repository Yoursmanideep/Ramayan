import { useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DriveBrowserModal } from '../components/DriveBrowserModal';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import {
  discoverDriveStructure,
  queueJob,
  triggerMonitorScan,
} from '../services/apiClient';
import { classifyInputFileRole, formatBytes, validateInputFileSet } from '../shared/inputValidator';
import { parseAndValidateSrt } from '../shared/srtParser';
import { calculateTimelinePlan, deriveOutputNames, formatTimecode } from '../shared/timelineRules';
import type {
  DriveFolderMapping,
  DriveItemRef,
  DriveMonitorStatus,
  InputFileMeta,
  InputValidationResult,
  JobRecord,
  SrtValidationResult,
  StudioConfig,
} from '../shared/types';

interface InputFilesPageProps {
  config: StudioConfig;
  monitor: DriveMonitorStatus | null;
  driveConnected: boolean;
  driveUserEmail: string | null;
  onSignInDrive: () => Promise<void>;
  onSignOutDrive: () => Promise<void>;
  onUpdateFolders: (folders: DriveFolderMapping) => Promise<void>;
  onConfigReplaced: (nextConfig: StudioConfig) => void;
  onRefresh: () => Promise<void>;
  onJobQueued: (job: JobRecord) => void;
}

type FolderSlotKey =
  | 'mainFolder'
  | 'introFolder'
  | 'outroFolder'
  | 'layerFolder'
  | 'inputFolder'
  | 'completedFolder'
  | 'archiveFolder';

const FOLDER_SLOTS: Array<{
  key: FolderSlotKey;
  label: string;
  mode: 'folder' | 'drp';
  hint: string;
}> = [
  {
    key: 'mainFolder',
    label: 'Root Folder (VIDEO_AUTOMATION/)',
    mode: 'folder',
    hint: 'Select your root VIDEO_AUTOMATION folder to auto-map STATIC, LAYER, INCOMING, and COMPLETED.',
  },
  {
    key: 'introFolder',
    label: 'STATIC / intro Folder',
    mode: 'folder',
    hint: 'Must contain one intro video (e.g. intro.mp4) played once at 00:00.',
  },
  {
    key: 'outroFolder',
    label: 'STATIC / outro Folder',
    mode: 'folder',
    hint: 'Must contain one silent outro video (e.g. outro1.mp4) appended after main audio.',
  },
  {
    key: 'layerFolder',
    label: 'LAYER Folder',
    mode: 'folder',
    hint: 'Contains layer_audio.mp3 and layer_video.mp4 overlaid during the main image section.',
  },
  {
    key: 'inputFolder',
    label: 'INCOMING Folder (Auto-Monitored)',
    mode: 'folder',
    hint: 'Monitored continuously for project subfolders (project001/, project002/, ...).',
  },
  {
    key: 'completedFolder',
    label: 'COMPLETED Output Folder',
    mode: 'folder',
    hint: 'Receives finished <srtName>.mp4 videos rendered locally via FFmpeg.',
  },
  {
    key: 'archiveFolder',
    label: 'ARCHIVED Folder (Post-Render Move)',
    mode: 'folder',
    hint: 'Once a video completes, its INCOMING project folder is automatically moved here.',
  },
];

export function InputFilesPage({
  config,
  monitor,
  driveConnected,
  driveUserEmail,
  onSignInDrive,
  onSignOutDrive,
  onUpdateFolders,
  onConfigReplaced,
  onRefresh,
  onJobQueued,
}: InputFilesPageProps) {
  const [browserTarget, setBrowserTarget] = useState<{
    key: FolderSlotKey;
    label: string;
    mode: 'folder' | 'drp';
  } | null>(null);

  const [discovering, setDiscovering] = useState(false);
  const [scanningDrive, setScanningDrive] = useState(false);
  const [driveMessage, setDriveMessage] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);

  const [files, setFiles] = useState<InputFileMeta[]>([]);
  const [validation, setValidation] = useState<InputValidationResult | null>(null);
  const [srtValidation, setSrtValidation] = useState<SrtValidationResult | null>(null);
  const [srtRawText, setSrtRawText] = useState<string>('');
  const [mainAudioDurationSec, setMainAudioDurationSec] = useState<number>(240);
  const [customJobName, setCustomJobName] = useState<string>('');
  const [allowRerun, setAllowRerun] = useState<boolean>(false);
  const [duplicateJob] = useState<JobRecord | null>(null);

  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueSuccess, setQueueSuccess] = useState<string | null>(null);
  const [confirmQueueOpen, setConfirmQueueOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSelectDriveItem = async (item: DriveItemRef) => {
    if (!browserTarget) return;
    const key = browserTarget.key;
    setBrowserTarget(null);
    setDriveError(null);
    setDriveMessage(null);

    if (key === 'mainFolder') {
      setDiscovering(true);
      try {
        const res = await discoverDriveStructure(item);
        onConfigReplaced(res.config);
        setDriveMessage(
          res.warnings.length > 0
            ? `Mapped VIDEO_AUTOMATION with notes: ${res.warnings.join(' ')}`
            : `Auto-discovered STATIC/intro, STATIC/outro, LAYER, INCOMING, and COMPLETED inside "${item.name}".`
        );
        await onRefresh();
      } catch (err) {
        setDriveError(err instanceof Error ? err.message : 'Auto-discovery failed.');
      } finally {
        setDiscovering(false);
      }
      return;
    }

    const nextFolders: DriveFolderMapping = {
      ...config.driveFolders,
      [key]: item,
    };
    await onUpdateFolders(nextFolders);
  };

  const handleAutoDiscoverCurrentRoot = async () => {
    if (!config.driveFolders.mainFolder) return;
    setDiscovering(true);
    setDriveError(null);
    setDriveMessage(null);
    try {
      const res = await discoverDriveStructure(config.driveFolders.mainFolder);
      onConfigReplaced(res.config);
      setDriveMessage(
        res.warnings.length > 0
          ? `Discovered with warnings: ${res.warnings.join(' ')}`
          : 'All STATIC, LAYER, INCOMING, and COMPLETED folders mapped and verified.'
      );
      await onRefresh();
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to auto-discover subfolders.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleScanIncomingNow = async () => {
    setScanningDrive(true);
    setDriveError(null);
    setDriveMessage(null);
    try {
      const res = await triggerMonitorScan();
      setDriveMessage(
        `Scan completed: ${res.monitor.discoveredProjects.length} project folder(s) found in INCOMING/.`
      );
      await onRefresh();
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Unable to scan INCOMING folder.');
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
        id: 'fixture_img_p1',
        name: 'image.jpg',
        mimeType: 'image/jpeg',
        size: 3_420_160,
        modifiedTime: now,
        role: 'image',
      },
      {
        id: 'fixture_aud_p1',
        name: 'main_audio.mp3',
        mimeType: 'audio/mpeg',
        size: 4_840_000,
        modifiedTime: now,
        role: 'audio',
        durationSec: 240,
      },
      {
        id: 'fixture_srt_p1',
        name: 'subtitles.srt',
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
    setCustomJobName('project001');
    setQueueError(null);
    setQueueSuccess(null);
  };

  const timelinePlan = calculateTimelinePlan({
    introDurationSec: config.templateMapping.introDurationSec,
    mainAudioDurationSec,
    conclusionDurationSec: config.templateMapping.conclusionDurationSec,
    dynamicLayerMode: true,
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
        `Job "${job.baseName}" validated and added to queue (${job.outputMp4Name}).`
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
      {/* Google Drive Structure Mapping */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
              Google Drive Folder Mapping (VIDEO_AUTOMATION/)
            </h1>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Select your <code className="font-mono text-xs text-[#E2E8F0]">VIDEO_AUTOMATION</code>{' '}
              root folder to automatically map <code className="font-mono text-xs">STATIC/intro</code>,{' '}
              <code className="font-mono text-xs">STATIC/outro</code>,{' '}
              <code className="font-mono text-xs">LAYER</code>,{' '}
              <code className="font-mono text-xs">INCOMING</code>, and{' '}
              <code className="font-mono text-xs">COMPLETED</code>. Original Drive files are never modified or deleted.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {config.driveFolders.mainFolder && driveConnected && (
              <button
                type="button"
                disabled={discovering}
                onClick={handleAutoDiscoverCurrentRoot}
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-500/25 disabled:opacity-50"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                <span>{discovering ? 'Discovering...' : 'Re-Discover Subfolders'}</span>
              </button>
            )}

            {driveConnected ? (
              <div className="flex items-center gap-3">
                <span className="text-xs text-emerald-400">
                  {driveUserEmail ? `Connected · ${driveUserEmail}` : monitor?.authDetail || 'Drive Connected'}
                </span>
                {driveUserEmail && (
                  <button
                    type="button"
                    onClick={onSignOutDrive}
                    className="rounded-lg border border-[#242438] bg-[#141420] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1F1F2E]"
                  >
                    Disconnect
                  </button>
                )}
              </div>
            ) : (
              <GoogleSignInButton onClick={onSignInDrive} />
            )}
          </div>
        </div>

        {driveMessage && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-3.5 text-sm text-emerald-300">
            {driveMessage}
          </div>
        )}
        {driveError && (
          <div className="mt-4 rounded-lg border border-red-500/30 bg-red-950/25 p-3.5 text-sm text-red-300">
            {driveError}
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {FOLDER_SLOTS.map((slot) => {
            const selected = config.driveFolders[slot.key];
            return (
              <div
                key={slot.key}
                className="flex flex-col justify-between rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-4"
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
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#242438] bg-[#141420] px-2.5 py-1 text-xs font-medium text-[#E2E8F0] hover:bg-[#1F1F2E] disabled:cursor-not-allowed disabled:opacity-45 shrink-0"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-purple-400" />
                    <span>Browse</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Automated INCOMING/ Batch Monitor */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-lg font-semibold text-[#F8FAFC]">
              Automatic INCOMING/ Batch Monitor
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Watches <code className="font-mono text-xs">INCOMING/&lt;project&gt;/</code> subfolders,
              triggers with <strong className="text-[#F5F5FA]">2 files (WAV/MP3 + SRT)</strong> and automatically pulls the matching Shloka image from <code className="font-mono text-xs text-purple-300">IMAGES/&lt;Kanda&gt;/Sarga X/</code> (or uses an image uploaded inside INCOMING).
            </p>
          </div>

          <button
            type="button"
            disabled={!driveConnected || !config.driveFolders.inputFolder || scanningDrive}
            onClick={handleScanIncomingNow}
            className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanningDrive || monitor?.scanning ? 'animate-spin' : ''}`} />
            <span>Scan INCOMING Now</span>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3.5">
            <div className="text-xs text-[#64748B]">STATIC / intro</div>
            <div className="mt-1 truncate font-mono text-xs text-[#F1F5F9]">
              {monitor?.staticAssets.introName ?? 'Pending scan'}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3.5">
            <div className="text-xs text-[#64748B]">STATIC / outro</div>
            <div className="mt-1 truncate font-mono text-xs text-[#F1F5F9]">
              {monitor?.staticAssets.outroName ?? 'Pending scan'}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3.5">
            <div className="text-xs text-[#64748B]">LAYER / Audio</div>
            <div className="mt-1 truncate font-mono text-xs text-[#F1F5F9]">
              {monitor?.staticAssets.layerAudioName ?? 'None'}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-3.5">
            <div className="text-xs text-[#64748B]">LAYER / Video</div>
            <div className="mt-1 truncate font-mono text-xs text-[#F1F5F9]">
              {monitor?.staticAssets.layerVideoName ?? 'None'}
            </div>
          </div>
        </div>

        {monitor?.lastError && (
          <div className="mt-4 rounded-lg border border-purple-500/30 bg-purple-950/20 p-3 text-xs text-purple-200">
            Monitor note: {monitor.lastError}
          </div>
        )}

        <div className="mt-5 overflow-x-auto rounded-lg border border-[#1F1F2E]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-[#1F1F2E] bg-[#0A0A10] text-xs font-medium text-[#94A3B8]">
              <tr>
                <th className="px-4 py-3">Project Folder</th>
                <th className="px-4 py-3">Files</th>
                <th className="px-4 py-3">Monitor State</th>
                <th className="px-4 py-3">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F1F2E] bg-[#0C0C12]">
              {!monitor || monitor.discoveredProjects.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-[#64748B]">
                    No subfolders discovered in INCOMING/ yet. Map your Drive folders and click Scan
                    INCOMING Now, or let the background monitor poll automatically.
                  </td>
                </tr>
              ) : (
                monitor.discoveredProjects.map((proj) => (
                  <tr key={proj.folderId} className="hover:bg-[#171C28]">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[#F1F5F9]">
                      INCOMING/{proj.folderName}/
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-[#94A3B8]">
                      {proj.fileCount}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      <span
                        className={
                          proj.state === 'completed'
                            ? 'text-emerald-400'
                            : proj.state === 'failed' || proj.state === 'invalid'
                              ? 'text-red-400'
                              : proj.state === 'waiting-upload'
                                ? 'text-purple-300'
                                : 'text-purple-400'
                        }
                      >
                        {proj.state}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#CBD5E1]">{proj.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manual 3-File Validator / Local Test */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h2 className="text-lg font-semibold text-[#F8FAFC]">
              Manual 3-File Inspection &amp; Validation
            </h2>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Inspect a local 3-file project set (1 image, 1 main audio, 1 SRT) to verify SRT timing
              and timeline math before batch runs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#242438] bg-[#141420] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#1F1F2E]">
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
              className="rounded-lg border border-[#242438] bg-[#141420] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:bg-[#1F1F2E] hover:text-[#E2E8F0]"
            >
              Load Sample 3-File Kit
            </button>
          </div>
        </div>

        <div className="mt-6 overflow-x-auto rounded-lg border border-[#1F1F2E]">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-[#1F1F2E] bg-[#0A0A10] text-xs font-medium text-[#94A3B8]">
              <tr>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Filename</th>
                <th className="px-4 py-3 text-right">Size</th>
                <th className="px-4 py-3">Modified</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F1F2E] bg-[#0C0C12]">
              {files.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-[#64748B]">
                    No local files inspected. Use the Automatic INCOMING Monitor above for Drive
                    projects, or select 3 local files here to test validation.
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

        {validation && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-4 rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-5">
              <h3 className="text-sm font-semibold text-[#F1F5F9]">
                Audio Duration &amp; Output Naming
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="input-audio-duration" className="block text-xs font-medium text-[#94A3B8]">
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
                    className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#161B26] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC] focus:border-purple-500 focus:outline-none"
                  />
                  <div className="mt-1 font-mono text-xs tabular-nums text-[#64748B]">
                    Timecode: {formatTimecode(mainAudioDurationSec)} · Intro:{' '}
                    {formatTimecode(config.templateMapping.introDurationSec)}
                  </div>
                </div>

                <div>
                  <label htmlFor="custom-job-name" className="block text-xs font-medium text-[#94A3B8]">
                    Project Name
                  </label>
                  <input
                    id="custom-job-name"
                    type="text"
                    placeholder="project001"
                    value={customJobName}
                    onChange={(e) => setCustomJobName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#161B26] px-3 py-2 text-sm text-[#F8FAFC] focus:border-purple-500 focus:outline-none"
                  />
                  {outputPreview && (
                    <div className="mt-1 font-mono text-xs text-[#94A3B8]">
                      {outputPreview.baseName}.mp4
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-5">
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
                        Timeline ready: Main image = {formatTimecode(timelinePlan.middleImageDurationSec)},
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
                  className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-45"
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
        title="Queue Validated Video Job?"
        description={
          outputPreview
            ? `This will queue ${outputPreview.baseName} for local FFmpeg rendering (${outputPreview.baseName}.mp4).`
            : 'Queue this validated job?'
        }
        confirmLabel="Queue Job"
        onConfirm={handleConfirmQueue}
        onCancel={() => setConfirmQueueOpen(false)}
      />
    </div>
  );
}
