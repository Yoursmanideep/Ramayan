import { useEffect, useState } from 'react';
import { ChevronRight, FileCode2, Folder, Loader2, X } from 'lucide-react';
import { listDriveFolder } from '../services/apiClient';
import type { DriveItemRef, InputFileMeta } from '../shared/types';

interface DriveBrowserModalProps {
  open: boolean;
  title: string;
  mode: 'folder' | 'drp';
  onSelect: (item: DriveItemRef) => void;
  onClose: () => void;
}

export function DriveBrowserModal({
  open,
  title,
  mode,
  onSelect,
  onClose,
}: DriveBrowserModalProps) {
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [items, setItems] = useState<InputFileMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);

    listDriveFolder(currentFolder.id, mode === 'folder' ? 'folders' : 'drp')
      .then((files) => {
        if (active) setItems(files);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load Drive folder.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, currentFolder.id, mode]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-browser-title"
    >
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col rounded-xl border border-[#1F1F2E] bg-[#161A23] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#1F1F2E] px-6 py-4">
          <h2 id="drive-browser-title" className="text-base font-semibold text-[#F1F5F9]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Drive browser"
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#1F1F2E] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1F1F2E] bg-[#11141B] px-6 py-2.5 text-xs text-[#94A3B8]">
          {breadcrumbs.map((crumb, idx) => (
            <div key={crumb.id} className="flex items-center gap-1.5">
              {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#475569]" />}
              <button
                type="button"
                onClick={() => setBreadcrumbs(breadcrumbs.slice(0, idx + 1))}
                className="rounded px-1.5 py-0.5 hover:bg-[#1E2433] hover:text-[#F1F5F9]"
              >
                {crumb.name}
              </button>
            </div>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#94A3B8]">
              <Loader2 className="h-4 w-4 animate-spin text-purple-400" />
              <span>Loading Google Drive contents...</span>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-red-500/30 bg-red-950/25 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#94A3B8]">
              {mode === 'folder'
                ? 'No subfolders found in this folder.'
                : 'No subfolders or .drp template files found in this folder.'}
            </div>
          ) : (
            <div className="divide-y divide-[#1F1F2E] rounded-lg border border-[#1F1F2E] bg-[#11141B]">
              {items.map((item) => {
                const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-[#181D27]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {isFolder ? (
                        <Folder className="h-4 w-4 shrink-0 text-purple-400" />
                      ) : (
                        <FileCode2 className="h-4 w-4 shrink-0 text-purple-400" />
                      )}
                      <span className="truncate text-sm text-[#E2E8F0]">{item.name}</span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isFolder && (
                        <button
                          type="button"
                          onClick={() =>
                            setBreadcrumbs([...breadcrumbs, { id: item.id, name: item.name }])
                          }
                          className="rounded-md border border-[#242438] bg-[#141420] px-2.5 py-1 text-xs font-medium text-[#CBD5E1] hover:bg-[#1F1F2E]"
                        >
                          Open
                        </button>
                      )}
                      {(mode === 'folder' ? isFolder : !isFolder) && (
                        <button
                          type="button"
                          onClick={() =>
                            onSelect({
                              id: item.id,
                              name: item.name,
                              mimeType: item.mimeType,
                              webViewLink: item.webViewLink,
                            })
                          }
                          className="rounded-md bg-purple-600 px-3 py-1 text-xs font-semibold text-white hover:bg-purple-500"
                        >
                          Select
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#1F1F2E] px-6 py-3.5">
          <span className="text-xs text-[#64748B]">
            Current folder: {currentFolder.name}
          </span>
          {mode === 'folder' && currentFolder.id !== 'root' && (
            <button
              type="button"
              onClick={() =>
                onSelect({
                  id: currentFolder.id,
                  name: currentFolder.name,
                  mimeType: 'application/vnd.google-apps.folder',
                })
              }
              className="rounded-lg bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Use Current Folder ({currentFolder.name})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
