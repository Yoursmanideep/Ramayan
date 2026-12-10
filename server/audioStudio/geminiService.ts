import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ExtractedSargaSource,
  ExtractedShloka,
  GenerationProgressStage,
  ReasoningModelOption,
  ScriptDurationMinutes,
  ScriptGenerationResult,
  ShlokaAnalysis,
} from '../../src/types/ramayana';
import {
  assembleNarrationScript,
  countWords,
} from '../../src/utils/ramayanaVerification.ts';
import {
  getCandidateModels,
  recordModelAttempt,
  recordModelError,
  recordModelSuccess,
  summarizeGeminiError,
  waitForRpmSlot,
} from '../modelManager';

function getAiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const modelCooldownUntil = new Map<string, number>();
const dailyExhaustedModels = new Map<string, number>();

function scopedModelKey(model: string): string {
  const key = process.env.GEMINI_API_KEY ?? '';
  const suffix = key.length >= 6 ? key.slice(-6) : 'none';
  return `${suffix}:${model}`;
}

function isDailyQuotaExhaustedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('PerDay') ||
    msg.includes('GenerateRequestsPerDay') ||
    msg.toLowerCase().includes('exceeded your current quota') ||
    msg.includes('limit: 0')
  );
}

function isModelDailyExhausted(model: string): boolean {
  return (dailyExhaustedModels.get(scopedModelKey(model)) ?? 0) > Date.now();
}

function isModelOnCooldown(model: string): boolean {
  return isModelDailyExhausted(model) || (modelCooldownUntil.get(scopedModelKey(model)) ?? 0) > Date.now();
}

function markModelCooldown(model: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  const key = scopedModelKey(model);
  if (isDailyQuotaExhaustedError(err)) {
    // Free-tier daily RPD limit exhausted — avoid hitting this model until reset
    const until = Date.now() + 6 * 60 * 60_000;
    dailyExhaustedModels.set(key, until);
    modelCooldownUntil.set(key, until);
    return;
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    modelCooldownUntil.set(key, Date.now() + 10_000);
    return;
  }
  if (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.toLowerCase().includes('high demand') ||
    msg.includes('timed out')
  ) {
    modelCooldownUntil.set(key, Date.now() + (msg.includes('timed out') ? 45_000 : 5_000));
  }
}

class GeminiCombinedFailoverError extends Error {
  readonly primaryModel: string;
  readonly primaryError: unknown;
  readonly fallbackModel: string;
  readonly fallbackError: unknown;

  constructor(
    primaryModel: string,
    primaryError: unknown,
    fallbackModel: string,
    fallbackError: unknown
  ) {
    const pMsg = primaryError instanceof Error ? primaryError.message : String(primaryError);
    const fMsg = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
    super(`[${primaryModel}: ${pMsg}] -> [${fallbackModel}: ${fMsg}]`);
    this.primaryModel = primaryModel;
    this.primaryError = primaryError;
    this.fallbackModel = fallbackModel;
    this.fallbackError = fallbackError;
  }
}

export function formatGeminiError(err: unknown): {
  status: number;
  message: string;
} {
  const friendly = summarizeGeminiError(err);
  return {
    status: friendly.status,
    message: friendly.shortMessage,
  };
}

