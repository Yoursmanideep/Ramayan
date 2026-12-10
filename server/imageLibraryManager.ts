import fs from 'node:fs/promises';
import path from 'node:path';
import {
  findOrCreateDriveSubfolder,
  listDriveFolderChildren,
  uploadFileToDriveResumable,
  type DriveFileItem,
} from './driveClient';
import { getStudioConfig, saveStudioConfig } from './db';
import { classifyInputFileRole } from '../src/shared/inputValidator';
import type { DriveItemRef, InputFileMeta, StudioConfig } from '../src/shared/types';
import { KANDA_OPTIONS } from '../src/utils/ramayanaVerification';

const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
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

// Authoritative fallback Sarga counts per Kanda in Valmiki Ramayana if IITK is temporarily unreachable
const CANONICAL_SARGA_COUNTS: Record<number, number> = {
  1: 77,
  2: 119,
  3: 75,
  4: 67,
  5: 68,
  6: 128,
  7: 111,
};

export interface KandaSargaBlueprint {
  kandaNumber: number;
  folderName: string;
  englishName: string;
  sargaCount: number;
  sargas: Array<{ sargaNumber: number; title?: string; verseCount?: number }>;
  source: 'iitk_live' | 'canonical_fallback';
}

export interface ImageFolderSyncStatus {
  running: boolean;
  totalKandas: number;
  completedKandas: number;
  totalSargas: number;
  completedSargas: number;
  currentPath: string;
  imagesFolderId: string | null;
  imagesFolderUrl: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

const syncStatus: ImageFolderSyncStatus = {
  running: false,
  totalKandas: 7,
  completedKandas: 0,
  totalSargas: 645,
  completedSargas: 0,
  currentPath: '',
  imagesFolderId: null,
  imagesFolderUrl: null,
  error: null,
  startedAt: null,
  completedAt: null,
};

export function getImageFolderSyncStatus(): ImageFolderSyncStatus {
  return { ...syncStatus };
}

function getKandaFolderAliases(kandaNumber: number): string[] {
  const k = KANDA_OPTIONS.find((item) => item.id === kandaNumber) ?? KANDA_OPTIONS[0];
  const compact = k.slug.toLowerCase();
  const spaced = k.english.toLowerCase();
  return [
    compact,
    spaced,
    `${kandaNumber}_${compact}`,
    `${kandaNumber}_${spaced}`,
    `${kandaNumber}. ${compact}`,
    `${kandaNumber}. ${spaced}`,
    `${kandaNumber}-${compact}`,
  ];
}

function normalizeFolderKey(name: string): string {
  return name.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

function matchKandaFolder(items: DriveFileItem[], kandaNumber: number): DriveFileItem | undefined {
  const folders = items.filter((i) => i.mimeType === DRIVE_FOLDER_MIME);
  const aliases = getKandaFolderAliases(kandaNumber).map(normalizeFolderKey);
  for (const alias of aliases) {
    const exact = folders.find((f) => normalizeFolderKey(f.name) === alias);
    if (exact) return exact;
  }
  const slug = (KANDA_OPTIONS.find((k) => k.id === kandaNumber)?.slug || '').toLowerCase();
  return folders.find((f) => normalizeFolderKey(f.name).replace(/\s+/g, '').includes(slug));
}

function matchSargaFolder(items: DriveFileItem[], sargaNumber: number): DriveFileItem | undefined {
  const folders = items.filter((i) => i.mimeType === DRIVE_FOLDER_MIME);
  const padded = String(sargaNumber).padStart(2, '0');
  const candidates = new Set([
    `sarga ${sargaNumber}`,
    `sarga ${padded}`,
    `sarga_${sargaNumber}`,
    `sarga_${padded}`,
    String(sargaNumber),
    padded,
  ]);
  for (const f of folders) {
    const rawLower = f.name.trim().toLowerCase();
    const norm = normalizeFolderKey(f.name);
    if (candidates.has(rawLower) || candidates.has(norm)) {
      return f;
    }
    const m = rawLower.match(/^sarga[\s_-]*0*(\d+)$/);
    if (m && Number(m[1]) === sargaNumber) {
      return f;
    }
  }
  return undefined;
}

export async function fetchIitkKandaSargaStructure(): Promise<KandaSargaBlueprint[]> {
  const results: KandaSargaBlueprint[] = [];

  for (const kanda of KANDA_OPTIONS) {
    const secId = KANDA_SECTION_IDS[kanda.id];
    let sargas: KandaSargaBlueprint['sargas'] = [];
    let source: KandaSargaBlueprint['source'] = 'canonical_fallback';

    if (secId) {
      try {
        const res = await fetch(`${VRAM_BASE}/api/sections/${secId}/?lang=en`, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'ValmikiRamayanaTeluguStudio/2.0',
          },
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            children?: Array<{
              order?: number;
              title_en?: string;
              title_iast?: string;
              verse_count?: number;
            }>;
          };
          if (Array.isArray(data.children) && data.children.length > 0) {
            sargas = data.children
              .filter((c) => typeof c.order === 'number' && c.order > 0)
              .map((c) => ({
                sargaNumber: Number(c.order),
                title: c.title_en || c.title_iast || undefined,
                verseCount: typeof c.verse_count === 'number' ? c.verse_count : undefined,
              }))
              .sort((a, b) => a.sargaNumber - b.sargaNumber);
            source = 'iitk_live';
          }
        }
      } catch {
        // Use canonical fallback below
      }
    }

    if (sargas.length === 0) {
      const count = CANONICAL_SARGA_COUNTS[kanda.id] ?? 64;
      sargas = Array.from({ length: count }, (_, idx) => ({
        sargaNumber: idx + 1,
      }));
    }

    results.push({
      kandaNumber: kanda.id,
      folderName: kanda.slug,
      englishName: kanda.english,
      sargaCount: sargas.length,
      sargas,
      source,
    });
  }

