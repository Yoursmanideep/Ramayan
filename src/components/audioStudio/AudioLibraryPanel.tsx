import React, { useState } from 'react';
import {
  Archive,
  Captions,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FileJson,
  Headphones,
  Loader2,
  Play,
  Trash2,
} from 'lucide-react';
import type { CompleteAudioResult } from '../../types/ramayana';
import { KANDA_OPTIONS } from '../../utils/ramayanaVerification';
import {
  buildAlignmentReportFilename,
  buildVttFilename,
  buildZipBundleFilename,
  serializeVtt,
} from '../../utils/subtitleUtils';

interface AudioLibraryPanelProps {
  items: CompleteAudioResult[];
  onPlayInMainStudio: (item: CompleteAudioResult) => void;
  onDeleteAudio: (audioId: string) => void;
  onUploadToDrive?: (item: CompleteAudioResult) => void;
  uploadingAudioId?: string | null;
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const AudioLibraryPanel: React.FC<AudioLibraryPanelProps> = ({
  items,
  onPlayInMainStudio,
  onDeleteAudio,
  onUploadToDrive,
  uploadingAudioId,
}) => {
  const [kandaFilter, setKandaFilter] = useState<number>(0);
  const [downloadingWavId, setDownloadingWavId] = useState<string | null>(null);

  const filtered = items.filter(
    (item) => kandaFilter === 0 || item.kandaNumber === kandaFilter
  );

  const handleDownloadSrt = (item: CompleteAudioResult) => {
    if (item.srtContent) {
      const blob = new Blob([item.srtContent], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.srtFilename || `Valmiki_Ramayana_Sarga_${item.sargaNumber}_Telugu_Subtitles.srt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }
    if (item.srtUrl) {
      const a = document.createElement('a');
      a.href = `${item.srtUrl}?download=1&name=${encodeURIComponent(item.srtFilename)}`;
      a.download = item.srtFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleDownloadWav = async (item: CompleteAudioResult) => {
    if (downloadingWavId) return;
    setDownloadingWavId(item.audioId);
    try {
      const res = await fetch(
        `${item.wavUrl}?name=${encodeURIComponent(item.wavFilename)}`
      );
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.wavFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingWavId(null);
    }
  };

  const handleDownloadVtt = (item: CompleteAudioResult) => {
    const vttText = item.vttContent || (item.subtitles?.length ? serializeVtt(item.subtitles) : '');
    if (!vttText) return;
    const blob = new Blob([vttText], { type: 'text/vtt;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      item.vttFilename || buildVttFilename(item.kandaNumber, item.sargaNumber);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadReport = (item: CompleteAudioResult) => {
    const payload = {
      audioId: item.audioId,
      kandaNumber: item.kandaNumber,
      kandaNameEnglish: item.kandaNameEnglish,
      sargaNumber: item.sargaNumber,
      sargaTitle: item.sargaTitle,
      durationSeconds: item.durationSeconds,
      validation: item.subtitleValidation,
      cues: item.subtitles,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      item.reportFilename ||
      buildAlignmentReportFilename(item.kandaNumber, item.sargaNumber);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <section
      id="audio-library"
      aria-labelledby="audio-library-heading"
      className="rounded-xl border border-purple-500/20 bg-[#0C0C12] p-6 md:p-8 space-y-6"
    >
      <div className="flex flex-col gap-3 pb-5 border-b border-purple-500/15 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <Headphones className="h-5 w-5 text-purple-400" />
            <h2
              id="audio-library-heading"
              className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
            >
              Complete Sarga Audio Library
            </h2>
          </div>
          <p className="mt-1 text-sm text-[#9E9EB8]">
            Access your merged Telugu Sarga MP3 recordings, synchronized SRT subtitles, and on-demand Master WAV exports.
          </p>
        </div>

        <div className="w-full sm:w-56">
          <label htmlFor="audio-lib-kanda" className="sr-only">
            Filter Audio by Kanda
          </label>
          <select
            id="audio-lib-kanda"
            value={kandaFilter}
            onChange={(e) => setKandaFilter(Number(e.target.value))}
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
          >
            <option value={0}>All Kandas</option>
            {KANDA_OPTIONS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.english}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-8 text-center space-y-2">
          <p className="text-sm font-medium text-[#D8D8EC]">
            No complete Sarga audio recordings generated yet.
          </p>
          <p className="text-xs text-[#8888A4]">
            Generate a Sarga script and click "Generate Complete Audio" to create one continuous MP3 narration file with synchronized SRT subtitles.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <article
              key={item.audioId}
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-purple-300">
                  <span className="font-semibold">{item.kandaNameEnglish}</span>
                  <span aria-hidden="true">·</span>
                  <span>Sarga {item.sargaNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9E9EB8]">
                    {formatDuration(item.durationSeconds)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9E9EB8]">
                    {(item.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB MP3
                  </span>
                  {item.subtitles?.length ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#9E9EB8]">
                        {item.subtitles.length} SRT cues
                      </span>
                    </>
                  ) : null}
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9E9EB8]">Voice: {item.voiceName}</span>
                </div>
                <p className="text-sm font-medium text-[#FFFFFF]">
                  {item.mp3Filename}
                </p>
                <p className="text-xs text-[#8888A4]">
                  Created {new Date(item.createdAt).toLocaleString('en-US')} · {item.segmentCount} segments merged at {item.speakingRate.toFixed(2)}x speed
                </p>
                {item.driveUpload && (
                  <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8FB573]">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    <span>Drive: {item.driveUpload.folderPathResolved}</span>
                    {item.driveUpload.srtWebViewLink && (
                      <a
                        href={item.driveUpload.srtWebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-purple-300 hover:underline"
                      >
                        <span>SRT</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    {item.driveUpload.wavWebViewLink && (
                      <a
                        href={item.driveUpload.wavWebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-purple-300 hover:underline"
                      >
                        <span>WAV</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    {item.driveUpload.mp3WebViewLink && (
                      <a
                        href={item.driveUpload.mp3WebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-purple-300 hover:underline"
                      >
                        <span>MP3</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                    {item.driveUpload.imageWebViewLink && (
                      <a
                        href={item.driveUpload.imageWebViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-purple-300 hover:underline"
                      >
                        <span>Image</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPlayInMainStudio(item)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Open in Main Player</span>
                </button>
                <a
                  href={`${item.mp3Url}?download=1&name=${encodeURIComponent(
                    item.mp3Filename
                  )}`}
                  download={item.mp3Filename}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5 text-purple-400" />
                  <span>MP3</span>
                </a>
                {(item.srtContent || item.srtUrl) && (
                  <button
                    type="button"
                    onClick={() => handleDownloadSrt(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs font-medium text-purple-300 hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Captions className="h-3.5 w-3.5" />
                    <span>SRT</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadWav(item)}
                  disabled={downloadingWavId === item.audioId}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {downloadingWavId === item.audioId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-purple-400" />
                  )}
                  <span>Master WAV</span>
                </button>
                {(item.vttContent || item.subtitles?.length) ? (
                  <button
                    type="button"
                    onClick={() => handleDownloadVtt(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Captions className="h-3.5 w-3.5 text-purple-400" />
                    <span>VTT</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDownloadReport(item)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileJson className="h-3.5 w-3.5 text-purple-400" />
                  <span>Report</span>
                </button>
                <a
                  href={`${item.zipUrl || `/api/audio-studio/audio/bundle/${item.audioId}`}?name=${encodeURIComponent(
                    item.zipFilename ||
                      buildZipBundleFilename(item.kandaNumber, item.sargaNumber)
                  )}`}
                  download={
                    item.zipFilename ||
                    buildZipBundleFilename(item.kandaNumber, item.sargaNumber)
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#8FB573]/40 bg-[#172014] px-3 py-2 text-xs font-medium text-[#B9DF9C] hover:border-[#8FB573] whitespace-nowrap shrink-0"
                >
                  <Archive className="h-3.5 w-3.5" />
                  <span>ZIP</span>
                </a>
                {onUploadToDrive && (
                  <button
                    type="button"
                    onClick={() => onUploadToDrive(item)}
                    disabled={Boolean(uploadingAudioId)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-purple-500/45 bg-[#141420] px-3 py-2 text-xs font-medium text-purple-300 hover:border-purple-500 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {uploadingAudioId === item.audioId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {uploadingAudioId === item.audioId ? 'Uploading...' : 'Drive'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteAudio(item.audioId)}
                  aria-label={`Delete audio ${item.mp3Filename}`}
                  className="inline-flex items-center rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-2.5 py-2 text-xs text-[#F29C8E] hover:border-[#C95A49] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
