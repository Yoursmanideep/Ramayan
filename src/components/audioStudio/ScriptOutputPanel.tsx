import React, { useState } from 'react';
import {
  BookmarkCheck,
  BookOpenText,
  Check,
  CheckCheck,
  Copy,
  FileDown,
  FileText,
  Headphones,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { ExtractedSargaSource } from '../../types/ramayana';
import { countWords, getKandaById } from '../../utils/ramayanaVerification';

interface ScriptOutputPanelProps {
  script: string;
  onScriptEdit: (val: string) => void;
  source: ExtractedSargaSource;
  modelUsed: string;
  durationMinutes: number;
  isRegenerating: boolean;
  isGeneratingAudio: boolean;
  onCopyScript: () => Promise<void>;
  onDownloadTxt: () => void;
  onDownloadDocx: () => Promise<void>;
  onRegenerate: () => void;
  onShowSourceShlokas: () => void;
  onVerifyScript: () => void;
  onSaveToHistory: () => void;
  onGenerateCompleteAudio: () => void;
}

export const ScriptOutputPanel: React.FC<ScriptOutputPanelProps> = ({
  script,
  onScriptEdit,
  source,
  modelUsed,
  durationMinutes,
  isRegenerating,
  isGeneratingAudio,
  onCopyScript,
  onDownloadTxt,
  onDownloadDocx,
  onRegenerate,
  onShowSourceShlokas,
  onVerifyScript,
  onSaveToHistory,
  onGenerateCompleteAudio,
}) => {
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [downloadingDocx, setDownloadingDocx] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'teleprompter'>('edit');

  const wordCount = countWords(script);
  const kandaNameEnglish =
    source.kandaNameEnglish ?? getKandaById(source.kandaNumber).english;

  const handleCopy = async () => {
    await onCopyScript();
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  };

  const handleSave = () => {
    onSaveToHistory();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2200);
  };

  const handleDocx = async () => {
    setDownloadingDocx(true);
    try {
      await onDownloadDocx();
    } finally {
      setDownloadingDocx(false);
    }
  };

  return (
    <section
      id="script-output"
      aria-labelledby="output-heading"
      className="scroll-mt-24 rounded-xl border border-purple-500/25 bg-[#0C0C12] p-6 md:p-8"
    >
      <div className="flex flex-col gap-4 pb-5 border-b border-purple-500/15 md:flex-row md:items-center md:justify-between">
        <div>
          <h2
            id="output-heading"
            className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
          >
            Generated Telugu Voice-Over Script
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9E9EB8] font-mono-tabular">
            <span>{kandaNameEnglish}</span>
            <span aria-hidden="true">·</span>
            <span>Sarga {source.sargaNumber}</span>
            <span aria-hidden="true">·</span>
            <span>{source.shlokas.length} Shlokas</span>
            <span aria-hidden="true">·</span>
            <span>{wordCount} Words</span>
            <span aria-hidden="true">·</span>
            <span>{durationMinutes} Min Target</span>
            <span aria-hidden="true">·</span>
            <span>{modelUsed}</span>
          </div>
        </div>

        <div className="inline-flex self-start rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1">
          <button
            type="button"
            onClick={() => setViewMode('edit')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'edit'
                ? 'bg-[#1F1F2E] text-purple-300'
                : 'text-[#8888A4] hover:text-[#F5F5FA]'
            }`}
          >
            Edit Script
          </button>
          <button
            type="button"
            onClick={() => setViewMode('teleprompter')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'teleprompter'
                ? 'bg-[#1F1F2E] text-purple-300'
                : 'text-[#8888A4] hover:text-[#F5F5FA]'
            }`}
          >
            Voice-Over Reading View
          </button>
        </div>
      </div>

      {source.discrepancies.length > 0 && (
        <div className="mt-4 rounded-lg border border-purple-500/25 bg-[#141420] p-4 text-xs text-[#D8D8EC] space-y-1">
          <p className="font-semibold text-purple-300">Source Verification Notes:</p>
          {source.discrepancies.map((item, idx) => (
            <p key={idx} className="leading-relaxed">
              {item}
            </p>
          ))}
        </div>
      )}

      {/* Action Buttons */}
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onGenerateCompleteAudio}
          disabled={isGeneratingAudio || !script.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Headphones className="h-3.5 w-3.5" />
          <span>{isGeneratingAudio ? 'Generating Complete Audio...' : 'Generate Complete Audio'}</span>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? <CheckCheck className="h-3.5 w-3.5 text-[#8FB573]" /> : <Copy className="h-3.5 w-3.5 text-purple-400" />}
          <span>{copied ? 'Copied' : 'Copy Script'}</span>
        </button>

        <button
          type="button"
          onClick={onDownloadTxt}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileText className="h-3.5 w-3.5 text-purple-400" />
          <span>Download TXT</span>
        </button>

        <button
          type="button"
          onClick={handleDocx}
          disabled={downloadingDocx}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileDown className="h-3.5 w-3.5 text-purple-400" />
          <span>{downloadingDocx ? 'Preparing DOCX...' : 'Download DOCX'}</span>
        </button>

        <button
          type="button"
          onClick={onRegenerate}
          disabled={isRegenerating}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-purple-400 ${isRegenerating ? 'animate-spin' : ''}`} />
          <span>Regenerate Script</span>
        </button>

        <button
          type="button"
          onClick={onShowSourceShlokas}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <BookOpenText className="h-3.5 w-3.5 text-purple-400" />
          <span>Show Source Shlokas</span>
        </button>

        <button
          type="button"
          onClick={onVerifyScript}
          className="inline-flex items-center gap-2 rounded-lg border border-purple-500/45 bg-[#141420] px-4 py-2.5 text-xs font-semibold text-purple-300 hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Verify Script</span>
        </button>

        <button
          type="button"
          onClick={handleSave}
          className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#141420] px-4 py-2.5 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <BookmarkCheck className="h-3.5 w-3.5 text-purple-400" />
          <span>{savedNotice ? 'Saved to History' : 'Save to History'}</span>
        </button>
      </div>

      {/* Large Readable Telugu Narration Script Editor / Reading View */}
      <div className="mt-5">
        {viewMode === 'edit' ? (
          <div>
            <label htmlFor="final-telugu-script-textarea" className="sr-only">
              Telugu Voice-Over Script Text
            </label>
            <textarea
              id="final-telugu-script-textarea"
              value={script}
              onChange={(e) => onScriptEdit(e.target.value)}
              rows={24}
              className="font-telugu w-full rounded-xl border border-[#1F1F2E] bg-[#08080D] p-5 md:p-6 text-base leading-[1.85] text-[#F5F5FA] focus:border-purple-500 focus:outline-none resize-y"
            />
          </div>
        ) : (
          <div className="rounded-xl border border-[#1F1F2E] bg-[#08080D] p-6 md:p-8 max-h-[680px] overflow-y-auto">
            <div className="mx-auto max-w-2xl space-y-5 font-telugu text-lg leading-[1.95] text-[#F5F5FA] whitespace-pre-wrap">
              {script}
            </div>
          </div>
        )}
      </div>

      {(copied || savedNotice) && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#8FB573]">
          <Check className="h-3.5 w-3.5" />
          <span>
            {copied
              ? 'Full Telugu script copied to clipboard.'
              : 'Script saved to Script History.'}
          </span>
        </p>
      )}
    </section>
  );
};
