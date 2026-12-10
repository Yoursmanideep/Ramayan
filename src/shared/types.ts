export type JobStatus =
  | 'Waiting for files'
  | 'Validating inputs'
  | 'Downloading files'
  | 'Opening Resolve'
  | 'Replacing image'
  | 'Replacing audio'
  | 'Adjusting timeline'
  | 'Importing subtitles'
  | 'Saving project'
  | 'Rendering video'
  | 'Uploading outputs'
  | 'Completed'
  | 'Failed';

export type NavPageId =
  | 'dashboard'
  | 'audio-studio'
  | 'inputs'
  | 'template'
  | 'timeline'
  | 'subtitles'
  | 'settings'
  | 'queue'
  | 'completed'
  | 'youtube'
  | 'failed'
  | 'worker'
  | 'tutorial';

export interface DriveItemRef {
  id: string;
  name: string;
  mimeType?: string;
  webViewLink?: string;
}

export interface DriveFolderMapping {
  mainFolder: DriveItemRef | null;
  staticFolder: DriveItemRef | null;
  introFolder: DriveItemRef | null;
  outroFolder: DriveItemRef | null;
  layerFolder: DriveItemRef | null;
  inputFolder: DriveItemRef | null;
  completedFolder: DriveItemRef | null;
  archiveFolder: DriveItemRef | null;
  imagesFolder?: DriveItemRef | null;
  // Optional legacy fields retained for backward compatibility with Resolve template mode
  templateFile?: DriveItemRef | null;
  processingFolder?: DriveItemRef | null;
  failedFolder?: DriveItemRef | null;
}

export interface OverlayTrackMapping {
  id: string;
  label: string;
  videoTrackIndex: number;
  clipName: string;
  startSec: number;
  durationSec: number;
  locked: boolean;
}

export interface LayerAudioSettings {
  enabled: boolean;
  volume: number;
  preservePitch: boolean;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface LayerVideoSettings {
  enabled: boolean;
  opacity: number;
  scaleMode: 'fill' | 'fit' | 'stretch' | 'custom';
  scalePct: number;
  positionPreset: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'custom';
  offsetX: number;
  offsetY: number;
  blendMode: 'normal' | 'screen' | 'add';
}

export interface LayerSettings {
  audio: LayerAudioSettings;
  video: LayerVideoSettings;
}

export interface TemplateMapping {
  projectName: string;
  timelineName: string;
  fps: number;
  introTrackIndex: number;
  introClipName: string;
  introDurationSec: number;
  imageTrackIndex: number;
  imageClipName: string;
  mainAudioTrackIndex: number;
  mainAudioClipName: string;
  secondAudioTrackIndex: number;
  secondAudioClipName: string;
  secondAudioStartSec: number;
  secondAudioDurationSec: number;
  conclusionTrackIndex: number;
  conclusionClipName: string;
  conclusionDurationSec: number;
  overlayTracks: OverlayTrackMapping[];
  inspectedAt: string | null;
}

export interface SubtitleSettings {
  fontFamily: string;
  fontSize: number;
  zoom: number;
  lineSpacing: number;
  fontColor: string;
  outlineColor: string;
  outlineThickness: number;
  backgroundColor: string;
  backgroundOpacity: number;
  cornerRadius: number;
  position: 'bottom' | 'lower-third' | 'center' | 'top';
  horizontalAlign: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  verticalOffsetPct: number;
  maxLineLength: number;
  safeMarginX: number;
  safeMarginY: number;
}

export interface GeneralSettings {
  executionMode: 'ffmpeg' | 'resolve';
  autoMonitorEnabled: boolean;
  uploadStabilitySec: number;
  introAudioEnabled: boolean;
  transitionType: 'none' | 'fade';
  transitionDurationSec: number;
  imageScalingMode: 'fit' | 'fill' | 'crop' | 'stretch';
  imagePositioning: 'center' | 'top' | 'bottom' | 'ken-burns-subtle';
  videoResolution: '2048x1152' | '1920x1080' | '3840x2160' | '1280x720';
  frameRate: 24 | 25 | 30 | 60;
  exportFormat: 'mp4';
  renderQuality: 'high' | 'medium' | 'master';
  audioCodec: 'aac' | 'pcm';
  audioSampleRate: 48000 | 44100;
  audioBitrateKbps: 192 | 256 | 320;
  outputNamingConvention:
    | '{srtName}.mp4'
    | '{projectName}.mp4'
    | '{baseName}_Project.drp / {baseName}_Final.mp4';
  autoPollIntervalSec: number;
}

export interface StudioConfig {
  driveFolders: DriveFolderMapping;
  templateMapping: TemplateMapping;
  layerSettings: LayerSettings;
  subtitleSettings: SubtitleSettings;
  generalSettings: GeneralSettings;
  lastSavedAt: string | null;
}

export type InputFileRole = 'image' | 'audio' | 'srt' | 'unsupported';

export interface InputFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  role: InputFileRole;
  durationSec?: number;
  webViewLink?: string;
}

