import { useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, Save } from 'lucide-react';
import { parseAndValidateSrt } from '../shared/srtParser';
import type { StudioConfig, SubtitleSettings } from '../shared/types';

interface SubtitleSettingsPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
  onResetDefaults: () => Promise<StudioConfig>;
}

const SAMPLE_SRT = `1
00:00:01,500 --> 00:00:06,200
When Rama raised the sacred bow in Mithila, the assembly fell completely silent.

2
00:00:06,800 --> 00:00:11,500
Every heart awaited the destiny written across the heavens.`;

export function SubtitleSettingsPage({
  config,
  onSaveConfig,
  onResetDefaults,
}: SubtitleSettingsPageProps) {
  const [sub, setSub] = useState<SubtitleSettings>(config.subtitleSettings);
  const [srtInput, setSrtInput] = useState<string>(SAMPLE_SRT);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const srtCheck = parseAndValidateSrt(srtInput);
  const previewCueText =
    srtCheck.cues[0]?.text ?? 'Preview subtitle line will appear here when a valid SRT is supplied.';

  const updateField = <K extends keyof SubtitleSettings>(key: K, value: SubtitleSettings[K]) => {
    setSub((prev) => ({ ...prev, [key]: value }));
    setStatusMessage(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      await onSaveConfig({ ...config, subtitleSettings: sub });
      setStatusMessage('Subtitle styling saved for future Resolve renders.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      const fresh = await onResetDefaults();
      setSub(fresh.subtitleSettings);
      setStatusMessage('Restored default subtitle appearance settings.');
    } finally {
      setSaving(false);
    }
  };

  const verticalStyle =
    sub.position === 'top' || sub.verticalAlign === 'top'
      ? { top: `${Math.round(sub.safeMarginY * 0.45)}px` }
      : sub.position === 'center' || sub.verticalAlign === 'middle'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : sub.position === 'lower-third'
          ? { bottom: `${Math.round(sub.safeMarginY * 0.7)}px` }
          : { bottom: `${Math.round(sub.safeMarginY * 0.4)}px` };

  const hexToRgba = (hex: string, alpha: number) => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return `rgba(11,13,17,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#242A38] bg-[#141821] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            Subtitle Management &amp; Styling
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Uses your exact supplied SRT text and timing without auto-transcription or silent
            modification. Configure typography and preview safe margins before processing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Editable Appearance Controls */}
        <section className="space-y-5 rounded-xl border border-[#242A38] bg-[#141821] p-6 xl:col-span-6">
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
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="Noto Serif">Noto Serif</option>
                <option value="Outfit">Outfit</option>
                <option value="DM Sans">DM Sans</option>
                <option value="Georgia">Georgia</option>
                <option value="Arial">Arial</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-size" className="block text-xs font-medium text-[#94A3B8]">
                Font Size (px at 1080p)
              </label>
              <input
                id="sub-size"
                type="number"
                min={16}
                max={96}
                value={sub.fontSize}
                onChange={(e) => updateField('fontSize', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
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
                  className="h-9 w-12 cursor-pointer rounded border border-[#2D3548] bg-[#10131A]"
                />
                <span className="font-mono text-xs text-[#CBD5E1]">{sub.fontColor}</span>
              </div>
            </div>

            <div>
              <label htmlFor="sub-outline-color" className="block text-xs font-medium text-[#94A3B8]">
                Outline Colour &amp; Thickness
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="sub-outline-color"
                  type="color"
                  value={sub.outlineColor}
                  onChange={(e) => updateField('outlineColor', e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-[#2D3548] bg-[#10131A]"
                />
                <input
                  type="number"
                  min={0}
                  max={10}
                  aria-label="Outline thickness"
                  value={sub.outlineThickness}
                  onChange={(e) => updateField('outlineThickness', Number(e.target.value))}
                  className="w-20 rounded-lg border border-[#2D3548] bg-[#10131A] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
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
                  className="h-9 w-12 cursor-pointer rounded border border-[#2D3548] bg-[#10131A]"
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
              <label htmlFor="sub-pos" className="block text-xs font-medium text-[#94A3B8]">
                Subtitle Position Preset
              </label>
              <select
                id="sub-pos"
                value={sub.position}
                onChange={(e) =>
                  updateField('position', e.target.value as SubtitleSettings['position'])
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="bottom">Bottom</option>
                <option value="lower-third">Lower Third</option>
                <option value="center">Center</option>
                <option value="top">Top</option>
              </select>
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
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-valign" className="block text-xs font-medium text-[#94A3B8]">
                Vertical Alignment
              </label>
              <select
                id="sub-valign"
                value={sub.verticalAlign}
                onChange={(e) =>
                  updateField('verticalAlign', e.target.value as SubtitleSettings['verticalAlign'])
                }
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                <option value="bottom">Bottom</option>
                <option value="middle">Middle</option>
                <option value="top">Top</option>
              </select>
            </div>

            <div>
              <label htmlFor="sub-linelen" className="block text-xs font-medium text-[#94A3B8]">
                Max Line Length (chars)
              </label>
              <input
                id="sub-linelen"
                type="number"
                min={20}
                max={80}
                value={sub.maxLineLength}
                onChange={(e) => updateField('maxLineLength', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>

            <div>
              <label htmlFor="sub-margin-x" className="block text-xs font-medium text-[#94A3B8]">
                Safe Margin X (px)
              </label>
              <input
                id="sub-margin-x"
                type="number"
                min={0}
                max={300}
                value={sub.safeMarginX}
                onChange={(e) => updateField('safeMarginX', Number(e.target.value))}
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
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
                className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
              />
            </div>
          </div>
        </section>

        {/* Live Frame Preview & Strict SRT Validator */}
        <section className="space-y-5 rounded-xl border border-[#242A38] bg-[#141821] p-6 xl:col-span-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Live 16:9 Subtitle Preview</h2>

          <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-[#2D3548] bg-gradient-to-br from-[#161B26] via-[#0F131C] to-[#1A1625]">
            {/* Safe title guide */}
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
                  fontSize: `${Math.max(12, Math.round(sub.fontSize * 0.42))}px`,
                  color: sub.fontColor,
                  backgroundColor: hexToRgba(sub.backgroundColor, sub.backgroundOpacity),
                  textShadow:
                    sub.outlineThickness > 0
                      ? `0 0 ${sub.outlineThickness}px ${sub.outlineColor}, 0 1px ${sub.outlineThickness}px ${sub.outlineColor}`
                      : 'none',
                  maxWidth: `${sub.maxLineLength}ch`,
                }}
                className="inline-block rounded px-3 py-1.5 leading-snug"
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
              className="w-full rounded-lg border border-[#2D3548] bg-[#10131A] p-3 font-mono text-xs text-[#E2E8F0] focus:border-blue-500 focus:outline-none"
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
