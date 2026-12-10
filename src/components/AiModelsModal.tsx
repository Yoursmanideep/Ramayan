import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Cpu,
  Gauge,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { ScriptDurationMinutes } from '../types/ramayana';

export type ModelQualityRating = 'excellent' | 'best' | 'good' | 'backup' | 'bad' | 'unavailable';

export interface ModelStatusItem {
  id: string;
  displayName: string;
  capability: 'text' | 'tts' | 'image';
  effectiveRpm: number;
  effectiveRpd: number;
  usedToday: number;
  remainingToday: number;
  exhaustedToday: boolean;
  lockedZero: boolean;
  cooldownRemainingSec: number;
  qualityRating: ModelQualityRating;
  qualityLabel: string;
  statusLabel: string;
  lastError: string | null;
}

export interface AiModelPrefs {
  tierMode: 'auto' | 'free' | 'pro';
  detectedTier: 'free' | 'pro';
  textSelectionMode: 'auto' | 'manual';
  textPinnedModel: string;
  textCustomModel: string;
  ttsSelectionMode: 'auto' | 'manual';
  ttsPinnedModel: string;
  ttsCustomModel: string;
  youtubeSelectionMode: 'auto' | 'manual';
  youtubePinnedModel: string;
  youtubeCustomModel: string;
  allowFallbackOnManual: boolean;
  preferConsistentVoicePerVideo: boolean;
  disabledModels: string[];
}

export interface CapacityForecastInfo {
  pacificDate: string;
  nextResetIst: string;
  tierEffective: 'free' | 'pro';
  durationMinutes: ScriptDurationMinutes;
  textRemainingCalls: number;
  textTotalLimit: number;
  ttsRemainingCalls: number;
  ttsTotalLimit: number;
  estimatedTtsPerVideo: number;
  estimatedTextPerVideo: number;
  estimatedVideosRemaining: number;
  canRunOneVideo: boolean;
  canRunThreeVideos: boolean;
  recommendedTextModel: string | null;
  recommendedTtsModel: string | null;
  recommendedYoutubeModel: string | null;
  recommendedTextQuality: ModelQualityRating;
  recommendedTtsQuality: ModelQualityRating;
  summaryText: string;
  blockReason: string | null;
}

export function getQualityChipClasses(rating: ModelQualityRating): string {
  switch (rating) {
    case 'excellent':
      return 'border-purple-400/50 bg-purple-500/20 text-purple-200';
    case 'best':
      return 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300';
    case 'good':
      return 'border-sky-400/40 bg-sky-500/15 text-sky-300';
    case 'backup':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    case 'bad':
      return 'border-rose-400/40 bg-rose-500/15 text-rose-300';
    case 'unavailable':
      return 'border-[#2B2B40] bg-[#14141F] text-[#7D7D9C]';
  }
}

export function getQualityLabelShort(rating: ModelQualityRating): string {
  switch (rating) {
    case 'excellent':
      return 'Excellent';
    case 'best':
      return 'Best';
    case 'good':
      return 'Good';
    case 'backup':
      return 'Backup';
    case 'bad':
      return 'Limit / Bad';
    case 'unavailable':
      return 'Locked 0/0';
  }
}

interface AiModelsModalProps {
  open: boolean;
  onClose: () => void;
  durationMinutes: ScriptDurationMinutes;
  geminiConfigured: boolean;
  ffmpegAvailable: boolean;
  onChanged: () => Promise<void> | void;
}

