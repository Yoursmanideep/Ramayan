import { useCallback, useEffect, useState } from 'react';
import { HelpCircle, Menu, Play } from 'lucide-react';
import type { User } from 'firebase/auth';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { NAV_ITEMS, Sidebar } from './components/Sidebar';
import { AudioGeneratorPage } from './pages/AudioGeneratorPage';
import { DashboardPage } from './pages/DashboardPage';
import { GeneralSettingsPage } from './pages/GeneralSettingsPage';
import { InputFilesPage } from './pages/InputFilesPage';
import { JobsPage } from './pages/JobsPages';
import { SubtitleSettingsPage } from './pages/SubtitleSettingsPage';
import { TemplateConfigPage } from './pages/TemplateConfigPage';
import { TimelinePreviewPage } from './pages/TimelinePreviewPage';
import { TutorialPage } from './pages/TutorialPage';
import { WorkerStatusPage } from './pages/WorkerStatusPage';
import { YouTubePublisherPage } from './pages/YouTubePublisherPage';
import {
  cancelJob,
  fetchConfig,
  fetchDashboard,
  fetchJobs,
  fetchWorkerStatus,
  linkDriveToWorker,
  resetConfig,
  retryJob,
  saveAsDefaultConfig,
  saveConfig,
  unlinkDriveFromWorker,
} from './services/apiClient';
import {
  getInMemoryAccessToken,
  initDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
} from './services/driveAuth';
import type {
  DashboardSummary,
  DriveFolderMapping,
  DriveMonitorStatus,
  JobRecord,
  NavPageId,
  StudioConfig,
  WorkerStatus,
} from './shared/types';

