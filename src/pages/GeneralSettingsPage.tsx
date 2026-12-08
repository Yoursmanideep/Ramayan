import { useState } from 'react';
import { Eye, RotateCcw, Save } from 'lucide-react';
import type { GeneralSettings, StudioConfig } from '../shared/types';

interface GeneralSettingsPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
  onResetDefaults: () => Promise<StudioConfig>;
}

export function GeneralSettingsPage({
  config,
  onSaveConfig,
  onResetDefaults,
}: GeneralSettingsPageProps) {
  const [settings, setSettings] = useState<GeneralSettings>(config.generalSettings);
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const updateField = <K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setStatusMessage(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      await onSaveConfig({ ...config, generalSettings: settings });
      setStatusMessage('Studio export and automation settings saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const fresh = await onResetDefaults();
      setSettings(fresh.generalSettings);
      setStatusMessage('Restored default export and automation settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#242A38] bg-[#141821] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            General Render &amp; Pipeline Settings
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Saved settings persist across sessions and apply automatically to every future queued
            video.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2D3548] bg-[#1A202C] px-3.5 py-2 text-sm font-medium text-[#CBD5E1] hover:bg-[#242A38]"
          >
            <Eye className="h-4 w-4" />
            <span>{showPreview ? 'Hide Preview' : 'Preview Settings'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleReset}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2D3548] bg-[#1A202C] px-3.5 py-2 text-sm font-medium text-[#CBD5E1] hover:bg-[#242A38]"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Restore Defaults</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </section>

      {statusMessage && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-4 py-3 text-sm text-emerald-300">
          <span>{statusMessage}</span>
          {config.lastSavedAt && (
            <span className="font-mono text-xs tabular-nums">
              Last saved: {new Date(config.lastSavedAt).toLocaleString()}
            </span>
          )}
        </div>
      )}

      {!statusMessage && config.lastSavedAt && (
        <div className="text-right font-mono text-xs tabular-nums text-[#64748B]">
          Last saved: {new Date(config.lastSavedAt).toLocaleString()}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Image &amp; Video Export</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="gen-scaling" className="block text-xs font-medium text-[#94A3B8]">
                Image Scaling Mode
              </label>
              <select
                id="gen-scaling"
                value={settings.imageScalingMode}
                onChange={(e) =>
                  updateField(
                    'imageScalingMode',
                    e.target.value as GeneralSettings['imageScalingMode']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="fit">Scale Entire Image to Fit</option>
                <option value="fill">Scale Full Frame with Crop</option>
                <option value="crop">Center Crop (1:1 Pixel)</option>
                <option value="stretch">Stretch to Frame</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-pos" className="block text-xs font-medium text-[#94A3B8]">
                Image Positioning
              </label>
              <select
                id="gen-pos"
                value={settings.imagePositioning}
                onChange={(e) =>
                  updateField(
                    'imagePositioning',
                    e.target.value as GeneralSettings['imagePositioning']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="center">Center</option>
                <option value="top">Top Aligned</option>
                <option value="bottom">Bottom Aligned</option>
                <option value="ken-burns-subtle">Subtle Pan &amp; Zoom</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-res" className="block text-xs font-medium text-[#94A3B8]">
                Video Resolution
              </label>
              <select
                id="gen-res"
                value={settings.videoResolution}
                onChange={(e) =>
                  updateField(
                    'videoResolution',
                    e.target.value as GeneralSettings['videoResolution']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm text-[#F8FAFC]"
              >
                <option value="1920x1080">1920x1080 (Full HD)</option>
                <option value="3840x2160">3840x2160 (4K UHD)</option>
                <option value="1280x720">1280x720 (HD)</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-fps" className="block text-xs font-medium text-[#94A3B8]">
                Frame Rate
              </label>
              <select
                id="gen-fps"
                value={settings.frameRate}
                onChange={(e) =>
                  updateField('frameRate', Number(e.target.value) as GeneralSettings['frameRate'])
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              >
                <option value={24}>24 fps</option>
                <option value={25}>25 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-quality" className="block text-xs font-medium text-[#94A3B8]">
                Render Quality
              </label>
              <select
                id="gen-quality"
                value={settings.renderQuality}
                onChange={(e) =>
                  updateField('renderQuality', e.target.value as GeneralSettings['renderQuality'])
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="master">Master (High Bitrate H.264)</option>
                <option value="high">High (Recommended MP4)</option>
                <option value="medium">Medium (Fast Upload)</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-format" className="block text-xs font-medium text-[#94A3B8]">
                Export Format
              </label>
              <input
                id="gen-format"
                type="text"
                readOnly
                value={settings.exportFormat.toUpperCase()}
                className="mt-1.5 w-full rounded-lg border border-[#242A38] bg-[#0D1016] px-3 py-2 font-mono text-sm text-[#94A3B8]"
              />
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Audio, Naming &amp; Polling</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="gen-acodec" className="block text-xs font-medium text-[#94A3B8]">
                Audio Codec
              </label>
              <select
                id="gen-acodec"
                value={settings.audioCodec}
                onChange={(e) =>
                  updateField('audioCodec', e.target.value as GeneralSettings['audioCodec'])
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm uppercase text-[#F8FAFC]"
              >
                <option value="aac">AAC</option>
                <option value="pcm">Linear PCM</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-asample" className="block text-xs font-medium text-[#94A3B8]">
                Sample Rate
              </label>
              <select
                id="gen-asample"
                value={settings.audioSampleRate}
                onChange={(e) =>
                  updateField(
                    'audioSampleRate',
                    Number(e.target.value) as GeneralSettings['audioSampleRate']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              >
                <option value={48000}>48000 Hz</option>
                <option value={44100}>44100 Hz</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-abitrate" className="block text-xs font-medium text-[#94A3B8]">
                Audio Bitrate
              </label>
              <select
                id="gen-abitrate"
                value={settings.audioBitrateKbps}
                onChange={(e) =>
                  updateField(
                    'audioBitrateKbps',
                    Number(e.target.value) as GeneralSettings['audioBitrateKbps']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              >
                <option value={320}>320 kbps</option>
                <option value={256}>256 kbps</option>
                <option value={192}>192 kbps</option>
              </select>
            </div>

            <div>
              <label htmlFor="gen-poll" className="block text-xs font-medium text-[#94A3B8]">
                Drive Poll Interval (sec)
              </label>
              <input
                id="gen-poll"
                type="number"
                min={10}
                max={3600}
                value={settings.autoPollIntervalSec}
                onChange={(e) => updateField('autoPollIntervalSec', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="gen-naming" className="block text-xs font-medium text-[#94A3B8]">
                Output Naming Convention
              </label>
              <input
                id="gen-naming"
                type="text"
                readOnly
                value={settings.outputNamingConvention}
                className="mt-1.5 w-full rounded-lg border border-[#242A38] bg-[#0D1016] px-3 py-2 font-mono text-xs text-[#CBD5E1]"
              />
              <div className="mt-1 text-xs text-[#64748B]">
                Example: S1_Sh3.png produces S1_Sh3_Project.drp and S1_Sh3_Final.mp4.
              </div>
            </div>
          </div>
        </section>
      </div>

      {showPreview && (
        <section className="rounded-xl border border-blue-500/30 bg-[#11151E] p-6">
          <h3 className="text-sm font-semibold text-blue-300">Active Configuration Snapshot</h3>
          <pre className="mt-3 overflow-x-auto font-mono text-xs text-[#CBD5E1]">
            {JSON.stringify(
              {
                generalSettings: settings,
                driveFolders: config.driveFolders,
                templateTimeline: `${config.templateMapping.projectName} -> ${config.templateMapping.timelineName}`,
                subtitleFont: `${config.subtitleSettings.fontFamily} ${config.subtitleSettings.fontSize}px`,
              },
              null,
              2
            )}
          </pre>
        </section>
      )}
    </div>
  );
}