function isTransientCapacityError(err: unknown, includeRateLimit = false): boolean {
  if (isDailyQuotaExhaustedError(err)) {
    // Never waste retries sleeping on a PerDay quota exhaustion; fail over immediately.
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('500') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('fetch failed') ||
    msg.includes('timed out') ||
    (includeRateLimit && (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')))
  );
}

function shouldFailoverModel(err: unknown): boolean {
  return isTransientCapacityError(err, true) || isDailyQuotaExhaustedError(err);
}

async function withAbortTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 2,
  includeRateLimit = false,
  baseDelayMs = 1200
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientCapacityError(err, includeRateLimit) || attempt === maxAttempts) {
        throw err;
      }

      const delayMs = baseDelayMs * attempt + Math.floor(Math.random() * 500);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function getTargetWordsForDuration(duration: ScriptDurationMinutes): number {
  switch (duration) {
    case 3:
      return 380;
    case 5:
      return 600;
    case 8:
      return 960;
    case 10:
      return 1200;
  }
}

function pickStandardFallbackModel(current: string): string {
  return current === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
}

function selectInitialModel(requested: string): string {
  if (requested === 'gemini-4-carbon') return requested;
  const fallback = pickStandardFallbackModel(requested);
  // Never pick a daily-exhausted model when the backup is not daily-exhausted
  if (isModelDailyExhausted(requested) && !isModelDailyExhausted(fallback)) {
    return fallback;
  }
  if (isModelOnCooldown(requested) && !isModelOnCooldown(fallback)) {
    return fallback;
  }
  return requested;
}

async function executeWithFailover<T>(params: {
  requestedModel: string;
  runner: (targetModel: string, attempts: number, baseDelayMs: number) => Promise<T>;
}): Promise<T> {
  const { requestedModel, runner } = params;
  const candidates = getCandidateModels({
    capability: 'text',
    requestedModel: requestedModel === 'auto' ? undefined : requestedModel,
    task: 'script',
  });
  const modelQueue =
    candidates.length > 0
      ? candidates.map((c) => c.id)
      : [requestedModel || 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

  let lastErr: unknown = null;
  for (const targetModel of modelQueue) {
    try {
      await waitForRpmSlot(targetModel);
      recordModelAttempt(targetModel);
      const isLite = targetModel.includes('lite');
      const result = await runner(targetModel, isLite ? 3 : 2, isLite ? 1400 : 1200);
      recordModelSuccess(targetModel);
      return result;
    } catch (err) {
      lastErr = err;
      markModelCooldown(targetModel, err);
      const summary = recordModelError(targetModel, err);
      if (summary.status === 403) {
        throw new Error(summary.shortMessage);
      }
      if (!shouldFailoverModel(err) && !String(err).includes('404') && !String(err).includes('NOT_FOUND')) {
        throw err;
      }
    }
  }

  const friendly = summarizeGeminiError(lastErr);
  throw new Error(friendly.shortMessage);
}

async function analyzeShlokaChunk(params: {
  ai: GoogleGenAI;
  model: string;
  kandaNameTelugu: string;
  sargaNumber: number;
  sargaTitle: string;
  chunk: ExtractedShloka[];
  totalShlokas: number;
  durationMinutes: ScriptDurationMinutes;
  previousContextSummary: string;
  includeLifeLessons?: boolean;
}): Promise<{ analyses: ShlokaAnalysis[]; lifeLessons?: string; actualModel: string }> {
  const {
    ai,
    model,
    kandaNameTelugu,
    sargaNumber,
    sargaTitle,
    chunk,
    totalShlokas,
    durationMinutes,
    previousContextSummary,
    includeLifeLessons = false,
  } = params;

  const targetTotalWords = getTargetWordsForDuration(durationMinutes);
  const perVerseBudget = Math.max(
    45,
    Math.round((targetTotalWords - 140) / Math.max(1, totalShlokas))
  );

  const systemInstruction = `You are a meticulous Sanskrit textual researcher and an experienced Telugu Ramayana teacher creating a YouTube voice-over narration script.

CRITICAL ACCURACY RULES:
1. Analyze ONLY the exact extracted Sanskrit shlokas provided. NEVER invent, alter, or add any shlokas.
2. Output strictly pure Telugu script (తెలుగు లిపి) for all Telugu narration and ordinal words (for example: ఒకటవ, రెండవ, మూడవ, నాలుగవ — NEVER Romanized Telugu transliterations like "mudova", "rendava", "okatava"). Avoid unnecessarily complex bookish Sanskritized Telugu compounds and avoid English words.
3. Keep the EXACT verse numbering and ref ("1.1.3", etc.) matching each input shloka verbatim without renumbering. For EVERY shloka in the input list, produce all 6 fields:
   - ref: exact verse reference string (e.g. "1.1.1")
   - padaccheda: Clear Sanskrit word separation in Devanagari respecting original sandhi and grammar (e.g., "तपः-स्वाध्याय-निरतम् · तपस्वी · वाक्-विदां वरम् ..."). Keep it brief and accurate.
   - padartha: Accurate simple Telugu meanings for the key Sanskrit words in the shloka, noting grammatical/contextual nuance where helpful.
   - tatparya: Natural conversational Telugu meaning of the complete shloka as an experienced teacher explaining to listeners.
   - antarartha: Deeper philosophical, dharmic, or spiritual significance ONLY when genuinely supported by the verse. Clearly distinguish between:
     * "మూల భావం:" (meaning directly supported by the text)
     * "సంప్రదాయ వ్యాఖ్యానం:" (traditional interpretation, if relevant)
     * "విశ్లేషణాత్మక భావం:" (explanatory inference)
     If a shloka is straightforward narrative with no special philosophical depth, keep antarartha concise ("ఈ శ్లోకం ప్రధానంగా కథా ప్రవాహాన్ని వివరిస్తుంది...") and do NOT force speculative philosophy.
   - sandarbha: Brief narrative context (who is speaking, to whom, why, and connection to surrounding verses). Keep storytelling concise; keep the shloka central.
4. Target pacing: The full Sarga has ${totalShlokas} shlokas and target duration is ${durationMinutes} minutes (~${targetTotalWords} words total). Aim for roughly ~${perVerseBudget} Telugu words per shloka across padartha, tatparya, antarartha, and sandarbha. Never skip any shloka!${
    includeLifeLessons
      ? '\n5. Also populate "lifeLessons" with 2 to 4 brief, natural conversational Telugu voice-over paragraphs strictly grounded in these shlokas (no heading prefix like "ఈ సర్గలోని జీవిత పాఠాలు:").'
      : ''
  }`;

  const verseInputs = chunk.map((s) => ({
    ref: s.ref,
    sanskritText: s.sanskritText,
    meter: s.meter ?? null,
    referencePadarthaEn: s.englishPadartha
      ? s.englishPadartha.slice(0, 220)
      : null,
    referenceTranslationEn: s.englishTranslation ?? null,
  }));

  const prompt = `Kanda: ${kandaNameTelugu}
Sarga: ${sargaNumber} (${sargaTitle})
Previous narrative context: ${previousContextSummary || 'ఇది సర్గ యొక్క ప్రారంభ భాగం.'}

Analyze EVERY single shloka below in exact sequence without skipping any verse:
${JSON.stringify(verseInputs, null, 2)}`;

  const schemaProperties: Record<string, unknown> = {
    analyses: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ref: { type: Type.STRING },
          padaccheda: { type: Type.STRING },
          padartha: { type: Type.STRING },
          tatparya: { type: Type.STRING },
          antarartha: { type: Type.STRING },
          sandarbha: { type: Type.STRING },
        },
        required: [
          'ref',
          'padaccheda',
          'padartha',
          'tatparya',
          'antarartha',
          'sandarbha',
        ],
      },
    },
  };
  const requiredFields = ['analyses'];
  if (includeLifeLessons) {
    schemaProperties.lifeLessons = { type: Type.STRING };
    requiredFields.push('lifeLessons');
  }

  return executeWithFailover({
    requestedModel: model,
    runner: async (targetModel, attempts, baseDelayMs) => {
      const isStandardModel =
        targetModel === 'gemini-4-hydrogen' || targetModel === 'gemini-3.1-flash-lite';
      const thinkingLevel =
        targetModel === 'gemini-4-carbon'
          ? ThinkingLevel.HIGH
          : targetModel === 'gemini-3.1-flash-lite'
          ? undefined
          : ThinkingLevel.LOW;
      const timeoutMs = targetModel === 'gemini-4-carbon' ? 120_000 : 85_000;

      const response = await withRetry(
        () =>
          withAbortTimeout(
            (abortSignal) =>
              ai.models.generateContent({
                model: targetModel,
                contents: prompt,
                config: {
                  abortSignal,
                  systemInstruction,
                  ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: schemaProperties,
                    required: requiredFields,
                  },
                },
              }),
            timeoutMs,
            targetModel
          ),
        attempts,
        isStandardModel,
        baseDelayMs
      );
      const jsonText = (response.text ?? '{"analyses":[]}').trim();
      const parsed = JSON.parse(jsonText) as {
        analyses?: ShlokaAnalysis[];
        lifeLessons?: string;
      };
      return {
        analyses: parsed.analyses ?? [],
        lifeLessons: parsed.lifeLessons?.trim(),
        actualModel: targetModel,
      };
    },
  });
}

