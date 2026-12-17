import { DEFAULT_SETTINGS_SEED } from '../lib/ramayanam';
import type { DriveFolderMapping, JobRecord, StudioConfig } from '../shared/types';

export interface GitHubWorkflowRunSummary {
  id: number;
  run_number: number;
  name: string;
  status: string;
  conclusion: string | null;
  event: string;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export interface GitHubWorkflowStepSummary {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
}

export interface CloudControlOverridesPayload {
  updatedAt?: string;
  youtubePointer?: Record<string, unknown> & {
    kandaNumber?: number;
    nextSarga?: number;
    nextShloka?: number;
    defaultPlaylistId?: string | null;
  };
  scheduler?: Record<string, unknown>;
  aiPreferences?: Record<string, unknown>;
  notifierSettings?: Record<string, unknown>;
  studioConfig?: Partial<StudioConfig>;
  saveAsDefaultStudioConfig?: boolean;
  pendingRun?: {
    nonce: string;
    mode: 'slot' | 'single' | 'batch';
    kanda?: number;
    sarga?: number;
    shloka?: number;
    url?: string;
    voiceName?: string;
    durationMinutes?: number;
    publishImmediately?: boolean;
    requestedAt: string;
  };
}

export interface CloudBridgeUiState {
  active: boolean;
  hasToken: boolean;
  repo: string;
  branch: string;
  syncing: boolean;
  error: string | null;
  lastSyncedAt: string | null;
  snapshotGeneratedAt: string | null;
  workflowState: string | null; // 'active' | 'disabled_manually' | ...
  latestRun: GitHubWorkflowRunSummary | null;
  recentRuns: GitHubWorkflowRunSummary[];
  liveJobSteps: GitHubWorkflowStepSummary[];
  hasPendingOverrides: boolean;
  actionBanner: string | null;
}

const LS_PAT_KEY = 'ramayana_gh_pat';
const LS_REPO_KEY = 'ramayana_gh_repo';
const LS_BRANCH_KEY = 'ramayana_gh_branch';
const DEFAULT_REPO = 'Yoursmanideep/Ramayan';
const DEFAULT_BRANCH = 'main';
const TELEMETRY_BRANCH = 'live-telemetry';
const WORKFLOW_FILE = 'cloud_autopilot.yml';

let installed = false;
let rawFetch: typeof window.fetch | null = null;
let cachedSnapshot: Record<string, any> | null = null;
let cachedOverrides: CloudControlOverridesPayload | null = null;
let cachedAtMs = 0;
let inflightRefresh: Promise<void> | null = null;

const listeners = new Set<() => void>();

const bridgeState: CloudBridgeUiState = {
  active: false,
  hasToken: false,
  repo: DEFAULT_REPO,
  branch: DEFAULT_BRANCH,
  syncing: false,
  error: null,
  lastSyncedAt: null,
  snapshotGeneratedAt: null,
  workflowState: null,
  latestRun: null,
  recentRuns: [],
  liveJobSteps: [],
  hasPendingOverrides: false,
  actionBanner: null,
};

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeCloudBridge(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getCloudBridgeState(): CloudBridgeUiState {
  return { ...bridgeState, recentRuns: [...bridgeState.recentRuns] };
}

export function isCloudStaticHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host.endsWith('.github.io')) return true;
  try {
    return new URLSearchParams(window.location.search).get('cloud') === '1';
  } catch {
    return false;
  }
}

