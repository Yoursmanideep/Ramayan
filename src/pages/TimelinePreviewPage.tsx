import { useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { calculateTimelinePlan, formatTimecode } from '../shared/timelineRules';
import type { StudioConfig } from '../shared/types';

interface TimelinePreviewPageProps {
  config: StudioConfig;
}

export function TimelinePreviewPage({ config }: TimelinePreviewPageProps) {
  const [testAudioDurationSec, setTestAudioDurationSec] = useState<number>(240);
  const { templateMapping } = config;

  const plan = calculateTimelinePlan({
    introDurationSec: templateMapping.introDurationSec,
    mainAudioDurationSec: testAudioDurationSec,
    conclusionDurationSec: templateMapping.conclusionDurationSec,
    dynamicLayerMode: true,
    templateMapping,
  });

  const totalScaleSec = Math.max(
    plan.valid ? plan.finalVideoDurationSec : templateMapping.introDurationSec + templateMapping.conclusionDurationSec,
    1
  );

  const trackGroups = [
    {
      trackLabel: 'V2',
      description: 'LAYER/layer_video.mp4 (Looped & Trimmed)',
      items: plan.segments.filter((s) => s.trackType === 'overlay'),
    },
    {
      trackLabel: `V${templateMapping.introTrackIndex}`,
      description: 'Primary Video Track (Intro -> Image -> Silent Outro)',
      items: plan.segments.filter((s) => s.trackType === 'video'),
    },
    {
      trackLabel: 'A1',
      description: 'Main Narration Audio (00:00 start)',
      items: plan.segments.filter((s) => s.id === 'main-audio'),
    },
    {
      trackLabel: 'A2',
      description: 'LAYER/layer_audio.mp3 (Stretched Pitch-Preserved)',
      items: plan.segments.filter((s) => s.id === 'second-audio'),
    },
    {
      trackLabel: 'ST1',
      description: 'SRT Subtitles (00:00 to Main Audio End)',
      items: plan.segments.filter((s) => s.trackType === 'subtitle'),
    },
  ];

  const getSegmentStyle = (accent: string) => {
    switch (accent) {
      case 'blue':
        return 'border-purple-500/50 bg-purple-500/15 text-purple-200';
      case 'purple':
        return 'border-purple-500/50 bg-purple-600/20 text-purple-200';
      case 'amber':
        return 'border-purple-500/50 bg-purple-600/15 text-purple-200';
      case 'emerald':
        return 'border-emerald-500/50 bg-emerald-600/15 text-emerald-200';
      default:
        return 'border-[#3B4459] bg-[#1E2433] text-[#E2E8F0]';
    }
  };

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6 lg:flex-row lg:items-center">
        <div>
          <h1 className="font-display text-xl font-semibold text-[#F8FAFC]">
            Timeline Calculation &amp; Track Preview
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Verify exact DaVinci Resolve timeline alignment before processing. Middle image
            duration is always computed as Main Audio − Intro; conclusion appends immediately after
            main audio ends.
          </p>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-[#1F1F2E] bg-[#0A0A10] px-4 py-2.5 shrink-0">
          <label htmlFor="preview-audio-sec" className="text-xs font-medium text-[#94A3B8] whitespace-nowrap">
            Test Main Audio (sec)
          </label>
          <input
            id="preview-audio-sec"
            type="number"
            min={0}
            value={testAudioDurationSec}
            onChange={(e) => setTestAudioDurationSec(Number(e.target.value))}
            className="w-24 rounded-md border border-[#242438] bg-[#161B26] px-2.5 py-1 font-mono text-sm tabular-nums text-[#F8FAFC] focus:border-purple-500 focus:outline-none"
          />
          <span className="font-mono text-xs tabular-nums text-[#CBD5E1]">
            ({formatTimecode(testAudioDurationSec)})
          </span>
        </div>
      </section>

      {!plan.valid && plan.error ? (
        <section className="flex items-start gap-3 rounded-xl border border-red-500/40 bg-red-950/25 p-5 text-sm text-red-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
          <div>
            <div className="font-semibold text-red-300">Timeline Validation Stopped</div>
            <p className="mt-1 text-red-200/90">{plan.error}</p>
          </div>
        </section>
      ) : (
        <>
          {/* Exact Calculated Summary Cards */}
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-4">
              <div className="text-xs text-[#94A3B8]">Intro (00:00 start)</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#F8FAFC]">
                {formatTimecode(plan.introStartSec)} – {formatTimecode(plan.introEndSec)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#64748B]">
                {plan.introDurationSec}s
              </div>
            </div>

            <div className="rounded-xl border border-purple-500/30 bg-[#0C0C12] p-4">
              <div className="text-xs text-purple-300">Replacement Image</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#F8FAFC]">
                {formatTimecode(plan.middleImageStartSec)} – {formatTimecode(plan.middleImageEndSec)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-purple-400">
                {plan.middleImageDurationSec}s (Audio − Intro)
              </div>
            </div>

            <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-4">
              <div className="text-xs text-[#94A3B8]">Conclusion (Appended)</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#F8FAFC]">
                {formatTimecode(plan.conclusionStartSec)} – {formatTimecode(plan.conclusionEndSec)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#64748B]">
                +{plan.conclusionDurationSec}s
              </div>
            </div>

            <div className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-4">
              <div className="text-xs text-[#94A3B8]">Main Audio</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#F8FAFC]">
                {formatTimecode(plan.mainAudioStartSec)} – {formatTimecode(plan.mainAudioEndSec)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#64748B]">
                {plan.mainAudioDurationSec}s
              </div>
            </div>

            <div className="rounded-xl border border-purple-500/30 bg-[#0C0C12] p-4">
              <div className="text-xs text-purple-300">Final Render Duration</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#F8FAFC]">
                {formatTimecode(plan.finalVideoDurationSec)}
              </div>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-[#64748B]">
                {plan.finalVideoDurationSec}s total
              </div>
            </div>
          </section>

          {/* Visual NLE Multi-Track Timeline */}
          <section className="rounded-xl border border-[#1F1F2E] bg-[#0C0C12] p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Multi-Track Timeline Visualization
              </h2>
              <span className="font-mono text-xs tabular-nums text-[#94A3B8]">
                {templateMapping.timelineName} · {templateMapping.fps} fps
              </span>
            </div>

            <div className="space-y-3 overflow-x-auto">
              <div className="min-w-[680px] space-y-2.5">
                {/* Timecode ruler */}
                <div className="flex items-center gap-3">
                  <div className="w-44 shrink-0 text-xs text-[#64748B]">Timecode</div>
                  <div className="relative flex flex-1 justify-between border-b border-[#1F1F2E] pb-1.5 font-mono text-[11px] tabular-nums text-[#64748B]">
                    <span>00:00</span>
                    <span>{formatTimecode(totalScaleSec * 0.25)}</span>
                    <span>{formatTimecode(totalScaleSec * 0.5)}</span>
                    <span>{formatTimecode(totalScaleSec * 0.75)}</span>
                    <span>{formatTimecode(totalScaleSec)}</span>
                  </div>
                </div>

                {trackGroups.map((group) => (
                  <div key={`${group.trackLabel}-${group.description}`} className="flex items-center gap-3">
                    <div className="w-44 shrink-0">
                      <div className="font-mono text-xs font-semibold text-[#CBD5E1]">
                        {group.trackLabel}
                      </div>
                      <div className="truncate text-[11px] text-[#64748B]">{group.description}</div>
                    </div>

                    <div className="relative h-12 flex-1 rounded-lg border border-[#1F1F2E] bg-[#0D1016]">
                      {group.items.map((seg) => {
                        const leftPct = Math.min(100, (seg.startSec / totalScaleSec) * 100);
                        const widthPct = Math.max(
                          2,
                          Math.min(100 - leftPct, (seg.durationSec / totalScaleSec) * 100)
                        );
                        return (
                          <div
                            key={seg.id}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            title={`${seg.label}: ${formatTimecode(seg.startSec)} – ${formatTimecode(seg.endSec)}`}
                            className={`absolute top-1.5 bottom-1.5 flex items-center justify-between gap-1.5 overflow-hidden rounded-md border px-2 text-xs ${getSegmentStyle(
                              seg.accent
                            )}`}
                          >
                            <span className="truncate font-medium">{seg.label}</span>
                            <span className="flex items-center gap-1 shrink-0 font-mono text-[11px] tabular-nums opacity-85">
                              {seg.protectedUnchanged && <Lock className="h-3 w-3" />}
                              <span>
                                {formatTimecode(seg.startSec)}–{formatTimecode(seg.endSec)}
                              </span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
