import { useCallback, useEffect, useState } from 'react';
import { Menu, Play } from 'lucide-react';
import type { User } from 'firebase/auth';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { NAV_ITEMS, Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { GeneralSettingsPage } from './pages/GeneralSettingsPage';
import { InputFilesPage } from './pages/InputFilesPage';
import { JobsPage } from './pages/JobsPages';
import { SubtitleSettingsPage } from './pages/SubtitleSettingsPage';
import { TemplateConfigPage } from './pages/TemplateConfigPage';
import { TimelinePreviewPage } from './pages/TimelinePreviewPage';
import { WorkerStatusPage } from './pages/WorkerStatusPage';
import {
  cancelJob,
  fetchConfig,
  fetchDashboard,
  fetchJobs,
  fetchWorkerStatus,
  linkDriveToWorker,
  resetConfig,
  retryJob,
  saveConfig,
  unlinkDriveFromWorker,
} from './services/apiClient';
import {
  initDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
} from './services/driveAuth';
import type {
  DashboardSummary,
  DriveFolderMapping,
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
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    try {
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
    }, 10000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const handleSignInDrive = async () => {
    setAuthError(null);
    try {
      const res = await signInWithGoogleDrive();
      setDriveUser(res.user);
      setDriveConnected(true);
      await linkDriveToWorker(res.accessToken).catch(() => {});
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
  };

  const handleSaveConfig = async (next: StudioConfig) => {
    const saved = await saveConfig(next);
    setConfig(saved);
  };

  const handleResetDefaults = async () => {
    const fresh = await resetConfig();
    setConfig(fresh);
    return fresh;
  };

  const handleUpdateFolders = async (folders: DriveFolderMapping) => {
    if (!config) return;
    await handleSaveConfig({ ...config, driveFolders: folders });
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

  return (
    <div className="flex min-h-screen bg-[#0B0D11] text-[#E6EAF2]">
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
        <header className="flex items-center justify-between gap-4 border-b border-[#242A38] bg-[#0F1218] px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-[#242A38] p-2 text-[#CBD5E1] hover:bg-[#1B202C] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden truncate text-[#64748B] sm:inline">
                Ramayana Video Automation Studio
              </span>
              <span className="hidden text-[#334155] sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-[#F8FAFC]">
                {activeNavMeta?.label ?? 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {driveConnected ? (
              <span className="hidden text-xs text-emerald-400 md:inline whitespace-nowrap">
                Drive: {driveUser?.email ?? 'Connected'}
              </span>
            ) : (
              <div className="hidden sm:block">
                <GoogleSignInButton onClick={handleSignInDrive} label="Connect Drive" />
              </div>
            )}

            {activePage !== 'dashboard' && (
              <button
                type="button"
                onClick={() => setActivePage('inputs')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Start Processing</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace */}
        <main className="mx-auto w-full max-w-[1320px] flex-1 p-4 sm:p-8">
          {authError && (
            <div className="mb-6 rounded-lg border border-red-500/30 bg-red-950/25 px-4 py-3 text-sm text-red-300">
              {authError}
            </div>
          )}
          {loadError && (
            <div className="mb-6 rounded-lg border border-red-500/30 bg-red-950/25 px-4 py-3 text-sm text-red-300">
              {loadError}
            </div>
          )}

          {loading || !config || !config.templateMapping ? (
            <div className="space-y-4">
              <div className="h-28 animate-pulse rounded-xl border border-[#242A38] bg-[#141821]" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="h-28 animate-pulse rounded-xl border border-[#242A38] bg-[#141821]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#242A38] bg-[#141821]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#242A38] bg-[#141821]" />
                <div className="h-28 animate-pulse rounded-xl border border-[#242A38] bg-[#141821]" />
              </div>
            </div>
          ) : (
            <>
              {activePage === 'dashboard' && (
                <DashboardPage
                  summary={summary}
                  config={config}
                  driveConnected={driveConnected}
                  driveUserEmail={driveUser?.email ?? null}
                  onStartProcessing={() => setActivePage('inputs')}
                  onNavigate={setActivePage}
                />
              )}

              {activePage === 'inputs' && (
                <InputFilesPage
                  config={config}
                  driveConnected={driveConnected}
                  driveUserEmail={driveUser?.email ?? null}
                  onSignInDrive={handleSignInDrive}
                  onSignOutDrive={handleSignOutDrive}
                  onUpdateFolders={handleUpdateFolders}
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
                  onResetDefaults={handleResetDefaults}
                />
              )}

              {activePage === 'settings' && (
                <GeneralSettingsPage
                  config={config}
                  onSaveConfig={handleSaveConfig}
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
                  workerKeyConfigured={workerInfo.workerKeyConfigured}
                  envKeyOverride={workerInfo.envKeyOverride}
                  onRefresh={refreshAll}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
