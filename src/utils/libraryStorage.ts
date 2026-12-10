import type {
  AudioSettings,
  BookmarkedShlokaRecord,
  CompleteAudioResult,
  DriveAutomationSettings,
  SavedScriptRecord,
} from '../types/ramayana';

const SCRIPTS_KEY = 'ramayana_studio_script_history_v1';
const BOOKMARKS_KEY = 'ramayana_studio_bookmarked_shlokas_v1';
const AUDIO_LIBRARY_KEY = 'ramayana_studio_audio_library_v1';
const SETTINGS_KEY = 'ramayana_studio_audio_settings_v1';
const DRIVE_SETTINGS_KEY = 'ramayana_studio_drive_automation_v1';

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  voiceName: 'Kore',
  ttsModel: 'gemini-3.8-flash-lite-tts',
  speakingRate: 1.0,
  quality: 'high',
};

export const DEFAULT_DRIVE_SETTINGS: DriveAutomationSettings = {
  folderPath: 'INCOMING/{base_name}',
  autoRunOnUrlChange: false,
  autoUploadAfterAudio: true,
  namingStyle: 'kanda_sarga_shloka',
  conflictBehavior: 'overwrite',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadDriveSettings(): DriveAutomationSettings {
  const stored = readJson<Partial<DriveAutomationSettings>>(DRIVE_SETTINGS_KEY, {});
  const conflictBehavior =
    stored.conflictBehavior === 'keep_both' || stored.conflictBehavior === 'ask'
      ? stored.conflictBehavior
      : 'overwrite';
  const rawFolderPath =
    typeof stored.folderPath === 'string' && stored.folderPath.trim()
      ? stored.folderPath.trim()
      : DEFAULT_DRIVE_SETTINGS.folderPath;

  // Migrate old nested Sarga folder templates to flat per-episode folder naming for Stage 2 INCOMING/
  const migratedFolderPath =
    rawFolderPath === 'Valmiki Ramayana/{kanda}/Sarga {sarga}'
      ? 'INCOMING/{base_name}'
      : rawFolderPath.replace(/\/\{kanda\}\/Sarga \{sarga\}\s*$/i, '/{base_name}');

  return {
    folderPath: migratedFolderPath,
    selectedFolderName:
      typeof stored.selectedFolderName === 'string' && stored.selectedFolderName.trim()
        ? stored.selectedFolderName.trim()
        : undefined,
    autoRunOnUrlChange:
      typeof stored.autoRunOnUrlChange === 'boolean'
        ? stored.autoRunOnUrlChange
        : DEFAULT_DRIVE_SETTINGS.autoRunOnUrlChange,
    autoUploadAfterAudio:
      typeof stored.autoUploadAfterAudio === 'boolean'
        ? stored.autoUploadAfterAudio
        : DEFAULT_DRIVE_SETTINGS.autoUploadAfterAudio,
    namingStyle:
      stored.namingStyle === 'full_context' ? 'full_context' : 'kanda_sarga_shloka',
    conflictBehavior,
  };
}

export function saveDriveSettings(settings: DriveAutomationSettings): void {
  writeJson(DRIVE_SETTINGS_KEY, settings);
}

export function loadAudioSettings(): AudioSettings {
  const stored = readJson<Partial<AudioSettings>>(SETTINGS_KEY, {});
  return {
    voiceName: stored.voiceName ?? DEFAULT_AUDIO_SETTINGS.voiceName,
    ttsModel: stored.ttsModel ?? DEFAULT_AUDIO_SETTINGS.ttsModel,
    speakingRate:
      typeof stored.speakingRate === 'number' &&
      stored.speakingRate >= 0.85 &&
      stored.speakingRate <= 1.15
        ? stored.speakingRate
        : DEFAULT_AUDIO_SETTINGS.speakingRate,
    quality: stored.quality ?? DEFAULT_AUDIO_SETTINGS.quality,
  };
}

export function saveAudioSettings(settings: AudioSettings): void {
  writeJson(SETTINGS_KEY, settings);
}

export function loadScriptHistory(): SavedScriptRecord[] {
  return readJson<SavedScriptRecord[]>(SCRIPTS_KEY, []);
}

export function upsertScriptHistory(record: SavedScriptRecord): SavedScriptRecord[] {
  const existing = loadScriptHistory();
  const filtered = existing.filter((item) => item.id !== record.id);
  const next = [record, ...filtered].slice(0, 40);
  writeJson(SCRIPTS_KEY, next);
  return next;
}

export function deleteScriptHistoryItem(id: string): SavedScriptRecord[] {
  const next = loadScriptHistory().filter((item) => item.id !== id);
  writeJson(SCRIPTS_KEY, next);
  return next;
}

export function loadBookmarkedShlokas(): BookmarkedShlokaRecord[] {
  return readJson<BookmarkedShlokaRecord[]>(BOOKMARKS_KEY, []);
}

export function toggleBookmarkedShloka(
  record: BookmarkedShlokaRecord
): { items: BookmarkedShlokaRecord[]; bookmarked: boolean } {
  const existing = loadBookmarkedShlokas();
  const exists = existing.some((item) => item.ref === record.ref);
  const next = exists
    ? existing.filter((item) => item.ref !== record.ref)
    : [record, ...existing];
  writeJson(BOOKMARKS_KEY, next);
  return { items: next, bookmarked: !exists };
}

export function updateBookmarkNote(
  ref: string,
  note: string
): BookmarkedShlokaRecord[] {
  const next = loadBookmarkedShloka().map((item) =>
    item.ref === ref ? { ...item, note } : item
  );
  writeJson(BOOKMARKS_KEY, next);
  return next;
}

function loadBookmarkedShloka(): BookmarkedShlokaRecord[] {
  return loadBookmarkedShlokas();
}

export function removeBookmarkedShloka(ref: string): BookmarkedShlokaRecord[] {
  const next = loadBookmarkedShlokas().filter((item) => item.ref !== ref);
  writeJson(BOOKMARKS_KEY, next);
  return next;
}

export function loadAudioLibrary(): CompleteAudioResult[] {
  return readJson<CompleteAudioResult[]>(AUDIO_LIBRARY_KEY, []);
}

export function addAudioLibraryItem(item: CompleteAudioResult): CompleteAudioResult[] {
  const existing = loadAudioLibrary().filter((a) => a.audioId !== item.audioId);
  const next = [item, ...existing].slice(0, 30);
  writeJson(AUDIO_LIBRARY_KEY, next);
  return next;
}

export function deleteAudioLibraryItem(audioId: string): CompleteAudioResult[] {
  const next = loadAudioLibrary().filter((a) => a.audioId !== audioId);
  writeJson(AUDIO_LIBRARY_KEY, next);
  return next;
}