function getCredentials(): { pat: string; repo: string; branch: string } {
  if (typeof window === 'undefined') {
    return { pat: '', repo: DEFAULT_REPO, branch: DEFAULT_BRANCH };
  }
  const pat = (window.localStorage.getItem(LS_PAT_KEY) || '').trim();
  const repo = (window.localStorage.getItem(LS_REPO_KEY) || DEFAULT_REPO).trim() || DEFAULT_REPO;
  const branch = (window.localStorage.getItem(LS_BRANCH_KEY) || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH;
  return { pat, repo, branch };
}

export function saveCloudCredentials(params: { pat: string; repo?: string; branch?: string }) {
  if (typeof window === 'undefined') return;
  const trimmedPat = params.pat.trim();
  if (trimmedPat) {
    window.localStorage.setItem(LS_PAT_KEY, trimmedPat);
  } else {
    window.localStorage.removeItem(LS_PAT_KEY);
  }
  const repo = (params.repo || DEFAULT_REPO).trim() || DEFAULT_REPO;
  const branch = (params.branch || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH;
  window.localStorage.setItem(LS_REPO_KEY, repo);
  window.localStorage.setItem(LS_BRANCH_KEY, branch);
  bridgeState.hasToken = Boolean(trimmedPat);
  bridgeState.repo = repo;
  bridgeState.branch = branch;
  bridgeState.error = null;
  cachedAtMs = 0;
  notifyListeners();
  if (trimmedPat) {
    void refreshCloudTelemetry(true);
  }
}

export function clearCloudCredentials() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(LS_PAT_KEY);
  bridgeState.hasToken = false;
  bridgeState.error = null;
  bridgeState.workflowState = null;
  bridgeState.latestRun = null;
  bridgeState.recentRuns = [];
  cachedSnapshot = null;
  cachedOverrides = null;
  cachedAtMs = 0;
  notifyListeners();
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

async function ghApi(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const fetchFn = rawFetch || window.fetch.bind(window);
  const { pat } = getCredentials();
  if (!pat) {
    throw new Error('GitHub token is not connected yet. Enter your token in the top Cloud bar.');
  }
  const headers = new Headers(init.headers || {});
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('Authorization', `Bearer ${pat}`);
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  return fetchFn(`https://api.github.com${path}`, {
    ...init,
    headers,
    cache: 'no-store',
  });
}

function buildFallbackStudioConfig(): StudioConfig {
  const emptyFolders: DriveFolderMapping = {
    mainFolder: null,
    staticFolder: null,
    introFolder: null,
    outroFolder: null,
    layerFolder: null,
    inputFolder: null,
    completedFolder: null,
    archiveFolder: null,
    imagesFolder: null,
  };
  return {
    driveFolders: emptyFolders,
    templateMapping: {
      projectName: 'New Project 6',
      timelineName: 'Timeline 1',
      fps: 24,
      introTrackIndex: 1,
      introClipName: 'intro.mp4',
      introDurationSec: 39,
      imageTrackIndex: 1,
      imageClipName: 'image.jpg',
      mainAudioTrackIndex: 5,
      mainAudioClipName: 'main_audio.mp3',
      secondAudioTrackIndex: 2,
      secondAudioClipName: 'layer_audio.mp3',
      secondAudioStartSec: 39,
      secondAudioDurationSec: 208,
      conclusionTrackIndex: 1,
      conclusionClipName: 'outro1.mp4',
      conclusionDurationSec: 3.5,
      overlayTracks: [
        {
          id: 'layer-video-1',
          label: 'Layer Video Overlay',
          videoTrackIndex: 2,
          clipName: 'layer_video.mp4',
          startSec: 39,
          durationSec: 208,
          locked: false,
        },
      ],
      inspectedAt: null,
    },
    layerSettings: {
      audio: { enabled: true, volume: 0.25, preservePitch: true, fadeInSec: 1.5, fadeOutSec: 2.0 },
      video: {
        enabled: true,
        opacity: 0.35,
        scaleMode: 'fill',
        scalePct: 100,
        positionPreset: 'center',
        offsetX: 0,
        offsetY: 0,
        blendMode: 'normal',
      },
    },
    subtitleSettings: {
      fontFamily: 'Noto Sans Telugu Condensed',
      fontSize: 58,
      zoom: 1.4,
      lineSpacing: 3,
      fontColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineThickness: 0,
      backgroundColor: '#000000',
      backgroundOpacity: 0.5,
      cornerRadius: 0.045,
      position: 'center',
      horizontalAlign: 'center',
      verticalAlign: 'middle',
      verticalOffsetPct: 4.8,
      maxLineLength: 46,
      safeMarginX: 96,
      safeMarginY: 72,
    },
    generalSettings: {
      executionMode: 'ffmpeg',
      autoMonitorEnabled: true,
      uploadStabilitySec: 15,
      introAudioEnabled: false,
      transitionType: 'none',
      transitionDurationSec: 0.5,
      imageScalingMode: 'fit',
      imagePositioning: 'center',
      videoResolution: '2048x1152',
      frameRate: 24,
      exportFormat: 'mp4',
      renderQuality: 'high',
      audioCodec: 'aac',
      audioSampleRate: 48000,
      audioBitrateKbps: 320,
      outputNamingConvention: '{srtName}.mp4',
      autoPollIntervalSec: 30,
    },
    lastSavedAt: null,
  };
}

function buildFallbackYouTubeSettings() {
  return {
    id: 1,
    ...DEFAULT_SETTINGS_SEED,
    nextShloka: 4,
    playlists: [] as any[],
    updatedAt: new Date().toISOString(),
  };
}

export function getQuickTransferLink(): string | null {
  if (typeof window === 'undefined') return null;
  const { pat, repo, branch } = getCredentials();
  if (!pat) return null;
  const q = new URLSearchParams();
  q.set('gh_pat', pat);
  if (repo && repo !== DEFAULT_REPO) q.set('gh_repo', repo);
  if (branch && branch !== DEFAULT_BRANCH) q.set('gh_branch', branch);
  return `${window.location.origin}${window.location.pathname}#${q.toString()}`;
}

function getEmptySnapshot(): Record<string, any> {
  return {
    version: 1,
    generatedAt: null,
    lastControlAppliedAt: null,
    overview: {
      dashboard: {
        totalProcessed: 0,
        completedCount: 0,
        failedCount: 0,
        queuedCount: 0,
        processingCount: 0,
        latestCompleted: null,
        nextQueued: null,
        worker: {
          workerId: 'cloud-gh',
          hostname: 'github-actions',
          resolveVersion: 'ffmpeg-cloud',
          resolveConnected: true,
          status: 'online',
          lastHeartbeatAt: null,
          activeJobId: null,
          osPlatform: 'linux',
          pythonVersion: '3',
          workDir: '/github/workspace',
        },
        monitor: {
          monitoringActive: false,
          scanning: false,
          authMode: 'none',
          authDetail: 'GitHub Actions Cloud (connect GitHub token above to view live status)',
          lastScanAt: null,
          nextScanAt: null,
          lastError: null,
          staticAssets: {
            introName: null,
            outroName: null,
            layerAudioName: null,
            layerVideoName: null,
            ready: false,
            error: null,
          },
          discoveredProjects: [],
          ffmpegAvailable: true,
          ffmpegVersion: 'ubuntu-latest',
        },
      },
      autopilot: {
        running: false,
        phase: 'idle',
        stepNumber: 0,
        totalSteps: 7,
        kanda: 1,
        sarga: 1,
        shloka: 4,
        url: 'https://heritage.iitk.ac.in/VRAM/1.1.4',
        baseName: 'BalaKanda_Sarga_01_Shloka_04',
        message: 'Connect your GitHub token at the top bar to view live cloud status.',
        detail: 'Waiting for GitHub telemetry sync',
        validations: {
          sourceVerified: false,
          scriptVerified: false,
          audioSynced: false,
          imageGenerated: false,
          drivePushed: false,
          videoRendered: false,
          youtubePublished: false,
          archivedTogether: false,
        },
        batch: {
          enabled: false,
          stopRequested: false,
          totalPrepared: 0,
          completedItems: [],
          stopReason: null,
        },
        stage2JobId: null,
        youtubeVideoId: null,
        youtubeUrl: null,
        error: null,
        startedAt: null,
        updatedAt: new Date().toISOString(),
        manualImageFolderUrl: null,
      },
      geminiConfigured: true,
      capacityForecast: {
        maxVideosPossibleToday: 0,
        remainingRequestsToday: 0,
        limitingFactor: bridgeState.hasToken
          ? 'Waiting for first cloud snapshot'
          : 'Connect GitHub token above',
        canRunOneVideo: false,
        blockReason: bridgeState.hasToken
          ? null
          : 'Enter your GitHub Fine-Grained Token at the top bar to load live capacity & status.',
      },
      scheduler: {
        settings: {
          enabled: true,
          slotsIst: ['09:00', '15:00', '19:00'],
          leadMinutes: 60,
          voiceName: 'Kore',
          durationMinutes: 5,
        },
        istNowDate: new Date().toISOString().slice(0, 10),
        istNowTime: '--:--',
        nextWakeSlot: null,
        todaySlots: [],
        isSlotExecuting: false,
      },
      notifications: [],
      notifierSettings: { enabled: false, ntfyTopic: '', webhookUrl: '' },
      imageSync: {
        running: false,
        totalKandas: 7,
        completedKandas: 0,
        totalSargas: 0,
        completedSargas: 0,
        currentPath: '',
        imagesFolderId: null,
        imagesFolderUrl: null,
        error: null,
      },
      tunnel: {
        installed: false,
        binaryPath: null,
        running: true,
        installing: false,
        publicUrl: typeof window !== 'undefined' ? window.location.href : 'https://yoursmanideep.github.io/studio/',
        mode: 'named',
        lastError: null,
        startedAt: null,
        settings: {
          autoStart: false,
          mode: 'named',
          namedToken: '',
          customPublicUrl: 'https://yoursmanideep.github.io/studio/',
          remotePasscode: '',
        },
      },
      youtube: {
        connected: false,
        hasRefreshToken: false,
        offlineOAuthConfigured: true,
        channelTitle: null,
        channelThumbnail: null,
        kandaNumber: 1,
        nextSarga: 1,
        nextShloka: 4,
        totalQueued: 0,
        activeUpload: null,
        scheduledCount: 0,
        publishedCount: 0,
        failedCount: 0,
        recentVideos: [],
      },
    },
    modelsStatus: {
      preferences: { preferredScriptModel: null, preferredTtsModel: null },
      models: [],
      forecast: null,
    },
    youtubeSettings: buildFallbackYouTubeSettings(),
    youtubeVideos: [],
    youtubeLogs: [],
    jobs: [] as JobRecord[],
    studioConfig: buildFallbackStudioConfig(),
  };
}

function getEffectiveSnapshot(): Record<string, any> {
  const base = cachedSnapshot
    ? JSON.parse(JSON.stringify(cachedSnapshot))
    : getEmptySnapshot();

  // Always guarantee complete typed StudioConfig and YouTube AppSettings shapes
  const defCfg = buildFallbackStudioConfig();
  const baseCfg = base.studioConfig || {};
  base.studioConfig = {
    ...defCfg,
    ...baseCfg,
    driveFolders: { ...defCfg.driveFolders, ...(baseCfg.driveFolders || {}) },
    templateMapping: { ...defCfg.templateMapping, ...(baseCfg.templateMapping || {}) },
    layerSettings: {
      audio: { ...defCfg.layerSettings.audio, ...(baseCfg.layerSettings?.audio || {}) },
      video: { ...defCfg.layerSettings.video, ...(baseCfg.layerSettings?.video || {}) },
    },
    subtitleSettings: { ...defCfg.subtitleSettings, ...(baseCfg.subtitleSettings || {}) },
    generalSettings: { ...defCfg.generalSettings, ...(baseCfg.generalSettings || {}) },
  };
  base.youtubeSettings = {
    ...buildFallbackYouTubeSettings(),
    ...(base.youtubeSettings || {}),
  };

  const lastAppliedAt = String(base.lastControlAppliedAt || '');
  const overrideAt = String(cachedOverrides?.updatedAt || '');
  const hasNewerOverride =
    Boolean(overrideAt) && (!lastAppliedAt || Date.parse(overrideAt) > Date.parse(lastAppliedAt));
  bridgeState.hasPendingOverrides = hasNewerOverride;

  if (hasNewerOverride && cachedOverrides) {
    if (cachedOverrides.youtubePointer) {
      const yp = cachedOverrides.youtubePointer;
      base.youtubeSettings = { ...base.youtubeSettings, ...yp };
      if (Number.isFinite(yp.kandaNumber)) {
        base.overview.youtube.kandaNumber = yp.kandaNumber;
      }
      if (Number.isFinite(yp.nextSarga)) {
        base.overview.youtube.nextSarga = yp.nextSarga;
      }
      if (Number.isFinite(yp.nextShloka)) {
        base.overview.youtube.nextShloka = yp.nextShloka;
      }
    }
    if (cachedOverrides.studioConfig) {
      const sc = cachedOverrides.studioConfig;
      base.studioConfig = {
        ...base.studioConfig,
        ...sc,
        layerSettings: sc.layerSettings
          ? {
              audio: { ...base.studioConfig.layerSettings.audio, ...(sc.layerSettings.audio || {}) },
              video: { ...base.studioConfig.layerSettings.video, ...(sc.layerSettings.video || {}) },
            }
          : base.studioConfig.layerSettings,
        subtitleSettings: sc.subtitleSettings
          ? { ...base.studioConfig.subtitleSettings, ...sc.subtitleSettings }
          : base.studioConfig.subtitleSettings,
        generalSettings: sc.generalSettings
          ? { ...base.studioConfig.generalSettings, ...sc.generalSettings }
          : base.studioConfig.generalSettings,
      };
    }
    if (cachedOverrides.scheduler && base.overview?.scheduler?.settings) {
      base.overview.scheduler.settings = {
        ...base.overview.scheduler.settings,
        ...cachedOverrides.scheduler,
      };
    }
    if (cachedOverrides.aiPreferences && base.modelsStatus) {
      base.modelsStatus.preferences = {
        ...(base.modelsStatus.preferences || {}),
        ...cachedOverrides.aiPreferences,
      };
    }
    if (cachedOverrides.notifierSettings && base.overview) {
      base.overview.notifierSettings = {
        ...(base.overview.notifierSettings || {}),
        ...cachedOverrides.notifierSettings,
      };
    }
  }

  // Overlay live GitHub Actions workflow state & latest run status
  if (bridgeState.workflowState && bridgeState.workflowState !== 'active' && base.overview?.scheduler?.settings) {
    base.overview.scheduler.settings.enabled = false;
  }
  const activeRun = bridgeState.latestRun;
  if (activeRun && (activeRun.status === 'in_progress' || activeRun.status === 'queued')) {
    base.overview.scheduler.isSlotExecuting = true;
    const liveStepReady =
      Boolean(base.overview?.autopilot?.running) && Number(base.overview?.autopilot?.stepNumber || 0) >= 1;
    if (!liveStepReady) {
      base.overview.autopilot.running = true;
      base.overview.autopilot.phase = activeRun.status === 'queued' ? 'extracting' : 'scripting';
      base.overview.autopilot.stepNumber = Math.max(1, Number(base.overview.autopilot.stepNumber || 0));
      base.overview.autopilot.kanda = base.overview.youtube?.kandaNumber || base.overview.autopilot.kanda || 1;
      base.overview.autopilot.sarga = base.overview.youtube?.nextSarga || base.overview.autopilot.sarga || 1;
      base.overview.autopilot.shloka = base.overview.youtube?.nextShloka || base.overview.autopilot.shloka || 1;
      base.overview.autopilot.message = `GitHub Actions Run #${activeRun.run_number} (${activeRun.status}) — live on Ubuntu runner`;
      base.overview.autopilot.detail = 'Waiting for step telemetry stream...';
    }
  }

  return base;
}

export async function refreshCloudTelemetry(force = false): Promise<void> {
  const { pat, repo, branch } = getCredentials();
  bridgeState.repo = repo;
  bridgeState.branch = branch;
  bridgeState.hasToken = Boolean(pat);

  const isActiveRun =
    bridgeState.latestRun?.status === 'in_progress' || bridgeState.latestRun?.status === 'queued';
  const ttlMs = isActiveRun ? 4_000 : 12_000;
  if (!force && cachedSnapshot && Date.now() - cachedAtMs < ttlMs) {
    return;
  }
  if (inflightRefresh && !force) {
    return inflightRefresh;
  }

  const fetchFn = rawFetch || window.fetch.bind(window);

  const work = (async () => {
    bridgeState.syncing = true;
    notifyListeners();
    try {
      let mainSnap: Record<string, any> | null = null;
      let liveSnap: Record<string, any> | null = null;

      if (!pat) {
        // Read-only fallback when repo is public (so new browsers/phones view live state without token first)
        const tsBust = Date.now();
        const [rawMain, rawLive, rawOvr, pubRuns] = await Promise.all([
          fetchFn(`https://raw.githubusercontent.com/${repo}/refs/heads/${encodeURIComponent(branch)}/cloud/live_status.json?t=${tsBust}`, { cache: 'no-store' }).catch(() => null),
          fetchFn(`https://raw.githubusercontent.com/${repo}/refs/heads/${TELEMETRY_BRANCH}/cloud/live_status.json?t=${tsBust}`, { cache: 'no-store' }).catch(() => null),
          fetchFn(`https://raw.githubusercontent.com/${repo}/refs/heads/${encodeURIComponent(branch)}/cloud/control_overrides.json?t=${tsBust}`, { cache: 'no-store' }).catch(() => null),
          fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`, { cache: 'no-store' }).catch(() => null),
        ]);
        if (rawMain?.ok) mainSnap = await rawMain.json().catch(() => null);
        if (rawLive?.ok) liveSnap = await rawLive.json().catch(() => null);
        if (rawOvr?.ok) cachedOverrides = await rawOvr.json().catch(() => null);
        if (pubRuns?.ok) {
          const rb = (await pubRuns.json().catch(() => ({}))) as { workflow_runs?: GitHubWorkflowRunSummary[] };
          const runs = Array.isArray(rb.workflow_runs) ? rb.workflow_runs : [];
          bridgeState.recentRuns = runs;
          bridgeState.latestRun = runs[0] || null;
        }
        const mainTs = Date.parse(String(mainSnap?.generatedAt || '')) || 0;
        const liveTs = Date.parse(String(liveSnap?.generatedAt || '')) || 0;
        const chosenSnap = liveTs > mainTs ? liveSnap : (mainSnap || liveSnap);
        if (chosenSnap) {
          cachedSnapshot = chosenSnap;
          bridgeState.snapshotGeneratedAt = chosenSnap.generatedAt || null;
        }
        cachedAtMs = Date.now();
        bridgeState.lastSyncedAt = new Date().toISOString();
        bridgeState.error = null;
        return;
      }

      const [snapMainRes, snapLiveRes, ovrRes, wfRes, runsRes] = await Promise.all([
        ghApi(`/repos/${repo}/contents/cloud/live_status.json?ref=${encodeURIComponent(branch)}`),
        ghApi(`/repos/${repo}/contents/cloud/live_status.json?ref=${TELEMETRY_BRANCH}`).catch(() => null),
        ghApi(`/repos/${repo}/contents/cloud/control_overrides.json?ref=${encodeURIComponent(branch)}`).catch(() => null),
        ghApi(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`),
        ghApi(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`),
      ]);

      if (snapMainRes.status === 401 || snapMainRes.status === 403) {
        throw new Error('GitHub token rejected (401/403). Check Contents & Actions Read/Write permissions.');
      }
      if (snapMainRes.ok) {
        const snapBody = (await snapMainRes.json()) as { content?: string };
        if (snapBody.content) {
          mainSnap = JSON.parse(decodeBase64Utf8(snapBody.content));
        }
      }
      if (snapLiveRes && snapLiveRes.ok) {
        const liveBody = (await snapLiveRes.json()) as { content?: string };
        if (liveBody.content) {
          liveSnap = JSON.parse(decodeBase64Utf8(liveBody.content));
        }
      }
      const mainTs = Date.parse(String(mainSnap?.generatedAt || '')) || 0;
      const liveTs = Date.parse(String(liveSnap?.generatedAt || '')) || 0;
      const chosenSnap = liveTs > mainTs ? liveSnap : (mainSnap || liveSnap);
      if (chosenSnap) {
        cachedSnapshot = chosenSnap;
        bridgeState.snapshotGeneratedAt = chosenSnap.generatedAt || null;
      } else if (snapMainRes.status === 404) {
        bridgeState.snapshotGeneratedAt = null;
      }

      if (ovrRes && ovrRes.ok) {
        const ovrBody = (await ovrRes.json()) as { content?: string };
        if (ovrBody.content) {
          cachedOverrides = JSON.parse(decodeBase64Utf8(ovrBody.content));
        }
      } else if (ovrRes && ovrRes.status === 404) {
        cachedOverrides = null;
      }

      if (wfRes.ok) {
        const wfBody = (await wfRes.json()) as { state?: string };
        bridgeState.workflowState = wfBody.state || null;
      }
      if (runsRes.ok) {
        const runsBody = (await runsRes.json()) as { workflow_runs?: GitHubWorkflowRunSummary[] };
        const runs = Array.isArray(runsBody.workflow_runs) ? runsBody.workflow_runs : [];
        bridgeState.recentRuns = runs;
        bridgeState.latestRun = runs[0] || null;
      }

      if (
        bridgeState.latestRun &&
        (bridgeState.latestRun.status === 'in_progress' || bridgeState.latestRun.status === 'queued')
      ) {
        const jobsRes = await ghApi(
          `/repos/${repo}/actions/runs/${bridgeState.latestRun.id}/jobs`
        ).catch(() => null);
        if (jobsRes?.ok) {
          const jobsData = (await jobsRes.json()) as {
            jobs?: Array<{ steps?: GitHubWorkflowStepSummary[] }>;
          };
          bridgeState.liveJobSteps = jobsData.jobs?.[0]?.steps || [];
        }
      } else {
        bridgeState.liveJobSteps = [];
      }

      cachedAtMs = Date.now();
      bridgeState.lastSyncedAt = new Date().toISOString();
      bridgeState.error = null;
    } catch (err) {
      bridgeState.error = err instanceof Error ? err.message : 'Failed fetching GitHub telemetry.';
    } finally {
      bridgeState.syncing = false;
      notifyListeners();
    }
  })();

  inflightRefresh = work.finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

async function writeControlOverrides(
  mutator: (current: CloudControlOverridesPayload) => CloudControlOverridesPayload
): Promise<CloudControlOverridesPayload> {
  const { repo, branch } = getCredentials();

  const writeAttempt = async (): Promise<CloudControlOverridesPayload> => {
    let existingSha: string | undefined;
    let current: CloudControlOverridesPayload = {};
    const getRes = await ghApi(
      `/repos/${repo}/contents/cloud/control_overrides.json?ref=${encodeURIComponent(branch)}`
    );
    if (getRes.ok) {
      const data = (await getRes.json()) as { sha?: string; content?: string };
      existingSha = data.sha;
      if (data.content) {
        try {
          current = JSON.parse(decodeBase64Utf8(data.content));
        } catch {
          current = {};
        }
      }
    }

    const nextPayload: CloudControlOverridesPayload = {
      ...mutator(current),
      updatedAt: new Date().toISOString(),
    };

    const putRes = await ghApi(`/repos/${repo}/contents/cloud/control_overrides.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: 'chore(cloud-ui): update studio control settings [skip ci]',
        content: encodeBase64Utf8(JSON.stringify(nextPayload, null, 2)),
        branch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });

    if (!putRes.ok) {
      const msg = await putRes.text().catch(() => '');
      throw Object.assign(new Error(`GitHub save failed (${putRes.status}): ${msg.slice(0, 140)}`), {
        status: putRes.status,
      });
    }
    return nextPayload;
  };

  let saved: CloudControlOverridesPayload;
  try {
    saved = await writeAttempt();
  } catch (err: any) {
    if (err?.status === 409) {
      saved = await writeAttempt();
    } else {
      throw err;
    }
  }

  cachedOverrides = saved;
  bridgeState.hasPendingOverrides = true;
  bridgeState.actionBanner = 'Settings saved to Yoursmanideep/Ramayan (applied on next run).';
  notifyListeners();
  return saved;
}

export async function dispatchCloudWorkflow(
  action: 'serverless' | 'health' | 'sync-only' = 'serverless',
  slot: 'auto' | '09:00' | '15:00' | '19:00' = 'auto',
  mode: 'slot' | 'single' | 'batch' = 'slot',
  publishImmediately = false
): Promise<void> {
  const { repo, branch } = getCredentials();
  const res = await ghApi(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ref: branch,
      inputs: {
        slot,
        action,
        mode,
        publish_immediately: publishImmediately ? 'true' : 'false',
      },
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not trigger GitHub Actions (${res.status}): ${txt.slice(0, 140)}`);
  }
  bridgeState.actionBanner =
    action === 'sync-only'
      ? 'Cloud telemetry sync dispatched (~20s).'
      : `Dispatched GitHub Cloud (${mode}, ${publishImmediately ? 'Publish Now' : `slot=${slot}`}). Live progress streaming...`;
  notifyListeners();
  window.setTimeout(() => {
    void refreshCloudTelemetry(true);
  }, 2500);
}

async function writePendingImageToTelemetryBranch(payload: {
  kanda: number;
  sarga: number;
  shloka: number;
  imageDataUrl: string;
  imageMimeType?: string;
}): Promise<void> {
  const { repo, branch } = getCredentials();
  // Ensure `live-telemetry` branch exists cleanly
  const checkBranch = await ghApi(`/repos/${repo}/git/ref/heads/${TELEMETRY_BRANCH}`);
  if (!checkBranch.ok) {
    const mainRefRes = await ghApi(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
    if (mainRefRes.ok) {
      const mainRef = (await mainRefRes.json()) as { object?: { sha?: string } };
      if (mainRef.object?.sha) {
        await ghApi(`/repos/${repo}/git/refs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: `refs/heads/${TELEMETRY_BRANCH}`, sha: mainRef.object.sha }),
        });
      }
    }
  }

  let existingSha: string | undefined;
  const getRes = await ghApi(
    `/repos/${repo}/contents/cloud/pending_image.json?ref=${TELEMETRY_BRANCH}`
  );
  if (getRes.ok) {
    const meta = (await getRes.json()) as { sha?: string };
    existingSha = meta.sha;
  }

  const contentPayload = {
    nonce: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kanda: payload.kanda,
    sarga: payload.sarga,
    shloka: payload.shloka,
    imageDataUrl: payload.imageDataUrl,
    imageMimeType: payload.imageMimeType,
    uploadedAt: new Date().toISOString(),
  };

  const putRes = await ghApi(`/repos/${repo}/contents/cloud/pending_image.json`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `chore(cloud-ui): stage image for ${payload.kanda}.${payload.sarga}.${payload.shloka} [skip ci]`,
      content: encodeBase64Utf8(JSON.stringify(contentPayload)),
      branch: TELEMETRY_BRANCH,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });
  if (!putRes.ok) {
    const txt = await putRes.text().catch(() => '');
    throw new Error(`Image upload staging failed (${putRes.status}): ${txt.slice(0, 120)}`);
  }
}