export const AiModelsModal: React.FC<AiModelsModalProps> = ({
  open,
  onClose,
  durationMinutes,
  geminiConfigured,
  ffmpegAvailable,
  onChanged,
}) => {
  const [models, setModels] = useState<ModelStatusItem[]>([]);
  const [prefs, setPrefs] = useState<AiModelPrefs | null>(null);
  const [forecast, setForecast] = useState<CapacityForecastInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [geminiDraft, setGeminiDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/models/status?durationMinutes=${durationMinutes}`);
      if (res.ok) {
        const data = (await res.json()) as {
          models: ModelStatusItem[];
          preferences: AiModelPrefs;
          forecast: CapacityForecastInfo;
        };
        setModels(data.models || []);
        setPrefs(data.preferences || null);
        setForecast(data.forecast || null);
      }
    } finally {
      setLoading(false);
    }
  }, [durationMinutes]);

  useEffect(() => {
    if (open) {
      void loadModels();
    }
  }, [open, loadModels]);

  if (!open) return null;

  const updatePrefs = async (patch: Partial<AiModelPrefs>) => {
    setSavingPrefs(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/models/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          models: ModelStatusItem[];
          preferences: AiModelPrefs;
          forecast: CapacityForecastInfo;
        };
        setModels(data.models || []);
        setPrefs(data.preferences || null);
        setForecast(data.forecast || null);
        await onChanged();
      }
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRefreshLiveModels = async () => {
    setRefreshing(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/models/refresh', { method: 'POST' });
      const data = (await res.json()) as {
        refreshedFromApi?: boolean;
        error?: string;
        models?: ModelStatusItem[];
        preferences?: AiModelPrefs;
        forecast?: CapacityForecastInfo;
      };
      if (data.models) setModels(data.models);
      if (data.preferences) setPrefs(data.preferences);
      if (data.forecast) setForecast(data.forecast);
      setStatusBanner(
        data.error
          ? data.error
          : `Synced ${data.models?.length ?? 0} live Gemini models directly from Google API.`
      );
      await onChanged();
    } finally {
      setRefreshing(false);
    }
  };

  const handleResetQuota = async () => {
    const res = await fetch('/api/models/reset-quota', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as {
        models: ModelStatusItem[];
        forecast: CapacityForecastInfo;
      };
      setModels(data.models || []);
      setForecast(data.forecast || null);
      setStatusBanner('Cleared today’s local usage counter & cooldowns.');
      await onChanged();
    }
  };

  const handleSaveKey = async () => {
    if (!geminiDraft.trim()) return;
    setSavingKey(true);
    try {
      const res = await fetch('/api/secrets/gemini-key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: geminiDraft.trim() }),
      });
      if (res.ok) {
        setGeminiDraft('');
        setStatusBanner('Gemini API Key updated. Refreshing live models...');
        await handleRefreshLiveModels();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const toggleModelDisabled = (modelId: string) => {
    if (!prefs) return;
    const isDisabled = prefs.disabledModels.includes(modelId);
    const next = isDisabled
      ? prefs.disabledModels.filter((m) => m !== modelId)
      : [...prefs.disabledModels, modelId];
    void updatePrefs({ disabledModels: next });
  };

  const textModels = models.filter((m) => m.capability === 'text');
  const ttsModels = models.filter((m) => m.capability === 'tts');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-purple-500/35 bg-[#0C0C12] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-purple-400" />
            <div>
              <h2 className="text-sm font-semibold text-[#F5F5FA]">
                AI Models, Quality Ranks &amp; Pre-Flight Capacity
              </h2>
              <p className="text-[11px] text-[#9494B0]">
                Auto-discovers latest Google models · Enforces ≤ 3 RPM on TTS · Works on Free &amp; Pro keys
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI models dialog"
            className="rounded-lg p-1 text-[#9494B0] hover:bg-[#13131C] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Engine + Key Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[#9494B0] inline-flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-purple-400" /> FFmpeg Engine
              </span>
              <span className={ffmpegAvailable ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                {ffmpegAvailable ? 'Online (2048×1152 @ 24fps)' : 'Missing'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#9494B0] inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-purple-400" /> Gemini Key &amp; Tier
              </span>
              <span className={geminiConfigured ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                {geminiConfigured ? `Saved (${forecast?.tierEffective?.toUpperCase() || 'FREE'})` : 'Missing'}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 flex flex-col justify-between gap-2">
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiDraft}
                onChange={(e) => setGeminiDraft(e.target.value)}
                placeholder={geminiConfigured ? 'Update Gemini API Key...' : 'Paste Gemini API Key (AIza...)'}
                className="min-w-0 flex-1 rounded-lg border border-[#242438] bg-[#0C0C12] px-2.5 py-1.5 font-mono text-xs text-[#F5F5FA] focus:border-purple-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleSaveKey()}
                disabled={savingKey || !geminiDraft.trim()}
                className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-45 cursor-pointer"
              >
                {savingKey ? 'Saving...' : 'Save'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#9494B0]">License Tier:</span>
              <div className="inline-flex rounded-lg border border-[#242438] bg-[#0C0C12] p-0.5">
                {(['auto', 'free', 'pro'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    disabled={savingPrefs}
                    onClick={() => void updatePrefs({ tierMode: tier })}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize cursor-pointer ${
                      prefs?.tierMode === tier
                        ? 'bg-purple-600 text-white'
                        : 'text-[#9494B0] hover:text-white'
                    }`}
                  >
                    {tier}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Capacity Forecast Summary */}
        {forecast && (
          <div
            className={`rounded-xl border p-3.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              forecast.canRunThreeVideos
                ? 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200'
                : forecast.canRunOneVideo
                ? 'border-amber-500/35 bg-amber-950/20 text-amber-200'
                : 'border-rose-500/35 bg-rose-950/20 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">{forecast.summaryText}</div>
                <div className="text-[11px] opacity-80">
                  Daily reset: {forecast.nextResetIst} · Goal: 3 videos/day ({forecast.canRunThreeVideos ? 'Ready' : 'Below 3-video safety buffer'})
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRefreshLiveModels()}
                disabled={refreshing}
                className="inline-flex items-center gap-1 rounded-lg border border-purple-500/40 bg-[#13131C] px-2.5 py-1.5 text-[11px] font-medium text-purple-200 hover:border-purple-400 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Refresh Live Models</span>
              </button>
              <button
                type="button"
                onClick={() => void handleResetQuota()}
                title="Reset local daily usage tracker if you switched API keys"
                className="inline-flex items-center gap-1 rounded-lg border border-[#242438] bg-[#13131C] px-2.5 py-1.5 text-[11px] font-medium text-[#C4C4DC] hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset Counter</span>
              </button>
            </div>
          </div>
        )}

        {statusBanner && (
          <div className="rounded-lg border border-purple-500/35 bg-purple-950/25 px-3 py-2 text-xs text-purple-200">
            {statusBanner}
          </div>
        )}

        {/* Task Mode Controls (Auto vs Manual + Future Custom ID) */}
        {prefs && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Script / Reasoning */}
            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F5F5FA]">Script AI Model</span>
                <div className="inline-flex rounded border border-[#242438] bg-[#0C0C12] p-0.5">
                  {(['auto', 'manual'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void updatePrefs({ textSelectionMode: mode })}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase cursor-pointer ${
                        prefs.textSelectionMode === mode
                          ? 'bg-purple-600 text-white'
                          : 'text-[#9494B0]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
              {prefs.textSelectionMode === 'manual' ? (
                <>
                  <select
                    value={prefs.textPinnedModel}
                    onChange={(e) => void updatePrefs({ textPinnedModel: e.target.value })}
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1.5 text-xs text-[#F5F5FA]"
                  >
                    {textModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} [{m.qualityLabel}] ({m.remainingToday}/{m.effectiveRpd})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={prefs.textCustomModel}
                    onChange={(e) => setPrefs({ ...prefs, textCustomModel: e.target.value })}
                    onBlur={() => void updatePrefs({ textCustomModel: prefs.textCustomModel })}
                    placeholder="Optional future model ID..."
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1 font-mono text-[11px] text-[#E2E2F0]"
                  />
                </>
              ) : (
                <div className="text-[11px] text-[#9494B0]">
                  Active best:{' '}
                  <span className="font-mono text-purple-300">
                    {forecast?.recommendedTextModel || 'Auto'}
                  </span>
                </div>
              )}
            </div>

            {/* TTS Voiceover */}
            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F5F5FA]">Voiceover TTS</span>
                <div className="inline-flex rounded border border-[#242438] bg-[#0C0C12] p-0.5">
                  {(['auto', 'manual'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void updatePrefs({ ttsSelectionMode: mode })}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase cursor-pointer ${
                        prefs.ttsSelectionMode === mode
                          ? 'bg-purple-600 text-white'
                          : 'text-[#9494B0]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
              {prefs.ttsSelectionMode === 'manual' ? (
                <>
                  <select
                    value={prefs.ttsPinnedModel}
                    onChange={(e) => void updatePrefs({ ttsPinnedModel: e.target.value })}
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1.5 text-xs text-[#F5F5FA]"
                  >
                    {ttsModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} [{m.qualityLabel}] ({m.remainingToday}/{m.effectiveRpd})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={prefs.ttsCustomModel}
                    onChange={(e) => setPrefs({ ...prefs, ttsCustomModel: e.target.value })}
                    onBlur={() => void updatePrefs({ ttsCustomModel: prefs.ttsCustomModel })}
                    placeholder="Optional future TTS ID..."
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1 font-mono text-[11px] text-[#E2E2F0]"
                  />
                </>
              ) : (
                <div className="text-[11px] text-[#9494B0]">
                  Active best:{' '}
                  <span className="font-mono text-purple-300">
                    {forecast?.recommendedTtsModel || 'Auto'}
                  </span>
                </div>
              )}
            </div>

            {/* YouTube Metadata */}
            <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F5F5FA]">YouTube AI</span>
                <div className="inline-flex rounded border border-[#242438] bg-[#0C0C12] p-0.5">
                  {(['auto', 'manual'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void updatePrefs({ youtubeSelectionMode: mode })}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase cursor-pointer ${
                        prefs.youtubeSelectionMode === mode
                          ? 'bg-purple-600 text-white'
                          : 'text-[#9494B0]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
              {prefs.youtubeSelectionMode === 'manual' ? (
                <>
                  <select
                    value={prefs.youtubePinnedModel}
                    onChange={(e) => void updatePrefs({ youtubePinnedModel: e.target.value })}
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1.5 text-xs text-[#F5F5FA]"
                  >
                    {textModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} [{m.qualityLabel}] ({m.remainingToday}/{m.effectiveRpd})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={prefs.youtubeCustomModel}
                    onChange={(e) => setPrefs({ ...prefs, youtubeCustomModel: e.target.value })}
                    onBlur={() => void updatePrefs({ youtubeCustomModel: prefs.youtubeCustomModel })}
                    placeholder="Optional future YT ID..."
                    className="w-full rounded-lg border border-[#242438] bg-[#0C0C12] px-2 py-1 font-mono text-[11px] text-[#E2E2F0]"
                  />
                </>
              ) : (
                <div className="text-[11px] text-[#9494B0]">
                  Active best:{' '}
                  <span className="font-mono text-purple-300">
                    {forecast?.recommendedYoutubeModel || 'Auto'}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {prefs && (
          <label className="inline-flex items-center gap-2 text-xs text-[#C4C4DC] cursor-pointer">
            <input
              type="checkbox"
              checked={prefs.allowFallbackOnManual}
              onChange={(e) => void updatePrefs({ allowFallbackOnManual: e.target.checked })}
              className="h-3.5 w-3.5 accent-purple-500"
            />
            <span>
              Even in Manual mode, automatically switch to healthy backups if the chosen model hits its limit
            </span>
          </label>
        )}

        {/* Discovered Model Pool & Quality Indicator Table */}
        <div className="rounded-xl border border-[#1F1F2E] bg-[#050507] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#1F1F2E] px-3.5 py-2.5">
            <span className="text-xs font-semibold text-[#F5F5FA] inline-flex items-center gap-1.5">
              <Award className="h-3.5 w-3.5 text-purple-400" />
              Discovered Models &amp; Daily Resource Pool ({models.length})
            </span>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />}
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-[#151521]">
            {models.map((m) => {
              const isDisabled = prefs?.disabledModels.includes(m.id);
              return (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs hover:bg-[#0E0E17]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-[#F5F5FA] truncate">{m.displayName}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getQualityChipClasses(
                          m.qualityRating
                        )}`}
                      >
                        {m.qualityLabel}
                      </span>
                      <span className="rounded bg-[#13131C] px-1.5 py-0.5 font-mono text-[10px] text-[#9494B0] uppercase">
                        {m.capability}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-[#686884] truncate">
                      {m.id} · {m.effectiveRpm} RPM · {m.statusLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-[#C4C4DC]">
                      {m.usedToday}/{m.effectiveRpd}
                    </span>
                    {!m.lockedZero && (
                      <button
                        type="button"
                        onClick={() => toggleModelDisabled(m.id)}
                        className={`rounded px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                          isDisabled
                            ? 'border border-[#242438] bg-[#13131C] text-[#9494B0]'
                            : 'border border-emerald-500/35 bg-emerald-950/25 text-emerald-300'
                        }`}
                      >
                        {isDisabled ? 'Off' : (
                          <span className="inline-flex items-center gap-1">
                            <ShieldCheck className="h-3 w-3" /> Active
                          </span>
                        )}
                      </button>
                    )}
                    {m.lockedZero && (
                      <span className="text-[10px] text-[#686884]">Free 0/0</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
