import React from 'react';
import { CheckCircle2, Circle, Loader2 } from 'lucide-react';
import type {
  AudioGenerationStage,
  GenerationProgressStage,
} from '../../types/ramayana';

interface ProgressPanelProps {
  mode: 'script' | 'audio';
  scriptStage?: GenerationProgressStage;
  audioStage?: AudioGenerationStage;
  detailMessage?: string;
}

const SCRIPT_STEPS: Array<{ stage: GenerationProgressStage; label: string }> = [
  { stage: 'reading_webpage', label: 'Extracting Sanskrit shlokas...' },
  { stage: 'identifying_shlokas', label: 'Verifying Sarga sequence and verse numbering...' },
  { stage: 'analyzing_padaccheda', label: 'Analyzing the verses...' },
  { stage: 'preparing_meanings', label: 'Preparing the complete Telugu narration...' },
  { stage: 'building_voiceover', label: 'Assembling verified voice-over script...' },
];

const AUDIO_STEPS: Array<{ stage: AudioGenerationStage; label: string }> = [
  { stage: 'preparing_narration', label: 'Preparing the complete Telugu narration...' },
  { stage: 'generating_speech', label: 'Generating speech...' },
  { stage: 'combining_segments', label: 'Combining audio segments...' },
  { stage: 'validating_audio', label: 'Validating final audio...' },
  { stage: 'generating_subtitles', label: 'Generating synchronized subtitles from audio...' },
  { stage: 'ready', label: 'Your complete audio and synchronized SRT subtitles are ready.' },
];

export const ProgressPanel: React.FC<ProgressPanelProps> = ({
  mode,
  scriptStage,
  audioStage,
  detailMessage,
}) => {
  const steps = mode === 'audio' ? AUDIO_STEPS : SCRIPT_STEPS;
  const currentKey = mode === 'audio' ? audioStage : scriptStage;
  const activeIdx = steps.findIndex((s) => s.stage === currentKey);

  return (
    <section
      aria-live="polite"
      aria-label={mode === 'audio' ? 'Audio Generation Progress' : 'Script Generation Progress'}
      className="rounded-xl border border-purple-500/30 bg-[#0C0C12] p-6"
    >
      <div className="flex flex-col gap-1 pb-4 border-b border-purple-500/15 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-display-te text-lg font-semibold text-purple-300">
          {mode === 'audio'
            ? 'Generating Complete Continuous Audio'
            : 'Analyzing Shlokas & Generating Telugu Script'}
        </h3>
        {detailMessage && (
          <span className="text-xs text-[#B4B4D0] font-mono-tabular">
            {detailMessage}
          </span>
        )}
      </div>

      <ol className="mt-4 space-y-3">
        {steps.map((step, idx) => {
          const isCompleted = idx < activeIdx || (mode === 'audio' && currentKey === 'ready');
          const isCurrent = idx === activeIdx && currentKey !== 'ready';

          return (
            <li
              key={step.stage}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                isCurrent
                  ? 'bg-[#141420] text-[#FFFFFF] font-medium'
                  : isCompleted
                  ? 'text-[#B4B4D0]'
                  : 'text-[#73675B]'
              }`}
            >
              {isCompleted ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#8FB573]" />
              ) : isCurrent ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-purple-400" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-[#4C4037]" />
              )}
              <span>{step.label}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
