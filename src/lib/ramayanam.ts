export type SchedulingMode = 'automatic' | 'manual';
export type NumberingMode = 'automatic' | 'manual';
export type OperatingMode = 'review' | 'full_automation';

export type VideoStatus =
  | 'DRAFT'
  | 'ANALYZING'
  | 'METADATA READY'
  | 'READY TO UPLOAD'
  | 'UPLOADING'
  | 'SCHEDULED'
  | 'PUBLISHED'
  | 'FAILED';

export interface AppSettings {
  id: number;
  channelId: string;
  channelTitle: string;
  defaultPlaylistId: string;
  defaultPlaylistTitle: string;
  schedulingMode: SchedulingMode;
  dailyTime: string; // HH:mm
  frequencyDays: number; // 1 = every day, 2 = every 2 days, etc.
  timezone: string; // IANA timezone e.g. Asia/Kolkata
  language: string;
  contentSeries: string;
  madeForKids: boolean;
  sourceBaseUrl: string;
  kandaNumber: number;
  titleTemplate: string;
  descriptionTemplate: string;
  defaultTags: string[];
  numberingMode: NumberingMode;
  nextSarga: number;
  nextShloka: number;
  operatingMode: OperatingMode;
  requirePublishApproval: boolean;
  autoScanCompletedDrive: boolean;
  publishedFolderId: string;
  publishedFolderName: string;
  updatedAt: string;
}

export interface ExtractedIitkVerse {
  kanda: number;
  sarga: number;
  shloka: number;
  sourceUrl: string;
  identifier: string;
  sanskritShloka: string;
  padaccheda: string;
  wordMeanings: string;
  englishMeaning: string;
  chapterInfo: string;
  verseContext: string;
}

