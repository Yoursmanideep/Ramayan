import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import {
  AppSettings,
  VideoQueueItem,
  VideoStatus,
  buildIitkSourceUrl,
  formatYouTubeDescription,
  validateYouTubeTags,
} from '../../lib/ramayanam';
import {
  analyzeQueueVideo,
  updateQueueVideo,
  type JobLogEntry,
  type YouTubePlaylist,
} from '../../types/youtubeApi';

interface QueueViewProps {
  settings: AppSettings;
  videos: VideoQueueItem[];
  logs: JobLogEntry[];
  playlists: YouTubePlaylist[];
  youtubeConnected: boolean;
  connectingYouTube: boolean;
  onConnectYouTube: () => void;
  selectedVideoId: string | null;
  onSelectVideoId: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onApproveUpload: (id: string) => Promise<void>;
  onApprovePublish: (id: string) => Promise<void>;
  onRetryVideo: (id: string) => Promise<void>;
  onDeleteVideo: (id: string) => Promise<void>;
}

type QueueFilter = 'all' | 'upcoming' | 'review' | 'published' | 'failed';

const STATUS_TEXT_COLOR: Record<VideoStatus, string> = {
  DRAFT: 'text-slate-400',
  ANALYZING: 'text-purple-300',
  'METADATA READY': 'text-purple-300',
  'READY TO UPLOAD': 'text-sky-300',
  UPLOADING: 'text-purple-400',
  SCHEDULED: 'text-emerald-300',
  PUBLISHED: 'text-emerald-400',
  FAILED: 'text-rose-400',
};