export async function setCloudWorkflowEnabled(enabled: boolean): Promise<void> {
  const { repo } = getCredentials();
  const endpoint = enabled ? 'enable' : 'disable';
  const res = await ghApi(`/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/${endpoint}`, {
    method: 'PUT',
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not ${endpoint} GitHub workflow (${res.status}): ${txt.slice(0, 140)}`);
  }
  bridgeState.workflowState = enabled ? 'active' : 'disabled_manually';
  await writeControlOverrides((cur) => ({
    ...cur,
    scheduler: { ...(cur.scheduler || {}), enabled },
  }));
  bridgeState.actionBanner = enabled
    ? '24/7 Cloud Schedule RESUMED (8 AM / 2 PM / 6 PM IST auto-runs).'
    : '24/7 Cloud Schedule PAUSED — no automatic cron runs will fire until resumed.';
  notifyListeners();
}

export async function cancelActiveCloudRun(): Promise<void> {
  const { repo } = getCredentials();
  await refreshCloudTelemetry(true);
  const running = bridgeState.recentRuns.find(
    (r) => r.status === 'in_progress' || r.status === 'queued'
  );
  if (!running) {
    bridgeState.actionBanner = 'No active GitHub Actions run to cancel.';
    notifyListeners();
    return;
  }
  const res = await ghApi(`/repos/${repo}/actions/runs/${running.id}/cancel`, {
    method: 'POST',
  });
  if (!res.ok && res.status !== 202) {
    throw new Error(`Could not cancel run #${running.run_number} (${res.status}).`);
  }
  bridgeState.actionBanner = `Cancellation requested for Run #${running.run_number}.`;
  notifyListeners();
  window.setTimeout(() => void refreshCloudTelemetry(true), 2500);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function readRequestJson(init?: RequestInit): Promise<Record<string, any>> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, any>;
  } catch {
    return {};
  }
}

