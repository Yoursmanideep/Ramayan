import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { ExtractedIitkVerse } from '../../src/lib/ramayanam';
import {
  getCandidateModels,
  recordModelAttempt,
  recordModelError,
  recordModelSuccess,
  summarizeGeminiError,
  waitForRpmSlot,
} from '../modelManager';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Add it in General Settings or .env.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface TeluguVerseSynthesis {
  teluguMeaning: string;
  teluguExplanation: string;
}

export async function generateTeluguMeaningAndExplanation(
  verse: ExtractedIitkVerse
): Promise<TeluguVerseSynthesis> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }

  const prompt = `You are a scholarly Valmiki Ramayanam Sanskrit-to-Telugu translator and commentator.
Using ONLY the authentic verse from IIT Kanpur Heritage provided below, write:
1. "teluguMeaning": A clear, accurate, traditional Telugu meaning (తెలుగు భావం) of the Sanskrit shloka in natural, devotional Telugu (2–4 sentences).
2. "teluguExplanation": A concise, insightful Telugu explanation (అంతరార్థం / వివరణ) explaining the spiritual/narrative context of this shloka in Valmiki Ramayanam (2–4 sentences).

STRICT RULES:
- Do NOT alter, invent, or rewrite the Sanskrit verse.
- Stay strictly faithful to the Sanskrit words, Padartha, and English translation provided below.
- Write in clean, graceful Telugu script (తెలుగు లిపి) suitable for a YouTube devotional audience.
- Do NOT claim the Telugu commentary itself comes from IIT Kanpur.

Reference: ${verse.identifier} (${verse.chapterInfo})
Source URL: ${verse.sourceUrl}
Original Sanskrit Shloka:
${verse.sanskritShloka}

Word-by-word Padartha:
${verse.wordMeanings || 'Not provided'}

English Translation (IITK):
${verse.englishMeaning || 'Not provided'}

Context:
${verse.verseContext || 'Bala Kanda'}`;

  let lastErr: unknown = null;
  let text = '';
  const ai = getAiClient();
  const discoveredCandidates = getCandidateModels({ capability: 'text', task: 'youtube' }).map((m) => m.id);
  const modelsToTry =
    discoveredCandidates.length > 0
      ? discoveredCandidates
      : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];

  for (const modelName of modelsToTry) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await waitForRpmSlot(modelName);
        recordModelAttempt(modelName);
        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            ...(modelName.includes('gemini-4')
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            systemInstruction:
              'You produce accurate, reverent Telugu meanings and concise contextual explanations for Valmiki Ramayanam shlokas in strict JSON format.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                teluguMeaning: {
                  type: Type.STRING,
                  description: 'Accurate Telugu meaning (భావం) of the shloka in Telugu script.',
                },
                teluguExplanation: {
                  type: Type.STRING,
                  description: 'Short Telugu explanation (వివరణ / అంతరార్థం) of the shloka and its context.',
                },
              },
              required: ['teluguMeaning', 'teluguExplanation'],
            },
          },
        });
        text = (response.text ?? '').trim();
        if (text) {
          recordModelSuccess(modelName);
          break;
        }
      } catch (err) {
        lastErr = err;
        const summary = recordModelError(modelName, err);
        if (summary.status === 403) {
          throw new Error(summary.shortMessage);
        }
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('fetch failed');
        if (!isTransient || attempt === 2) {
          break; // Try next backup model instead of aborting early on 429/404
        }
        await new Promise((r) => setTimeout(r, attempt * 1200));
      }
    }
    if (text) break;
  }

  if (!text) {
    if (lastErr) {
      throw new Error(summarizeGeminiError(lastErr).shortMessage);
    }
    throw new Error('Gemini returned an empty response while generating Telugu meaning.');
  }

  const parsed = JSON.parse(text) as Partial<TeluguVerseSynthesis>;
  if (!parsed.teluguMeaning?.trim() || !parsed.teluguExplanation?.trim()) {
    throw new Error('Gemini response did not include both teluguMeaning and teluguExplanation.');
  }

  return {
    teluguMeaning: parsed.teluguMeaning.trim(),
    teluguExplanation: parsed.teluguExplanation.trim(),
  };
}
