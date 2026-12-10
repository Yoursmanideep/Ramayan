import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Link2,
  ListChecks,
  Loader2,
  RefreshCw,
  Save,
  UploadCloud,
  Youtube,
} from 'lucide-react';
import {
  parseIitkSourceUrl,
  type AppSettings,
  type VideoQueueItem,
} from '../../lib/ramayanam';
import {
  previewIitkVerse,
  saveSettings,
  type VersePreviewResponse,
  type YouTubeStatusResponse,
} from '../../types/youtubeApi';
type NavTab = 'dashboard' | 'upload' | 'queue' | 'calendar' | 'settings' | 'youtube';

interface DashboardViewProps {
  settings: AppSettings;
  videos: VideoQueueItem[];
  youtubeStatus: YouTubeStatusResponse | null;
  connectingYouTube: boolean;
  onConnectYouTube: () => void;
  onSettingsUpdated: (next: AppSettings) => void;
  onNavigate: (tab: NavTab) => void;
  onInspectVideo: (id: string) => void;
  onRetryVideo: (id: string) => Promise<void>;
  onApproveUpload: (id: string) => Promise<void>;
}

export function DashboardView({
  settings,
  videos,
  youtubeStatus,
  connectingYouTube,
  onConnectYouTube,
  onSettingsUpdated,
  onNavigate,
  onInspectVideo,
  onRetryVideo,
  onApproveUpload,
}: DashboardViewProps) {
  const [sourceUrlDraft, setSourceUrlDraft] = useState(settings.sourceBaseUrl);
  const [savingUrl, setSavingUrl] = useState(false);
  const [urlNotice, setUrlNotice] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);

  const [testSarga, setTestSarga] = useState(settings.nextSarga || 1);
  const [testShloka, setTestShloka] = useState(settings.nextShloka || 1);
  const [testingVerse, setTestingVerse] = useState(false);
  const [verseError, setVerseError] = useState<string | null>(null);
  const [verseResult, setVerseResult] = useState<VersePreviewResponse | null>(null);
  const [verseTab, setVerseTab] = useState<'meaning' | 'description'>('meaning');

  useEffect(() => {
    setSourceUrlDraft(settings.sourceBaseUrl);
  }, [settings.sourceBaseUrl]);

  const upcomingVideos = videos.filter((v) =>
    ['DRAFT', 'ANALYZING', 'METADATA READY', 'READY TO UPLOAD', 'UPLOADING', 'SCHEDULED'].includes(
      v.status
    )
  );
  const publishedVideos = videos.filter((v) => v.status === 'PUBLISHED');
  const failedVideos = videos.filter((v) => v.status === 'FAILED');
  const activeUpload = videos.find((v) => v.status === 'UPLOADING');
  const waitingForYouTube = videos.some(
    (v) =>
      v.status === 'READY TO UPLOAD' &&
      !youtubeStatus?.connected
  );

  const handleSaveSourceUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlNotice(null);
    setUrlError(null);

    const trimmed = sourceUrlDraft.trim();
    if (!trimmed) {
      setUrlError('Please enter a valid IIT Kanpur Heritage URL.');
      return;
    }

    setSavingUrl(true);
    try {
      const parsed = parseIitkSourceUrl(trimmed);
      const patch: Partial<AppSettings> = {
        sourceBaseUrl: trimmed,
      };
      if (parsed.kanda && parsed.sarga && parsed.shloka) {
        patch.kandaNumber = parsed.kanda;
        patch.nextSarga = parsed.sarga;
        patch.nextShloka = parsed.shloka;
        setTestSarga(parsed.sarga);
        setTestShloka(parsed.shloka);
      }
      const updated = await saveSettings(patch);
      onSettingsUpdated(updated);
      setUrlNotice(
        parsed.sarga && parsed.shloka
          ? `Saved source URL (${parsed.kanda}.${parsed.sarga}.${parsed.shloka}).`
          : 'Saved source URL permanently.'
      );
      setTimeout(() => setUrlNotice(null), 3000);
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Unable to save source URL.');
    } finally {
      setSavingUrl(false);
    }
  };

  const handleRunSampleTest = async (sarga: number, shloka: number) => {
    setTestSarga(sarga);
    setTestShloka(shloka);
    setTestingVerse(true);
    setVerseError(null);
    try {
      const res = await previewIitkVerse({
        kanda: settings.kandaNumber,
        sarga,
        shloka,
        includeGemini: true,
        titleTemplate: settings.titleTemplate,
        descriptionTemplate: settings.descriptionTemplate,
        sourceBaseUrl: sourceUrlDraft.trim() || settings.sourceBaseUrl,
      });
      setVerseResult(res);
    } catch (err) {
      setVerseError(err instanceof Error ? err.message : 'Extraction failed');
    } finally {
      setTestingVerse(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Studio Command Bar + Editable Source URL directly on First Screen */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/src/assets/images/ramayanam_manuscript_backdrop_1796474607664.jpg"
              alt="Valmiki Ramayanam palm-leaf manuscript"
              referrerPolicy="no-referrer"
              className="hidden sm:block h-12 w-20 shrink-0 rounded-lg border border-slate-700/80 object-cover"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-purple-300">
                <span>{settings.contentSeries}</span>
                <span aria-hidden="true">·</span>
                <span>{settings.language}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {settings.schedulingMode === 'automatic'
                    ? `Daily at ${settings.dailyTime} (${settings.timezone})`
                    : 'Manual Schedule'}
                </span>
              </div>
              <h1 className="font-['Outfit'] text-xl font-semibold tracking-tight text-slate-50 truncate">
                Valmiki Ramayanam Telugu Publishing Studio
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!youtubeStatus?.connected && (
              <button
                type="button"
                disabled={connectingYouTube}
                onClick={onConnectYouTube}
                className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {connectingYouTube ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Youtube className="h-3.5 w-3.5 text-rose-400" />
                )}
                <span>{connectingYouTube ? 'Connecting...' : 'Connect YouTube Channel'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-purple-500 whitespace-nowrap shrink-0"
            >
              <UploadCloud className="h-4 w-4" />
              <span>Upload Video (Sarga {settings.nextSarga} · Shloka {settings.nextShloka})</span>
            </button>
          </div>
        </div>

        {/* Editable Source URL right on the First Screen */}
        <form
          onSubmit={handleSaveSourceUrl}
          className="flex flex-col gap-2 border-t border-slate-800/80 pt-3 sm:flex-row sm:items-center"
        >
          <label
            htmlFor="dash-source-url"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 whitespace-nowrap shrink-0"
          >
            <Link2 className="h-3.5 w-3.5 text-purple-400" />
            <span>Source URL:</span>
          </label>
          <input
            id="dash-source-url"
            type="url"
            value={sourceUrlDraft}
            onChange={(e) => setSourceUrlDraft(e.target.value)}
            placeholder="https://heritage.iitk.ac.in/VRAM/1.1.1"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-purple-500 focus:outline-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={savingUrl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 text-xs font-semibold text-purple-300 hover:bg-purple-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingUrl ? 'Saving...' : 'Save URL'}</span>
            </button>
            <a
              href={sourceUrlDraft || settings.sourceBaseUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open IIT Kanpur source URL in new tab"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-purple-300 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open</span>
            </a>
          </div>
        </form>

        {(urlNotice || urlError) && (
          <div className={`text-xs ${urlError ? 'text-rose-400' : 'text-emerald-400'}`}>
            {urlError || urlNotice}
          </div>
        )}

        {waitingForYouTube && (
          <div className="flex flex-col gap-2 rounded-lg border border-purple-500/40 bg-purple-950/25 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <span className="text-purple-200">
              Your queued video is ready and waiting for YouTube authorization to begin uploading automatically.
            </span>
            <button
              type="button"
              disabled={connectingYouTube}
              onClick={onConnectYouTube}
              className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 font-semibold text-white hover:bg-purple-500 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Youtube className="h-3.5 w-3.5" />
              <span>{connectingYouTube ? 'Connecting...' : 'Sign in & Upload Now'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Compact 4-Column KPI Strip */}
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Pipeline metrics">
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <div className="text-xs text-slate-400">Next Automatic Verse</div>
          <div className="mt-1 font-mono text-xl font-semibold text-slate-50 tabular-nums">
            {settings.kandaNumber}.{settings.nextSarga}.{settings.nextShloka}
          </div>
          <div className="text-[11px] text-slate-400">
            {settings.numberingMode === 'automatic' ? 'Auto-increment Shloka' : 'Manual entry'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <div className="text-xs text-slate-400">Upcoming & Queued</div>
          <div className="mt-1 font-mono text-xl font-semibold text-purple-300 tabular-nums">
            {upcomingVideos.length}
          </div>
          <div className="text-[11px] text-slate-400">
            {activeUpload
              ? `Uploading ${activeUpload.uploadProgress}%`
              : `${videos.filter((v) => v.status === 'SCHEDULED').length} scheduled on YouTube`}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <div className="text-xs text-slate-400">Published Episodes</div>
          <div className="mt-1 font-mono text-xl font-semibold text-emerald-400 tabular-nums">
            {publishedVideos.length}
          </div>
          <div className="truncate text-[11px] text-slate-400">
            Playlist: {settings.defaultPlaylistTitle}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#111827] px-4 py-3">
          <div className="text-xs text-slate-400">YouTube Channel</div>
          <div className="mt-1 truncate font-['Outfit'] text-base font-semibold text-slate-50">
            {youtubeStatus?.connected && youtubeStatus.channel
              ? youtubeStatus.channel.title
              : 'Not Connected'}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px]">
            <span className={youtubeStatus?.connected ? 'text-emerald-400' : 'text-purple-300'}>
              {youtubeStatus?.connected ? 'Ready to upload' : 'Sign in required'}
            </span>
            {youtubeStatus?.connected ? (
              <button
                type="button"
                onClick={() => onNavigate('youtube')}
                className="text-purple-400 hover:underline whitespace-nowrap"
              >
                Manage
              </button>
            ) : (
              <button
                type="button"
                disabled={connectingYouTube}
                onClick={onConnectYouTube}
                className="font-semibold text-purple-400 hover:underline whitespace-nowrap"
              >
                Connect
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Main Split: Fits cleanly above the fold */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Active Queue */}
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 sm:p-5 xl:col-span-7 flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="font-['Outfit'] text-base font-semibold text-slate-100">
                Active Publishing Queue
              </h2>
              <p className="text-xs text-slate-400">
                Upload progress, scheduling dates, and quick actions
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="text-xs font-medium text-purple-400 hover:text-purple-300 whitespace-nowrap"
            >
              View Full Queue
            </button>
          </div>

          {videos.length === 0 ? (
            <div className="py-10 text-center">
              <CalendarClock className="mx-auto h-8 w-8 text-slate-600" />
              <div className="mt-2.5 text-sm font-medium text-slate-200">
                No videos in the publishing queue yet
              </div>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                Upload your first Bala Kanda video to extract Sanskrit shlokas, generate Telugu explanations, and schedule daily YouTube uploads.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('upload')}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                <span>Upload First Video</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-[340px] overflow-y-auto pr-1">
              {videos.slice(0, 8).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-purple-300 tabular-nums">
                        {item.kanda}.{item.sarga}.{item.shloka}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {item.scheduledDate || 'Unscheduled'} {item.scheduledTime}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-300">{item.status}</span>
                    </div>
                    <div className="truncate text-sm font-medium text-slate-100">
                      {item.title || item.originalFilename}
                    </div>
                    {item.status === 'UPLOADING' && (
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full bg-purple-600 transition-all"
                            style={{ width: `${item.uploadProgress}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs text-purple-300 tabular-nums">
                          {item.uploadProgress}%
                        </span>
                      </div>
                    )}
                    {item.lastError && (
                      <div className="text-xs text-rose-400 truncate" title={item.lastError}>
                        {item.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.status === 'READY TO UPLOAD' && !youtubeStatus?.connected && (
                      <button
                        type="button"
                        disabled={connectingYouTube}
                        onClick={onConnectYouTube}
                        className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/30 whitespace-nowrap"
                      >
                        Connect YouTube
                      </button>
                    )}
                    {item.status === 'METADATA READY' && (
                      <button
                        type="button"
                        onClick={() => void onApproveUpload(item.id)}
                        className="rounded-md bg-purple-500/15 px-2.5 py-1.5 text-xs font-medium text-purple-300 border border-purple-500/30 hover:bg-purple-500/25 whitespace-nowrap"
                      >
                        Approve Upload
                      </button>
                    )}
                    {item.status === 'FAILED' && (
                      <button
                        type="button"
                        onClick={() => void onRetryVideo(item.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Retry</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectVideo(item.id)}
                      className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
                    >
                      Inspect
                    </button>
                    {item.youtubeUrl && (
                      <a
                        href={item.youtubeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Youtube className="h-3.5 w-3.5 text-rose-400" />
                        <span>Watch</span>
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {failedVideos.length > 0 && (
            <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-2 text-xs text-rose-300">
              {failedVideos.length} item(s) need attention. Use Retry without advancing Sarga/Shloka numbering.
            </div>
          )}
        </div>

        {/* Quick Verse & Telugu Extractor */}
        <div className="rounded-xl border border-slate-800/90 bg-[#111827] p-4 sm:p-5 xl:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="font-['Outfit'] text-base font-semibold text-slate-100">
                IIT Kanpur & Telugu Verse Tester
              </h2>
              <p className="text-xs text-slate-400">
                Verify Sanskrit extraction and Telugu meaning
              </p>
            </div>
            <BookOpen className="h-4 w-4 text-purple-400 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-400">Quick test:</span>
            {[
              { label: '1.1.1', sarga: 1, shloka: 1 },
              { label: '1.1.2', sarga: 1, shloka: 2 },
              { label: '1.2.1', sarga: 2, shloka: 1 },
            ].map((sample) => (
              <button
                key={sample.label}
                type="button"
                disabled={testingVerse}
                onClick={() => void handleRunSampleTest(sample.sarga, sample.shloka)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-200 hover:border-purple-500/50 hover:text-purple-300 disabled:opacity-50"
              >
                {sample.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-12 gap-2.5 items-end">
            <div className="col-span-4">
              <label htmlFor="dash-test-sarga" className="block text-xs text-slate-400">
                Sarga
              </label>
              <input
                id="dash-test-sarga"
                type="number"
                min={1}
                value={testSarga}
                onChange={(e) => setTestSarga(Math.max(1, Number(e.target.value) || 1))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-sm text-slate-100 focus:border-purple-500 focus:outline-none"
              />
            </div>
            <div className="col-span-4">
              <label htmlFor="dash-test-shloka" className="block text-xs text-slate-400">
                Shloka
              </label>
              <input
                id="dash-test-shloka"
                type="number"
                min={1}
                value={testShloka}
                onChange={(e) => setTestShloka(Math.max(1, Number(e.target.value) || 1))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-sm text-slate-100 focus:border-purple-500 focus:outline-none"
              />
            </div>
            <div className="col-span-4">
              <button
                type="button"
                disabled={testingVerse}
                onClick={() => void handleRunSampleTest(testSarga, testShloka)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-2 text-xs font-semibold text-purple-300 hover:bg-purple-500/25 disabled:opacity-60 whitespace-nowrap"
              >
                {testingVerse ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ListChecks className="h-3.5 w-3.5" />
                )}
                <span>{testingVerse ? 'Fetching...' : 'Extract'}</span>
              </button>
            </div>
          </div>

          {verseError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-300">
              {verseError}
            </div>
          )}

          {verseResult && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{verseResult.verse.identifier}</span>
                </span>

                <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setVerseTab('meaning')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      verseTab === 'meaning'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-300'
                    }`}
                  >
                    Sanskrit & Telugu
                  </button>
                  <button
                    type="button"
                    onClick={() => setVerseTab('description')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      verseTab === 'description'
                        ? 'bg-purple-600 text-white'
                        : 'text-slate-300'
                    }`}
                  >
                    Description
                  </button>
                </div>
              </div>

              <div className="max-h-[210px] overflow-y-auto space-y-2 pr-1">
                {verseTab === 'meaning' ? (
                  <>
                    <div className="whitespace-pre-wrap font-['Noto_Sans_Devanagari'] text-sm leading-relaxed text-purple-200">
                      {verseResult.verse.sanskritShloka}
                    </div>
                    <div className="font-['Noto_Sans_Telugu'] text-sm leading-relaxed text-slate-200">
                      {verseResult.teluguMeaning}
                    </div>
                    <div className="font-['Noto_Sans_Telugu'] leading-relaxed text-slate-300">
                      {verseResult.teluguExplanation}
                    </div>
                  </>
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-300">
                    {verseResult.description}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
