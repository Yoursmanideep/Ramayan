import React, { useState } from 'react';
import { Download, Image as ImageIcon, Loader2, Sliders } from 'lucide-react';
import type {
  AudioSettings,
  DriveAutomationSettings,
  DriveUploadRecord,
  ExtractedSargaSource,
  ExtractionMode,
  PipelineAutomationState,
  ReasoningModelOption,
  ScriptDurationMinutes,
} from '../../types/ramayana';
import { getKandaById } from '../../utils/ramayanaVerification';
import { DriveAutomationPanel } from './DriveAutomationPanel';

interface SettingsPanelProps {
  audioSettings: AudioSettings;
  onAudioSettingsChange: (next: AudioSettings) => void;
  defaultDuration: ScriptDurationMinutes;
  onDefaultDurationChange: (val: ScriptDurationMinutes) => void;
  defaultModel: ReasoningModelOption;
  onDefaultModelChange: (val: ReasoningModelOption) => void;
  activeSource: ExtractedSargaSource | null;
  drivePanelProps?: {
    driveUserEmail: string | null;
    hasDriveToken: boolean;
    isAuthenticatingDrive: boolean;
    driveAuthError: string | null;
    driveSettings: DriveAutomationSettings;
    onDriveSettingsChange: (next: DriveAutomationSettings) => void;
    onConnectOrSwitchDrive: () => void;
    onDisconnectDrive: () => void;
    onOpenFolderPicker: () => void;
    onVerifyFolderPath: () => void;
    isVerifyingFolder: boolean;
    verifiedFolderInfo: {
      folderPathResolved: string;
      webViewLink?: string;
      createdFoldersCount: number;
    } | null;
    folderVerifyError: string | null;
    url: string;
    kandaNumber: number;
    sargaNumber: string;
    extractionMode: ExtractionMode;
    automationState: PipelineAutomationState;
    lastUploadedRecord?: DriveUploadRecord | null;
  };
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  audioSettings,
  onAudioSettingsChange,
  defaultDuration,
  onDefaultDurationChange,
  defaultModel,
  onDefaultModelChange,
  activeSource,
  drivePanelProps,
}) => {
  const [imageSize, setImageSize] = useState<'1K' | '2K' | '4K'>('1K');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '4:3' | '1:1'>('16:9');
  const [customPrompt, setCustomPrompt] = useState('');
  const [imageLoading, setImageLoading] = useState(false);
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);

  const handleGenerateThumbnail = async () => {
    setImageLoading(true);
    setImageError(null);
    try {
      const kandaName = activeSource
        ? activeSource.kandaNameEnglish ?? getKandaById(activeSource.kandaNumber).english
        : 'Bala Kanda';
      const sargaNum = activeSource?.sargaNumber ?? 1;
      const sargaTitle = activeSource?.sargaTitle ?? `Sarga ${sargaNum}`;

      const res = await fetch('/api/audio-studio/generate-thumbnail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kandaName,
          sargaNumber: sargaNum,
          sargaTitle,
          shlokaRange: activeSource?.shlokaRange,
          shlokaMeanings: activeSource?.shlokas?.slice(0, 12).map((s) => ({
            ref: s.ref,
            sanskritText: s.sanskritText,
            meaning: s.englishTranslation || s.englishPadartha || '',
          })),
          customPrompt: customPrompt.trim() || undefined,
          imageSize,
          aspectRatio,
        }),
      });
      const data = (await res.json()) as {
        imageDataUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.imageDataUrl) {
        setImageError(data.error ?? 'Thumbnail generation failed.');
        return;
      }
      setGeneratedImageUrl(data.imageDataUrl);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Thumbnail generation error.');
    } finally {
      setImageLoading(false);
    }
  };

  return (
    <section
      id="settings"
      aria-labelledby="settings-heading"
      className="space-y-6"
    >
      <div className="rounded-xl border border-purple-500/20 bg-[#0C0C12] p-6 md:p-8 space-y-6">
        <div className="flex items-center gap-2.5 pb-4 border-b border-purple-500/15">
          <Sliders className="h-5 w-5 text-purple-400" />
          <div>
            <h2
              id="settings-heading"
              className="font-display-te text-2xl font-semibold text-[#F5F5FA]"
            >
              Narration &amp; Audio Settings
            </h2>
            <p className="text-xs text-[#9E9EB8]">
              Configure default voice, speed, TTS model, audio quality, and script preferences.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label
              htmlFor="settings-voice"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Default Narration Voice
            </label>
            <select
              id="settings-voice"
              value={audioSettings.voiceName}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  voiceName: e.target.value as AudioSettings['voiceName'],
                })
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="Kore">Kore (Natural Telugu · Clear)</option>
              <option value="Charon">Charon (Deep &amp; Resonant)</option>
              <option value="Puck">Puck (Conversational)</option>
              <option value="Fenrir">Fenrir (Strong &amp; Steady)</option>
              <option value="Zephyr">Zephyr (Calm &amp; Gentle)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-tts-model"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              TTS Speech Engine
            </label>
            <select
              id="settings-tts-model"
              value={audioSettings.ttsModel}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  ttsModel: e.target.value as AudioSettings['ttsModel'],
                })
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="auto">
                Auto — Best Available &amp; All 4 TTS Backups (40/day)
              </option>
              <option value="gemini-3.8-flash-lite-tts">
                Standard Long-Form TTS (gemini-3.8-flash-lite-tts)
              </option>
              <option value="gemini-3.8-flash-tts">
                Studio Expressive TTS (gemini-3.8-flash-tts)
              </option>
              <option value="gemini-3.1-flash-tts-preview">
                Backup TTS #2 (gemini-3.1-flash-tts-preview)
              </option>
              <option value="gemini-2.5-flash-preview-tts">
                Backup TTS #3 (gemini-2.5-flash-preview-tts)
              </option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-speed"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Default Speed ({audioSettings.speakingRate.toFixed(2)}x)
            </label>
            <input
              id="settings-speed"
              type="range"
              min={0.85}
              max={1.15}
              step={0.05}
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

          <div>
            <label
              htmlFor="settings-quality"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              MP3 Encoding Quality
            </label>
            <select
              id="settings-quality"
              value={audioSettings.quality}
              onChange={(e) =>
                onAudioSettingsChange({
                  ...audioSettings,
                  quality: e.target.value as AudioSettings['quality'],
                })
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="high">High Quality (192 kbps MP3 · 24 kHz)</option>
              <option value="standard">Standard Quality (128 kbps MP3 · 24 kHz)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-duration"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Default Target Duration
            </label>
            <select
              id="settings-duration"
              value={defaultDuration}
              onChange={(e) =>
                onDefaultDurationChange(Number(e.target.value) as ScriptDurationMinutes)
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value={3}>3 Minutes</option>
              <option value={5}>5 Minutes</option>
              <option value={8}>8 Minutes</option>
              <option value={10}>10 Minutes</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-model"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Default Analysis Model
            </label>
            <select
              id="settings-model"
              value={defaultModel}
              onChange={(e) =>
                onDefaultModelChange(e.target.value as ReasoningModelOption)
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3.5 py-2.5 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="auto">Auto — Best Available + All Backups</option>
              <option value="gemini-4-hydrogen">Standard (gemini-4-hydrogen)</option>
              <option value="gemini-4-carbon">Deep Reasoning (gemini-4-carbon · Paid Key)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Optional YouTube Thumbnail Artwork Studio */}
      <div className="rounded-xl border border-purple-500/20 bg-[#0C0C12] p-6 md:p-8 space-y-4">
        <div className="flex items-center gap-2.5 pb-4 border-b border-purple-500/15">
          <ImageIcon className="h-5 w-5 text-purple-400" />
          <div>
            <h3 className="font-display-te text-xl font-semibold text-[#F5F5FA]">
              YouTube Episode Thumbnail Artwork (Optional)
            </h3>
            <p className="text-xs text-[#9E9EB8]">
              Generate traditional Indian archival artwork for your Sarga video cover (requires billing-enabled API key for 1K/2K/4K image generation).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <span className="block text-xs font-medium text-[#D8D8EC] mb-1.5">
              Resolution
            </span>
            <div className="inline-flex rounded-lg border border-[#1F1F2E] bg-[#08080D] p-1">
              {(['1K', '2K', '4K'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setImageSize(sz)}
                  className={`rounded-md px-3 py-1.5 text-xs font-mono-tabular font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    imageSize === sz
                      ? 'bg-[#1F1F2E] text-purple-300'
                      : 'text-[#8888A4] hover:text-[#F5F5FA]'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="thumbnail-aspect-select"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Aspect Ratio
            </label>
            <select
              id="thumbnail-aspect-select"
              value={aspectRatio}
              onChange={(e) =>
                setAspectRatio(e.target.value as '16:9' | '4:3' | '1:1')
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
            >
              <option value="16:9">16:9 (YouTube Thumbnail)</option>
              <option value="4:3">4:3 (Editorial Card)</option>
              <option value="1:1">1:1 (Square Cover)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="thumbnail-prompt-input"
              className="block text-xs font-medium text-[#D8D8EC] mb-1.5"
            >
              Scene Description (Optional)
            </label>
            <input
              id="thumbnail-prompt-input"
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="e.g., Sage Valmiki conversing with Narada in the forest hermitage..."
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#08080D] px-3 py-2 text-xs text-[#F5F5FA] placeholder-[#6C6C8A] focus:border-purple-500 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleGenerateThumbnail}
          disabled={imageLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-purple-500/45 bg-[#141420] px-4 py-2.5 text-xs font-semibold text-purple-300 hover:border-purple-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {imageLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ImageIcon className="h-3.5 w-3.5" />
          )}
          <span>
            {imageLoading
              ? 'Generating Thumbnail...'
              : `Generate ${imageSize} Thumbnail`}
          </span>
        </button>

        {imageError && <p className="text-xs text-[#F29C8E]">{imageError}</p>}

        {generatedImageUrl && (
          <div className="rounded-lg border border-[#1F1F2E] bg-[#08080D] p-3 space-y-2 max-w-lg">
            <img
              src={generatedImageUrl}
              alt="Generated episode thumbnail"
              referrerPolicy="no-referrer"
              className="w-full rounded-md object-cover max-h-60"
            />
            <a
              href={generatedImageUrl}
              download={`ramayana-sarga-${activeSource?.sargaNumber ?? 1}-${imageSize}.png`}
              className="inline-flex items-center gap-1.5 text-xs text-purple-300 hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Thumbnail PNG</span>
            </a>
          </div>
        )}
      </div>

      {drivePanelProps && (
        <DriveAutomationPanel
          {...drivePanelProps}
          extractedSource={activeSource}
          canRunFullPipeline={false}
          isPipelineBusy={false}
          onRunFullPipeline={() => {}}
          variant="settings"
        />
      )}
    </section>
  );
};
