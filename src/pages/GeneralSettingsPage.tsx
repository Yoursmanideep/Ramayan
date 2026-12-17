import { useEffect, useState } from 'react';
import { BookmarkCheck, Eye, KeyRound, RotateCcw, Save } from 'lucide-react';
import type { GeneralSettings, StudioConfig } from '../shared/types';

interface GeneralSettingsPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
  onSaveAsDefaults: (next: StudioConfig) => Promise<void>;
  onResetDefaults: (mode?: 'custom' | 'factory') => Promise<StudioConfig>;
}

export function GeneralSettingsPage({
  config,
  onSaveConfig,
  onSaveAsDefaults,
  onResetDefaults,
}: GeneralSettingsPageProps) {
  const [settings, setSettings] = useState<GeneralSettings>(config.generalSettings);
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiKeyInfo, setGeminiKeyInfo] = useState<{
    configured: boolean;
    source: string;
    masked: string | null;
  } | null>(null);
  const [geminiKeyNotice, setGeminiKeyNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/secrets/gemini-key')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setGeminiKeyInfo(data);
      })
      .catch(() => {});
  }, []);

  const handleSaveGeminiKey = async () => {
    setGeminiKeyNotice(null);
    const res = await fetch('/api/secrets/gemini-key', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: geminiKeyInput.trim() }),
    });
    const data = await res.json();
    if (res.ok) {
      setGeminiKeyInfo({
        configured: Boolean(data.configured),
        source: data.source || 'database',
        masked: data.masked || null,
      });
      setGeminiKeyInput('');
      setGeminiKeyNotice(
        data.configured
          ? 'Gemini API Key saved to SQLite and activated for Stage 1 & Stage 3 immediately.'
          : 'Cleared database Gemini API Key override (using .env if set).'
      );
    }
  };

  const updateField = <K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await onSaveConfig({ ...config, generalSettings: settings });
      setStatusMessage('Studio export and automation settings saved.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDefaults = async () => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await onSaveAsDefaults({ ...config, generalSettings: settings });
      setStatusMessage('Saved current export & pipeline settings as your personal default.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save personal defaults.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const fresh = await onResetDefaults('custom');
      setSettings(fresh.generalSettings);
      setStatusMessage('Restored saved default export and automation settings.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to restore defaults.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            General Render &amp; Pipeline Settings
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Saved settings persist in SQLite and apply automatically to every batch-discovered
            project.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#242438] bg-[#141420] px-3.5 py-2 text-sm font-medium text-[#CBD5E1] hover:bg-[#1F1F2E]"
          >
            <Eye className="h-4 w-4" />
            <span>{showPreview ? 'Hide Preview' : 'Preview Settings'}</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleReset}
            className="inline-flex items-center gap-2 rounded-lg border border-[#242438] bg-[#141420] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1F1F2E]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restore Defaults</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDefaults}
            className="inline-flex items-center gap-2 rounded-lg border border-purple-500/40 bg-purple-600/20 px-3 py-2 text-xs font-medium text-purple-200 hover:bg-purple-600/30"
          >
            <BookmarkCheck className="h-3.5 w-3.5" />
            <span>Save as My Default</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </section>

      {errorMessage && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          {errorMessage}
        </div>
      )}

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Image &amp; Video Export</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="gen-engine" className="block text-xs font-medium text-[#94A3B8]">
                Render Engine
              </label>
              <select
                id="gen-engine"
                value={settings.executionMode}
                onChange={(e) =>
                  updateField(
                    'executionMode',
                    e.target.value as GeneralSettings['executionMode']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="ffmpeg">Local Python + FFmpeg (Automated)</option>
                <option value="resolve">DaVinci Resolve External Worker</option>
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="master">Master (CRF 16 H.264)</option>
                <option value="high">High (CRF 18 Recommended)</option>
                <option value="medium">Medium (CRF 23 Fast Upload)</option>
              </select>
            </div>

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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm text-[#F8FAFC]"
              >
                <option value="2048x1152">2048x1152 (2K 16:9 — Matches DRP)</option>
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              >
                <option value={24}>24 fps (Matches DRP)</option>
                <option value={25}>25 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Audio &amp; Drive Monitoring</h2>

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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm uppercase text-[#F8FAFC]"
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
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
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label htmlFor="gen-stability" className="block text-xs font-medium text-[#94A3B8]">
                Upload Stability Wait (sec)
              </label>
              <input
                id="gen-stability"
                type="number"
                min={0}
                max={300}
                value={settings.uploadStabilitySec}
                onChange={(e) => updateField('uploadStabilitySec', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div className="flex items-center pt-5">
              <label className="inline-flex items-center gap-2 text-xs text-[#E2E8F0]">
                <input
                  type="checkbox"
                  checked={settings.autoMonitorEnabled}
                  onChange={(e) => updateField('autoMonitorEnabled', e.target.checked)}
                  className="rounded border-[#242438] bg-[#0A0A10]"
                />
                <span>Auto-monitor INCOMING/ on startup</span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="gen-naming" className="block text-xs font-medium text-[#94A3B8]">
                Output Video Naming
              </label>
              <select
                id="gen-naming"
                value={settings.outputNamingConvention}
                onChange={(e) =>
                  updateField(
                    'outputNamingConvention',
                    e.target.value as GeneralSettings['outputNamingConvention']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-xs text-[#F8FAFC]"
              >
                <option value="{srtName}.mp4">{'{srtName}.mp4'} (Match SRT filename — Recommended)</option>
                <option value="{projectName}.mp4">{'{projectName}.mp4'} (Match INCOMING subfolder name)</option>
              </select>
            </div>
          </div>
        </section>
      </div>

      {/* Gemini API Key Secret Management (Stage 1 Audio & Stage 3 YouTube Telugu AI) */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-purple-400" />
              <span>Gemini API Key (Script, Voice-Over TTS &amp; Telugu Synthesis)</span>
            </h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Stored locally in SQLite so Stage 1 (Audio Generator) and Stage 3 (YouTube Telugu metadata) stay active across Windows reboots.
            </p>
          </div>
          {geminiKeyInfo && (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                geminiKeyInfo.configured
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-purple-500/15 text-purple-300 border border-purple-500/30'
              }`}
            >
              {geminiKeyInfo.configured
                ? `Configured (${geminiKeyInfo.masked ?? geminiKeyInfo.source})`
                : 'Not configured'}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={geminiKeyInput}
            onChange={(e) => setGeminiKeyInput(e.target.value)}
            placeholder="Paste Gemini API Key (AIza...) to save in SQLite"
            className="flex-1 rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-xs text-[#F8FAFC]"
          />
          <button
            type="button"
            onClick={() => void handleSaveGeminiKey()}
            className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-500 whitespace-nowrap"
          >
            Save Gemini Key
          </button>
        </div>

        {geminiKeyNotice && (
          <div className="text-xs text-emerald-300">{geminiKeyNotice}</div>
        )}
      </section>

      {showPreview && (
        <section className="rounded-xl border border-purple-500/30 bg-[#11151E] p-6">
          <h3 className="text-sm font-semibold text-purple-300">Active Configuration Snapshot</h3>
          <pre className="mt-3 overflow-x-auto font-mono text-xs text-[#CBD5E1]">
            {JSON.stringify(
              {
                generalSettings: settings,
                layerSettings: config.layerSettings,
                driveFolders: config.driveFolders,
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
