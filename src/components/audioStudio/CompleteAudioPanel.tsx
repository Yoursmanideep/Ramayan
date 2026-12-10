import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Captions,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FileJson,
  Film,
  Headphones,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioGenerationStage,
  AudioSettings,
  CompleteAudioResult,
  ExtractedSargaSource,
  SubtitleCue,
  SubtitleCueIssueCode,
} from '../../types/ramayana';
import { getKandaById } from '../../utils/ramayanaVerification';
import {
  buildAlignmentReportFilename,
  buildMuxedVideoFilename,
  buildVttFilename,
  buildZipBundleFilename,
  formatSrtTimestamp,
  serializeVtt,
} from '../../utils/subtitleUtils';
import { ProgressPanel } from './ProgressPanel';

interface CompleteAudioPanelProps {
  source: ExtractedSargaSource | null;
  script: string;
  audioSettings: AudioSettings;
  onAudioSettingsChange: (next: AudioSettings) => void;
  isGeneratingAudio: boolean;
  audioStage: AudioGenerationStage;
  audioDetail: string;
  audioError: string | null;
  completeAudio: CompleteAudioResult | null;
  onGenerateCompleteAudio: () => void;
  isVerifyingSync?: boolean;
  onReverifySync?: () => void;
  onUploadToDrive?: () => void;
  isUploadingToDrive?: boolean;
}

type CueFilterMode = 'all' | 'issues' | 'aligned';

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSignedOffset(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '0ms';
  const rounded = Math.round(ms);
  return rounded > 0 ? `+${rounded}ms` : `${rounded}ms`;
}

const ISSUE_LABELS: Record<SubtitleCueIssueCode, string> = {
  starts_too_early: 'Starts Too Early',
  starts_too_late: 'Starts Too Late',
  ends_too_early: 'Ends Too Early',
  ends_too_late: 'Ends Too Late',
  covers_long_silence: 'Covers Long Silence',
  missing_spoken_words: 'Missing Spoken Words',
  transcript_mismatch: 'Transcript Mismatch',
  duplicate_subtitle: 'Duplicate Subtitle',
  out_of_order: 'Out of Order',
  overlapping_cue: 'Overlapping Cue',
  low_alignment_confidence: 'Low Confidence',
};

function getSyncBadge(cue: SubtitleCue): {
  label: string;
  className: string;
} {
  const status = cue.syncStatus ?? (cue.requiresReview ? 'low_confidence' : 'aligned');
  if (status === 'aligned') {
    return {
      label: 'Aligned',
      className: 'border-[#8FB573]/40 bg-[#1B2417] text-[#8FB573]',
    };
  }
  if (status === 'timing_mismatch') {
    return {
      label: 'Timing Mismatch',
      className: 'border-[#C95A49]/50 bg-[#281614] text-[#F29C8E]',
    };
  }
  if (status === 'transcript_mismatch') {
    return {
      label: 'Transcript Mismatch',
      className: 'border-purple-500/50 bg-[#282014] text-purple-300',
    };
  }
  if (status === 'missing_speech') {
    return {
      label: 'Missing Speech',
      className: 'border-[#C95A49]/60 bg-[#2C1513] text-[#F29C8E]',
    };
  }
  return {
    label: 'Needs Review',
    className: 'border-purple-500/45 bg-[#241D15] text-purple-300',
  };
}

