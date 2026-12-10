import React, { useState } from 'react';
import {
  Bookmark,
  BookOpen,
  FileDown,
  FileText,
  Headphones,
  Search,
  Trash2,
} from 'lucide-react';
import type { BookmarkedShlokaRecord, SavedScriptRecord } from '../../types/ramayana';
import { KANDA_OPTIONS } from '../../utils/ramayanaVerification';

interface HistoryLibraryPanelProps {
  scripts: SavedScriptRecord[];
  bookmarks: BookmarkedShlokaRecord[];
  onOpenScript: (record: SavedScriptRecord) => void;
  onGenerateAudioForScript: (record: SavedScriptRecord) => void;
  onDownloadTxt: (record: SavedScriptRecord) => void;
  onDownloadDocx: (record: SavedScriptRecord) => Promise<void>;
  onDeleteScript: (id: string) => void;
  onUpdateBookmarkNote: (ref: string, note: string) => void;
  onRemoveBookmark: (ref: string) => void;
}

export const HistoryLibraryPanel: React.FC<HistoryLibraryPanelProps> = ({
  scripts,
  bookmarks,
  onOpenScript,
  onGenerateAudioForScript,
  onDownloadTxt,
  onDownloadDocx,
  onDeleteScript,
  onUpdateBookmarkNote,
  onRemoveBookmark,
}) => {
  const [subTab, setSubTab] = useState<'scripts' | 'bookmarks'>('scripts');
  const [selectedKanda, setSelectedKanda] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredScripts = scripts.filter((item) => {
    if (selectedKanda !== 0 && item.kandaNumber !== selectedKanda) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.kandaNameEnglish.toLowerCase().includes(q) ||
      item.sargaTitle.toLowerCase().includes(q) ||
      String(item.sargaNumber).includes(q)
    );
  });

  const filteredBookmarks = bookmarks.filter((item) => {
    if (selectedKanda !== 0 && item.kandaNumber !== selectedKanda) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      item.ref.toLowerCase().includes(q) ||
      item.kandaNameEnglish.toLowerCase().includes(q) ||
      item.sanskritText.toLowerCase().includes(q) ||
      (item.tatparya ?? '').toLowerCase().includes(q) ||
      (item.note ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <section
      id="script-history"
      aria-labelledby="history-heading"
      className="rounded-xl border border-purple-500/20 bg-[#0C0C12] p-6 md:p-8 space-y-6"
    >
      <div className="flex flex-col gap-4 pb-5 border-b border-purple-500/15 md:flex-row md:items-center md:justify-between">
        <div>
          <h2
            id="history-heading"
            className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
          >
            Script History &amp; My Library
          </h2>
          <p className="mt-1 text-sm text-[#9E9EB8]">
            Browse saved Sarga narration scripts organized by Kanda &amp; Sarga, and study your bookmarked Sanskrit shlokas.
          </p>
        </div>

        <div className="inline-flex self-start rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1">
          <button
            type="button"
            onClick={() => setSubTab('scripts')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'scripts'
                ? 'bg-[#1F1F2E] text-purple-300'
                : 'text-[#8888A4] hover:text-[#F5F5FA]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Saved Scripts ({scripts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('bookmarks')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'bookmarks'
                ? 'bg-[#1F1F2E] text-purple-300'
                : 'text-[#8888A4] hover:text-[#F5F5FA]'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            <span>Bookmarked Shlokas ({bookmarks.length})</span>
          </button>
        </div>
      </div>

      {/* Category & Search Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="library-kanda-filter"
            className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
          >
            Filter by Kanda
          </label>
          <select
            id="library-kanda-filter"
            value={selectedKanda}
            onChange={(e) => setSelectedKanda(Number(e.target.value))}
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
          >
            <option value={0}>All Kandas</option>
            {KANDA_OPTIONS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.english}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="library-search-input"
            className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
          >
            Search Library
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8888A4]" />
            <input
              id="library-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                subTab === 'scripts'
                  ? 'Search Sarga number or title...'
                  : 'Search shloka ref (e.g. 1.26.1) or study note...'
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] py-2.5 pl-9 pr-3 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {subTab === 'scripts' ? (
        filteredScripts.length === 0 ? (
          <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-8 text-center space-y-2">
            <p className="text-sm font-medium text-[#D8D8EC]">
              No saved scripts found in your history yet.
            </p>
            <p className="text-xs text-[#8888A4]">
              Generated Sarga scripts are automatically saved here for easy editing, export, and full audio conversion.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredScripts.map((item) => (
              <article
                key={item.id}
                className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-purple-300">
                    <span className="font-semibold">{item.kandaNameEnglish}</span>
                    <span aria-hidden="true">·</span>
                    <span>Sarga {item.sargaNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#9E9EB8]">{item.shlokaCount} Shlokas</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#9E9EB8]">{item.wordCount} Words</span>
                  </div>
                  <h3 className="text-sm font-semibold text-[#FFFFFF]">
                    {item.sargaTitle}
                  </h3>
                  <p className="text-xs text-[#8888A4]">
                    Saved {new Date(item.updatedAt).toLocaleString('en-US')} · Model: {item.modelUsed}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenScript(item)}
                    className="rounded-md bg-purple-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Open in Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => onGenerateAudioForScript(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-purple-500/40 bg-[#0C0C12] px-3 py-2 text-xs font-medium text-purple-300 hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Headphones className="h-3.5 w-3.5" />
                    <span>Complete Audio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadTxt(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs text-[#F5F5FA] hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <FileText className="h-3.5 w-3.5 text-purple-400" />
                    <span>TXT</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadDocx(item)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-2 text-xs text-[#F5F5FA] hover:border-purple-500 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <FileDown className="h-3.5 w-3.5 text-purple-400" />
                    <span>DOCX</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteScript(item.id)}
                    aria-label={`Delete script ${item.kandaNameEnglish} Sarga ${item.sargaNumber}`}
                    className="inline-flex items-center gap-1 rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-2.5 py-2 text-xs text-[#F29C8E] hover:border-[#C95A49] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )
      ) : filteredBookmarks.length === 0 ? (
        <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-8 text-center space-y-2">
          <p className="text-sm font-medium text-[#D8D8EC]">
            No bookmarked shlokas yet.
          </p>
          <p className="text-xs text-[#8888A4]">
            Click "Bookmark Shloka" next to any verse inside Source Shlokas to save it here for future study.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredBookmarks.map((bm) => (
            <article
              key={bm.id}
              className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-purple-300">
                  <span className="font-semibold">Shloka {bm.ref}</span>
                  <span aria-hidden="true">·</span>
                  <span>{bm.kandaNameEnglish}</span>
                  <span aria-hidden="true">·</span>
                  <span>Sarga {bm.sargaNumber}</span>
                  {bm.meter && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#9E9EB8]">{bm.meter}</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onRemoveBookmark(bm.ref)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#F29C8E] hover:underline cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove Bookmark</span>
                </button>
              </div>

              <p className="font-devanagari text-base leading-relaxed text-[#FFFFFF] whitespace-pre-line">
                {bm.sanskritText}
              </p>

              {bm.tatparya && (
                <p className="font-telugu text-xs leading-relaxed text-[#C4C4DC]">
                  <strong className="text-purple-300">Telugu Meaning:</strong> {bm.tatparya}
                </p>
              )}

              <div>
                <label
                  htmlFor={`note-${bm.ref}`}
                  className="block text-[11px] font-medium text-[#8888A4] mb-1"
                >
                  Personal Study Note
                </label>
                <input
                  id={`note-${bm.ref}`}
                  type="text"
                  value={bm.note ?? ''}
                  onChange={(e) => onUpdateBookmarkNote(bm.ref, e.target.value)}
                  placeholder="Add your study notes or voice-over emphasis cues..."
                  className="w-full rounded-md border border-[#1F1F2E] bg-[#0C0C12] px-3 py-1.5 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
                />
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