  return results;
}

export async function ensureImagesRootFolder(
  accessToken: string,
  configOverride?: StudioConfig
): Promise<DriveItemRef> {
  const config = configOverride ?? getStudioConfig();
  if (config.driveFolders.imagesFolder?.id) {
    return config.driveFolders.imagesFolder;
  }
  const mainFolder = config.driveFolders.mainFolder;
  if (!mainFolder?.id) {
    throw new Error('VIDEO_AUTOMATION main Drive folder is not mapped yet.');
  }
  const created = await findOrCreateDriveSubfolder(accessToken, mainFolder.id, 'IMAGES');
  const ref: DriveItemRef = {
    id: created.id,
    name: created.name,
    mimeType: created.mimeType,
    webViewLink: created.webViewLink,
  };
  saveStudioConfig({
    ...config,
    driveFolders: {
      ...config.driveFolders,
      imagesFolder: ref,
    },
  });
  return ref;
}

async function ensureDriveSubfolderFlex(
  accessToken: string,
  parentId: string,
  preferredName: string,
  matcher: (children: DriveFileItem[]) => DriveFileItem | undefined
): Promise<DriveFileItem> {
  const children = await listDriveFolderChildren(accessToken, parentId);
  const existing = matcher(children);
  if (existing) return existing;
  return await findOrCreateDriveSubfolder(accessToken, parentId, preferredName);
}

export async function ensureSingleKandaSargaFolder(
  accessToken: string,
  kandaNumber: number,
  sargaNumber: number,
  configOverride?: StudioConfig
): Promise<{
  imagesRoot: DriveItemRef;
  kandaFolder: DriveFileItem;
  sargaFolder: DriveFileItem;
  folderPathLabel: string;
}> {
  const kanda = KANDA_OPTIONS.find((k) => k.id === kandaNumber) ?? KANDA_OPTIONS[0];
  const imagesRoot = await ensureImagesRootFolder(accessToken, configOverride);

  const kandaFolder = await ensureDriveSubfolderFlex(
    accessToken,
    imagesRoot.id,
    kanda.slug,
    (children) => matchKandaFolder(children, kanda.id)
  );

  const sargaName = `Sarga ${sargaNumber}`;
  const sargaFolder = await ensureDriveSubfolderFlex(
    accessToken,
    kandaFolder.id,
    sargaName,
    (children) => matchSargaFolder(children, sargaNumber)
  );

  return {
    imagesRoot,
    kandaFolder,
    sargaFolder,
    folderPathLabel: `IMAGES/${kandaFolder.name}/${sargaFolder.name}`,
  };
}

