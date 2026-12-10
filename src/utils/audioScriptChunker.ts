import type { SubtitleSectionMetadata } from '../types/ramayana.ts';
import { getKandaById } from './ramayanaVerification.ts';

export interface TtsSpeechChunk {
  index: number;
  text: string;
  pauseAfterMs: number;
  sectionMetadata?: SubtitleSectionMetadata;
}

export interface StructuredNarrationSegment {
  spokenText: string;
  pauseAfterMs: number;
  isMajorBoundary: boolean;
  sectionMetadata: SubtitleSectionMetadata;
}

const TELUGU_ONES_CARDINAL: Record<number, string> = {
  1: 'ఒకటి',
  2: 'రెండు',
  3: 'మూడు',
  4: 'నాలుగు',
  5: 'ఐదు',
  6: 'ఆరు',
  7: 'ఏడు',
  8: 'ఎనిమిది',
  9: 'తొమ్మిది',
};

const TELUGU_ONES_ORDINAL: Record<number, string> = {
  1: 'ఒకటవ',
  2: 'రెండవ',
  3: 'మూడవ',
  4: 'నాలుగవ',
  5: 'ఐదవ',
  6: 'ఆరవ',
  7: 'ఏడవ',
  8: 'ఎనిమిదవ',
  9: 'తొమ్మిదవ',
};

const TELUGU_TEENS_ORDINAL: Record<number, string> = {
  10: 'పదవ',
  11: 'పదకొండవ',
  12: 'పన్నెండవ',
  13: 'పదమూడవ',
  14: 'పద్నాలుగవ',
  15: 'పదిహేనవ',
  16: 'పదహారవ',
  17: 'పదిహేడవ',
  18: 'పద్దెనిమిదవ',
  19: 'పందొమ్మిదవ',
};

const TELUGU_TENS_PREFIX: Record<number, string> = {
  20: 'ఇరవై',
  30: 'ముప్పై',
  40: 'నలభై',
  50: 'యాభై',
  60: 'అరవై',
  70: 'డెబ్బై',
  80: 'ఎనభై',
  90: 'తొంభై',
};

const TELUGU_TENS_ORDINAL: Record<number, string> = {
  20: 'ఇరవయ్యవ',
  30: 'ముప్పయ్యవ',
  40: 'నలభయ్యవ',
  50: 'యాభయ్యవ',
  60: 'అరవయ్యవ',
  70: 'డెబ్బయ్యవ',
  80: 'ఎనభయ్యవ',
  90: 'తొంభయ్యవ',
};

/**
 * Converts a positive integer into natural spoken Telugu ordinal words
 * (e.g., 1 -> "ఒకటవ", 2 -> "రెండవ", 24 -> "ఇరవై నాలుగవ") so TTS never reads raw digits.
 */
export function numberToTeluguOrdinal(n: number): string {
  const num = Math.max(1, Math.floor(n));
  if (num < 10) return TELUGU_ONES_ORDINAL[num];
  if (num < 20) return TELUGU_TEENS_ORDINAL[num];
  if (num < 100) {
    const tens = Math.floor(num / 10) * 10;
    const ones = num % 10;
    if (ones === 0) return TELUGU_TENS_ORDINAL[tens];
    return `${TELUGU_TENS_PREFIX[tens]} ${TELUGU_ONES_ORDINAL[ones]}`;
  }
  if (num === 100) return 'వందవ';
  if (num < 200) {
    return `నూట ${numberToTeluguOrdinal(num - 100)}`;
  }
  const hundreds = Math.floor(num / 100);
  const rem = num % 100;
  const hundredWord = `${TELUGU_ONES_CARDINAL[hundreds] ?? String(hundreds)} వందల`;
  if (rem === 0) return `${hundredWord}వ`;
  return `${hundredWord} ${numberToTeluguOrdinal(rem)}`;
}

/**
 * Generates a standardized filename such as:
 * Valmiki_Ramayana_BalaKanda_Sarga_01_Telugu_Full_Audio.mp3
 */
export function buildAudioFilename(
  kandaNumber: number,
  sargaNumber: number,
  ext: 'mp3' | 'wav'
): string {
  const kanda = getKandaById(kandaNumber);
  const paddedSarga = String(Math.max(1, sargaNumber)).padStart(2, '0');
  return `Valmiki_Ramayana_${kanda.slug}_Sarga_${paddedSarga}_Telugu_Full_Audio.${ext}`;
}

/**
 * Normalizes script text slightly while keeping display formatting intact.
 */
