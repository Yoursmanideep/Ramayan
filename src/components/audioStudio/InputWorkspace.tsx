import React, { useRef, useState } from 'react';
import { BookOpen, Link2, Mic, MicOff, Search, Sparkles } from 'lucide-react';
import type {
  ExtractionMode,
  ReasoningModelOption,
  SargaCatalogItem,
  ScriptDurationMinutes,
} from '../../types/ramayana';
import { KANDA_OPTIONS } from '../../utils/ramayanaVerification';

interface InputWorkspaceProps {
  url: string;
  onUrlChange: (url: string) => void;
  extractionMode: ExtractionMode;
  onExtractionModeChange: (mode: ExtractionMode) => void;
  kandaNumber: number;
  onKandaChange: (kandaId: number) => void;
  sargaNumber: string;
  onSargaNumberChange: (val: string) => void;
  shlokaNumber: string;
  onShlokaNumberChange: (val: string) => void;
  durationMinutes: ScriptDurationMinutes;
  onDurationChange: (val: ScriptDurationMinutes) => void;
  languageStyle: string;
  onLanguageStyleChange: (val: string) => void;
  reasoningModel: ReasoningModelOption;
  onReasoningModelChange: (val: ReasoningModelOption) => void;
  catalog: SargaCatalogItem[];
  catalogLoading: boolean;
  isGenerating: boolean;
  isExtractingPreview: boolean;
  sourceVerified: boolean;
  onInspectUrl: () => void;
  onGenerate: () => void;
  onCatalogSelect: (item: SargaCatalogItem) => void;
  onVoiceTranscriptDetected: (
    transcript: string,
    intent: { kandaNumber?: number; sargaNumber?: number } | null
  ) => void;
}

