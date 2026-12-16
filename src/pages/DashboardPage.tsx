import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Bell,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FolderInput,
  FolderTree,
  Gauge,
  Globe,
  HardDrive,
  ImagePlus,
  Info,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sliders,
  Square,
  Subtitles,
  UploadCloud,
  X,
  Youtube,
  Zap,
} from 'lucide-react';
import {
  AiModelsModal,
  getQualityChipClasses,
  getQualityLabelShort,
  type CapacityForecastInfo,
} from '../components/AiModelsModal';
import {
  RemoteLinkAlertsModal,
  type NotifierConfig,
  type StudioNotificationItem,
  type TunnelStatusInfo,
} from '../components/RemoteLinkAlertsModal';
import { getInMemoryAccessToken } from '../services/driveAuth';
import { signInWithGoogleForYouTube } from '../services/youtubeAuth';
import { buildIitkSourceUrl } from '../lib/ramayanam';
import { scanDriveCompletedForYouTube } from '../types/youtubeApi';
import type { DashboardSummary, NavPageId, StudioConfig } from '../shared/types';
import { formatTimecode } from '../shared/timelineRules';

interface AutopilotBatchItem {
  ref: string;
  baseName: string;
  scheduledDate: string;
  scheduledTime: string;
  youtubeUrl: string | null;
}

interface AutopilotState {
  running: boolean;
  phase: string;
  stepNumber: number;
  totalSteps: number;
  kanda: number;
  sarga: number;
  shloka: number;
  url: string;
  baseName: string;
  message: string;
  detail: string;
  validations: {
    sourceVerified: boolean;
    scriptVerified: boolean;
    audioSynced: boolean;
    imageGenerated: boolean;
    drivePushed: boolean;
    videoRendered: boolean;
    youtubePublished: boolean;
    archivedTogether: boolean;
  };
  batch?: {
    enabled: boolean;
    stopRequested: boolean;
    totalPrepared: number;
    completedItems: AutopilotBatchItem[];
    stopReason: string | null;
  };
  stage2JobId: string | null;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  error: string | null;
  startedAt: string | null;
  updatedAt: string;
}

interface UnifiedOverview {
  dashboard: DashboardSummary;
  autopilot: AutopilotState & { manualImageFolderUrl?: string | null };
  geminiConfigured: boolean;
  capacityForecast?: CapacityForecastInfo;
  scheduler?: {
    settings: {
      enabled: boolean;
      slotsIst: string[];
      leadMinutes: number;
      voiceName: 'Kore' | 'Charon' | 'Puck' | 'Fenrir' | 'Zephyr';
      durationMinutes: 3 | 5 | 8 | 10;
    };
    istNowDate: string;
    istNowTime: string;
    nextWakeSlot: {
      slotDate: string;
      slotTime: string;
      wakeTime: string;
      minutesUntilWake: number;
    } | null;
    todaySlots: Array<{
      slotKey: string;
      slotDate: string;
      slotTime: string;
      wakeTime: string;
      status: 'pending' | 'running' | 'scheduled' | 'waiting_image' | 'failed';
      verseRef: string | null;
      youtubeUrl: string | null;
      errorMessage: string | null;
    }>;
    isSlotExecuting: boolean;
  };
  notifications?: StudioNotificationItem[];
  notifierSettings?: NotifierConfig;
  imageSync?: {
    running: boolean;
    totalKandas: number;
    completedKandas: number;
    totalSargas: number;
    completedSargas: number;
    currentPath: string;
    imagesFolderId: string | null;
    imagesFolderUrl: string | null;
    error: string | null;
  };
  tunnel?: TunnelStatusInfo;
  youtube: {
    connected: boolean;
    hasRefreshToken?: boolean;
    offlineOAuthConfigured?: boolean;
    channelTitle: string | null;
    channelThumbnail: string | null;
    kandaNumber?: number;
    nextSarga?: number;
    nextShloka?: number;
    totalQueued: number;
    activeUpload: {
      id: string;
      originalFilename: string;
      status: string;
      uploadProgress: number;
      sarga: number;
      shloka: number;
    } | null;
    scheduledCount: number;
    publishedCount: number;
    failedCount: number;
    recentVideos: Array<{
      id: string;
      originalFilename: string;
      status: string;
      sarga: number;
      shloka: number;
      uploadProgress: number;
      scheduledDate: string;
      scheduledTime: string;
      youtubeUrl: string | null;
      lastError: string | null;
    }>;
  };
}

interface DashboardPageProps {
  summary: DashboardSummary | null;
  config: StudioConfig | null;
  driveConnected: boolean;
  driveUserEmail: string | null;
  onSignInDrive: () => Promise<void> | void;
  onRefreshStudio: () => Promise<void>;
  onStartProcessing: () => void;
  onNavigate: (page: NavPageId) => void;
}

type ConnectionModalTab = 'drive' | 'youtube' | 'ai' | 'remote' | 'alerts' | null;

