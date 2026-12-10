import type { ExtractionMode } from '../types/ramayana.ts';
import { getKandaById, parseVramUrlTarget } from './ramayanaVerification.ts';

export interface ParsedDriveFolderTarget {
  mode: 'folder_id' | 'path';
  folderId?: string;
  segments: string[];
  displayPath: string;
}

export interface ContextualFilenameInput {
  requestedUrl?: string;
  kandaNumber: number;
  kandaNameEnglish?: string;
  sargaNumber: number;
  sargaTitle?: string;
  shlokaNumber?: number | string;
  shlokaRange?: string;
  shlokaNumbers?: number[];
  extractionMode?: ExtractionMode;
  namingStyle?: 'kanda_sarga_shloka' | 'full_context';
}

export interface DriveTargetFilenames {
  baseName: string;
  srtFilename: string;
  imageFilename: string;
  mkvFilename: string;
  mp4Filename: string;
  mp3Filename: string;
  wavFilename: string;
  vttFilename: string;
  reportFilename: string;
}

/**
 * Escapes backslashes and single quotes for Google Drive v3 search queries (`q=`).
 */
export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Extracts a Google Drive folder ID if the user pasted a Drive folder URL or raw ID,
 * or splits a folder path (e.g. "My Drive/Valmiki Ramayana/Bala Kanda/Sarga 1") into segments.
 */
export function parseDriveFolderInput(
  rawInput: string,
  selectedFolderName?: string
): ParsedDriveFolderTarget {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      mode: 'path',
      segments: [],
      displayPath: 'My Drive',
    };
  }

  // Match full Google Drive folder URLs such as:
  // https://drive.google.com/drive/folders/1AbCdEfGhIjK...
  // https://drive.google.com/drive/u/1/folders/1AbCdEfGhIjK...?usp=sharing
  // Also supports optional trailing subfolders appended after the URL, e.g.:
  // https://drive.google.com/drive/folders/1AbCdEfGhIjK.../BalaKanda/Sarga 1
  const urlMatch = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{10,})(?:\?[^/\s]*)?(?:\/(.+))?$/i.exec(
    trimmed
  );
  if (urlMatch?.[1]) {
    const trailingSegments = (urlMatch[2] ?? '')
      .replace(/\?.*$/, '')
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.trim())
      .filter(Boolean);
    const rootLabel = selectedFolderName?.trim()
      ? selectedFolderName.trim()
      : `Drive Folder (${urlMatch[1].slice(0, 8)}…)`;
    return {
      mode: 'folder_id',
      folderId: urlMatch[1],
      segments: trailingSegments,
      displayPath:
        trailingSegments.length > 0
          ? `${rootLabel}/${trailingSegments.join('/')}`
          : rootLabel,
    };
  }

  // Explicit folder ID prefix e.g. "id:1AbCdEf..." (optionally with /subpath)
  const idPrefixMatch = /^id:([a-zA-Z0-9_-]{10,})(?:\/(.+))?$/i.exec(trimmed);
  if (idPrefixMatch?.[1]) {
    const trailingSegments = (idPrefixMatch[2] ?? '')
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.trim())
      .filter(Boolean);
    const rootLabel = selectedFolderName?.trim()
      ? selectedFolderName.trim()
      : `Folder (${idPrefixMatch[1].slice(0, 8)}…)`;
    return {
      mode: 'folder_id',
      folderId: idPrefixMatch[1],
      segments: trailingSegments,
      displayPath:
        trailingSegments.length > 0
          ? `${rootLabel}/${trailingSegments.join('/')}`
          : rootLabel,
    };
  }

  const rawSegments = trimmed
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean);

  // Drop optional leading "My Drive" / "MyDrive"
  if (
    rawSegments.length > 0 &&
    /^(my\s*drive|drive)$/i.test(rawSegments[0])
  ) {
    rawSegments.shift();
  }

  return {
    mode: 'path',
    segments: rawSegments,
    displayPath:
      rawSegments.length > 0 ? `My Drive/${rawSegments.join('/')}` : 'My Drive',
  };
}

export function formatSelectedDriveFolderValue(params: {
  folderId: string;
  organizeByKandaSarga: boolean;
}): string {
  const { folderId, organizeByKandaSarga } = params;
  if (folderId === 'root') {
    return organizeByKandaSarga
      ? 'INCOMING/{base_name}'
      : 'My Drive';
  }
  const baseUrl = `https://drive.google.com/drive/folders/${folderId}`;
  return organizeByKandaSarga ? `${baseUrl}/{base_name}` : baseUrl;
}

/**
 * Expands optional dynamic placeholders in the user-configured Drive folder path
 * using the active Kanda, Sarga, and Shloka context:
 *   {base_name} -> BalaKanda_Sarga_01_Shloka_03
 *   {kanda} -> BalaKanda
 *   {kanda_english} -> Bala Kanda
 *   {sarga} -> 1
 *   {sarga_padded} -> 01
 *   {shloka} -> 1 (or 1-5)
 */