async function generateLifeLessons(params: {
  ai: GoogleGenAI;
  model: string;
  kandaNameTelugu: string;
  sargaNumber: number;
  shlokas: ExtractedShloka[];
  analyses: ShlokaAnalysis[];
}): Promise<string> {
  const { ai, model, kandaNameTelugu, sargaNumber, shlokas, analyses } = params;

  const summaryItems = shlokas.map((s) => {
    const a = analyses.find((x) => x.ref === s.ref);
    return `${s.ref}: ${a?.tatparya ?? s.englishTranslation ?? s.sanskritText}`;
  });

  return executeWithFailover({
    requestedModel: model,
    runner: async (targetModel, attempts, baseDelayMs) => {
      const isStandardModel =
        targetModel === 'gemini-4-hydrogen' || targetModel === 'gemini-3.1-flash-lite';
      const thinkingLevel =
        targetModel === 'gemini-4-carbon'
          ? ThinkingLevel.MEDIUM
          : targetModel === 'gemini-3.1-flash-lite'
          ? undefined
          : ThinkingLevel.LOW;
      const timeoutMs = targetModel === 'gemini-4-carbon' ? 90_000 : 60_000;
      const response = await withRetry(
        () =>
          withAbortTimeout(
            (abortSignal) =>
              ai.models.generateContent({
                model: targetModel,
                contents: `కాండ: ${kandaNameTelugu}, సర్గ: ${sargaNumber}
ఈ సర్గలోని శ్లోకాల తాత్పర్య సారాంశం:
${summaryItems.slice(0, 120).join('\n')}

పై శ్లోకాల నుండి మాత్రమే నేరుగా వెలువడే ముఖ్యమైన 2 నుండి 4 జీవిత పాఠాలను (Life Lessons) సహజమైన, సులభమైన తెలుగు వాయిస్ ఓవర్ శైలిలో వ్రాయండి. మూల శ్లోకాలకు సంబంధం లేని కథలు లేదా సాధారణ మోటివేషనల్ మాటలు కలపకండి. శీర్షిక ("ఈ సర్గలోని జీవిత పాఠాలు:") మళ్ళీ చేర్చవద్దు, కేవలం వాయిస్ ఓవర్ పేరాగ్రాఫ్‌లు మాత్రమే ఇవ్వండి.`,
                config: {
                  abortSignal,
                  ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
                  systemInstruction:
                    'You are a careful Sanskrit scholar and Telugu Ramayana teacher. Summarize genuine life lessons strictly grounded in the extracted verses, in clear natural spoken Telugu.',
                },
              }),
            timeoutMs,
            `${targetModel} lessons`
          ),
        attempts,
        isStandardModel,
        baseDelayMs
      );
      return (response.text ?? '').trim();
    },
  });
}

