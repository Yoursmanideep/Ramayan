import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTimelinePlan, deriveOutputNames, deriveProjectOutputNames, formatTimecode } from './timelineRules';
import { parseAndValidateSrt } from './srtParser';
import { classifyInputFileRole, validateInputFileSet } from './inputValidator';
import { computeNextScheduledSlot } from '../lib/ramayanam';
import { buildContextualBaseFilename } from '../utils/drivePathUtils';
import type { InputFileMeta } from './types';

test('calculateTimelinePlan matches exact prompt example (4m audio, 1m30s intro, 1m conclusion)', () => {
  const plan = calculateTimelinePlan({
    introDurationSec: 90,
    mainAudioDurationSec: 240,
    conclusionDurationSec: 60,
    secondAudioStartSec: 15,
    secondAudioDurationSec: 210,
    overlayTracks: [
      {
        id: 'ov-1',
        label: 'Sacred Border Overlay',
        videoTrackIndex: 2,
        clipName: 'Ramayana_Frame_Overlay.mov',
        startSec: 0,
        durationSec: 300,
        locked: true,
      },
    ],
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.introStartSec, 0);
  assert.equal(plan.introEndSec, 90);
  assert.equal(plan.middleImageStartSec, 90);
  assert.equal(plan.middleImageEndSec, 240);
  assert.equal(plan.middleImageDurationSec, 150);
  assert.equal(plan.conclusionStartSec, 240);
  assert.equal(plan.conclusionEndSec, 300);
  assert.equal(plan.finalVideoDurationSec, 300);

  const secondAudio = plan.segments.find((s) => s.id === 'second-audio');
  assert.ok(secondAudio);
  assert.equal(secondAudio.startSec, 15);
  assert.equal(secondAudio.durationSec, 210);
  assert.equal(secondAudio.protectedUnchanged, true);

  const overlay = plan.segments.find((s) => s.id === 'overlay-ov-1');
  assert.ok(overlay);
  assert.equal(overlay.protectedUnchanged, true);
});

test('calculateTimelinePlan rejects audio shorter than intro', () => {
  const plan = calculateTimelinePlan({
    introDurationSec: 90,
    mainAudioDurationSec: 75,
    conclusionDurationSec: 60,
    secondAudioStartSec: 0,
    secondAudioDurationSec: 180,
    overlayTracks: [],
  });

  assert.equal(plan.valid, false);
  assert.match(plan.error ?? '', /shorter than the intro/i);
});

test('deriveOutputNames generates exact _Project.drp and _Final.mp4 names', () => {
  const names = deriveOutputNames('S1_Sh3.png');
  assert.equal(names.baseName, 'S1_Sh3');
  assert.equal(names.drpName, 'S1_Sh3_Project.drp');
  assert.equal(names.mp4Name, 'S1_Sh3_Final.mp4');
  assert.equal(formatTimecode(150), '02:30');
});

test('parseAndValidateSrt parses valid SRT cleanly and rejects malformed cues without altering text', () => {
  const validSrt = [
    '1',
    '00:00:01,000 --> 00:00:04,500',
    'In the sacred kingdom of Ayodhya,',
    '',
    '2',
    '00:00:05,000 --> 00:00:09,250',
    'King Dasharatha ruled with dharma.',
  ].join('\n');

  const res = parseAndValidateSrt(validSrt, 240);
  assert.equal(res.valid, true);
  assert.equal(res.cues.length, 2);
  assert.equal(res.cues[0].text, 'In the sacred kingdom of Ayodhya,');
  assert.equal(res.rawText, validSrt);

  const badSrt = [
    '1',
    '00:00:10,000 --> 00:00:05,000',
    'Reversed timestamps',
  ].join('\n');

  const badRes = parseAndValidateSrt(badSrt, 240);
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.some((e) => e.includes('before or at its start time')));
});

