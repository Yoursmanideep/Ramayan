import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  createDriveFolder,
  getCachedDriveAccessToken,
  listDriveFolders,
  openGoogleDriveFolderPicker,
  type DriveFolderEntry,
} from '../../utils/googleDriveClient';

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface DriveFolderPickerModalProps {
  isOpen: boolean;
  accountEmail: string | null;
  onClose: () => void;
  onSelectFolder: (selection: {
    folderId: string;
    folderName: string;
    organizeByKandaSarga: boolean;
  }) => void;
  onAuthLost: (message: string) => void;
}

export const DriveFolderPickerModal: React.FC<DriveFolderPickerModalProps> = ({
  isOpen,
  accountEmail,
  onClose,
  onSelectFolder,
  onAuthLost,
}) => {
  const [section, setSection] = useState<'my_drive' | 'shared_with_me'>('my_drive');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [folders, setFolders] = useState<DriveFolderEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [organizeByKandaSarga, setOrganizeByKandaSarga] = useState(true);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [isOpeningGooglePicker, setIsOpeningGooglePicker] = useState(false);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1] ?? {
    id: 'root',
    name: section === 'shared_with_me' ? 'Shared with me' : 'My Drive',
  };

  const loadFolders = useCallback(
    async (
      parentId: string,
      activeSection: 'my_drive' | 'shared_with_me',
      query: string
    ) => {
      const token = getCachedDriveAccessToken();
      if (!token) {
        onAuthLost('Google Drive session is not active. Please reconnect your Google Drive account.');
        onClose();
        return;
      }

      setIsLoading(true);
      setErrorMsg(null);
      try {
        const items = await listDriveFolders({
          accessToken: token,
          parentId,
          section: activeSection,
          searchQuery: query,
        });
        setFolders(items);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to list Google Drive folders.';
        if (!getCachedDriveAccessToken() || /insufficient|scope|expired|reconnect/i.test(msg)) {
          onAuthLost(msg);
        }
        setErrorMsg(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [onAuthLost, onClose]
  );

  useEffect(() => {
    if (!isOpen) return;
    setBreadcrumbs([
      {
        id: 'root',
        name: section === 'shared_with_me' ? 'Shared with me' : 'My Drive',
      },
    ]);
    setSearchQuery('');
    setShowNewFolderInput(false);
    setNewFolderName('');
    void loadFolders('root', section, '');
  }, [isOpen, section, loadFolders]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleOpenSubfolder = (folder: DriveFolderEntry) => {
    setSearchQuery('');
    setShowNewFolderInput(false);
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    void loadFolders(folder.id, section, '');
  };

  const handleBreadcrumbClick = (index: number) => {
    const nextTrail = breadcrumbs.slice(0, index + 1);
    const target = nextTrail[nextTrail.length - 1];
    setBreadcrumbs(nextTrail);
    setSearchQuery('');
    setShowNewFolderInput(false);
    void loadFolders(target.id, section, '');
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadFolders(currentFolder.id, section, searchQuery);
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getCachedDriveAccessToken();
    if (!token) {
      onAuthLost('Google Drive session expired. Please reconnect.');
      onClose();
      return;
    }
    if (!newFolderName.trim()) return;

    setIsCreatingFolder(true);
    setErrorMsg(null);
    try {
      const parentForCreate =
        section === 'shared_with_me' && currentFolder.id === 'root'
          ? 'root'
          : currentFolder.id;
      const created = await createDriveFolder({
        accessToken: token,
        name: newFolderName.trim(),
        parentId: parentForCreate,
      });
      setNewFolderName('');
      setShowNewFolderInput(false);
      handleOpenSubfolder(created);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not create folder in Google Drive.';
      setErrorMsg(msg);
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleLaunchGooglePicker = async () => {
    const token = getCachedDriveAccessToken();
    if (!token) {
      onAuthLost('Please reconnect Google Drive before opening Google Picker.');
      onClose();
      return;
    }

    setIsOpeningGooglePicker(true);
    setErrorMsg(null);
    try {
      const picked = await openGoogleDriveFolderPicker(token);
      if (picked) {
        onSelectFolder({
          folderId: picked.folderId,
          folderName: picked.folderName,
          organizeByKandaSarga,
        });
        onClose();
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google Picker could not open in this frame. You can select or create any folder directly in the browser below.';
      setErrorMsg(msg);
    } finally {
      setIsOpeningGooglePicker(false);
    }
  };

  const canSelectCurrent =
    !(section === 'shared_with_me' && currentFolder.id === 'root');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-folder-picker-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-2xl rounded-xl border border-purple-500/45 bg-[#0C0C12] p-5 md:p-6 shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1F1F2E] pb-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5 text-purple-400" />
              <h3
                id="drive-folder-picker-title"
                className="font-display-te text-lg md:text-xl font-semibold text-[#FFFFFF]"
              >
                Select Google Drive Save Folder
              </h3>
            </div>
            <p className="text-xs text-[#9E9EB8]">
              Choose your Drive INCOMING folder where the episode subfolder (SRT, WAV &amp; Image) will be saved
              {accountEmail ? ` in ${accountEmail}` : ''}.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLaunchGooglePicker}
              disabled={isOpeningGooglePicker}
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/50 bg-[#141420] px-3 py-1.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 cursor-pointer"
            >
              {isOpeningGooglePicker ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Folder className="h-3.5 w-3.5" />
              )}
              <span>Open Google Picker</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close folder selector"
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1.5 text-[#9E9EB8] hover:text-[#FFFFFF] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Source Switcher + Search + New Folder */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1">
            <button
              type="button"
              onClick={() => setSection('my_drive')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                section === 'my_drive'
                  ? 'bg-purple-600 text-white font-semibold'
                  : 'text-[#9E9EB8] hover:text-[#FFFFFF]'
              }`}
            >
              <Folder className="h-3.5 w-3.5" />
              <span>My Drive</span>
            </button>
            <button
              type="button"
              onClick={() => setSection('shared_with_me')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                section === 'shared_with_me'
                  ? 'bg-purple-600 text-white font-semibold'
                  : 'text-[#9E9EB8] hover:text-[#FFFFFF]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Shared with me</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 sm:w-52">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8888A4]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter folders..."
                aria-label="Filter Drive folders"
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] py-1.5 pl-8 pr-2.5 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
              />
            </form>

            <button
              type="button"
              onClick={() => setShowNewFolderInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#08080D] px-2.5 py-1.5 text-xs font-medium text-purple-300 hover:border-purple-500/50 cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>New Folder</span>
            </button>

            <button
              type="button"
              onClick={() => void loadFolders(currentFolder.id, section, searchQuery)}
              disabled={isLoading}
              aria-label="Refresh folder list"
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1.5 text-[#9E9EB8] hover:text-[#FFFFFF] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* New Folder Inline Form */}
        {showNewFolderInput && (
          <form
            onSubmit={handleCreateFolderSubmit}
            className="flex flex-col gap-2 rounded-lg border border-purple-500/30 bg-[#08080D] p-3 sm:flex-row sm:items-center"
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={`New folder inside "${currentFolder.name}"...`}
              aria-label="New folder name"
              className="flex-1 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-1.5 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isCreatingFolder || !newFolderName.trim()}
                className="rounded-md bg-purple-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-50 cursor-pointer"
              >
                {isCreatingFolder ? 'Creating...' : 'Create'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewFolderInput(false);
                  setNewFolderName('');
                }}
                className="rounded-md border border-[#1F1F2E] px-2.5 py-1.5 text-xs text-[#9E9EB8] hover:text-[#FFFFFF] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Breadcrumbs */}
        <nav
          aria-label="Google Drive folder path"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs"
        >
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={`${crumb.id}-${idx}`}>
                {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#7A6F62]" />}
                <button
                  type="button"
                  onClick={() => handleBreadcrumbClick(idx)}
                  className={`rounded px-1.5 py-0.5 cursor-pointer ${
                    isLast
                      ? 'font-semibold text-purple-300'
                      : 'text-[#9E9EB8] hover:text-[#FFFFFF]'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        {/* Error Box */}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-[#C95A49]/50 bg-[#1E1412] px-3.5 py-2.5 text-xs text-[#F29C8E]"
          >
            {errorMsg}
          </div>
        )}

        {/* Folder List */}
        <div className="max-h-64 overflow-y-auto rounded-lg border border-[#1F1F2E] bg-[#08080D] divide-y divide-[#1F1F2E]">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#9E9EB8]">
              <Loader2 className="h-4 w-4 animate-spin text-purple-400" />
              <span>Loading folders from Google Drive...</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-[#8888A4] space-y-1">
              <p>No subfolders found in &ldquo;{currentFolder.name}&rdquo;.</p>
              <p className="text-[11px]">
                Click <strong>Save in &ldquo;{currentFolder.name}&rdquo;</strong> below, create a new folder, or use <strong>Open Google Picker</strong>.
              </p>
            </div>
          ) : (
            folders.map((folder) => (
              <div
                key={folder.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-[#1E1814] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => handleOpenSubfolder(folder)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                >
                  <Folder className="h-4 w-4 shrink-0 text-purple-400" />
                  <span className="truncate text-xs font-medium text-[#FFFFFF]">
                    {folder.name}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#7A6F62]" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onSelectFolder({
                      folderId: folder.id,
                      folderName: folder.name,
                      organizeByKandaSarga,
                    });
                    onClose();
                  }}
                  className="shrink-0 rounded-md border border-purple-500/45 bg-[#141420] px-2.5 py-1 text-[11px] font-semibold text-purple-300 hover:border-purple-500 cursor-pointer"
                >
                  Select
                </button>
              </div>
            ))
          )}
        </div>

        {/* Subfolder Organization Toggle + Footer Confirm */}
        <div className="space-y-3 border-t border-[#1F1F2E] pt-3">
          <label className="flex items-start gap-2.5 text-xs text-[#D8D8EC] cursor-pointer">
            <input
              type="checkbox"
              checked={organizeByKandaSarga}
              onChange={(e) => setOrganizeByKandaSarga(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#1F1F2E] bg-[#08080D] accent-purple-500 cursor-pointer"
            />
            <span>
              <span className="font-semibold text-[#F8FAFC]">
                Create one flat episode folder <code className="font-mono-tabular text-purple-300">{'{base_name}'}</code> inside INCOMING/
              </span>{' '}
              <span className="text-[#94A3B8]">
                (holds your SRT, WAV audio &amp; meaning image together)
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] px-4 py-2 text-xs font-medium text-[#9E9EB8] hover:text-[#FFFFFF] cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="button"
              disabled={!canSelectCurrent}
              onClick={() => {
                onSelectFolder({
                  folderId: currentFolder.id,
                  folderName: currentFolder.name,
                  organizeByKandaSarga,
                });
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>
                {canSelectCurrent
                  ? `Save in "${currentFolder.name}"`
                  : 'Open a Shared Folder to Select'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
