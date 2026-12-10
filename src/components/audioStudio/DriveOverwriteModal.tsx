import React from 'react';
import { AlertTriangle, ExternalLink, FileWarning, Loader2 } from 'lucide-react';
import type { ExistingDriveFile, ResolvedDriveFolder } from '../../utils/googleDriveClient';

interface DriveOverwriteModalProps {
  isOpen: boolean;
  folder: ResolvedDriveFolder | null;
  existingFiles: ExistingDriveFile[];
  pendingNames: {
    srtFilename: string;
    audioFilename?: string;
    imageFilename?: string;
    mp3Filename?: string;
    mkvFilename?: string;
  } | null;
  defaultBehavior?: 'overwrite' | 'keep_both' | 'ask';
  isSubmitting: boolean;
  onConfirmOverwrite: () => void;
  onSaveAsNewCopy: () => void;
  onCancel: () => void;
}

export const DriveOverwriteModal: React.FC<DriveOverwriteModalProps> = ({
  isOpen,
  folder,
  existingFiles,
  pendingNames,
  defaultBehavior = 'overwrite',
  isSubmitting,
  onConfirmOverwrite,
  onSaveAsNewCopy,
  onCancel,
}) => {
  if (!isOpen || !folder || !pendingNames) return null;

  const preferReplace = defaultBehavior === 'overwrite';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-overwrite-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-purple-500/45 bg-[#0C0C12] p-6 shadow-2xl space-y-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg border border-purple-500/40 bg-[#141420] p-2.5 text-purple-300 shrink-0">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2
              id="drive-overwrite-title"
              className="font-display-te text-lg font-semibold text-[#FFFFFF]"
            >
              Replace Existing SRT &amp; Audio Files in Google Drive?
            </h2>
            <p className="text-xs text-[#9E9EB8] leading-relaxed">
              The folder{' '}
              <span className="font-semibold text-[#D8D8EC]">
                {folder.folderPathResolved}
              </span>{' '}
              already contains {existingFiles.length} matching file
              {existingFiles.length === 1 ? '' : 's'}.{' '}
              {preferReplace
                ? 'Replace mode is enabled as your default — confirm below to overwrite these existing SRT & audio files with your latest versions.'
                : 'Confirm whether to replace the existing files or save a timestamped copy.'}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3.5 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
            Existing Files That Will Be Replaced ({existingFiles.length})
          </p>
          <ul className="space-y-1.5">
            {existingFiles.map((file) => (
              <li
                key={file.id}
                className="flex items-center justify-between gap-2 text-xs text-[#F5F5FA]"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <FileWarning className="h-3.5 w-3.5 text-purple-300 shrink-0" />
                  <span className="font-mono-tabular truncate">{file.name}</span>
                </span>
                {file.webViewLink && (
                  <a
                    href={file.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-purple-300 hover:underline shrink-0"
                  >
                    <span>View</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="pt-1 border-t border-[#1F1F2E]/70 text-[11px] text-[#8888A4] break-words">
            Target upload:{' '}
            <span className="font-mono-tabular text-[#C4C4DC]">
              {pendingNames.srtFilename}
            </span>
            {(pendingNames.audioFilename || pendingNames.mp3Filename) && (
              <>
                {', '}
                <span className="font-mono-tabular text-[#C4C4DC]">
                  {pendingNames.audioFilename || pendingNames.mp3Filename}
                </span>
              </>
            )}
            {pendingNames.imageFilename && (
              <>
                {' & '}
                <span className="font-mono-tabular text-[#C4C4DC]">
                  {pendingNames.imageFilename}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="rounded-lg border border-[#1F1F2E] bg-[#08080D] px-4 py-2.5 text-xs font-medium text-[#B4B4D0] hover:border-purple-500/60 hover:text-[#FFFFFF] disabled:opacity-50 cursor-pointer"
          >
            Cancel Upload
          </button>

          <button
            type="button"
            onClick={onSaveAsNewCopy}
            disabled={isSubmitting}
            className="rounded-lg border border-purple-500/45 bg-[#141420] px-4 py-2.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 cursor-pointer"
          >
            Save as New Copy (Keep Both)
          </button>

          <button
            type="button"
            onClick={onConfirmOverwrite}
            disabled={isSubmitting}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer ${
              preferReplace
                ? 'bg-purple-600 text-white hover:bg-purple-500'
                : 'bg-[#C95A49] text-[#FFFFFF] hover:bg-[#D66A5A]'
            }`}
          >
            {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Confirm Replace Existing Files</span>
          </button>
        </div>
      </div>
    </div>
  );
};
