import * as cheerio from 'cheerio';
import type {
  ExtractedSargaSource,
  ExtractedShloka,
  ExtractionMode,
  SargaCatalogItem,
} from '../../src/types/ramayana';
import {
  formatShlokaRange,
  getKandaById,
  INCOMPLETE_SARGA_ERROR,
  parseVerseRef,
  parseVramUrlTarget,
  validateExtractedSource,
  validateHeritageUrl,
} from '../../src/utils/ramayanaVerification.ts';

export class IncompleteSargaError extends Error {
  readonly code: 'INCOMPLETE_SARGA' | 'INVALID_URL' | 'FETCH_FAILED';
  readonly userMessage: string;
  readonly suggestedCatalogItems?: SargaCatalogItem[];

  constructor(
    userMessage: string,
    detail: string,
    code: 'INCOMPLETE_SARGA' | 'INVALID_URL' | 'FETCH_FAILED' = 'INCOMPLETE_SARGA',
    suggestedCatalogItems?: SargaCatalogItem[]
  ) {
    super(detail);
    this.code = code;
    this.userMessage = userMessage;
    this.suggestedCatalogItems = suggestedCatalogItems;
  }
}

const VRAM_BASE = 'https://heritage.iitk.ac.in';
const KANDA_SECTION_IDS: Record<number, string> = {
  1: '754',
  2: '755',
  3: '756',
  4: '757',
  5: '758',
  6: '759',
  7: '760',
};
const SECTION_ID_TO_KANDA: Record<string, number> = {
  '754': 1,
  '755': 2,
  '756': 3,
  '757': 4,
  '758': 5,
  '759': 6,
  '760': 7,
};

let catalogCache: { expiresAt: number; items: SargaCatalogItem[] } | null = null;

