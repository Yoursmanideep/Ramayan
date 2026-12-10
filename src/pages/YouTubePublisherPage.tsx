import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  LayoutDashboard,
  ListVideo,
  Loader2,
  RefreshCw,
  Settings,
  UploadCloud,
  Youtube,
} from 'lucide-react';
import type { AppSettings, VideoQueueItem } from '../lib/ramayanam';
import { signInWithGoogleForYouTube } from '../services/youtubeAuth';
import {
  approveVideoPublish,
  approveVideoUpload,
  connectYouTubeWithToken,
  deleteQueueVideo,
  fetchSettings,
  fetchVideos,
  fetchYouTubeOAuthUrl,
  fetchYouTubeStatus,
  retryQueueVideo,
  scanDriveCompletedForYouTube,
  type JobLogEntry,
  type YouTubeStatusResponse,
} from '../types/youtubeApi';
import { CalendarView } from '../components/youtubeStudio/CalendarView';
import { DashboardView } from '../components/youtubeStudio/DashboardView';
import { QueueView } from '../components/youtubeStudio/QueueView';
import { SettingsView } from '../components/youtubeStudio/SettingsView';
import { UploadStudioView } from '../components/youtubeStudio/UploadStudioView';
import { YouTubeConnectView } from '../components/youtubeStudio/YouTubeConnectView';

type YouTubeSubTab = 'dashboard' | 'upload' | 'queue' | 'calendar' | 'settings' | 'youtube';