export async function analyzeSargaAndGenerateScript(params: {
  source: ExtractedSargaSource;
  durationMinutes: ScriptDurationMinutes;
  reasoningModel: ReasoningModelOption;
  onProgress?: (stage: GenerationProgressStage, message: string, detail?: string) => void;
}): Promise<ScriptGenerationResult> {
  const { source, durationMinutes, reasoningModel, onProgress } = params;
  const ai = getAiClient();

  onProgress?.(
    'analyzing_padaccheda',
    'Analyzing the verses...',
    `${source.shlokas.length} Sanskrit shlokas`
  );

  const chunkSize = durationMinutes === 10 ? 20 : 25;
  const chunks: Array<{ startIdx: number; items: ExtractedShloka[] }> = [];
  for (let i = 0; i < source.shlokas.length; i += chunkSize) {
    chunks.push({
      startIdx: i,
      items: source.shlokas.slice(i, i + chunkSize),
    });
  }

  const totalChunks = chunks.length;
  const chunkResults: ShlokaAnalysis[][] = new Array(totalChunks);
  let singleChunkLifeLessons: string | undefined;
  let completedChunks = 0;
  let effectiveModel: string = selectInitialModel(reasoningModel);

  const analyzeBatchWithAutoSplit = async (
    items: ExtractedShloka[],
    previousContextSummary: string,
    includeLifeLessons: boolean
  ): Promise<{ analyses: ShlokaAnalysis[]; lifeLessons?: string; actualModel: string }> => {
    try {
      return await analyzeShlokaChunk({
        ai,
        model: effectiveModel,
        kandaNameTelugu: source.kandaNameTelugu,
        sargaNumber: source.sargaNumber,
        sargaTitle: source.sargaTitle,
        chunk: items,
        totalShlokas: source.shlokas.length,
        durationMinutes,
        previousContextSummary,
        includeLifeLessons,
      });
    } catch (err) {
      // Only split on JSON truncation / structural parse error when batch is large (>8)
      const isParseError = err instanceof SyntaxError;
      if (isParseError && items.length > 8) {
        const mid = Math.ceil(items.length / 2);
        const left = await analyzeBatchWithAutoSplit(
          items.slice(0, mid),
          previousContextSummary,
          false
        );
        const right = await analyzeBatchWithAutoSplit(
          items.slice(mid),
          items
            .slice(Math.max(0, mid - 2), mid)
            .map((s) => `${s.ref}: ${s.englishTranslation ?? s.sanskritText}`)
            .join(' | '),
          includeLifeLessons
        );
        return {
          analyses: [...left.analyses, ...right.analyses],
          lifeLessons: right.lifeLessons,
          actualModel: right.actualModel,
        };
      }
      throw err;
    }
  };

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    const chunkObj = chunks[chunkIdx];
    if (chunkIdx > 0) {
      await new Promise((r) => setTimeout(r, 350));
    }

    const prevSlice = source.shlokas.slice(
      Math.max(0, chunkObj.startIdx - 2),
      chunkObj.startIdx
    );
    const previousContextSummary =
      prevSlice.length > 0
        ? prevSlice
            .map((s) => `${s.ref}: ${s.englishTranslation ?? s.sanskritText}`)
            .join(' | ')
        : 'Opening section of the Sarga.';

    const { analyses, lifeLessons, actualModel } = await analyzeBatchWithAutoSplit(
      chunkObj.items,
      previousContextSummary,
      totalChunks === 1
    );

    effectiveModel = actualModel;
    chunkResults[chunkIdx] = analyses;
    if (lifeLessons) {
      singleChunkLifeLessons = lifeLessons;
    }
    completedChunks += 1;

    onProgress?.(
      'analyzing_padaccheda',
      'Analyzing the verses...',
      `Completed verse batch ${completedChunks} of ${totalChunks}`
    );
  }

  const allAnalyses: ShlokaAnalysis[] = chunkResults.flat();

  // Rescue pass if any verified shloka ref was skipped in a batch response
  const coveredRefs = new Set(allAnalyses.map((a) => a.ref));
  const missingShlokas = source.shlokas.filter((s) => !coveredRefs.has(s.ref));
  if (missingShlokas.length > 0) {
    for (let i = 0; i < missingShlokas.length; i += 12) {
      const rescueChunk = missingShlokas.slice(i, i + 12);
      const { analyses: rescued } = await analyzeShlokaChunk({
        ai,
        model: effectiveModel,
        kandaNameTelugu: source.kandaNameTelugu,
        sargaNumber: source.sargaNumber,
        sargaTitle: source.sargaTitle,
        chunk: rescueChunk,
        totalShlokas: source.shlokas.length,
        durationMinutes,
        previousContextSummary: 'Rescue pass for verified Sarga shlokas.',
      });
      allAnalyses.push(...rescued);
    }
  }

  onProgress?.(
    'preparing_meanings',
    'Preparing the complete Telugu narration...',
    'Synthesizing life lessons grounded in extracted verses'
  );

  const lifeLessons =
    singleChunkLifeLessons && singleChunkLifeLessons.length > 20
      ? singleChunkLifeLessons
      : await generateLifeLessons({
          ai,
          model: effectiveModel,
          kandaNameTelugu: source.kandaNameTelugu,
          sargaNumber: source.sargaNumber,
          shlokas: source.shlokas,
          analyses: allAnalyses,
        });

  onProgress?.(
    'building_voiceover',
    'Preparing the complete Telugu narration...',
    'Assembling fixed introduction, shlokas, meanings, and conclusion'
  );

  const fullScript = assembleNarrationScript({
    sargaNumber: source.sargaNumber,
    kandaNumber: source.kandaNumber,
    shlokas: source.shlokas,
    analyses: allAnalyses,
    lifeLessons,
  });

  return {
    source,
    analyses: allAnalyses,
    lifeLessons,
    fullScript,
    wordCount: countWords(fullScript),
    modelUsed: effectiveModel,
    durationMinutes,
  };
}

