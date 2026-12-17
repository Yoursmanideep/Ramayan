import { useState } from 'react';
import { AlertCircle, BookmarkCheck, CheckCircle2, RotateCcw, Save } from 'lucide-react';
import { parseAndValidateSrt } from '../shared/srtParser';
import type { StudioConfig, SubtitleSettings } from '../shared/types';

interface SubtitleSettingsPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
  onSaveAsDefaults: (next: StudioConfig) => Promise<void>;
  onResetDefaults: (mode?: 'custom' | 'factory') => Promise<StudioConfig>;
}

const SAMPLE_SRT = `1
00:00:01,500 --> 00:00:06,200
అదే మహర్షి వాల్మీకి విరచించిన
ఆదికావ్యం, శ్రీమద్వాల్మీకి రామాయణం.

2
00:00:06,800 --> 00:00:11,500
Every heart awaited the destiny written across the heavens.`;

export function SubtitleSettingsPage({
  config,
  onSaveConfig,
  onSaveAsDefaults,
  onResetDefaults,
}: SubtitleSettingsPageProps) {
  const [sub, setSub] = useState<SubtitleSettings>(config.subtitleSettings);
  const [srtInput, setSrtInput] = useState<string>(SAMPLE_SRT);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const srtCheck = parseAndValidateSrt(srtInput);
  const previewCueText =
    srtCheck.cues[0]?.text ?? 'Preview subtitle line will appear here when a valid SRT is supplied.';

  const updateField = <K extends keyof SubtitleSettings>(key: K, value: SubtitleSettings[K]) => {
    setSub((prev) => ({ ...prev, [key]: value }));
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await onSaveConfig({ ...config, subtitleSettings: sub });
      setStatusMessage('Subtitle styling saved for future renders.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save subtitle settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDefaults = async () => {
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await onSaveAsDefaults({ ...config, subtitleSettings: sub });
      setStatusMessage('Saved current subtitle settings as your personal default.');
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
      setSub(fresh.subtitleSettings);
      setStatusMessage('Restored saved default subtitle appearance settings.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to restore default settings.');
    } finally {
      setSaving(false);
    }
  };

  const verticalStyle =
    sub.position === 'top' || sub.verticalAlign === 'top'
      ? { top: `${Math.round(sub.safeMarginY * 0.45)}px` }
      : sub.position === 'center' || sub.verticalAlign === 'middle'
        ? {
            top: `${50 + (sub.verticalOffsetPct ?? 0)}%`,
            transform: 'translateY(-50%)',
          }
        : sub.position === 'lower-third'
          ? { bottom: `${Math.round(sub.safeMarginY * 0.7)}px` }
          : { bottom: `${Math.round(sub.safeMarginY * 0.4)}px` };

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(0,0,0,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            Subtitle Management &amp; Styling
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Pre-configured to match your DaVinci Resolve style (Noto Sans Telugu Condensed, Size 58
            × 1.4 Zoom, centered rounded 50% black background box). Edit freely and save as default.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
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
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Editable Appearance Controls */}
        <section className="space-y-5 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 xl:col-span-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Appearance Controls</h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="sub-font" className="block text-xs font-medium text-[#94A3B8]">
                Font Family
              </label>
              <select
                id="sub-font"
                value={sub.fontFamily}
                onChange={(e) => updateField('fontFamily', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="Noto Sans Telugu Condensed">Noto Sans Telugu Condensed</option>
                <option value="Noto Sans Devanagari Condensed">Noto Sans Devanagari Condensed</option>
                <option value="Nirmala UI">Nirmala UI</option>
                <option value="Noto Serif">Noto Serif</option>
                <option value="Outfit">Outfit</option>
                <option value="DM Sans">DM Sans</option>
                <option value="Georgia">Georgia</option>
                <option value="Arial">Arial</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="sub-size" className="block text-xs font-medium text-[#94A3B8]">
                  Size
                </label>
                <input
                  id="sub-size"
                  type="number"
                  min={16}
                  max={120}
                  value={sub.fontSize}
                  onChange={(e) => updateField('fontSize', Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label htmlFor="sub-zoom" className="block text-xs font-medium text-[#94A3B8]">
                  Zoom
                </label>
                <input
                  id="sub-zoom"
                  type="number"
                  min={0.5}
                  max={3}
                  step={0.1}
                  value={sub.zoom ?? 1.4}
                  onChange={(e) => updateField('zoom', Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="sub-color" className="block text-xs font-medium text-[#94A3B8]">
                Font Colour
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="sub-color"
                  type="color"
                  value={sub.fontColor}
                  onChange={(e) => updateField('fontColor', e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-[#242438] bg-[#0A0A10]"
                />
                <span className="font-mono text-xs text-[#CBD5E1]">{sub.fontColor}</span>
              </div>
            </div>

            <div>
              <label htmlFor="sub-outline-color" className="block text-xs font-medium text-[#94A3B8]">
                Outline Colour &amp; Width
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="sub-outline-color"
                  type="color"
                  value={sub.outlineColor}
                  onChange={(e) => updateField('outlineColor', e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-[#242438] bg-[#0A0A10]"
                />
                <input
                  type="number"
                  min={0}
                  max={10}
                  aria-label="Outline thickness"
                  value={sub.outlineThickness}
                  onChange={(e) => updateField('outlineThickness', Number(e.target.value))}
                  className="w-20 rounded-lg border border-[#242438] bg-[#0A0A10] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="sub-bg-color" className="block text-xs font-medium text-[#94A3B8]">
                Background Colour
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="sub-bg-color"
                  type="color"
                  value={sub.backgroundColor}
                  onChange={(e) => updateField('backgroundColor', e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-[#242438] bg-[#0A0A10]"
                />
                <span className="font-mono text-xs text-[#CBD5E1]">{sub.backgroundColor}</span>
              </div>
            </div>

            <div>
              <label htmlFor="sub-bg-opacity" className="block text-xs font-medium text-[#94A3B8]">
                Background Opacity ({Math.round(sub.backgroundOpacity * 100)}%)
              </label>
              <input
                id="sub-bg-opacity"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sub.backgroundOpacity}
                onChange={(e) => updateField('backgroundOpacity', Number(e.target.value))}
                className="mt-3 w-full accent-blue-500"
              />
            </div>

            <div>
              <label htmlFor="sub-radius" className="block text-xs font-medium text-[#94A3B8]">
                Box Corner Radius
              </label>
              <input
                id="sub-radius"
                type="number"
                min={0}
                max={0.5}
                step={0.005}
                value={sub.cornerRadius ?? 0.045}
                onChange={(e) => updateField('cornerRadius', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label htmlFor="sub-spacing" className="block text-xs font-medium text-[#94A3B8]">
                Line Spacing
              </label>
              <input
                id="sub-spacing"
                type="number"
                min={0}
                max={30}
                value={sub.lineSpacing ?? 3}
                onChange={(e) => updateField('lineSpacing', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label htmlFor="sub-pos" className="block text-xs font-medium text-[#94A3B8]">
                Subtitle Position Preset
              </label>
              <select
                id="sub-pos"
                value={sub.position}
                onChange={(e) => {
                  const pos = e.target.value as SubtitleSettings['position'];
                  setSub((prev) => ({
                    ...prev,
                    position: pos,
                    verticalAlign: pos === 'top' ? 'top' : pos === 'center' ? 'middle' : 'bottom',
                  }));
                  setStatusMessage(null);
                }}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="center">Center (Middle Screen)</option>
                <option value="lower-third">Lower Third</option>
                <option value="bottom">Bottom</option>
                <option value="top">Top</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-voffset" className="block text-xs font-medium text-[#94A3B8]">
                Center Vertical Offset (%)
              </label>
              <input
                id="sub-voffset"
                type="number"
                min={-40}
                max={40}
                step={0.5}
                value={sub.verticalOffsetPct ?? 4.8}
                onChange={(e) => updateField('verticalOffsetPct', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label htmlFor="sub-halign" className="block text-xs font-medium text-[#94A3B8]">
                Horizontal Alignment
              </label>
              <select
                id="sub-halign"
                value={sub.horizontalAlign}
                onChange={(e) =>
                  updateField(
                    'horizontalAlign',
                    e.target.value as SubtitleSettings['horizontalAlign']
                  )
                }
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-margin-y" className="block text-xs font-medium text-[#94A3B8]">
                Safe Margin Y (px)
              </label>
              <input
                id="sub-margin-y"
                type="number"
                min={0}
                max={300}
                value={sub.safeMarginY}
                onChange={(e) => updateField('safeMarginY', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#242438] bg-[#0A0A10] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>
          </div>
        </section>

        {/* Live Frame Preview & Strict SRT Validator */}
        <section className="space-y-5 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 xl:col-span-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Live 16:9 Subtitle Preview</h2>

          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-[#242438] bg-gradient-to-br from-[#3a2614] via-[#1b140d] to-[#2c1a0e]">
            <div
              className="pointer-events-none absolute inset-4 border border-dashed border-white/10"
              aria-hidden="true"
            />
            <div
              style={{
                ...verticalStyle,
                paddingLeft: `${Math.round(sub.safeMarginX * 0.28)}px`,
                paddingRight: `${Math.round(sub.safeMarginX * 0.28)}px`,
                textAlign: sub.horizontalAlign,
              }}
              className="absolute right-0 left-0"
            >
              <span
                style={{
                  fontFamily: sub.fontFamily,
                  fontSize: `${Math.max(12, Math.round(sub.fontSize * (sub.zoom ?? 1.4) * 0.34))}px`,
                  color: sub.fontColor,
                  backgroundColor: hexToRgba(sub.backgroundColor, sub.backgroundOpacity),
                  borderRadius: `${Math.round((sub.cornerRadius ?? 0.045) * 240)}px`,
                  textShadow:
                    sub.outlineThickness > 0
                      ? `0 0 ${sub.outlineThickness}px ${sub.outlineColor}, 0 1px ${sub.outlineThickness}px ${sub.outlineColor}`
                      : 'none',
                  whiteSpace: 'pre-line',
                }}
                className="inline-block px-4 py-2 leading-snug"
              >
                {previewCueText}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="srt-tester" className="text-xs font-medium text-[#94A3B8]">
                SRT Timestamp &amp; Integrity Checker (verbatim)
              </label>
              {srtCheck.valid ? (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{srtCheck.cues.length} valid cues</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-red-400">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>Invalid SRT</span>
                </span>
              )}
            </div>
            <textarea
              id="srt-tester"
              rows={5}
              value={srtInput}
              onChange={(e) => setSrtInput(e.target.value)}
              className="w-full rounded-lg border border-[#242438] bg-[#0A0A10] p-3 font-mono text-xs text-[#E2E8F0] focus:border-purple-500 focus:outline-none"
            />
            {!srtCheck.valid && (
              <ul className="space-y-1 text-xs text-red-400">
                {srtCheck.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