export async function startSyncAllKandaSargaFolders(
  accessToken: string,
  onlyKandaNumber?: number
): Promise<ImageFolderSyncStatus> {
  if (syncStatus.running) {
    return getImageFolderSyncStatus();
  }

  syncStatus.running = true;
  syncStatus.error = null;
  syncStatus.completedKandas = 0;
  syncStatus.completedSargas = 0;
  syncStatus.startedAt = new Date().toISOString();
  syncStatus.completedAt = null;
  syncStatus.currentPath = 'Fetching Kanda & Sarga counts from IIT Kanpur VRAM...';

  void (async () => {
    try {
      const blueprints = await fetchIitkKandaSargaStructure();
      const targetList = onlyKandaNumber
        ? blueprints.filter((b) => b.kandaNumber === onlyKandaNumber)
        : blueprints;

      syncStatus.totalKandas = targetList.length;
      syncStatus.totalSargas = targetList.reduce((acc, b) => acc + b.sargaCount, 0);

      const imagesRoot = await ensureImagesRootFolder(accessToken);
      syncStatus.imagesFolderId = imagesRoot.id;
      syncStatus.imagesFolderUrl = imagesRoot.webViewLink || null;

      const rootChildren = await listDriveFolderChildren(accessToken, imagesRoot.id);

      for (const kandaPlan of targetList) {
        syncStatus.currentPath = `IMAGES/${kandaPlan.folderName}/`;
        let kandaFolder = matchKandaFolder(rootChildren, kandaPlan.kandaNumber);
        if (!kandaFolder) {
          kandaFolder = await findOrCreateDriveSubfolder(accessToken, imagesRoot.id, kandaPlan.folderName);
        }

        const existingSargas = await listDriveFolderChildren(accessToken, kandaFolder.id);
        for (const sarga of kandaPlan.sargas) {
          const sargaName = `Sarga ${sarga.sargaNumber}`;
          syncStatus.currentPath = `IMAGES/${kandaFolder.name}/${sargaName}/`;
          const found = matchSargaFolder(existingSargas, sarga.sargaNumber);
          if (!found) {
            await findOrCreateDriveSubfolder(accessToken, kandaFolder.id, sargaName);
          }
          syncStatus.completedSargas += 1;
        }
        syncStatus.completedKandas += 1;
      }

      syncStatus.currentPath = `Done — synced ${syncStatus.completedSargas} Sarga folders across ${syncStatus.completedKandas} Kanda(s).`;
      syncStatus.completedAt = new Date().toISOString();
    } catch (err) {
      syncStatus.error = err instanceof Error ? err.message : 'Failed to create Kanda/Sarga image folders.';
    } finally {
      syncStatus.running = false;
    }
  })();

  return getImageFolderSyncStatus();
}

export function parseKandaSargaShlokaFromNames(
  folderName: string,
  extraFileNames: string[] = []
): { kanda: number; sarga: number; shloka: number } | null {
  const candidates = [folderName, ...extraFileNames].filter(Boolean);

  for (const raw of candidates) {
    const clean = raw.trim();

    // 1) Look for explicit dotted ref e.g. 1.1.4 or 3_7_24
    const refMatch = clean.match(/(?:^|[^\d])([1-7])[._-](\d{1,3})[._-](\d{1,4})(?!\d)/);
    if (refMatch) {
      return {
        kanda: Number(refMatch[1]),
        sarga: Number(refMatch[2]),
        shloka: Number(refMatch[3]),
      };
    }

    // 2) Match contextual folder/filename e.g. BalaKanda_Sarga_01_Shloka_04 or AranyaKanda_Sarga_7_Sloka_24
    let detectedKanda: number | null = null;
    const normLower = clean.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    for (const k of KANDA_OPTIONS) {
      if (
        normLower.includes(k.slug.toLowerCase()) ||
        normLower.includes(k.english.toLowerCase())
      ) {
        detectedKanda = k.id;
        break;
      }
    }
    if (!detectedKanda) {
      const kNum = clean.match(/kanda[\s._-]*0*([1-7])/i);
      if (kNum) detectedKanda = Number(kNum[1]);
    }

    const sMatch = clean.match(/sarga[\s._-]*0*(\d{1,3})/i);
    const shMatch = clean.match(/(?:shloka|sloka|verse)[\s._-]*0*(\d{1,4})/i);

    if (detectedKanda && sMatch && shMatch) {
      return {
        kanda: detectedKanda,
        sarga: Number(sMatch[1]),
        shloka: Number(shMatch[1]),
      };
    }
  }

  return null;
}

