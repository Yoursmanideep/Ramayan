import type { OverlayTrackMapping, TemplateMapping, TimelinePlanResult, TimelineSegment } from './types';

export interface TimelineCalculationInput {
  introDurationSec: number;
  mainAudioDurationSec: number;
  conclusionDurationSec: number;
  secondAudioStartSec?: number;
  secondAudioDurationSec?: number;
  overlayTracks?: OverlayTrackMapping[];
  dynamicLayerMode?: boolean;
  templateMapping?: Pick<
    TemplateMapping,
    | 'introTrackIndex'
    | 'introClipName'
    | 'imageTrackIndex'
    | 'imageClipName'
    | 'mainAudioTrackIndex'
    | 'mainAudioClipName'
    | 'secondAudioTrackIndex'
    | 'secondAudioClipName'
    | 'conclusionTrackIndex'
    | 'conclusionClipName'
  >;
}

export function formatTimecode(totalSeconds: number, alwaysShowHours = false): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (alwaysShowHours || hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function calculateTimelinePlan(input: TimelineCalculationInput): TimelinePlanResult {
  const introDuration = Number(input.introDurationSec);
  const mainAudioDuration = Number(input.mainAudioDurationSec);
  const conclusionDuration = Number(input.conclusionDurationSec);

  if (!Number.isFinite(introDuration) || introDuration < 0) {
    return invalidTimeline('Intro duration must be a valid non-negative number of seconds.');
  }
  if (!Number.isFinite(mainAudioDuration) || mainAudioDuration <= 0) {
    return invalidTimeline('Main audio duration must be greater than 0 seconds.');
  }
  if (!Number.isFinite(conclusionDuration) || conclusionDuration < 0) {
    return invalidTimeline('Conclusion duration must be a valid non-negative number of seconds.');
  }

  if (mainAudioDuration < introDuration) {
    return invalidTimeline(
      `Main audio duration (${formatTimecode(mainAudioDuration)}) is shorter than the intro duration (${formatTimecode(introDuration)}). Processing stopped to prevent an invalid timeline.`
    );
  }

  if (mainAudioDuration === introDuration) {
    return invalidTimeline(
      `Main audio duration (${formatTimecode(mainAudioDuration)}) equals intro duration (${formatTimecode(introDuration)}), leaving 00:00 for the replacement image clip.`
    );
  }

  const middleImageDurationSec = Number((mainAudioDuration - introDuration).toFixed(3));
  const finalVideoDurationSec = Number((mainAudioDuration + conclusionDuration).toFixed(3));
  const mapping = input.templateMapping;

  const overlayTracks: OverlayTrackMapping[] = input.dynamicLayerMode
    ? [
        {
          id: 'layer-video',
          label: 'LAYER/layer_video.mp4 (Looped & Trimmed)',
          videoTrackIndex: 2,
          clipName: 'layer_video.mp4',
          startSec: introDuration,
          durationSec: middleImageDurationSec,
          locked: false,
        },
      ]
    : (input.overlayTracks ?? []);

  const secondAudioStart = input.dynamicLayerMode
    ? introDuration
    : (input.secondAudioStartSec ?? introDuration);
  const secondAudioDur = input.dynamicLayerMode
    ? middleImageDurationSec
    : (input.secondAudioDurationSec ?? middleImageDurationSec);

  const segments: TimelineSegment[] = [
    {
      id: 'intro',
      label: mapping?.introClipName || 'STATIC/intro/intro.mp4',
      trackLabel: `V${mapping?.introTrackIndex ?? 1}`,
      trackType: 'video',
      startSec: 0,
      endSec: introDuration,
      durationSec: introDuration,
      protectedUnchanged: true,
      accent: 'neutral',
    },
    {
      id: 'middle-image',
      label: mapping?.imageClipName || 'Main Image',
      trackLabel: `V${mapping?.imageTrackIndex ?? 1}`,
      trackType: 'video',
      startSec: introDuration,
      endSec: mainAudioDuration,
      durationSec: middleImageDurationSec,
      protectedUnchanged: false,
      accent: 'blue',
    },
    {
      id: 'conclusion',
      label: mapping?.conclusionClipName || 'STATIC/outro/outro1.mp4 (Silent)',
      trackLabel: `V${mapping?.conclusionTrackIndex ?? 1}`,
      trackType: 'video',
      startSec: mainAudioDuration,
      endSec: finalVideoDurationSec,
      durationSec: conclusionDuration,
      protectedUnchanged: true,
      accent: 'neutral',
    },
    ...overlayTracks.map((overlay) => ({
      id: `overlay-${overlay.id}`,
      label: overlay.clipName === 'layer_video.mp4' ? overlay.label : `${overlay.label} (${overlay.clipName})`,
      trackLabel: `V${overlay.videoTrackIndex}`,
      trackType: 'overlay' as const,
      startSec: overlay.startSec,
      endSec: overlay.startSec + overlay.durationSec,
      durationSec: overlay.durationSec,
      protectedUnchanged: overlay.locked,
      accent: 'purple' as const,
    })),
    {
      id: 'main-audio',
      label: mapping?.mainAudioClipName || 'Main Narration Audio',
      trackLabel: `A${mapping?.mainAudioTrackIndex ?? 1}`,
      trackType: 'audio',
      startSec: 0,
      endSec: mainAudioDuration,
      durationSec: mainAudioDuration,
      protectedUnchanged: false,
      accent: 'blue',
    },
    {
      id: 'second-audio',
      label: input.dynamicLayerMode
        ? 'LAYER/layer_audio.mp3 (Pitch-Preserved Stretch)'
        : (mapping?.secondAudioClipName || 'Layer Audio'),
      trackLabel: `A${mapping?.secondAudioTrackIndex ?? 2}`,
      trackType: 'audio',
      startSec: secondAudioStart,
      endSec: secondAudioStart + secondAudioDur,
      durationSec: secondAudioDur,
      protectedUnchanged: !input.dynamicLayerMode,
      accent: 'amber',
    },
    {
      id: 'subtitles',
      label: 'SRT Subtitle Track (00:00 to Main Audio End)',
      trackLabel: 'ST1',
      trackType: 'subtitle',
      startSec: 0,
      endSec: mainAudioDuration,
      durationSec: mainAudioDuration,
      protectedUnchanged: false,
      accent: 'emerald',
    },
  ];

  return {
    valid: true,
    error: null,
    introStartSec: 0,
    introEndSec: introDuration,
    introDurationSec: introDuration,
    middleImageStartSec: introDuration,
    middleImageEndSec: mainAudioDuration,
    middleImageDurationSec,
    conclusionStartSec: mainAudioDuration,
    conclusionEndSec: finalVideoDurationSec,
    conclusionDurationSec: conclusionDuration,
    mainAudioStartSec: 0,
    mainAudioEndSec: mainAudioDuration,
    mainAudioDurationSec: mainAudioDuration,
    finalVideoDurationSec,
    segments,
  };
}

function invalidTimeline(error: string): TimelinePlanResult {
  return {
    valid: false,
    error,
    introStartSec: 0,
    introEndSec: 0,
    introDurationSec: 0,
    middleImageStartSec: 0,
    middleImageEndSec: 0,
    middleImageDurationSec: 0,
    conclusionStartSec: 0,
    conclusionEndSec: 0,
    conclusionDurationSec: 0,
    mainAudioStartSec: 0,
    mainAudioEndSec: 0,
    mainAudioDurationSec: 0,
    finalVideoDurationSec: 0,
    segments: [],
  };
}

export function sanitizeBaseName(filename: string): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  const sanitized = withoutExt.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return sanitized || 'Ramayana_Output';
}