export function YouTubePublisherPage() {
  const [activeTab, setActiveTab] = useState<YouTubeSubTab>('upload');

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [videos, setVideos] = useState<VideoQueueItem[]>([]);
  const [logs, setLogs] = useState<JobLogEntry[]>([]);
  const [youtubeStatus, setYoutubeStatus] = useState<YouTubeStatusResponse | null>(null);

  const [selectedQueueVideoId, setSelectedQueueVideoId] = useState<string | null>(null);
  const [connectingYouTube, setConnectingYouTube] = useState(false);
  const [scanningDrive, setScanningDrive] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [s, v, yt] = await Promise.all([
        fetchSettings(),
        fetchVideos(),
        fetchYouTubeStatus(),
      ]);
      setSettings(s);
      setVideos(v.videos);
      setLogs(v.logs);
      setYoutubeStatus(yt);
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load YouTube Publisher state.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshQueue = useCallback(async () => {
    const v = await fetchVideos();
    setVideos(v.videos);
    setLogs(v.logs);
  }, []);

  const refreshYouTube = useCallback(async () => {
    const yt = await fetchYouTubeStatus();
    setYoutubeStatus(yt);
    const s = await fetchSettings();
    setSettings(s);
    await refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'YOUTUBE_OAUTH_SUCCESS') {
        setConnectingYouTube(false);
        void refreshYouTube();
      } else if (event.data?.type === 'YOUTUBE_OAUTH_ERROR') {
        setConnectingYouTube(false);
        setGlobalError(String(event.data.error || 'YouTube authorization failed.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshYouTube]);

  useEffect(() => {
    const hasActive = videos.some((v) =>
      ['ANALYZING', 'UPLOADING', 'READY TO UPLOAD'].includes(v.status)
    );
    if (!hasActive) return;

    const timer = setInterval(() => {
      void refreshQueue();
    }, 3000);
    return () => clearInterval(timer);
  }, [videos, refreshQueue]);

  const handleConnectYouTube = useCallback(
    async (mode: 'auto' | 'offline' = 'auto') => {
      setGlobalError(null);
      setConnectingYouTube(true);
      try {
        if (mode === 'offline' || youtubeStatus?.offlineOAuthConfigured) {
          const { url } = await fetchYouTubeOAuthUrl();
          const popup = window.open(url, 'youtube_oauth_popup', 'width=600,height=720');
          if (!popup) {
            setConnectingYouTube(false);
            setGlobalError('Popup was blocked by the browser. Allow popups to connect your YouTube account.');
          }
          return;
        }

        await signInWithGoogleForYouTube();
        await refreshYouTube();
        setConnectingYouTube(false);
      } catch (err) {
        setConnectingYouTube(false);
        setGlobalError(err instanceof Error ? err.message : 'Unable to connect YouTube channel.');
      }
    },
    [youtubeStatus, refreshYouTube]
  );

  const handleScanDriveCompleted = async () => {
    setScanningDrive(true);
    setScanNotice(null);
    setGlobalError(null);
    try {
      const res = await scanDriveCompletedForYouTube();
      setVideos(res.videos);
      setSettings(res.settings);
      if (res.warning) {
        setGlobalError(res.warning);
      } else {
        setScanNotice(
          `Scanned ${res.scanned} MP4(s) in Drive COMPLETED/: queued ${res.queued} new video(s), skipped ${res.skipped} already tracked.`
        );
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Drive COMPLETED scan failed.');
    } finally {
      setScanningDrive(false);
    }
  };

  const queueCounts = useMemo(
    () => ({
      total: videos.length,
      upcoming: videos.filter((v) =>
        ['READY TO UPLOAD', 'UPLOADING', 'SCHEDULED'].includes(v.status)
      ).length,
      review: videos.filter((v) =>
        ['DRAFT', 'ANALYZING', 'METADATA READY'].includes(v.status)
      ).length,
    }),
    [videos]
  );

  const handleApproveUpload = async (id: string) => {
    try {
      await approveVideoUpload(id);
      await refreshQueue();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to approve upload.');
    }
  };

  const handleApprovePublish = async (id: string) => {
    try {
      await approveVideoPublish(id);
      await refreshQueue();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to approve public schedule.');
    }
  };

  const handleRetryVideo = async (id: string) => {
    try {
      await retryQueueVideo(id);
      await refreshQueue();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Retry failed.');
    }
  };

  const handleDeleteVideo = async (id: string) => {
    try {
      await deleteQueueVideo(id);
      if (selectedQueueVideoId === id) setSelectedQueueVideoId(null);
      await refreshQueue();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[360px] items-center justify-center rounded-2xl border border-slate-800 bg-[#0B0F17] text-slate-200">
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-purple-400" />
          <span>Loading YouTube Publisher & Scheduler...</span>
        </div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-rose-500/40 bg-[#111827] p-6 text-slate-200">
        <div className="max-w-md space-y-4 text-center">
          <div className="text-sm font-semibold text-rose-300">Unable to load YouTube Publisher</div>
          <p className="text-xs text-slate-400">{globalError || 'Unknown error'}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadAll();
            }}
            className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: YouTubeSubTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'upload', label: 'Drive COMPLETED/ -> Queue', icon: <UploadCloud className="h-3.5 w-3.5" /> },
    { id: 'queue', label: 'Publishing Queue', icon: <ListVideo className="h-3.5 w-3.5" />, badge: queueCounts.total },
    { id: 'calendar', label: 'Calendar', icon: <Calendar className="h-3.5 w-3.5" /> },
    { id: 'dashboard', label: 'Overview', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
    { id: 'youtube', label: 'YouTube Channel', icon: <Youtube className="h-3.5 w-3.5" /> },
    { id: 'settings', label: 'YouTube Defaults', icon: <Settings className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0B0F17] text-slate-100 overflow-hidden">
      {/* Sub-navigation strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-[#111827] px-5 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? 'bg-purple-600 text-white font-semibold'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  activeTab === tab.id ? 'bg-slate-950/20 text-white' : 'bg-slate-800 text-purple-300'
                }`}>
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleScanDriveCompleted()}
          disabled={scanningDrive}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-900/40 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanningDrive ? 'animate-spin' : ''}`} />
          <span>{scanningDrive ? 'Scanning Drive...' : 'Scan Drive COMPLETED/ Now'}</span>
        </button>
      </div>

      <div className="p-5 space-y-4">
        {scanNotice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
            {scanNotice}
          </div>
        )}

        {globalError && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="text-rose-200 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            settings={settings}
            videos={videos}
            youtubeStatus={youtubeStatus}
            connectingYouTube={connectingYouTube}
            onConnectYouTube={() => void handleConnectYouTube('auto')}
            onSettingsUpdated={setSettings}
            onNavigate={setActiveTab}
            onInspectVideo={(id) => {
              setSelectedQueueVideoId(id);
              setActiveTab('queue');
            }}
            onRetryVideo={handleRetryVideo}
            onApproveUpload={handleApproveUpload}
          />
        )}

        {activeTab === 'upload' && (
          <UploadStudioView
            settings={settings}
            videos={videos}
            playlists={youtubeStatus?.playlists || []}
            youtubeConnected={Boolean(youtubeStatus?.connected)}
            connectingYouTube={connectingYouTube}
            onConnectYouTube={() => void handleConnectYouTube('auto')}
            onSettingsUpdated={setSettings}
            onVideoCreated={(_video, updatedSettings) => {
              setSettings(updatedSettings);
              void refreshQueue();
            }}
            onOpenQueueItem={(id) => {
              setSelectedQueueVideoId(id);
              setActiveTab('queue');
            }}
          />
        )}

        {activeTab === 'queue' && (
          <QueueView
            settings={settings}
            videos={videos}
            logs={logs}
            playlists={youtubeStatus?.playlists || []}
            youtubeConnected={Boolean(youtubeStatus?.connected)}
            connectingYouTube={connectingYouTube}
            onConnectYouTube={() => void handleConnectYouTube('auto')}
            selectedVideoId={selectedQueueVideoId}
            onSelectVideoId={setSelectedQueueVideoId}
            onRefresh={refreshQueue}
            onApproveUpload={handleApproveUpload}
            onApprovePublish={handleApprovePublish}
            onRetryVideo={handleRetryVideo}
            onDeleteVideo={handleDeleteVideo}
          />
        )}

        {activeTab === 'calendar' && (
          <CalendarView
            settings={settings}
            videos={videos}
            onInspectVideo={(id) => {
              setSelectedQueueVideoId(id);
              setActiveTab('queue');
            }}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            playlists={youtubeStatus?.playlists || []}
            onSettingsUpdated={setSettings}
          />
        )}

        {activeTab === 'youtube' && (
          <YouTubeConnectView
            settings={settings}
            youtubeStatus={youtubeStatus}
            connectingYouTube={connectingYouTube}
            onConnectYouTube={(mode) => void handleConnectYouTube(mode)}
            onRefreshStatus={refreshYouTube}
            onSettingsUpdated={setSettings}
          />
        )}
      </div>
    </div>
  );
}