export const CompleteAudioPanel: React.FC<CompleteAudioPanelProps> = ({
  source,
  script,
  audioSettings,
  onAudioSettingsChange,
  isGeneratingAudio,
  audioStage,
  audioDetail,
  audioError,
  completeAudio,
  onGenerateCompleteAudio,
  isVerifyingSync = false,
  onReverifySync,
  onUploadToDrive,
  isUploadingToDrive = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const segmentStopSecRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playingSegmentKey, setPlayingSegmentKey] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);

  const [wavPreparing, setWavPreparing] = useState(false);
  const [exportingAction, setExportingAction] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [previewSource, setPreviewSource] = useState<'mp3' | 'wav'>('mp3');
  const [subtitleSearch, setSubtitleSearch] = useState('');
  const [cueFilter, setCueFilter] = useState<CueFilterMode>('all');
  const [showConsistencyChecks, setShowConsistencyChecks] = useState(false);

  const activeKandaNum = source?.kandaNumber ?? completeAudio?.kandaNumber ?? 1;
  const activeSargaNum = source?.sargaNumber ?? completeAudio?.sargaNumber ?? 1;
  const kandaEnglish =
    source?.kandaNameEnglish ??
    completeAudio?.kandaNameEnglish ??
    getKandaById(activeKandaNum).english;

  // Reset player state when completeAudio changes
  useEffect(() => {
    segmentStopSecRef.current = null;
    setPlayingSegmentKey(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(completeAudio?.durationSeconds ?? 0);
    setPlaybackRate(1.0);
    setPreviewSource('mp3');
    setExportError(null);
    if (audioRef.current) {
      audioRef.current.playbackRate = 1.0;
    }
  }, [completeAudio?.audioId, completeAudio?.durationSeconds]);

  const cues = completeAudio?.subtitles ?? [];
  const validation = completeAudio?.subtitleValidation;

  const alignedCount =
    validation?.alignedCuesCount ??
    cues.filter((c) => (c.syncStatus ?? 'aligned') === 'aligned' && !c.requiresReview).length;
  const issueCount =
    validation?.failedAlignmentCuesCount ?? cues.length - alignedCount;
  const toleranceMs = validation?.timingToleranceMs ?? 250;

  // Live active subtitle synchronized to current playback position
  const activeCue = useMemo(() => {
    if (cues.length === 0) return null;
    const ms = Math.round(currentTime * 1000);
    return cues.find((c) => ms >= c.startMs && ms <= c.endMs) ?? null;
  }, [cues, currentTime]);

  const filteredCues = useMemo(() => {
    return cues.filter((c) => {
      const hasIssue =
        Boolean(c.requiresReview) ||
        (c.syncStatus !== undefined && c.syncStatus !== 'aligned') ||
        (c.issues?.length ?? 0) > 0;
      if (cueFilter === 'issues' && !hasIssue) return false;
      if (cueFilter === 'aligned' && hasIssue) return false;

      if (!subtitleSearch.trim()) return true;
      const q = subtitleSearch.toLowerCase();
      return (
        c.text.toLowerCase().includes(q) ||
        (c.recognizedAudioText ?? '').toLowerCase().includes(q) ||
        (c.sectionMetadata?.shlokaRef ?? '').toLowerCase().includes(q) ||
        (c.sectionMetadata?.sectionLabel ?? '').toLowerCase().includes(q) ||
        c.startTimecode.includes(q) ||
        String(c.index) === q.trim()
      );
    });
  }, [cues, cueFilter, subtitleSearch]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    segmentStopSecRef.current = null;
    setPlayingSegmentKey(null);
    if (el.paused) {
      await el.play();
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    segmentStopSecRef.current = null;
    setPlayingSegmentKey(null);
    if (audioRef.current && Number.isFinite(val)) {
      audioRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  const handlePlaySegment = async (
    segmentKey: string,
    startMs: number,
    endMs: number
  ) => {
    const el = audioRef.current;
    if (!el) return;

    if (playingSegmentKey === segmentKey && !el.paused) {
      el.pause();
      segmentStopSecRef.current = null;
      setPlayingSegmentKey(null);
      setIsPlaying(false);
      return;
    }

    const startSec = Math.max(0, startMs / 1000);
    const endSec = Math.max(startSec + 0.15, endMs / 1000);
    segmentStopSecRef.current = endSec;
    setPlayingSegmentKey(segmentKey);
    el.currentTime = startSec;
    setCurrentTime(startSec);
    await el.play().catch(() => {});
  };

  const handlePlaybackRateChange = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    if (audioRef.current) {
      audioRef.current.volume = val;
      audioRef.current.muted = val === 0;
    }
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (audioRef.current) {
      audioRef.current.muted = nextMuted;
    }
  };

  const handleJumpAndPlay = async (targetSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    segmentStopSecRef.current = null;
    setPlayingSegmentKey(null);
    const totalDur = duration || completeAudio?.durationSeconds || 0;
    const clamped = Math.max(0, Math.min(Math.max(0, totalDur - 0.5), targetSec));
    el.currentTime = clamped;
    setCurrentTime(clamped);
    await el.play().catch(() => {});
  };

  const handleReplayActiveCue = async () => {
    if (cues.length === 0) return;
    const ms = Math.round(currentTime * 1000);
    const target =
      activeCue ??
      cues.find((c) => c.startMs >= ms) ??
      cues[cues.length - 1];
    if (!target) return;
    await handlePlaySegment(`cue-${target.index}`, target.startMs, target.endMs);
  };

  const handleSwitchPreviewSource = (nextSource: 'mp3' | 'wav') => {
    if (nextSource === previewSource) return;
    const el = audioRef.current;
    const resumeAt = el ? el.currentTime : currentTime;
    const wasPlaying = el ? !el.paused : false;
    setPreviewSource(nextSource);
    setTimeout(() => {
      const nextEl = audioRef.current;
      if (!nextEl) return;
      const restore = () => {
        nextEl.currentTime = resumeAt;
        nextEl.playbackRate = playbackRate;
        if (wasPlaying) {
          void nextEl.play().catch(() => {});
        }
      };
      if (nextEl.readyState >= 1) {
        restore();
      } else {
        nextEl.addEventListener('loadedmetadata', restore, { once: true });
      }
    }, 30);
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadSrt = () => {
    if (!completeAudio) return;
    if (completeAudio.srtContent) {
      triggerBlobDownload(
        new Blob([completeAudio.srtContent], { type: 'text/plain;charset=utf-8' }),
        completeAudio.srtFilename
      );
      return;
    }
    const a = document.createElement('a');
    a.href = `${completeAudio.srtUrl}?download=1&name=${encodeURIComponent(
      completeAudio.srtFilename
    )}`;
    a.download = completeAudio.srtFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadVtt = () => {
    if (!completeAudio) return;
    const vttFilename =
      completeAudio.vttFilename ||
      buildVttFilename(completeAudio.kandaNumber, completeAudio.sargaNumber);
    const vttText = completeAudio.vttContent || serializeVtt(cues);
    triggerBlobDownload(
      new Blob([vttText], { type: 'text/vtt;charset=utf-8' }),
      vttFilename
    );
  };

  const handleDownloadAlignmentReport = () => {
    if (!completeAudio) return;
    const reportFilename =
      completeAudio.reportFilename ||
      buildAlignmentReportFilename(
        completeAudio.kandaNumber,
        completeAudio.sargaNumber
      );
    const payload = {
      audioId: completeAudio.audioId,
      kandaNumber: completeAudio.kandaNumber,
      kandaNameEnglish: completeAudio.kandaNameEnglish,
      sargaNumber: completeAudio.sargaNumber,
      sargaTitle: completeAudio.sargaTitle,
      durationSeconds: completeAudio.durationSeconds,
      spokenScript: completeAudio.spokenScript,
      validation: completeAudio.subtitleValidation,
      chunkTimeline: completeAudio.chunkTimeline,
      cues: completeAudio.subtitles,
    };
    triggerBlobDownload(
      new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      }),
      reportFilename
    );
  };

  const handleDownloadServerFile = async (
    actionKey: string,
    endpointUrl: string,
    downloadFilename: string,
    errorFallback: string
  ) => {
    if (!completeAudio || exportingAction) return;
    setExportingAction(actionKey);
    setExportError(null);
    try {
      const separator = endpointUrl.includes('?') ? '&' : '?';
      const targetUrl = `${endpointUrl}${separator}name=${encodeURIComponent(
        downloadFilename
      )}`;
      const res = await fetch(targetUrl);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || errorFallback);
      }
      const blob = await res.blob();
      triggerBlobDownload(blob, downloadFilename);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : errorFallback);
    } finally {
      setExportingAction(null);
    }
  };

  const handleDownloadMasterWav = async () => {
    if (!completeAudio || wavPreparing) return;
    setWavPreparing(true);
    setExportError(null);
    try {
      const targetUrl = `${completeAudio.wavUrl}?name=${encodeURIComponent(
        completeAudio.wavFilename
      )}`;
      const res = await fetch(targetUrl);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Could not retrieve Master WAV.');
      }
      const blob = await res.blob();
      triggerBlobDownload(blob, completeAudio.wavFilename);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Master WAV export failed.'
      );
    } finally {
      setWavPreparing(false);
    }
  };

  const verificationStatus =
    validation?.verificationStatus ??
    (validation?.allPassed
      ? 'verified'
      : validation?.confidence === 'medium'
      ? 'review_required'
      : 'failed');

  return (
    <section
      id="complete-audio-studio"
      aria-labelledby="complete-audio-heading"
      className="scroll-mt-24 rounded-xl border border-purple-500/25 bg-[#0C0C12] p-4 sm:p-6 md:p-8 space-y-6"
    >
      <div className="flex flex-col gap-3 pb-5 border-b border-purple-500/15 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <Headphones className="h-5 w-5 text-purple-400" />
            <h2
              id="complete-audio-heading"
              className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
            >
              Complete Telugu Voice-over
            </h2>
          </div>
          <p className="mt-1 text-sm text-[#9E9EB8]">
            Generates one continuous MP3 audio track and MP3-verified Telugu SRT subtitles for {kandaEnglish} Sarga {activeSargaNum}, with optional uncompressed Master WAV export.
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerateCompleteAudio}
          disabled={isGeneratingAudio || !script.trim()}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-purple-600 px-5 py-3 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isGeneratingAudio ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Headphones className="h-4 w-4" />
          )}
          <span>
            {isGeneratingAudio
              ? 'Generating Complete Audio...'
              : completeAudio
              ? 'Regenerate Complete Audio'
              : 'Generate Complete Audio'}
          </span>
        </button>
      </div>

      {/* Audio Settings Panel */}
      <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-4 md:p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-purple-300 mb-3.5">
          Audio Settings
        </h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label
              htmlFor="audio-voice-select"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Voice
            </label>
            <select
              id="audio-voice-select"
              value={audioSettings.voiceName}
              disabled={isGeneratingAudio}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  voiceName: e.target.value as AudioSettings['voiceName'],
                })
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="Kore">Kore (Natural Telugu · Clear)</option>
              <option value="Charon">Charon (Deep &amp; Resonant)</option>
              <option value="Puck">Puck (Conversational)</option>
              <option value="Fenrir">Fenrir (Strong &amp; Steady)</option>
              <option value="Zephyr">Zephyr (Calm &amp; Gentle)</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="audio-language-display"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Language
            </label>
            <input
              id="audio-language-display"
              type="text"
              readOnly
              value="Telugu (Natural Narration)"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D]/70 px-3 py-2 text-xs text-[#B4B4D0] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="audio-speed-range"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Speed ({audioSettings.speakingRate.toFixed(2)}x)
            </label>
            <input
              id="audio-speed-range"
              type="range"
              min={0.85}
              max={1.15}
              step={0.05}
              disabled={isGeneratingAudio}
              value={audioSettings.speakingRate}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  speakingRate: Number(e.target.value),
                })
              }
              className="mt-2 w-full accent-purple-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] font-mono-tabular text-[#8888A4]">
              <span>0.85x</span>
              <span>1.00x</span>
              <span>1.15x</span>
            </div>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="audio-format-display"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Audio Format
            </label>
            <input
              id="audio-format-display"
              type="text"
              readOnly
              value="MP3 + Synchronized SRT + Master WAV"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D]/70 px-3 py-2 text-xs text-[#B4B4D0] focus:outline-none"
            />
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="audio-quality-select"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Quality
            </label>
            <select
              id="audio-quality-select"
              value={audioSettings.quality}
              disabled={isGeneratingAudio}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  quality: e.target.value as AudioSettings['quality'],
                })
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="high">High Quality (192 kbps MP3)</option>
              <option value="standard">Standard Quality (128 kbps MP3)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Live Audio + Subtitle Progress */}
      {isGeneratingAudio && (
        <ProgressPanel
          mode="audio"
          audioStage={audioStage}
          detailMessage={audioDetail}
        />
      )}

      {/* Error State with Retry */}
      {audioError && !isGeneratingAudio && (
        <div
          role="alert"
          className="rounded-lg border border-[#C95A49]/50 bg-[#1E1412] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F29C8E]" />
            <div>
              <p className="text-sm font-medium text-[#FFFFFF]">
                Audio Generation Failed
              </p>
              <p className="mt-0.5 text-xs text-[#DFB8B1]">{audioError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGenerateCompleteAudio}
            className="inline-flex items-center gap-1.5 rounded-md border border-purple-500/45 bg-[#141420] px-3.5 py-2 text-xs font-semibold text-purple-300 hover:border-purple-500 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry Audio Generation</span>
          </button>
        </div>
      )}

      {/* SINGLE MAIN AUDIO PLAYER + THREE DELIVERABLE DOWNLOAD OPTIONS + AUDIO SYNC VERIFICATION */}
      {completeAudio && !isGeneratingAudio && (
        <div className="space-y-6">
          <div
            id="single-complete-audio-player"
            className="rounded-xl border border-[#8FB573]/35 bg-[#131712] p-4 sm:p-5 md:p-6 space-y-5"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#8FB573]" />
                <div>
                  <p className="text-sm font-semibold text-[#FFFFFF]">
                    Your complete audio and MP3-aligned subtitles are ready.
                  </p>
                  <p className="text-xs text-[#B4B4D0] font-mono-tabular">
                    {completeAudio.kandaNameEnglish} · Sarga {completeAudio.sargaNumber} ·{' '}
                    {formatTime(duration || completeAudio.durationSeconds)} ·{' '}
                    {formatFileSize(completeAudio.fileSizeBytes)} MP3 ·{' '}
                    {cues.length} SRT cues · Voice: {completeAudio.voiceName}
                  </p>
                </div>
              </div>
            </div>

            {/* Single continuous <audio> element for the entire Sarga (MP3 or Lossless Master WAV) */}
            <audio
              ref={audioRef}
              src={
                previewSource === 'wav'
                  ? `${completeAudio.wavUrl}?preview=1`
                  : completeAudio.mp3Url
              }
              preload="metadata"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setDuration(d);
              }}
              onTimeUpdate={(e) => {
                const nowSec = e.currentTarget.currentTime;
                setCurrentTime(nowSec);
                if (
                  segmentStopSecRef.current !== null &&
                  nowSec >= segmentStopSecRef.current
                ) {
                  e.currentTarget.pause();
                  segmentStopSecRef.current = null;
                  setPlayingSegmentKey(null);
                  setIsPlaying(false);
                }
              }}
              onEnded={() => {
                segmentStopSecRef.current = null;
                setPlayingSegmentKey(null);
                setIsPlaying(false);
              }}
              onPause={() => setIsPlaying(false)}
              onPlay={() => setIsPlaying(true)}
            />

            {/* Main Continuous Player Controls */}
            <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-4 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause complete audio' : 'Play complete audio'}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-purple-600 text-white hover:bg-purple-500 transition-colors shrink-0 cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 ml-0.5" />
                  )}
                </button>

                <div className="flex-1 space-y-1">
                  <input
                    type="range"
                    aria-label="Seek narration progress"
                    min={0}
                    max={duration || completeAudio.durationSeconds || 1}
                    step={0.1}
                    value={currentTime}
                    onChange={handleSeek}
                    className="w-full accent-purple-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs font-mono-tabular text-[#B4B4D0]">
                    <span>{formatTime(currentTime)}</span>
                    <span>{formatTime(duration || completeAudio.durationSeconds)}</span>
                  </div>
                </div>
              </div>

              {/* Quick Preview Verification Jumps (Start / Middle / End / Replay Cue) & Source Switch */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#8888A4] mr-1">Spot-Check:</span>
                  <button
                    type="button"
                    onClick={() => handleJumpAndPlay(0)}
                    className="rounded border border-[#1F1F2E] bg-[#0C0C12] px-2.5 py-1 text-[11px] font-medium text-[#D8D8EC] hover:border-purple-500 cursor-pointer"
                  >
                    Start (00:00)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleJumpAndPlay(
                        (duration || completeAudio.durationSeconds || 0) * 0.5
                      )
                    }
                    className="rounded border border-[#1F1F2E] bg-[#0C0C12] px-2.5 py-1 text-[11px] font-medium text-[#D8D8EC] hover:border-purple-500 cursor-pointer"
                  >
                    Middle (50%)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleJumpAndPlay(
                        (duration || completeAudio.durationSeconds || 0) * 0.85
                      )
                    }
                    className="rounded border border-[#1F1F2E] bg-[#0C0C12] px-2.5 py-1 text-[11px] font-medium text-[#D8D8EC] hover:border-purple-500 cursor-pointer"
                  >
                    End (85%)
                  </button>
                  {cues.length > 0 && (
                    <button
                      type="button"
                      onClick={handleReplayActiveCue}
                      className="inline-flex items-center gap-1 rounded border border-purple-500/40 bg-[#141420] px-2.5 py-1 text-[11px] font-medium text-purple-300 hover:border-purple-500 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Replay Active Cue</span>
                    </button>
                  )}
                </div>

                <div className="inline-flex items-center rounded-md border border-[#1F1F2E] bg-[#0C0C12] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleSwitchPreviewSource('mp3')}
                    className={`rounded px-2.5 py-1 cursor-pointer transition-colors ${
                      previewSource === 'mp3'
                        ? 'bg-[#1F1F2E] text-purple-300 font-semibold'
                        : 'text-[#8888A4] hover:text-[#F5F5FA]'
                    }`}
                  >
                    MP3 Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchPreviewSource('wav')}
                    className={`rounded px-2.5 py-1 cursor-pointer transition-colors ${
                      previewSource === 'wav'
                        ? 'bg-[#1F1F2E] text-purple-300 font-semibold'
                        : 'text-[#8888A4] hover:text-[#F5F5FA]'
                    }`}
                  >
                    Master WAV
                  </button>
                </div>
              </div>

              {/* Live Synchronized Subtitle Caption Box + Section Metadata Overlay */}
              {cues.length > 0 && (
                <div
                  aria-live="off"
                  data-testid="live-subtitle-overlay"
                  className="rounded-md border border-[#1F1F2E]/80 bg-[#0C0C12] px-4 py-3 text-center min-h-[70px] flex flex-col justify-center gap-1.5"
                >
                  {activeCue ? (
                    <>
                      {activeCue.sectionMetadata && (
                        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-mono-tabular text-purple-300">
                          <span>
                            {[
                              activeCue.sectionMetadata.kandaName,
                              activeCue.sectionMetadata.sargaNumber
                                ? `Sarga ${activeCue.sectionMetadata.sargaNumber}`
                                : null,
                              activeCue.sectionMetadata.shlokaRef
                                ? `Shloka ${activeCue.sectionMetadata.shlokaRef}`
                                : null,
                              activeCue.sectionMetadata.sectionLabel,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      )}
                      <p className="font-telugu text-sm md:text-base text-[#FFFFFF] leading-relaxed whitespace-pre-line">
                        {activeCue.text}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-[#6C6C8A]">
                      Press Play, use Spot-Check jumps above, or click any subtitle segment below to verify live audio synchronization.
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1F1F2E]/70">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[#8888A4]">Playback Speed:</span>
                  <div className="inline-flex rounded-md border border-[#1F1F2E] bg-[#0C0C12] p-0.5">
                    {[0.85, 1.0, 1.15, 1.25].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => handlePlaybackRateChange(rate)}
                        className={`rounded px-2.5 py-1 text-xs font-mono-tabular cursor-pointer transition-colors ${
                          Math.abs(playbackRate - rate) < 0.01
                            ? 'bg-[#1F1F2E] text-purple-300 font-semibold'
                            : 'text-[#8888A4] hover:text-[#F5F5FA]'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    className="text-[#B4B4D0] hover:text-purple-300 cursor-pointer"
                  >
                    {isMuted ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={handleVolumeChange}
                    className="w-24 accent-purple-500 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            {/* Complete Deliverable Download Center */}
            <div className="space-y-3 pt-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-purple-300">
                Download Complete Package &amp; Synchronized Subtitles
              </p>

              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                <a
                  href={`${completeAudio.mp3Url}?download=1&name=${encodeURIComponent(
                    completeAudio.mp3Filename
                  )}`}
                  download={completeAudio.mp3Filename}
                  className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-purple-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  <span>Master MP3</span>
                </a>

                <button
                  type="button"
                  onClick={handleDownloadMasterWav}
                  disabled={wavPreparing}
                  className="inline-flex items-center gap-2 rounded-lg border border-purple-500/50 bg-[#141420] px-4 py-2.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {wavPreparing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-purple-400" />
                  )}
                  <span>
                    {wavPreparing ? 'Preparing Master WAV...' : 'Master WAV (Lossless)'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  disabled={cues.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#0C0C12] px-3.5 py-2.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Captions className="h-3.5 w-3.5" />
                  <span>Subtitles (SRT)</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadVtt}
                  disabled={cues.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#0C0C12] px-3.5 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Captions className="h-3.5 w-3.5 text-purple-400" />
                  <span>WebVTT (.vtt)</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadAlignmentReport}
                  disabled={!validation}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#0C0C12] px-3.5 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileJson className="h-3.5 w-3.5 text-purple-400" />
                  <span>Alignment Report (.json)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleDownloadServerFile(
                      'zip',
                      completeAudio.zipUrl || `/api/audio-studio/audio/bundle/${completeAudio.audioId}`,
                      completeAudio.zipFilename ||
                        buildZipBundleFilename(
                          completeAudio.kandaNumber,
                          completeAudio.sargaNumber
                        ),
                      'Failed to build ZIP bundle.'
                    )
                  }
                  disabled={Boolean(exportingAction)}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#8FB573]/50 bg-[#172014] px-4 py-2.5 text-xs font-semibold text-[#B9DF9C] hover:border-[#8FB573] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {exportingAction === 'zip' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {exportingAction === 'zip' ? 'Packaging ZIP...' : 'Download All (.zip)'}
                  </span>
                </button>

                {onUploadToDrive && (
                  <button
                    type="button"
                    onClick={onUploadToDrive}
                    disabled={isUploadingToDrive || Boolean(exportingAction) || cues.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/60 bg-[#141420] px-4 py-2.5 text-xs font-bold text-purple-300 hover:border-purple-500 hover:bg-[#1B1B2B] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isUploadingToDrive ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
                    ) : (
                      <CloudUpload className="h-3.5 w-3.5 text-purple-400" />
                    )}
                    <span>
                      {isUploadingToDrive
                        ? 'Uploading to Drive...'
                        : 'Upload SRT & Audio to Drive'}
                    </span>
                  </button>
                )}
              </div>

              {completeAudio.driveUpload && (
                <div className="rounded-lg border border-[#8FB573]/35 bg-[#151B13] px-3.5 py-2.5 flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#8FB573]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Uploaded to Google Drive:</span>
                  </span>
                  <span className="font-mono-tabular text-[#D8D8EC]">
                    {completeAudio.driveUpload.folderPathResolved}
                  </span>
                  {completeAudio.driveUpload.folderWebViewLink && (
                    <a
                      href={completeAudio.driveUpload.folderWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-purple-300 hover:underline"
                    >
                      <span>Open Folder</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {completeAudio.driveUpload.srtWebViewLink && (
                    <a
                      href={completeAudio.driveUpload.srtWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#8FB573] hover:underline"
                    >
                      <span>{completeAudio.driveUpload.srtFilename}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {completeAudio.driveUpload.wavWebViewLink &&
                    completeAudio.driveUpload.wavFilename && (
                      <a
                        href={completeAudio.driveUpload.wavWebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#8FB573] hover:underline"
                      >
                        <span>{completeAudio.driveUpload.wavFilename}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  {completeAudio.driveUpload.mp3WebViewLink &&
                    completeAudio.driveUpload.mp3Filename && (
                      <a
                        href={completeAudio.driveUpload.mp3WebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#8FB573] hover:underline"
                      >
                        <span>{completeAudio.driveUpload.mp3Filename}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  {completeAudio.driveUpload.imageWebViewLink &&
                    completeAudio.driveUpload.imageFilename && (
                      <a
                        href={completeAudio.driveUpload.imageWebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#8FB573] hover:underline"
                      >
                        <span>{completeAudio.driveUpload.imageFilename}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                </div>
              )}

              <p className="text-[11px] text-[#8888A4]">
                SRT, Master WAV audio, and Meaning Image share the identical verse name ({completeAudio.wavSpecLabel || '48 kHz · Mono · 16-bit PCM Master WAV'}) for Stage 2 video assembly.
              </p>

              {exportError && <p className="text-xs text-[#F29C8E]">{exportError}</p>}
            </div>
          </div>

          {/* AUDIO SYNCHRONIZATION VERIFICATION SECTION */}
          {validation && (
            <div
              id="audio-sync-verification"
              className="rounded-xl border border-purple-500/25 bg-[#0A0A10] p-4 sm:p-5 md:p-6 space-y-5"
            >
              <div className="flex flex-col gap-3 pb-4 border-b border-[#1F1F2E] md:flex-row md:items-center md:justify-between">
                <div className="flex items-start gap-2.5">
                  {verificationStatus === 'verified' ? (
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#8FB573]" />
                  ) : verificationStatus === 'review_required' ? (
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-purple-300" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#F29C8E]" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="font-display-te text-lg font-semibold text-[#F5F5FA]">
                        Audio Synchronization Verification
                      </h3>
                      <span
                        data-testid="sync-verification-status"
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                          verificationStatus === 'verified'
                            ? 'border-[#8FB573]/40 bg-[#1B2417] text-[#8FB573]'
                            : verificationStatus === 'review_required'
                            ? 'border-purple-500/50 bg-[#141420] text-purple-300'
                            : 'border-[#C95A49]/50 bg-[#291513] text-[#F29C8E]'
                        }`}
                      >
                        {verificationStatus === 'verified'
                          ? 'Verified Synchronized'
                          : verificationStatus === 'review_required'
                          ? 'Review Required'
                          : 'Synchronization Failed'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#B4B4D0]">
                      {validation.confidenceSummary}
                    </p>
                    {validation.alignerEngine && (
                      <p className="mt-1 text-[11px] font-mono-tabular text-[#8888A4]">
                        Aligner: {validation.alignerEngine}
                        {typeof validation.avgAlignmentConfidence === 'number'
                          ? ` · Mean Score: ${Math.round(validation.avgAlignmentConfidence * 100)}%`
                          : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onReverifySync && (script.trim() || cues.length > 0) && (
                    <button
                      type="button"
                      onClick={onReverifySync}
                      disabled={isVerifyingSync}
                      className="inline-flex items-center gap-1.5 rounded-md border border-purple-500/45 bg-[#141420] px-3 py-1.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isVerifyingSync ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {isVerifyingSync
                          ? 'Running Forced Alignment...'
                          : 'Re-verify Sync from Final Audio'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowConsistencyChecks((v) => !v)}
                    className="rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-1.5 text-xs font-medium text-purple-300 hover:border-purple-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {showConsistencyChecks
                      ? 'Hide Validation Checks'
                      : `View ${validation.checks.length} Checks`}
                  </button>
                </div>
              </div>

              {/* Summary Metrics Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Final MP3 Duration</p>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-[#FFFFFF]">
                    {(validation.finalMp3DurationSeconds ?? completeAudio.durationSeconds).toFixed(2)}s
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    {formatTime(validation.finalMp3DurationSeconds ?? completeAudio.durationSeconds)}
                  </p>
                </div>

                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Total Subtitle Cues</p>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-[#FFFFFF]">
                    {validation.totalCues}
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    Tolerance ±{toleranceMs}ms
                  </p>
                </div>

                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Successfully Aligned</p>
                  <p className="mt-1 text-base font-semibold font-mono-tabular text-[#8FB573]">
                    {alignedCount}
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    of {validation.totalCues} cues
                  </p>
                </div>

                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Failed Alignment Cues</p>
                  <p
                    className={`mt-1 text-base font-semibold font-mono-tabular ${
                      issueCount === 0 ? 'text-[#8FB573]' : 'text-[#F29C8E]'
                    }`}
                  >
                    {issueCount}
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    {(validation.missingSpeechSegmentsCount ?? 0)} missing speech
                  </p>
                </div>

                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Transcript Mismatches</p>
                  <p
                    className={`mt-1 text-base font-semibold font-mono-tabular ${
                      (validation.transcriptMismatchCount ?? 0) === 0
                        ? 'text-[#8FB573]'
                        : 'text-purple-300'
                    }`}
                  >
                    {validation.transcriptMismatchCount ?? 0}
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    Acoustic + Script Match
                  </p>
                </div>

                <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3">
                  <p className="text-[11px] text-[#8888A4]">Max Timing Deviation</p>
                  <p
                    className={`mt-1 text-base font-semibold font-mono-tabular ${
                      (validation.maxTimingDeviationMs ?? 0) <= toleranceMs
                        ? 'text-[#8FB573]'
                        : 'text-[#F29C8E]'
                    }`}
                  >
                    ±{validation.maxTimingDeviationMs ?? 0}ms
                  </p>
                  <p className="text-[10px] font-mono-tabular text-[#6C6C8A]">
                    Mean ±{validation.meanTimingDeviationMs ?? 0}ms
                  </p>
                </div>
              </div>

              {/* Uncovered Speech Intervals Alert */}
              {validation.uncoveredSpeechIntervals &&
                validation.uncoveredSpeechIntervals.length > 0 && (
                  <div className="rounded-lg border border-[#C95A49]/45 bg-[#1F1412] p-4 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#F29C8E]">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        Detected {validation.uncoveredSpeechIntervals.length} Uncovered Speech Segment(s) in Final MP3
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {validation.uncoveredSpeechIntervals.map((unc, idx) => {
                        const segKey = `uncovered-${idx}-${unc.startMs}`;
                        const isPlayingThis = playingSegmentKey === segKey && isPlaying;
                        return (
                          <div
                            key={segKey}
                            className="flex items-center justify-between gap-2 rounded border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-mono-tabular text-purple-300">
                                {unc.startTimecode} --&gt; {unc.endTimecode}
                              </p>
                              {unc.recognizedText && (
                                <p className="truncate font-telugu text-[11px] text-[#9E9EB8]">
                                  {unc.recognizedText}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handlePlaySegment(segKey, unc.startMs, unc.endMs)
                              }
                              className="inline-flex items-center gap-1 rounded border border-purple-500/40 bg-[#141420] px-2.5 py-1 text-[11px] font-medium text-purple-300 hover:border-purple-500 shrink-0 cursor-pointer"
                            >
                              {isPlayingThis ? (
                                <Pause className="h-3 w-3" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              <span>{isPlayingThis ? 'Pause' : 'Play'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Expandable Full Checks Breakdown */}
              {showConsistencyChecks && (
                <ul className="pt-2 border-t border-[#1F1F2E] grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {validation.checks.map((chk) => (
                    <li
                      key={chk.id}
                      className="flex items-start gap-2 rounded bg-[#08080D] border border-[#1F1F2E]/70 p-2.5 text-xs"
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8FB573]" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F29C8E]" />
                      )}
                      <div>
                        <p className="font-medium text-[#F5F5FA]">{chk.label}</p>
                        <p className="text-[11px] text-[#9E9EB8]">{chk.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Cue-by-Cue Subtitle Inspection & Playback Section */}
          {cues.length > 0 && (
            <div
              id="subtitle-preview-panel"
              className="rounded-xl border border-purple-500/20 bg-[#0A0A10] p-4 sm:p-5 md:p-6 space-y-4"
            >
              <div className="flex flex-col gap-3 pb-4 border-b border-[#1F1F2E] lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <Captions className="h-4 w-4 text-purple-400" />
                    <h3 className="font-display-te text-lg font-semibold text-[#F5F5FA]">
                      Cue-by-Cue Subtitle Inspector
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-[#9E9EB8]">
                    {completeAudio.srtFilename} · Compare subtitle timecodes against measured final MP3 speech boundaries and play individual segments.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-md border border-[#1F1F2E] bg-[#08080D] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCueFilter('all')}
                      className={`rounded px-2.5 py-1 cursor-pointer transition-colors ${
                        cueFilter === 'all'
                          ? 'bg-[#1F1F2E] text-purple-300 font-semibold'
                          : 'text-[#8888A4] hover:text-[#F5F5FA]'
                      }`}
                    >
                      All ({cues.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCueFilter('issues')}
                      className={`rounded px-2.5 py-1 cursor-pointer transition-colors ${
                        cueFilter === 'issues'
                          ? 'bg-[#1F1F2E] text-[#F29C8E] font-semibold'
                          : 'text-[#8888A4] hover:text-[#F5F5FA]'
                      }`}
                    >
                      Issues ({issueCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCueFilter('aligned')}
                      className={`rounded px-2.5 py-1 cursor-pointer transition-colors ${
                        cueFilter === 'aligned'
                          ? 'bg-[#1F1F2E] text-[#8FB573] font-semibold'
                          : 'text-[#8888A4] hover:text-[#F5F5FA]'
                      }`}
                    >
                      Aligned ({alignedCount})
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8888A4]" />
                    <input
                      type="text"
                      value={subtitleSearch}
                      onChange={(e) => setSubtitleSearch(e.target.value)}
                      placeholder="Filter cues or ASR text..."
                      aria-label="Filter subtitle segments"
                      className="w-44 rounded-md border border-[#1F1F2E] bg-[#08080D] py-1.5 pl-8 pr-3 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Scrollable Cue Inspection Cards */}
              <div className="max-h-[460px] overflow-y-auto space-y-2.5 pr-1">
                {filteredCues.length === 0 ? (
                  <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-6 text-center text-xs text-[#8888A4]">
                    No subtitle cues match the current filter.
                  </div>
                ) : (
                  filteredCues.map((cue) => {
                    const isActive = activeCue?.index === cue.index;
                    const segKey = `cue-${cue.index}`;
                    const isPlayingSegment = playingSegmentKey === segKey && isPlaying;
                    const badge = getSyncBadge(cue);
                    const hasActual =
                      typeof cue.actualSpeechStartMs === 'number' &&
                      typeof cue.actualSpeechEndMs === 'number';
                    const startDev = cue.startDeviationMs ?? 0;
                    const endDev = cue.endDeviationMs ?? 0;

                    return (
                      <div
                        key={cue.index}
                        className={`rounded-lg border p-3.5 transition-colors space-y-2 ${
                          isActive
                            ? 'border-purple-500 bg-[#141420]'
                            : cue.requiresReview
                            ? 'border-[#C95A49]/40 bg-[#181110]'
                            : 'border-[#1F1F2E] bg-[#08080D]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
                            <span className="font-semibold text-purple-300">
                              #{cue.index}
                            </span>
                            <span className="text-[#FFFFFF]">
                              {cue.startTimecode} --&gt; {cue.endTimecode}
                            </span>
                            <span className="text-[#8888A4]">
                              ({((cue.endMs - cue.startMs) / 1000).toFixed(2)}s)
                            </span>
                            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-sans font-semibold ${badge.className}`}>
                              {badge.label}
                            </span>
                            {cue.sectionMetadata?.shlokaRef && (
                              <span className="rounded border border-[#1F1F2E] bg-[#0C0C12] px-1.5 py-0.5 text-[10px] text-purple-300">
                                Shloka {cue.sectionMetadata.shlokaRef}
                              </span>
                            )}
                            {cue.sectionMetadata?.sectionLabel && (
                              <span className="rounded border border-[#1F1F2E] bg-[#0C0C12] px-1.5 py-0.5 text-[10px] font-sans text-[#B4B4D0]">
                                {cue.sectionMetadata.sectionLabel}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              handlePlaySegment(segKey, cue.startMs, cue.endMs)
                            }
                            aria-label={`Play audio segment for subtitle cue ${cue.index}`}
                            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
                              isPlayingSegment
                                ? 'border-purple-500 bg-purple-600 text-white'
                                : 'border-purple-500/45 bg-[#0C0C12] text-purple-300 hover:border-purple-500'
                            }`}
                          >
                            {isPlayingSegment ? (
                              <Pause className="h-3 w-3" />
                            ) : (
                              <Play className="h-3 w-3" />
                            )}
                            <span>
                              {isPlayingSegment ? 'Playing Segment' : 'Play Segment'}
                            </span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handlePlaySegment(segKey, cue.startMs, cue.endMs)
                          }
                          title="Click to jump & play this subtitle segment"
                          className="block w-full text-left font-telugu text-sm text-[#FFFFFF] leading-relaxed whitespace-pre-line cursor-pointer hover:text-purple-300 transition-colors"
                        >
                          {cue.text}
                        </button>

                        {/* Measured Speech Timing & ASR Comparison Row */}
                        <div className="pt-2 border-t border-[#1F1F2E]/70 flex flex-col gap-1.5 text-[11px] text-[#9E9EB8]">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-tabular">
                            {hasActual && (
                              <span>
                                Measured Speech:{' '}
                                <span className="text-[#D8D8EC]">
                                  {formatSrtTimestamp(cue.actualSpeechStartMs!)} --&gt;{' '}
                                  {formatSrtTimestamp(cue.actualSpeechEndMs!)}
                                </span>
                              </span>
                            )}
                            <span>
                              Offset:{' '}
                              <span
                                className={
                                  startDev > toleranceMs
                                    ? 'text-[#F29C8E] font-semibold'
                                    : 'text-[#8FB573]'
                                }
                              >
                                start {formatSignedOffset(cue.signedStartOffsetMs)}
                              </span>
                              {' · '}
                              <span
                                className={
                                  endDev > toleranceMs
                                    ? 'text-[#F29C8E] font-semibold'
                                    : 'text-[#8FB573]'
                                }
                              >
                                end {formatSignedOffset(cue.signedEndOffsetMs)}
                              </span>
                            </span>
                            {typeof cue.transcriptMatchConfidence === 'number' && (
                              <span>
                                ASR Match:{' '}
                                <span className="text-[#D8D8EC]">
                                  {Math.round(cue.transcriptMatchConfidence * 100)}%
                                </span>
                              </span>
                            )}
                            {typeof cue.alignmentConfidence === 'number' && (
                              <span>
                                Sync Conf:{' '}
                                <span className="text-[#D8D8EC]">
                                  {Math.round(cue.alignmentConfidence * 100)}%
                                </span>
                              </span>
                            )}
                          </div>

                          {cue.recognizedAudioText && (
                            <p className="font-telugu text-[11px] text-[#A99B8C]">
                              <span className="font-sans text-[#8888A4] mr-1">
                                Recognized MP3 Audio:
                              </span>
                              {cue.recognizedAudioText}
                            </p>
                          )}

                          {cue.issues && cue.issues.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {cue.issues.map((code) => (
                                <span
                                  key={code}
                                  className="rounded border border-[#C95A49]/40 bg-[#261614] px-1.5 py-0.5 text-[10px] font-medium text-[#F29C8E]"
                                >
                                  {ISSUE_LABELS[code] ?? code}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
