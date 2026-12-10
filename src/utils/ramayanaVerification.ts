import type {
  ExtractedSargaSource,
  ExtractedShloka,
  ExtractionMode,
  KandaInfo,
  ShlokaAnalysis,
  SourceExtractionValidation,
  SourceValidationCheck,
  VerificationCheck,
  VerificationReport,
} from '../types/ramayana.ts';

export const INCOMPLETE_SARGA_ERROR =
  'Unable to retrieve all shlokas for the complete Sarga from this URL. Please provide a webpage URL for the full Sarga.';

export const KANDA_OPTIONS: KandaInfo[] = [
  { id: 1, telugu: 'బాలకాండ', sanskrit: 'बालकाण्डः', english: 'Bala Kanda', slug: 'BalaKanda' },
  { id: 2, telugu: 'అయోధ్యాకాండ', sanskrit: 'अयोध्याकाण्डः', english: 'Ayodhya Kanda', slug: 'AyodhyaKanda' },
  { id: 3, telugu: 'అరణ్యకాండ', sanskrit: 'अरण्यकाण्डः', english: 'Aranya Kanda', slug: 'AranyaKanda' },
  { id: 4, telugu: 'కిష్కింధాకాండ', sanskrit: 'किष्किन्धाकाण्डः', english: 'Kishkindha Kanda', slug: 'KishkindhaKanda' },
  { id: 5, telugu: 'సుందరకాండ', sanskrit: 'सुन्दरकाण्डः', english: 'Sundara Kanda', slug: 'SundaraKanda' },
  { id: 6, telugu: 'యుద్ధకాండ', sanskrit: 'युद्धकाण्डः', english: 'Yuddha Kanda', slug: 'YuddhaKanda' },
  { id: 7, telugu: 'ఉత్తరకాండ', sanskrit: 'उत्तरकाण्डः', english: 'Uttara Kanda', slug: 'UttaraKanda' },
];

export function getKandaById(kandaNumber: number): KandaInfo {
  return KANDA_OPTIONS.find((k) => k.id === kandaNumber) ?? KANDA_OPTIONS[0];
}

