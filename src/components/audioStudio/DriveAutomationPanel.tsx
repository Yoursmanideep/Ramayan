import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FolderCheck,
  FolderOpen,
  FolderSearch,
  Info,
  Loader2,
  LogOut,
  RefreshCw,
  Zap,
} from 'lucide-react';
import type {
  DriveAutomationSettings,
  DriveUploadRecord,
  ExtractedSargaSource,
  ExtractionMode,
  PipelineAutomationState,
} from '../../types/ramayana';
import { buildDriveTargetFilenames } from '../../utils/drivePathUtils';
import { getKandaById, parseVramUrlTarget } from '../../utils/ramayanaVerification';
import {
  GOOGLE_CLOUD_PROJECT_ID,
  GOOGLE_TEST_USERS_CONSOLE_URL,
} from '../../utils/googleDriveClient';
import { GoogleSignInButton } from './GoogleSignInButton';

interface DriveAutomationPanelProps {
  driveUserEmail: string | null;
  hasDriveToken: boolean;
  isAuthenticatingDrive: boolean;
  driveAuthError: string | null;
  driveSettings: DriveAutomationSettings;
  onDriveSettingsChange: (next: DriveAutomationSettings) => void;
  onConnectOrSwitchDrive: () => void;
  onDisconnectDrive: () => void;
  onOpenFolderPicker: () => void;
  onVerifyFolderPath: () => void;
  isVerifyingFolder: boolean;
  verifiedFolderInfo: {
    folderPathResolved: string;
    webViewLink?: string;
    createdFoldersCount: number;
  } | null;
  folderVerifyError: string | null;
  url: string;
  kandaNumber: number;
  sargaNumber: string;
  shlokaNumber?: string;
  extractionMode: ExtractionMode;
  extractedSource: ExtractedSargaSource | null;
  automationState: PipelineAutomationState;
  canRunFullPipeline: boolean;
  isPipelineBusy: boolean;
  onRunFullPipeline: () => void;
  lastUploadedRecord?: DriveUploadRecord | null;
  hasPendingUploadAfterReconnect?: boolean;
  onUploadPendingNow?: () => void;
  variant?: 'home' | 'settings';
}

