import type { InputFileMeta, InputFileRole, InputValidationResult } from './types';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const AUDIO_EXTENSIONS = ['.mp3', '.wav'];
const SRT_EXTENSIONS = ['.srt'];

export function classifyInputFileRole(filename: string, mimeType = ''): InputFileRole {
  const lower = filename.toLowerCase().trim();
  const mime = mimeType.toLowerCase().trim();

  if (
    IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext)) ||
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp'
  ) {
    return 'image';
  }

  if (
    AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext)) ||
    mime === 'audio/mpeg' ||
    mime === 'audio/mp3' ||
    mime === 'audio/wav' ||
    mime === 'audio/x-wav' ||
    mime === 'audio/wave'
  ) {
    return 'audio';
  }

  if (SRT_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return 'srt';
  }

  return 'unsupported';
}

export function validateInputFileSet(
  files: InputFileMeta[],
  options?: { allowExternalImage?: boolean }
): InputValidationResult {
  const images = files.filter((f) => f.role === 'image');
  const audios = files.filter((f) => f.role === 'audio');
  const srts = files.filter((f) => f.role === 'srt');
  const unsupportedFiles = files.filter((f) => f.role === 'unsupported');

  const errors: string[] = [];
  const warnings: string[] = [];

  if (images.length === 0 && !options?.allowExternalImage) {
    errors.push('Missing image file: upload matching image in IMAGES/<Kanda>/Sarga X/ or inside this folder.');
  } else if (images.length > 1) {
    errors.push(
      `Multiple image files detected (${images.map((i) => i.name).join(', ')}). Exactly 1 image is allowed—refusing to silently pick one.`
    );
  }

  if (audios.length === 0) {
    errors.push('Missing main audio file: exactly 1 MP3 or WAV audio file is required.');
  } else if (audios.length > 1) {
    errors.push(
      `Multiple audio files detected (${audios.map((a) => a.name).join(', ')}). Exactly 1 audio file is allowed—refusing to silently pick one.`
    );
  }

  if (srts.length === 0) {
    errors.push('Missing subtitle file: exactly 1 SRT file is required.');
  } else if (srts.length > 1) {
    errors.push(
      `Multiple SRT subtitle files detected (${srts.map((s) => s.name).join(', ')}). Exactly 1 SRT file is allowed—refusing to silently pick one.`
    );
  }

  if (unsupportedFiles.length > 0) {
    errors.push(
      `Unsupported or unexpected file(s) in input folder: ${unsupportedFiles
        .map((u) => u.name)
        .join(', ')}. Remove unrelated files before processing.`
    );
  }

  const imageFile = images.length === 1 ? images[0] : null;
  const audioFile = audios.length === 1 ? audios[0] : null;
  const srtFile = srts.length === 1 ? srts[0] : null;

  if (imageFile && imageFile.size <= 0) {
    errors.push(`Image file "${imageFile.name}" is empty (0 bytes).`);
  }
  if (audioFile && audioFile.size <= 0) {
    errors.push(`Audio file "${audioFile.name}" is empty (0 bytes).`);
  }
  if (srtFile && srtFile.size <= 0) {
    errors.push(`Subtitle file "${srtFile.name}" is empty (0 bytes).`);
  }

  const hasRequiredImage = Boolean(imageFile) || Boolean(options?.allowExternalImage);
  const valid = errors.length === 0 && hasRequiredImage && Boolean(audioFile && srtFile);
  const fingerprintParts = [audioFile?.id, srtFile?.id, imageFile?.id].filter(Boolean) as string[];
  const fingerprint = valid && audioFile && srtFile ? fingerprintParts.sort().join('::') : null;

  return {
    valid,
    errors,
    warnings,
    imageFile,
    audioFile,
    srtFile,
    unsupportedFiles,
    fingerprint,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