export const InputWorkspace: React.FC<InputWorkspaceProps> = ({
  url,
  onUrlChange,
  extractionMode,
  onExtractionModeChange,
  kandaNumber,
  onKandaChange,
  sargaNumber,
  onSargaNumberChange,
  shlokaNumber,
  onShlokaNumberChange,
  durationMinutes,
  onDurationChange,
  languageStyle,
  onLanguageStyleChange,
  reasoningModel,
  onReasoningModelChange,
  catalog,
  catalogLoading,
  isGenerating,
  isExtractingPreview,
  sourceVerified,
  onInspectUrl,
  onGenerate,
  onCatalogSelect,
  onVoiceTranscriptDetected,
}) => {
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const kandaSargas = catalog.filter((item) => {
    if (item.kandaNumber !== kandaNumber) return false;
    if (!catalogSearch.trim()) return true;
    const q = catalogSearch.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      String(item.sargaNumber).includes(q)
    );
  });

  const canExtract =
    Boolean(url.trim()) ||
    (Number(sargaNumber) > 0 &&
      (extractionMode === 'complete_sarga' || Number(shlokaNumber) > 0));

  const handleToggleRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    setVoiceFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceFeedback('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 200) {
          setVoiceFeedback('Audio recording was too short. Please try again.');
          return;
        }

        setIsTranscribing(true);
        try {
          const arrayBuffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(arrayBuffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64Audio = btoa(binary);

          const res = await fetch('/api/audio-studio/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ base64Audio, mimeType }),
          });
          const data = (await res.json()) as {
            transcript?: string;
            detectedIntent?: { kandaNumber?: number; sargaNumber?: number } | null;
            error?: string;
          };

          if (!res.ok) {
            setVoiceFeedback(data.error ?? 'Voice transcription failed.');
            return;
          }

          const transcript = data.transcript ?? '';
          setVoiceFeedback(
            transcript
              ? `Recognized voice query: "${transcript}"`
              : 'No speech detected in the recording.'
          );
          if (transcript) {
            onVoiceTranscriptDetected(transcript, data.detectedIntent ?? null);
          }
        } catch (err) {
          setVoiceFeedback(
            err instanceof Error ? err.message : 'Error sending recorded audio.'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setVoiceFeedback('Microphone permission was denied.');
    }
  };

  return (
    <section
      id="source-input"
      aria-labelledby="input-section-heading"
      className="scroll-mt-24 rounded-xl border border-purple-500/20 bg-[#0C0C12] p-6 md:p-8"
    >
      <div className="flex flex-col gap-2 pb-6 border-b border-purple-500/15 md:flex-row md:items-end md:justify-between">
        <div>
          <h2
            id="input-section-heading"
            className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
          >
            Source Sarga Input
          </h2>
          <p className="mt-1 text-sm text-[#9E9EB8]">
            Provide an individual shloka URL or a Sarga webpage URL from IIT Kanpur Valmiki Ramayana (heritage.iitk.ac.in/VRAM/).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleToggleRecording}
            disabled={isTranscribing || isGenerating}
            className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isRecording
                ? 'border-[#C95A49] bg-[#C95A49]/15 text-[#F7CFC9]'
                : 'border-purple-500/30 bg-[#141420] text-purple-300 hover:border-purple-500'
            }`}
          >
            {isRecording ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            <span>
              {isRecording
                ? 'Stop Recording'
                : isTranscribing
                ? 'Transcribing Voice...'
                : 'Voice Search Sarga'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowCatalog((v) => !v)}
            aria-expanded={showCatalog}
            className="inline-flex items-center gap-2 rounded-md border border-purple-500/30 bg-[#141420] px-3.5 py-2 text-xs font-medium text-[#F5F5FA] hover:border-purple-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5 text-purple-400" />
            <span>Browse Sarga Index</span>
          </button>
        </div>
      </div>

      {voiceFeedback && (
        <div className="mt-4 rounded-lg border border-purple-500/25 bg-[#141420] px-4 py-2.5 text-sm text-purple-300">
          {voiceFeedback}
        </div>
      )}

      {showCatalog && (
        <div className="mt-5 rounded-lg border border-purple-500/20 bg-[#0A0A10] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
            <div className="text-sm font-medium text-[#F5F5FA]">
              {KANDA_OPTIONS.find((k) => k.id === kandaNumber)?.english} — Available Sargas
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8888A4]" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Search Sarga number or topic..."
                aria-label="Search Sarga"
                className="w-full rounded-md border border-[#1F1F2E] bg-[#0C0C12] py-1.5 pl-9 pr-3 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
              />
            </div>
          </div>

          {catalogLoading ? (
            <p className="py-4 text-xs text-[#9E9EB8]">
              Loading Sarga catalog from heritage.iitk.ac.in...
            </p>
          ) : kandaSargas.length === 0 ? (
            <p className="py-4 text-xs text-[#9E9EB8]">
              No matching Sargas found in this Kanda.
            </p>
          ) : (
            <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {kandaSargas.map((item) => (
                <button
                  key={item.sectionId}
                  type="button"
                  onClick={() => {
                    onCatalogSelect(item);
                    setShowCatalog(false);
                  }}
                  className="flex flex-col items-start rounded-md border border-[#1F1F2E] bg-[#0C0C12] p-2.5 text-left hover:border-purple-500/60 hover:bg-[#141420] transition-colors cursor-pointer"
                >
                  <span className="font-mono-tabular text-xs font-semibold text-purple-300">
                    Sarga {item.sargaNumber}
                  </span>
                  <span className="mt-1 line-clamp-2 text-xs text-[#C4C4DC]">
                    {item.title.replace(/^Sarga\s*\d+\s*—\s*/i, '').replace(/^सर्गः\s*\d+\s*—\s*Sarga\s*\d+\s*—\s*/i, '')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-6 space-y-5">
        {/* Extraction Mode Selection */}
        <div className="rounded-lg border border-[#1F1F2E] bg-[#0A0A10] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <span className="block text-sm font-medium text-[#D8D8EC]">
                Extraction Mode
              </span>
              <p className="mt-0.5 text-xs text-[#8888A4]">
                {extractionMode === 'exact_shloka'
                  ? 'Extracts only the single requested Sanskrit shloka Moolam (e.g., 1.1.2).'
                  : 'Extracts every shloka Moolam in exact sequence across the full Sarga boundary.'}
              </p>
            </div>

            <div
              role="radiogroup"
              aria-label="Extraction Mode"
              className="inline-flex rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1 self-start sm:self-center"
            >
              <button
                type="button"
                role="radio"
                aria-checked={extractionMode === 'exact_shloka'}
                onClick={() => onExtractionModeChange('exact_shloka')}
                className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  extractionMode === 'exact_shloka'
                    ? 'bg-purple-600 text-white'
                    : 'text-[#B4B4D0] hover:text-[#F5F5FA]'
                }`}
              >
                Exact Shloka
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={extractionMode === 'complete_sarga'}
                onClick={() => onExtractionModeChange('complete_sarga')}
                className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  extractionMode === 'complete_sarga'
                    ? 'bg-purple-600 text-white'
                    : 'text-[#B4B4D0] hover:text-[#F5F5FA]'
                }`}
              >
                Complete Sarga
              </button>
            </div>
          </div>
        </div>

        <div>
          <label
            htmlFor="vram-url-input"
            className="block text-sm font-medium text-[#D8D8EC] mb-2"
          >
            Website URL
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#8888A4]" />
              <input
                id="vram-url-input"
                type="url"
                value={url}
                onChange={(e) => onUrlChange(e.target.value)}
                placeholder="Paste Valmiki Ramayana webpage URL here..."
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] py-3 pl-10 pr-4 text-sm text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onInspectUrl}
              disabled={isExtractingPreview || isGenerating || !canExtract}
              className="rounded-lg border border-purple-500/50 bg-[#141420] px-4 py-3 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isExtractingPreview ? 'Extracting...' : 'Extract Sanskrit Shlokas'}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-[#8888A4] break-words">
            Examples: https://heritage.iitk.ac.in/VRAM/1.1.2 (Exact Shloka) or https://heritage.iitk.ac.in/VRAM/section/761 (Bala Kanda Sarga 1)
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <label
              htmlFor="kanda-select"
              className="block text-sm font-medium text-[#D8D8EC] mb-2"
            >
              Kanda (1–7)
            </label>
            <select
              id="kanda-select"
              value={kandaNumber}
              onChange={(e) => onKandaChange(Number(e.target.value))}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] pl-3.5 pr-8 py-2.5 text-sm text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              {KANDA_OPTIONS.map((kanda) => (
                <option key={kanda.id} value={kanda.id}>
                  {kanda.id}. {kanda.english}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="sarga-number-input"
              className="block text-sm font-medium text-[#D8D8EC] mb-2"
            >
              Sarga
            </label>
            <input
              id="sarga-number-input"
              type="number"
              min={1}
              max={200}
              value={sargaNumber}
              onChange={(e) => onSargaNumberChange(e.target.value)}
              placeholder="1"
              className="font-mono-tabular w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2.5 text-sm text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="shloka-number-input"
              className="block text-sm font-medium text-[#D8D8EC] mb-2"
            >
              Shloka
            </label>
            <input
              id="shloka-number-input"
              type="number"
              min={1}
              max={300}
              value={shlokaNumber}
              onChange={(e) => onShlokaNumberChange(e.target.value)}
              placeholder={extractionMode === 'exact_shloka' ? 'e.g. 4' : 'All'}
              className="font-mono-tabular w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2.5 text-sm text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-2">
            <label
              htmlFor="duration-select"
              className="block text-sm font-medium text-[#D8D8EC] mb-2"
            >
              Duration
            </label>
            <select
              id="duration-select"
              value={durationMinutes}
              onChange={(e) =>
                onDurationChange(Number(e.target.value) as ScriptDurationMinutes)
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] pl-3 pr-7 py-2.5 text-sm text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value={3}>3 Min</option>
              <option value={5}>5 Min</option>
              <option value={8}>8 Min</option>
              <option value={10}>10 Min</option>
            </select>
          </div>

          <div className="lg:col-span-3">
            <label
              htmlFor="language-select"
              className="block text-sm font-medium text-[#D8D8EC] mb-2"
            >
              Language
            </label>
            <select
              id="language-select"
              value={languageStyle}
              onChange={(e) => onLanguageStyleChange(e.target.value)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] pl-3 pr-7 py-2.5 text-sm text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="simple_conversational_telugu">
                Simple, conversational Telugu
              </option>
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-4 pt-2 border-t border-purple-500/15 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs text-[#9E9EB8]">Analysis Model:</span>
            <div className="flex flex-wrap max-w-full gap-1 rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1">
              <button
                type="button"
                onClick={() => onReasoningModelChange('auto')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  reasoningModel === 'auto'
                    ? 'bg-[#1F1F2E] text-purple-300'
                    : 'text-[#8888A4] hover:text-[#F5F5FA]'
                }`}
              >
                Auto (Best + Backups)
              </button>
              <button
                type="button"
                onClick={() => onReasoningModelChange('gemini-4-hydrogen')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  reasoningModel === 'gemini-4-hydrogen'
                    ? 'bg-[#1F1F2E] text-purple-300'
                    : 'text-[#8888A4] hover:text-[#F5F5FA]'
                }`}
              >
                Standard (gemini-4-hydrogen)
              </button>
              <button
                type="button"
                onClick={() => onReasoningModelChange('gemini-4-carbon')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-normal sm:whitespace-nowrap text-left shrink-0 cursor-pointer ${
                  reasoningModel === 'gemini-4-carbon'
                    ? 'bg-[#1F1F2E] text-purple-300'
                    : 'text-[#8888A4] hover:text-[#F5F5FA]'
                }`}
              >
                Deep Reasoning (gemini-4-carbon · Paid Key)
              </button>
            </div>
          </div>

          <div className="flex flex-col items-start lg:items-end gap-1.5">
            <button
              type="button"
              onClick={onGenerate}
              disabled={isGenerating || !sourceVerified}
              className="inline-flex items-center justify-center gap-2.5 rounded-lg bg-purple-600 px-6 py-3.5 text-sm font-bold text-white hover:bg-purple-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-400"
            >
              <Sparkles className="h-4 w-4" />
              <span>Generate Telugu Script</span>
            </button>
            {!sourceVerified && (
              <span className="text-[11px] text-[#9E9EB8]">
                Extract shlokas and click &ldquo;Verify Extracted Shlokas&rdquo; below to enable script generation.
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