export function expandDrivePathTemplate(
  rawPath: string,
  ctx: {
    baseName?: string;
    kandaNumber?: number;
    kandaNameEnglish?: string;
    sargaNumber?: number;
    shlokaRange?: string;
    shlokaNumbers?: number[];
  }
): string {
  const kanda = getKandaById(ctx.kandaNumber ?? 1);
  const sargaNum = Math.max(1, ctx.sargaNumber ?? 1);
  const shlokaNums = (ctx.shlokaNumbers ?? []).filter((n) => Number.isFinite(n) && n > 0);
  let shlokaToken = 'All';
  if (shlokaNums.length === 1) {
    shlokaToken = String(shlokaNums[0]);
  } else if (shlokaNums.length > 1) {
    shlokaToken = `${shlokaNums[0]}-${shlokaNums[shlokaNums.length - 1]}`;
  } else if (ctx.shlokaRange) {
    const m = /(\d+)\.\d+\.(\d+)(?:\s*[–-]\s*\d+\.\d+\.(\d+))?/.exec(ctx.shlokaRange);
    if (m) {
      shlokaToken = m[3] ? `${m[2]}-${m[3]}` : m[2];
    }
  }

  const fallbackBaseName = buildContextualBaseFilename({
    kandaNumber: ctx.kandaNumber ?? 1,
    kandaNameEnglish: ctx.kandaNameEnglish,
    sargaNumber: sargaNum,
    shlokaRange: ctx.shlokaRange,
    shlokaNumbers: ctx.shlokaNumbers,
  });

  return rawPath
    .replace(/\{base_name\}/gi, ctx.baseName || fallbackBaseName)
    .replace(/\{kanda\}/gi, kanda.slug)
    .replace(/\{kanda_english\}/gi, ctx.kandaNameEnglish || kanda.english)
    .replace(/\{sarga_padded\}/gi, String(sargaNum).padStart(2, '0'))
    .replace(/\{sarga\}/gi, String(sargaNum))
    .replace(/\{shloka\}/gi, shlokaToken);
}

function sanitizeAsciiContextSlug(rawTitle: string): string {
  // Keep readable ASCII words only (skip Devanagari-only headers, keep English subtitle if present)
  const stripped = rawTitle
    .replace(/^सर्गः\s*\d+\s*—\s*/i, '')
    .replace(/^Sarga\s*\d+\s*—\s*/i, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/g, '');
  return stripped;
}

/**
 * Derives clean, contextual filenames from the IIT Kanpur /VRAM/ URL and extracted metadata.
 * Example for .../VRAM/1.1.1 -> BalaKanda_Sarga_01_Shloka_01.srt & .mkv
 * Example for Sarga 1 (verses 1..20) -> BalaKanda_Sarga_01_Shlokas_01-20.srt & .mkv
 */
export function buildContextualBaseFilename(
  input: ContextualFilenameInput
): string {
  let effectiveKanda = input.kandaNumber;
  let effectiveSarga = input.sargaNumber;
  let shlokaPart = '';

  const urlTarget = input.requestedUrl
    ? parseVramUrlTarget(input.requestedUrl)
    : null;
  if (urlTarget?.kind === 'verse') {
    if (urlTarget.kandaNumber) effectiveKanda = urlTarget.kandaNumber;
    if (urlTarget.sargaNumber) effectiveSarga = urlTarget.sargaNumber;
    if (urlTarget.shlokaNumber) {
      shlokaPart = `Shloka_${String(urlTarget.shlokaNumber).padStart(2, '0')}`;
    }
  }

  const nums = (input.shlokaNumbers ?? [])
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);

  if (!shlokaPart && nums.length === 1) {
    shlokaPart = `Shloka_${String(nums[0]).padStart(2, '0')}`;
  } else if (!shlokaPart && nums.length > 1) {
    shlokaPart = `Shlokas_${String(nums[0]).padStart(2, '0')}-${String(
      nums[nums.length - 1]
    ).padStart(2, '0')}`;
  } else if (!shlokaPart && input.shlokaRange) {
    const m = /\d+\.\d+\.(\d+)(?:\s*[–-]\s*\d+\.\d+\.(\d+))?/.exec(
      input.shlokaRange
    );
    if (m?.[1] && m?.[2] && m[1] !== m[2]) {
      shlokaPart = `Shlokas_${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    } else if (m?.[1]) {
      shlokaPart = `Shloka_${m[1].padStart(2, '0')}`;
    }
  }

  // Always include Shloka number in folder and filenames (fallback to manual shlokaNumber or Shloka_01)
  if (!shlokaPart) {
    const fallbackShloka = Number.parseInt(String(input.shlokaNumber ?? ''), 10);
    const resolvedShloka =
      Number.isFinite(fallbackShloka) && fallbackShloka > 0 ? fallbackShloka : 1;
    shlokaPart = `Shloka_${String(resolvedShloka).padStart(2, '0')}`;
  }

  const kanda = getKandaById(effectiveKanda);
  const sargaPart = `Sarga_${String(Math.max(1, effectiveSarga)).padStart(2, '0')}`;
  const parts = [kanda.slug, sargaPart, shlokaPart];

  if (input.namingStyle === 'full_context' && input.sargaTitle) {
    const slug = sanitizeAsciiContextSlug(input.sargaTitle);
    if (slug.length >= 3) {
      parts.push(slug);
    }
  }

  return parts.join('_');
}

export function buildDriveTargetFilenames(
  input: ContextualFilenameInput
): DriveTargetFilenames {
  const baseName = buildContextualBaseFilename(input);
  return {
    baseName,
    srtFilename: `${baseName}.srt`,
    imageFilename: `${baseName}.png`,
    mkvFilename: `${baseName}.mkv`,
    mp4Filename: `${baseName}.mp4`,
    mp3Filename: `${baseName}.mp3`,
    wavFilename: `${baseName}.wav`,
    vttFilename: `${baseName}.vtt`,
    reportFilename: `${baseName}_Alignment_Report.json`,
  };
}