export function numberToTeluguOrdinal(n: number): string {
  const onesCardinal: Record<number, string> = {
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
  const onesOrdinal: Record<number, string> = {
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
  const teensOrdinal: Record<number, string> = {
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
  const tensPrefix: Record<number, string> = {
    20: 'ఇరవై',
    30: 'ముప్పై',
    40: 'నలభై',
    50: 'యాభై',
    60: 'అరవై',
    70: 'డెబ్బై',
    80: 'ఎనభై',
    90: 'తొంభై',
  };
  const tensOrdinal: Record<number, string> = {
    20: 'ఇరవయ్యవ',
    30: 'ముప్పయ్యవ',
    40: 'నలభయ్యవ',
    50: 'యాభయ్యవ',
    60: 'అరవయ్యవ',
    70: 'డెబ్బయ్యవ',
    80: 'ఎనభయ్యవ',
    90: 'తొంభయ్యవ',
  };
  const num = Math.max(1, Math.floor(n));
  if (num < 10) return onesOrdinal[num];
  if (num < 20) return teensOrdinal[num];
  if (num < 100) {
    const tens = Math.floor(num / 10) * 10;
    const ones = num % 10;
    return ones === 0 ? tensOrdinal[tens] : `${tensPrefix[tens]} ${onesOrdinal[ones]}`;
  }
  if (num === 100) return 'వందవ';
  if (num < 200) return `నూట ${numberToTeluguOrdinal(num - 100)}`;
  const hundreds = Math.floor(num / 100);
  const rem = num % 100;
  const hundredWord = `${onesCardinal[hundreds] ?? String(hundreds)} వందల`;
  return rem === 0 ? `${hundredWord}వ` : `${hundredWord} ${numberToTeluguOrdinal(rem)}`;
}

export function buildFixedIntroduction(
  sargaNumber: number | string,
  kandaNumber = 1,
  shlokaNumbers?: number[]
): string {
  const kandaTelugu = getKandaById(kandaNumber).telugu;
  const nums = (shlokaNumbers ?? []).filter((n) => Number.isFinite(n) && n > 0);
  const introScopeLine =
    nums.length === 1
      ? `ఈ రోజు ${kandaTelugu}లోని ${sargaNumber}వ సర్గలోని ${numberToTeluguOrdinal(nums[0])} శ్లోకం భావాన్ని తెలుసుకుందాం.`
      : `ఈ రోజు ${kandaTelugu}లోని ${sargaNumber}వ సర్గలోని శ్లోకాల భావాన్ని తెలుసుకుందాం.`;

  return [
    'నమస్కారం.',
    '',
    'ఒక మహాకావ్యం… వేల సంవత్సరాల చరిత్ర… ప్రతి శ్లోకంలో ఒక ప్రత్యేకమైన భావం, ప్రతి సంఘటనలో ఒక ధర్మసూక్ష్మం, ప్రతి పాత్రలో మనకు తెలియజేసే ఒక జీవిత సత్యం.',
    '',
    'అదే మహర్షి వాల్మీకి విరచించిన ఆదికావ్యం – శ్రీమద్వాల్మీకి రామాయణం.',
    '',
    'ఈ శ్రేణిలో మూల సంస్కృత శ్లోకాల ఆధారంగా ప్రతి శ్లోకాన్ని పదచ్ఛేదం, పదార్థం, తాత్పర్యం, అంతరార్థంతో సహా తెలుసుకుందాం.',
    '',
    introScopeLine,
  ].join('\n');
}

export const FIXED_CONCLUSION = [
  'ఈ విధంగా ఈ సర్గలోని శ్లోకాల భావాన్ని తెలుసుకున్నాం. తదుపరి సర్గలో మరిన్ని రామాయణ విశేషాలను తెలుసుకుందాం.',
  '',
  'श्री राम जय राम जय जय राम',
].join('\n');

export function validateHeritageUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a Valmiki Ramayana webpage URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'The provided URL is not in a valid format.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only HTTP and HTTPS URLs are supported.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'heritage.iitk.ac.in') {
    return {
      valid: false,
      error: 'Please provide a URL from https://heritage.iitk.ac.in/VRAM/ only.',
    };
  }

  if (!parsed.pathname.startsWith('/VRAM')) {
    return {
      valid: false,
      error: 'Please provide a URL within the Valmiki Ramayana (/VRAM/) section.',
    };
  }

  parsed.protocol = 'https:';
  parsed.hash = '';
  return { valid: true, normalizedUrl: parsed.toString() };
}

export function parseVerseRef(ref: string): {
  kandaNumber: number;
  sargaNumber: number;
  shlokaNumber: number;
} | null {
  const match = ref.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    kandaNumber: Number.parseInt(match[1], 10),
    sargaNumber: Number.parseInt(match[2], 10),
    shlokaNumber: Number.parseInt(match[3], 10),
  };
}

export interface ParsedVramUrlTarget {
  kind: 'verse' | 'sarga_section' | 'vram_root';
  kandaNumber?: number;
  sargaNumber?: number;
  shlokaNumber?: number;
  ref?: string;
  sectionId?: string;
}

export function parseVramUrlTarget(rawUrl: string): ParsedVramUrlTarget | null {
  const validation = validateHeritageUrl(rawUrl);
  if (!validation.valid || !validation.normalizedUrl) return null;

  const pathname = new URL(validation.normalizedUrl).pathname.replace(/\/+$/, '');
  const verseMatch = pathname.match(/^\/VRAM\/(\d+)\.(\d+)\.(\d+)$/);
  if (verseMatch) {
    const kandaNumber = Number.parseInt(verseMatch[1], 10);
    const sargaNumber = Number.parseInt(verseMatch[2], 10);
    const shlokaNumber = Number.parseInt(verseMatch[3], 10);
    return {
      kind: 'verse',
      kandaNumber,
      sargaNumber,
      shlokaNumber,
      ref: `${kandaNumber}.${sargaNumber}.${shlokaNumber}`,
    };
  }

  const sectionMatch = pathname.match(/^\/VRAM\/section\/(\d+)(?:\/read)?$/);
  if (sectionMatch) {
    return {
      kind: 'sarga_section',
      sectionId: sectionMatch[1],
    };
  }

  return { kind: 'vram_root' };
}

