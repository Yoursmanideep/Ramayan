import {
  getJsonSetting,
  getStoredModelCatalog,
  listModelDailyUsage,
  resetModelDailyUsage,
  saveStoredModelCatalog,
  setJsonSetting,
  upsertModelDailyUsage,
} from './db';
import type { ScriptDurationMinutes } from '../src/types/ramayana';

export type ModelCapability = 'text' | 'tts' | 'image';
export type ModelQualityRating = 'excellent' | 'best' | 'good' | 'backup' | 'bad' | 'unavailable';
export type KeyTierMode = 'auto' | 'free' | 'pro';
export type SelectionMode = 'auto' | 'manual';

export interface DiscoveredModelInfo {
  id: string;
  displayName: string;
  capability: ModelCapability;
  versionScore: number;
  baseQuality: 'excellent' | 'best' | 'good' | 'backup';
  defaultFreeRpm: number;
  defaultFreeRpd: number;
  defaultProRpm: number;
  defaultProRpd: number;
  likelyLockedOnFree: boolean;
  discoveredFromApi: boolean;
}

export interface ModelRuntimeStatus extends DiscoveredModelInfo {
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

export interface AiModelPreferences {
  tierMode: KeyTierMode;
  detectedTier: 'free' | 'pro';
  textSelectionMode: SelectionMode;
  textPinnedModel: string;
  textCustomModel: string;
  ttsSelectionMode: SelectionMode;
  ttsPinnedModel: string;
  ttsCustomModel: string;
  youtubeSelectionMode: SelectionMode;
  youtubePinnedModel: string;
  youtubeCustomModel: string;
  allowFallbackOnManual: boolean;
  preferConsistentVoicePerVideo: boolean;
  disabledModels: string[];
}

export interface CapacityForecast {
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

export interface FriendlyErrorSummary {
  status: number;
  shortMessage: string;
  actionLabel: string;
  actionType: 'wait_reset' | 'switch_key' | 'enable_billing' | 'upload_image' | 'reconnect_drive' | 'reconnect_youtube' | 'retry';
  isDailyQuota: boolean;
  isRateLimit: boolean;
  isLockedZero: boolean;
}

const AI_PREFS_KEY = 'AI_MODEL_PREFS_V1';

export function getDefaultAiModelPreferences(): AiModelPreferences {
  return {
    tierMode: 'auto',
    detectedTier: 'free',
    textSelectionMode: 'auto',
    textPinnedModel: 'gemini-4-hydrogen',
    textCustomModel: '',
    ttsSelectionMode: 'auto',
    ttsPinnedModel: 'gemini-3.8-flash-lite-tts',
    ttsCustomModel: '',
    youtubeSelectionMode: 'auto',
    youtubePinnedModel: 'gemini-4-hydrogen',
    youtubeCustomModel: '',
    allowFallbackOnManual: true,
    preferConsistentVoicePerVideo: true,
    disabledModels: [],
  };
}

export function getAiModelPreferences(): AiModelPreferences {
  return getJsonSetting<AiModelPreferences>(AI_PREFS_KEY, getDefaultAiModelPreferences());
}

export function saveAiModelPreferences(patch: Partial<AiModelPreferences>): AiModelPreferences {
  const current = getAiModelPreferences();
  const next: AiModelPreferences = {
    ...current,
    ...patch,
    disabledModels: Array.isArray(patch.disabledModels)
      ? Array.from(new Set(patch.disabledModels.map((m) => String(m).trim()).filter(Boolean)))
      : current.disabledModels,
  };
  return setJsonSetting(AI_PREFS_KEY, next);
}

// Known Free Tier baseline caps observed on Google AI Studio (used as initial baseline; dynamically adapts)
const SEED_MODELS: DiscoveredModelInfo[] = [
  // TTS Models
  {
    id: 'gemini-3.8-flash-lite-tts',
    displayName: 'Gemini 3.8 Flash Lite TTS',
    capability: 'tts',
    versionScore: 382,
    baseQuality: 'excellent',
    defaultFreeRpm: 3,
    defaultFreeRpd: 10,
    defaultProRpm: 30,
    defaultProRpd: 5000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.8-flash-tts',
    displayName: 'Gemini 3.8 Flash TTS',
    capability: 'tts',
    versionScore: 381,
    baseQuality: 'excellent',
    defaultFreeRpm: 3,
    defaultFreeRpd: 10,
    defaultProRpm: 30,
    defaultProRpd: 5000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.1-flash-tts-preview',
    displayName: 'Gemini 3.1 Flash TTS',
    capability: 'tts',
    versionScore: 311,
    baseQuality: 'best',
    defaultFreeRpm: 3,
    defaultFreeRpd: 10,
    defaultProRpm: 30,
    defaultProRpd: 5000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    displayName: 'Gemini 2.5 Flash TTS',
    capability: 'tts',
    versionScore: 251,
    baseQuality: 'good',
    defaultFreeRpm: 3,
    defaultFreeRpd: 10,
    defaultProRpm: 30,
    defaultProRpd: 5000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-2.5-pro-preview-tts',
    displayName: 'Gemini 2.5 Pro TTS',
    capability: 'tts',
    versionScore: 252,
    baseQuality: 'backup',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 15,
    defaultProRpd: 1000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },

  // Text / Reasoning Models
  {
    id: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    capability: 'text',
    versionScore: 410,
    baseQuality: 'excellent',
    defaultFreeRpm: 5,
    defaultFreeRpd: 20,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.8-flash',
    displayName: 'Gemini 3.8 Flash',
    capability: 'text',
    versionScore: 382,
    baseQuality: 'excellent',
    defaultFreeRpm: 5,
    defaultFreeRpd: 20,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.6-flash',
    displayName: 'Gemini 3.6 Flash',
    capability: 'text',
    versionScore: 362,
    baseQuality: 'best',
    defaultFreeRpm: 5,
    defaultFreeRpd: 20,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3-flash-preview',
    displayName: 'Gemini 3 Flash',
    capability: 'text',
    versionScore: 302,
    baseQuality: 'best',
    defaultFreeRpm: 5,
    defaultFreeRpd: 20,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    capability: 'text',
    versionScore: 351,
    baseQuality: 'best',
    defaultFreeRpm: 15,
    defaultFreeRpd: 500,
    defaultProRpm: 300,
    defaultProRpd: 20000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.1-flash-lite',
    displayName: 'Gemini 3.1 Flash Lite',
    capability: 'text',
    versionScore: 311,
    baseQuality: 'good',
    defaultFreeRpm: 15,
    defaultFreeRpd: 500,
    defaultProRpm: 300,
    defaultProRpd: 20000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-2.5-flash-lite',
    displayName: 'Gemini 2.5 Flash Lite',
    capability: 'text',
    versionScore: 251,
    baseQuality: 'backup',
    defaultFreeRpm: 10,
    defaultFreeRpd: 20,
    defaultProRpm: 300,
    defaultProRpd: 20000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    capability: 'text',
    versionScore: 250,
    baseQuality: 'backup',
    defaultFreeRpm: 10,
    defaultFreeRpd: 250,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: false,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon (Pro)',
    capability: 'text',
    versionScore: 430,
    baseQuality: 'excellent',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 60,
    defaultProRpd: 5000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-4-neon',
    displayName: 'Gemini 4 Neon (Pro)',
    capability: 'text',
    versionScore: 425,
    baseQuality: 'excellent',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 60,
    defaultProRpd: 5000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-4-argon',
    displayName: 'Gemini 4 Argon (Pro)',
    capability: 'text',
    versionScore: 420,
    baseQuality: 'excellent',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 60,
    defaultProRpd: 5000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },

  // Image Models (Free tier 0/0; unlocks automatically on Pro billing key)
  {
    id: 'gemini-3.1-flash-image',
    displayName: 'Nano Banana 2 (3.1 Flash Image)',
    capability: 'image',
    versionScore: 312,
    baseQuality: 'excellent',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 30,
    defaultProRpd: 2000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-2.5-flash-image',
    displayName: 'Nano Banana (2.5 Flash Image)',
    capability: 'image',
    versionScore: 252,
    baseQuality: 'best',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 30,
    defaultProRpd: 2000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    displayName: 'Nano Banana 2 Lite',
    capability: 'image',
    versionScore: 310,
    baseQuality: 'good',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 30,
    defaultProRpd: 2000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
  {
    id: 'gemini-3-pro-image',
    displayName: 'Nano Banana Pro',
    capability: 'image',
    versionScore: 305,
    baseQuality: 'excellent',
    defaultFreeRpm: 0,
    defaultFreeRpd: 0,
    defaultProRpm: 15,
    defaultProRpd: 1000,
    likelyLockedOnFree: true,
    discoveredFromApi: false,
  },
];

const SEED_BY_ID = new Map(SEED_MODELS.map((m) => [m.id, m]));

const IGNORE_MODEL_PATTERNS = [
  'embedding',
  'aqa',
  'imagen',
  'veo',
  'lyria',
  'robotics',
  'computer-use',
  'deep-research',
  'decision',
  '-live',
  'native-audio',
  'transcribe',
  'omni',
  '2.0-flash',
  'gemini-2-flash',
];

function classifyFutureModel(id: string, displayName?: string): DiscoveredModelInfo | null {
  const cleanId = id.replace(/^models\//, '').trim();
  const lower = cleanId.toLowerCase();
  if (!lower.startsWith('gemini-') && !lower.startsWith('gemma-4')) {
    return null;
  }
  if (IGNORE_MODEL_PATTERNS.some((p) => lower.includes(p))) {
    return null;
  }
  // Ignore noisy dated/alias duplicates when base exists
  if (/-\d{3}$|-latest$/.test(lower)) {
    return null;
  }

  const seeded = SEED_BY_ID.get(cleanId);
  if (seeded) {
    return {
      ...seeded,
      displayName: displayName?.trim() || seeded.displayName,
      discoveredFromApi: true,
    };
  }

  // Dynamically parse version number (e.g. gemini-4.5-flash -> 450, gemini-5-pro -> 500)
  const verMatch = lower.match(/(?:gemini|gemma)-(\d+)(?:\.(\d+))?/);
  const major = verMatch ? Number(verMatch[1]) : 3;
  const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;
  let versionScore = major * 100 + minor * 10;
  if (lower.includes('pro') || lower.includes('carbon') || lower.includes('neon')) versionScore += 5;
  else if (lower.includes('hydrogen')) versionScore += 4;
  else if (lower.includes('lite')) versionScore += 1;
  else if (lower.includes('flash')) versionScore += 3;

  const isTts = lower.includes('-tts');
  const isImage = lower.includes('-image');
  const capability: ModelCapability = isTts ? 'tts' : isImage ? 'image' : 'text';
  const isGemma = lower.startsWith('gemma-');

  let baseQuality: DiscoveredModelInfo['baseQuality'] = 'good';
  if (versionScore >= 400) baseQuality = 'excellent';
  else if (versionScore >= 350) baseQuality = 'best';
  else if (versionScore >= 300) baseQuality = 'good';
  else baseQuality = 'backup';

  if (isTts) {
    return {
      id: cleanId,
      displayName: displayName?.trim() || cleanId,
      capability: 'tts',
      versionScore,
      baseQuality,
      defaultFreeRpm: 3,
      defaultFreeRpd: lower.includes('pro') ? 0 : 10,
      defaultProRpm: 30,
      defaultProRpd: 5000,
      likelyLockedOnFree: lower.includes('pro'),
      discoveredFromApi: true,
    };
  }

  if (isImage) {
    return {
      id: cleanId,
      displayName: displayName?.trim() || cleanId,
      capability: 'image',
      versionScore,
      baseQuality,
      defaultFreeRpm: 0,
      defaultFreeRpd: 0,
      defaultProRpm: 30,
      defaultProRpd: 2000,
      likelyLockedOnFree: true,
      discoveredFromApi: true,
    };
  }

  if (isGemma) {
    return {
      id: cleanId,
      displayName: displayName?.trim() || cleanId,
      capability: 'text',
      versionScore: Math.max(150, versionScore - 150), // keep Gemma behind Gemini in ranking
      baseQuality: 'backup',
      defaultFreeRpm: 30,
      defaultFreeRpd: 14400,
      defaultProRpm: 60,
      defaultProRpd: 20000,
      likelyLockedOnFree: false,
      discoveredFromApi: true,
    };
  }

  const isLite = lower.includes('lite');
  const isProLocked = lower.includes('-pro') && !lower.includes('flash');

  return {
    id: cleanId,
    displayName: displayName?.trim() || cleanId,
    capability: 'text',
    versionScore,
    baseQuality,
    defaultFreeRpm: isLite ? 15 : isProLocked ? 0 : 5,
    defaultFreeRpd: isLite ? 500 : isProLocked ? 0 : 20,
    defaultProRpm: 150,
    defaultProRpd: 10000,
    likelyLockedOnFree: isProLocked,
    discoveredFromApi: true,
  };
}

export function getPacificDateString(now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function getNextResetIstLabel(): string {
  // Midnight Pacific Time = 13:30 IST (winter PST) or 12:30 IST (summer PDT)
  const janOffset = new Date(Date.UTC(2026, 0, 1)).toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'short',
  });
  const nowStr = new Date().toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'short',
  });
  const isPdt = nowStr.includes('PDT') && !nowStr.includes(janOffset);
  return isPdt ? '12:30 PM IST (Midnight PT)' : '1:30 PM IST (Midnight PT)';
}

// Per-model sliding RPM window + temporary short cooldowns in RAM
const rpmHistoryMs = new Map<string, number[]>();
const shortCooldownUntil = new Map<string, number>();
let cachedDiscoveredCatalog: DiscoveredModelInfo[] | null = null;
let lastRefreshAtMs = 0;

function getDiscoveredCatalogSync(): DiscoveredModelInfo[] {
  if (cachedDiscoveredCatalog && cachedDiscoveredCatalog.length > 0) {
    return cachedDiscoveredCatalog;
  }
  const stored = getStoredModelCatalog();
  if (stored?.payloadJson) {
    try {
      const parsed = JSON.parse(stored.payloadJson) as DiscoveredModelInfo[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        cachedDiscoveredCatalog = parsed;
        lastRefreshAtMs = Date.parse(stored.fetchedAt) || Date.now();
        return parsed;
      }
    } catch {
      // fall through
    }
  }
  cachedDiscoveredCatalog = SEED_MODELS;
  return SEED_MODELS;
}

export async function refreshDiscoveredModels(force = false): Promise<{
  models: DiscoveredModelInfo[];
  refreshedFromApi: boolean;
  fetchedAt: string;
  error?: string;
}> {
  const existing = getDiscoveredCatalogSync();
  if (!force && lastRefreshAtMs > 0 && Date.now() - lastRefreshAtMs < 6 * 60 * 60_000) {
    return {
      models: existing,
      refreshedFromApi: false,
      fetchedAt: new Date(lastRefreshAtMs).toISOString(),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      models: existing,
      refreshedFromApi: false,
      fetchedAt: new Date().toISOString(),
      error: 'Gemini API key not configured yet.',
    };
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
      { signal: AbortSignal.timeout(15_000) }
    );
    if (!res.ok) {
      const txt = await res.text();
      return {
        models: existing,
        refreshedFromApi: false,
        fetchedAt: new Date().toISOString(),
        error: `Could not refresh model list (HTTP ${res.status}): ${txt.slice(0, 140)}`,
      };
    }
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const merged = new Map<string, DiscoveredModelInfo>();
    for (const seed of SEED_MODELS) {
      merged.set(seed.id, seed);
    }

    for (const item of data.models ?? []) {
      if (!item.name) continue;
      if (
        Array.isArray(item.supportedGenerationMethods) &&
        !item.supportedGenerationMethods.includes('generateContent')
      ) {
        continue;
      }
      const classified = classifyFutureModel(item.name, item.displayName);
      if (classified) {
        merged.set(classified.id, classified);
      }
    }

    const list = Array.from(merged.values()).sort((a, b) => b.versionScore - a.versionScore);
    cachedDiscoveredCatalog = list;
    lastRefreshAtMs = Date.now();
    saveStoredModelCatalog(JSON.stringify(list));

    return {
      models: list,
      refreshedFromApi: true,
      fetchedAt: new Date(lastRefreshAtMs).toISOString(),
    };
  } catch (err) {
    return {
      models: existing,
      refreshedFromApi: false,
      fetchedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Network error refreshing models.',
    };
  }
}