export function prepareOrderedNarrationText(fullScript: string): string {
  return fullScript
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SECTION_LABEL_PREFIX_RE =
  /^(పదచ్ఛేదం|పదార్థం|తాత్పర్యం|అంతరార్థం|సందర్భం|సందర్భ వివరణ|మూల భావం|సంప్రదాయ వ్యాఖ్యానం|విశ్లేషణాత్మక భావం|ఈ సర్గలోని జీవిత పాఠాలు)\s*:\s*/;

const INNER_SUBLABEL_RE =
  /(?:^|\n|\s)(మూల భావం|సంప్రదాయ వ్యాఖ్యానం|విశ్లేషణాత్మక భావం)\s*:\s*/g;

const SECTION_DISPLAY_MAP: Record<string, string> = {
  'పదచ్ఛేదం': 'Padaccheda',
  'పదార్థం': 'Padartha',
  'తాత్పర్యం': 'Tatparya',
  'అంతరార్థం': 'Antarartha',
  'సందర్భం': 'Sandarbha',
  'సందర్భ వివరణ': 'Sandarbha',
  'మూల భావం': 'Antarartha',
  'సంప్రదాయ వ్యాఖ్యానం': 'Antarartha',
  'విశ్లేషణాత్మక భావం': 'Antarartha',
  'ఈ సర్గలోని జీవిత పాఠాలు': 'Life Lessons',
};

/**
 * Cleans a line/paragraph for natural devotional Telugu + Sanskrit TTS narration:
 * - Never speaks numerical verse identifiers (e.g. "1.1.2", "(1.1.2)", "।।1.1.2।।")
 * - Never speaks parentheses, brackets, asterisks, middle dots, or artificial section colons
 * - Preserves exact Sanskrit Devanagari verse words and natural Telugu narration flow
 */
export function sanitizeTextForSpokenTts(
  text: string,
  options?: { isSanskritVerse?: boolean; isPadaccheda?: boolean }
): string {
  let out = text.replace(/\r\n/g, '\n').trim();
  if (!out) return '';

  // Remove standalone heading lines like "శ్లోకం 2 (1.1.2)" or "శ్లోకం 2"
  const lines = out
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t) return '';
      if (/^శ్లోకం\s+\d+(?:\s*\(\s*\d+(?:\.\d+)*\s*\))?\s*:?\s*$/.test(t)) {
        return '';
      }
      // Strip leading artificial section label ("పదచ్ఛేదం:", "తాత్పర్యం:", etc.)
      let cleanedLine = t.replace(SECTION_LABEL_PREFIX_RE, '');
      // Strip inline sub-labels in Antarartha ("మూల భావం:", "సంప్రదాయ వ్యాఖ్యానం:", etc.)
      cleanedLine = cleanedLine.replace(INNER_SUBLABEL_RE, ' ');
      return cleanedLine.trim();
    })
    .filter(Boolean);

  if (lines.length === 0) return '';
  out = lines.join(' ');

  // Strip numerical verse markers like ।।1.1.2।।, || 1.1.2 ||, (1.1.2), [1.1.2], ।।१.१.२।।
  out = out
    .replace(/[।॥|]+\s*[\d\u0966-\u096F\u0C66-\u0C6F]+(?:\.[\d\u0966-\u096F\u0C66-\u0C6F]+)*\s*[।॥|]*/g, '')
    .replace(/\(\s*[\d\u0966-\u096F\u0C66-\u0C6F]+(?:\.[\d\u0966-\u096F\u0C66-\u0C6F]+)*\s*\)/g, '')
    .replace(/\[\s*[\d\u0966-\u096F\u0C66-\u0C6F]+(?:\.[\d\u0966-\u096F\u0C66-\u0C6F]+)*\s*\]/g, '')
    .replace(/(?:^|\s)\d+\.\d+\.\d+(?=\s|$|[.,:;।॥])/g, ' ');

  // Convert Telugu ordinals like "1వ సర్గ" -> "ఒకటవ సర్గ"
  out = out.replace(/(\d+)వ(?=\s|$|[.,!?])/g, (_, d: string) =>
    numberToTeluguOrdinal(Number.parseInt(d, 10))
  );

  // Clean formatting symbols while keeping natural breath punctuation
  out = out
    .replace(/[·•*#`_~]/g, ' ')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s*[–—]\s*/g, ', ');

  // Replace Devanagari dandas cleanly: double danda -> sentence end (.), single danda -> comma (,)
  out = out
    .replace(/॥+/g, '.')
    .replace(/।।+/g, '.')
    .replace(/।/g, ',');

  if (options?.isPadaccheda || options?.isSanskritVerse) {
    // Hyphens in Devanagari padaccheda compounds (e.g. "तपः-स्वाध्याय") become smooth word spaces
    out = out.replace(/([\u0900-\u097F])-([\u0900-\u097F])/g, '$1 $2');
  }

  // Replace colons in Padartha word:meaning pairs with natural comma pauses so TTS never speaks "colon"
  out = out.replace(/:\s*/g, ', ');

  // Clean stray punctuation clusters
  out = out
    .replace(/\s+([,.;!?…])/g, '$1')
    .replace(/,\s*\./g, '.')
    .replace(/,\s*,+/g, ',')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove dangling trailing punctuation-only fragments
  if (/^[,.;:!?-]+$/.test(out)) return '';
  return out;
}

/**
 * Separates display metadata/headings (e.g. "శ్లోకం 2 (1.1.2)", section labels) from clean
 * spoken Telugu & Sanskrit TTS narration while retaining metadata per segment for subtitle labeling.
 */
export function extractStructuredNarrationSegments(
  fullScript: string,
  kandaNameEnglish?: string,
  sargaNumber?: number
): StructuredNarrationSegment[] {
  const ordered = prepareOrderedNarrationText(fullScript);
  if (!ordered) return [];

  const paragraphs = ordered
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const segments: StructuredNarrationSegment[] = [];
  let activeShlokaNumber: number | undefined;
  let activeShlokaRef: string | undefined;
  let activeSectionLabel = 'Introduction';

  for (let i = 0; i < paragraphs.length; i++) {
    const para = paragraphs[i];

    // Check shloka heading line e.g. "శ్లోకం 2 (1.1.2)"
    const shlokaHeadingMatch = para.match(
      /^శ్లోకం\s+(\d+)(?:\s*\(\s*(\d+\.\d+\.\d+)\s*\))?\s*:?\s*([\s\S]*)$/
    );
    if (shlokaHeadingMatch) {
      activeShlokaNumber = Number.parseInt(shlokaHeadingMatch[1], 10);
      activeShlokaRef = shlokaHeadingMatch[2] || activeShlokaRef;
      activeSectionLabel = 'Sanskrit Shloka';
      const rest = (shlokaHeadingMatch[3] || '').trim();
      if (!rest) {
        // Pure heading metadata — do not speak aloud
        continue;
      }
      const isDevanagari = /[\u0900-\u097F]/.test(rest);
      const spokenRest = sanitizeTextForSpokenTts(rest, { isSanskritVerse: isDevanagari });
      if (spokenRest) {
        segments.push({
          spokenText: spokenRest,
          pauseAfterMs: 400,
          isMajorBoundary: true,
          sectionMetadata: {
            kandaName: kandaNameEnglish,
            sargaNumber,
            shlokaNumber: activeShlokaNumber,
            shlokaRef: activeShlokaRef,
            sectionLabel: activeSectionLabel,
          },
        });
      }
      continue;
    }

    // Check section label prefix
    const labelMatch = para.match(SECTION_LABEL_PREFIX_RE);
    if (labelMatch) {
      activeSectionLabel = SECTION_DISPLAY_MAP[labelMatch[1]] ?? labelMatch[1];
      if (labelMatch[1] === 'ఈ సర్గలోని జీవిత పాఠాలు') {
        activeShlokaNumber = undefined;
        activeShlokaRef = undefined;
      }
    } else if (para.startsWith('ఈ విధంగా ఈ సర్గలోని')) {
      activeShlokaNumber = undefined;
      activeShlokaRef = undefined;
      activeSectionLabel = 'Conclusion';
    } else if (para.includes('श्री राम जय राम जय जय राम')) {
      activeShlokaNumber = undefined;
      activeShlokaRef = undefined;
      activeSectionLabel = 'Final Chant';
    } else if (/[\u0900-\u097F]/.test(para) && activeSectionLabel !== 'Padaccheda') {
      const refInVerse = para.match(/[।॥|]+\s*(\d+\.\d+\.\d+)\s*[।॥|]*/);
      if (refInVerse) {
        activeShlokaRef = refInVerse[1];
        const parts = refInVerse[1].split('.');
        activeShlokaNumber = Number.parseInt(parts[2], 10);
      }
      activeSectionLabel = 'Sanskrit Shloka';
    }

    const isSanskritVerse =
      activeSectionLabel === 'Sanskrit Shloka' && /[\u0900-\u097F]/.test(para);
    const isPadaccheda = activeSectionLabel === 'Padaccheda';

    const spokenText = sanitizeTextForSpokenTts(para, {
      isSanskritVerse,
      isPadaccheda,
    });
    if (!spokenText) continue;

    const isMajor =
      isSanskritVerse ||
      activeSectionLabel === 'Life Lessons' ||
      activeSectionLabel === 'Conclusion' ||
      activeSectionLabel === 'Final Chant';

    segments.push({
      spokenText,
      pauseAfterMs: isSanskritVerse
        ? 420
        : activeSectionLabel === 'Conclusion'
        ? 450
        : isMajor
        ? 350
        : 220,
      isMajorBoundary: isMajor,
      sectionMetadata: {
        kandaName: kandaNameEnglish,
        sargaNumber,
        shlokaNumber: activeShlokaNumber,
        shlokaRef: activeShlokaRef,
        sectionLabel: activeSectionLabel,
      },
    });
  }

  if (segments.length > 0) {
    segments[segments.length - 1].pauseAfterMs = 0;
  }

  return segments;
}

/**
 * Returns the complete ordered spoken narration text (free of verse numbers, parentheses, and colon labels).
 */
export function prepareSpokenNarrationText(
  fullScript: string,
  kandaNameEnglish?: string,
  sargaNumber?: number
): string {
  return extractStructuredNarrationSegments(fullScript, kandaNameEnglish, sargaNumber)
    .map((s) => s.spokenText)
    .join('\n\n');
}

function splitLongBlockAtSentences(block: string, maxChars: number): string[] {
  if (block.length <= maxChars) return [block];

  const parts = block.split(/(?<=[।॥.!?])\s+|\n+/);
  const chunks: string[] = [];
  let current = '';

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if (trimmed.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const words = trimmed.split(/\s+/);
      let wordBuf = '';
      for (const word of words) {
        if (wordBuf && wordBuf.length + 1 + word.length > maxChars) {
          chunks.push(wordBuf);
          wordBuf = word;
        } else {
          wordBuf = wordBuf ? `${wordBuf} ${word}` : word;
        }
      }
      if (wordBuf) chunks.push(wordBuf);
      continue;
    }

    if (current && current.length + 1 + trimmed.length > maxChars) {
      chunks.push(current);
      current = trimmed;
    } else {
      current = current ? `${current} ${trimmed}` : trimmed;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Divides the complete spoken narration into ordered TTS-safe segments without speaking
 * numerical verse identifiers, parentheses, formatting symbols, or artificial colon labels.
 */
export function splitScriptForTts(
  fullScript: string,
  maxChars = 1050,
  context?: { kandaNameEnglish?: string; sargaNumber?: number }
): TtsSpeechChunk[] {
  const structured = extractStructuredNarrationSegments(
    fullScript,
    context?.kandaNameEnglish,
    context?.sargaNumber
  );
  if (structured.length === 0) return [];

  const chunks: TtsSpeechChunk[] = [];
  let buffer = '';
  let bufferMeta: SubtitleSectionMetadata | undefined;

  const flushBuffer = (pauseAfterMs: number) => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    const subParts = splitLongBlockAtSentences(trimmed, maxChars);
    subParts.forEach((part, idx) => {
      const isLastSub = idx === subParts.length - 1;
      chunks.push({
        index: chunks.length,
        text: part,
        pauseAfterMs: isLastSub ? pauseAfterMs : 180,
        sectionMetadata: bufferMeta,
      });
    });
    buffer = '';
    bufferMeta = undefined;
  };

  for (let i = 0; i < structured.length; i++) {
    const seg = structured[i];
    const text = seg.spokenText;

    if (seg.isMajorBoundary && buffer && buffer.length >= maxChars * 0.65) {
      flushBuffer(450);
    }

    if (text.length > maxChars) {
      if (buffer) {
        flushBuffer(250);
      }
      const subParts = splitLongBlockAtSentences(text, maxChars);
      subParts.forEach((part, idx) => {
        chunks.push({
          index: chunks.length,
          text: part,
          pauseAfterMs: idx === subParts.length - 1 ? seg.pauseAfterMs || 350 : 180,
          sectionMetadata: seg.sectionMetadata,
        });
      });
      continue;
    }

    if (buffer && buffer.length + 2 + text.length > maxChars) {
      flushBuffer(seg.isMajorBoundary ? 450 : 250);
      buffer = text;
      bufferMeta = seg.sectionMetadata;
    } else {
      buffer = buffer ? `${buffer}\n\n${text}` : text;
      if (!bufferMeta) {
        bufferMeta = seg.sectionMetadata;
      }
    }
  }

  if (buffer) {
    flushBuffer(0);
  }

  if (chunks.length > 0) {
    chunks[chunks.length - 1].pauseAfterMs = 0;
  }

  return chunks;
}