export function sanitizeFolderBaseName(folderName: string): string {
  const sanitized = folderName.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return sanitized || 'Ramayana_Output';
}

export function deriveOutputNames(imageFilename: string, customJobName?: string): {
  baseName: string;
  drpName: string;
  mp4Name: string;
} {
  const baseName = sanitizeBaseName(customJobName?.trim() || imageFilename);
  return {
    baseName,
    drpName: `${baseName}_Project.drp`,
    mp4Name: `${baseName}_Final.mp4`,
  };
}

export function deriveProjectOutputNames(
  projectFolderName: string,
  executionMode: 'ffmpeg' | 'resolve' = 'ffmpeg',
  srtFilename?: string,
  namingConvention:
    | '{srtName}.mp4'
    | '{projectName}.mp4'
    | '{baseName}_Project.drp / {baseName}_Final.mp4' = '{srtName}.mp4'
): {
  baseName: string;
  drpName: string;
  mp4Name: string;
} {
  const useSrtName = namingConvention === '{srtName}.mp4' && Boolean(srtFilename);
  const rawName = useSrtName && srtFilename
    ? srtFilename.replace(/\.[^/.]+$/, '').trim()
    : projectFolderName.trim();
  // Keep readable characters (spaces, hyphens, letters, Unicode) while stripping filesystem-unsafe chars
  const cleanName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '') || 'Ramayana_Output';
  return {
    baseName: cleanName,
    drpName: executionMode === 'resolve' ? `${cleanName}_Project.drp` : '',
    mp4Name: `${cleanName}.mp4`,
  };
}