export interface VideoQueueItem {
  id: string;
  filename: string;
  originalFilename: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
  kanda: number;
  sarga: number;
  shloka: number;
  sourceUrl: string;
  sanskritShloka: string;
  padaccheda: string;
  wordMeanings: string;
  englishMeaning: string;
  verseContext: string;
  chapterInfo: string;
  teluguMeaning: string;
  teluguExplanation: string;
  title: string;
  description: string;
  tags: string[];
  playlistId: string;
  playlistTitle: string;
  madeForKids: boolean;
  schedulingMode: SchedulingMode;
  scheduledDate: string; // YYYY-MM-DD in item.timezone
  scheduledTime: string; // HH:mm in item.timezone
  timezone: string;
  publishAtUtc: string; // ISO-8601 UTC timestamp
  operatingMode: OperatingMode;
  approvedForUpload: boolean;
  approvedForPublish: boolean;
  status: VideoStatus;
  uploadProgress: number; // 0..100
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  playlistItemId: string | null;
  playlistVerified: boolean;
  retryCount: number;
  nextRetryAt: string | null;
  lastError: string | null;
  idempotencyKey: string;
  numberingCommitted: boolean;
  driveFileId?: string | null;
  driveFileUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_TITLE_TEMPLATE =
  'Bala Kanda {Sarga X Shloka Y} Valmiki Ramayanam in Telugu | Explanation #story #fyp #ramayan #trend';

export const DEFAULT_DESCRIPTION_TEMPLATE = `🙏 శ్రీమద్వాల్మీకి రామాయణం | బాలకాండ | {Sarga}.{Shloka}

📖 మూల శ్లోకం:

{SanskritShloka}

తెలుగు భావం:

{TeluguMeaning}

{TeluguExplanation}

📚 మూలం: IIT Kanpur Heritage – Valmiki Ramayana {SourceUrl}

━━━━━━━━━━━━━━

మన ఛానల్ గురించి

శ్రీమద్వాల్మీకి రామాయణాన్ని మూల సంస్కృత శ్లోకాల ఆధారంగా తెలుగులో అధ్యయనం చేద్దాం.

ప్రతి శ్లోకానికి పదచ్ఛేదం, పదార్థం, తాత్పర్యం, అంతరార్థం తెలుసుకుందాం.

🙏 జై శ్రీరామ్!

#ValmikiRamayanam #BalaKanda #RamayanamTelugu #SanskritShlokas #SriRama`;

export const DEFAULT_TAGS: string[] = [
  'Valmiki Ramayana',
  'Ramayanam Telugu',
  'Ramayana Full Story',
  'Original Ramayana',
  'Real Ramayana Story',
  'Sanatana Dharma',
  'Sanatan Dharma',
  'Hindu Dharma',
  'Hindu Mythology',
  'Indian Epics',
  'Ramayana Stories',
  'Telugu Stories',
  'Mythological Stories',
  'Spiritual Motivation',
  'Life Lessons',
  'Moral Stories',
  'Dharma',
  'Bhakti',
  'Devotional',
  'Sri Rama',
  'Jai Shri Ram',
  'Ramayana Facts',
  'Ramayana Explained',
  'Trending',
  'Telugu Devotional',
  'Sanskrit Shlokas',
  'Ramayana History',
  'story',
];

export const DEFAULT_SETTINGS_SEED: Omit<AppSettings, 'id' | 'updatedAt'> = {
  channelId: '',
  channelTitle: 'My Connected YouTube Channel',
  defaultPlaylistId: '',
  defaultPlaylistTitle: 'Bala Kanda Telugu',
  schedulingMode: 'automatic',
  dailyTime: '06:00',
  frequencyDays: 1,
  timezone: 'Asia/Kolkata',
  language: 'Telugu',
  contentSeries: 'Valmiki Ramayanam',
  madeForKids: false,
  sourceBaseUrl: 'https://heritage.iitk.ac.in/VRAM/1.1.1',
  kandaNumber: 1,
  titleTemplate: DEFAULT_TITLE_TEMPLATE,
  descriptionTemplate: DEFAULT_DESCRIPTION_TEMPLATE,
  defaultTags: [...DEFAULT_TAGS],
  numberingMode: 'automatic',
  nextSarga: 1,
  nextShloka: 1,
  operatingMode: 'full_automation',
  requirePublishApproval: false,
  autoScanCompletedDrive: true,
  publishedFolderId: '',
  publishedFolderName: '',
};

export function parseIitkSourceUrl(url: string): {
  basePrefix: string;
  kanda?: number;
  sarga?: number;
  shloka?: number;
} {
  const fallback = 'https://heritage.iitk.ac.in/VRAM';
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { basePrefix: fallback };
  }

  const verseMatch = trimmed.match(/^(https?:\/\/.+?)\/(\d+)\.(\d+)\.(\d+)\/?$/i);
  if (verseMatch) {
    return {
      basePrefix: verseMatch[1].replace(/\/+$/, ''),
      kanda: Math.max(1, Number(verseMatch[2])),
      sarga: Math.max(1, Number(verseMatch[3])),
      shloka: Math.max(1, Number(verseMatch[4])),
    };
  }

  return {
    basePrefix: trimmed.replace(/\/+$/, ''),
  };
}

export function buildIitkSourceUrl(
  kanda: number,
  sarga: number,
  shloka: number,
  sourceBaseUrl?: string
): string {
  const k = Math.max(1, Math.floor(kanda));
  const sg = Math.max(1, Math.floor(sarga));
  const sh = Math.max(1, Math.floor(shloka));
  const { basePrefix } = parseIitkSourceUrl(sourceBaseUrl || '');
  return `${basePrefix}/${k}.${sg}.${sh}`;
}

export function formatYouTubeTitle(
  template: string,
  sarga: number,
  shloka: number,
  kandaName = 'Bala Kanda'
): string {
  const safeTemplate = template.trim() ? template : DEFAULT_TITLE_TEMPLATE;
  return safeTemplate
    .replace(/\{Sarga X Shloka Y\}/gi, `Sarga ${sarga} Shloka ${shloka}`)
    .replace(/\{Sarga\}/gi, String(sarga))
    .replace(/\{Shloka\}/gi, String(shloka))
    .replace(/\{Kanda\}/gi, kandaName);
}