export interface InputValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  imageFile: InputFileMeta | null;
  audioFile: InputFileMeta | null;
  srtFile: InputFileMeta | null;
  unsupportedFiles: InputFileMeta[];
  fingerprint: string | null;
}

export interface SrtCue {
  index: number;
  startMs: number;
  endMs: number;
  startTimecode: string;
  endTimecode: string;
  text: string;
}

export interface SrtValidationResult {
  valid: boolean;
  cues: SrtCue[];
  errors: string[];
  warnings: string[];
  totalDurationSec: number;
  rawText: string;
}

export interface TimelineSegment {
  id: string;
  label: string;
  trackLabel: string;
  trackType: 'video' | 'overlay' | 'audio' | 'subtitle';
  startSec: number;
  endSec: number;
  durationSec: number;
  protectedUnchanged: boolean;
  accent: 'blue' | 'purple' | 'neutral' | 'emerald' | 'amber';
}

export interface TimelinePlanResult {
  valid: boolean;
  error: string | null;
  introStartSec: number;
  introEndSec: number;
  introDurationSec: number;
  middleImageStartSec: number;
  middleImageEndSec: number;
  middleImageDurationSec: number;
  conclusionStartSec: number;
  conclusionEndSec: number;
  conclusionDurationSec: number;
  mainAudioStartSec: number;
  mainAudioEndSec: number;
  mainAudioDurationSec: number;
  finalVideoDurationSec: number;
  segments: TimelineSegment[];
}

export interface JobLogEntry {
  timestamp: string;
  stage: JobStatus;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface JobRecord {
  id: string;
  baseName: string;
  projectFolderId?: string | null;
  projectFolderName?: string | null;
  inputFingerprint: string;
  status: JobStatus;
  progress: number;
  currentStage: string;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  errorDetails: string | null;
  imageFile: InputFileMeta;
  audioFile: InputFileMeta;
  srtFile: InputFileMeta;
  mainAudioDurationSec: number;
  timelineSummary: TimelinePlanResult | null;
  outputDrpName: string;
  outputDrpDriveId: string | null;
  outputDrpUrl: string | null;
  outputMp4Name: string;
  outputMp4DriveId: string | null;
  outputMp4Url: string | null;
  logs: JobLogEntry[];
}

export interface WorkerStatus {
  workerId: string;
  hostname: string;
  resolveVersion: string;
  resolveConnected: boolean;
  status: 'online' | 'busy' | 'offline';
  lastHeartbeatAt: string | null;
  activeJobId: string | null;
  osPlatform: string;
  pythonVersion: string;
  workDir: string;
}

export interface DiscoveredIncomingProject {
  folderId: string;
  folderName: string;
  state: 'waiting-upload' | 'waiting-image' | 'queued' | 'processing' | 'completed' | 'failed' | 'invalid';
  detail: string;
  fileCount: number;
  jobId?: string;
}

export interface DriveMonitorStatus {
  monitoringActive: boolean;
  scanning: boolean;
  authMode: 'service-account' | 'oauth-refresh' | 'session-token' | 'none';
  authDetail: string;
  lastScanAt: string | null;
  nextScanAt: string | null;
  lastError: string | null;
  staticAssets: {
    introName: string | null;
    outroName: string | null;
    layerAudioName: string | null;
    layerVideoName: string | null;
    ready: boolean;
    error: string | null;
  };
  discoveredProjects: DiscoveredIncomingProject[];
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
}

export interface DashboardSummary {
  totalProcessed: number;
  completedCount: number;
  processingCount: number;
  failedCount: number;
  queuedCount: number;
  latestCompleted: JobRecord | null;
  nextQueued: JobRecord | null;
  worker: WorkerStatus;
  monitor: DriveMonitorStatus;
}