export function QueueView({
  settings,
  videos,
  logs,
  playlists,
  youtubeConnected,
  connectingYouTube,
  onConnectYouTube,
  selectedVideoId,
  onSelectVideoId,
  onRefresh,
  onApproveUpload,
  onApprovePublish,
  onRetryVideo,
  onDeleteVideo,
}: QueueViewProps) {
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [search, setSearch] = useState('');

  const selectedVideo = useMemo(
    () => videos.find((v) => v.id === selectedVideoId) || null,
    [videos, selectedVideoId]
  );

  // Inspector state
  const [editSarga, setEditSarga] = useState(1);
  const [editShloka, setEditShloka] = useState(1);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTeluguMeaning, setEditTeluguMeaning] = useState('');
  const [editTeluguExplanation, setEditTeluguExplanation] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editNewTag, setEditNewTag] = useState('');
  const [editPlaylistId, setEditPlaylistId] = useState('');
  const [editPlaylistTitle, setEditPlaylistTitle] = useState('');
  const [editMadeForKids, setEditMadeForKids] = useState(false);
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editTimezone, setEditTimezone] = useState('Asia/Kolkata');

  const [savingEdit, setSavingEdit] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [inspectorSuccess, setInspectorSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedVideo) return;
    setEditSarga(selectedVideo.sarga);
    setEditShloka(selectedVideo.shloka);
    setEditTitle(selectedVideo.title);
    setEditDescription(selectedVideo.description);
    setEditTeluguMeaning(selectedVideo.teluguMeaning);
    setEditTeluguExplanation(selectedVideo.teluguExplanation);
    setEditTags(selectedVideo.tags);
    setEditPlaylistId(selectedVideo.playlistId);
    setEditPlaylistTitle(selectedVideo.playlistTitle);
    setEditMadeForKids(selectedVideo.madeForKids);
    setEditDate(selectedVideo.scheduledDate);
    setEditTime(selectedVideo.scheduledTime);
    setEditTimezone(selectedVideo.timezone || settings.timezone);
    setInspectorError(null);
    setInspectorSuccess(null);
  }, [selectedVideo, settings.timezone]);

  const filteredVideos = useMemo(() => {
    return videos.filter((v) => {
      if (filter === 'upcoming') {
        if (!['READY TO UPLOAD', 'UPLOADING', 'SCHEDULED'].includes(v.status)) return false;
      } else if (filter === 'review') {
        if (!['DRAFT', 'ANALYZING', 'METADATA READY'].includes(v.status)) return false;
      } else if (filter === 'published') {
        if (v.status !== 'PUBLISHED') return false;
      } else if (filter === 'failed') {
        if (v.status !== 'FAILED') return false;
      }

      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${v.originalFilename} ${v.title} ${v.sarga}.${v.shloka} ${v.playlistTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [videos, filter, search]);

  const editTagValidation = useMemo(() => validateYouTubeTags(editTags), [editTags]);
  const hasWaitingUpload = videos.some((v) => v.status === 'READY TO UPLOAD');

  const handleSaveInspector = async () => {
    if (!selectedVideo) return;
    if (!editTagValidation.valid) {
      setInspectorError(editTagValidation.errors.join(' '));
      return;
    }
    setSavingEdit(true);
    setInspectorError(null);
    setInspectorSuccess(null);
    try {
      await updateQueueVideo(selectedVideo.id, {
        sarga: editSarga,
        shloka: editShloka,
        title: editTitle,
        description: editDescription,
        teluguMeaning: editTeluguMeaning,
        teluguExplanation: editTeluguExplanation,
        tags: editTagValidation.tags,
        playlistId: editPlaylistId,
        playlistTitle: editPlaylistTitle,
        madeForKids: editMadeForKids,
        scheduledDate: editDate,
        scheduledTime: editTime,
        timezone: editTimezone,
      });
      await onRefresh();
      setInspectorSuccess('Saved video metadata and schedule.');
    } catch (err) {
      setInspectorError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReExtractVerse = async () => {
    if (!selectedVideo) return;
    setReanalyzing(true);
    setInspectorError(null);
    setInspectorSuccess(null);
    try {
      await analyzeQueueVideo(selectedVideo.id, {
        sarga: editSarga,
        shloka: editShloka,
      });
      await onRefresh();
      setInspectorSuccess(`Re-extracted IIT Kanpur verse ${editSarga}.${editShloka} and updated Telugu metadata.`);
    } catch (err) {
      setInspectorError(err instanceof Error ? err.message : 'Re-extraction failed');
    } finally {
      setReanalyzing(false);
    }
  };

  const handleRegenerateDescription = () => {
    if (!selectedVideo) return;
    const regenerated = formatYouTubeDescription(settings.descriptionTemplate, {
      sarga: editSarga,
      shloka: editShloka,
      sanskritShloka: selectedVideo.sanskritShloka,
      teluguMeaning: editTeluguMeaning,
      teluguExplanation: editTeluguExplanation,
      sourceUrl: buildIitkSourceUrl(
        selectedVideo.kanda,
        editSarga,
        editShloka,
        settings.sourceBaseUrl
      ),
    });
    setEditDescription(regenerated);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-['Outfit'] text-xl font-semibold text-slate-50">
            Publishing Queue
          </h1>
          <p className="text-xs text-slate-400">
            Review metadata, reschedule, monitor upload progress, and retry safely without changing verse numbering.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 self-start whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh Queue</span>
        </button>
      </div>

      {!youtubeConnected && hasWaitingUpload && (
        <div className="flex flex-col gap-2 rounded-xl border border-purple-500/40 bg-purple-950/25 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <span className="text-purple-200">
            Videos marked &quot;READY TO UPLOAD&quot; are waiting for YouTube Channel authorization. Connect your YouTube account to start uploading immediately.
          </span>
          <button
            type="button"
            disabled={connectingYouTube}
            onClick={onConnectYouTube}
            className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 font-semibold text-white hover:bg-purple-500 whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            {connectingYouTube ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Youtube className="h-3.5 w-3.5" />
            )}
            <span>{connectingYouTube ? 'Connecting...' : 'Connect YouTube Now'}</span>
          </button>
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#111827] p-1">
          {(
            [
              { id: 'all', label: `All (${videos.length})` },
              {
                id: 'review',
                label: `Needs Review (${videos.filter((v) => ['DRAFT', 'ANALYZING', 'METADATA READY'].includes(v.status)).length})`,
              },
              {
                id: 'upcoming',
                label: `Upcoming (${videos.filter((v) => ['READY TO UPLOAD', 'UPLOADING', 'SCHEDULED'].includes(v.status)).length})`,
              },
              {
                id: 'published',
                label: `Published (${videos.filter((v) => v.status === 'PUBLISHED').length})`,
              },
              {
                id: 'failed',
                label: `Failed (${videos.filter((v) => v.status === 'FAILED').length})`,
              },
            ] as Array<{ id: QueueFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-purple-600 text-white'
                  : 'text-slate-300 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type="search"
          aria-label="Search publishing queue"
          placeholder="Search filename, title, or Sarga.Shloka..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-lg border border-slate-800 bg-[#111827] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-purple-500 focus:outline-none sm:w-72"
        />
      </div>

      {/* Zero-horizontal-scroll Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#111827]">
        <div className="overflow-x-auto lg:overflow-x-visible">
          <table className="w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/60 text-slate-400">
                <th className="w-[80px] px-3 py-2.5 font-medium whitespace-nowrap">Verse</th>
                <th className="px-3 py-2.5 font-medium">Video & Title</th>
                <th className="hidden xl:table-cell w-[124px] px-3 py-2.5 font-medium whitespace-nowrap">Playlist</th>
                <th className="w-[120px] px-3 py-2.5 font-medium whitespace-nowrap">Scheduled</th>
                <th className="w-[82px] px-3 py-2.5 font-medium whitespace-nowrap">Progress</th>
                <th className="w-[122px] px-3 py-2.5 font-medium whitespace-nowrap">Status</th>
                <th className="w-[224px] px-3 py-2.5 text-right font-medium whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredVideos.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                    No queue items match this filter.
                  </td>
                </tr>
              ) : (
                filteredVideos.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-900/40">
                    <td className="px-3 py-3 font-mono font-semibold text-purple-300 tabular-nums whitespace-nowrap">
                      S{item.sarga} · Sh{item.shloka}
                    </td>
                    <td className="px-3 py-3 min-w-0">
                      <div className="truncate font-medium text-slate-100" title={item.title || item.originalFilename}>
                        {item.title || item.originalFilename}
                      </div>
                      <div className="truncate text-slate-400" title={item.originalFilename}>
                        {item.originalFilename}
                      </div>
                      {item.lastError && (
                        <div className="mt-0.5 flex items-center gap-2">
                          <span className="truncate text-rose-400" title={item.lastError}>
                            {item.lastError}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="hidden xl:table-cell px-3 py-3 text-slate-300">
                      <div className="truncate">{item.playlistTitle || settings.defaultPlaylistTitle}</div>
                      {item.playlistVerified && (
                        <div className="text-[11px] text-emerald-400">Verified</div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      <div>{item.scheduledDate || '—'}</div>
                      <div className="truncate text-[11px] text-slate-500">
                        {item.scheduledTime} {item.timezone}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full ${
                              item.status === 'FAILED' ? 'bg-rose-500' : 'bg-purple-600'
                            }`}
                            style={{ width: `${item.uploadProgress}%` }}
                          />
                        </div>
                        <span className="font-mono tabular-nums text-slate-300">
                          {item.uploadProgress}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className={`truncate font-medium ${STATUS_TEXT_COLOR[item.status]}`}>
                        {item.status}
                      </div>
                      {item.youtubeUrl && (
                        <a
                          href={item.youtubeUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-slate-300 hover:text-purple-300"
                        >
                          <Youtube className="h-3 w-3 text-rose-400" />
                          <span>YouTube</span>
                        </a>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {item.status === 'READY TO UPLOAD' && !youtubeConnected && (
                          <button
                            type="button"
                            disabled={connectingYouTube}
                            onClick={onConnectYouTube}
                            aria-label={`Connect YouTube to upload Sarga ${item.sarga} Shloka ${item.shloka}`}
                            className="inline-flex items-center gap-1 rounded-md bg-rose-500/20 border border-rose-500/40 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/30"
                          >
                            <Youtube className="h-3 w-3" />
                            <span>Connect</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onSelectVideoId(item.id)}
                          aria-label={`Review and edit Sarga ${item.sarga} Shloka ${item.shloka}`}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 hover:border-purple-500/50 hover:text-purple-300"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Inspect</span>
                        </button>

                        {item.status === 'METADATA READY' && (
                          <button
                            type="button"
                            onClick={() => void onApproveUpload(item.id)}
                            aria-label={`Approve upload for Sarga ${item.sarga} Shloka ${item.shloka}`}
                            className="inline-flex items-center gap-1 rounded-md bg-purple-600 px-2 py-1 font-semibold text-white hover:bg-purple-500"
                          >
                            <Upload className="h-3 w-3" />
                            <span>Approve</span>
                          </button>
                        )}

                        {item.status === 'FAILED' && (
                          <button
                            type="button"
                            onClick={() => void onRetryVideo(item.id)}
                            aria-label={`Retry Sarga ${item.sarga} Shloka ${item.shloka}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-slate-200 hover:bg-slate-800"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>Retry</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void onDeleteVideo(item.id)}
                          title="Delete from queue"
                          aria-label={`Delete Sarga ${item.sarga} Shloka ${item.shloka}`}
                          className="rounded-md border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review & Edit Inspector Drawer */}
      {selectedVideo && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect Sarga ${selectedVideo.sarga} Shloka ${selectedVideo.shloka}`}
        >
          <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-[#0E131D]">
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <div>
                <h2 className="font-['Outfit'] text-lg font-semibold text-slate-100">
                  Review & Edit Episode ({selectedVideo.kanda}.{selectedVideo.sarga}.{selectedVideo.shloka})
                </h2>
                <p className="text-xs text-slate-400">
                  {selectedVideo.originalFilename} · Status: {selectedVideo.status}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectVideoId(null)}
                aria-label="Close inspector"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
              {inspectorError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-rose-300">
                  {inspectorError}
                </div>
              )}
              {inspectorSuccess && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3 text-emerald-300">
                  {inspectorSuccess}
                </div>
              )}

              {/* Numbering Correction + Re-extract */}
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-200">Verse Numbering & IITK Source</span>
                  <a
                    href={buildIitkSourceUrl(
                      selectedVideo.kanda,
                      editSarga,
                      editShloka,
                      settings.sourceBaseUrl
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-purple-400 hover:underline"
                  >
                    <span>Open IIT Kanpur Page</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="insp-sarga" className="block text-slate-400">
                      Sarga
                    </label>
                    <input
                      id="insp-sarga"
                      type="number"
                      min={1}
                      value={editSarga}
                      onChange={(e) => setEditSarga(Math.max(1, Number(e.target.value) || 1))}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="insp-shloka" className="block text-slate-400">
                      Shloka
                    </label>
                    <input
                      id="insp-shloka"
                      type="number"
                      min={1}
                      value={editShloka}
                      onChange={(e) => setEditShloka(Math.max(1, Number(e.target.value) || 1))}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={reanalyzing}
                      onClick={() => void handleReExtractVerse()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 font-medium text-purple-300 hover:bg-purple-500/25 disabled:opacity-50"
                    >
                      {reanalyzing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>Re-extract</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Sanskrit & Telugu Fields */}
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 space-y-3">
                <div>
                  <div className="text-slate-400">Original Sanskrit Shloka (Preserved from IITK)</div>
                  <div className="mt-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3 whitespace-pre-wrap font-['Noto_Sans_Devanagari'] text-sm text-purple-200">
                    {selectedVideo.sanskritShloka || 'Not extracted yet'}
                  </div>
                </div>

                <div>
                  <label htmlFor="insp-telugu-meaning" className="block text-slate-400">
                    Telugu Meaning (తెలుగు భావం)
                  </label>
                  <textarea
                    id="insp-telugu-meaning"
                    rows={3}
                    value={editTeluguMeaning}
                    onChange={(e) => setEditTeluguMeaning(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 font-['Noto_Sans_Telugu'] text-sm text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="insp-telugu-explanation" className="block text-slate-400">
                    Telugu Explanation (వివరణ)
                  </label>
                  <textarea
                    id="insp-telugu-explanation"
                    rows={3}
                    value={editTeluguExplanation}
                    onChange={(e) => setEditTeluguExplanation(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 font-['Noto_Sans_Telugu'] text-sm text-slate-100"
                  />
                </div>
              </div>

              {/* YouTube Title & Description */}
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 space-y-3">
                <div>
                  <div className="flex justify-between text-slate-400">
                    <label htmlFor="insp-title">YouTube Title</label>
                    <span className="font-mono tabular-nums">{editTitle.length} / 100</span>
                  </div>
                  <input
                    id="insp-title"
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-slate-400">
                    <label htmlFor="insp-description">YouTube Description</label>
                    <button
                      type="button"
                      onClick={handleRegenerateDescription}
                      className="text-purple-400 hover:underline"
                    >
                      Rebuild from permanent template
                    </button>
                  </div>
                  <textarea
                    id="insp-description"
                    rows={6}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs leading-relaxed text-slate-100"
                  />
                </div>
              </div>

              {/* Tags, Playlist, Audience & Reschedule */}
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 space-y-4">
                <div>
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-200">Tags ({editTags.length})</span>
                    <span
                      className={`font-mono tabular-nums ${
                        editTagValidation.valid ? 'text-slate-300' : 'text-rose-400'
                      }`}
                    >
                      {editTagValidation.youtubeApiLength} / 500 chars
                    </span>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      aria-label="Add tag in inspector"
                      value={editNewTag}
                      onChange={(e) => setEditNewTag(e.target.value)}
                      placeholder="Add tag..."
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (editNewTag.trim() && !editTags.includes(editNewTag.trim())) {
                          setEditTags([...editTags, editNewTag.trim()]);
                          setEditNewTag('');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {editTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setEditTags(editTags.filter((t) => t !== tag))}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200 hover:border-rose-500/50 hover:text-rose-300"
                      >
                        <span>{tag}</span>
                        <X className="h-3 w-3" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="insp-date" className="block text-slate-400">
                      Scheduled Date
                    </label>
                    <input
                      id="insp-date"
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="insp-time" className="block text-slate-400">
                      Scheduled Time
                    </label>
                    <input
                      id="insp-time"
                      type="time"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="insp-tz" className="block text-slate-400">
                      Timezone
                    </label>
                    <input
                      id="insp-tz"
                      type="text"
                      value={editTimezone}
                      onChange={(e) => setEditTimezone(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="insp-playlist" className="block text-slate-400">
                      Playlist
                    </label>
                    {playlists.length > 0 ? (
                      <select
                        id="insp-playlist"
                        value={editPlaylistId}
                        onChange={(e) => {
                          const pl = playlists.find((p) => p.id === e.target.value);
                          setEditPlaylistId(e.target.value);
                          if (pl) setEditPlaylistTitle(pl.title);
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                      >
                        <option value="">{editPlaylistTitle}</option>
                        {playlists.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="insp-playlist"
                        type="text"
                        value={editPlaylistTitle}
                        onChange={(e) => setEditPlaylistTitle(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                      />
                    )}
                  </div>

                  <div>
                    <span className="block text-slate-400">Audience</span>
                    <label className="mt-2 flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editMadeForKids}
                        onChange={(e) => setEditMadeForKids(e.target.checked)}
                        className="accent-purple-500"
                      />
                      <span>Made for kids (leave unchecked for &quot;Not made for kids&quot;)</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Execution History */}
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 space-y-2">
                <div className="font-medium text-slate-200">Pipeline Log</div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {logs
                    .filter((l) => l.videoId === selectedVideo.id)
                    .map((l) => (
                      <div key={l.id} className="flex items-start justify-between gap-2 text-[11px]">
                        <span className={l.status === 'error' ? 'text-rose-400' : 'text-slate-300'}>
                          [{l.step}] {l.message}
                        </span>
                        <span className="font-mono text-slate-500 shrink-0">
                          {new Date(l.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-6 py-4 bg-[#0B0F17]">
              <button
                type="button"
                disabled={savingEdit || !editTagValidation.valid}
                onClick={() => void handleSaveInspector()}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>

              <div className="flex items-center gap-2">
                {settings.requirePublishApproval &&
                  selectedVideo.youtubeVideoId &&
                  !selectedVideo.approvedForPublish && (
                    <button
                      type="button"
                      onClick={() => void onApprovePublish(selectedVideo.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve Public Schedule</span>
                    </button>
                  )}

                {!selectedVideo.approvedForUpload && (
                  <button
                    type="button"
                    onClick={() => void onApproveUpload(selectedVideo.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Approve & Queue YouTube Upload</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