export function formatYouTubeDescription(
  template: string,
  params: {
    sarga: number;
    shloka: number;
    sanskritShloka: string;
    teluguMeaning: string;
    teluguExplanation: string;
    sourceUrl: string;
  }
): string {
  const safeTemplate = template.trim() ? template : DEFAULT_DESCRIPTION_TEMPLATE;
  return safeTemplate
    .replace(/\{Sarga\}/gi, String(params.sarga))
    .replace(/\{Shloka\}/gi, String(params.shloka))
    .replace(/\{SanskritShloka\}/gi, params.sanskritShloka.trim())
    .replace(/\{TeluguMeaning\}/gi, params.teluguMeaning.trim())
    .replace(/\{TeluguExplanation\}/gi, params.teluguExplanation.trim())
    .replace(/\{SourceUrl\}/gi, params.sourceUrl.trim());
}

export interface TagValidationResult {
  valid: boolean;
  tags: string[];
  rawCharCount: number;
  commaJoinedLength: number;
  youtubeApiLength: number;
  maxAllowed: number;
  remainingChars: number;
  errors: string[];
}

export function validateYouTubeTags(tagsInput: string[]): TagValidationResult {
  const cleaned = tagsInput.map((t) => t.trim()).filter(Boolean);
  const errors: string[] = [];

  for (const tag of cleaned) {
    if (/[<>]/.test(tag)) {
      errors.push(`Tag "${tag}" contains disallowed angle brackets (< or >).`);
    }
    if (tag.length > 100) {
      errors.push(`Tag "${tag}" is too long (${tag.length} chars).`);
    }
  }

  const rawCharCount = cleaned.reduce((sum, t) => sum + t.length, 0);
  const commaJoinedLength = cleaned.join(',').length;
  // YouTube Data API v3 wraps multi-word tags with quotes internally when validating the 500-char limit
  const youtubeApiLength =
    cleaned.length === 0
      ? 0
      : cleaned
          .map((t) => (/\s/.test(t) ? `"${t}"` : t))
          .join(',').length;

  const maxAllowed = 500;
  if (youtubeApiLength > maxAllowed) {
    errors.push(
      `Total YouTube tag length (${youtubeApiLength} chars including separators/quotes) exceeds YouTube's ${maxAllowed}-character limit. Remove or shorten tags instead of truncating.`
    );
  }

  return {
    valid: errors.length === 0,
    tags: cleaned,
    rawCharCount,
    commaJoinedLength,
    youtubeApiLength,
    maxAllowed,
    remainingChars: maxAllowed - youtubeApiLength,
    errors,
  };
}

export function computeNextNumberingPointer(params: {
  currentSarga: number;
  currentShloka: number;
  usedSarga: number;
  usedShloka: number;
  alreadyCommitted: boolean;
}): { nextSarga: number; nextShloka: number } {
  if (params.alreadyCommitted) {
    return {
      nextSarga: params.currentSarga,
      nextShloka: params.currentShloka,
    };
  }
  return {
    nextSarga: params.usedSarga,
    nextShloka: params.usedShloka + 1,
  };
}