export const DriveAutomationPanel: React.FC<DriveAutomationPanelProps> = ({
  driveUserEmail,
  hasDriveToken,
  isAuthenticatingDrive,
  driveAuthError,
  driveSettings,
  onDriveSettingsChange,
  onConnectOrSwitchDrive,
  onDisconnectDrive,
  onOpenFolderPicker,
  onVerifyFolderPath,
  isVerifyingFolder,
  verifiedFolderInfo,
  folderVerifyError,
  url,
  kandaNumber,
  sargaNumber,
  shlokaNumber,
  extractionMode,
  extractedSource,
  automationState,
  canRunFullPipeline,
  isPipelineBusy,
  onRunFullPipeline,
  lastUploadedRecord,
  hasPendingUploadAfterReconnect = false,
  onUploadPendingNow,
  variant = 'home',
}) => {
  const [showAccountHelp, setShowAccountHelp] = useState(false);
  const [showHowTo, setShowHowTo] = useState(false);

  const preview = useMemo(() => {
    const urlTarget = url.trim() ? parseVramUrlTarget(url.trim()) : null;
    const manualSarga = Number.parseInt(sargaNumber, 10);

    const effectiveKanda =
      urlTarget?.kandaNumber ??
      extractedSource?.kandaNumber ??
      kandaNumber;
    const effectiveSarga =
      urlTarget?.sargaNumber ??
      extractedSource?.sargaNumber ??
      (Number.isFinite(manualSarga) && manualSarga > 0 ? manualSarga : 1);

    const shlokaNumbers =
      urlTarget?.kind === 'verse' && urlTarget.shlokaNumber
        ? [urlTarget.shlokaNumber]
        : extractedSource?.shlokas.map((s) => s.shlokaNumber);

    const kandaEnglish =
      extractedSource?.kandaNameEnglish ?? getKandaById(effectiveKanda).english;

    const filenames = buildDriveTargetFilenames({
      requestedUrl: url.trim() || extractedSource?.resolvedUrl,
      kandaNumber: effectiveKanda,
      kandaNameEnglish: kandaEnglish,
      sargaNumber: effectiveSarga,
      sargaTitle: extractedSource?.sargaTitle,
      shlokaNumber,
      shlokaRange: extractedSource?.shlokaRange,
      shlokaNumbers,
      extractionMode,
      namingStyle: driveSettings.namingStyle,
    });

    return {
      folderDisplayPath: `VIDEO_AUTOMATION/INCOMING/${filenames.baseName}`,
      srtFilename: filenames.srtFilename,
      wavFilename: filenames.wavFilename,
      imageFilename: filenames.imageFilename,
    };
  }, [
    driveSettings.folderPath,
    driveSettings.namingStyle,
    driveSettings.selectedFolderName,
    extractedSource,
    extractionMode,
    kandaNumber,
    sargaNumber,
    shlokaNumber,
    url,
  ]);

  const idPrefix = variant === 'settings' ? 'settings-drive' : 'home-drive';
  const isRunningAutomation =
    automationState.stage !== 'idle' &&
    automationState.stage !== 'completed' &&
    automationState.stage !== 'failed';

  return (
    <section
      id={variant === 'home' ? 'drive-automation-panel' : 'settings-drive-panel'}
      aria-labelledby={`${idPrefix}-heading`}
      className="scroll-mt-24 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-5 md:p-6 space-y-4"
    >
      {/* Header + Account Connection */}
      <div className="flex flex-col gap-3 pb-4 border-b border-[#1F1F2E] lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CloudUpload className="h-4.5 w-4.5 text-purple-400" />
            <h2
              id={`${idPrefix}-heading`}
              className="font-display-te text-lg md:text-xl font-semibold text-[#F5F5FA]"
            >
              Google Drive INCOMING Push
            </h2>
            {driveUserEmail ? (
              <span
                data-testid={`${idPrefix}-status-badge`}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  hasDriveToken
                    ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                    : 'border-purple-500/40 bg-purple-950/30 text-purple-300'
                }`}
              >
                {hasDriveToken ? 'Drive Active' : 'Reconnect Needed'}
              </span>
            ) : (
              <span
                data-testid={`${idPrefix}-status-badge`}
                className="rounded-full border border-[#242438] bg-[#050507] px-2.5 py-0.5 text-[11px] font-medium text-[#9494B0]"
              >
                Not Connected
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowHowTo((v) => !v)}
              title="How INCOMING single-folder upload works"
              aria-label="Toggle INCOMING upload guide"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#26263A] bg-[#13131C] text-[#9494B0] hover:border-purple-500/50 hover:text-purple-300 cursor-pointer"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
          </div>
          {showHowTo && (
            <p className="text-xs text-[#A3A3C2] pt-1">
              Uploads create <strong className="text-[#F5F5FA]">one flat folder</strong>{' '}
              (<code className="font-mono-tabular text-purple-300">{preview.folderDisplayPath}</code>) containing identically named{' '}
              <code className="font-mono-tabular text-purple-300">.srt</code>,{' '}
              <code className="font-mono-tabular text-purple-300">.wav</code>, and meaning{' '}
              <code className="font-mono-tabular text-purple-300">.png</code> files. The FFmpeg engine renders and archives it automatically.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!driveUserEmail ? (
            <GoogleSignInButton
              onClick={onConnectOrSwitchDrive}
              disabled={isAuthenticatingDrive}
              label={isAuthenticatingDrive ? 'Connecting...' : 'Sign in with Google'}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-[#242438] bg-[#050507] px-3 py-1.5 text-xs text-[#F5F5FA] font-mono-tabular">
                {driveUserEmail}
              </span>

              {!hasDriveToken && (
                <button
                  type="button"
                  onClick={onConnectOrSwitchDrive}
                  disabled={isAuthenticatingDrive}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {isAuthenticatingDrive ? 'Reconnecting...' : 'Reconnect Drive'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onConnectOrSwitchDrive}
                disabled={isAuthenticatingDrive}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#26263A] bg-[#13131C] px-3 py-1.5 text-xs font-medium text-purple-300 hover:border-purple-500/50 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Switch</span>
              </button>

              <button
                type="button"
                onClick={onDisconnectDrive}
                disabled={isAuthenticatingDrive}
                aria-label="Disconnect Google Drive account"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#050507] px-3 py-1.5 text-xs font-medium text-[#9494B0] hover:border-rose-500/50 hover:text-rose-300 cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {driveAuthError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/20 px-4 py-3 text-xs text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{driveAuthError}</span>
        </div>
      )}

      {/* Secondary Account / Error 403 Setup Help (only shown when requested or on error) */}
      {(showHowTo || showAccountHelp || Boolean(driveAuthError)) && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowAccountHelp((v) => !v)}
            aria-expanded={showAccountHelp || Boolean(driveAuthError)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-purple-300 hover:underline cursor-pointer"
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>
              {showAccountHelp || driveAuthError
                ? 'Hide Error 403 / Second Gmail guide'
                : 'Second Gmail Error 403 help'}
            </span>
          </button>

          {(showAccountHelp || Boolean(driveAuthError)) && (
            <div className="rounded-lg border border-purple-500/30 bg-[#08080D] p-4 space-y-3 text-xs text-[#C4C4DC]">
              <p className="font-semibold text-[#F5F5FA]">
                Why Google may show &ldquo;Error 403: access_denied&rdquo; for another Gmail:
              </p>
              <p className="text-[11px] text-[#9494B0] leading-relaxed">
                Project <span className="font-mono-tabular text-[#E2E2F0]">{GOOGLE_CLOUD_PROJECT_ID}</span> starts in Testing mode. Add the email under Test Users or share VIDEO_AUTOMATION with your main Gmail:
              </p>
              <a
                href={GOOGLE_TEST_USERS_CONSOLE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-[#13131C] px-3 py-1.5 text-[11px] font-semibold text-purple-300 hover:border-purple-400"
              >
                <span>Open Google OAuth Test Users</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Minimal Naming + Locked Single INCOMING Destination Preview */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {variant === 'settings' && (
          <div className="lg:col-span-6 space-y-2">
            <label
              htmlFor={`${idPrefix}-folder-path`}
              className="block text-xs font-medium text-[#C4C4DC]"
            >
              Optional Custom Drive Folder Path Override
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <FolderOpen className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#787896]" />
                <input
                  id={`${idPrefix}-folder-path`}
                  type="text"
                  value={driveSettings.folderPath}
                  onChange={(e) =>
                    onDriveSettingsChange({
                      ...driveSettings,
                      folderPath: e.target.value,
                      selectedFolderName: undefined,
                    })
                  }
                  placeholder="Default: VIDEO_AUTOMATION/INCOMING/{baseName}"
                  className="w-full rounded-lg border border-[#242438] bg-[#050507] py-2 pl-9 pr-3 text-xs text-[#F5F5FA] placeholder-[#686884] focus:border-purple-500 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={onOpenFolderPicker}
                disabled={isAuthenticatingDrive || isVerifyingFolder}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                <span>Browse Drive</span>
              </button>

              <button
                type="button"
                onClick={onVerifyFolderPath}
                disabled={!hasDriveToken || isVerifyingFolder}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-[#13131C] px-3.5 py-2 text-xs font-semibold text-purple-300 hover:border-purple-400 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isVerifyingFolder ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderCheck className="h-3.5 w-3.5" />
                )}
                <span>{isVerifyingFolder ? 'Checking...' : 'Verify'}</span>
              </button>
            </div>
            {verifiedFolderInfo && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{verifiedFolderInfo.folderPathResolved}</span>
              </div>
            )}
            {folderVerifyError && (
              <div className="text-[11px] text-rose-400">{folderVerifyError}</div>
            )}
          </div>
        )}

        <div className={`${variant === 'settings' ? 'lg:col-span-6' : 'lg:col-span-12'} grid grid-cols-1 gap-3 md:grid-cols-12 items-end`}>
          <div className="md:col-span-4 space-y-1.5">
            <label
              htmlFor={`${idPrefix}-naming-style`}
              className="block text-xs font-medium text-[#C4C4DC]"
            >
              Naming Format
            </label>
            <select
              id={`${idPrefix}-naming-style`}
              value={driveSettings.namingStyle}
              onChange={(e) =>
                onDriveSettingsChange({
                  ...driveSettings,
                  namingStyle: e.target.value as DriveAutomationSettings['namingStyle'],
                })
              }
              className="w-full rounded-lg border border-[#242438] bg-[#050507] px-3 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="kanda_sarga_shloka">
                Kanda_Sarga_Shloka
              </option>
              <option value="full_context">
                Kanda_Sarga_Shloka + Topic
              </option>
            </select>
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label
              htmlFor={`${idPrefix}-conflict-behavior`}
              className="block text-xs font-medium text-[#C4C4DC]"
            >
              If Exists
            </label>
            <select
              id={`${idPrefix}-conflict-behavior`}
              value={driveSettings.conflictBehavior}
              onChange={(e) =>
                onDriveSettingsChange({
                  ...driveSettings,
                  conflictBehavior:
                    e.target.value as DriveAutomationSettings['conflictBehavior'],
                })
              }
              className="w-full rounded-lg border border-[#242438] bg-[#050507] px-3 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="overwrite">Replace existing</option>
              <option value="keep_both">Keep both</option>
              <option value="ask">Ask first</option>
            </select>
          </div>

          <div
            data-testid={`${idPrefix}-target-preview`}
            className="md:col-span-5 rounded-lg border border-[#1F1F2E] bg-[#050507] px-3.5 py-2 space-y-0.5 text-[11px]"
          >
            <p className="text-[#9494B0] truncate">
              Single INCOMING Folder:{' '}
              <span className="font-mono-tabular text-[#E2E2F0]">
                {preview.folderDisplayPath}
              </span>
            </p>
            <p className="truncate font-mono-tabular text-purple-300">
              {preview.srtFilename} · {preview.wavFilename} · {preview.imageFilename}
            </p>
          </div>
        </div>
      </div>

      {/* Automation Toggles + 1-Click Run Full Pipeline */}
      <div className="flex flex-col gap-3 pt-3 border-t border-[#1F1F2E] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-xs text-[#C4C4DC] cursor-pointer">
            <input
              type="checkbox"
              checked={driveSettings.autoRunOnUrlChange}
              onChange={(e) =>
                onDriveSettingsChange({
                  ...driveSettings,
                  autoRunOnUrlChange: e.target.checked,
                })
              }
              className="h-3.5 w-3.5 rounded border-[#242438] bg-[#050507] accent-purple-500 cursor-pointer"
            />
            <span>Auto-run pipeline when link changes</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-[#C4C4DC] cursor-pointer">
            <input
              type="checkbox"
              checked={driveSettings.autoUploadAfterAudio}
              onChange={(e) =>
                onDriveSettingsChange({
                  ...driveSettings,
                  autoUploadAfterAudio: e.target.checked,
                })
              }
              className="h-3.5 w-3.5 rounded border-[#242438] bg-[#050507] accent-purple-500 cursor-pointer"
            />
            <span>Auto-push WAV + SRT + PNG to INCOMING/</span>
          </label>
        </div>

        {variant === 'home' && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {hasPendingUploadAfterReconnect && hasDriveToken && onUploadPendingNow && (
              <button
                type="button"
                onClick={onUploadPendingNow}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-4 py-2 text-xs font-semibold text-emerald-300 hover:border-emerald-400 cursor-pointer whitespace-nowrap shrink-0"
              >
                <CloudUpload className="h-4 w-4" />
                <span>Resume Pending Upload</span>
              </button>
            )}

            <button
              type="button"
              onClick={onRunFullPipeline}
              disabled={!canRunFullPipeline || isPipelineBusy || isRunningAutomation}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-purple-600 px-5 py-2 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRunningAutomation ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Zap className="h-4 w-4" />
              )}
              <span>
                {isRunningAutomation
                  ? 'Running Auto-Pipeline...'
                  : 'Run Link → Sync → Drive INCOMING'}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Live Pipeline Progress & Result Strip */}
      {automationState.stage !== 'idle' && (
        <div
          data-testid={`${idPrefix}-automation-status`}
          className={`rounded-lg border px-4 py-3 space-y-2 ${
            automationState.stage === 'failed'
              ? 'border-rose-500/40 bg-rose-950/20'
              : automationState.stage === 'completed'
              ? 'border-emerald-500/40 bg-emerald-950/20'
              : 'border-purple-500/40 bg-purple-950/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {automationState.stage === 'completed' ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : automationState.stage === 'failed' ? (
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
              ) : (
                <Loader2 className="h-4 w-4 animate-spin text-purple-400 shrink-0" />
              )}
              <span className="text-[#F5F5FA]">{automationState.message}</span>
            </div>

            {typeof automationState.uploadProgressPct === 'number' &&
              automationState.stage === 'uploading_drive' && (
                <span className="font-mono-tabular text-xs font-semibold text-purple-300">
                  {automationState.uploadProgressPct}%
                </span>
              )}
          </div>

          {automationState.detail && (
            <p className="text-[11px] text-[#9494B0]">{automationState.detail}</p>
          )}

          {automationState.error && (
            <p className="text-[11px] text-rose-300">{automationState.error}</p>
          )}

          {automationState.stage === 'uploading_drive' &&
            typeof automationState.uploadProgressPct === 'number' && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1C2B]">
                <div
                  className="h-full bg-purple-500 transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(4, automationState.uploadProgressPct))}%` }}
                />
              </div>
            )}

          {lastUploadedRecord && automationState.stage === 'completed' && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
              <span className="text-[#9494B0]">
                Saved in <span className="text-[#E2E2F0]">{lastUploadedRecord.folderPathResolved}</span>
              </span>
              {lastUploadedRecord.folderWebViewLink && (
                <a
                  href={lastUploadedRecord.folderWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-purple-300 hover:underline"
                >
                  <span>Open Folder</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {lastUploadedRecord.srtWebViewLink && (
                <a
                  href={lastUploadedRecord.srtWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <span>{lastUploadedRecord.srtFilename}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {lastUploadedRecord.wavWebViewLink && lastUploadedRecord.wavFilename && (
                <a
                  href={lastUploadedRecord.wavWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <span>{lastUploadedRecord.wavFilename}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {lastUploadedRecord.imageWebViewLink && lastUploadedRecord.imageFilename && (
                <a
                  href={lastUploadedRecord.imageWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <span>{lastUploadedRecord.imageFilename}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