export function DashboardPage({
  summary,
  config,
  driveConnected,
  driveUserEmail,
  onSignInDrive,
  onRefreshStudio,
  onStartProcessing,
  onNavigate,
}: DashboardPageProps) {
  const [overview, setOverview] = useState<UnifiedOverview | null>(null);
  const [kandaInput, setKandaInput] = useState<number>(1);
  const [sargaInput, setSargaInput] = useState<number>(1);
  const [shlokaInput, setShlokaInput] = useState<number>(1);
  const [numberingMode, setNumberingMode] = useState<'automatic' | 'manual'>('automatic');
  const [continuousBatch, setContinuousBatch] = useState<boolean>(true);
  const [publishImmediately, setPublishImmediately] = useState<boolean>(false);
  const numberingModeRef = useRef<'automatic' | 'manual'>('automatic');
  const lastSyncedPointerRef = useRef<string>('');
  const pointerInitializedRef = useRef(false);
  useEffect(() => {
    numberingModeRef.current = numberingMode;
  }, [numberingMode]);
  const [voiceName, setVoiceName] = useState<'Kore' | 'Charon' | 'Puck' | 'Fenrir' | 'Zephyr'>('Kore');
  const [durationMinutes, setDurationMinutes] = useState<3 | 5 | 8 | 10>(5);
  const [startingAutopilot, setStartingAutopilot] = useState(false);
  const [stoppingBatch, setStoppingBatch] = useState(false);
  const [autopilotError, setAutopilotError] = useState<string | null>(null);

  const [connectingYt, setConnectingYt] = useState(false);
  const [ytConnectError, setYtConnectError] = useState<string | null>(null);
  const [scanningAll, setScanningAll] = useState(false);

  const [geminiDraft, setGeminiDraft] = useState('');
  const [savingGemini, setSavingGemini] = useState(false);
  const [geminiMsg, setGeminiMsg] = useState<string | null>(null);

  // Hidden-by-default Connection Inspector Modal & Contextual (i) Help toggles
  const [connectionModal, setConnectionModal] = useState<ConnectionModalTab>(null);
  const [showPipelineInfo, setShowPipelineInfo] = useState(false);
  const [showStage2Info, setShowStage2Info] = useState(false);
  const [showStage3Info, setShowStage3Info] = useState(false);

  // In-app Manual Image Prompt & Kanda/Sarga Image Library Quick Upload
  const [dismissedManualForBase, setDismissedManualForBase] = useState<string | null>(null);
  const [manualDashImgDataUrl, setManualDashImgDataUrl] = useState<string>('');
  const [manualDashImgMime, setManualDashImgMime] = useState<string>('image/png');
  const [uploadingDashImg, setUploadingDashImg] = useState(false);
  const [manualDashImgError, setManualDashImgError] = useState<string | null>(null);

  // Permanent Google OAuth client config (for Drive & YouTube non-expiring auth) & Kanda/Sarga Image Folder Sync
  const [oauthClientIdDraft, setOauthClientIdDraft] = useState('');
  const [oauthClientSecretDraft, setOauthClientSecretDraft] = useState('');
  const [oauthRefreshTokenDraft, setOauthRefreshTokenDraft] = useState('');
  const [oauthSavingMsg, setOauthSavingMsg] = useState<string | null>(null);
  const [syncingImageFolders, setSyncingImageFolders] = useState(false);

  // 24/7 Daily Scheduler Quick Controls
  const [savingScheduler, setSavingScheduler] = useState(false);
  const [slot1Draft, setSlot1Draft] = useState('09:00');
  const [slot2Draft, setSlot2Draft] = useState('15:00');
  const [slot3Draft, setSlot3Draft] = useState('19:00');
  const [leadMinutesDraft, setLeadMinutesDraft] = useState<number>(60);
  const [slotsInitialized, setSlotsInitialized] = useState(false);

  // Quick Shloka Image Upload directly into IMAGES/<Kanda>/Sarga X/
  const [libImgUploading, setLibImgUploading] = useState(false);
  const [libImgStatus, setLibImgStatus] = useState<string | null>(null);
  const [currentVerseHasImage, setCurrentVerseHasImage] = useState<{
    checked: boolean;
    foundName: string | null;
    folderPath: string | null;
  }>({ checked: false, foundName: null, folderPath: null });

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/unified-overview');
      if (res.ok) {
        const data = (await res.json()) as UnifiedOverview;
        setOverview(data);
        const hasRealTelemetry = Boolean(
          data.youtube?.connected || data.youtube?.channelTitle || data.capacityForecast?.ttsTotalLimit
        );
        if (data.autopilot.running) {
          setKandaInput(data.autopilot.kanda || 1);
          setSargaInput(data.autopilot.sarga || 1);
          setShlokaInput(data.autopilot.shloka || 1);
        } else if (hasRealTelemetry && data.youtube.nextSarga) {
          const ptrKey = `${data.youtube.kandaNumber || 1}.${data.youtube.nextSarga || 1}.${data.youtube.nextShloka || 1}`;
          if (!pointerInitializedRef.current || (numberingModeRef.current === 'automatic' && lastSyncedPointerRef.current !== ptrKey)) {
            pointerInitializedRef.current = true;
            lastSyncedPointerRef.current = ptrKey;
            setKandaInput(data.youtube.kandaNumber || 1);
            setSargaInput(data.youtube.nextSarga || 1);
            setShlokaInput(data.youtube.nextShloka || 1);
          }
        }
        if (!slotsInitialized && hasRealTelemetry && data.scheduler?.settings) {
          setSlotsInitialized(true);
          const s = data.scheduler.settings.slotsIst || ['09:00', '15:00', '19:00'];
          setSlot1Draft(s[0] || '09:00');
          setSlot2Draft(s[1] || '15:00');
          setSlot3Draft(s[2] || '19:00');
          setLeadMinutesDraft(data.scheduler.settings.leadMinutes || 60);
        }
      }
    } catch {
      // Retry cleanly on next poll
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    const timer = setInterval(() => {
      void loadOverview();
    }, 3000);
    return () => clearInterval(timer);
  }, [loadOverview]);

  useEffect(() => {
    const onOAuthMsg = (event: MessageEvent) => {
      if (event.data?.type === 'YOUTUBE_OAUTH_SUCCESS') {
        setConnectingYt(false);
        setYtConnectError(null);
        void Promise.all([loadOverview(), onRefreshStudio()]);
      } else if (event.data?.type === 'YOUTUBE_OAUTH_ERROR') {
        setConnectingYt(false);
        setYtConnectError(String(event.data.error || 'Google OAuth authorization failed.'));
      }
    };
    window.addEventListener('message', onOAuthMsg);
    return () => window.removeEventListener('message', onOAuthMsg);
  }, [loadOverview, onRefreshStudio]);

  const activeSummary = overview?.dashboard ?? summary;
  const autopilot = overview?.autopilot;
  const monitor = activeSummary?.monitor;
  const youtube = overview?.youtube;
  const generatedSourceUrl = buildIitkSourceUrl(kandaInput, sargaInput, shlokaInput);

  const foldersConfigured = Boolean(
    config?.driveFolders.introFolder &&
      config?.driveFolders.outroFolder &&
      config?.driveFolders.inputFolder &&
      config?.driveFolders.completedFolder
  );

  const triggerAutopilotMode = async (runContinuous: boolean) => {
    setContinuousBatch(runContinuous);
    setAutopilotError(null);
    setStartingAutopilot(true);
    try {
      const token = getInMemoryAccessToken();
      const res = await fetch('/api/autopilot/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          kanda: kandaInput,
          sarga: sargaInput,
          shloka: shlokaInput,
          url: generatedSourceUrl,
          voiceName,
          durationMinutes,
          continuousBatch: runContinuous,
          publishImmediately: !runContinuous && publishImmediately,
        }),
      });
      const data = (await res.json()) as AutopilotState & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not start 1-Click Automation.');
      }
      await loadOverview();
      await onRefreshStudio();
    } catch (err) {
      setAutopilotError(err instanceof Error ? err.message : 'Failed to start automation.');
    } finally {
      setStartingAutopilot(false);
    }
  };

  const handleStartAutopilot = async (e: React.FormEvent) => {
    e.preventDefault();
    await triggerAutopilotMode(continuousBatch);
  };

  const handleStopBatch = async () => {
    setStoppingBatch(true);
    try {
      await fetch('/api/autopilot/stop', { method: 'POST' });
      await loadOverview();
    } finally {
      setStoppingBatch(false);
    }
  };

  const formatSlotTime = (t: string) =>
    t === '09:00' ? '9:00 AM' : t === '15:00' ? '3:00 PM' : t === '19:00' ? '7:00 PM' : t;

  const handleConnectYouTube = async (forceOffline = false) => {
    setConnectingYt(true);
    setYtConnectError(null);
    try {
      if (forceOffline || overview?.youtube?.offlineOAuthConfigured) {
        const res = await fetch('/api/youtube/auth/url');
        const data = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !data.url) {
          throw new Error(data.error || 'Could not start offline Google OAuth.');
        }
        const popup = window.open(data.url, 'youtube_oauth_popup', 'width=600,height=720');
        if (!popup) {
          setConnectingYt(false);
          throw new Error('Popup was blocked. Allow popups in your browser and try again.');
        }
        return;
      }

      await signInWithGoogleForYouTube();
      await Promise.all([loadOverview(), onRefreshStudio()]);
      setConnectingYt(false);
    } catch (err) {
      setYtConnectError(err instanceof Error ? err.message : 'YouTube sign-in failed.');
      setConnectingYt(false);
    }
  };

  const handleScanAllNow = async () => {
    setScanningAll(true);
    try {
      const token = getInMemoryAccessToken();
      await fetch('/api/monitor/scan', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      await scanDriveCompletedForYouTube().catch(() => {});
      await Promise.all([loadOverview(), onRefreshStudio()]);
    } finally {
      setScanningAll(false);
    }
  };

  const handleSaveGeminiKey = async () => {
    if (!geminiDraft.trim()) return;
    setSavingGemini(true);
    setGeminiMsg(null);
    try {
      const res = await fetch('/api/secrets/gemini-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: geminiDraft.trim() }),
      });
      if (res.ok) {
        setGeminiDraft('');
        setGeminiMsg('Saved');
        await loadOverview();
      }
    } finally {
      setSavingGemini(false);
    }
  };

  const validationSteps = [
    { key: 'sourceVerified', label: '1. Link', ok: autopilot?.validations.sourceVerified },
    { key: 'scriptVerified', label: '2. Script', ok: autopilot?.validations.scriptVerified },
    { key: 'audioSynced', label: '3. WAV↔SRT', ok: autopilot?.validations.audioSynced },
    { key: 'imageGenerated', label: '4. Image', ok: autopilot?.validations.imageGenerated },
    { key: 'drivePushed', label: '5. INCOMING/', ok: autopilot?.validations.drivePushed },
    { key: 'videoRendered', label: '6. Render', ok: autopilot?.validations.videoRendered },
    { key: 'youtubePublished', label: '7. YouTube', ok: autopilot?.validations.archivedTogether },
  ];

  const driveOk = Boolean(driveConnected && foldersConfigured);
  const ytOk = Boolean(youtube?.connected);
  const aiOk = Boolean(overview?.geminiConfigured && monitor?.ffmpegAvailable);
  const forecast = overview?.capacityForecast;
  const scheduler = overview?.scheduler;
  const unreadAlerts = (overview?.notifications || []).filter((n) => !n.read).length;

  useEffect(() => {
    if (!driveOk) {
      setCurrentVerseHasImage({ checked: false, foundName: null, folderPath: null });
      return;
    }
    const timer = setTimeout(() => {
      const token = getInMemoryAccessToken();
      void fetch(`/api/images/check?kanda=${kandaInput}&sarga=${sargaInput}&shloka=${shlokaInput}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { imageMeta?: { name: string } | null; folderPathLabel?: string } | null) => {
          if (d) {
            setCurrentVerseHasImage({
              checked: true,
              foundName: d.imageMeta?.name || null,
              folderPath: d.folderPathLabel || null,
            });
          }
        })
        .catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [driveOk, kandaInput, sargaInput, shlokaInput]);

  const handleToggleDailyScheduler = async () => {
    if (!scheduler) return;
    setSavingScheduler(true);
    try {
      await fetch('/api/scheduler/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: !scheduler.settings.enabled,
          slotsIst: [slot1Draft, slot2Draft, slot3Draft],
          leadMinutes: leadMinutesDraft,
          voiceName,
          durationMinutes,
        }),
      });
      await loadOverview();
    } finally {
      setSavingScheduler(false);
    }
  };

  const handleSaveSchedulerConfig = async () => {
    setSavingScheduler(true);
    try {
      await fetch('/api/scheduler/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slotsIst: [slot1Draft, slot2Draft, slot3Draft],
          leadMinutes: leadMinutesDraft,
          voiceName,
          durationMinutes,
        }),
      });
      await loadOverview();
    } finally {
      setSavingScheduler(false);
    }
  };

  const handleRunNextSlotNow = async () => {
    setAutopilotError(null);
    const res = await fetch('/api/scheduler/run-next', { method: 'POST' });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setAutopilotError(data.error || 'Could not trigger next slot.');
    }
    await loadOverview();
  };

  const handleSyncAllImageFolders = async () => {
    setSyncingImageFolders(true);
    try {
      const token = getInMemoryAccessToken();
      await fetch('/api/images/sync-folders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({}),
      });
      await loadOverview();
    } finally {
      setSyncingImageFolders(false);
    }
  };

  const handleDirectShlokaImageUpload = async (file: File) => {
    setLibImgUploading(true);
    setLibImgStatus(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read failed')));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });
      const token = getInMemoryAccessToken();
      const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          kanda: kandaInput,
          sarga: sargaInput,
          shloka: shlokaInput,
          imageDataUrl: dataUrl,
          imageMimeType: file.type || 'image/png',
        }),
      });
      const data = (await res.json()) as { uploadedName?: string; folderPathLabel?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      setLibImgStatus(`Saved ${data.uploadedName} in ${data.folderPathLabel}`);
      setCurrentVerseHasImage({
        checked: true,
        foundName: data.uploadedName || null,
        folderPath: data.folderPathLabel || null,
      });
      await loadOverview();
    } catch (err) {
      setLibImgStatus(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setLibImgUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Bar: Connections + AI Model Quality Rank + Pre-Flight Capacity + Universal Phone Link + Alerts */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2" aria-label="Service connections and live monitors">
          <button
            type="button"
            onClick={() => setConnectionModal('drive')}
            title="Click to inspect Drive status & Permanent OAuth"
            className="inline-flex items-center gap-2 rounded-full border border-[#222234] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 transition-colors cursor-pointer"
          >
            <HardDrive className="h-3.5 w-3.5 text-purple-400" />
            <span>Drive</span>
            <span
              className={`h-2 w-2 rounded-full ${
                monitor?.monitoringActive
                  ? 'bg-emerald-400'
                  : driveOk
                  ? 'bg-purple-400'
                  : 'bg-rose-400'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setConnectionModal('youtube')}
            title="Click to inspect or connect YouTube channel"
            className="inline-flex items-center gap-2 rounded-full border border-[#222234] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 transition-colors cursor-pointer"
          >
            <Youtube className="h-3.5 w-3.5 text-purple-400" />
            <span>YouTube</span>
            <span
              className={`h-2 w-2 rounded-full ${ytOk ? 'bg-emerald-400' : 'bg-rose-400'}`}
            />
          </button>

          {/* #1 Best Model & Quality Rank Indicator Pill */}
          <button
            type="button"
            onClick={() => setConnectionModal('ai')}
            title="Click to pick models manually or inspect live Google backups & rankings"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#222234] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 transition-colors cursor-pointer"
          >
            <Award className="h-3.5 w-3.5 text-purple-400" />
            <span className="truncate max-w-[140px]">
              {forecast?.recommendedTextModel || 'AI & Engine'}
            </span>
            {forecast && (
              <span
                className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${getQualityChipClasses(
                  forecast.recommendedTextQuality
                )}`}
              >
                {getQualityLabelShort(forecast.recommendedTextQuality)}
              </span>
            )}
          </button>

          {/* #2 Pre-Flight Video Capacity & 3-RPM Safety Pill */}
          {forecast && (
            <button
              type="button"
              onClick={() => setConnectionModal('ai')}
              title={`TTS Quota: ${forecast.ttsRemainingCalls}/${forecast.ttsTotalLimit} · Resets ${forecast.nextResetIst}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                forecast.canRunThreeVideos
                  ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-300'
                  : forecast.canRunOneVideo
                  ? 'border-amber-500/40 bg-amber-950/25 text-amber-200'
                  : 'border-rose-500/45 bg-rose-950/25 text-rose-200'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              <span>~{forecast.estimatedVideosRemaining} Videos Left Today</span>
              <span className="hidden sm:inline font-mono text-[10px] opacity-80">
                ({forecast.ttsRemainingCalls}/{forecast.ttsTotalLimit} TTS · ≤3 RPM)
              </span>
            </button>
          )}

          {/* #17/#18 Universal Anywhere Link Pill ($0 Cloudflare Tunnel) */}
          <button
            type="button"
            onClick={() => setConnectionModal('remote')}
            title="Access & fix from phone or any laptop at $0 cost"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer ${
              overview?.tunnel?.running
                ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-200'
                : 'border-[#222234] bg-[#0C0C12] text-[#C4C4DC] hover:border-purple-500/50'
            }`}
          >
            <Globe className="h-3.5 w-3.5 text-purple-400" />
            <span>{overview?.tunnel?.running ? 'Phone Link Live' : 'Phone Link'}</span>
          </button>

          {/* #11 Failure & Missing Image Alerts Pill */}
          <button
            type="button"
            onClick={() => setConnectionModal('alerts')}
            title="View schedule reminders, missing image alerts & instant fixes"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer ${
              unreadAlerts > 0
                ? 'border-amber-500/50 bg-amber-950/25 text-amber-200'
                : 'border-[#222234] bg-[#0C0C12] text-[#C4C4DC] hover:border-purple-500/50'
            }`}
          >
            <Bell className="h-3.5 w-3.5 text-purple-400" />
            <span>Alerts</span>
            {unreadAlerts > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {unreadAlerts}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleScanAllNow()}
            disabled={scanningAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222234] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-[#C4C4DC] hover:border-purple-500/50 hover:text-purple-300 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanningAll ? 'animate-spin text-purple-400' : ''}`} />
            <span>{scanningAll ? 'Syncing...' : 'Sync Drive'}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('tutorial')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222234] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-purple-300 hover:border-purple-500/50 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>How-To Guide</span>
          </button>
        </div>
      </div>

      {/* 1. Primary 1-Click Autonomous Pipeline Bar */}
      <section className="rounded-2xl border border-purple-500/30 bg-gradient-to-br from-[#0F0F17] via-[#0A0A0F] to-[#050507] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-600/20 text-purple-400 ring-1 ring-purple-500/30">
              <Zap className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-semibold text-[#F5F5FA] truncate">
                1-Click Autonomous Pipeline
              </h1>
            </div>
            <button
              type="button"
              onClick={() => setShowPipelineInfo((v) => !v)}
              title="How 1-Click Automation works"
              aria-label="Toggle 1-Click Pipeline instructions"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#242438] bg-[#13131C] text-[#9494B0] hover:border-purple-500/50 hover:text-purple-300 cursor-pointer"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {showPipelineInfo && (
          <p className="rounded-lg border border-purple-500/25 bg-[#0C0C12] px-3.5 py-2.5 text-xs text-[#A3A3C2]">
            Select <strong className="text-[#F5F5FA]">Kanda · Sarga · Shloka</strong> (no link pasting needed) and click <strong className="text-purple-300">Run Complete 1-Click</strong>. It creates <code className="text-purple-300">INCOMING/Kanda_Sarga_XX_Shloka_YY/</code> (1 folder at a time), renders MP4, publishes up to 3 videos/day at <strong className="text-[#F5F5FA]">9:00 AM · 3:00 PM · 7:00 PM</strong> (overflowing to tomorrow cleanly), moves the folder &amp; MP4 to <code className="text-purple-300">ARCHIVED/</code>, and continues to the next shloka until Gemini tokens run out.
          </p>
        )}

        <form onSubmit={handleStartAutopilot} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-end">
            {/* Exact YouTube-Publisher Style 3-Number Selector (No Link Pasting!) */}
            <div className="lg:col-span-6 rounded-xl border border-[#242438] bg-[#050507] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F5F5FA]">
                  Kanda · Sarga · Shloka
                </span>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md border border-[#242438] bg-[#0C0C12] p-0.5">
                    <button
                      type="button"
                      onClick={() => setNumberingMode('automatic')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                        numberingMode === 'automatic'
                          ? 'bg-purple-600 text-white'
                          : 'text-[#9494B0] hover:text-white'
                      }`}
                    >
                      Automatic
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumberingMode('manual')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                        numberingMode === 'manual'
                          ? 'bg-purple-600 text-white'
                          : 'text-[#9494B0] hover:text-white'
                      }`}
                    >
                      Manual
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="dash-kanda-input" className="block text-[11px] text-[#9494B0]">
                    Kanda (1–7)
                  </label>
                  <input
                    id="dash-kanda-input"
                    type="number"
                    min={1}
                    max={7}
                    value={kandaInput}
                    disabled={Boolean(autopilot?.running)}
                    onChange={(e) => setKandaInput(Math.min(7, Math.max(1, Number(e.target.value) || 1)))}
                    className="mt-1 w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2.5 py-1.5 font-mono text-sm text-[#F5F5FA] tabular-nums focus:border-purple-500 focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="dash-sarga-input" className="block text-[11px] text-[#9494B0]">
                    Sarga
                  </label>
                  <input
                    id="dash-sarga-input"
                    type="number"
                    min={1}
                    value={sargaInput}
                    disabled={Boolean(autopilot?.running)}
                    onChange={(e) => setSargaInput(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1 w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2.5 py-1.5 font-mono text-sm text-[#F5F5FA] tabular-nums focus:border-purple-500 focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label htmlFor="dash-shloka-input" className="block text-[11px] text-[#9494B0]">
                    Shloka
                  </label>
                  <input
                    id="dash-shloka-input"
                    type="number"
                    min={1}
                    value={shlokaInput}
                    disabled={Boolean(autopilot?.running)}
                    onChange={(e) => setShlokaInput(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1 w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2.5 py-1.5 font-mono text-sm text-[#F5F5FA] tabular-nums focus:border-purple-500 focus:outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <a
                  href={generatedSourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[11px] text-purple-300 hover:underline truncate"
                >
                  {generatedSourceUrl}
                </a>
                <button
                  type="button"
                  disabled={Boolean(autopilot?.running)}
                  onClick={() => {
                    setSargaInput((v) => v + 1);
                    setShlokaInput(1);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#242438] bg-[#0C0C12] px-2 py-0.5 text-[11px] text-[#C4C4DC] hover:border-purple-500/50 hover:text-purple-300 disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>New Sarga (Reset Shloka 1)</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-2 space-y-1">
              <label htmlFor="dash-voice-select" className="block text-[11px] text-[#9494B0]">
                Narration Voice
              </label>
              <select
                id="dash-voice-select"
                aria-label="Narration Voice"
                value={voiceName}
                disabled={Boolean(autopilot?.running)}
                onChange={(e) => setVoiceName(e.target.value as typeof voiceName)}
                className="w-full rounded-xl border border-[#242438] bg-[#050507] px-3 py-2.5 text-xs font-medium text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
              >
                <option value="Kore">Voice: Kore</option>
                <option value="Charon">Voice: Charon</option>
                <option value="Puck">Voice: Puck</option>
                <option value="Fenrir">Voice: Fenrir</option>
                <option value="Zephyr">Voice: Zephyr</option>
              </select>
            </div>

            <div className="lg:col-span-1 space-y-1">
              <label htmlFor="dash-dur-select" className="block text-[11px] text-[#9494B0]">
                Length
              </label>
              <select
                id="dash-dur-select"
                aria-label="Duration Minutes"
                value={durationMinutes}
                disabled={Boolean(autopilot?.running)}
                onChange={(e) => setDurationMinutes(Number(e.target.value) as typeof durationMinutes)}
                className="w-full rounded-xl border border-[#242438] bg-[#050507] px-2.5 py-2.5 text-xs font-medium text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
              >
                <option value={3}>3m</option>
                <option value={5}>5m</option>
                <option value={8}>8m</option>
                <option value={10}>10m</option>
              </select>
            </div>

            <div className="lg:col-span-3 flex flex-col gap-2">
              {autopilot?.running && autopilot?.batch?.enabled ? (
                <button
                  type="button"
                  onClick={() => void handleStopBatch()}
                  disabled={stoppingBatch || Boolean(autopilot.batch.stopRequested)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/45 bg-rose-950/30 px-4 py-2.5 text-xs sm:text-sm font-semibold text-rose-200 hover:bg-rose-950/50 disabled:opacity-50 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>
                    {autopilot.batch.stopRequested
                      ? 'Stopping After Current...'
                      : 'Stop After Current Video'}
                  </span>
                </button>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={startingAutopilot || Boolean(autopilot?.running)}
                    onClick={() => void triggerAutopilotMode(true)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-purple-500 disabled:opacity-50 cursor-pointer"
                  >
                    {startingAutopilot || autopilot?.running ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Step {autopilot?.stepNumber || 1}/7...</span>
                      </>
                    ) : (
                      <>
                        <Zap className="h-3.5 w-3.5" />
                        <span>1-Click: Run Continuous Batch</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={startingAutopilot || Boolean(autopilot?.running)}
                    onClick={() => void triggerAutopilotMode(false)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-purple-500/40 bg-[#13131C] px-4 py-1.5 text-[11px] font-semibold text-purple-200 hover:border-purple-400 hover:text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Zap className="h-3 w-3 text-purple-400" />
                    <span>
                      {publishImmediately
                        ? '1-Click: Publish This Video NOW'
                        : '1-Click: Schedule Single Video'}
                    </span>
                  </button>
                  <div className="flex items-center justify-between gap-1 rounded-lg border border-[#242438] bg-[#07070C] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setPublishImmediately(false)}
                      className={`flex-1 rounded px-2 py-1 font-medium transition-colors cursor-pointer ${
                        !publishImmediately
                          ? 'bg-purple-600/30 text-purple-100'
                          : 'text-[#8F89AA] hover:text-white'
                      }`}
                    >
                      Schedule Slot
                    </button>
                    <button
                      type="button"
                      onClick={() => setPublishImmediately(true)}
                      className={`flex-1 rounded px-2 py-1 font-medium transition-colors cursor-pointer ${
                        publishImmediately
                          ? 'bg-emerald-600/30 text-emerald-200'
                          : 'text-[#8F89AA] hover:text-white'
                      }`}
                    >
                      Publish Now
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
            <span className="text-[11px] text-[#9494B0]">
              Uses images from <code className="text-purple-300">IMAGES/&lt;Kanda&gt;/Sarga X/&lt;Shloka #&gt;.png</code> · Auto-advances Shloka → Sarga → Kanda
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-950/25 px-3 py-1 text-[11px] text-purple-200">
              <Calendar className="h-3 w-3 text-purple-400" />
              <span>Daily Slots: 9:00 AM · 3:00 PM · 7:00 PM (Max 3/day, auto next day)</span>
            </span>
          </div>
        </form>

        {(autopilotError || autopilot?.error) && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/25 px-4 py-2.5 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{autopilotError || autopilot?.error}</span>
          </div>
        )}

        {/* Compact 7-Step Progress Strip */}
        <div className="rounded-xl border border-[#1F1F2E] bg-[#050507]/90 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-[#E2E2F0]">
              {autopilot?.phase === 'completed' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : autopilot?.running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
              ) : autopilot?.phase === 'failed' ? (
                <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
              ) : (
                <Zap className="h-3.5 w-3.5 text-purple-400" />
              )}
              <span>{autopilot?.message || 'Ready for 1-Click run'}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {autopilot?.phase === 'waiting_manual_image' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedManualForBase(null);
                      setManualDashImgError(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-purple-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 cursor-pointer"
                  >
                    <UploadCloud className="h-3 w-3" />
                    <span>Upload Image Now</span>
                  </button>
                  {autopilot?.manualImageFolderUrl && (
                    <a
                      href={autopilot.manualImageFolderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-purple-500/40 bg-[#13131C] px-2.5 py-1 text-[11px] font-medium text-purple-300 hover:border-purple-400"
                    >
                      <span>Open Drive</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </>
              )}
              {autopilot?.youtubeUrl && (
                <a
                  href={autopilot.youtubeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-950/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-950/50"
                >
                  <span>YouTube</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7">
            {validationSteps.map((st, idx) => {
              const isCurrent = autopilot?.running && autopilot.stepNumber === idx + 1;
              return (
                <div
                  key={st.key}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                    st.ok
                      ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-300'
                      : isCurrent
                      ? 'border-purple-500/50 bg-purple-950/30 text-purple-300'
                      : 'border-[#1F1F2E] bg-[#0C0C12] text-[#686884]'
                  }`}
                >
                  {st.ok ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 animate-spin text-purple-400 shrink-0" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#2E2E45] shrink-0" />
                  )}
                  <span className="truncate">{st.label}</span>
                </div>
              );
            })}
          </div>

          {autopilot?.batch && (autopilot.batch.completedItems?.length || 0) > 0 && (
            <div className="border-t border-[#1F1F2E] pt-2.5 space-y-1.5">
              <div className="text-[11px] font-medium text-purple-300">
                Scheduled Batch Queue ({autopilot.batch.completedItems?.length || 0} prepared)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(autopilot.batch.completedItems || []).map((item) => (
                  <div
                    key={`${item.ref}-${item.baseName}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-2.5 py-1 text-[11px] text-[#E2E2F0]"
                  >
                    <span className="font-mono text-emerald-300">{item.ref}</span>
                    <span className="text-[#9494B0]">→</span>
                    <span className="font-mono">
                      {item.scheduledDate} {formatSlotTime(item.scheduledTime)}
                    </span>
                    {item.youtubeUrl && (
                      <a
                        href={item.youtubeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-purple-300 hover:text-purple-200"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 1.5. 24/7 Daily 3-Video Scheduler & Kanda/Sarga Image Library */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 24/7 Daily 3-Video Wake-Up Scheduler */}
        <div className="lg:col-span-7 rounded-2xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-purple-400" />
              <div>
                <h2 className="text-sm font-semibold text-[#F5F5FA]">
                  24/7 Daily 3-Video Auto-Scheduler
                </h2>
                <p className="text-[11px] text-[#9494B0]">
                  Wakes {scheduler?.settings.leadMinutes ?? 60} min before publish · Auto-increments Kanda · Sarga · Shloka
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingScheduler}
                onClick={() => void handleToggleDailyScheduler()}
                className={`rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer ${
                  scheduler?.settings.enabled
                    ? 'border-emerald-500/45 bg-emerald-950/30 text-emerald-300'
                    : 'border-[#242438] bg-[#13131C] text-[#9494B0] hover:text-white'
                }`}
              >
                {scheduler?.settings.enabled ? '24/7 Auto: ON' : '24/7 Auto: OFF'}
              </button>
              <button
                type="button"
                onClick={() => void handleRunNextSlotNow()}
                disabled={Boolean(autopilot?.running)}
                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer"
              >
                Run Next Slot Now
              </button>
            </div>
          </div>

          {/* 3 Daily Slot Pills */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(scheduler?.todaySlots || []).map((slot) => (
              <div
                key={slot.slotKey}
                className={`rounded-xl border p-2.5 text-xs space-y-1 ${
                  slot.status === 'scheduled'
                    ? 'border-emerald-500/35 bg-emerald-950/15'
                    : slot.status === 'running'
                    ? 'border-purple-500/50 bg-purple-950/25'
                    : slot.status === 'failed'
                    ? 'border-rose-500/40 bg-rose-950/20'
                    : 'border-[#1F1F2E] bg-[#050507]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[#F5F5FA]">
                    {formatSlotTime(slot.slotTime)}
                  </span>
                  <span className="text-[10px] uppercase font-mono text-[#9494B0]">
                    {slot.status}
                  </span>
                </div>
                <div className="text-[11px] text-[#9494B0]">
                  Wakes {slot.wakeTime} IST {slot.verseRef ? `· VRAM ${slot.verseRef}` : ''}
                </div>
                {slot.errorMessage && (
                  <div className="text-[10px] text-rose-300 truncate" title={slot.errorMessage}>
                    {slot.errorMessage}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Editable Timing Controls */}
          <div className="flex flex-wrap items-end gap-2 pt-1 text-[11px]">
            <div>
              <label className="block text-[#9494B0]">Slot 1 (IST)</label>
              <input
                type="time"
                value={slot1Draft}
                onChange={(e) => setSlot1Draft(e.target.value)}
                className="mt-0.5 rounded-lg border border-[#242438] bg-[#050507] px-2 py-1 font-mono text-xs text-[#F5F5FA]"
              />
            </div>
            <div>
              <label className="block text-[#9494B0]">Slot 2 (IST)</label>
              <input
                type="time"
                value={slot2Draft}
                onChange={(e) => setSlot2Draft(e.target.value)}
                className="mt-0.5 rounded-lg border border-[#242438] bg-[#050507] px-2 py-1 font-mono text-xs text-[#F5F5FA]"
              />
            </div>
            <div>
              <label className="block text-[#9494B0]">Slot 3 (IST)</label>
              <input
                type="time"
                value={slot3Draft}
                onChange={(e) => setSlot3Draft(e.target.value)}
                className="mt-0.5 rounded-lg border border-[#242438] bg-[#050507] px-2 py-1 font-mono text-xs text-[#F5F5FA]"
              />
            </div>
            <div>
              <label className="block text-[#9494B0]">Wake Lead Time</label>
              <select
                value={leadMinutesDraft}
                onChange={(e) => setLeadMinutesDraft(Number(e.target.value))}
                className="mt-0.5 rounded-lg border border-[#242438] bg-[#050507] px-2 py-1 text-xs text-[#F5F5FA]"
              >
                <option value={60}>1 hour before</option>
                <option value={120}>2 hours before</option>
              </select>
            </div>
            <button
              type="button"
              disabled={savingScheduler}
              onClick={() => void handleSaveSchedulerConfig()}
              className="rounded-lg border border-purple-500/40 bg-[#13131C] px-3 py-1.5 text-xs font-medium text-purple-200 hover:border-purple-400 cursor-pointer"
            >
              Save Times
            </button>
          </div>
        </div>

        {/* Dedicated IMAGES/<Kanda>/Sarga X/ Library Card */}
        <div className="lg:col-span-5 rounded-2xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderTree className="h-4 w-4 text-purple-400" />
              <div>
                <h2 className="text-sm font-semibold text-[#F5F5FA]">
                  IMAGES/ Kanda &amp; Sarga Library
                </h2>
                <p className="text-[11px] text-[#9494B0]">
                  2 files (WAV+SRT) in INCOMING/ · Images matched by Shloka #
                </p>
              </div>
            </div>
            {overview?.imageSync?.imagesFolderUrl && (
              <a
                href={overview.imageSync.imagesFolderUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-purple-300 hover:underline inline-flex items-center gap-1"
              >
                Drive <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#9494B0]">
                Image for VRAM {kandaInput}.{sargaInput}.{shlokaInput}:
              </span>
              {currentVerseHasImage.checked ? (
                currentVerseHasImage.foundName ? (
                  <span className="text-emerald-300 font-semibold truncate">
                    ✓ {currentVerseHasImage.foundName}
                  </span>
                ) : (
                  <span className="text-amber-300 font-semibold">Not uploaded yet</span>
                )
              ) : (
                <span className="text-[#686884]">Checking Drive...</span>
              )}
            </div>
            <div className="font-mono text-[10px] text-[#686884] truncate">
              Folder: {currentVerseHasImage.folderPath || `IMAGES/Kanda_${kandaInput}/Sarga ${sargaInput}`}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer">
              {libImgUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImagePlus className="h-3.5 w-3.5" />
              )}
              <span>Upload Shloka {shlokaInput} Image</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleDirectShlokaImageUpload(f);
                  e.target.value = '';
                }}
              />
            </label>

            <button
              type="button"
              disabled={!driveConnected || !config?.driveFolders.mainFolder || syncingImageFolders || Boolean(overview?.imageSync?.running)}
              onClick={() => void handleSyncAllImageFolders()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#13131C] px-3 py-1.5 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 disabled:opacity-45 cursor-pointer"
            >
              <FolderTree className="h-3.5 w-3.5 text-purple-400" />
              <span>
                {overview?.imageSync?.running
                  ? `Syncing ${overview.imageSync.completedSargas}/${overview.imageSync.totalSargas}...`
                  : 'Sync Kanda/Sarga Image Folders'}
              </span>
            </button>
          </div>

          {overview?.imageSync?.running && (
            <div className="space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#191926]">
                <div
                  className="h-full bg-purple-500 transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        ((overview.imageSync.completedSargas || 0) /
                          Math.max(1, overview.imageSync.totalSargas || 645)) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
              <div className="font-mono text-[10px] text-purple-300 truncate">
                {overview.imageSync.currentPath}
              </div>
            </div>
          )}

          {libImgStatus && (
            <div className="text-[11px] text-purple-200">{libImgStatus}</div>
          )}
        </div>
      </section>

      {/* 2. Minimal Live Monitor (Stages 2 & 3) */}
      <section aria-label="Live Pipeline Monitoring" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Stage 2 Monitor */}
        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderInput className="h-4 w-4 text-purple-400" />
              <h2 className="text-sm font-semibold text-[#F5F5FA]">
                INCOMING/ &amp; Render Queue
              </h2>
              <button
                type="button"
                onClick={() => setShowStage2Info((v) => !v)}
                aria-label="Toggle Stage 2 info"
                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#242438] bg-[#13131C] text-[#9494B0] hover:text-purple-300 cursor-pointer"
              >
                <Info className="h-3 w-3" />
              </button>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-[#9494B0]">
              <span className="text-emerald-400">{activeSummary?.completedCount ?? 0} done</span>
              <span>·</span>
              <span className="text-purple-300">{activeSummary?.processingCount ?? 0} active</span>
              <span>·</span>
              <span className="text-rose-400">{activeSummary?.failedCount ?? 0} failed</span>
            </div>
          </div>

          {showStage2Info && (
            <p className="rounded-lg border border-[#242438] bg-[#050507] px-3 py-2 text-[11px] text-[#9494B0]">
              Automatically watches Drive <code className="text-purple-300">INCOMING/</code> for folders with Image + WAV + SRT, renders MP4 into <code className="text-emerald-300">COMPLETED/</code>, and moves the folder to <code className="text-[#E2E2F0]">ARCHIVED/</code>.
            </p>
          )}

          {monitor && (monitor.discoveredProjects?.length || 0) > 0 ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {(monitor.discoveredProjects || []).map((proj) => (
                <div
                  key={proj.folderId}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#1F1F2E] bg-[#050507] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[#F5F5FA] truncate">{proj.folderName}/</div>
                    <div className="text-[11px] text-[#9494B0] truncate">{proj.detail}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      proj.state === 'queued'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : proj.state === 'invalid'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-purple-500/15 text-purple-300'
                    }`}
                  >
                    {proj.state}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-[#1F1F2E] bg-[#050507] px-3 py-3 text-xs text-[#686884]">
              INCOMING/ is empty — ready for next project.
            </div>
          )}

          {activeSummary?.nextQueued ? (
            <div className="flex items-center justify-between gap-3 border-t border-[#1F1F2E] pt-3 text-xs">
              <div>
                <span className="font-semibold text-purple-300">{activeSummary.nextQueued.baseName}</span>
                <div className="text-[#9494B0]">{activeSummary.nextQueued.currentStage}</div>
              </div>
              <span className="font-mono text-purple-300">{activeSummary.nextQueued.progress}%</span>
            </div>
          ) : activeSummary?.latestCompleted ? (
            <div className="flex items-center justify-between gap-3 border-t border-[#1F1F2E] pt-3 text-xs">
              <span className="font-medium text-[#E2E2F0] truncate">
                {activeSummary.latestCompleted.outputMp4Name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {activeSummary.latestCompleted.timelineSummary && (
                  <span className="font-mono text-[11px] text-[#9494B0]">
                    {formatTimecode(activeSummary.latestCompleted.timelineSummary.finalVideoDurationSec)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('completed')}
                  className="text-purple-400 hover:underline font-medium cursor-pointer"
                >
                  History
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Stage 3 Monitor */}
        <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Youtube className="h-4 w-4 text-purple-400" />
              <h2 className="text-sm font-semibold text-[#F5F5FA]">
                COMPLETED/ → YouTube Queue
              </h2>
              <button
                type="button"
                onClick={() => setShowStage3Info((v) => !v)}
                aria-label="Toggle Stage 3 info"
                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#242438] bg-[#13131C] text-[#9494B0] hover:text-purple-300 cursor-pointer"
              >
                <Info className="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('youtube')}
              className="text-xs font-medium text-purple-400 hover:text-purple-300 cursor-pointer"
            >
              Open Publisher →
            </button>
          </div>

          {showStage3Info && (
            <p className="rounded-lg border border-[#242438] bg-[#050507] px-3 py-2 text-[11px] text-[#9494B0]">
              MP4 files inside <code className="text-purple-300">COMPLETED/</code> are analyzed from filename, published to YouTube, and moved into their original <code className="text-[#E2E2F0]">ARCHIVED/&lt;project&gt;/</code> subfolder.
            </p>
          )}

          {youtube && (youtube.recentVideos?.length || 0) > 0 ? (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {(youtube.recentVideos || []).map((vid) => (
                <div
                  key={vid.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#1F1F2E] bg-[#050507] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#F5F5FA] truncate">
                      {vid.originalFilename}
                    </div>
                    <div className="text-[11px] text-[#9494B0]">
                      Sarga {vid.sarga} · Shloka {vid.shloka}
                      {vid.scheduledDate ? ` · ${vid.scheduledDate}` : ''}
                    </div>
                    {vid.lastError && (
                      <div className="text-[11px] text-rose-300 truncate">{vid.lastError}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        vid.status === 'PUBLISHED' || vid.status === 'SCHEDULED'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : vid.status === 'FAILED'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-purple-500/15 text-purple-300'
                      }`}
                    >
                      {vid.status}
                      {vid.status === 'UPLOADING' ? ` ${vid.uploadProgress}%` : ''}
                    </span>
                    {vid.youtubeUrl && (
                      <a
                        href={vid.youtubeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-purple-400 hover:text-purple-300"
                        title="Open on YouTube"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-[#1F1F2E] bg-[#050507] px-3 py-6 text-center text-xs text-[#686884]">
              No videos queued yet.
            </div>
          )}
        </div>
      </section>

      {/* 3. Minimal Footer Quick Setup Strip */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#686884]">Studio Tools</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('subtitles')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#13131C] px-3 py-1.5 text-xs text-[#C4C4DC] hover:border-purple-500/50 cursor-pointer"
          >
            <Subtitles className="h-3.5 w-3.5 text-purple-400" />
            <span>Subtitles</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('template')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#13131C] px-3 py-1.5 text-xs text-[#C4C4DC] hover:border-purple-500/50 cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5 text-purple-400" />
            <span>Layers</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#13131C] px-3 py-1.5 text-xs text-[#C4C4DC] hover:border-purple-500/50 cursor-pointer"
          >
            <Sliders className="h-3.5 w-3.5 text-purple-400" />
            <span>Settings</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('worker')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#13131C] px-3 py-1.5 text-xs text-[#C4C4DC] hover:border-purple-500/50 cursor-pointer"
          >
            <Cpu className="h-3.5 w-3.5 text-purple-400" />
            <span>System &amp; Auth</span>
          </button>
        </div>
      </section>

      {/* Connection Details Modal (Opened Only When Clicking a Connection Icon) */}
      {(connectionModal === 'drive' || connectionModal === 'youtube') && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setConnectionModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl border border-purple-500/35 bg-[#0C0C12] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5FA]">
                {connectionModal === 'drive' && (
                  <>
                    <HardDrive className="h-4 w-4 text-purple-400" />
                    <span>Google Drive Connection (24/7 Auth)</span>
                  </>
                )}
                {connectionModal === 'youtube' && (
                  <>
                    <Youtube className="h-4 w-4 text-purple-400" />
                    <span>YouTube Channel Connection</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setConnectionModal(null)}
                aria-label="Close connection dialog"
                className="rounded-lg p-1 text-[#9494B0] hover:bg-[#13131C] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {connectionModal === 'drive' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#9494B0]">Status</span>
                    <span className={driveConnected ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                      {monitor?.monitoringActive ? 'Monitoring Active' : driveConnected ? 'Connected' : 'Disconnected'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9494B0]">Auth Mode</span>
                    <span className="text-[#E2E2F0] truncate font-mono text-[11px]">
                      {monitor?.authMode === 'oauth-refresh' || monitor?.authMode === 'service-account'
                        ? `Permanent (${monitor.authMode})`
                        : monitor?.authDetail ?? 'Sign in required'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9494B0]">Folders</span>
                    <span className={foldersConfigured ? 'text-emerald-300' : 'text-purple-300'}>
                      {foldersConfigured ? 'VIDEO_AUTOMATION Mapped' : 'Needs Mapping'}
                    </span>
                  </div>
                </div>

                {monitor?.authMode !== 'oauth-refresh' && monitor?.authMode !== 'service-account' && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 p-3 text-[11px] text-amber-200 space-y-2">
                    <div className="font-semibold">Permanent Non-Expiring Drive Login (24/7):</div>
                    <p>
                      Google requires Drive and YouTube to authorize separately (one popup each). Save your Google OAuth Client ID &amp; Secret once, then click <strong>Connect Drive Forever</strong> below.
                    </p>
                    <input
                      type="text"
                      value={oauthClientIdDraft}
                      onChange={(e) => setOauthClientIdDraft(e.target.value)}
                      placeholder="Google OAuth Client ID..."
                      className="w-full rounded-lg border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5FA]"
                    />
                    <input
                      type="password"
                      value={oauthClientSecretDraft}
                      onChange={(e) => setOauthClientSecretDraft(e.target.value)}
                      placeholder="Google OAuth Client Secret..."
                      className="w-full rounded-lg border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5FA]"
                    />
                    <button
                      type="button"
                      disabled={!oauthClientIdDraft.trim() || !oauthClientSecretDraft.trim()}
                      onClick={async () => {
                        const res = await fetch('/api/google-oauth/credentials', {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            clientId: oauthClientIdDraft.trim(),
                            clientSecret: oauthClientSecretDraft.trim(),
                          }),
                        });
                        if (res.ok) {
                          setOauthSavingMsg('Saved! Now click Connect Drive Forever below.');
                          setOauthClientIdDraft('');
                          setOauthClientSecretDraft('');
                          await Promise.all([loadOverview(), onRefreshStudio()]);
                        }
                      }}
                      className="rounded-lg bg-amber-500/80 px-3 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400 disabled:opacity-45 cursor-pointer"
                    >
                      Save OAuth Client Credentials
                    </button>
                    {oauthSavingMsg && <div className="text-emerald-300">{oauthSavingMsg}</div>}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onSignInDrive()}
                    className="rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
                  >
                    {youtube?.offlineOAuthConfigured
                      ? 'Connect Drive Forever (Offline OAuth)'
                      : driveConnected
                      ? 'Reconnect / Switch Drive'
                      : 'Connect Google Drive'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConnectionModal(null);
                      onStartProcessing();
                    }}
                    className="rounded-lg border border-[#242438] bg-[#13131C] px-3.5 py-2 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 cursor-pointer"
                  >
                    Manage Drive Folders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConnectionModal(null);
                      onNavigate('worker');
                    }}
                    className="rounded-lg border border-[#242438] bg-[#13131C] px-3.5 py-2 text-xs font-medium text-purple-300 hover:border-purple-500/50 cursor-pointer"
                  >
                    Permanent Server Auth
                  </button>
                </div>
              </div>
            )}

            {connectionModal === 'youtube' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#9494B0]">Status</span>
                    <span className={ytOk ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                      {ytOk ? 'Connected' : 'Not Connected'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9494B0]">Session Mode</span>
                    <span className={youtube?.hasRefreshToken ? 'text-emerald-300 font-mono text-[11px]' : 'text-amber-300 font-mono text-[11px]'}>
                      {youtube?.hasRefreshToken
                        ? 'Permanent Refresh (Never Expires)'
                        : 'Temporary 55-Min Session'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#9494B0]">Channel</span>
                    <span className="text-[#E2E2F0] truncate">
                      {youtube?.channelTitle || 'Connect channel for publishing'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9494B0]">Queue</span>
                    <span className="font-mono text-[#E2E2F0]">
                      {youtube?.scheduledCount ?? 0} scheduled · {youtube?.publishedCount ?? 0} live
                    </span>
                  </div>
                </div>

                {!youtube?.hasRefreshToken && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 p-3 text-[11px] text-amber-200 space-y-2">
                    <div className="font-semibold">Never-Expire Permanent YouTube Login:</div>
                    <p className="leading-relaxed">
                      YouTube and Drive use the same Client ID below in two separate popups (Google forbids requesting YouTube &amp; Drive in one popup). Sign into your main owner <code className="text-purple-200">@gmail.com</code> (then pick your Brand Channel like <strong>Telugu Kathala Koyila</strong> — picking a Brand account on Google’s email chooser shows <em>“Service unavailable”</em>), and click <strong>Publish App</strong> in Google Cloud OAuth Consent Screen.
                    </p>
                    <div className="text-[10px] font-mono text-purple-200 break-all bg-[#050507] px-2 py-1 rounded border border-[#242438]">
                      Redirect URI: {typeof window !== 'undefined' ? `${window.location.origin}/auth/youtube/callback` : 'http://localhost:3000/auth/youtube/callback'}
                    </div>
                    <input
                      type="text"
                      value={oauthClientIdDraft}
                      onChange={(e) => setOauthClientIdDraft(e.target.value)}
                      placeholder="Google OAuth Client ID..."
                      className="w-full rounded-lg border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5FA]"
                    />
                    <input
                      type="password"
                      value={oauthClientSecretDraft}
                      onChange={(e) => setOauthClientSecretDraft(e.target.value)}
                      placeholder="Google OAuth Client Secret..."
                      className="w-full rounded-lg border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5FA]"
                    />
                    <input
                      type="password"
                      value={oauthRefreshTokenDraft}
                      onChange={(e) => setOauthRefreshTokenDraft(e.target.value)}
                      placeholder="Optional: Paste permanent Refresh Token (1//0g...) to skip redirect popup"
                      className="w-full rounded-lg border border-[#242438] bg-[#050507] px-2.5 py-1.5 font-mono text-[11px] text-[#F5F5FA]"
                    />
                    <button
                      type="button"
                      disabled={!oauthClientIdDraft.trim() || !oauthClientSecretDraft.trim()}
                      onClick={async () => {
                        setYtConnectError(null);
                        setOauthSavingMsg(null);
                        try {
                          if (oauthRefreshTokenDraft.trim()) {
                            const res = await fetch('/api/youtube/connect-refresh-token', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                clientId: oauthClientIdDraft.trim(),
                                clientSecret: oauthClientSecretDraft.trim(),
                                refreshToken: oauthRefreshTokenDraft.trim(),
                              }),
                            });
                            const d = (await res.json()) as { error?: string; channel?: { title?: string } };
                            if (!res.ok) throw new Error(d.error || 'Could not validate Refresh Token.');
                            setOauthSavingMsg(`Permanently connected ${d.channel?.title || 'YouTube + Drive'} (Never Expires)!`);
                            setOauthRefreshTokenDraft('');
                          } else {
                            const res = await fetch('/api/google-oauth/credentials', {
                              method: 'PUT',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                clientId: oauthClientIdDraft.trim(),
                                clientSecret: oauthClientSecretDraft.trim(),
                              }),
                            });
                            if (!res.ok) throw new Error('Failed saving OAuth Client credentials.');
                            setOauthSavingMsg('Saved! Now click Reconnect YouTube & Drive below.');
                          }
                          await Promise.all([loadOverview(), onRefreshStudio()]);
                        } catch (err) {
                          setYtConnectError(err instanceof Error ? err.message : 'Failed saving OAuth setup.');
                        }
                      }}
                      className="rounded-lg bg-amber-500/85 px-3 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400 disabled:opacity-45 cursor-pointer"
                    >
                      {oauthRefreshTokenDraft.trim() ? 'Save & Connect Forever' : 'Save OAuth Client ID & Secret'}
                    </button>
                    {oauthSavingMsg && <div className="text-emerald-300">{oauthSavingMsg}</div>}
                  </div>
                )}

                {ytConnectError && (
                  <p className="text-xs text-rose-300">{ytConnectError}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConnectYouTube()}
                    disabled={connectingYt}
                    className="rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer"
                  >
                    {connectingYt
                      ? 'Connecting...'
                      : youtube?.offlineOAuthConfigured
                      ? 'Connect Forever (Offline OAuth)'
                      : ytOk
                      ? 'Reconnect YouTube & Drive'
                      : 'Connect YouTube & Drive'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConnectionModal(null);
                      onNavigate('youtube');
                    }}
                    className="rounded-lg border border-[#242438] bg-[#13131C] px-3.5 py-2 text-xs font-medium text-[#E2E2F0] hover:border-purple-500/50 cursor-pointer"
                  >
                    Open YouTube Hub
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* AI Models, Quality Badges, Pre-Flight Quota & Custom Backup Pool Modal */}
      <AiModelsModal
        open={connectionModal === 'ai'}
        onClose={() => setConnectionModal(null)}
        durationMinutes={durationMinutes}
        geminiConfigured={Boolean(overview?.geminiConfigured)}
        ffmpegAvailable={Boolean(monitor?.ffmpegAvailable)}
        onChanged={loadOverview}
      />

      {/* Free Universal Phone Link ($0 Cloudflare Tunnel) & Failure Alerts Modal */}
      <RemoteLinkAlertsModal
        openTab={connectionModal === 'remote' || connectionModal === 'alerts' ? connectionModal : null}
        onClose={() => setConnectionModal(null)}
        tunnel={overview?.tunnel || null}
        notifications={overview?.notifications || []}
        notifierSettings={overview?.notifierSettings || null}
        onRefresh={loadOverview}
        onActionType={(act) => {
          if (act === 'upload_image') {
            setDismissedManualForBase(null);
          } else if (act === 'retry') {
            void handleRunNextSlotNow();
          }
        }}
      />

      {/* In-App Modal Prompt When 1-Click Pipeline Needs Manual Image After Pushing Audio + SRT */}
      {autopilot?.phase === 'waiting_manual_image' &&
        autopilot.baseName &&
        dismissedManualForBase !== autopilot.baseName && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
            onClick={() => setDismissedManualForBase(autopilot.baseName)}
          >
            <div
              role="dialog"
              aria-modal="true"
              className="w-full max-w-md rounded-2xl border border-purple-500/45 bg-[#0C0C12] p-6 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#F5F5FA]">
                    Audio &amp; SRT Ready — Upload Scene Image
                  </h3>
                  <p className="text-xs text-[#9494B0]">
                    <code className="text-purple-300">{autopilot.baseName}.wav</code> and{' '}
                    <code className="text-purple-300">{autopilot.baseName}.srt</code> are saved inside Drive{' '}
                    <code className="text-[#E2E2F0]">INCOMING/{autopilot.baseName}/</code>. Upload the Shloka image below — it saves straight into <code className="text-purple-300">IMAGES/Kanda/Sarga {autopilot.sarga}/</code> and immediately renders &amp; schedules YouTube.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDismissedManualForBase(autopilot.baseName)}
                  className="rounded-lg p-1 text-[#9494B0] hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-purple-500/45 bg-[#050507] px-4 py-5 text-xs text-[#C8C8E0] hover:border-purple-400 cursor-pointer">
                <UploadCloud className="h-5 w-5 text-purple-400" />
                <span>
                  {manualDashImgDataUrl
                    ? 'Change Selected Image'
                    : 'Click to Select Scene Image (.png, .jpg, .webp)'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setManualDashImgError(null);
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        setManualDashImgDataUrl(reader.result);
                        setManualDashImgMime(f.type || 'image/png');
                      }
                    };
                    reader.readAsDataURL(f);
                  }}
                />
              </label>

              {manualDashImgDataUrl && (
                <img
                  src={manualDashImgDataUrl}
                  alt="Scene artwork preview"
                  className="w-full h-36 rounded-lg object-cover border border-purple-500/30"
                />
              )}

              {manualDashImgError && (
                <p className="text-xs text-rose-300">{manualDashImgError}</p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {autopilot.manualImageFolderUrl ? (
                  <a
                    href={autopilot.manualImageFolderUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-purple-300 hover:underline"
                  >
                    Or Open Drive Folder ↗
                  </a>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDismissedManualForBase(autopilot.baseName)}
                    className="rounded-lg border border-[#242438] bg-[#13131C] px-3 py-2 text-xs text-[#C4C4DC] hover:text-white cursor-pointer"
                  >
                    Upload Later
                  </button>
                  <button
                    type="button"
                    disabled={!manualDashImgDataUrl || uploadingDashImg}
                    onClick={async () => {
                      if (!manualDashImgDataUrl) return;
                      setUploadingDashImg(true);
                      setManualDashImgError(null);
                      try {
                        const token = getInMemoryAccessToken();
                        const res = await fetch('/api/autopilot/upload-manual-image', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            ...(token ? { Authorization: `Bearer ${token}` } : {}),
                          },
                          body: JSON.stringify({
                            imageDataUrl: manualDashImgDataUrl,
                            imageMimeType: manualDashImgMime,
                          }),
                        });
                        const data = (await res.json().catch(() => ({}))) as { error?: string };
                        if (!res.ok) {
                          throw new Error(data.error || 'Failed uploading image.');
                        }
                        setManualDashImgDataUrl('');
                        await Promise.all([loadOverview(), onRefreshStudio()]);
                      } catch (err) {
                        setManualDashImgError(
                          err instanceof Error ? err.message : 'Failed uploading image.'
                        );
                      } finally {
                        setUploadingDashImg(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer"
                  >
                    {uploadingDashImg ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Sending...</span>
                      </>
                    ) : (
                      <span>Send Image &amp; Continue</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