export function matchShlokaImageFile(
  files: DriveFileItem[],
  shlokaNumber: number
): DriveFileItem | null {
  const imageFiles = files.filter(
    (f) => f.mimeType !== DRIVE_FOLDER_MIME && classifyInputFileRole(f.name, f.mimeType) === 'image'
  );
  if (imageFiles.length === 0) return null;

  const target = Math.max(1, Math.floor(shlokaNumber));

  // Priority 1: Explicit shloka/sloka/verse label with exact integer (e.g. "shloka 4.png", "sloka_04.jpg", "BalaKanda_Sarga_01_Shloka_04.png")
  const explicitRegex = new RegExp(`(?:shloka|sloka|verse|v)[\\s._-]*0*${target}(?!\\d)`, 'i');
  const p1 = imageFiles.find((f) => explicitRegex.test(path.parse(f.name).name));
  if (p1) return p1;

  // Priority 2: Pure number filename (e.g. "4.png", "04.jpg", "004.webp")
  const p2 = imageFiles.find((f) => {
    const stem = path.parse(f.name).name.trim();
    return /^\d+$/.test(stem) && Number(stem) === target;
  });
  if (p2) return p2;

  // Priority 2.5: Leading number with duplicate suffix or note (e.g. "4 (1).jpg", "04_scene.png")
  const p25 = imageFiles.find((f) => {
    const stem = path.parse(f.name).name.trim();
    const m = stem.match(/^0*(\d+)(?:\D|$)/);
    return Boolean(m) && Number(m![1]) === target;
  });
  if (p25) return p25;

  // Priority 3: Dotted triple ref (e.g. "1.1.4.png" or "3.7.24_thumb.jpg")
  const tripleRegex = new RegExp(`\\b[1-7][._-]\\d{1,3}[._-]0*${target}(?!\\d)`);
  const p3 = imageFiles.find((f) => tripleRegex.test(path.parse(f.name).name));
  if (p3) return p3;

  // Priority 4: Strip Kanda/Sarga header tokens and "(1)" copy suffixes, then match standalone number
  const p4 = imageFiles.find((f) => {
    const stripped = path
      .parse(f.name)
      .name.replace(/sarga[\s._-]*\d+/gi, ' ')
      .replace(/kanda[\s._-]*\d+/gi, ' ')
      .replace(/\(\s*\d+\s*\)$/g, ' ');
    const numMatch = stripped.match(/(?<!\d)0*(\d+)(?!\d)/g);
    if (!numMatch) return false;
    return numMatch.some((n) => Number(n) === target);
  });
  return p4 ?? null;
}

async function lookupInRootParent(
  accessToken: string,
  parentRootId: string,
  rootLabel: string,
  kandaNumber: number,
  sargaNumber: number,
  shlokaNumber: number
): Promise<{
  imageMeta: InputFileMeta | null;
  folderPathLabel: string;
  sargaFolderId: string | null;
  sargaFolderUrl: string | null;
}> {
  const kanda = KANDA_OPTIONS.find((k) => k.id === kandaNumber) ?? KANDA_OPTIONS[0];
  const rootChildren = await listDriveFolderChildren(accessToken, parentRootId);
  const kandaFolder = matchKandaFolder(rootChildren, kandaNumber);
  if (!kandaFolder) {
    return {
      imageMeta: null,
      folderPathLabel: `${rootLabel}/${kanda.slug}/Sarga ${sargaNumber}`,
      sargaFolderId: null,
      sargaFolderUrl: null,
    };
  }

  const kandaChildren = await listDriveFolderChildren(accessToken, kandaFolder.id);
  const sargaFolder = matchSargaFolder(kandaChildren, sargaNumber);
  if (!sargaFolder) {
    return {
      imageMeta: null,
      folderPathLabel: `${rootLabel}/${kandaFolder.name}/Sarga ${sargaNumber}`,
      sargaFolderId: null,
      sargaFolderUrl: kandaFolder.webViewLink || null,
    };
  }

  const sargaFiles = await listDriveFolderChildren(accessToken, sargaFolder.id);
  const matched = matchShlokaImageFile(sargaFiles, shlokaNumber);
  return {
    imageMeta: matched
      ? {
          id: matched.id,
          name: matched.name,
          mimeType: matched.mimeType,
          size: matched.size,
          modifiedTime: matched.modifiedTime,
          role: 'image',
          webViewLink: matched.webViewLink,
        }
      : null,
    folderPathLabel: `${rootLabel}/${kandaFolder.name}/${sargaFolder.name}`,
    sargaFolderId: sargaFolder.id,
    sargaFolderUrl: sargaFolder.webViewLink || null,
  };
}