async function handleVirtualApiRequest(
  pathWithQuery: string,
  init?: RequestInit
): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();
  const [pathname, queryStr] = pathWithQuery.split('?');
  const params = new URLSearchParams(queryStr || '');

  // Auth status never blocks the GitHub Pages shell (GitHub PAT guards write/private access)
  if (pathname === '/api/auth/remote-status') {
    return jsonResponse({ required: false, unlocked: true });
  }

  // Ensure cached telemetry is populated cleanly when a GitHub PAT exists
  if (method === 'GET') {
    await refreshCloudTelemetry(false);
  }
  const snap = getEffectiveSnapshot();

  if (method === 'GET') {
    if (pathname === '/api/unified-overview') {
      return jsonResponse(snap.overview);
    }
    if (pathname === '/api/config') {
      return jsonResponse(snap.studioConfig || buildFallbackStudioConfig());
    }
    if (pathname === '/api/dashboard') {
      return jsonResponse(snap.overview?.dashboard);
    }
    if (pathname === '/api/jobs') {
      return jsonResponse({ jobs: snap.jobs || [] });
    }
    if (pathname === '/api/worker/status') {
      return jsonResponse({
        worker: null,
        workerKeyConfigured: true,
        envKeyOverride: false,
        monitor: snap.overview?.dashboard?.monitor,
      });
    }
    if (pathname === '/api/drive/session-token') {
      return jsonResponse({
        connected: Boolean(snap.overview?.dashboard?.monitor?.driveConnected),
        accessToken: null,
        authMode: snap.overview?.dashboard?.monitor?.authMode || 'cloud-secret',
        detail: 'Authenticated on GitHub Cloud via encrypted secrets',
      });
    }
    if (pathname === '/api/google-oauth/credentials') {
      return jsonResponse({
        configured: Boolean(snap.overview?.youtube?.offlineOAuthConfigured),
        maskedClientId: 'Stored in GitHub Secrets',
      });
    }
    if (pathname === '/api/secrets/gemini-key') {
      return jsonResponse({
        configured: Boolean(snap.overview?.geminiConfigured),
        maskedKey: 'Stored in GitHub Secrets',
      });
    }
    if (pathname === '/api/models/status') {
      return jsonResponse(
        snap.modelsStatus || { preferences: {}, models: [], forecast: snap.overview?.capacityForecast }
      );
    }
    if (pathname === '/api/scheduler/status') {
      return jsonResponse(snap.overview?.scheduler);
    }
    if (pathname === '/api/notifications') {
      return jsonResponse({
        notifications: snap.overview?.notifications || [],
        settings: snap.overview?.notifierSettings || { enabled: false, ntfyTopic: '', webhookUrl: '' },
      });
    }
    if (pathname === '/api/tunnel/status') {
      return jsonResponse(snap.overview?.tunnel);
    }
    if (pathname === '/api/youtube/settings') {
      return jsonResponse(snap.youtubeSettings);
    }
    if (pathname === '/api/youtube/status') {
      const yt = snap.overview?.youtube || {};
      return jsonResponse({
        connected: Boolean(yt.connected),
        hasRefreshToken: Boolean(yt.hasRefreshToken),
        offlineOAuthConfigured: Boolean(yt.offlineOAuthConfigured),
        channelTitle: yt.channelTitle || null,
        channelId: null,
        channelThumbnail: yt.channelThumbnail || null,
        kandaNumber: snap.youtubeSettings?.kandaNumber ?? yt.kandaNumber ?? 1,
        nextSarga: snap.youtubeSettings?.nextSarga ?? yt.nextSarga ?? 1,
        nextShloka: snap.youtubeSettings?.nextShloka ?? yt.nextShloka ?? 4,
        defaultPlaylistId: snap.youtubeSettings?.defaultPlaylistId ?? null,
        playlists: snap.youtubeSettings?.playlists || [],
      });
    }
    if (pathname === '/api/youtube/videos') {
      return jsonResponse({ videos: snap.youtubeVideos || [], logs: snap.youtubeLogs || [] });
    }
    if (pathname === '/api/audio-studio/vram/catalog') {
      return jsonResponse({ items: [] });
    }
    if (pathname === '/api/youtube/drive-completed') {
      return jsonResponse({ files: [] });
    }
    if (pathname === '/api/images/check') {
      const k = params.get('kanda') || '1';
      const s = params.get('sarga') || '1';
      const sh = params.get('shloka') || '1';
      return jsonResponse({
        found: null,
        imageMeta: null,
        folderPathLabel: `Drive IMAGES/Kanda ${k}/Sarga ${s} (Shloka ${sh} checked live during Cloud Run)`,
      });
    }
  }

  // Mutations routed to GitHub Actions / control_overrides.json
  try {
    if (pathname === '/api/autopilot/start' && method === 'POST') {
      const body = await readRequestJson(init);
      const isBatch = body.continuousBatch === true;
      const runMode: 'single' | 'batch' = isBatch ? 'batch' : 'single';
      const pubNow = Boolean(body.publishImmediately);
      const nonce = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      await writeControlOverrides((cur) => ({
        ...cur,
        youtubePointer: {
          ...(cur.youtubePointer || {}),
          ...(Number.isFinite(body.kanda) ? { kandaNumber: Number(body.kanda) } : {}),
          ...(Number.isFinite(body.sarga) ? { nextSarga: Number(body.sarga) } : {}),
          ...(Number.isFinite(body.shloka) ? { nextShloka: Number(body.shloka) } : {}),
        },
        scheduler: {
          ...(cur.scheduler || {}),
          ...(body.voiceName ? { voiceName: body.voiceName } : {}),
          ...(body.durationMinutes ? { durationMinutes: Number(body.durationMinutes) } : {}),
        },
        pendingRun: {
          nonce,
          mode: runMode,
          ...(Number.isFinite(body.kanda) ? { kanda: Number(body.kanda) } : {}),
          ...(Number.isFinite(body.sarga) ? { sarga: Number(body.sarga) } : {}),
          ...(Number.isFinite(body.shloka) ? { shloka: Number(body.shloka) } : {}),
          ...(body.url ? { url: String(body.url) } : {}),
          ...(body.voiceName ? { voiceName: String(body.voiceName) } : {}),
          ...(body.durationMinutes ? { durationMinutes: Number(body.durationMinutes) } : {}),
          publishImmediately: pubNow,
          requestedAt: new Date().toISOString(),
        },
      }));
      await dispatchCloudWorkflow('serverless', 'auto', runMode, pubNow);
      return jsonResponse({
        ...getEffectiveSnapshot().overview.autopilot,
        running: true,
        stepNumber: 1,
        message: `Starting 1-Click Cloud ${isBatch ? 'Batch' : 'Publish'} for ${body.kanda || 1}.${body.sarga || 1}.${body.shloka || 1}...`,
        detail: 'GitHub Actions Ubuntu + FFmpeg runner booting (~20s)',
      });
    }

    if (pathname === '/api/scheduler/run-next' && method === 'POST') {
      const nonce = `slot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await writeControlOverrides((cur) => ({
        ...cur,
        pendingRun: {
          nonce,
          mode: 'slot',
          requestedAt: new Date().toISOString(),
        },
      }));
      await dispatchCloudWorkflow('serverless', 'auto', 'slot', false);
      return jsonResponse({
        ok: true,
        scheduler: getEffectiveSnapshot().overview.scheduler,
      });
    }

    if (pathname === '/api/autopilot/stop' && method === 'POST') {
      await cancelActiveCloudRun();
      return jsonResponse({
        ...getEffectiveSnapshot().overview.autopilot,
        running: false,
      });
    }

    if (pathname === '/api/scheduler/settings' && (method === 'PUT' || method === 'POST')) {
      const body = await readRequestJson(init);
      if (typeof body.enabled === 'boolean') {
        await setCloudWorkflowEnabled(body.enabled);
      } else {
        await writeControlOverrides((cur) => ({
          ...cur,
          scheduler: { ...(cur.scheduler || {}), ...body },
        }));
      }
      return jsonResponse(getEffectiveSnapshot().overview.scheduler);
    }

    if (pathname === '/api/youtube/settings' && (method === 'PUT' || method === 'POST')) {
      const body = await readRequestJson(init);
      await writeControlOverrides((cur) => ({
        ...cur,
        youtubePointer: {
          ...(cur.youtubePointer || {}),
          ...body,
        },
      }));
      bridgeState.actionBanner = 'YouTube settings saved to GitHub (will apply cleanly to Drive & next run).';
      notifyListeners();
      return jsonResponse(getEffectiveSnapshot().youtubeSettings);
    }

    if (
      (pathname === '/api/config' && method === 'PUT') ||
      ((pathname === '/api/config/save-defaults' || pathname === '/api/config/reset') && method === 'POST')
    ) {
      const body = await readRequestJson(init);
      const nextCfg = pathname === '/api/config/reset' ? buildFallbackStudioConfig() : body;
      await writeControlOverrides((cur) => ({
        ...cur,
        studioConfig: nextCfg,
        ...(pathname === '/api/config/save-defaults' ? { saveAsDefaultStudioConfig: true } : {}),
      }));
      bridgeState.actionBanner =
        pathname === '/api/config/save-defaults'
          ? 'Saved as personal default on GitHub — will apply to all upcoming Cloud FFmpeg videos.'
          : 'Studio settings saved to GitHub — will apply cleanly to the next Cloud FFmpeg video.';
      notifyListeners();
      return jsonResponse(getEffectiveSnapshot().studioConfig);
    }

    if ((pathname === '/api/images/upload' || pathname === '/api/autopilot/upload-manual-image') && method === 'POST') {
      const body = await readRequestJson(init);
      const k = Number(body.kandaNumber || body.kanda || snap.youtubeSettings?.kandaNumber || 1);
      const s = Number(body.sargaNumber || body.sarga || snap.youtubeSettings?.nextSarga || 1);
      const sh = Number(body.shlokaNumber || body.shloka || snap.youtubeSettings?.nextShloka || 1);
      await writePendingImageToTelemetryBranch({
        kanda: k,
        sarga: s,
        shloka: sh,
        imageDataUrl: String(body.imageDataUrl || ''),
        imageMimeType: body.imageMimeType ? String(body.imageMimeType) : undefined,
      });
      await dispatchCloudWorkflow('sync-only', 'auto', 'slot', false);
      bridgeState.actionBanner = `Uploaded Shloka ${k}.${s}.${sh} image & queued Google Drive sync (~25s).`;
      notifyListeners();
      return jsonResponse({
        ok: true,
        uploadedName: `s${sh}.png`,
        folderPathLabel: `IMAGES/Kanda ${k}/Sarga ${s}`,
      });
    }

    if (pathname === '/api/models/preferences' && method === 'PUT') {
      const body = await readRequestJson(init);
      await writeControlOverrides((cur) => ({
        ...cur,
        aiPreferences: { ...(cur.aiPreferences || {}), ...body },
      }));
      return jsonResponse(getEffectiveSnapshot().modelsStatus);
    }

    if (pathname === '/api/notifications/settings' && method === 'PUT') {
      const body = await readRequestJson(init);
      await writeControlOverrides((cur) => ({
        ...cur,
        notifierSettings: { ...(cur.notifierSettings || {}), ...body },
      }));
      return jsonResponse({ settings: getEffectiveSnapshot().overview.notifierSettings });
    }

    if (
      (pathname === '/api/monitor/scan' ||
        pathname === '/api/cloud/backup-now' ||
        pathname === '/api/images/sync-folders' ||
        pathname === '/api/youtube/scan-drive-completed' ||
        pathname === '/api/youtube/playlists/sync' ||
        pathname === '/api/models/refresh') &&
      method === 'POST'
    ) {
      await dispatchCloudWorkflow('sync-only', 'auto', 'slot', false);
      return jsonResponse(
        pathname === '/api/models/refresh'
          ? { ...(snap.modelsStatus || {}), ok: true }
          : { ok: true, playlists: snap.youtubeSettings?.playlists || [] }
      );
    }
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'GitHub Cloud action failed.' },
      400
    );
  }

  return jsonResponse(
    {
      error:
        'This action runs inside GitHub Actions Cloud or requires localhost Studio (OAuth secrets must stay in GitHub Secrets).',
    },
    400
  );
}

export function installCloudPagesBridge(): boolean {
  if (installed || !isCloudStaticHost()) {
    return bridgeState.active;
  }
  installed = true;
  bridgeState.active = true;

  // Support 1-click quick connect via private URL hash (#gh_pat=...) from user's other device/browser
  try {
    const hash = window.location.hash || '';
    if (hash.includes('gh_pat=')) {
      const hp = new URLSearchParams(hash.replace(/^#/, ''));
      const incomingPat = (hp.get('gh_pat') || '').trim();
      const incomingRepo = (hp.get('gh_repo') || '').trim();
      const incomingBranch = (hp.get('gh_branch') || '').trim();
      if (incomingPat) {
        window.localStorage.setItem(LS_PAT_KEY, incomingPat);
        if (incomingRepo) window.localStorage.setItem(LS_REPO_KEY, incomingRepo);
        if (incomingBranch) window.localStorage.setItem(LS_BRANCH_KEY, incomingBranch);
      }
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  } catch {
    // ignore hash parsing error
  }

  const creds = getCredentials();
  bridgeState.hasToken = Boolean(creds.pat);
  bridgeState.repo = creds.repo;
  bridgeState.branch = creds.branch;

  rawFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;

    const resolveInit = async (): Promise<RequestInit | undefined> => {
      if (init) return init;
      if (typeof Request !== 'undefined' && input instanceof Request) {
        const body =
          input.method !== 'GET' && input.method !== 'HEAD'
            ? await input.clone().text().catch(() => undefined)
            : undefined;
        return { method: input.method, headers: input.headers, body };
      }
      return undefined;
    };

    if (urlStr.startsWith('/api/')) {
      return handleVirtualApiRequest(urlStr, await resolveInit());
    }
    if (typeof window !== 'undefined' && urlStr.startsWith(`${window.location.origin}/api/`)) {
      const rel = urlStr.slice(window.location.origin.length);
      return handleVirtualApiRequest(rel, await resolveInit());
    }
    return rawFetch!(input, init);
  };

  void refreshCloudTelemetry(true);
  return true;
}