async function fetchText(
  url: string,
  accept = 'text/html,application/xhtml+xml'
): Promise<string> {
  const response = await fetch(url, {
    headers: {
      Accept: accept,
      'User-Agent':
        'ValmikiRamayanaTeluguStudio/2.0 (+https://heritage.iitk.ac.in/VRAM/)',
    },
    signal: AbortSignal.timeout(20000),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} (${response.statusText}) fetching ${url}`);
  }
  return await response.text();
}

async function fetchJson<T>(url: string): Promise<T> {
  const txt = await fetchText(url, 'application/json');
  return JSON.parse(txt) as T;
}

interface IitkMoolamEntry {
  script?: string;
  language?: string;
  meter?: string;
  label?: string;
  is_primary?: boolean;
  text?: string;
}

interface IitkTranslationEntry {
  slug?: string;
  language_code?: string;
  text?: string;
}

interface IitkVerseApiResponse {
  ref?: string;
  verse?: {
    ref?: string;
    ordinal?: number[];
    unit_type?: string;
  };
  moolams?: IitkMoolamEntry[];
  translations?: IitkTranslationEntry[];
  nav?: {
    prev?: string | null;
    next?: string | null;
    section?: {
      order?: number;
      section_type?: string;
      title?: string;
      title_iast?: string;
      title_en?: string;
    };
    path?: Array<{
      id?: number;
      order?: number;
      section_type?: string;
      title?: string;
      title_iast?: string;
      title_en?: string;
      hierarchical_label?: string;
    }>;
    section_verses?: Array<{
      position?: number;
      ref?: string;
    }>;
  };
}

interface IitkSectionApiResponse {
  id: number;
  order: number;
  hierarchical_label?: string;
  title?: string;
  title_iast?: string;
  title_en?: string;
  section_type?: string;
  verse_count?: number;
  path?: Array<{
    id: number;
    order: number;
    section_type?: string;
    title?: string;
    title_iast?: string;
    title_en?: string;
  }>;
  children?: Array<{
    id: number;
    order: number;
    hierarchical_label?: string;
    title?: string;
    title_iast?: string;
    title_en?: string;
    verse_count?: number;
  }>;
  verses?: Array<{
    position: number;
    ref: string;
    unit_type?: string;
  }>;
}

interface BatchApiVerse {
  ref: string;
  verse?: {
    ref?: string;
    ordinal?: number[];
  };
  moolams?: IitkMoolamEntry[];
  translations?: IitkTranslationEntry[];
}

interface BatchApiResponse {
  verses?: BatchApiVerse[];
}

function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Selects strictly the primary Sanskrit Devanagari Moolam text, never translations or dropdowns.
 */
function pickPrimaryDevanagariMoolam(
  moolams?: IitkMoolamEntry[]
): { text: string; meter?: string } | null {
  if (!Array.isArray(moolams) || moolams.length === 0) return null;

  const devPrimary = moolams.find(
    (m) =>
      m.script === 'Devanagari' &&
      m.is_primary &&
      typeof m.text === 'string' &&
      hasDevanagari(m.text)
  );
  if (devPrimary?.text) {
    return { text: devPrimary.text.trim(), meter: devPrimary.meter };
  }

  const devAny = moolams.find(
    (m) =>
      m.script === 'Devanagari' &&
      typeof m.text === 'string' &&
      hasDevanagari(m.text)
  );
  if (devAny?.text) {
    return { text: devAny.text.trim(), meter: devAny.meter };
  }

  const fallback = moolams.find(
    (m) => typeof m.text === 'string' && hasDevanagari(m.text)
  );
  return fallback?.text
    ? { text: fallback.text.trim(), meter: fallback.meter }
    : null;
}

/**
 * Extracts strictly the Moolam Devanagari shloka from SSR HTML (JSON-LD Quotation or .content-section Moolam container).
 * Explicitly excludes navigation bars, Sarga dropdowns, breadcrumbs, translations, and commentary.
 */
function extractMoolamFromVerseHtml(
  html: string,
  expectedRef: string
): {
  sanskritText?: string;
  englishPadartha?: string;
  englishTranslation?: string;
} {
  const $ = cheerio.load(html);
  let sanskritText: string | undefined;
  let englishPadartha: string | undefined;
  let englishTranslation: string | undefined;

  // 1. Check authoritative JSON-LD Quotation block matching the exact verse identifier
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      if (data['@type'] === 'Quotation' && typeof data.text === 'string') {
        const ldRef =
          typeof data.identifier === 'string'
            ? data.identifier.replace(/^VRAM\s+/i, '').trim()
            : '';
        if (!ldRef || ldRef === expectedRef) {
          sanskritText = data.text.trim();
        }
      } else if (
        data['@type'] === 'CreativeWork' &&
        typeof data['@id'] === 'string' &&
        typeof data.text === 'string'
      ) {
        if (data['@id'].includes('#translation-padartha')) {
          englishPadartha = data.text.trim();
        } else if (data['@id'].includes('#translation-iitk_english')) {
          englishTranslation = data.text.trim();
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  // 2. Fallback: parse explicit `.content-section` whose header is `मूलम्` (Moolam)
  if (!sanskritText) {
    $('.content-section').each((_, secEl) => {
      if (sanskritText) return;
      const headerText = $(secEl).find('.section-header, .section-title').first().text();
      if (!headerText.includes('मूलम्')) return;

      const clone = $(secEl).clone();
      clone
        .find(
          '.section-header, .section-meta, .verse-meta, button, select, nav, .dropdown'
        )
        .remove();
      const bodyText = clone.text().trim();
      if (bodyText && hasDevanagari(bodyText)) {
        sanskritText = bodyText;
      }
    });
  }

  return { sanskritText, englishPadartha, englishTranslation };
}

export async function fetchVramCatalog(): Promise<SargaCatalogItem[]> {
  if (catalogCache && Date.now() < catalogCache.expiresAt) {
    return catalogCache.items;
  }

  // Primary: Query all 7 Kandas from IITK Sections API in parallel for reliable Sarga metadata
  try {
    const kandaResponses = await Promise.all(
      Object.entries(KANDA_SECTION_IDS).map(async ([kIdStr, secId]) => {
        const kandaNum = Number(kIdStr);
        const data = await fetchJson<IitkSectionApiResponse>(
          `${VRAM_BASE}/api/sections/${secId}/?lang=en`
        );
        return { kandaNum, data };
      })
    );

    const apiItems: SargaCatalogItem[] = [];
    for (const { kandaNum, data } of kandaResponses) {
      const kandaInfo = getKandaById(kandaNum);
      for (const child of data.children ?? []) {
        const sargaNum = child.order;
        if (!sargaNum || !child.id) continue;
        const cleanTitle =
          child.title_en?.trim() ||
          child.title_iast?.trim() ||
          `Sarga ${sargaNum}`;
        apiItems.push({
          sectionId: String(child.id),
          url: `${VRAM_BASE}/VRAM/section/${child.id}`,
          kandaNumber: kandaNum,
          kandaNameTelugu: kandaInfo.telugu,
          kandaNameEnglish: kandaInfo.english,
          sargaNumber: sargaNum,
          title: `Sarga ${sargaNum} — ${cleanTitle}`,
        });
      }
    }

    if (apiItems.length > 0) {
      catalogCache = {
        expiresAt: Date.now() + 15 * 60 * 1000,
        items: apiItems,
      };
      return apiItems;
    }
  } catch {
    // Fall back to SSR <nav data-seo-nav> parsing below
  }

  const html = await fetchText(`${VRAM_BASE}/VRAM/`);
  const $ = cheerio.load(html);
  const items: SargaCatalogItem[] = [];

  $('nav[data-seo-nav] li').each((_, liEl) => {
    const firstLink = $(liEl).children('a').first();
    const href = firstLink.attr('href') ?? '';
    const kandaMatch = href.match(/^\/VRAM\/section\/(\d+)$/);
    if (!kandaMatch) return;

    const kandaSectionId = kandaMatch[1];
    const kandaNumber = SECTION_ID_TO_KANDA[kandaSectionId];
    if (!kandaNumber) return;

    const kandaInfo = getKandaById(kandaNumber);

    $(liEl)
      .find('ul > li > a')
      .each((__, sargaLink) => {
        const sHref = $(sargaLink).attr('href') ?? '';
        const sMatch = sHref.match(/^\/VRAM\/section\/(\d+)$/);
        if (!sMatch) return;

        const text = $(sargaLink).text().trim();
        const sargaNumMatch =
          text.match(/Sarga\s+(\d+)/i) ?? text.match(/सर्गः\s*(\d+)/);
        const sargaNumber = sargaNumMatch
          ? Number.parseInt(sargaNumMatch[1], 10)
          : 0;
        if (!sargaNumber) return;

        items.push({
          sectionId: sMatch[1],
          url: `${VRAM_BASE}${sHref}`,
          kandaNumber,
          kandaNameTelugu: kandaInfo.telugu,
          kandaNameEnglish: kandaInfo.english,
          sargaNumber,
          title: text,
        });
      });
  });

  if (items.length > 0) {
    catalogCache = {
      expiresAt: Date.now() + 15 * 60 * 1000,
      items,
    };
  }

  return items;
}

async function fetchSingleExactShloka(ref: string): Promise<{
  shloka: ExtractedShloka | null;
  sargaSectionId?: string;
  sargaTitle?: string;
  sectionVerses?: string[];
  errorDetail?: string;
}> {
  const parts = parseVerseRef(ref);
  if (!parts) {
    return { shloka: null, errorDetail: `Invalid shloka reference "${ref}".` };
  }

  const verseUrl = `${VRAM_BASE}/VRAM/${ref}`;
  const apiUrl = `${VRAM_BASE}/api/VRAM/${parts.kandaNumber}/${parts.sargaNumber}/${parts.shlokaNumber}/`;

  // 1. Primary authoritative verse API (`/api/VRAM/{k}/{s}/{v}/`)
  let apiData: IitkVerseApiResponse | null = null;
  try {
    apiData = await fetchJson<IitkVerseApiResponse>(apiUrl);
  } catch (err) {
    apiData = null;
    void err;
  }

  if (apiData) {
    const apiRef = apiData.verse?.ref ?? apiData.ref ?? ref;
    const apiOrdinal = apiData.verse?.ordinal;
    const belongsToExpected =
      apiRef === ref &&
      (!Array.isArray(apiOrdinal) ||
        (apiOrdinal[0] === parts.kandaNumber &&
          apiOrdinal[1] === parts.sargaNumber &&
          apiOrdinal[2] === parts.shlokaNumber));

    const moolam = pickPrimaryDevanagariMoolam(apiData.moolams);
    const sargaPathItem = apiData.nav?.path?.find(
      (p) => p.section_type === 'sarga'
    );
    const sargaSectionId = sargaPathItem?.id ? String(sargaPathItem.id) : undefined;
    const sargaTitle =
      apiData.nav?.section?.title_en?.trim() ||
      sargaPathItem?.title_en?.trim() ||
      undefined;
    const sectionVerses = (apiData.nav?.section_verses ?? [])
      .map((sv) => sv.ref)
      .filter((r): r is string => typeof r === 'string');

    if (belongsToExpected && moolam) {
      const englishPadartha =
        apiData.translations?.find((t) => t.slug === 'padartha')?.text ?? undefined;
      const englishTranslation =
        apiData.translations?.find((t) => t.slug === 'iitk_english')?.text ??
        undefined;

      return {
        shloka: {
          ref,
          kandaNumber: parts.kandaNumber,
          sargaNumber: parts.sargaNumber,
          shlokaNumber: parts.shlokaNumber,
          sanskritText: moolam.text,
          meter: moolam.meter,
          englishPadartha,
          englishTranslation,
          sourceUrl: verseUrl,
        },
        sargaSectionId,
        sargaTitle,
        sectionVerses,
      };
    }
  }

  // 2. Fallback: fetch the actual HTML webpage and inspect JSON-LD Quotation / .content-section Moolam
  try {
    const html = await fetchText(verseUrl);
    const parsedHtml = extractMoolamFromVerseHtml(html, ref);
    if (parsedHtml.sanskritText && hasDevanagari(parsedHtml.sanskritText)) {
      const $ = cheerio.load(html);
      let sargaSectionId: string | undefined;
      $('nav[data-seo-nav] a').each((_, el) => {
        const href = $(el).attr('href') ?? '';
        const m = href.match(/^\/VRAM\/section\/(\d+)$/);
        if (m) sargaSectionId = m[1];
      });

      return {
        shloka: {
          ref,
          kandaNumber: parts.kandaNumber,
          sargaNumber: parts.sargaNumber,
          shlokaNumber: parts.shlokaNumber,
          sanskritText: parsedHtml.sanskritText,
          englishPadartha: parsedHtml.englishPadartha,
          englishTranslation: parsedHtml.englishTranslation,
          sourceUrl: verseUrl,
        },
        sargaSectionId,
      };
    }
    return {
      shloka: null,
      errorDetail: `Devanagari Moolam text not found on webpage ${verseUrl}.`,
    };
  } catch (err) {
    return {
      shloka: null,
      errorDetail:
        err instanceof Error ? err.message : `Failed to retrieve ${verseUrl}.`,
    };
  }
}

async function fetchVersesDetails(refs: string[]): Promise<{
  shlokas: ExtractedShloka[];
  discrepancies: string[];
  missingRefs: string[];
  failedRefs: string[];
}> {
  const shlokaByRef = new Map<string, ExtractedShloka>();
  const discrepancies: string[] = [];

  // Query official IITK batch API in chunks of 25
  const chunkSize = 25;
  for (let i = 0; i < refs.length; i += chunkSize) {
    const chunk = refs.slice(i, i + chunkSize);
    const batchUrl = `${VRAM_BASE}/api/VRAM/batch/?refs=${encodeURIComponent(
      chunk.join(',')
    )}`;

    try {
      const parsed = await fetchJson<BatchApiResponse>(batchUrl);
      for (const item of parsed.verses ?? []) {
        const refParts = parseVerseRef(item.ref);
        if (!refParts) continue;

        const moolam = pickPrimaryDevanagariMoolam(item.moolams);
        if (!moolam) continue;

        const englishPadartha =
          item.translations?.find((t) => t.slug === 'padartha')?.text ??
          undefined;
        const englishTranslation =
          item.translations?.find((t) => t.slug === 'iitk_english')?.text ??
          undefined;

        shlokaByRef.set(item.ref, {
          ref: item.ref,
          kandaNumber: refParts.kandaNumber,
          sargaNumber: refParts.sargaNumber,
          shlokaNumber: refParts.shlokaNumber,
          sanskritText: moolam.text,
          meter: moolam.meter,
          englishPadartha,
          englishTranslation,
          sourceUrl: `${VRAM_BASE}/VRAM/${item.ref}`,
        });
      }
    } catch (err) {
      discrepancies.push(
        `Batch API lookup encountered an issue for ${chunk[0]}–${
          chunk[chunk.length - 1]
        }; verifying individual verse pages. (${
          err instanceof Error ? err.message : 'Unknown error'
        })`
      );
    }
  }

  // Fallback to individual verse endpoint + HTML Moolam verification for any missing refs
  const remainingRefs = refs.filter((r) => !shlokaByRef.has(r));
  const failedRefs: string[] = [];
  for (const ref of remainingRefs) {
    const single = await fetchSingleExactShloka(ref);
    if (single.shloka) {
      shlokaByRef.set(ref, single.shloka);
    } else {
      failedRefs.push(ref);
    }
  }

  const ordered: ExtractedShloka[] = [];
  const missingRefs: string[] = [];
  for (const ref of refs) {
    const found = shlokaByRef.get(ref);
    if (found) {
      ordered.push(found);
    } else {
      missingRefs.push(ref);
    }
  }

  if (missingRefs.length > 0) {
    discrepancies.push(
      `Missing verse(s) could not be retrieved from the source: ${missingRefs.join(
        ', '
      )}.`
    );
  }

  return { shlokas: ordered, discrepancies, missingRefs, failedRefs };
}

function extractSargaPageMetadataFromHtml($: cheerio.CheerioAPI): {
  verseRefs: string[];
  sargaTitle: string;
  declaredSargaNumber: number | null;
} {
  const verseRefs: string[] = [];
  const seen = new Set<string>();

  $('nav[data-seo-nav] a').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const m = href.match(/^\/VRAM\/(\d+\.\d+\.\d+)$/);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      verseRefs.push(m[1]);
    }
  });

  const pageTitle = $('title').text().trim();
  const sargaTitleMatch = pageTitle.match(/Sarga\s+(\d+)/i);
  let declaredSargaNumber = sargaTitleMatch
    ? Number.parseInt(sargaTitleMatch[1], 10)
    : null;

  let sargaTitle = pageTitle
    .replace(/^Read\s+/i, '')
    .replace(/\s*\|\s*Heritage IITKanpur$/i, '')
    .trim();

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      if (data['@type'] === 'Chapter') {
        if (typeof data.position === 'number') {
          declaredSargaNumber = data.position;
        }
        if (typeof data.name === 'string') {
          sargaTitle = data.name;
        }
      }
    } catch {
      // Ignore
    }
  });

  return { verseRefs, sargaTitle, declaredSargaNumber };
}

/**
 * Fallback crawler using official prev/next verse navigation while enforcing strict Kanda & Sarga boundaries.
 */
async function crawlSargaRefsViaNextNav(
  kandaNumber: number,
  sargaNumber: number,
  seedRef?: string
): Promise<string[]> {
  const refs: string[] = [];
  const visited = new Set<string>();
  let cursor: string | null = seedRef || `${kandaNumber}.${sargaNumber}.1`;

  // If seedRef is later in the Sarga (e.g. 1.1.2), walk backwards first until Sarga start
  if (seedRef && parseVerseRef(seedRef)?.shlokaNumber !== 1) {
    let backCursor: string | null = seedRef;
    const safetyBack = 300;
    for (let step = 0; step < safetyBack && backCursor; step++) {
      const p = parseVerseRef(backCursor);
      if (!p || p.kandaNumber !== kandaNumber || p.sargaNumber !== sargaNumber) {
        break;
      }
      cursor = backCursor;
      try {
        const vData = await fetchJson<IitkVerseApiResponse>(
          `${VRAM_BASE}/api/VRAM/${p.kandaNumber}/${p.sargaNumber}/${p.shlokaNumber}/`
        );
        const prevRef = vData.nav?.prev ?? null;
        const prevParts = prevRef ? parseVerseRef(prevRef) : null;
        if (
          !prevParts ||
          prevParts.kandaNumber !== kandaNumber ||
          prevParts.sargaNumber !== sargaNumber
        ) {
          break;
        }
        backCursor = prevRef;
      } catch {
        break;
      }
    }
  }

  const maxVersesPerSarga = 350;
  for (let i = 0; i < maxVersesPerSarga && cursor; i++) {
    if (visited.has(cursor)) break;
    const p = parseVerseRef(cursor);
    if (!p || p.kandaNumber !== kandaNumber || p.sargaNumber !== sargaNumber) {
      break;
    }
    visited.add(cursor);
    refs.push(cursor);

    try {
      const vData = await fetchJson<IitkVerseApiResponse>(
        `${VRAM_BASE}/api/VRAM/${p.kandaNumber}/${p.sargaNumber}/${p.shlokaNumber}/`
      );
      const nextRef = vData.nav?.next ?? null;
      const nextParts = nextRef ? parseVerseRef(nextRef) : null;
      if (
        !nextParts ||
        nextParts.kandaNumber !== kandaNumber ||
        nextParts.sargaNumber !== sargaNumber
      ) {
        break;
      }
      cursor = nextRef;
    } catch {
      break;
    }
  }

  return refs;
}

async function resolveSectionIdByKandaAndSarga(
  kandaNumber: number,
  sargaNumber: number
): Promise<string | null> {
  const kandaSectionId = KANDA_SECTION_IDS[kandaNumber];
  if (!kandaSectionId) return null;

  try {
    const kandaData = await fetchJson<IitkSectionApiResponse>(
      `${VRAM_BASE}/api/sections/${kandaSectionId}/?lang=en`
    );
    const match = (kandaData.children ?? []).find(
      (c) => c.order === sargaNumber
    );
    return match ? String(match.id) : null;
  } catch {
    const catalog = await fetchVramCatalog();
    const match = catalog.find(
      (c) => c.kandaNumber === kandaNumber && c.sargaNumber === sargaNumber
    );
    return match?.sectionId ?? null;
  }
}

export async function extractRamayanaSource(params: {
  url?: string;
  extractionMode?: ExtractionMode;
  kandaNumber?: number;
  sargaNumber?: number;
  shlokaNumber?: number;
}): Promise<ExtractedSargaSource> {
  const rawUrl = (params.url ?? '').trim();
  let extractionMode: ExtractionMode =
    params.extractionMode === 'exact_shloka' ? 'exact_shloka' : 'complete_sarga';

  let normalizedUrl = '';
  let parsedTarget = rawUrl ? parseVramUrlTarget(rawUrl) : null;

  if (rawUrl) {
    const urlValidation = validateHeritageUrl(rawUrl);
    if (!urlValidation.valid || !urlValidation.normalizedUrl) {
      throw new IncompleteSargaError(
        urlValidation.error ?? INCOMPLETE_SARGA_ERROR,
        urlValidation.error ?? 'Invalid URL',
        'INVALID_URL'
      );
    }
    normalizedUrl = urlValidation.normalizedUrl;
    parsedTarget = parseVramUrlTarget(normalizedUrl);
  } else {
    // Allow resolving directly from Kanda + Sarga selection when Complete Sarga mode is selected
    if (
      extractionMode === 'complete_sarga' &&
      params.kandaNumber &&
      params.sargaNumber
    ) {
      const resolvedSecId = await resolveSectionIdByKandaAndSarga(
        params.kandaNumber,
        params.sargaNumber
      );
      if (!resolvedSecId) {
        throw new IncompleteSargaError(
          `Could not locate Sarga ${params.sargaNumber} in ${
            getKandaById(params.kandaNumber).english
          }.`,
          'Sarga not found in IIT Kanpur index.',
          'INCOMPLETE_SARGA'
        );
      }
      normalizedUrl = `${VRAM_BASE}/VRAM/section/${resolvedSecId}`;
      parsedTarget = { kind: 'sarga_section', sectionId: resolvedSecId };
    } else if (
      extractionMode === 'exact_shloka' &&
      params.kandaNumber &&
      params.sargaNumber &&
      params.shlokaNumber
    ) {
      const ref = `${params.kandaNumber}.${params.sargaNumber}.${params.shlokaNumber}`;
      normalizedUrl = `${VRAM_BASE}/VRAM/${ref}`;
      parsedTarget = {
        kind: 'verse',
        kandaNumber: params.kandaNumber,
        sargaNumber: params.sargaNumber,
        shlokaNumber: params.shlokaNumber,
        ref,
      };
    } else {
      throw new IncompleteSargaError(
        'Please enter a Valmiki Ramayana webpage URL or select a Kanda and Sarga.',
        'Missing URL or Kanda/Sarga selection.',
        'INVALID_URL'
      );
    }
  }

  // If caller did not specify mode explicitly, infer from URL structure
  if (!params.extractionMode && parsedTarget?.kind === 'verse') {
    extractionMode = 'exact_shloka';
  }

  // ============================================================================
  // MODE A: EXACT SHLOKA EXTRACTION
  // ============================================================================
  if (extractionMode === 'exact_shloka') {
    let targetRef = parsedTarget?.kind === 'verse' ? parsedTarget.ref : undefined;

    if (!targetRef && parsedTarget?.kind === 'sarga_section' && parsedTarget.sectionId) {
      if (params.shlokaNumber && params.shlokaNumber > 0) {
        const secData = await fetchJson<IitkSectionApiResponse>(
          `${VRAM_BASE}/api/sections/${parsedTarget.sectionId}/?lang=en`
        );
        const kNum =
          secData.path?.find((p) => p.section_type === 'kanda')?.order ??
          params.kandaNumber ??
          1;
        const sNum = secData.order ?? params.sargaNumber ?? 1;
        const verseMatch =
          secData.verses?.find((v) => v.position === params.shlokaNumber)?.ref ??
          `${kNum}.${sNum}.${params.shlokaNumber}`;
        targetRef = verseMatch;
      }
    }

    if (!targetRef) {
      throw new IncompleteSargaError(
        'Exact Shloka mode requires an individual shloka URL (for example, https://heritage.iitk.ac.in/VRAM/1.1.2) or switching to Complete Sarga mode.',
        'Provided URL does not identify a single shloka.',
        'INVALID_URL'
      );
    }

    const refParts = parseVerseRef(targetRef);
    if (!refParts) {
      throw new IncompleteSargaError(
        'Invalid shloka reference format.',
        `Unable to parse verse reference "${targetRef}".`,
        'INVALID_URL'
      );
    }

    const single = await fetchSingleExactShloka(targetRef);
    if (!single.shloka) {
      throw new IncompleteSargaError(
        `Could not extract the Sanskrit Moolam for shloka ${targetRef}.`,
        single.errorDetail ?? `Failed to retrieve Moolam for ${targetRef}.`,
        'FETCH_FAILED'
      );
    }

    const kandaInfo = getKandaById(refParts.kandaNumber);
    const shlokas = [single.shloka];
    const sourceValidation = validateExtractedSource({
      kandaNumber: refParts.kandaNumber,
      sargaNumber: refParts.sargaNumber,
      extractionMode: 'exact_shloka',
      expectedRefs: [targetRef],
      shlokas,
      verifiedByUser: false,
    });

    return {
      requestedUrl: normalizedUrl,
      resolvedUrl: single.shloka.sourceUrl,
      extractionMode: 'exact_shloka',
      sourceType: 'exact_shloka',
      kandaNumber: refParts.kandaNumber,
      kandaNameTelugu: kandaInfo.telugu,
      kandaNameEnglish: kandaInfo.english,
      sargaNumber: refParts.sargaNumber,
      sargaTitle:
        single.sargaTitle ||
        `${kandaInfo.english} — Sarga ${refParts.sargaNumber}`,
      shlokaRange: formatShlokaRange(shlokas),
      expectedVerseCount: 1,
      shlokas,
      discrepancies: [],
      sourceValidation,
      extractedAt: new Date().toISOString(),
    };
  }

  // ============================================================================
  // MODE B: COMPLETE SARGA EXTRACTION
  // ============================================================================
  let sectionId: string | undefined =
    parsedTarget?.kind === 'sarga_section' ? parsedTarget.sectionId : undefined;
  let kandaNumber: number | undefined =
    parsedTarget?.kind === 'verse' ? parsedTarget.kandaNumber : undefined;
  let sargaNumber: number | undefined =
    parsedTarget?.kind === 'verse' ? parsedTarget.sargaNumber : undefined;
  let sargaTitle = '';
  let expectedRefs: string[] = [];
  const outOfBoundaryRefs: string[] = [];
  const discrepancies: string[] = [];
  let sourceType: ExtractedSargaSource['sourceType'] = 'sarga_page';

  // If user pasted a verse URL (e.g. 1.1.1 or 1.1.2) while in Complete Sarga mode,
  // resolve the authoritative parent Sarga section from the verse API / HTML navigation!
  if (!sectionId && parsedTarget?.kind === 'verse' && parsedTarget.ref) {
    sourceType = 'single_verse_with_sarga_index';
    const seedInfo = await fetchSingleExactShloka(parsedTarget.ref);
    if (seedInfo.sargaSectionId) {
      sectionId = seedInfo.sargaSectionId;
    } else if (kandaNumber && sargaNumber) {
      sectionId = (await resolveSectionIdByKandaAndSarga(kandaNumber, sargaNumber)) ?? undefined;
    }
    if (seedInfo.sargaTitle) sargaTitle = seedInfo.sargaTitle;
    if (seedInfo.sectionVerses && seedInfo.sectionVerses.length > 0) {
      expectedRefs = seedInfo.sectionVerses;
    }
    discrepancies.push(
      `Resolved verse URL (${parsedTarget.ref}) to its parent Complete Sarga boundary (${VRAM_BASE}/VRAM/section/${sectionId ?? ''}).`
    );
  }

  // Fetch authoritative Sarga metadata & complete verse sequence from `/api/sections/{sectionId}/?lang=en`
  let resolvedUrl = sectionId
    ? `${VRAM_BASE}/VRAM/section/${sectionId}`
    : normalizedUrl;

  if (sectionId) {
    try {
      const secApi = await fetchJson<IitkSectionApiResponse>(
        `${VRAM_BASE}/api/sections/${sectionId}/?lang=en`
      );
      if (secApi.section_type === 'kanda') {
        // User supplied a Kanda section URL (e.g. /VRAM/section/754) instead of a Sarga
        const kandaNum = SECTION_ID_TO_KANDA[sectionId] ?? secApi.order ?? 1;
        const kandaInfo = getKandaById(kandaNum);
        const suggested: SargaCatalogItem[] = (secApi.children ?? [])
          .slice(0, 24)
          .map((ch) => ({
            sectionId: String(ch.id),
            url: `${VRAM_BASE}/VRAM/section/${ch.id}`,
            kandaNumber: kandaNum,
            kandaNameTelugu: kandaInfo.telugu,
            kandaNameEnglish: kandaInfo.english,
            sargaNumber: ch.order,
            title: `Sarga ${ch.order} — ${ch.title_en ?? ch.title_iast ?? ''}`,
          }));
        throw new IncompleteSargaError(
          `This URL points to the ${kandaInfo.english} index. Please select a specific Sarga from the list below.`,
          'URL is a Kanda index page.',
          'INCOMPLETE_SARGA',
          suggested
        );
      }

      const kandaPath = secApi.path?.find((p) => p.section_type === 'kanda');
      if (kandaPath?.order) kandaNumber = kandaPath.order;
      if (secApi.order) sargaNumber = secApi.order;
      if (secApi.title_en?.trim() || secApi.title_iast?.trim()) {
        sargaTitle = secApi.title_en?.trim() || secApi.title_iast?.trim() || sargaTitle;
      }

      if (Array.isArray(secApi.verses) && secApi.verses.length > 0) {
        expectedRefs = secApi.verses.map((v) => v.ref).filter(Boolean);
      }
    } catch (err) {
      if (err instanceof IncompleteSargaError) throw err;
      // Fall back to SSR HTML parsing of `/VRAM/section/{sectionId}` below
    }

    // Cross-check with SSR `<nav data-seo-nav>` HTML when needed
    if (expectedRefs.length === 0) {
      try {
        const html = await fetchText(`${VRAM_BASE}/VRAM/section/${sectionId}`);
        const $ = cheerio.load(html);
        const meta = extractSargaPageMetadataFromHtml($);
        if (meta.verseRefs.length > 0) {
          expectedRefs = meta.verseRefs;
        }
        if (!sargaTitle && meta.sargaTitle) sargaTitle = meta.sargaTitle;
        if (!sargaNumber && meta.declaredSargaNumber) {
          sargaNumber = meta.declaredSargaNumber;
        }
      } catch {
        // Proceed to crawler fallback if both API and SSR HTML fail
      }
    }
  }

  // If still root `/VRAM`, look up from Kanda/Sarga inputs or return catalog suggestions
  if (parsedTarget?.kind === 'vram_root' && expectedRefs.length === 0) {
    if (params.kandaNumber && params.sargaNumber) {
      const resolvedSecId = await resolveSectionIdByKandaAndSarga(
        params.kandaNumber,
        params.sargaNumber
      );
      if (resolvedSecId) {
        return extractRamayanaSource({
          url: `${VRAM_BASE}/VRAM/section/${resolvedSecId}`,
          extractionMode: 'complete_sarga',
          kandaNumber: params.kandaNumber,
          sargaNumber: params.sargaNumber,
        });
      }
    }
    const catalog = await fetchVramCatalog();
    throw new IncompleteSargaError(
      'This URL is the Valmiki Ramayana root page. Please enter a specific Sarga URL or pick one from Browse Sarga Index.',
      'Root VRAM page contains no single Sarga.',
      'INCOMPLETE_SARGA',
      catalog.slice(0, 24)
    );
  }

  // Infer kandaNumber & sargaNumber if still unset
  if ((!kandaNumber || !sargaNumber) && expectedRefs.length > 0) {
    const firstValid = expectedRefs
      .map((r) => parseVerseRef(r))
      .find((p) => p !== null);
    if (firstValid) {
      kandaNumber = kandaNumber ?? firstValid.kandaNumber;
      sargaNumber = sargaNumber ?? firstValid.sargaNumber;
    }
  }

  // Last-resort boundary crawl via Official Previous/Next navigation if section verses list was unavailable
  if (expectedRefs.length === 0 && kandaNumber && sargaNumber) {
    const crawled = await crawlSargaRefsViaNextNav(
      kandaNumber,
      sargaNumber,
      parsedTarget?.ref
    );
    if (crawled.length > 0) {
      expectedRefs = crawled;
    }
  }

  if (!kandaNumber || !sargaNumber || expectedRefs.length === 0) {
    throw new IncompleteSargaError(
      INCOMPLETE_SARGA_ERROR,
      'Could not verify the Kanda, Sarga, and shloka sequence from this webpage.'
    );
  }

  // Enforce strict Kanda + Sarga boundary on expectedRefs (exclude any out-of-Sarga links)
  const validBoundaryRefs: string[] = [];
  const seenExpected = new Set<string>();
  for (const ref of expectedRefs) {
    const p = parseVerseRef(ref);
    if (!p || p.kandaNumber !== kandaNumber || p.sargaNumber !== sargaNumber) {
      outOfBoundaryRefs.push(ref);
      continue;
    }
    if (!seenExpected.has(ref)) {
      seenExpected.add(ref);
      validBoundaryRefs.push(ref);
    }
  }

  if (outOfBoundaryRefs.length > 0) {
    discrepancies.push(
      `Excluded ${outOfBoundaryRefs.length} out-of-boundary verse link(s): ${outOfBoundaryRefs.join(
        ', '
      )}.`
    );
  }

  const {
    shlokas,
    discrepancies: fetchDiscrepancies,
    missingRefs,
  } = await fetchVersesDetails(validBoundaryRefs);

  discrepancies.push(...fetchDiscrepancies);

  if (shlokas.length === 0) {
    throw new IncompleteSargaError(
      INCOMPLETE_SARGA_ERROR,
      `Retrieved 0 of ${validBoundaryRefs.length} shlokas for Kanda ${kandaNumber} Sarga ${sargaNumber}.`
    );
  }

  const kandaInfo = getKandaById(kandaNumber);
  const sourceValidation = validateExtractedSource({
    kandaNumber,
    sargaNumber,
    extractionMode: 'complete_sarga',
    expectedRefs: validBoundaryRefs,
    shlokas,
    missingRefs,
    outOfBoundaryRefs,
    verifiedByUser: false,
  });

  return {
    requestedUrl: normalizedUrl,
    resolvedUrl,
    extractionMode: 'complete_sarga',
    sourceType,
    kandaNumber,
    kandaNameTelugu: kandaInfo.telugu,
    kandaNameEnglish: kandaInfo.english,
    sargaNumber,
    sargaTitle: sargaTitle || `${kandaInfo.english} — Sarga ${sargaNumber}`,
    shlokaRange: formatShlokaRange(shlokas),
    expectedVerseCount: validBoundaryRefs.length,
    shlokas,
    discrepancies,
    sourceValidation,
    extractedAt: new Date().toISOString(),
  };
}

export async function extractSargaFromUrl(
  rawUrl: string
): Promise<ExtractedSargaSource> {
  return extractRamayanaSource({ url: rawUrl });
}