export async function ensureImagesPopulatedIfEmpty(
  accessToken: string,
  configOverride?: StudioConfig
): Promise<boolean> {
  const config = configOverride ?? getStudioConfig();
  if (!config.driveFolders.mainFolder?.id && !config.driveFolders.imagesFolder?.id) {
    return false;
  }
  const imagesRoot = await ensureImagesRootFolder(accessToken, config);
  const children = await listDriveFolderChildren(accessToken, imagesRoot.id);
  const kandaFolders = children.filter((c) => c.mimeType === DRIVE_FOLDER_MIME);
  if (kandaFolders.length === 0 && !syncStatus.running) {
    await startSyncAllKandaSargaFolders(accessToken);
    return true;
  }
  return false;
}

export async function findImageInKandaSarga(
  accessToken: string,
  config: StudioConfig,
  kandaNumber: number,
  sargaNumber: number,
  shlokaNumber: number
): Promise<{
  imageMeta: InputFileMeta | null;
  folderPathLabel: string;
  sargaFolderId: string | null;
  sargaFolderUrl: string | null;
}> {
  const kanda = KANDA_OPTIONS.find((k) => k.id === kandaNumber) ?? KANDA_OPTIONS[0];
  let imagesRootId = config.driveFolders.imagesFolder?.id ?? null;

  if (!imagesRootId && config.driveFolders.mainFolder?.id) {
    try {
      const ref = await ensureImagesRootFolder(accessToken, config);
      imagesRootId = ref.id;
    } catch {
      imagesRootId = null;
    }
  }

  if (!imagesRootId) {
    return {
      imageMeta: null,
      folderPathLabel: `IMAGES/${kanda.slug}/Sarga ${sargaNumber}`,
      sargaFolderId: null,
      sargaFolderUrl: null,
    };
  }

  const primary = await lookupInRootParent(
    accessToken,
    imagesRootId,
    'IMAGES',
    kandaNumber,
    sargaNumber,
    shlokaNumber
  );
  if (primary.imageMeta) {
    return primary;
  }

  // Fallback check directly inside VIDEO_AUTOMATION/<Kanda>/<Sarga>/ if user uploaded Kanda folders there
  if (config.driveFolders.mainFolder?.id) {
    const alt = await lookupInRootParent(
      accessToken,
      config.driveFolders.mainFolder.id,
      config.driveFolders.mainFolder.name || 'VIDEO_AUTOMATION',
      kandaNumber,
      sargaNumber,
      shlokaNumber
    );
    if (alt.imageMeta) {
      return alt;
    }
  }

  return primary;
}

export async function uploadShlokaImageToLibrary(params: {
  accessToken: string;
  kandaNumber: number;
  sargaNumber: number;
  shlokaNumber: number;
  imageDataUrl: string;
  imageMimeType?: string;
}): Promise<{
  uploadedName: string;
  fileId: string;
  webViewLink: string;
  folderPathLabel: string;
  sargaFolderUrl: string | null;
}> {
  const { accessToken, kandaNumber, sargaNumber, shlokaNumber, imageDataUrl, imageMimeType } = params;
  if (!imageDataUrl || !imageDataUrl.includes(',')) {
    throw new Error('Select a valid PNG, JPG, or WEBP image file first.');
  }

  const ensured = await ensureSingleKandaSargaFolder(accessToken, kandaNumber, sargaNumber);
  const mime =
    imageMimeType ||
    imageDataUrl.match(/^data:([^;]+);base64,/i)?.[1] ||
    'image/png';
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? '.jpg' : mime.includes('webp') ? '.webp' : '.png';
  const fileName = `shloka_${shlokaNumber}${ext}`;
  const base64Data = imageDataUrl.slice(imageDataUrl.indexOf(',') + 1);

  const tmpDir = path.resolve(process.cwd(), 'data', 'audio_studio_tmp', 'img_lib_upload', `${Date.now()}`);
  await fs.mkdir(tmpDir, { recursive: true });
  try {
    const tmpFile = path.join(tmpDir, fileName);
    await fs.writeFile(tmpFile, Buffer.from(base64Data, 'base64'));
    const uploaded = await uploadFileToDriveResumable(
      accessToken,
      ensured.sargaFolder.id,
      tmpFile,
      fileName,
      mime
    );
    return {
      uploadedName: fileName,
      fileId: uploaded.id,
      webViewLink: uploaded.webViewLink || '',
      folderPathLabel: ensured.folderPathLabel,
      sargaFolderUrl: ensured.sargaFolder.webViewLink || null,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
