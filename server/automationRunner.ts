import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  claimNextQueuedJob,
  createJob,
  findDuplicateJobByFingerprint,
  findLatestJobByProjectFolder,
  getDefaultMonitorStatus,
  getStudioConfig,
  hasActiveProcessingJob,
  recoverInterruptedJobs,
  saveStudioConfig,
  updateJob,
} from './db';
import {
  DriveAuthManager,
  autoDiscoverVideoAutomationFolders,
  downloadDriveFileToDisk,
  findOrCreateDriveSubfolder,
  isDriveUnauthorizedError,
  listDriveFolderChildren,
  moveDriveItemToFolder,
  trashDriveItem,
  uploadFileToDriveResumable,
  type DriveFileItem,
} from './driveClient';
import { classifyInputFileRole, validateInputFileSet } from '../src/shared/inputValidator';
import {
  ensureImagesPopulatedIfEmpty,
  findImageInKandaSarga,
  parseKandaSargaShlokaFromNames,
} from './imageLibraryManager';
import { parseAndValidateSrt } from '../src/shared/srtParser';
import {
  calculateTimelinePlan,
  deriveProjectOutputNames,
} from '../src/shared/timelineRules';
import type {
  DiscoveredIncomingProject,
  DriveMonitorStatus,
  InputFileMeta,
  JobRecord,
  StudioConfig,
} from '../src/shared/types';

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
const WORK_DIR = path.join(DATA_DIR, 'workdir');
const WORKER_SCRIPT = path.resolve(process.cwd(), 'worker', 'ffmpeg_renderer.py');

interface CachedStaticAssets {
  introPath: string;
  introName: string;
  introDurationSec: number;
  outroPath: string;
  outroName: string;
  outroDurationSec: number;
  layerAudioPath: string | null;
  layerAudioName: string | null;
  layerVideoPath: string | null;
  layerVideoName: string | null;
}

interface StabilityRecord {
  sig: string;
  firstStableAt: number;
  seenCount: number;
}

const IGNORED_OS_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store', '.__ds_store']);

function isIgnoredOsFile(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return IGNORED_OS_FILES.has(lower) || lower.startsWith('._');
}

function isVideoItem(item: DriveFileItem): boolean {
  const lower = item.name.toLowerCase();
  return (
    item.mimeType.startsWith('video/') ||
    ['.mp4', '.mov', '.mkv', '.webm', '.avi'].some((ext) => lower.endsWith(ext))
  );
}

function isAudioItem(item: DriveFileItem): boolean {
  const lower = item.name.toLowerCase();
  return (
    item.mimeType.startsWith('audio/') ||
    ['.mp3', '.wav', '.m4a', '.aac', '.flac'].some((ext) => lower.endsWith(ext))
  );
}

function findPythonExecutable(): string {
  return process.env.PYTHON_BIN?.trim() || 'python';
}

function findFfprobeExecutable(): string {
  if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
    return process.env.FFPROBE_PATH;
  }
  const localApp = process.env.LOCALAPPDATA || '';
  if (localApp) {
    const pkgsDir = path.join(localApp, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(pkgsDir)) {
      for (const entry of fs.readdirSync(pkgsDir)) {
        if (entry.startsWith('Gyan.FFmpeg')) {
          const base = path.join(pkgsDir, entry);
          for (const sub of fs.readdirSync(base)) {
            const candidate = path.join(base, sub, 'bin', 'ffprobe.exe');
            if (fs.existsSync(candidate)) return candidate;
          }
        }
      }
    }
  }
  return 'ffprobe';
}