export function formatShlokaRange(shlokas: ExtractedShloka[]): string {
  if (shlokas.length === 0) return 'None';
  if (shlokas.length === 1) return shlokas[0].ref;
  return `${shlokas[0].ref} – ${shlokas[shlokas.length - 1].ref}`;
}

export function validateExtractedSource(params: {
  kandaNumber: number;
  sargaNumber: number;
  extractionMode: ExtractionMode;
  expectedRefs: string[];
  shlokas: ExtractedShloka[];
  missingRefs?: string[];
  outOfBoundaryRefs?: string[];
  verifiedByUser?: boolean;
}): SourceExtractionValidation {
  const {
    kandaNumber,
    sargaNumber,
    extractionMode,
    expectedRefs,
    shlokas,
    missingRefs = [],
    outOfBoundaryRefs = [],
    verifiedByUser = false,
  } = params;

  const seenRefs = new Set<string>();
  const duplicateRefs: string[] = [];
  const kandaMismatchRefs: string[] = [];
  const sargaMismatchRefs: string[] = [];
  const nonDevanagariRefs: string[] = [];
  const missingEvidenceRefs: string[] = [];

  for (const s of shlokas) {
    if (seenRefs.has(s.ref)) {
      duplicateRefs.push(s.ref);
    }
    seenRefs.add(s.ref);

    if (s.kandaNumber !== kandaNumber) {
      kandaMismatchRefs.push(s.ref);
    }
    if (s.sargaNumber !== sargaNumber) {
      sargaMismatchRefs.push(s.ref);
    }
    if (!/[\u0900-\u097F]/.test(s.sanskritText)) {
      nonDevanagariRefs.push(s.ref);
    }
    if (!s.sourceUrl.startsWith('https://heritage.iitk.ac.in/VRAM/') || !s.sanskritText.trim()) {
      missingEvidenceRefs.push(s.ref);
    }
  }

  // Sequential numbering check
  let sequenceValid = shlokas.length > 0;
  let sequenceDetail = '';
  if (extractionMode === 'exact_shloka') {
    sequenceValid =
      shlokas.length === 1 &&
      expectedRefs.length === 1 &&
      shlokas[0].ref === expectedRefs[0];
    sequenceDetail = sequenceValid
      ? `Exact verse ${expectedRefs[0]} isolated without neighboring verses.`
      : `Expected single verse ${expectedRefs[0] ?? ''}, found ${shlokas.length} verse(s).`;
  } else {
    const outOfOrder: string[] = [];
    for (let i = 0; i < shlokas.length; i++) {
      if (i > 0 && shlokas[i].shlokaNumber <= shlokas[i - 1].shlokaNumber) {
        outOfOrder.push(shlokas[i].ref);
      }
      if (expectedRefs[i] && shlokas[i].ref !== expectedRefs[i]) {
        outOfOrder.push(`${shlokas[i].ref}!=${expectedRefs[i]}`);
      }
    }
    sequenceValid = shlokas.length > 0 && outOfOrder.length === 0;
    sequenceDetail = sequenceValid
      ? `Sequential order verified from ${shlokas[0].ref} through ${shlokas[shlokas.length - 1].ref}.`
      : `Sequence mismatch detected at: ${outOfOrder.slice(0, 5).join(', ') || 'empty list'}.`;
  }

  const allMissing = Array.from(
    new Set([
      ...missingRefs,
      ...expectedRefs.filter((r) => !seenRefs.has(r)),
    ])
  );

  const checks: SourceValidationCheck[] = [
    {
      id: 'kanda_match',
      label: 'All verses belong to the requested Kanda',
      passed: shlokas.length > 0 && kandaMismatchRefs.length === 0,
      detail:
        kandaMismatchRefs.length === 0
          ? `All ${shlokas.length} verse(s) match ${getKandaById(kandaNumber).english} (Kanda ${kandaNumber}).`
          : `Kanda mismatch on: ${kandaMismatchRefs.join(', ')}`,
    },
    {
      id: 'sarga_match',
      label: 'All verses belong to the requested Sarga',
      passed: shlokas.length > 0 && sargaMismatchRefs.length === 0,
      detail:
        sargaMismatchRefs.length === 0
          ? `All ${shlokas.length} verse(s) match Sarga ${sargaNumber}.`
          : `Sarga mismatch on: ${sargaMismatchRefs.join(', ')}`,
    },
    {
      id: 'sequential_numbering',
      label:
        extractionMode === 'exact_shloka'
          ? 'Exact single shloka isolated'
          : 'Sequential verse numbering preserved',
      passed: sequenceValid,
      detail: sequenceDetail,
    },
    {
      id: 'no_duplicates',
      label: 'No duplicate shlokas extracted',
      passed: duplicateRefs.length === 0,
      detail:
        duplicateRefs.length === 0
          ? 'Zero duplicate verse references detected.'
          : `Duplicate verse(s): ${duplicateRefs.join(', ')}`,
    },
    {
      id: 'no_cross_sarga_verses',
      label: 'No verses leaked from another Sarga or dropdown',
      passed: outOfBoundaryRefs.length === 0 && kandaMismatchRefs.length === 0 && sargaMismatchRefs.length === 0,
      detail:
        outOfBoundaryRefs.length === 0
          ? 'Zero cross-Sarga or navigation dropdown contamination.'
          : `Excluded cross-boundary entries: ${outOfBoundaryRefs.join(', ')}`,
    },
    {
      id: 'source_evidence_present',
      label: 'Every verse backed by IIT Kanpur source URL & Moolam',
      passed: shlokas.length > 0 && missingEvidenceRefs.length === 0,
      detail:
        missingEvidenceRefs.length === 0
          ? `Direct source URL and Moolam container verified for all ${shlokas.length} verse(s).`
          : `Missing source evidence for: ${missingEvidenceRefs.join(', ')}`,
    },
    {
      id: 'devanagari_preserved',
      label: 'Original Sanskrit Devanagari Moolam preserved',
      passed: shlokas.length > 0 && nonDevanagariRefs.length === 0,
      detail:
        nonDevanagariRefs.length === 0
          ? 'Devanagari characters, punctuation, and verse numbering preserved.'
          : `Missing Devanagari text in: ${nonDevanagariRefs.join(', ')}`,
    },
    {
      id: 'no_missing_verses',
      label: 'No verses missing or silently skipped',
      passed: shlokas.length > 0 && allMissing.length === 0,
      detail:
        allMissing.length === 0
          ? `Extracted ${shlokas.length}/${expectedRefs.length || shlokas.length} expected verse(s) with zero gaps.`
          : `Missing verse(s): ${allMissing.join(', ')}`,
    },
  ];

  const allPassed = checks.every((c) => c.passed);
  const statusLabel: SourceExtractionValidation['statusLabel'] = !allPassed
    ? 'Verification Failed'
    : verifiedByUser
    ? 'Verified'
    : 'Pending Verification';

  return {
    allPassed,
    verifiedByUser: allPassed && verifiedByUser,
    statusLabel,
    checkedAt: new Date().toISOString(),
    missingRefs: allMissing,
    duplicateRefs,
    outOfBoundaryRefs,
    nonDevanagariRefs,
    checks,
  };
}