test('validateInputFileSet requires exactly 1 image, 1 audio, 1 SRT and blocks multiples', () => {
  const baseFiles: InputFileMeta[] = [
    {
      id: 'img-1',
      name: 'S1_Sh3.png',
      mimeType: 'image/png',
      size: 2048000,
      modifiedTime: '2026-12-06T10:00:00Z',
      role: classifyInputFileRole('S1_Sh3.png', 'image/png'),
    },
    {
      id: 'aud-1',
      name: 'S1_Sh3_Narration.mp3',
      mimeType: 'audio/mpeg',
      size: 4096000,
      modifiedTime: '2026-12-06T10:01:00Z',
      role: classifyInputFileRole('S1_Sh3_Narration.mp3', 'audio/mpeg'),
    },
    {
      id: 'srt-1',
      name: 'S1_Sh3.srt',
      mimeType: 'application/x-subrip',
      size: 4096,
      modifiedTime: '2026-12-06T10:02:00Z',
      role: classifyInputFileRole('S1_Sh3.srt', 'application/x-subrip'),
    },
  ];

  const validRes = validateInputFileSet(baseFiles);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.fingerprint, 'aud-1::img-1::srt-1');

  const extraImageRes = validateInputFileSet([
    ...baseFiles,
    {
      id: 'img-2',
      name: 'S1_Sh2_old.jpg',
      mimeType: 'image/jpeg',
      size: 1024000,
      modifiedTime: '2026-12-05T10:00:00Z',
      role: classifyInputFileRole('S1_Sh2_old.jpg', 'image/jpeg'),
    },
  ]);

  assert.equal(extraImageRes.valid, false);
  assert.ok(extraImageRes.errors.some((e) => e.includes('Multiple image files detected')));
});

test('deriveProjectOutputNames names MP4 after project folder and dynamicLayerMode places layers on main image', () => {
  const names = deriveProjectOutputNames('project001', 'ffmpeg');
  assert.equal(names.baseName, 'project001');
  assert.equal(names.mp4Name, 'project001.mp4');
  assert.equal(names.drpName, '');

  const plan = calculateTimelinePlan({
    introDurationSec: 39,
    mainAudioDurationSec: 247,
    conclusionDurationSec: 3.5,
    dynamicLayerMode: true,
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.middleImageStartSec, 39);
  assert.equal(plan.middleImageDurationSec, 208);
  assert.equal(plan.conclusionStartSec, 247);
  assert.equal(plan.finalVideoDurationSec, 250.5);

  const layerVid = plan.segments.find((s) => s.id === 'overlay-layer-video');
  const layerAud = plan.segments.find((s) => s.id === 'second-audio');
  assert.ok(layerVid && layerAud);
  assert.equal(layerVid.startSec, 39);
  assert.equal(layerVid.durationSec, 208);
  assert.equal(layerAud.startSec, 39);
  assert.equal(layerAud.durationSec, 208);
});

test('buildContextualBaseFilename always includes Shloka number in folder and file names', () => {
  assert.equal(
    buildContextualBaseFilename({
      requestedUrl: 'https://heritage.iitk.ac.in/VRAM/1.1.4',
      kandaNumber: 1,
      sargaNumber: 1,
    }),
    'BalaKanda_Sarga_01_Shloka_04'
  );
  assert.equal(
    buildContextualBaseFilename({
      kandaNumber: 1,
      sargaNumber: 1,
      shlokaNumber: '7',
    }),
    'BalaKanda_Sarga_01_Shloka_07'
  );
  assert.equal(
    buildContextualBaseFilename({
      kandaNumber: 2,
      sargaNumber: 3,
    }),
    'AyodhyaKanda_Sarga_03_Shloka_01'
  );
});

test('computeNextScheduledSlot assigns 9 AM / 3 PM / 7 PM slots cleanly across days from 4 PM', () => {
  // 2026-12-09 16:00:00 IST = 2026-12-09T10:30:00.000Z
  const now4Pm = new Date('2026-12-09T10:30:00.000Z');
  const existing: string[] = [];
  const picked: Array<{ date: string; time: string }> = [];

  for (let i = 0; i < 5; i += 1) {
    const slot = computeNextScheduledSlot({
      existingPublishAtUtcList: existing,
      timezone: 'Asia/Kolkata',
      now: now4Pm,
    });
    picked.push({ date: slot.scheduledDate, time: slot.scheduledTime });
    existing.push(slot.publishAtUtc);
  }

  assert.deepEqual(picked, [
    { date: '2026-12-09', time: '19:00' }, // today 7 PM
    { date: '2026-12-10', time: '09:00' }, // tomorrow 9 AM
    { date: '2026-12-10', time: '15:00' }, // tomorrow 3 PM
    { date: '2026-12-10', time: '19:00' }, // tomorrow 7 PM
    { date: '2026-12-11', time: '09:00' }, // day after 9 AM
  ]);
});
