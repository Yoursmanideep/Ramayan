import { useState } from 'react';
import { Lock, Plus, Save, Trash2 } from 'lucide-react';
import type { OverlayTrackMapping, StudioConfig, TemplateMapping } from '../shared/types';

interface TemplateConfigPageProps {
  config: StudioConfig;
  onSaveConfig: (next: StudioConfig) => Promise<void>;
}

export function TemplateConfigPage({ config, onSaveConfig }: TemplateConfigPageProps) {
  const [mapping, setMapping] = useState<TemplateMapping>(config.templateMapping);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const updateField = <K extends keyof TemplateMapping>(key: K, value: TemplateMapping[K]) => {
    setMapping((prev) => ({ ...prev, [key]: value }));
    setSavedBanner(null);
  };

  const addOverlayTrack = () => {
    const nextOverlay: OverlayTrackMapping = {
      id: `overlay-${Date.now()}`,
      label: `Overlay Layer ${mapping.overlayTracks.length + 1}`,
      videoTrackIndex: mapping.overlayTracks.length + 2,
      clipName: 'Overlay_Alpha.mov',
      startSec: 0,
      durationSec: 240,
      locked: true,
    };
    updateField('overlayTracks', [...mapping.overlayTracks, nextOverlay]);
  };

  const updateOverlay = (id: string, patch: Partial<OverlayTrackMapping>) => {
    updateField(
      'overlayTracks',
      mapping.overlayTracks.map((ov) => (ov.id === id ? { ...ov, ...patch } : ov))
    );
  };

  const removeOverlay = (id: string) => {
    updateField(
      'overlayTracks',
      mapping.overlayTracks.filter((ov) => ov.id !== id)
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedBanner(null);
    try {
      await onSaveConfig({ ...config, templateMapping: mapping });
      setSavedBanner('Template track and clip mapping saved for future jobs.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#242A38] bg-[#141821] p-6 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            DaVinci Resolve Template Configuration
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            One-time mapping of tracks and clips inside your master .drp template. Only the middle
            image and main audio are replaced on a working copy; the original template is never
            overwritten.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 shrink-0"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Template Mapping'}</span>
        </button>
      </section>

      {savedBanner && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-4 py-3 text-sm text-emerald-300">
          {savedBanner}
        </div>
      )}

      {/* Project & Timeline Identifiers */}
      <section className="rounded-xl border border-[#242A38] bg-[#141821] p-6">
        <h2 className="text-base font-semibold text-[#F1F5F9]">Master Project &amp; Timeline</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="tpl-project" className="block text-xs font-medium text-[#94A3B8]">
              Master .drp Project Name
            </label>
            <input
              id="tpl-project"
              type="text"
              value={mapping.projectName}
              onChange={(e) => updateField('projectName', e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
            />
          </div>
          <div>
            <label htmlFor="tpl-timeline" className="block text-xs font-medium text-[#94A3B8]">
              Target Timeline Name
            </label>
            <input
              id="tpl-timeline"
              type="text"
              value={mapping.timelineName}
              onChange={(e) => updateField('timelineName', e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 text-sm text-[#F8FAFC]"
            />
          </div>
          <div>
            <label htmlFor="tpl-fps" className="block text-xs font-medium text-[#94A3B8]">
              Template Frame Rate (FPS)
            </label>
            <input
              id="tpl-fps"
              type="number"
              min={1}
              value={mapping.fps}
              onChange={(e) => updateField('fps', Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-[#2D3548] bg-[#10131A] px-3 py-2 font-mono text-sm tabular-nums text-[#F8FAFC]"
            />
          </div>
        </div>
      </section>

      {/* Replaceable & Fixed Primary Clips */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-5 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Video Track Clips (V1)</h2>

          <div className="space-y-4 rounded-lg border border-[#242A38] bg-[#10131A] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]">
              <span>Intro Video Clip (Preserved at 00:00)</span>
              <span className="inline-flex items-center gap-1 text-[#94A3B8]">
                <Lock className="h-3 w-3" /> Unchanged
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#64748B]">Track #</label>
                <input
                  type="number"
                  min={1}
                  value={mapping.introTrackIndex}
                  onChange={(e) => updateField('introTrackIndex', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B]">Clip Name</label>
                <input
                  type="text"
                  value={mapping.introClipName}
                  onChange={(e) => updateField('introClipName', e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 text-sm text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B]">Duration (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={mapping.introDurationSec}
                  onChange={(e) => updateField('introDurationSec', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-lg border border-blue-500/30 bg-blue-950/10 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-blue-300">
              <span>Middle Image Placeholder (Replaced Per Job)</span>
              <span>Duration = Audio − Intro</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">Track #</label>
                <input
                  type="number"
                  min={1}
                  value={mapping.imageTrackIndex}
                  onChange={(e) => updateField('imageTrackIndex', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Target Clip Name</label>
                <input
                  type="text"
                  value={mapping.imageClipName}
                  onChange={(e) => updateField('imageClipName', e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 text-sm text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-lg border border-[#242A38] bg-[#10131A] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]">
              <span>Conclusion Video Clip (Starts when Main Audio ends)</span>
              <span className="inline-flex items-center gap-1 text-[#94A3B8]">
                <Lock className="h-3 w-3" /> Unchanged
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#64748B]">Track #</label>
                <input
                  type="number"
                  min={1}
                  value={mapping.conclusionTrackIndex}
                  onChange={(e) => updateField('conclusionTrackIndex', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B]">Clip Name</label>
                <input
                  type="text"
                  value={mapping.conclusionClipName}
                  onChange={(e) => updateField('conclusionClipName', e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 text-sm text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#64748B]">Duration (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={mapping.conclusionDurationSec}
                  onChange={(e) => updateField('conclusionDurationSec', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Audio & Overlay Tracks */}
        <div className="space-y-5 rounded-xl border border-[#242A38] bg-[#141821] p-6">
          <h2 className="text-base font-semibold text-[#F1F5F9]">Audio &amp; Protected Overlays</h2>

          <div className="space-y-4 rounded-lg border border-blue-500/30 bg-blue-950/10 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-blue-300">
              <span>Main Audio Track (Replaced Per Job at 00:00)</span>
              <span>Sets Main Section Length</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">Audio Track #</label>
                <input
                  type="number"
                  min={1}
                  value={mapping.mainAudioTrackIndex}
                  onChange={(e) => updateField('mainAudioTrackIndex', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Target Clip Name</label>
                <input
                  type="text"
                  value={mapping.mainAudioClipName}
                  onChange={(e) => updateField('mainAudioClipName', e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 text-sm text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-lg border border-amber-500/25 bg-amber-950/10 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-amber-300">
              <span>Second Audio Track (Never Modified)</span>
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" /> Position &amp; Settings Preserved
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-xs text-[#94A3B8]">Track #</label>
                <input
                  type="number"
                  min={1}
                  value={mapping.secondAudioTrackIndex}
                  onChange={(e) => updateField('secondAudioTrackIndex', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Clip Name</label>
                <input
                  type="text"
                  value={mapping.secondAudioClipName}
                  onChange={(e) => updateField('secondAudioClipName', e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 text-sm text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Start (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={mapping.secondAudioStartSec}
                  onChange={(e) => updateField('secondAudioStartSec', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Duration (sec)</label>
                <input
                  type="number"
                  min={0}
                  value={mapping.secondAudioDurationSec}
                  onChange={(e) => updateField('secondAudioDurationSec', Number(e.target.value))}
                  className="mt-1 w-full rounded-md border border-[#2D3548] bg-[#161B26] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#F8FAFC]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-purple-500/25 bg-purple-950/10 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-purple-300">
                Transparent Overlay Tracks (Never Moved or Deleted)
              </span>
              <button
                type="button"
                onClick={addOverlayTrack}
                className="inline-flex items-center gap-1 rounded-md border border-purple-500/40 bg-purple-500/15 px-2.5 py-1 text-xs font-medium text-purple-200 hover:bg-purple-500/25"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Overlay</span>
              </button>
            </div>

            {mapping.overlayTracks.map((ov) => (
              <div
                key={ov.id}
                className="grid grid-cols-1 gap-2 rounded-md border border-[#242A38] bg-[#10131A] p-3 sm:grid-cols-5 sm:items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-[#64748B]">Clip Name</label>
                  <input
                    type="text"
                    value={ov.clipName}
                    onChange={(e) => updateOverlay(ov.id, { clipName: e.target.value })}
                    className="mt-1 w-full rounded border border-[#2D3548] bg-[#161B26] px-2 py-1 text-xs text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B]">Track V#</label>
                  <input
                    type="number"
                    min={1}
                    value={ov.videoTrackIndex}
                    onChange={(e) => updateOverlay(ov.id, { videoTrackIndex: Number(e.target.value) })}
                    className="mt-1 w-full rounded border border-[#2D3548] bg-[#161B26] px-2 py-1 font-mono text-xs tabular-nums text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B]">Start / Dur (s)</label>
                  <div className="mt-1 flex gap-1">
                    <input
                      type="number"
                      min={0}
                      value={ov.startSec}
                      onChange={(e) => updateOverlay(ov.id, { startSec: Number(e.target.value) })}
                      aria-label={`${ov.label} start seconds`}
                      className="w-1/2 rounded border border-[#2D3548] bg-[#161B26] px-1.5 py-1 font-mono text-xs tabular-nums text-[#F8FAFC]"
                    />
                    <input
                      type="number"
                      min={0}
                      value={ov.durationSec}
                      onChange={(e) => updateOverlay(ov.id, { durationSec: Number(e.target.value) })}
                      aria-label={`${ov.label} duration seconds`}
                      className="w-1/2 rounded border border-[#2D3548] bg-[#161B26] px-1.5 py-1 font-mono text-xs tabular-nums text-[#F8FAFC]"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => removeOverlay(ov.id)}
                    aria-label={`Remove ${ov.clipName}`}
                    className="rounded p-1.5 text-[#94A3B8] hover:bg-red-950/40 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