export default function App() {
  const [activePage, setActivePage] = useState<NavPageId>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [workerInfo, setWorkerInfo] = useState<{
    worker: WorkerStatus;
    workerKeyConfigured: boolean;
    envKeyOverride: boolean;
    monitor?: DriveMonitorStatus;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [remotePinRequired, setRemotePinRequired] = useState(false);
  const [remotePinDraft, setRemotePinDraft] = useState('');
  const [remotePinError, setRemotePinError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const authCheck = await fetch('/api/auth/remote-status')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      if (authCheck?.required && !authCheck?.unlocked) {
        setRemotePinRequired(true);
        setLoading(false);
        return;
      }
      setRemotePinRequired(false);

      const [cfg, dash, jobList, workerRes] = await Promise.all([
        fetchConfig(),
        fetchDashboard(),
        fetchJobs(),
        fetchWorkerStatus(),
      ]);
      setConfig(cfg?.templateMapping ? cfg : null);
      setSummary(dash ?? null);
      setJobs(Array.isArray(jobList) ? jobList : []);
      setWorkerInfo(workerRes?.worker ? workerRes : null);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load studio state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (user) => {
        setDriveUser(user);
        setDriveConnected(true);
      },
      () => {
        setDriveUser(null);
        setDriveConnected(false);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    void refreshAll();
    const timer = window.setInterval(() => {
      void refreshAll();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  useEffect(() => {
    const onDriveOAuthMessage = (event: MessageEvent) => {
      if (event.data?.type === 'DRIVE_OAUTH_SUCCESS') {
        setAuthError(null);
        setDriveConnected(true);
        void refreshAll();
      } else if (event.data?.type === 'DRIVE_OAUTH_ERROR') {
        setAuthError(String(event.data.error || 'Google Drive authorization failed.'));
      }
    };
    window.addEventListener('message', onDriveOAuthMessage);
    return () => window.removeEventListener('message', onDriveOAuthMessage);
  }, [refreshAll]);

  const handleSignInDrive = async () => {
    setAuthError(null);
    try {
      // Prefer permanent non-expiring offline OAuth when Google Client ID & Secret are saved
      const oauthRes = await fetch('/api/drive/oauth/url');
      if (oauthRes.ok) {
        const data = (await oauthRes.json()) as { url?: string };
        if (data.url) {
          const popup = window.open(data.url, 'drive_oauth_popup', 'width=600,height=720');
          if (!popup) {
            throw new Error('Popup was blocked by browser. Allow popups to connect Google Drive.');
          }
          return;
        }
      }

      const res = await signInWithGoogleDrive();
      setDriveUser(res.user);
      setDriveConnected(true);
      await linkDriveToWorker(res.accessToken).catch(() => {});
      await refreshAll();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Drive sign-in was cancelled or failed.'
      );
    }
  };

  const handleSignOutDrive = async () => {
    await signOutGoogleDrive();
    await unlinkDriveFromWorker().catch(() => {});
    setDriveUser(null);
    setDriveConnected(false);
    await refreshAll();
  };

  const handleSaveConfig = async (next: StudioConfig) => {
    const saved = await saveConfig(next);
    setConfig(saved);
  };

  const handleResetDefaults = async (mode: 'custom' | 'factory' = 'custom') => {
    const fresh = await resetConfig(mode);
    setConfig(fresh);
    return fresh;
  };

  const handleSaveAsDefaults = async (next: StudioConfig) => {
    const saved = await saveAsDefaultConfig(next);
    setConfig(saved);
  };

  const handleUpdateFolders = async (folders: DriveFolderMapping) => {
    if (!config) return;
    await handleSaveConfig({ ...config, driveFolders: folders });
    await refreshAll();
  };

  const handleRetryJob = async (jobId: string) => {
    await retryJob(jobId);
    await refreshAll();
  };

  const handleCancelJob = async (jobId: string) => {
    await cancelJob(jobId);
    await refreshAll();
  };

  const safeJobs = Array.isArray(jobs) ? jobs : [];
  const activeNavMeta = NAV_ITEMS.find((item) => item.id === activePage);
  const queueCount = safeJobs.filter(
    (j) => j.status !== 'Completed' && j.status !== 'Failed'
  ).length;
  const completedCount = safeJobs.filter((j) => j.status === 'Completed').length;
  const failedCount = safeJobs.filter((j) => j.status === 'Failed').length;

  const persistentDriveConnected =
    Boolean(summary?.monitor && summary.monitor.authMode !== 'none') || driveConnected;

  if (remotePinRequired) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#050507] p-4 text-[#F5F5FA]">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setRemotePinError(null);
            const res = await fetch('/api/auth/remote-unlock', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ passcode: remotePinDraft }),
            });
            if (!res.ok) {
              setRemotePinError('Incorrect PIN. Please try again.');
              return;
            }
            setRemotePinDraft('');
            setRemotePinRequired(false);
            setLoading(true);
            await refreshAll();
          }}
          className="w-full max-w-sm rounded-2xl border border-purple-500/40 bg-[#0C0C12] p-6 space-y-4 shadow-2xl"
        >
          <h1 className="text-base font-semibold">Ramayana Studio — Remote Access</h1>
          <p className="text-xs text-[#9494B0]">
            Enter your remote passcode PIN to monitor and control automation from your phone or external browser.
          </p>
          <input
            type="password"
            value={remotePinDraft}
            onChange={(e) => setRemotePinDraft(e.target.value)}
            placeholder="Enter remote PIN..."
            className="w-full rounded-lg border border-[#242438] bg-[#050507] px-3 py-2 font-mono text-sm text-[#F5F5FA]"
            autoFocus
          />
          {remotePinError && <p className="text-xs text-rose-300">{remotePinError}</p>}
          <button
            type="submit"
            className="w-full rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
          >
            Unlock Studio
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#050507] text-[#F5F5FA]">
      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        counts={{
          queue: queueCount,
          completed: completedCount,
          failed: failedCount,
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Studio Bar */}
        <header className="flex items-center justify-between gap-4 border-b border-[#1F1F2E] bg-[#08080D] px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-[#242438] p-2 text-[#C4C4DC] hover:bg-[#13131C] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden truncate text-[#6C6C8A] sm:inline">
                Ramayana Video Automation Studio
              </span>
              <span className="hidden text-[#2B2B40] sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-[#F5F5FA]">
                {activeNavMeta?.label ?? 'Command Center'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activePage !== 'tutorial' && (
              <button
                type="button"
                onClick={() => setActivePage('tutorial')}
                title="Open Studio Tutorial & Setup Guide"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#242438] bg-[#13131C] px-2.5 py-1.5 text-xs font-medium text-[#C4C4DC] hover:border-purple-500/50 hover:text-purple-300 cursor-pointer"
              >
                <HelpCircle className="h-3.5 w-3.5 text-purple-400" />
                <span className="hidden sm:inline">Tutorial</span>
              </button>
            )}

            {activePage !== 'dashboard' &&
              (persistentDriveConnected ? (
                <span className="hidden rounded-full border border-emerald-500/35 bg-emerald-950/25 px-2.5 py-1 text-[11px] font-medium text-emerald-300 md:inline whitespace-nowrap">
                  Drive Active
                </span>
              ) : (
                <div className="hidden sm:block">
                  <GoogleSignInButton onClick={handleSignInDrive} label="Connect Drive" />
                </div>
              ))}

            {activePage !== 'dashboard' && (
              <button
                type="button"
                onClick={() => setActivePage('dashboard')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-purple-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Command Center</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace */}
        <main
          className={`mx-auto w-full flex-1 p-4 sm:p-8 ${
            activePage === 'audio-studio' || activePage === 'youtube'
              ? 'max-w-[1480px]'
              : 'max-w-[1320px]'
          }`}
        >
          {authError && (
            <div className="mb-6 rounded-lg border border-rose-500/35 bg-rose-950/25 px-4 py-3 text-sm text-rose-300">
              {authError}
            </div>
          )}
          {loadError && (
            <div className="mb-6 rounded-lg border border-rose-500/35 bg-rose-950/25 px-4 py-3 text-sm text-rose-300">
              {loadError}
            </div>
          )}

          {loading || !config || !config.templateMapping ? (
            <div className="space-y-4">
              <div className="h-28 animate-pulse rounded-xl border border-[#1F1F2E] bg-[#0C0C12]" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="h-28 animate-pulse rounded-xl border border-[#1F1F2E] bg-[#0C0C12]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#1F1F2E] bg-[#0C0C12]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#1F1F2E] bg-[#0C0C12]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#1F1F2E] bg-[#0C0C12]" />
              </div>
            </div>
          ) : (
            <>
              {activePage === 'dashboard' && (
                <DashboardPage
                  summary={summary}
                  config={config}
                  driveConnected={persistentDriveConnected}
                  driveUserEmail={driveUser?.email ?? summary?.monitor?.authDetail ?? null}
                  onSignInDrive={handleSignInDrive}
                  onRefreshStudio={refreshAll}
                  onStartProcessing={() => setActivePage('inputs')}
                  onNavigate={setActivePage}
                />
              )}

              {activePage === 'audio-studio' && (
                <AudioGeneratorPage accessToken={getInMemoryAccessToken()} />
              )}

              {activePage === 'youtube' && <YouTubePublisherPage />}

              {activePage === 'inputs' && (
                <InputFilesPage
                  config={config}
                  monitor={summary?.monitor ?? null}
                  driveConnected={persistentDriveConnected}
                  driveUserEmail={driveUser?.email ?? null}
                  onSignInDrive={handleSignInDrive}
                  onSignOutDrive={handleSignOutDrive}
                  onUpdateFolders={handleUpdateFolders}
                  onConfigReplaced={(nextCfg) => setConfig(nextCfg)}
                  onRefresh={refreshAll}
                  onJobQueued={() => {
                    void refreshAll();
                  }}
                />
              )}

              {activePage === 'template' && (
                <TemplateConfigPage config={config} onSaveConfig={handleSaveConfig} />
              )}

              {activePage === 'timeline' && <TimelinePreviewPage config={config} />}

              {activePage === 'subtitles' && (
                <SubtitleSettingsPage
                  config={config}
                  onSaveConfig={handleSaveConfig}
                  onSaveAsDefaults={handleSaveAsDefaults}
                  onResetDefaults={handleResetDefaults}
                />
              )}

              {activePage === 'settings' && (
                <GeneralSettingsPage
                  config={config}
                  onSaveConfig={handleSaveConfig}
                  onSaveAsDefaults={handleSaveAsDefaults}
                  onResetDefaults={handleResetDefaults}
                />
              )}

              {(activePage === 'queue' ||
                activePage === 'completed' ||
                activePage === 'failed') && (
                <JobsPage
                  mode={activePage}
                  jobs={safeJobs}
                  onRetryJob={handleRetryJob}
                  onCancelJob={handleCancelJob}
                />
              )}

              {activePage === 'worker' && workerInfo && (
                <WorkerStatusPage
                  worker={workerInfo.worker}
                  monitor={workerInfo.monitor ?? summary?.monitor ?? null}
                  workerKeyConfigured={workerInfo.workerKeyConfigured}
                  envKeyOverride={workerInfo.envKeyOverride}
                  onRefresh={refreshAll}
                />
              )}

              {activePage === 'tutorial' && (
                <TutorialPage onNavigate={setActivePage} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