async function probeMediaDuration(filePath: string): Promise<number> {
  const ffprobe = findFfprobeExecutable();
  return new Promise((resolve, reject) => {
    const proc = spawn(
      ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      { windowsHide: true }
    );
    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d.toString()));
    proc.stderr.on('data', (d) => (err += d.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffprobe failed (${code}): ${err.trim()}`));
        return;
      }
      const val = Number(out.trim());
      if (!Number.isFinite(val) || val <= 0) {
        reject(new Error(`Invalid media duration from ffprobe for ${path.basename(filePath)}`));
        return;
      }
      resolve(val);
    });
  });
}

export class AutomationRunner {
  public readonly driveAuth = new DriveAuthManager();
  private status: DriveMonitorStatus = getDefaultMonitorStatus();
  private stabilityMap = new Map<string, StabilityRecord>();
  private scanTimer: NodeJS.Timeout | null = null;
  private isScanning = false;
  private isProcessing = false;
  private cachedAssets: CachedStaticAssets | null = null;
  private autoImagePopulatedOnce = false;

  constructor() {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.mkdirSync(WORK_DIR, { recursive: true });
  }

  getStatus(): DriveMonitorStatus {
    const auth = this.driveAuth.getAuthSummary();
    return {
      ...this.status,
      authMode: auth.authMode,
      authDetail: auth.detail,
    };
  }

  async start() {
    const recovered = recoverInterruptedJobs();
    if (recovered > 0) {
      console.log(`[AutomationRunner] Recovered ${recovered} interrupted job(s) on startup.`);
    }

    await this.checkFfmpegAvailability();
    this.scheduleNextScan(2500);
    // Also check immediately if any recovered/queued jobs are waiting
    void this.processNextJob();
  }

  stop() {
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
  }

  async checkFfmpegAvailability() {
    const pythonBin = findPythonExecutable();
    try {
      const result = await new Promise<{ ok: boolean; version?: string }>((resolve, reject) => {
        const proc = spawn(pythonBin, [WORKER_SCRIPT, '--check'], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', (d) => (stdout += d.toString()));
        proc.stderr.on('data', (d) => (stderr += d.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code !== 0) {
            reject(new Error(stderr || `Exit ${code}`));
            return;
          }
          try {
            resolve(JSON.parse(stdout.trim()));
          } catch (e) {
            reject(e);
          }
        });
      });
      this.status.ffmpegAvailable = Boolean(result.ok);
      this.status.ffmpegVersion = result.version ?? 'FFmpeg available';
    } catch (err) {
      this.status.ffmpegAvailable = false;
      this.status.ffmpegVersion = err instanceof Error ? err.message : 'FFmpeg unavailable';
    }
  }

  private scheduleNextScan(delayMs?: number) {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    const config = getStudioConfig();
    const intervalMs = delayMs ?? Math.max(10, config.generalSettings.autoPollIntervalSec) * 1000;
    this.status.nextScanAt = new Date(Date.now() + intervalMs).toISOString();
    this.scanTimer = setTimeout(() => {
      void this.runScanCycle();
    }, intervalMs);
  }

  async triggerImmediateScan(): Promise<DriveMonitorStatus> {
    await this.runScanCycle(true);
    return this.getStatus();
  }

  private async ensureCachedDriveFile(
    token: string,
    subdir: string,
    file: DriveFileItem
  ): Promise<string> {
    const dir = path.join(CACHE_DIR, subdir);
    fs.mkdirSync(dir, { recursive: true });
    const safeName = path.basename(file.name);
    const localPath = path.join(dir, safeName);
    const metaPath = `${localPath}.meta.json`;

    let cacheValid = false;
    if (fs.existsSync(localPath) && fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
          id: string;
          modifiedTime: string;
          size: number;
        };
        const stat = fs.statSync(localPath);
        if (
          meta.id === file.id &&
          meta.modifiedTime === file.modifiedTime &&
          stat.size > 0 &&
          (file.size === 0 || stat.size === file.size)
        ) {
          cacheValid = true;
        }
      } catch {
        cacheValid = false;
      }
    }

    if (!cacheValid) {
      await downloadDriveFileToDisk(token, file.id, localPath);
      fs.writeFileSync(
        metaPath,
        JSON.stringify({ id: file.id, modifiedTime: file.modifiedTime, size: file.size }, null, 2),
        'utf-8'
      );
    }

    return localPath;
  }

  private async resolveAndCacheStaticAssets(token: string, config: StudioConfig): Promise<CachedStaticAssets> {
    const folders = config.driveFolders;
    if (!folders.introFolder || !folders.outroFolder) {
      throw new Error('STATIC/intro and STATIC/outro folders must be mapped.');
    }

    const introFiles = (await listDriveFolderChildren(token, folders.introFolder.id)).filter(
      (f) => f.mimeType !== DRIVE_FOLDER_MIME && isVideoItem(f)
    );
    if (introFiles.length === 0) {
      throw new Error('No intro video found inside STATIC/intro/. Expected intro.mp4.');
    }
    const introFile =
      introFiles.find((f) => f.name.toLowerCase() === 'intro.mp4') ?? introFiles[0];

    const outroFiles = (await listDriveFolderChildren(token, folders.outroFolder.id)).filter(
      (f) => f.mimeType !== DRIVE_FOLDER_MIME && isVideoItem(f)
    );
    if (outroFiles.length === 0) {
      throw new Error('No outro video found inside STATIC/outro/. Expected outro1.mp4.');
    }
    const outroFile =
      outroFiles.find((f) => f.name.toLowerCase() === 'outro1.mp4') ?? outroFiles[0];

    let layerAudioFile: DriveFileItem | null = null;
    let layerVideoFile: DriveFileItem | null = null;
    if (folders.layerFolder) {
      const layerFiles = (await listDriveFolderChildren(token, folders.layerFolder.id)).filter(
        (f) => f.mimeType !== DRIVE_FOLDER_MIME
      );
      layerAudioFile =
        layerFiles.find((f) => f.name.toLowerCase() === 'layer_audio.mp3') ??
        layerFiles.find(isAudioItem) ??
        null;
      layerVideoFile =
        layerFiles.find((f) => f.name.toLowerCase() === 'layer_video.mp4') ??
        layerFiles.find(isVideoItem) ??
        null;
    }

    const introPath = await this.ensureCachedDriveFile(token, 'static_intro', introFile);
    const outroPath = await this.ensureCachedDriveFile(token, 'static_outro', outroFile);
    const introDurationSec = await probeMediaDuration(introPath);
    const outroDurationSec = await probeMediaDuration(outroPath);

    const layerAudioPath = layerAudioFile
      ? await this.ensureCachedDriveFile(token, 'layer', layerAudioFile)
      : null;
    const layerVideoPath = layerVideoFile
      ? await this.ensureCachedDriveFile(token, 'layer', layerVideoFile)
      : null;

    // Keep template durations synced in config for UI Timeline Preview
    if (
      Math.abs(config.templateMapping.introDurationSec - introDurationSec) > 0.25 ||
      Math.abs(config.templateMapping.conclusionDurationSec - outroDurationSec) > 0.25
    ) {
      saveStudioConfig({
        ...config,
        templateMapping: {
          ...config.templateMapping,
          introClipName: introFile.name,
          introDurationSec: Number(introDurationSec.toFixed(2)),
          conclusionClipName: outroFile.name,
          conclusionDurationSec: Number(outroDurationSec.toFixed(2)),
        },
      });
    }

    this.status.staticAssets = {
      introName: introFile.name,
      outroName: outroFile.name,
      layerAudioName: layerAudioFile?.name ?? null,
      layerVideoName: layerVideoFile?.name ?? null,
      ready: true,
      error: null,
    };

    const assets: CachedStaticAssets = {
      introPath,
      introName: introFile.name,
      introDurationSec,
      outroPath,
      outroName: outroFile.name,
      outroDurationSec,
      layerAudioPath,
      layerAudioName: layerAudioFile?.name ?? null,
      layerVideoPath,
      layerVideoName: layerVideoFile?.name ?? null,
    };
    this.cachedAssets = assets;
    return assets;
  }

  async runScanCycle(manual = false) {
    if (this.isScanning) return;
    const config = getStudioConfig();
    if (!manual && !config.generalSettings.autoMonitorEnabled) {
      this.status.monitoringActive = false;
      this.scheduleNextScan();
      return;
    }

    this.isScanning = true;
    this.status.scanning = true;

    try {
      const token = await this.driveAuth.getValidatedAccessToken(false);
      if (!token) {
        this.status.monitoringActive = false;
        this.status.lastError = null;
        return;
      }

      // Auto-discover subfolders if mainFolder is set and any required subfolder is missing
      if (
        config.driveFolders.mainFolder &&
        (!config.driveFolders.introFolder ||
          !config.driveFolders.outroFolder ||
          !config.driveFolders.layerFolder ||
          !config.driveFolders.inputFolder ||
          !config.driveFolders.completedFolder)
      ) {
        const discovered = await autoDiscoverVideoAutomationFolders(
          token,
          config.driveFolders.mainFolder,
          config.driveFolders
        );
        saveStudioConfig({ ...config, driveFolders: discovered.mapping });
      }

      const freshConfig = getStudioConfig();
      if (!freshConfig.driveFolders.inputFolder || !freshConfig.driveFolders.completedFolder) {
        this.status.monitoringActive = false;
        this.status.lastError = 'Map VIDEO_AUTOMATION (or INCOMING + COMPLETED) folders in Input Files.';
        return;
      }

      this.status.monitoringActive = true;
      this.status.lastScanAt = new Date().toISOString();
      this.status.lastError = null;

      if (!this.autoImagePopulatedOnce) {
        this.autoImagePopulatedOnce = true;
        void ensureImagesPopulatedIfEmpty(token, freshConfig).catch(() => {});
      }

      let assets: CachedStaticAssets;
      try {
        assets = await this.resolveAndCacheStaticAssets(token, freshConfig);
      } catch (assetErr) {
        if (isDriveUnauthorizedError(assetErr)) {
          this.driveAuth.clearExpiredSessionToken(token);
          this.status.monitoringActive = false;
          this.status.lastError = 'Google Drive session expired — click the Drive icon to reconnect.';
          return;
        }
        const msg = assetErr instanceof Error ? assetErr.message : 'Static/Layer asset check failed.';
        this.status.staticAssets = {
          ...this.status.staticAssets,
          ready: false,
          error: msg,
        };
        this.status.lastError = msg;
        return;
      }

      const completedFiles = await listDriveFolderChildren(
        token,
        freshConfig.driveFolders.completedFolder.id
      );
      const completedNames = new Set(
        completedFiles
          .filter((f) => f.mimeType !== DRIVE_FOLDER_MIME)
          .map((f) => f.name.trim().toLowerCase())
      );

      const incomingChildren = await listDriveFolderChildren(
        token,
        freshConfig.driveFolders.inputFolder.id
      );
      const projectFolders = incomingChildren.filter((c) => c.mimeType === DRIVE_FOLDER_MIME);

      const discoveredProjects: DiscoveredIncomingProject[] = [];
      const stabilityWaitMs = Math.max(0, freshConfig.generalSettings.uploadStabilitySec) * 1000;

      for (const folder of projectFolders) {
        const existingByFolder = findLatestJobByProjectFolder(folder.id);

        if (existingByFolder) {
          if (existingByFolder.status === 'Completed') {
            discoveredProjects.push({
              folderId: folder.id,
              folderName: folder.name,
              state: 'completed',
              detail: `Completed (${existingByFolder.outputMp4Name})`,
              fileCount: 3,
              jobId: existingByFolder.id,
            });
            continue;
          }
          if (
            existingByFolder.status !== 'Failed'
          ) {
            discoveredProjects.push({
              folderId: folder.id,
              folderName: folder.name,
              state: existingByFolder.status === 'Waiting for files' ? 'queued' : 'processing',
              detail: `${existingByFolder.status} (${existingByFolder.progress}%)`,
              fileCount: 3,
              jobId: existingByFolder.id,
            });
            continue;
          }
        }

        const rawFiles = (await listDriveFolderChildren(token, folder.id)).filter(
          (f) => f.mimeType !== DRIVE_FOLDER_MIME && !isIgnoredOsFile(f.name)
        );
        const inputMetas: InputFileMeta[] = rawFiles.map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          size: f.size,
          modifiedTime: f.modifiedTime,
          role: classifyInputFileRole(f.name, f.mimeType),
          webViewLink: f.webViewLink,
        }));

        let validation = validateInputFileSet(inputMetas, { allowExternalImage: true });
        let externalImageFolderPath: string | null = null;

        if (validation.valid && !validation.imageFile && validation.audioFile && validation.srtFile) {
          const parsedRef = parseKandaSargaShlokaFromNames(folder.name, [
            validation.audioFile.name,
            validation.srtFile.name,
          ]);
          if (parsedRef) {
            const lookup = await findImageInKandaSarga(
              token,
              freshConfig,
              parsedRef.kanda,
              parsedRef.sarga,
              parsedRef.shloka
            );
            externalImageFolderPath = lookup.folderPathLabel;
            if (lookup.imageMeta) {
              validation = {
                ...validation,
                imageFile: lookup.imageMeta,
                fingerprint: [
                  lookup.imageMeta.id,
                  validation.audioFile.id,
                  validation.srtFile.id,
                ]
                  .sort()
                  .join('::'),
              };
            }
          }
        }

        if (!validation.valid || !validation.audioFile || !validation.srtFile || !validation.fingerprint) {
          const missingOnly =
            validation.unsupportedFiles.length === 0 &&
            rawFiles.length < 2;
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: missingOnly ? 'waiting-upload' : 'invalid',
            detail: validation.errors[0] || 'Waiting for audio + SRT files in INCOMING.',
            fileCount: rawFiles.length,
          });
          continue;
        }

        if (!validation.imageFile) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'waiting-image',
            detail: `Audio + SRT ready — upload Shloka image into ${externalImageFolderPath || 'IMAGES/<Kanda>/Sarga X'} (or here).`,
            fileCount: rawFiles.length,
          });
          continue;
        }

        const outNames = deriveProjectOutputNames(
          folder.name,
          freshConfig.generalSettings.executionMode,
          validation.srtFile.name,
          freshConfig.generalSettings.outputNamingConvention
        );

        if (completedNames.has(outNames.mp4Name.toLowerCase())) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'completed',
            detail: `${outNames.mp4Name} already exists in COMPLETED/`,
            fileCount: rawFiles.length,
          });
          continue;
        }

        // If a previous failed job had the exact same fingerprint, don't auto-loop
        if (existingByFolder && existingByFolder.status === 'Failed' && existingByFolder.inputFingerprint === validation.fingerprint) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'failed',
            detail: existingByFolder.errorDetails || 'Failed (click Retry in Failed Jobs)',
            fileCount: rawFiles.length,
            jobId: existingByFolder.id,
          });
          continue;
        }

        const dup = findDuplicateJobByFingerprint(validation.fingerprint);
        if (dup) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: dup.status === 'Completed' ? 'completed' : 'queued',
            detail: `Duplicate fingerprint matched job "${dup.baseName}" (${dup.status})`,
            fileCount: rawFiles.length,
            jobId: dup.id,
          });
          continue;
        }

        // Upload stability check across consecutive polls (includes resolved external image)
        const sigParts = rawFiles.map((f) => `${f.id}:${f.size}:${f.modifiedTime}`);
        if (externalImageFolderPath && validation.imageFile) {
          sigParts.push(`${validation.imageFile.id}:${validation.imageFile.size}:${validation.imageFile.modifiedTime}`);
        }
        const sig = sigParts.sort().join('|');
        const prev = this.stabilityMap.get(folder.id);
        const nowMs = Date.now();
        if (!prev || prev.sig !== sig) {
          this.stabilityMap.set(folder.id, { sig, firstStableAt: nowMs, seenCount: 1 });
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'waiting-upload',
            detail: externalImageFolderPath
              ? `Matched image from ${externalImageFolderPath}/${validation.imageFile.name} — verifying upload stability.`
              : 'Detected input files — waiting for upload stability before queueing.',
            fileCount: rawFiles.length,
          });
          continue;
        }

        prev.seenCount += 1;
        const stableElapsed = nowMs - prev.firstStableAt;
        if (stableElapsed < stabilityWaitMs && prev.seenCount < 2) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'waiting-upload',
            detail: `Verifying upload stability (${Math.ceil((stabilityWaitMs - stableElapsed) / 1000)}s remaining)...`,
            fileCount: rawFiles.length,
          });
          continue;
        }
        if (stableElapsed < stabilityWaitMs) {
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'waiting-upload',
            detail: `Verifying upload stability (${Math.ceil((stabilityWaitMs - stableElapsed) / 1000)}s remaining)...`,
            fileCount: rawFiles.length,
          });
          continue;
        }

        // Stable! Probe main audio duration & validate SRT before queueing
        const jobId = `job_${crypto.randomUUID().slice(0, 8)}`;
        const jobDir = path.join(WORK_DIR, jobId);
        fs.mkdirSync(jobDir, { recursive: true });

        try {
          const audPath = path.join(jobDir, path.basename(validation.audioFile.name));
          const srtPath = path.join(jobDir, path.basename(validation.srtFile.name));
          await downloadDriveFileToDisk(token, validation.audioFile.id, audPath);
          await downloadDriveFileToDisk(token, validation.srtFile.id, srtPath);

          const mainAudioDurationSec = await probeMediaDuration(audPath);
          const srtText = fs.readFileSync(srtPath, 'utf-8');
          const srtCheck = parseAndValidateSrt(srtText, mainAudioDurationSec);
          if (!srtCheck.valid) {
            throw new Error(srtCheck.errors[0] || 'SRT validation failed.');
          }

          const plan = calculateTimelinePlan({
            introDurationSec: assets.introDurationSec,
            mainAudioDurationSec,
            conclusionDurationSec: assets.outroDurationSec,
            dynamicLayerMode: true,
            templateMapping: {
              ...freshConfig.templateMapping,
              introClipName: assets.introName,
              imageClipName: validation.imageFile.name,
              mainAudioClipName: validation.audioFile.name,
              conclusionClipName: assets.outroName,
            },
          });
          if (!plan.valid) {
            throw new Error(plan.error || 'Timeline math validation failed.');
          }

          const now = new Date().toISOString();
          const job: JobRecord = {
            id: jobId,
            baseName: outNames.baseName,
            projectFolderId: folder.id,
            projectFolderName: folder.name,
            inputFingerprint: validation.fingerprint,
            status: 'Waiting for files',
            progress: 5,
            currentStage: 'Auto-discovered & validated — queued for local FFmpeg render',
            startedAt: null,
            completedAt: null,
            createdAt: now,
            errorDetails: null,
            imageFile: validation.imageFile,
            audioFile: { ...validation.audioFile, durationSec: mainAudioDurationSec },
            srtFile: validation.srtFile,
            mainAudioDurationSec,
            timelineSummary: plan,
            outputDrpName: outNames.drpName,
            outputDrpDriveId: null,
            outputDrpUrl: null,
            outputMp4Name: outNames.mp4Name,
            outputMp4DriveId: null,
            outputMp4Url: null,
            logs: [
              {
                timestamp: now,
                stage: 'Validating inputs',
                level: 'info',
                message: `Auto-discovered INCOMING/${folder.name} (${validation.imageFile.name}, ${validation.audioFile.name} [${mainAudioDurationSec.toFixed(2)}s], ${validation.srtFile.name}).`,
              },
            ],
          };

          createJob(job, false);
          this.stabilityMap.delete(folder.id);
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'queued',
            detail: `Queued as ${outNames.mp4Name}`,
            fileCount: rawFiles.length,
            jobId: job.id,
          });
        } catch (prepErr) {
          const errMsg = prepErr instanceof Error ? prepErr.message : 'Project validation failed.';
          const now = new Date().toISOString();
          const failedJob: JobRecord = {
            id: jobId,
            baseName: outNames.baseName,
            projectFolderId: folder.id,
            projectFolderName: folder.name,
            inputFingerprint: validation.fingerprint,
            status: 'Failed',
            progress: 0,
            currentStage: 'Failed during Validating inputs',
            startedAt: now,
            completedAt: now,
            createdAt: now,
            errorDetails: errMsg,
            imageFile: validation.imageFile,
            audioFile: validation.audioFile,
            srtFile: validation.srtFile,
            mainAudioDurationSec: 0,
            timelineSummary: null,
            outputDrpName: outNames.drpName,
            outputDrpDriveId: null,
            outputDrpUrl: null,
            outputMp4Name: outNames.mp4Name,
            outputMp4DriveId: null,
            outputMp4Url: null,
            logs: [
              {
                timestamp: now,
                stage: 'Failed',
                level: 'error',
                message: errMsg,
              },
            ],
          };
          createJob(failedJob, false);
          discoveredProjects.push({
            folderId: folder.id,
            folderName: folder.name,
            state: 'failed',
            detail: errMsg,
            fileCount: rawFiles.length,
            jobId: failedJob.id,
          });
        }
      }

      this.status.discoveredProjects = discoveredProjects;
    } catch (err) {
      if (isDriveUnauthorizedError(err)) {
        this.driveAuth.clearExpiredSessionToken();
        this.status.monitoringActive = false;
        this.status.lastError = 'Google Drive session expired — click the Drive icon to reconnect.';
      } else {
        this.status.lastError = err instanceof Error ? err.message : 'Drive monitor scan failed.';
      }
    } finally {
      this.isScanning = false;
      this.status.scanning = false;
      this.scheduleNextScan();
      void this.processNextJob();
    }
  }

  async processNextJob(): Promise<void> {
    if (this.isProcessing) return;
    const config = getStudioConfig();
    if (config.generalSettings.executionMode !== 'ffmpeg') {
      return;
    }
    if (hasActiveProcessingJob()) {
      return;
    }

    const job = claimNextQueuedJob();
    if (!job) return;

    this.isProcessing = true;
    try {
      await this.executeFfmpegJob(job);
    } finally {
      this.isProcessing = false;
      // Immediately check if another queued job is waiting sequentially
      setImmediate(() => {
        void this.processNextJob();
      });
    }
  }

  private async executeFfmpegJob(job: JobRecord): Promise<void> {
    const config = getStudioConfig();
    const completedFolder = config.driveFolders.completedFolder;
    if (!completedFolder) {
      this.failJob(job.id, 'Downloading files', 'Google Drive COMPLETED folder is not configured.');
      return;
    }

    const token = await this.driveAuth.getAccessToken();
    if (!token) {
      // Re-queue if Drive auth is temporarily absent (e.g. session token expired before manual reconnect)
      updateJob(
        job.id,
        {
          status: 'Waiting for files',
          progress: 5,
          currentStage: 'Paused — waiting for Google Drive authentication',
        },
        {
          timestamp: new Date().toISOString(),
          stage: 'Waiting for files',
          level: 'warn',
          message: 'No Google Drive token available; returned job to queue.',
        }
      );
      return;
    }

    try {
      const assets = this.cachedAssets ?? (await this.resolveAndCacheStaticAssets(token, config));
      const jobDir = path.join(WORK_DIR, job.id);
      fs.mkdirSync(jobDir, { recursive: true });

      const imagePath = path.join(jobDir, path.basename(job.imageFile.name));
      const audioPath = path.join(jobDir, path.basename(job.audioFile.name));
      const srtPath = path.join(jobDir, path.basename(job.srtFile.name));
      const outputMp4Path = path.join(jobDir, job.outputMp4Name);

      if (!fs.existsSync(imagePath) || fs.statSync(imagePath).size <= 0) {
        await downloadDriveFileToDisk(token, job.imageFile.id, imagePath);
      }
      if (!fs.existsSync(audioPath) || fs.statSync(audioPath).size <= 0) {
        await downloadDriveFileToDisk(token, job.audioFile.id, audioPath);
      }
      if (!fs.existsSync(srtPath) || fs.statSync(srtPath).size <= 0) {
        await downloadDriveFileToDisk(token, job.srtFile.id, srtPath);
      }

      const specPath = path.join(jobDir, `${job.id}_spec.json`);
      fs.writeFileSync(
        specPath,
        JSON.stringify(
          {
            introVideoPath: assets.introPath,
            outroVideoPath: assets.outroPath,
            layerAudioPath: assets.layerAudioPath,
            layerVideoPath: assets.layerVideoPath,
            imagePath,
            mainAudioPath: audioPath,
            srtPath,
            outputMp4Path,
            generalSettings: config.generalSettings,
            subtitleSettings: config.subtitleSettings,
            layerSettings: config.layerSettings,
          },
          null,
          2
        ),
        'utf-8'
      );

      const renderResult = await this.runPythonRenderer(job.id, specPath);

      updateJob(
        job.id,
        {
          status: 'Uploading outputs',
          progress: 92,
          currentStage: `Uploading ${job.outputMp4Name} to Google Drive COMPLETED/`,
        },
        {
          timestamp: new Date().toISOString(),
          stage: 'Uploading outputs',
          level: 'info',
          message: `Rendered ${job.outputMp4Name} (${renderResult.mp4SizeBytes} bytes). Uploading to Drive COMPLETED/.`,
        }
      );

      const freshToken = (await this.driveAuth.getAccessToken()) || token;
      const uploaded = await uploadFileToDriveResumable(
        freshToken,
        completedFolder.id,
        renderResult.outputMp4Path,
        job.outputMp4Name,
        'video/mp4'
      );

      if (!uploaded.id || !uploaded.webViewLink) {
        throw new Error('Google Drive upload did not return a verified file ID and link.');
      }

      const now = new Date().toISOString();
      let archiveNote = '';
      let archiveFolder = config.driveFolders.archiveFolder;
      const incomingFolder = config.driveFolders.inputFolder;

      if (!archiveFolder && config.driveFolders.mainFolder) {
        try {
          const createdArch = await findOrCreateDriveSubfolder(
            freshToken,
            config.driveFolders.mainFolder.id,
            'ARCHIVED'
          );
          archiveFolder = {
            id: createdArch.id,
            name: createdArch.name,
            mimeType: createdArch.mimeType,
            webViewLink: createdArch.webViewLink,
          };
          saveStudioConfig({
            ...config,
            driveFolders: { ...config.driveFolders, archiveFolder },
          });
        } catch {
          // Proceed cleanly if Drive permission doesn't allow folder creation
        }
      }

      if (archiveFolder && job.projectFolderId) {
        try {
          const folderTargetName = (job.projectFolderName || job.baseName).trim();
          const archChildren = await listDriveFolderChildren(freshToken, archiveFolder.id).catch(() => []);
          const existingArchSub = archChildren.find(
            (c) =>
              c.mimeType === 'application/vnd.google-apps.folder' &&
              c.name.trim().toLowerCase() === folderTargetName.toLowerCase()
          );

          let destSubId = existingArchSub?.id || '';
          if (existingArchSub) {
            // Merge INCOMING files cleanly into existing archive subfolder and trash empty INCOMING subfolder
            const incFiles = await listDriveFolderChildren(freshToken, job.projectFolderId).catch(() => []);
            for (const f of incFiles) {
              if (f.mimeType !== 'application/vnd.google-apps.folder') {
                await moveDriveItemToFolder(freshToken, f.id, existingArchSub.id, job.projectFolderId).catch(() => {});
              }
            }
            await trashDriveItem(freshToken, job.projectFolderId);
          } else {
            await moveDriveItemToFolder(
              freshToken,
              job.projectFolderId,
              archiveFolder.id,
              incomingFolder?.id
            );
            destSubId = job.projectFolderId;
          }

          // Also move the matched Shloka image out of IMAGES/<Kanda>/Sarga X/ into the same ARCHIVED folder
          if (destSubId && job.imageFile?.id) {
            const parsedRef = parseKandaSargaShlokaFromNames(job.projectFolderName || job.baseName, [
              job.audioFile?.name || '',
              job.srtFile?.name || '',
            ]);
            if (parsedRef) {
              const lib = await findImageInKandaSarga(
                freshToken,
                config,
                parsedRef.kanda,
                parsedRef.sarga,
                parsedRef.shloka
              ).catch(() => null);
              if (lib?.imageMeta?.id && lib.sargaFolderId) {
                await moveDriveItemToFolder(
                  freshToken,
                  lib.imageMeta.id,
                  destSubId,
                  lib.sargaFolderId
                ).catch(() => {});
              }
            }
          }

          archiveNote = ` Moved INCOMING/${job.projectFolderName || job.baseName} (+ Shloka image) to ${archiveFolder.name.trim()}/.`;
        } catch (archErr) {
          archiveNote = ` (Archive move warning: ${archErr instanceof Error ? archErr.message : 'failed'})`;
        }
      }

      updateJob(
        job.id,
        {
          status: 'Completed',
          progress: 100,
          currentStage: `Completed — ${job.outputMp4Name} uploaded to COMPLETED/${archiveFolder ? ` & archived to ${archiveFolder.name}/` : ''}`,
          completedAt: now,
          outputMp4DriveId: uploaded.id,
          outputMp4Url: uploaded.webViewLink,
        },
        {
          timestamp: now,
          stage: 'Completed',
          level: 'info',
          message: `Uploaded ${job.outputMp4Name} (${renderResult.mp4SizeBytes} bytes) to Google Drive COMPLETED/ (ID: ${uploaded.id}).${archiveNote}`,
        }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Local FFmpeg render or Drive upload failed.';
      this.failJob(job.id, 'Rendering video', msg);
    }
  }

  private runPythonRenderer(
    jobId: string,
    specPath: string
  ): Promise<{ outputMp4Path: string; mp4SizeBytes: number; cueCount: number }> {
    const pythonBin = findPythonExecutable();
    return new Promise((resolve, reject) => {
      const proc = spawn(pythonBin, [WORKER_SCRIPT, '--spec', specPath], { windowsHide: true });
      let buffer = '';
      let stderrText = '';
      let finalResult: { outputMp4Path: string; mp4SizeBytes: number; cueCount: number } | null = null;

      proc.stdout.on('data', (chunk) => {
        buffer += chunk.toString();
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line) continue;
          try {
            const evt = JSON.parse(line) as {
              event: string;
              progress?: number;
              stage?: JobRecord['status'];
              message?: string;
              result?: { outputMp4Path: string; mp4SizeBytes: number; cueCount: number };
            };
            if (evt.event === 'progress' && evt.stage) {
              updateJob(
                jobId,
                {
                  status: evt.stage,
                  progress: Math.max(0, Math.min(90, Number(evt.progress ?? 45))),
                  currentStage: evt.message || evt.stage,
                },
                evt.message
                  ? {
                      timestamp: new Date().toISOString(),
                      stage: evt.stage,
                      level: 'info',
                      message: evt.message,
                    }
                  : undefined
              );
            } else if (evt.event === 'complete' && evt.result) {
              finalResult = evt.result;
            }
          } catch {
            // ignore non-JSON line
          }
        }
      });

      proc.stderr.on('data', (d) => {
        stderrText += d.toString();
      });

      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code !== 0 || !finalResult) {
          reject(new Error(stderrText.trim() || `FFmpeg renderer exited with code ${code}`));
          return;
        }
        resolve(finalResult);
      });
    });
  }

  private failJob(jobId: string, stage: JobRecord['status'], errorDetails: string) {
    const now = new Date().toISOString();
    updateJob(
      jobId,
      {
        status: 'Failed',
        currentStage: `Failed during ${stage}`,
        errorDetails,
        completedAt: now,
      },
      {
        timestamp: now,
        stage: 'Failed',
        level: 'error',
        message: errorDetails,
      }
    );
  }
}