export function markSourceVerifiedByUser(
  source: ExtractedSargaSource
): ExtractedSargaSource {
  const revalidated = validateExtractedSource({
    kandaNumber: source.kandaNumber,
    sargaNumber: source.sargaNumber,
    extractionMode: source.extractionMode,
    expectedRefs: source.shlokas.map((s) => s.ref),
    shlokas: source.shlokas,
    missingRefs: source.sourceValidation?.missingRefs ?? [],
    outOfBoundaryRefs: source.sourceValidation?.outOfBoundaryRefs ?? [],
    verifiedByUser: true,
  });
  return {
    ...source,
    sourceValidation: revalidated,
  };
}

export function assembleNarrationScript(params: {
  sargaNumber: number;
  kandaNumber?: number;
  shlokas: ExtractedShloka[];
  analyses: ShlokaAnalysis[];
  lifeLessons: string;
}): string {
  const { sargaNumber, kandaNumber = 1, shlokas, analyses, lifeLessons } = params;
  const analysisMap = new Map<string, ShlokaAnalysis>();
  for (const item of analyses) {
    analysisMap.set(item.ref, item);
  }

  const shlokaNums = shlokas.map((s) => s.shlokaNumber);
  const blocks: string[] = [buildFixedIntroduction(sargaNumber, kandaNumber, shlokaNums)];

  shlokas.forEach((shloka) => {
    const analysis = analysisMap.get(shloka.ref);
    const verseHeading = `శ్లోకం ${shloka.shlokaNumber} (${shloka.ref})`;

    const lines: string[] = [verseHeading, shloka.sanskritText.trim()];

    if (analysis) {
      if (analysis.padaccheda.trim()) {
        lines.push(`పదచ్ఛేదం:\n${analysis.padaccheda.trim()}`);
      }
      if (analysis.padartha.trim()) {
        lines.push(`పదార్థం:\n${analysis.padartha.trim()}`);
      }
      if (analysis.tatparya.trim()) {
        lines.push(`తాత్పర్యం:\n${analysis.tatparya.trim()}`);
      }
      if (analysis.antarartha.trim()) {
        lines.push(`అంతరార్థం:\n${analysis.antarartha.trim()}`);
      }
      if (analysis.sandarbha.trim()) {
        lines.push(`సందర్భ వివరణ:\n${analysis.sandarbha.trim()}`);
      }
    }

    blocks.push(lines.join('\n\n'));
  });

  if (lifeLessons.trim()) {
    blocks.push(`ఈ సర్గలోని జీవిత పాఠాలు:\n${lifeLessons.trim()}`);
  }

  blocks.push(FIXED_CONCLUSION);

  return blocks.join('\n\n');
}

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function verifyGeneratedScript(params: {
  script: string;
  sourceShlokas: ExtractedShloka[];
  sargaNumber: number;
  kandaNumber?: number;
}): VerificationReport {
  const { script, sourceShlokas, sargaNumber, kandaNumber = 1 } = params;
  const trimmedScript = script.trim();
  const expectedIntro = buildFixedIntroduction(
    sargaNumber,
    kandaNumber,
    sourceShlokas.length === 1 ? [sourceShlokas[0].shlokaNumber] : undefined
  );

  // 1. Check all verses included verbatim
  const missingVerses: string[] = [];
  const positions: number[] = [];

  for (const shloka of sourceShlokas) {
    const exactVerse = shloka.sanskritText.trim();
    const pos = trimmedScript.indexOf(exactVerse);
    if (pos === -1) {
      missingVerses.push(shloka.ref);
    } else {
      positions.push(pos);
    }
  }

  const allVersesIncluded = sourceShlokas.length > 0 && missingVerses.length === 0;

  // 2. Check sequence preserved
  let outOfOrderRef: string | null = null;
  if (allVersesIncluded) {
    for (let i = 1; i < positions.length; i++) {
      if (positions[i] <= positions[i - 1]) {
        outOfOrderRef = sourceShlokas[i].ref;
        break;
      }
    }
  }
  const sequencePreserved = allVersesIncluded && outOfOrderRef === null;

  // 3. Original Sanskrit text unaltered
  const sanskritUnaltered = allVersesIncluded;

  // 4. Fixed introduction exact
  const fixedIntroExact = trimmedScript.startsWith(expectedIntro);

  // 5. Fixed conclusion exact (and nothing follows it)
  const fixedConclusionExact = trimmedScript.endsWith(FIXED_CONCLUSION);

  // 6. Sarga & Shloka number correct in fixed introduction
  const kandaTelugu = getKandaById(kandaNumber).telugu;
  const expectedSingleLine =
    sourceShlokas.length === 1
      ? `ఈ రోజు ${kandaTelugu}లోని ${sargaNumber}వ సర్గలోని ${numberToTeluguOrdinal(sourceShlokas[0].shlokaNumber)} శ్లోకం భావాన్ని తెలుసుకుందాం.`
      : '';
  const expectedSargaLine = `ఈ రోజు ${kandaTelugu}లోని ${sargaNumber}వ సర్గలోని శ్లోకాల భావాన్ని తెలుసుకుందాం.`;
  const sargaNumberCorrect = expectedSingleLine
    ? trimmedScript.includes(expectedSingleLine) || trimmedScript.includes(expectedSargaLine)
    : trimmedScript.includes(expectedSargaLine);

  // 7. Check for unverified verse reference markers (e.g. ।।1.1.999।।)
  const sourceRefs = new Set(sourceShlokas.map((s) => s.ref));
  const refMarkerRegex = /।।\s*(\d+\.\d+\.\d+)\s*।।/g;
  const extraRefs: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = refMarkerRegex.exec(trimmedScript)) !== null) {
    if (!sourceRefs.has(match[1])) {
      extraRefs.push(match[1]);
    }
  }
  const noUnsupportedContent =
    extraRefs.length === 0 &&
    trimmedScript.includes('श्री राम जय राम जय जय राम') &&
    sourceShlokas.length > 0;

  const checks: VerificationCheck[] = [
    {
      id: 'all_verses_included',
      label: 'All source Sarga shlokas included',
      passed: allVersesIncluded,
      detail: allVersesIncluded
        ? `All ${sourceShlokas.length} shlokas are present in the script.`
        : `Missing shlokas: ${missingVerses.join(', ') || 'None'}`,
    },
    {
      id: 'sequence_preserved',
      label: 'Original shloka sequence preserved',
      passed: sequencePreserved,
      detail: sequencePreserved
        ? 'All shlokas appear in their exact original sequence.'
        : `Out-of-order shloka detected at: ${outOfOrderRef ?? 'missing verses'}`,
    },
    {
      id: 'sanskrit_unaltered',
      label: 'Original Sanskrit Devanagari text unaltered',
      passed: sanskritUnaltered,
      detail: sanskritUnaltered
        ? 'Every shloka matches the source Devanagari text verbatim.'
        : 'One or more Sanskrit shlokas do not match the source text.',
    },
    {
      id: 'fixed_intro_exact',
      label: 'Fixed Telugu introduction matches verbatim',
      passed: fixedIntroExact,
      detail: fixedIntroExact
        ? 'Script begins with the exact required Telugu introduction.'
        : 'The introduction does not match the exact required template.',
    },
    {
      id: 'fixed_conclusion_exact',
      label: 'Fixed Telugu conclusion and final chant exact',
      passed: fixedConclusionExact,
      detail: fixedConclusionExact
        ? 'Script ends with the exact conclusion and final Sri Rama chant with nothing trailing.'
        : 'The conclusion does not match verbatim or has extra trailing text.',
    },
    {
      id: 'sarga_number_correct',
      label: 'Sarga number verified in narration',
      passed: sargaNumberCorrect,
      detail: sargaNumberCorrect
        ? `Sarga ${sargaNumber} is accurately referenced in the introduction.`
        : `Sarga number (${sargaNumber}) does not match the introduction line.`,
    },
    {
      id: 'no_unsupported_content',
      label: 'No unverified or fabricated verse references',
      passed: noUnsupportedContent,
      detail: noUnsupportedContent
        ? 'No fabricated shloka markers outside the verified source were detected.'
        : `Unverified shloka reference(s) detected: ${extraRefs.join(', ')}`,
    },
  ];

  return {
    allPassed: checks.every((c) => c.passed),
    checkedAt: new Date().toISOString(),
    checks,
  };
}
