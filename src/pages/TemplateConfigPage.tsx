import { useState } from 'react';
import { Film, Music, Save, Sparkles } from 'lucide-react';
import type { LayerSettings, StudioConfig, TemplateMapping } from '../shared/types';

interface TemplateConfigPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
}

export function TemplateConfigPage({ config, onSaveConfig }: TemplateConfigPageProps) {
  const [layers, setLayers] = useState<LayerSettings>(config.layerSettings);
  const [mapping, setMapping] = useState<TemplateMapping>(config.templateMapping);
  const [introAudioEnabled, setIntroAudioEnabled] = useState<boolean>(
    config.generalSettings.introAudioEnabled
  );
  const [transitionType, setTransitionType] = useState<'none' | 'fade'>(
    config.generalSettings.transitionType
  );
  const [transitionDurationSec, setTransitionDurationSec] = useState<number>(
    config.generalSettings.transitionDurationSec
  );
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setSavedBanner(null);
    setErrorBanner(null);
    try {
      await onSaveConfig({
        ...config,
        layerSettings: layers,
        templateMapping: mapping,
        generalSettings: {
          ...config.generalSettings,
          introAudioEnabled,
          transitionType,
          transitionDurationSec,
        },
      });
      setSavedBanner('Layer, timeline, and transition settings saved for all future renders.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save layer & timeline settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            Timeline &amp; Layer Behavior (FFmpeg + Resolve)
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Configure how <code className="font-mono text-xs">LAYER/layer_audio.mp3</code> and{' '}
            <code className="font-mono text-xs">LAYER/layer_video.mp4</code> behave during the main
            image section (defaults matched to your reference Resolve project: 24 fps, 35% layer
            video opacity, silent outro).
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-50 shrink-0"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Layer & Timeline Rules'}</span>
        </button>
      </section>

      {errorBanner && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          {errorBanner}
        </div>
      )}

      {savedBanner && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-4 py-3 text-sm text-emerald-300">
          {savedBanner}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Layer Audio */}
        <section className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Music className="h-4 w-4 text-purple-400" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                LAYER / layer_audio.mp3
              </h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={layers.audio.enabled}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    audio: { ...prev.audio, enabled: e.target.checked },
                  }))
                }
                className="rounded border-[#242438] bg-[#0A0A10]"
              />
              <span>Enabled</span>
            </label>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Starts when the main image starts and stretches cleanly to match the main image
            duration. Excluded from intro and outro.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">
                Layer Audio Volume ({Math.round(layers.audio.volume * 100)}%)
              </label>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={layers.audio.volume}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    audio: { ...prev.audio, volume: Number(e.target.value) },
                  }))
                }
                className="mt-2.5 w-full accent-purple-500"
              />
            </div>

            <div className="flex items-center pt-4">
              <label className="inline-flex items-center gap-2 text-xs text-[#E2E8F0]">
                <input
                  type="checkbox"
                  checked={layers.audio.preservePitch}
                  onChange={(e) =>
                    setLayers((prev) => ({
                      ...prev,
                      audio: { ...prev.audio, preservePitch: e.target.checked },
                    }))
                  }
                  className="rounded border-[#242438] bg-[#0A0A10]"
                />
                <span>Preserve pitch when stretching (Rubberband)</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Fade-In (seconds)</label>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={layers.audio.fadeInSec}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    audio: { ...prev.audio, fadeInSec: Number(e.target.value) },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Fade-Out (seconds)</label>
              <input
                type="number"
                min={0}
                max={30}
                step={0.5}
                value={layers.audio.fadeOutSec}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    audio: { ...prev.audio, fadeOutSec: Number(e.target.value) },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>
          </div>
        </section>

        {/* Layer Video */}
        <section className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-purple-400" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                LAYER / layer_video.mp4
              </h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={layers.video.enabled}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: { ...prev.video, enabled: e.target.checked },
                  }))
                }
                className="rounded border-[#242438] bg-[#0A0A10]"
              />
              <span>Enabled</span>
            </label>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Starts when the main image starts, loops automatically if shorter than the main image,
            and trims precisely when main audio finishes.
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">
                Overlay Opacity ({Math.round(layers.video.opacity * 100)}%)
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={layers.video.opacity}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: { ...prev.video, opacity: Number(e.target.value) },
                  }))
                }
                className="mt-2.5 w-full accent-purple-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Blend Mode</label>
              <select
                value={layers.video.blendMode}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: {
                      ...prev.video,
                      blendMode: e.target.value as LayerSettings['video']['blendMode'],
                    },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="normal">Normal (Alpha Opacity)</option>
                <option value="screen">Screen</option>
                <option value="add">Add (Glow / Embers)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Scaling Mode</label>
              <select
                value={layers.video.scaleMode}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: {
                      ...prev.video,
                      scaleMode: e.target.value as LayerSettings['video']['scaleMode'],
                    },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="fill">Fill Frame (Cover)</option>
                <option value="fit">Fit Inside Box</option>
                <option value="stretch">Stretch</option>
                <option value="custom">Custom Scale %</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Scale Size (%)</label>
              <input
                type="number"
                min={10}
                max={200}
                value={layers.video.scalePct}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: { ...prev.video, scalePct: Number(e.target.value) },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">Position Preset</label>
              <select
                value={layers.video.positionPreset}
                onChange={(e) =>
                  setLayers((prev) => ({
                    ...prev,
                    video: {
                      ...prev.video,
                      positionPreset: e.target.value as LayerSettings['video']['positionPreset'],
                    },
                  }))
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="center">Center</option>
                <option value="top-left">Top-Left</option>
                <option value="top-right">Top-Right</option>
                <option value="bottom-left">Bottom-Left</option>
                <option value="bottom-right">Bottom-Right</option>
                <option value="custom">Custom X / Y</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Offset X (px)</label>
                <input
                  type="number"
                  value={layers.video.offsetX}
                  onChange={(e) =>
                    setLayers((prev) => ({
                      ...prev,
                      video: { ...prev.video, offsetX: Number(e.target.value) },
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">Offset Y (px)</label>
                <input
                  type="number"
                  value={layers.video.offsetY}
                  onChange={(e) =>
                    setLayers((prev) => ({
                      ...prev,
                      video: { ...prev.video, offsetY: Number(e.target.value) },
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Intro, Outro & Transitions */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-purple-400" />
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            Intro, Silent Outro &amp; Segment Transitions
          </h2>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8]">
              Detected Intro Duration (sec)
            </label>
            <input
              type="number"
              min={0}
              step={0.1}
              value={mapping.introDurationSec}
              onChange={(e) =>
                setMapping((prev) => ({ ...prev, introDurationSec: Number(e.target.value) }))
              }
              className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8]">
              Detected Outro Duration (sec)
            </label>
            <input
              type="number"
              min={0}
              step={0.1}
              value={mapping.conclusionDurationSec}
              onChange={(e) =>
                setMapping((prev) => ({ ...prev, conclusionDurationSec: Number(e.target.value) }))
              }
              className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8]">Transition Type</label>
            <select
              value={transitionType}
              onChange={(e) => setTransitionType(e.target.value as 'none' | 'fade')}
              className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
            >
              <option value="none">Direct Cut (Matches DRP)</option>
              <option value="fade">Crossfade</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8]">
              Transition Duration (sec)
            </label>
            <input
              type="number"
              min={0.1}
              max={5}
              step={0.1}
              disabled={transitionType === 'none'}
              value={transitionDurationSec}
              onChange={(e) => setTransitionDurationSec(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC] disabled:opacity-45"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1]">
            <input
              type="checkbox"
              checked={introAudioEnabled}
              onChange={(e) => setIntroAudioEnabled(e.target.checked)}
              className="rounded border-[#242438] bg-[#0A0A10]"
            />
            <span>
              Mix embedded audio from <code className="font-mono">STATIC/intro/intro.mp4</code>{' '}
              under main narration (off by default, matching your muted Track A1 in Resolve)
            </span>
          </label>
        </div>
      </section>
    </div>
  );
}
