import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Film,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UploadCloud,
  X,
  Youtube,
} from 'lucide-react';
import {
  AppSettings,
  NumberingMode,
  OperatingMode,
  SchedulingMode,
  VideoQueueItem,
  buildIitkSourceUrl,
  computeNextScheduledSlot,
  formatYouTubeTitle,
  parseVerseFromDriveFilename,
  validateYouTubeTags,
} from '../../lib/ramayanam';
import {
  listDriveCompletedForYouTube,
  previewIitkVerse,
  queueDriveMp4sForYouTube,
  saveSettings,
  type DriveCompletedFile,
  type VersePreviewResponse,
  type YouTubePlaylist,
} from '../../types/youtubeApi';

interface UploadStudioViewProps {
  settings: AppSettings;
  videos: VideoQueueItem[];
  playlists: YouTubePlaylist[];
  youtubeConnected: boolean;
  connectingYouTube: boolean;
  onConnectYouTube: () => void;
  onSettingsUpdated: (next: AppSettings) => void;
  onVideoCreated: (video: VideoQueueItem, updatedSettings: AppSettings) => void;
  onOpenQueueItem: (videoId: string) => void;
}

const TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
];

export function UploadStudioView({
  settings,
  videos,
  playlists,
  youtubeConnected,
  connectingYouTube,
  onConnectYouTube,
  onSettingsUpdated,
  onVideoCreated,
  onOpenQueueItem,
}: UploadStudioViewProps) {
  const [driveFiles, setDriveFiles] = useState<DriveCompletedFile[]>([]);
  const [driveFolderName, setDriveFolderName] = useState<string>('COMPLETED');
  const [driveLoading, setDriveLoading] = useState<boolean>(false);
  const [driveWarning, setDriveWarning] = useState<string | null>(null);
  const [selectedDriveIds, setSelectedDriveIds] = useState<string[]>([]);
  const [numberingMode, setNumberingMode] = useState<NumberingMode>(settings.numberingMode);
  const [kanda, setKanda] = useState<number>(settings.kandaNumber || 1);
  const [sarga, setSarga] = useState<number>(settings.nextSarga);
  const [shloka, setShloka] = useState<number>(settings.nextShloka);

  const [schedulingMode, setSchedulingMode] = useState<SchedulingMode>(settings.schedulingMode);
  const [operatingMode, setOperatingMode] = useState<OperatingMode>(settings.operatingMode);
  const [manualDate, setManualDate] = useState<string>('');
  const [manualTime, setManualTime] = useState<string>(settings.dailyTime || '06:00');
  const [timezone, setTimezone] = useState<string>(settings.timezone || 'Asia/Kolkata');

  const [playlistId, setPlaylistId] = useState<string>(settings.defaultPlaylistId);
  const [playlistTitle, setPlaylistTitle] = useState<string>(settings.defaultPlaylistTitle);
  const [madeForKids, setMadeForKids] = useState<boolean>(settings.madeForKids);
  const [audienceConfirmed, setAudienceConfirmed] = useState<boolean>(true);

  const [titleTemplate, setTitleTemplate] = useState<string>(settings.titleTemplate);
  const [customTitleOverride, setCustomTitleOverride] = useState<string>('');
  const [tags, setTags] = useState<string[]>(settings.defaultTags);
  const [newTagInput, setNewTagInput] = useState<string>('');
  const [showMetadataEditor, setShowMetadataEditor] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<VersePreviewResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<'verse' | 'description'>('verse');

  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadPhase, setUploadPhase] = useState<'uploading' | 'analyzing'>('uploading');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    video: VideoQueueItem;
    analysisError?: string;
  } | null>(null);

  useEffect(() => {
    setKanda(settings.kandaNumber || 1);
    setSarga(settings.nextSarga);
    setShloka(settings.nextShloka);
    setNumberingMode(settings.numberingMode);
    setSchedulingMode(settings.schedulingMode);
    setOperatingMode(settings.operatingMode);
    setTimezone(settings.timezone);
    setPlaylistId(settings.defaultPlaylistId);
    setPlaylistTitle(settings.defaultPlaylistTitle);
    setMadeForKids(settings.madeForKids);
    setTitleTemplate(settings.titleTemplate);
    setTags(settings.defaultTags);
  }, [settings]);

  const loadDriveCompleted = async () => {
    setDriveLoading(true);
    setDriveWarning(null);
    try {
      const res = await listDriveCompletedForYouTube();
      setDriveFiles(res.files || []);
      if (res.folder?.folderName) {
        setDriveFolderName(res.folder.folderName);
      }
      if (res.warning) {
        setDriveWarning(res.warning);
      }
    } catch (err) {
      setDriveWarning(
        err instanceof Error ? err.message : 'Unable to list Google Drive COMPLETED folder.'
      );
    } finally {
      setDriveLoading(false);
    }
  };

  useEffect(() => {
    void loadDriveCompleted();
  }, []);

  const toggleDriveFile = (file: DriveCompletedFile) => {
    setSelectedDriveIds((prev) => {
      const exists = prev.includes(file.id);
      const next = exists ? prev.filter((id) => id !== file.id) : [...prev, file.id];
      if (!exists && prev.length === 0) {
        const parsed = parseVerseFromDriveFilename(file.name);
        if (parsed.kanda) setKanda(parsed.kanda);
        if (parsed.sarga) setSarga(parsed.sarga);
        if (parsed.shloka) setShloka(parsed.shloka);
      }
      return next;
    });
  };

  const autoSlot = useMemo(() => {
    const existingPublish = videos
      .filter((v) =>
        ['DRAFT', 'METADATA READY', 'READY TO UPLOAD', 'UPLOADING', 'SCHEDULED'].includes(v.status)
      )
      .map((v) => v.publishAtUtc)
      .filter(Boolean);
    return computeNextScheduledSlot({
      existingPublishAtUtcList: existingPublish,
      dailyTime: settings.dailyTime,
      timezone,
      frequencyDays: settings.frequencyDays,
    });
  }, [videos, settings.dailyTime, settings.frequencyDays, timezone]);

  useEffect(() => {
    if (!manualDate) {
      setManualDate(autoSlot.scheduledDate);
    }
  }, [autoSlot.scheduledDate, manualDate]);

  const liveTitle = useMemo(() => {
    if (customTitleOverride.trim()) return customTitleOverride;
    return formatYouTubeTitle(titleTemplate, sarga, shloka);
  }, [customTitleOverride, titleTemplate, sarga, shloka]);

  const sourceUrl = useMemo(
    () => buildIitkSourceUrl(kanda, sarga, shloka, settings.sourceBaseUrl),
    [kanda, settings.sourceBaseUrl, sarga, shloka]
  );

  const tagValidation = useMemo(() => validateYouTubeTags(tags), [tags]);

  const handleStartNewSarga = async () => {
    const nextSargaVal = sarga + 1;
    setSarga(nextSargaVal);
    setShloka(1);
    setPreviewData(null);
    const updated = await saveSettings({
      kandaNumber: kanda,
      nextSarga: nextSargaVal,
      nextShloka: 1,
    });
    onSettingsUpdated(updated);
  };

  const handleNumberingModeChange = async (mode: NumberingMode) => {
    setNumberingMode(mode);
    const updated = await saveSettings({ numberingMode: mode });
    onSettingsUpdated(updated);
  };

  const handleSchedulingModeChange = async (mode: SchedulingMode) => {
    setSchedulingMode(mode);
    const updated = await saveSettings({ schedulingMode: mode });
    onSettingsUpdated(updated);
  };

  const handleOperatingModeChange = async (mode: OperatingMode) => {
    setOperatingMode(mode);
    const updated = await saveSettings({ operatingMode: mode });
    onSettingsUpdated(updated);
  };

  const handleSaveTitleTemplateAsDefault = async () => {
    const updated = await saveSettings({ titleTemplate });
    onSettingsUpdated(updated);
  };

  const handleAddTag = () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags([...tags, clean]);
    }
    setNewTagInput('');
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((t) => t !== tagToRemove));
  };

  const handlePreviewVerse = async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await previewIitkVerse({
        kanda,
        sarga,
        shloka,
        includeGemini: true,
        titleTemplate,
        descriptionTemplate: settings.descriptionTemplate,
        sourceBaseUrl: settings.sourceBaseUrl,
      });
      setPreviewData(res);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to fetch verse from IIT Kanpur Heritage.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setCreatedResult(null);

    const picked = driveFiles.filter((f) => selectedDriveIds.includes(f.id));
    if (picked.length === 0) {
      setSubmitError('Select one or more rendered .mp4 videos from Google Drive COMPLETED/.');
      return;
    }
    if (!audienceConfirmed) {
      setSubmitError('Please confirm the audience setting for this video.');
      return;
    }
    if (!tagValidation.valid) {
      setSubmitError(tagValidation.errors.join(' '));
      return;
    }
    if (schedulingMode === 'manual' && (!manualDate || !manualTime)) {
      setSubmitError('Please specify both date and time for manual scheduling.');
      return;
    }

    setSubmitting(true);
    setUploadProgress(50);
    setUploadPhase('analyzing');
    try {
      const res = await queueDriveMp4sForYouTube({
        files: picked.map((f) => ({
          driveFileId: f.id,
          name: f.name,
          sizeBytes: f.size,
          mimeType: f.mimeType,
          driveFileUrl: f.webViewLink,
        })),
        kanda,
        sarga,
        shloka,
        operatingMode,
        ...(schedulingMode === 'manual'
          ? { scheduledDate: manualDate, scheduledTime: manualTime }
          : {}),
      });
      setUploadProgress(100);
      const firstVideo = res.videos[0];
      if (firstVideo) {
        setCreatedResult({
          video: firstVideo,
          analysisError: firstVideo.lastError || undefined,
        });
        for (const v of res.videos) {
          onVideoCreated(v, res.settings);
        }
      }
      setSelectedDriveIds([]);
      setCustomTitleOverride('');
      await loadDriveCompleted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to queue Google Drive MP4.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-['Outfit'] text-xl font-semibold text-slate-50">
            Upload & Prepare Episode
          </h1>
          <p className="text-xs text-slate-400">
            Upload once — verse extraction, Telugu explanation, saved templates, tags, and daily scheduling run automatically.
          </p>
        </div>

        <div className="inline-flex items-center rounded-lg border border-slate-800 bg-[#111827] p-1 self-start">
          <button
            type="button"
            onClick={() => void handleOperatingModeChange('review')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              operatingMode === 'review'
                ? 'bg-purple-600 text-white'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            Review Mode
          </button>
          <button
            type="button"
            onClick={() => void handleOperatingModeChange('full_automation')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              operatingMode === 'full_automation'
                ? 'bg-purple-600 text-white'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            Full Automation Mode
          </button>
        </div>
      </div>

      {!youtubeConnected && (
        <div className="flex flex-col gap-2 rounded-xl border border-purple-500/40 bg-purple-950/25 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
          <span className="text-purple-200">
            YouTube channel is not connected yet. Connect now so automated uploads publish to YouTube immediately without waiting.
          </span>
          <button
            type="button"
            disabled={connectingYouTube}
            onClick={onConnectYouTube}
            className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 font-semibold text-white hover:bg-purple-500 whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Youtube className="h-3.5 w-3.5" />
            <span>{connectingYouTube ? 'Connecting...' : 'Connect YouTube Channel'}</span>
          </button>
        </div>
      )}

      {createdResult && (
        <div
          className={`rounded-xl border p-3.5 ${
            createdResult.analysisError
              ? 'border-purple-500/40 bg-purple-950/20'
              : 'border-emerald-500/40 bg-emerald-950/20'
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                {createdResult.analysisError ? (
                  <AlertCircle className="h-4 w-4 text-purple-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                <span>
                  Saved &quot;{createdResult.video.originalFilename}&quot; as Sarga {createdResult.video.sarga}, Shloka{' '}
                  {createdResult.video.shloka} ({createdResult.video.status})
                </span>
              </div>
              {createdResult.analysisError ? (
                <p className="text-xs text-purple-300">
                  Verse extraction failed ({createdResult.analysisError}). Retry or edit numbering in Publishing Queue.
                </p>
              ) : (
                <p className="text-xs text-slate-300">
                  Scheduled for {createdResult.video.scheduledDate} {createdResult.video.scheduledTime} ({createdResult.video.timezone})
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenQueueItem(createdResult.video.id)}
              className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white whitespace-nowrap shrink-0"
            >
              Inspect / Approve in Queue
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleUploadSubmit} className="grid grid-cols-1 gap-4 xl:grid-cols-12 items-start">
        {/* Left Column: Compact Single-Screen Workbench */}
        <div className="space-y-4 xl:col-span-7">
          {/* Card 1: File + Sarga & Shloka Side-by-Side */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 grid grid-cols-1 gap-4 md:grid-cols-12">
            {/* Google Drive COMPLETED/ MP4 picker */}
            <div className="md:col-span-5 flex flex-col">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                  <HardDrive className="h-3.5 w-3.5 text-purple-400" />
                  <span>01. Drive {driveFolderName}/ MP4</span>
                </h2>
                <button
                  type="button"
                  onClick={() => void loadDriveCompleted()}
                  disabled={driveLoading}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${driveLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
              {driveWarning ? (
                <div className="rounded-lg border border-purple-500/40 bg-purple-950/25 p-3 text-xs text-purple-200">
                  {driveWarning}
                </div>
              ) : driveFiles.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-900/50 px-4 py-5 text-center text-xs text-slate-400">
                  <Film className="h-6 w-6 text-slate-500 mb-1.5" />
                  {driveLoading ? 'Scanning Drive COMPLETED/...' : 'No .mp4 videos found in Drive COMPLETED/ yet.'}
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                  {driveFiles.map((file) => {
                    const checked = selectedDriveIds.includes(file.id);
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => toggleDriveFile(file)}
                        className={`w-full flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors ${
                          checked
                            ? 'border-purple-500 bg-purple-500/15 text-purple-100'
                            : 'border-slate-800 bg-slate-900/70 text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{file.name}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {(file.size / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                        {file.queuedVideo ? (
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            {file.queuedVideo.status}
                          </span>
                        ) : (
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {checked ? 'Selected' : 'Select'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Verse Numbering */}
            <div className="md:col-span-7 space-y-3 border-t border-slate-800/80 pt-3 md:border-t-0 md:border-l md:pl-4 md:pt-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                  02. Kanda · Sarga · Shloka
                </h2>
                <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => void handleNumberingModeChange('automatic')}
                    className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                      numberingMode === 'automatic'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Automatic
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleNumberingModeChange('manual')}
                    className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                      numberingMode === 'manual'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Manual
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="upload-kanda-input" className="block text-xs text-slate-300">
                    Kanda (1–7)
                  </label>
                  <input
                    id="upload-kanda-input"
                    type="number"
                    min={1}
                    max={7}
                    value={kanda}
                    onChange={(e) => {
                      setKanda(Math.min(7, Math.max(1, Number(e.target.value) || 1)));
                      setPreviewData(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-slate-100 tabular-nums focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="upload-sarga-input" className="block text-xs text-slate-300">
                    Sarga
                  </label>
                  <input
                    id="upload-sarga-input"
                    type="number"
                    min={1}
                    value={sarga}
                    onChange={(e) => {
                      setSarga(Math.max(1, Number(e.target.value) || 1));
                      setPreviewData(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-slate-100 tabular-nums focus:border-purple-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="upload-shloka-input" className="block text-xs text-slate-300">
                    Shloka
                  </label>
                  <input
                    id="upload-shloka-input"
                    type="number"
                    min={1}
                    value={shloka}
                    onChange={(e) => {
                      setShloka(Math.max(1, Number(e.target.value) || 1));
                      setPreviewData(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-slate-100 tabular-nums focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate font-mono text-[11px] text-purple-300 hover:underline"
                >
                  {sourceUrl}
                </a>
                <button
                  type="button"
                  onClick={() => void handleStartNewSarga()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-purple-500/50 hover:text-purple-300 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Start New Sarga (Reset Shloka to 1)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Card 2: Scheduling, Playlist & Audience */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                03. Scheduling, Playlist & Audience
              </h2>
              <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => void handleSchedulingModeChange('automatic')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                    schedulingMode === 'automatic'
                      ? 'bg-purple-600 text-white'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  Option A: Automatic Daily
                </button>
                <button
                  type="button"
                  onClick={() => void handleSchedulingModeChange('manual')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                    schedulingMode === 'manual'
                      ? 'bg-purple-600 text-white'
                      : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  Option B: Manual Schedule
                </button>
              </div>
            </div>

            {schedulingMode === 'automatic' ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-slate-200">
                  <Calendar className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                  <span>
                    Assigned slot:{' '}
                    <span className="font-mono text-purple-300 tabular-nums">
                      {autoSlot.scheduledDate} {autoSlot.scheduledTime}
                    </span>{' '}
                    ({timezone})
                  </span>
                </div>
                <span className="text-[11px] text-purple-300">Fixed: 9 AM · 3 PM · 7 PM (3/day)</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="manual-schedule-date" className="block text-[11px] text-slate-300">
                    Publish Date
                  </label>
                  <input
                    id="manual-schedule-date"
                    type="date"
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="manual-schedule-time" className="block text-[11px] text-slate-300">
                    Publish Time
                  </label>
                  <input
                    id="manual-schedule-time"
                    type="time"
                    value={manualTime}
                    onChange={(e) => setManualTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="manual-schedule-tz" className="block text-[11px] text-slate-300">
                    Timezone
                  </label>
                  <select
                    id="manual-schedule-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-start">
              <div>
                <label htmlFor="upload-playlist-select" className="block text-[11px] text-slate-300">
                  Target Playlist
                </label>
                {playlists.length > 0 ? (
                  <select
                    id="upload-playlist-select"
                    value={playlistId}
                    onChange={(e) => {
                      const pl = playlists.find((p) => p.id === e.target.value);
                      setPlaylistId(e.target.value);
                      setPlaylistTitle(pl?.title || settings.defaultPlaylistTitle);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">{settings.defaultPlaylistTitle} (Match by name)</option>
                    {playlists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.title} ({pl.itemCount})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="upload-playlist-select"
                    type="text"
                    value={playlistTitle}
                    onChange={(e) => setPlaylistTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  />
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                    <input
                      type="radio"
                      name="upload-made-for-kids"
                      checked={!madeForKids}
                      onChange={() => setMadeForKids(false)}
                      className="accent-purple-500"
                    />
                    <span>Not made for kids</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                    <input
                      type="radio"
                      name="upload-made-for-kids"
                      checked={madeForKids}
                      onChange={() => setMadeForKids(true)}
                      className="accent-purple-500"
                    />
                    <span>Made for kids</span>
                  </label>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-purple-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={audienceConfirmed}
                    onChange={(e) => setAudienceConfirmed(e.target.checked)}
                    className="accent-purple-500"
                  />
                  <span>I confirm this audience setting for this video</span>
                </label>
              </div>
            </div>
          </div>

          {/* Card 3: Compact Title & Tags Summary with 1-Click Inline Expand */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                    04. Saved Title & Tags ({tags.length} tags · {tagValidation.youtubeApiLength}/500 chars)
                  </h2>
                </div>
                <div className="mt-0.5 truncate text-xs text-purple-200">{liveTitle}</div>
              </div>
              <button
                type="button"
                onClick={() => setShowMetadataEditor(!showMetadataEditor)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-purple-500/50 hover:text-purple-300 whitespace-nowrap shrink-0"
              >
                <span>{showMetadataEditor ? 'Hide Editor' : 'Customize Title & Tags'}</span>
                {showMetadataEditor ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {!tagValidation.valid && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-300">
                {tagValidation.errors.join(' ')}
              </div>
            )}

            {showMetadataEditor && (
              <div className="space-y-3 border-t border-slate-800 pt-3">
                <div className="flex items-center justify-between">
                  <label htmlFor="upload-title-template" className="text-xs text-slate-400">
                    Title Template
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleSaveTitleTemplateAsDefault()}
                    className="text-xs font-medium text-purple-400 hover:text-purple-300"
                  >
                    Save template as permanent default
                  </button>
                </div>
                <input
                  id="upload-title-template"
                  type="text"
                  value={titleTemplate}
                  onChange={(e) => setTitleTemplate(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-purple-500 focus:outline-none"
                />
                <input
                  id="upload-title-override"
                  type="text"
                  aria-label="Manual Title Override"
                  placeholder="Optional manual title override..."
                  value={customTitleOverride}
                  onChange={(e) => setCustomTitleOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-purple-500 focus:outline-none"
                />

                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="Add tag for this video"
                    placeholder="Add custom tag..."
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-purple-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Tag</span>
                  </button>
                </div>

                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-200 hover:border-rose-500/50 hover:text-rose-300"
                    >
                      <span>{tag}</span>
                      <X className="h-3 w-3 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Always-Visible Submit Action + Live Verse Preview */}
        <div className="space-y-4 xl:col-span-5">
          {/* Sticky Upload Action Card right at top of right column */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
            {submitError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
                {submitError}
              </div>
            )}

            {submitting && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    {uploadPhase === 'uploading'
                      ? 'Queueing video from Google Drive...'
                      : 'Extracting IIT Kanpur verse & generating Telugu metadata...'}
                  </span>
                  <span className="font-mono text-purple-300 tabular-nums">{uploadProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-purple-600 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !tagValidation.valid}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-purple-500 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>
                    {uploadPhase === 'uploading'
                      ? `Queueing (${uploadProgress}%)...`
                      : 'Extracting Verse & Generating Telugu Metadata...'}
                  </span>
                </>
              ) : (
                <>
                  <UploadCloud className="h-4 w-4" />
                  <span>
                    {operatingMode === 'full_automation'
                      ? 'Queue from Drive, Extract & Automate YouTube'
                      : 'Queue from Drive & Generate Metadata for Review'}
                  </span>
                </>
              )}
            </button>
          </div>

          {/* Verse Preview Card */}
          <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div>
                <h2 className="font-['Outfit'] text-sm font-semibold text-slate-100">
                  IIT Kanpur & Gemini Preview ({kanda}.{sarga}.{shloka})
                </h2>
              </div>
              <BookOpen className="h-4 w-4 text-purple-400 shrink-0" />
            </div>

            <button
              type="button"
              disabled={previewLoading}
              onClick={() => void handlePreviewVerse()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 hover:border-purple-500/50 hover:text-purple-300 disabled:opacity-60"
            >
              {previewLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Fetching IIT Kanpur Heritage & Generating Telugu...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                  <span>Preview Sarga {sarga} Shloka {shloka}</span>
                </>
              )}
            </button>

            {previewError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{previewError}</span>
              </div>
            )}

            {previewData ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-emerald-400 font-medium">
                    Verified {previewData.verse.identifier}
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('verse')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          previewTab === 'verse'
                            ? 'bg-purple-600 text-white'
                            : 'text-slate-300'
                        }`}
                      >
                        Sanskrit & Telugu
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('description')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          previewTab === 'description'
                            ? 'bg-purple-600 text-white'
                            : 'text-slate-300'
                        }`}
                      >
                        Description
                      </button>
                    </div>
                    <a
                      href={previewData.verse.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-purple-400 hover:underline"
                    >
                      <span>Source</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                <div className="max-h-[240px] overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
                  {previewTab === 'verse' ? (
                    <>
                      <div className="whitespace-pre-wrap font-['Noto_Sans_Devanagari'] text-sm leading-relaxed text-purple-200">
                        {previewData.verse.sanskritShloka}
                      </div>
                      <div className="font-['Noto_Sans_Telugu'] text-sm leading-relaxed text-slate-100">
                        {previewData.teluguMeaning}
                      </div>
                      <div className="font-['Noto_Sans_Telugu'] leading-relaxed text-slate-300">
                        {previewData.teluguExplanation}
                      </div>
                    </>
                  ) : (
                    <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-300">
                      {previewData.description}
                    </pre>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800/80 bg-slate-950/40 p-3 text-xs text-slate-400">
                Click &quot;Preview Sarga {sarga} Shloka {shloka}&quot; to inspect the Sanskrit shloka and Telugu explanation, or upload directly above.
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