export async function synthesizeVoiceOver(params: {
  text: string;
  voiceName?: string;
  style?: string;
  ttsModel?: string;
}): Promise<{ audioBase64: string; mimeType: string; modelUsed: string }> {
  const ai = getAiClient('v1beta');
  const voiceName = params.voiceName || 'Kore';
  const candidates = getCandidateModels({
    capability: 'tts',
    requestedModel: params.ttsModel === 'auto' ? undefined : params.ttsModel,
    task: 'tts',
  });
  const ttsQueue =
    candidates.length > 0
      ? candidates.map((c) => c.id)
      : [
          'gemini-3.8-flash-lite-tts',
          'gemini-3.8-flash-tts',
          'gemini-3.1-flash-tts-preview',
          'gemini-2.5-flash-preview-tts',
        ];
  const style =
    params.style ||
    'Warm, calm, reverent Indian scholar narrating Sanskrit shlokas in Devanagari and natural conversational Telugu clearly with steady pacing';

  const runTtsOnce = async (targetModel: string, includeMetadata: boolean) => {
    await waitForRpmSlot(targetModel);
    recordModelAttempt(targetModel);
    const response = await withRetry(
      () =>
        withAbortTimeout(
          (abortSignal) =>
            ai.models.generateContent({
              model: targetModel,
              contents: [
                {
                  role: 'user',
                  parts: [
                    includeMetadata
                      ? {
                          text: params.text,
                          speechMetadata: {
                            style,
                          },
                        }
                      : {
                          text: `${style}: ${params.text}`,
                        },
                  ],
                },
              ],
              config: {
                abortSignal,
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName,
                    },
                  },
                },
              },
            }),
          75_000,
          `${targetModel} tts`
        ),
      1,
      false
    );

    const inline = response.candidates?.[0]?.content?.parts?.find(
      (p) => p.inlineData?.data
    )?.inlineData;
    if (!inline?.data) {
      const finishReason = response.candidates?.[0]?.finishReason;
      throw new Error(
        `TTS model (${targetModel}) did not return audio data${finishReason ? ` (${finishReason})` : ''}.`
      );
    }

    recordModelSuccess(targetModel);
    return {
      audioBase64: inline.data,
      mimeType: inline.mimeType || 'audio/wav',
      modelUsed: targetModel,
    };
  };

  const runTtsWithMetadataFallback = async (targetModel: string) => {
    const tryMeta = targetModel.includes('3.8');
    try {
      return await runTtsOnce(targetModel, tryMeta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (tryMeta && /speech[\s_]*metadata|INVALID_ARGUMENT/i.test(msg)) {
        return await runTtsOnce(targetModel, false);
      }
      throw err;
    }
  };

  let lastErr: unknown = null;
  for (const targetModel of ttsQueue) {
    try {
      return await runTtsWithMetadataFallback(targetModel);
    } catch (err) {
      lastErr = err;
      markModelCooldown(targetModel, err);
      const summary = recordModelError(targetModel, err);
      if (summary.status === 403) {
        throw new Error(summary.shortMessage);
      }
    }
  }

  const friendly = summarizeGeminiError(lastErr);
  throw new Error(
    `All active TTS models reached limit or failed (${friendly.shortMessage})`
  );
}