export function parseIitkHtml(
  html: string,
  kanda: number,
  sarga: number,
  shloka: number
): ExtractedIitkVerse {
  const sourceUrl = buildIitkSourceUrl(kanda, sarga, shloka);
  const expectedIdentifier = `VRAM ${kanda}.${sarga}.${shloka}`;

  const scriptMatches = [
    ...html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  ];

  let quotation: Record<string, unknown> | null = null;
  let englishTranslation = '';
  let padartha = '';
  const commentaryTexts: string[] = [];

  for (const match of scriptMatches) {
    try {
      const data = JSON.parse(match[1]) as Record<string, unknown>;
      const type = String(data['@type'] || '');
      const id = String(data['@id'] || '');

      if (type === 'Quotation' && String(data['identifier'] || '').trim() === expectedIdentifier) {
        quotation = data;
      } else if (type === 'CreativeWork' && id.includes('#translation-iitk_english')) {
        englishTranslation = String(data['text'] || '').trim();
      } else if (type === 'CreativeWork' && id.includes('#translation-padartha')) {
        padartha = String(data['text'] || '').trim();
      } else if (type === 'ScholarlyArticle' && id.includes('#commentary-') && id.endsWith('_en')) {
        const text = String(data['text'] || '').trim();
        if (text) commentaryTexts.push(text.slice(0, 400));
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  if (!quotation || !String(quotation['text'] || '').trim()) {
    throw new Error(
      `Verse ${expectedIdentifier} was not found at ${sourceUrl}. Verify the Sarga and Shloka number exist in Valmiki Ramayanam.`
    );
  }

  const sanskritShloka = String(quotation['text']).trim();

  // Extract Padaccheda Sanskrit tokens from padartha if available
  const padacchedaTokens: string[] = [];
  if (padartha) {
    const segments = padartha.split(',');
    for (const seg of segments) {
      const devanagariMatch = seg.match(/[\u0900-\u097F\s:।]+/);
      if (devanagariMatch && devanagariMatch[0].trim()) {
        padacchedaTokens.push(devanagariMatch[0].trim());
      }
    }
  }

  const sectionMatch = html.match(/<a\s+href=["']\/VRAM\/section\/[^"']+["'][^>]*>([^<]+)<\/a>/i);
  const rawChapter = sectionMatch ? decodeHtmlEntities(sectionMatch[1].trim()) : '';
  const chapterInfo = rawChapter
    ? `Bala Kanda · Sarga ${sarga} — ${rawChapter}`
    : `Bala Kanda · Sarga ${sarga}`;

  return {
    kanda,
    sarga,
    shloka,
    sourceUrl,
    identifier: expectedIdentifier,
    sanskritShloka,
    padaccheda: padacchedaTokens.join(' | '),
    wordMeanings: padartha,
    englishMeaning: englishTranslation,
    chapterInfo,
    verseContext: commentaryTexts[0] || rawChapter || 'Valmiki Ramayanam Bala Kanda',
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// Timezone helpers using built-in Intl.DateTimeFormat (supports any IANA zone like Asia/Kolkata)
function getZoneParts(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: hour === 24 ? 0 : hour,
    minute: get('minute'),
    second: get('second'),
  };
}

export function zonedDateTimeToUtcIso(
  dateStr: string, // YYYY-MM-DD
  timeStr: string, // HH:mm
  timezone: string
): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  if (!year || !month || !day || Number.isNaN(hour) || Number.isNaN(minute)) {
    throw new Error(`Invalid scheduled date/time: ${dateStr} ${timeStr}`);
  }

  // Initial UTC guess
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const zoned = getZoneParts(utcGuess, timezone);
  const zonedAsUtc = Date.UTC(
    zoned.year,
    zoned.month - 1,
    zoned.day,
    zoned.hour,
    zoned.minute,
    zoned.second
  );
  const offsetMs = zonedAsUtc - utcGuess.getTime();
  const adjusted = new Date(utcGuess.getTime() - offsetMs);

  // Second pass to handle DST transitions accurately
  const zoned2 = getZoneParts(adjusted, timezone);
  const zoned2AsUtc = Date.UTC(
    zoned2.year,
    zoned2.month - 1,
    zoned2.day,
    zoned2.hour,
    zoned2.minute,
    zoned2.second
  );
  const offsetMs2 = zoned2AsUtc - adjusted.getTime();
  if (offsetMs2 !== offsetMs) {
    return new Date(utcGuess.getTime() - offsetMs2).toISOString();
  }
  return adjusted.toISOString();
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isTransientNetworkError(errOrMsg: unknown): boolean {
  const msg = errOrMsg instanceof Error ? `${errOrMsg.message} ${(errOrMsg as any).cause?.code || ''}` : String(errOrMsg ?? '');
  if (!msg) return false;
  if (/missing shloka|already uploaded|daily max limit|quotaexceeded|uploadlimitexceeded|invalid_grant|revoked/i.test(msg)) {
    return false;
  }
  return /fetch failed|econnreset|etimedout|eai_again|econnrefused|epipe|enotfound|und_err|socket|timeout|aborted|aborterror|timeouterror|network|unexpected gemini error|http\s*(?:429|500|502|503|504)|temporarily unavailable/i.test(
    msg
  );
}

export interface ScheduledSlotCandidateRow {
  status: string;
  updatedAt?: string | null;
  errorMessage?: string | null;
}

export type ScheduledSlotDecision =
  | { action: 'run'; slotDate: string; slotTime: string }
  | { action: 'wait'; reason: string; slotDate: string; slotTime: string }
  | { action: 'skip'; reason: string; slotDate: string; slotTime: string };

function toMinutes24(time24: string): number {
  const [h, m] = time24.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Picks the next 9 AM / 3 PM / 7 PM IST slot cleanly:
 * - Automatic cron (`isScheduledCron=true`): stays on today's IST date (`dayOffset = 0`), enforces the
 *   prep window (`prepWindowMinutes`, default 225 min = 3h45m) so backup cron ticks never steal later
 *   slots prematurely, and retries transient errors without spamming permanent ones.
 * - Manual trigger (`isScheduledCron=false`): immediately selects the next open/failed slot across days.
 */
export function pickScheduledTargetSlot(params: {
  slotsIst: readonly string[];
  istDateStr: string;
  minutesOfDay: number;
  overrideRaw?: string;
  isScheduledCron: boolean;
  prepWindowMinutes?: number;
  nowMs?: number;
  getSlotRow: (slotKey: string) => ScheduledSlotCandidateRow | null | undefined;
}): ScheduledSlotDecision {
  const normalizedSlots =
    params.slotsIst.filter((s) => /^\d{2}:\d{2}$/.test(s)).sort() || [];
  const effectiveSlots =
    normalizedSlots.length > 0 ? normalizedSlots : [...FIXED_DAILY_PUBLISH_SLOTS];
  const prepWindow = Math.max(60, params.prepWindowMinutes ?? 225);
  const nowMs = params.nowMs ?? Date.now();
  const overrideRaw = (params.overrideRaw || 'auto').trim();

  if (/^\d{2}:\d{2}$/.test(overrideRaw)) {
    const todayKey = `${params.istDateStr}_${overrideRaw}`;
    const existing = params.getSlotRow(todayKey);
    if (!existing || existing.status === 'failed') {
      return { action: 'run', slotDate: params.istDateStr, slotTime: overrideRaw };
    }
    return {
      action: 'run',
      slotDate: addDaysToDateStr(params.istDateStr, 1),
      slotTime: overrideRaw,
    };
  }

  if (params.isScheduledCron) {
    const scheduledToday = effectiveSlots.filter(
      (st) => params.getSlotRow(`${params.istDateStr}_${st}`)?.status === 'scheduled'
    ).length;
    if (scheduledToday >= effectiveSlots.length) {
      return {
        action: 'skip',
        reason: `Daily max limit (${effectiveSlots.length}/day) already scheduled for ${params.istDateStr}.`,
        slotDate: params.istDateStr,
        slotTime: effectiveSlots[0],
      };
    }

    for (const st of effectiveSlots) {
      if (toMinutes24(st) <= params.minutesOfDay + 5) {
        continue;
      }
      const slotKey = `${params.istDateStr}_${st}`;
      const existing = params.getSlotRow(slotKey);
      if (existing?.status === 'scheduled') {
        continue;
      }

      const minutesUntil = toMinutes24(st) - params.minutesOfDay;
      if (minutesUntil > prepWindow) {
        return {
          action: 'wait',
          reason: `Next open slot ${st} IST is ${minutesUntil}m away (opens within ${prepWindow}m window). Resting cleanly.`,
          slotDate: params.istDateStr,
          slotTime: st,
        };
      }

      if (existing?.status === 'failed' && existing.updatedAt) {
        const ageMs = nowMs - Date.parse(existing.updatedAt);
        const transient = isTransientNetworkError(existing.errorMessage);
        const cooldownMs = transient ? 10 * 60_000 : 50 * 60_000;
        if (Number.isFinite(ageMs) && ageMs < cooldownMs) {
          return {
            action: 'skip',
            reason: `Slot ${slotKey} failed recently (${existing.errorMessage || 'failed'}). Cooling down before retry.`,
            slotDate: params.istDateStr,
            slotTime: st,
          };
        }
      }

      return { action: 'run', slotDate: params.istDateStr, slotTime: st };
    }

    return {
      action: 'skip',
      reason: `No open future slots left today (${params.istDateStr}). Waiting for tomorrow's morning prep window.`,
      slotDate: addDaysToDateStr(params.istDateStr, 1),
      slotTime: effectiveSlots[0],
    };
  }

  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const d = addDaysToDateStr(params.istDateStr, dayOffset);
    const scheduledCount = effectiveSlots.filter(
      (st) => params.getSlotRow(`${d}_${st}`)?.status === 'scheduled'
    ).length;
    if (scheduledCount >= effectiveSlots.length) {
      continue;
    }
    for (const st of effectiveSlots) {
      if (dayOffset === 0 && toMinutes24(st) <= params.minutesOfDay + 5) {
        continue;
      }
      const existing = params.getSlotRow(`${d}_${st}`);
      if (!existing || existing.status !== 'scheduled') {
        return { action: 'run', slotDate: d, slotTime: st };
      }
    }
  }

  return {
    action: 'run',
    slotDate: addDaysToDateStr(params.istDateStr, 1),
    slotTime: effectiveSlots[0],
  };
}

// Fixed 3 daily publishing windows: Morning 9:00 AM, Afternoon 3:00 PM, Evening 7:00 PM (max 3/day)
export const FIXED_DAILY_PUBLISH_SLOTS = ['09:00', '15:00', '19:00'] as const;

export function computeNextScheduledSlot(params: {
  existingPublishAtUtcList: string[];
  dailyTime?: string; // legacy optional override; ignored when fixed 3x/day slots apply
  dailySlots?: readonly string[];
  timezone: string;
  frequencyDays?: number;
  now?: Date;
}): {
  scheduledDate: string;
  scheduledTime: string;
  timezone: string;
  publishAtUtc: string;
} {
  const now = params.now ?? new Date();
  const tz = params.timezone || 'Asia/Kolkata';

  const slots = (
    params.dailySlots && params.dailySlots.length > 0
      ? [...params.dailySlots]
      : [...FIXED_DAILY_PUBLISH_SLOTS]
  )
    .filter((s) => /^\d{2}:\d{2}$/.test(s))
    .sort();

  const effectiveSlots = slots.length > 0 ? slots : [...FIXED_DAILY_PUBLISH_SLOTS];

  const nowParts = getZoneParts(now, tz);
  const todayStr = `${nowParts.year}-${String(nowParts.month).padStart(2, '0')}-${String(nowParts.day).padStart(2, '0')}`;

  // Track occupied slots (by exact local YYYY-MM-DD HH:mm AND UTC ms proximity) + daily counts
  const occupiedSlotKeys = new Set<string>();
  const occupiedTimestampsMs: number[] = [];
  const countByDate = new Map<string, number>();

  for (const iso of params.existingPublishAtUtcList) {
    if (!iso) continue;
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) continue;
    occupiedTimestampsMs.push(ms);
    const parts = getZoneParts(new Date(ms), tz);
    const dStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const tStr = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
    occupiedSlotKeys.add(`${dStr} ${tStr}`);
    countByDate.set(dStr, (countByDate.get(dStr) ?? 0) + 1);
  }

  const maxPerDay = effectiveSlots.length; // Max 3/day (9 AM, 3 PM, 7 PM)

  for (let dayOffset = 0; dayOffset < 365; dayOffset += 1) {
    const candidateDate = addDaysToDateStr(todayStr, dayOffset);
    if ((countByDate.get(candidateDate) ?? 0) >= maxPerDay) {
      continue;
    }

    for (const timeStr of effectiveSlots) {
      const slotKey = `${candidateDate} ${timeStr}`;
      if (occupiedSlotKeys.has(slotKey)) {
        continue;
      }

      const candidateUtc = zonedDateTimeToUtcIso(candidateDate, timeStr, tz);
      const candidateMs = new Date(candidateUtc).getTime();

      // Must be strictly in the future (+5 min buffer so YouTube publishAt accepts cleanly)
      if (candidateMs <= now.getTime() + 5 * 60_000) {
        continue;
      }

      // Guard against collision within 25 min of an already queued video
      const collides = occupiedTimestampsMs.some((ms) => Math.abs(ms - candidateMs) < 25 * 60_000);
      if (collides) {
        continue;
      }

      return {
        scheduledDate: candidateDate,
        scheduledTime: timeStr,
        timezone: tz,
        publishAtUtc: candidateUtc,
      };
    }
  }

  const fallbackDate = addDaysToDateStr(todayStr, 1);
  return {
    scheduledDate: fallbackDate,
    scheduledTime: effectiveSlots[0],
    timezone: tz,
    publishAtUtc: zonedDateTimeToUtcIso(fallbackDate, effectiveSlots[0], tz),
  };
}

export function buildYouTubeUploadResource(item: {
  title: string;
  description: string;
  tags: string[];
  madeForKids: boolean;
  publishAtUtc: string;
  requirePublishApproval: boolean;
  approvedForPublish: boolean;
}) {
  const tagValidation = validateYouTubeTags(item.tags);
  if (!tagValidation.valid) {
    throw new Error(tagValidation.errors.join(' '));
  }

  const isImmediatePublic = item.publishAtUtc === 'IMMEDIATE_PUBLIC';
  const canAttachSchedule = !item.requirePublishApproval || item.approvedForPublish;
  const publishMs = isImmediatePublic ? NaN : new Date(item.publishAtUtc).getTime();
  const isFutureSchedule = !isImmediatePublic && !Number.isNaN(publishMs) && publishMs > Date.now() + 60_000;

  return {
    snippet: {
      title: item.title.slice(0, 100),
      description: item.description.slice(0, 5000),
      tags: tagValidation.tags,
      categoryId: '22',
      defaultLanguage: 'te',
      defaultAudioLanguage: 'te',
    },
    status: {
      privacyStatus: isImmediatePublic ? 'public' : 'private',
      selfDeclaredMadeForKids: Boolean(item.madeForKids),
      ...(!isImmediatePublic && canAttachSchedule && isFutureSchedule ? { publishAt: item.publishAtUtc } : {}),
    },
  };
}

// 4 MB chunks stay safely below Cloud Run's 32 MB HTTP/1.1 request body limit
export const UPLOAD_CHUNK_SIZE_BYTES = 4 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

export interface ChunkRange {
  index: number;
  start: number;
  end: number;
  size: number;
}

export function computeChunkRanges(
  totalBytes: number,
  chunkSize = UPLOAD_CHUNK_SIZE_BYTES
): ChunkRange[] {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    throw new Error('Video file size must be greater than 0 bytes.');
  }
  if (totalBytes > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error('Video file exceeds the 2 GB maximum upload limit.');
  }
  if (!Number.isFinite(chunkSize) || chunkSize <= 0) {
    throw new Error('Chunk size must be positive.');
  }

  const ranges: ChunkRange[] = [];
  let offset = 0;
  let index = 0;
  while (offset < totalBytes) {
    const end = Math.min(offset + chunkSize, totalBytes);
    ranges.push({
      index,
      start: offset,
      end,
      size: end - offset,
    });
    offset = end;
    index += 1;
  }
  return ranges;
}

export function validateChunkWrite(params: {
  expectedOffset: number;
  receivedOffset: number;
  chunkLength: number;
  totalBytes: number;
  maxChunkBytes?: number;
}): { ok: true; nextOffset: number } | { ok: false; status: number; error: string } {
  const maxChunk = params.maxChunkBytes ?? UPLOAD_CHUNK_SIZE_BYTES * 2;
  if (!Number.isInteger(params.receivedOffset) || params.receivedOffset < 0) {
    return { ok: false, status: 400, error: 'Invalid chunk offset.' };
  }
  if (params.receivedOffset !== params.expectedOffset) {
    return {
      ok: false,
      status: 409,
      error: `Chunk offset mismatch (expected ${params.expectedOffset}, received ${params.receivedOffset}).`,
    };
  }
  if (params.chunkLength <= 0) {
    return { ok: false, status: 400, error: 'Chunk body cannot be empty.' };
  }
  if (params.chunkLength > maxChunk) {
    return { ok: false, status: 413, error: 'Chunk exceeds allowed per-request size.' };
  }
  const nextOffset = params.expectedOffset + params.chunkLength;
  if (nextOffset > params.totalBytes) {
    return { ok: false, status: 400, error: 'Uploaded bytes exceed declared file size.' };
  }
  return { ok: true, nextOffset };
}

/**
 * Extracts Kanda/Sarga/Shloka numbers from Drive MP4 filenames such as
 * "BalaKanda_Sarga_01_Shloka_03.mp4", "BalaKanda_Sarga_01_Shlokas_01-20.mp4",
 * "1.2.3.mp4", "Sarga_1_Shloka_5.mp4", "k1_s2_sh3.mp4", or "1-2-3_story.mp4".
 */
export function parseVerseFromDriveFilename(filename: string): {
  kanda?: number;
  sarga?: number;
  shloka?: number;
} {
  const base = filename.replace(/\.[^/.]+$/, '');
  const lower = base.toLowerCase();

  const kandaMap: Array<[RegExp, number]> = [
    [/bala\s*kanda/i, 1],
    [/ayodhya\s*kanda/i, 2],
    [/aranya\s*kanda/i, 3],
    [/kishkindha\s*kanda/i, 4],
    [/sundara\s*kanda/i, 5],
    [/yuddha\s*kanda/i, 6],
    [/uttara\s*kanda/i, 7],
  ];
  let detectedKanda: number | undefined;
  for (const [rx, num] of kandaMap) {
    if (rx.test(lower)) {
      detectedKanda = num;
      break;
    }
  }
  if (!detectedKanda) {
    const kNumMatch = base.match(/kanda[_\-\s]*(\d{1,2})(?=$|[_\-\s.])/i);
    if (kNumMatch) detectedKanda = Number(kNumMatch[1]);
  }

  const kss = base.match(/(?:k|kanda)?[_\-\s]*(\d{1,2})[._\-]+(\d{1,3})[._\-]+(\d{1,3})/i);
  if (kss) {
    return {
      kanda: detectedKanda ?? Number(kss[1]),
      sarga: Number(kss[2]),
      shloka: Number(kss[3]),
    };
  }

  const sargaMatch = base.match(/sarga[_\-\s]*(\d{1,3})/i);
  const shlokaMatch = base.match(/(?:shlokas?|sholka|solka|sloka)[_\-\s]*(\d{1,3})/i);
  if (sargaMatch || shlokaMatch) {
    return {
      ...(detectedKanda ? { kanda: detectedKanda } : {}),
      ...(sargaMatch ? { sarga: Number(sargaMatch[1]) } : {}),
      ...(shlokaMatch ? { shloka: Number(shlokaMatch[1]) } : {}),
    };
  }

  const pair = base.match(/^(\d{1,3})[._\-](\d{1,3})(?:$|[_\-\s])/);
  if (pair) {
    return {
      ...(detectedKanda ? { kanda: detectedKanda } : {}),
      sarga: Number(pair[1]),
      shloka: Number(pair[2]),
    };
  }

  return detectedKanda ? { kanda: detectedKanda } : {};
}


