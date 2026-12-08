import type { SrtCue, SrtValidationResult } from './types';

const SRT_TIMESTAMP_REGEX = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/;

export function parseSrtTimestampToMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match = SRT_TIMESTAMP_REGEX.exec(trimmed);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4]);

  if (minutes > 59 || seconds > 59) return null;
  return ((hours * 3600 + minutes * 60 + seconds) * 1000) + millis;
}

export function parseAndValidateSrt(
  rawText: string,
  mainAudioDurationSec?: number
): SrtValidationResult {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = normalized.trim();

  if (!trimmed) {
    return {
      valid: false,
      cues: [],
      errors: ['SRT file is empty. Please provide a valid subtitle file with timestamped cues.'],
      warnings: [],
      totalDurationSec: 0,
      rawText,
    };
  }

  const blocks = trimmed.split(/\n{2,}/);
  const cues: SrtCue[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let prevStartMs = -1;

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((line) => line.trimEnd());
    if (lines.length < 3) {
      errors.push(`Cue block #${i + 1} is malformed (expected index, timestamp range, and subtitle text).`);
      continue;
    }

    const indexLine = lines[0].trim();
    const indexVal = Number(indexLine);
    if (!Number.isInteger(indexVal) || indexVal < 1) {
      errors.push(`Cue block #${i + 1} has invalid sequence index "${indexLine}".`);
      continue;
    }

    const timeParts = lines[1].split('-->');
    if (timeParts.length !== 2) {
      errors.push(`Cue #${indexVal} has invalid timestamp separator (expected "HH:MM:SS,mmm --> HH:MM:SS,mmm").`);
      continue;
    }

    const startTimecode = timeParts[0].trim();
    const endTimecode = timeParts[1].trim().split(/\s+/)[0];
    const startMs = parseSrtTimestampToMs(startTimecode);
    const endMs = parseSrtTimestampToMs(endTimecode);

    if (startMs === null || endMs === null) {
      errors.push(`Cue #${indexVal} has malformed timestamp "${lines[1].trim()}".`);
      continue;
    }

    if (endMs <= startMs) {
      errors.push(`Cue #${indexVal} ends (${endTimecode}) before or at its start time (${startTimecode}).`);
      continue;
    }

    if (startMs < prevStartMs) {
      warnings.push(`Cue #${indexVal} starts earlier than the preceding cue (${startTimecode}).`);
    }
    prevStartMs = startMs;

    const text = lines.slice(2).join('\n').trim();
    if (!text) {
      errors.push(`Cue #${indexVal} has empty subtitle text.`);
      continue;
    }

    cues.push({
      index: indexVal,
      startMs,
      endMs,
      startTimecode,
      endTimecode,
      text,
    });
  }

  const maxEndMs = cues.reduce((max, c) => Math.max(max, c.endMs), 0);
  const totalDurationSec = Number((maxEndMs / 1000).toFixed(3));

  if (
    typeof mainAudioDurationSec === 'number' &&
    mainAudioDurationSec > 0 &&
    totalDurationSec > mainAudioDurationSec + 0.5
  ) {
    warnings.push(
      `Subtitle timestamps extend to ${totalDurationSec.toFixed(1)}s, exceeding main audio duration (${mainAudioDurationSec.toFixed(1)}s).`
    );
  }

  return {
    valid: errors.length === 0 && cues.length > 0,
    cues,
    errors,
    warnings,
    totalDurationSec,
    rawText,
  };
}