export async function transcribeAudioNote(params: {
  base64Audio: string;
  mimeType: string;
}): Promise<{ transcript: string; detectedIntent: { kandaNumber?: number; sargaNumber?: number } | null }> {
  const aiBeta = getAiClient('v1beta');
  const ai = getAiClient();

  const audioPart = {
    inlineData: {
      mimeType: params.mimeType,
      data: params.base64Audio,
    },
  };
  const promptPart = {
    text: 'Transcribe this audio accurately. It may contain Telugu, Sanskrit, or English words related to Valmiki Ramayana Kanda or Sarga names.',
  };

  let transcriptionResponse;
  if (!isModelOnCooldown('gemini-3.5-transcribe')) {
    try {
      transcriptionResponse = await withAbortTimeout(
        (abortSignal) =>
          aiBeta.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: { parts: [audioPart, promptPart] },
            config: { abortSignal },
          }),
        14_000,
        'gemini-3.5-transcribe'
      );
    } catch (err) {
      markModelCooldown('gemini-3.5-transcribe', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (
        !msg.includes('404') &&
        !msg.includes('NOT_FOUND') &&
        !shouldFailoverModel(err)
      ) {
        throw err;
      }
    }
  }

  if (!transcriptionResponse) {
    const nextModel = isModelOnCooldown('gemini-4-hydrogen')
      ? 'gemini-3.1-flash-lite'
      : 'gemini-4-hydrogen';
    try {
      transcriptionResponse = await withAbortTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model: nextModel,
            contents: { parts: [audioPart, promptPart] },
            config: {
              abortSignal,
              thinkingConfig: {
                thinkingLevel:
                  nextModel === 'gemini-3.1-flash-lite'
                    ? ThinkingLevel.MINIMAL
                    : ThinkingLevel.LOW,
              },
            },
          }),
        30_000,
        nextModel
      );
    } catch (err2) {
      markModelCooldown(nextModel, err2);
      if (nextModel === 'gemini-4-hydrogen' && shouldFailoverModel(err2)) {
        transcriptionResponse = await withAbortTimeout(
          (abortSignal) =>
            ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: { parts: [audioPart, promptPart] },
              config: {
                abortSignal,
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              },
            }),
          30_000,
          'gemini-3.1-flash-lite'
        );
      } else {
        throw err2;
      }
    }
  }

  const transcript = (transcriptionResponse.text ?? '').trim();
  if (!transcript) {
    return { transcript: '', detectedIntent: null };
  }

  // Use fast gemini-3.1-flash-lite to detect if user requested a specific Kanda & Sarga
  if (!isModelOnCooldown('gemini-3.1-flash-lite')) {
    try {
      const intentResponse = await withAbortTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: `Extract Kanda number (1=Bala, 2=Ayodhya, 3=Aranya, 4=Kishkindha, 5=Sundara, 6=Yuddha, 7=Uttara) and Sarga number if mentioned in: "${transcript}". Return null fields if not mentioned.`,
            config: {
              abortSignal,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  kandaNumber: { type: Type.INTEGER, nullable: true },
                  sargaNumber: { type: Type.INTEGER, nullable: true },
                },
              },
            },
          }),
        8_000,
        'gemini-3.1-flash-lite intent'
      );
      const parsed = JSON.parse((intentResponse.text ?? '{}').trim()) as {
        kandaNumber?: number | null;
        sargaNumber?: number | null;
      };
    const detectedIntent =
      parsed.kandaNumber || parsed.sargaNumber
        ? {
            kandaNumber: parsed.kandaNumber ?? undefined,
            sargaNumber: parsed.sargaNumber ?? undefined,
          }
        : null;
      return { transcript, detectedIntent };
    } catch {
      return { transcript, detectedIntent: null };
    }
  }
  return { transcript, detectedIntent: null };
}