export function getEffectiveTier(prefs = getAiModelPreferences()): 'free' | 'pro' {
  if (prefs.tierMode === 'free') return 'free';
  if (prefs.tierMode === 'pro') return 'pro';
  return prefs.detectedTier;
}

export function getQualityBadgeLabel(rating: ModelQualityRating): string {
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
      return 'Bad / Limit';
    case 'unavailable':
      return 'Locked 0/0';
  }
}

export function getModelRuntimeStatuses(): ModelRuntimeStatus[] {
  const catalog = getDiscoveredCatalogSync();
  const prefs = getAiModelPreferences();
  const tier = getEffectiveTier(prefs);
  const pacificDate = getPacificDateString();
  const usageRows = listModelDailyUsage(pacificDate);
  const usageMap = new Map(usageRows.map((u) => [u.modelId, u]));
  const now = Date.now();

  return catalog.map((model) => {
    const usage = usageMap.get(model.id);
    const effectiveRpm = tier === 'pro' ? model.defaultProRpm : model.defaultFreeRpm;
    const effectiveRpd = tier === 'pro' ? model.defaultProRpd : model.defaultFreeRpd;
    const lockedZero =
      Boolean(usage?.lockedZero) || (tier === 'free' && (model.likelyLockedOnFree || effectiveRpd === 0));
    const usedToday = usage?.usedCount ?? 0;
    const exhaustedToday = Boolean(usage?.exhaustedToday) || (effectiveRpd > 0 && usedToday >= effectiveRpd);
    const remainingToday = lockedZero || exhaustedToday ? 0 : Math.max(0, effectiveRpd - usedToday);
    const cdMs = Math.max(0, (shortCooldownUntil.get(model.id) ?? 0) - now);
    const isDisabled = prefs.disabledModels.includes(model.id);

    let qualityRating: ModelQualityRating = model.baseQuality;
    let statusLabel = `${remainingToday}/${effectiveRpd} left today`;

    if (lockedZero) {
      qualityRating = 'unavailable';
      statusLabel = 'Locked on Free Tier (0/0)';
    } else if (isDisabled) {
      qualityRating = 'bad';
      statusLabel = 'Disabled by user';
    } else if (exhaustedToday) {
      qualityRating = 'bad';
      statusLabel = `Daily limit reached (${usedToday}/${effectiveRpd})`;
    } else if (cdMs > 0) {
      qualityRating = model.baseQuality === 'excellent' ? 'good' : model.baseQuality;
      statusLabel = `RPM cooldown (${Math.ceil(cdMs / 1000)}s)`;
    }

    return {
      ...model,
      effectiveRpm,
      effectiveRpd,
      usedToday,
      remainingToday,
      exhaustedToday,
      lockedZero,
      cooldownRemainingSec: Math.ceil(cdMs / 1000),
      qualityRating,
      qualityLabel: getQualityBadgeLabel(qualityRating),
      statusLabel,
      lastError: usage?.lastError ?? null,
    };
  });
}

export function summarizeGeminiError(err: unknown): FriendlyErrorSummary {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403') || lower.includes('gemini_api_key')) {
    return {
      status: 403,
      shortMessage: 'Gemini API key is missing, invalid, or restricted. Check AI Key settings.',
      actionLabel: 'Update Gemini Key',
      actionType: 'switch_key',
      isDailyQuota: false,
      isRateLimit: false,
      isLockedZero: false,
    };
  }

  const retryMatch = raw.match(/retry in\s+([0-9hms.]+)/i);
  const retryText = retryMatch ? retryMatch[1].replace(/\.\d+s$/, 's') : '';

  const isZero = /\blimit:\s*0\b/i.test(raw) || /"quotaValue":\s*"0"/i.test(raw);
  if (isZero) {
    return {
      status: 429,
      shortMessage: 'This model is locked on Free Tier (limit: 0). Switching to active backup or use billing key.',
      actionLabel: 'Use Active Backups',
      actionType: 'enable_billing',
      isDailyQuota: true,
      isRateLimit: true,
      isLockedZero: true,
    };
  }

  const isDaily =
    /PerDay|GenerateRequestsPerDay|daily free-tier|exceeded your current quota/i.test(raw) &&
    !/PerMinute/i.test(raw);

  if (isDaily) {
    return {
      status: 429,
      shortMessage: `Daily quota used up on this model${retryText ? ` (resets in ~${retryText})` : ` (resets ${getNextResetIstLabel()})`}.`,
      actionLabel: 'Wait for Reset / Switch Key',
      actionType: 'wait_reset',
      isDailyQuota: true,
      isRateLimit: true,
      isLockedZero: false,
    };
  }

  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || /PerMinute/i.test(raw)) {
    return {
      status: 429,
      shortMessage: `Per-minute speed limit (3–5 RPM) hit briefly${retryText ? ` (${retryText})` : ''}. Pacing & failing over automatically.`,
      actionLabel: 'Retry Now',
      actionType: 'retry',
      isDailyQuota: false,
      isRateLimit: true,
      isLockedZero: false,
    };
  }

  if (raw.includes('503') || raw.includes('UNAVAILABLE') || lower.includes('high demand') || lower.includes('timed out')) {
    return {
      status: 503,
      shortMessage: 'Google Gemini server is briefly busy or timed out. Trying backup model.',
      actionLabel: 'Retry Now',
      actionType: 'retry',
      isDailyQuota: false,
      isRateLimit: false,
      isLockedZero: false,
    };
  }

  // Extract inner JSON error.message if present before stripping nested JSON payloads
  let extractedJsonMsg = '';
  try {
    const jsonStart = raw.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(raw.slice(jsonStart)) as { error?: { message?: string }; message?: string };
      extractedJsonMsg = String(parsed?.error?.message || parsed?.message || '').trim();
    }
  } catch {
    const msgMatch = raw.match(/"message"\s*:\s*"([^"]+)"/);
    if (msgMatch) extractedJsonMsg = msgMatch[1];
  }

  const cleanLine = (
    extractedJsonMsg ||
    raw.replace(/\{[\s\S]*\}/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();

  return {
    status: 500,
    shortMessage: (cleanLine || 'Unexpected Gemini error occurred.').slice(0, 180),
    actionLabel: 'Retry',
    actionType: 'retry',
    isDailyQuota: false,
    isRateLimit: false,
    isLockedZero: false,
  };
}

export function recordModelAttempt(modelId: string): void {
  const now = Date.now();
  const prev = rpmHistoryMs.get(modelId) ?? [];
  const pruned = prev.filter((t) => now - t < 65_000);
  pruned.push(now);
  rpmHistoryMs.set(modelId, pruned);

  const pacificDate = getPacificDateString(new Date(now));
  upsertModelDailyUsage({
    modelId,
    pacificDate,
    incrementUsed: 1,
  });
}

export function recordModelSuccess(modelId: string): void {
  const seeded = SEED_BY_ID.get(modelId);
  if (seeded?.likelyLockedOnFree) {
    const prefs = getAiModelPreferences();
    if (prefs.detectedTier !== 'pro') {
      saveAiModelPreferences({ detectedTier: 'pro' });
    }
  }
}

export function recordModelError(modelId: string, err: unknown): FriendlyErrorSummary {
  const summary = summarizeGeminiError(err);
  const pacificDate = getPacificDateString();
  const now = Date.now();
  const statusList = getModelRuntimeStatuses();
  const modelStatus = statusList.find((m) => m.id === modelId);

  if (summary.isLockedZero) {
    upsertModelDailyUsage({
      modelId,
      pacificDate,
      lockedZero: true,
      exhaustedToday: true,
      lastError: summary.shortMessage,
    });
    shortCooldownUntil.set(modelId, now + 6 * 60 * 60_000);
    return summary;
  }

  if (summary.isDailyQuota) {
    upsertModelDailyUsage({
      modelId,
      pacificDate,
      setUsedMin: modelStatus?.effectiveRpd || 10,
      exhaustedToday: true,
      lastError: summary.shortMessage,
    });
    shortCooldownUntil.set(modelId, now + 30 * 60_000);
    return summary;
  }

  if (summary.isRateLimit) {
    shortCooldownUntil.set(modelId, now + 22_000);
    upsertModelDailyUsage({
      modelId,
      pacificDate,
      lastError: summary.shortMessage,
    });
    return summary;
  }

  shortCooldownUntil.set(modelId, now + 8_000);
  upsertModelDailyUsage({
    modelId,
    pacificDate,
    lastError: summary.shortMessage,
  });
  return summary;
}

/**
 * Strictly enforces per-model RPM (especially <= 3 RPM for Free TTS models) BEFORE sending API requests.
 */
export async function waitForRpmSlot(modelId: string): Promise<void> {
  const statuses = getModelRuntimeStatuses();
  const info = statuses.find((m) => m.id === modelId);
  const rpmLimit = info?.effectiveRpm && info.effectiveRpm > 0 ? info.effectiveRpm : 3;

  // Enforce gentle minimum spacing on tight <= 5 RPM models (e.g. 21s gap for 3 RPM, or sliding window)
  const windowMs = 62_000;
  const now = Date.now();
  const history = (rpmHistoryMs.get(modelId) ?? []).filter((t) => now - t < windowMs);
  rpmHistoryMs.set(modelId, history);

  let waitMs = 0;
  if (history.length >= rpmLimit) {
    const oldest = history[history.length - rpmLimit];
    waitMs = Math.max(0, oldest + windowMs - now);
  } else if (rpmLimit <= 3 && history.length > 0) {
    // Spread 3 RPM calls evenly (~20.5s apart) so burst spikes never trigger 429
    const last = history[history.length - 1];
    const evenSpacing = Math.ceil(61_500 / rpmLimit);
    waitMs = Math.max(0, last + evenSpacing - now);
  }

  if (waitMs > 0 && waitMs <= 65_000) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

export function getCandidateModels(params: {
  capability: ModelCapability;
  requestedModel?: string;
  task?: 'script' | 'youtube' | 'tts' | 'image';
}): ModelRuntimeStatus[] {
  const prefs = getAiModelPreferences();
  const all = getModelRuntimeStatuses().filter((m) => m.capability === params.capability);

  // Filter out locked (0/0), disabled, or daily exhausted models
  const healthy = all.filter(
    (m) => !m.lockedZero && !m.exhaustedToday && !prefs.disabledModels.includes(m.id)
  );

  // Sort healthy models cleanly by versionScore descending, preferring not-in-cooldown first
  const sortedHealthy = [...healthy].sort((a, b) => {
    const aCd = a.cooldownRemainingSec > 0 ? 1 : 0;
    const bCd = b.cooldownRemainingSec > 0 ? 1 : 0;
    if (aCd !== bCd) return aCd - bCd;

    if (params.capability === 'tts') {
      // For TTS, prefer models with most remaining quota if equal version tier, keeping 3.8 first
      return b.versionScore - a.versionScore;
    }

    // For Text: if primary high-reasoning model is low (< 4 calls left), seamlessly prioritize high-RPD Flash Lite or newest
    return b.versionScore - a.versionScore;
  });

  // Determine user pinned/requested model priority
  const mode =
    params.task === 'youtube'
      ? prefs.youtubeSelectionMode
      : params.capability === 'tts'
      ? prefs.ttsSelectionMode
      : prefs.textSelectionMode;

  const customRaw =
    params.task === 'youtube'
      ? prefs.youtubeCustomModel
      : params.capability === 'tts'
      ? prefs.ttsCustomModel
      : prefs.textCustomModel;

  const pinned =
    params.task === 'youtube'
      ? prefs.youtubePinnedModel
      : params.capability === 'tts'
      ? prefs.ttsPinnedModel
      : prefs.textPinnedModel;

  const chosenId = (customRaw.trim() || params.requestedModel?.trim() || (mode === 'manual' ? pinned : '')).trim();

  if (chosenId) {
    const existingMatch = sortedHealthy.find((m) => m.id === chosenId);
    const ordered: ModelRuntimeStatus[] = [];
    if (existingMatch) {
      ordered.push(existingMatch);
    } else if (customRaw.trim()) {
      // Allow any brand-new custom model typed by user even before catalog lists it
      ordered.push({
        id: chosenId,
        displayName: chosenId,
        capability: params.capability,
        versionScore: 999,
        baseQuality: 'excellent',
        defaultFreeRpm: params.capability === 'tts' ? 3 : 10,
        defaultFreeRpd: params.capability === 'tts' ? 10 : 100,
        defaultProRpm: 60,
        defaultProRpd: 10000,
        likelyLockedOnFree: false,
        discoveredFromApi: false,
        effectiveRpm: params.capability === 'tts' ? 3 : 10,
        effectiveRpd: params.capability === 'tts' ? 10 : 100,
        usedToday: 0,
        remainingToday: params.capability === 'tts' ? 10 : 100,
        exhaustedToday: false,
        lockedZero: false,
        cooldownRemainingSec: 0,
        qualityRating: 'excellent',
        qualityLabel: 'Excellent',
        statusLabel: 'Custom model',
        lastError: null,
      });
    }

    if (mode === 'auto' || prefs.allowFallbackOnManual) {
      for (const m of sortedHealthy) {
        if (m.id !== chosenId) ordered.push(m);
      }
    }
    return ordered;
  }

  return sortedHealthy;
}

export function pickBestTtsModelForVideo(requestedModel?: string): string {
  const candidates = getCandidateModels({ capability: 'tts', requestedModel, task: 'tts' });
  if (candidates.length === 0) {
    return requestedModel || 'gemini-3.8-flash-lite-tts';
  }
  // Prefer a TTS model with >= 4 remaining calls today so 1 full video uses 1 consistent voice when possible
  const enoughForWholeVideo = candidates.find(
    (m) => m.remainingToday >= 4 && m.cooldownRemainingSec === 0
  );
  if (enoughForWholeVideo) return enoughForWholeVideo.id;
  return candidates[0].id;
}

export function getEstimatedTtsChunksForDuration(durationMinutes: ScriptDurationMinutes): number {
  switch (durationMinutes) {
    case 3:
      return 4;
    case 5:
      return 5;
    case 8:
      return 8;
    case 10:
      return 10;
    default:
      return 5;
  }
}

export function getCapacityForecast(durationMinutes: ScriptDurationMinutes = 5): CapacityForecast {
  const statuses = getModelRuntimeStatuses();
  const prefs = getAiModelPreferences();
  const tier = getEffectiveTier(prefs);

  const activeText = statuses.filter(
    (m) => m.capability === 'text' && !m.lockedZero && !prefs.disabledModels.includes(m.id)
  );
  const activeTts = statuses.filter(
    (m) => m.capability === 'tts' && !m.lockedZero && !prefs.disabledModels.includes(m.id)
  );

  const textTotalLimit = activeText.reduce((sum, m) => sum + m.effectiveRpd, 0);
  const textRemainingCalls = activeText.reduce((sum, m) => sum + m.remainingToday, 0);
  const ttsTotalLimit = activeTts.reduce((sum, m) => sum + m.effectiveRpd, 0);
  const ttsRemainingCalls = activeTts.reduce((sum, m) => sum + m.remainingToday, 0);

  const estimatedTtsPerVideo = getEstimatedTtsChunksForDuration(durationMinutes);
  const estimatedTextPerVideo = 2; // 1 script call + 1 YouTube description call per single shloka video

  const byText = Math.floor(textRemainingCalls / estimatedTextPerVideo);
  const byTts = Math.floor(ttsRemainingCalls / estimatedTtsPerVideo);
  const estimatedVideosRemaining = Math.max(0, Math.min(byText, byTts));

  const recText = getCandidateModels({ capability: 'text', task: 'script' })[0] ?? null;
  const recTts = getCandidateModels({ capability: 'tts', task: 'tts' })[0] ?? null;
  const recYt = getCandidateModels({ capability: 'text', task: 'youtube' })[0] ?? null;

  let blockReason: string | null = null;
  if (!process.env.GEMINI_API_KEY?.trim()) {
    blockReason = 'Gemini API Key is not configured.';
  } else if (ttsRemainingCalls < estimatedTtsPerVideo) {
    blockReason = `Not enough TTS quota left today (${ttsRemainingCalls}/${ttsTotalLimit} TTS calls left; a ${durationMinutes}m video needs ~${estimatedTtsPerVideo}). Wait for reset at ${getNextResetIstLabel()} or switch API key.`;
  } else if (textRemainingCalls < estimatedTextPerVideo) {
    blockReason = `Not enough Text quota left today (${textRemainingCalls}/${textTotalLimit}). Resets at ${getNextResetIstLabel()}.`;
  }

  const summaryText = blockReason
    ? blockReason
    : `Ready for ~${estimatedVideosRemaining} more ${durationMinutes}m video(s) today (${ttsRemainingCalls}/${ttsTotalLimit} TTS · ${textRemainingCalls}/${textTotalLimit} Text left)`;

  return {
    pacificDate: getPacificDateString(),
    nextResetIst: getNextResetIstLabel(),
    tierEffective: tier,
    durationMinutes,
    textRemainingCalls,
    textTotalLimit,
    ttsRemainingCalls,
    ttsTotalLimit,
    estimatedTtsPerVideo,
    estimatedTextPerVideo,
    estimatedVideosRemaining,
    canRunOneVideo: !blockReason && estimatedVideosRemaining >= 1,
    canRunThreeVideos: !blockReason && estimatedVideosRemaining >= 3,
    recommendedTextModel: recText?.id ?? null,
    recommendedTtsModel: recTts?.id ?? null,
    recommendedYoutubeModel: recYt?.id ?? null,
    recommendedTextQuality: recText?.qualityRating ?? 'unavailable',
    recommendedTtsQuality: recTts?.qualityRating ?? 'unavailable',
    summaryText,
    blockReason,
  };
}

export function resetQuotaTrackingToday(): void {
  resetModelDailyUsage(getPacificDateString());
  rpmHistoryMs.clear();
  shortCooldownUntil.clear();
}