export async function generateEpisodeThumbnail(params: {
  kandaName: string;
  sargaNumber: number;
  sargaTitle: string;
  shlokaRange?: string;
  meaningSummary?: string;
  shlokaMeanings?: Array<{
    ref: string;
    sanskritText?: string;
    meaning?: string;
  }>;
  customPrompt?: string;
  imageSize: '1K' | '2K' | '4K';
  aspectRatio: '16:9' | '1:1' | '4:3';
}): Promise<{ imageDataUrl: string; caption?: string }> {
  const ai = getAiClient('v1beta');
  const textAi = getAiClient();

  let prompt = params.customPrompt?.trim() || '';

  if (!prompt) {
    const verseMeaningContext =
      params.shlokaMeanings && params.shlokaMeanings.length > 0
        ? params.shlokaMeanings
            .slice(0, 12)
            .map(
              (v, idx) =>
                `Shloka ${idx + 1} (${v.ref}): ${v.meaning || v.sanskritText || ''}`
            )
            .join('\n')
        : params.meaningSummary?.trim() || '';

    let visualScenePrompt = '';
    if (verseMeaningContext) {
      try {
        const visualRes = await withAbortTimeout(
          (abortSignal) =>
            textAi.models.generateContent({
              model: 'gemini-2.5-flash',
              contents: `You are a museum-grade Indian epic art director designing ONE unified 16:9 Valmiki Ramayana scene that lasts on screen for the entire video.

Kanda: ${params.kandaName}
Sarga: ${params.sargaNumber} (${params.sargaTitle})
${params.shlokaRange ? `Verses: ${params.shlokaRange}` : ''}

Exact Shloka meanings that MUST be visually shown in this single painting:
${verseMeaningContext.slice(0, 4500)}

Write a crystal-clear visual generation prompt (95-140 words) in English suitable for FLUX/Imagen:
- Faithful traditional Indian epic museum oil painting (Raja Ravi Varma & Amar Chitra Katha classical realism), warm golden diya temple lighting, dramatic chiaroscuro depth, rich jewel tones, authentic Vedic hermitage or palace architecture matching the shloka.
- Depict every specific person, action, emotion, and divine/dharma symbolism described in those shlokas (e.g., Sage Valmiki conversing with celestial Sage Narada holding his veena, noble Rama exemplifying righteousness/compassion/valor, peaceful animals, sacred lotus river Tamasa).
- Strictly require: anatomically natural faces and hands, intricate traditional silk dhotis, sacred rudraksha beads, ZERO text, ZERO letters, ZERO numbers, ZERO watermarks, wide 16:9 horizontal composition.`,
              config: { abortSignal },
            }),
          25_000,
          'gemini-2.5-flash visual brief'
        );
        visualScenePrompt = (visualRes.text ?? '').trim();
      } catch {
        // Fall back to direct descriptive prompt below
      }
    }

    prompt =
      visualScenePrompt ||
      `Masterpiece classical Indian museum oil painting depicting Valmiki Ramayana ${params.kandaName} Sarga ${params.sargaNumber} (${params.sargaTitle}${params.shlokaRange ? `, ${params.shlokaRange}` : ''}). ${verseMeaningContext ? `Scene narrative: ${verseMeaningContext.slice(0, 500)}.` : ''} Authentic Vedic forest ashram by serene river Tamasa, traditional dhoti & silk attire, sacred rudraksha beads, warm golden hour diya temple light, Raja Ravi Varma realism, 16:9 widescreen composition, strictly zero text, no letters, no watermark.`;
  }

  // Official Google Gemini native image models (requires billing on Google Cloud; Free Tier sets limit: 0)
  const geminiImageModels = [
    'gemini-2.5-flash-image',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-lite-image',
    'gemini-3-pro-image',
  ];
  const errors: string[] = [];

  for (const modelName of geminiImageModels) {
    if (isModelOnCooldown(modelName)) {
      errors.push(`${modelName}: Free Tier image quota is 0 (cooldown)`);
      continue;
    }
    try {
      const response = await withAbortTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model: modelName,
            contents: {
              parts: [{ text: prompt }],
            },
            config: {
              abortSignal,
              imageConfig: {
                aspectRatio: params.aspectRatio,
                ...(modelName === 'gemini-3-pro-image' ? { imageSize: params.imageSize } : {}),
              },
            },
          }),
        45_000,
        modelName
      );

      let imageDataUrl = '';
      let caption = '';

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          caption += part.text;
        }
      }

      if (imageDataUrl) {
        return { imageDataUrl, caption: caption.trim() || modelName };
      }
    } catch (err) {
      markModelCooldown(modelName, err);
      errors.push(`${modelName}: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
  }

  throw new Error(
    `GEMINI_IMAGE_QUOTA_UNAVAILABLE: Google Gemini Free Tier sets image generation quota to 0 (${errors.join(' | ')}). Skip image generation or upload an image manually into Drive INCOMING/.`
  );
}

export async function askAboutShloka(params: {
  shloka: ExtractedShloka;
  analysis?: ShlokaAnalysis;
  question: string;
  useDeepModel?: boolean;
}): Promise<{ answer: string; modelUsed: string }> {
  const ai = getAiClient();
  const primaryModel = params.useDeepModel ? 'gemini-4-neon' : 'gemini-4-hydrogen';

  const runAsk = async (
    targetModel: string,
    attempts: number,
    baseDelayMs: number
  ) => {
    const isStandardModel =
      targetModel === 'gemini-4-hydrogen' || targetModel === 'gemini-3.1-flash-lite';
    const thinkingLevel =
      targetModel === 'gemini-3.1-flash-lite'
        ? undefined
        : ThinkingLevel.HIGH;
    const response = await withRetry(
      () =>
        withAbortTimeout(
          (abortSignal) =>
            ai.models.generateContent({
              model: targetModel,
              contents: `మూల సంస్కృత శ్లోకం (${params.shloka.ref}):
${params.shloka.sanskritText}

ప్రస్తుత విశ్లేషణ:
పదచ్ఛేదం: ${params.analysis?.padaccheda ?? ''}
పదార్థం: ${params.analysis?.padartha ?? ''}
తాత్పర్యం: ${params.analysis?.tatparya ?? ''}

వినియోగదారుని ప్రశ్న: ${params.question}`,
              config: {
                abortSignal,
                systemInstruction:
                  'You are an erudite Sanskrit scholar and Telugu Ramayana teacher. Answer the question accurately in simple, clear Telugu grounded strictly in the provided shloka. Distinguish direct textual meaning from traditional commentary.',
                ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
              },
            }),
          35_000,
          `${targetModel} ask`
        ),
      attempts,
      isStandardModel,
      baseDelayMs
    );

    return {
      answer: (response.text ?? '').trim(),
      modelUsed: targetModel,
    };
  };

  if (params.useDeepModel) {
    return await runAsk(primaryModel, 2, 1200);
  }

  return await executeWithFailover({
    requestedModel: primaryModel,
    runner: runAsk,
  });
}
