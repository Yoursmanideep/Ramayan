import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInputFileSet } from './inputValidator';
import { applyCloudControlOverrides, buildCloudLiveStatusSnapshot } from '../../server/cloudStateSync';
import {
  buildYouTubeUploadResource,
  isTransientNetworkError,
  pickScheduledTargetSlot,
} from '../lib/ramayanam';
import { getAppSecret, getStudioConfig, saveStudioConfig, setAppSecret } from '../../server/db';
import { getSettings as getYouTubeSettings, updateSettings as updateYouTubeSettings } from '../../server/youtubeStudio/db';
import { matchShlokaImageFile, parseKandaSargaShlokaFromNames } from '../../server/imageLibraryManager';
import {
  getCandidateModels,
  getCapacityForecast,
  getModelRuntimeStatuses,
  summarizeGeminiError,
} from '../../server/modelManager';
import type { DriveFileItem } from '../../server/driveClient';

test('validateInputFileSet supports 2-file mode (WAV + SRT) when allowExternalImage is enabled', () => {
  const res = validateInputFileSet(
    [
      {
        id: 'aud_1',
        name: 'BalaKanda_Sarga_01_Shloka_04.wav',
        mimeType: 'audio/wav',
        size: 102400,
        modifiedTime: '2026-12-10T00:00:00Z',
        role: 'audio',
      },
      {
        id: 'srt_1',
        name: 'BalaKanda_Sarga_01_Shloka_04.srt',
        mimeType: 'text/plain',
        size: 2048,
        modifiedTime: '2026-12-10T00:00:00Z',
        role: 'srt',
      },
    ],
    { allowExternalImage: true }
  );

  assert.equal(res.valid, true);
  assert.equal(res.imageFile, null);
  assert.ok(res.fingerprint?.includes('aud_1'));
});

test('parseKandaSargaShlokaFromNames extracts (kanda, sarga, shloka) from project names & refs', () => {
  assert.deepEqual(
    parseKandaSargaShlokaFromNames('BalaKanda_Sarga_01_Shloka_04', []),
    { kanda: 1, sarga: 1, shloka: 4 }
  );
  assert.deepEqual(
    parseKandaSargaShlokaFromNames('AranyaKanda_Sarga_07_Shloka_24', []),
    { kanda: 3, sarga: 7, shloka: 24 }
  );
  assert.deepEqual(parseKandaSargaShlokaFromNames('3.7.24', []), { kanda: 3, sarga: 7, shloka: 24 });
});

test('matchShlokaImageFile matches exact shloka number without colliding with 14/24/Sarga 1', () => {
  const mk = (name: string): DriveFileItem => ({
    id: `id_${name}`,
    name,
    mimeType: 'image/png',
    size: 50000,
    modifiedTime: '2026-12-10T00:00:00Z',
  });

  const files = [mk('14.png'), mk('24.jpg'), mk('shloka_4.png'), mk('Sarga_1_intro_9.png')];
  assert.equal(matchShlokaImageFile(files, 4)?.name, 'shloka_4.png');
  assert.equal(matchShlokaImageFile(files, 24)?.name, '24.jpg');
  assert.equal(matchShlokaImageFile(files, 1), null);

  const numericFiles = [mk('4 (1).jpg'), mk('1 (2).png'), mk('012.webp')];
  assert.equal(matchShlokaImageFile(numericFiles, 4)?.name, '4 (1).jpg');
  assert.equal(matchShlokaImageFile(numericFiles, 1)?.name, '1 (2).png');
  assert.equal(matchShlokaImageFile(numericFiles, 12)?.name, '012.webp');
});

test('modelManager exposes all 4 Free-Tier TTS models (40 RPD) and short error summaries', () => {
  const allActivePoolTts = getModelRuntimeStatuses().filter(
    (m) => m.capability === 'tts' && !m.lockedZero
  );
  assert.ok(allActivePoolTts.length >= 4, `Expected >= 4 active TTS pool models, got ${allActivePoolTts.length}`);
  const candidateTts = getCandidateModels({ capability: 'tts', task: 'tts' });
  assert.ok(candidateTts.length >= 1, 'Expected at least 1 healthy TTS candidate remaining today');

  const text = getCandidateModels({ capability: 'text', task: 'script' });
  assert.ok(text.some((m) => m.id === 'gemini-3.5-flash-lite'));
  assert.ok(text.some((m) => m.id === 'gemini-3.1-flash-lite'));

  const forecast = getCapacityForecast(5);
  assert.ok(forecast.ttsTotalLimit >= 40);
  assert.ok(forecast.textTotalLimit >= 1000);

  const friendly = summarizeGeminiError(
    '{"error":{"code":429,"message":"You exceeded your current quota... PerDay ... retry in 6h15m21.6s."}}'
  );
  assert.equal(friendly.isDailyQuota, true);
  assert.ok(friendly.shortMessage.length < 180);

  const argErr = summarizeGeminiError(
    '{"error":{"code":400,"message":"Speech metadata is not supported for this model.","status":"INVALID_ARGUMENT"}}'
  );
  assert.equal(argErr.shortMessage, 'Speech metadata is not supported for this model.');
});

test('buildCloudLiveStatusSnapshot excludes secrets and applyCloudControlOverrides respects monotonic updatedAt', async () => {
  const snapshot = buildCloudLiveStatusSnapshot();
  const serialized = JSON.stringify(snapshot);
  assert.equal(snapshot.source, 'github-actions');
  assert.ok(snapshot.overview && typeof snapshot.overview === 'object');
  assert.ok(typeof snapshot.youtubeSettings.sourceBaseUrl === 'string' && snapshot.youtubeSettings.sourceBaseUrl.length > 0);
  assert.ok(typeof snapshot.youtubeSettings.titleTemplate === 'string' && snapshot.youtubeSettings.titleTemplate.length > 0);
  assert.ok(Array.isArray(snapshot.youtubeSettings.defaultTags));
  assert.ok(!serialized.includes('1//0'), 'Snapshot must never leak OAuth refresh tokens');
  assert.ok(!serialized.includes('AIza'), 'Snapshot must never leak Gemini API keys');

  const prevLastApplied = getAppSecret('CLOUD_CONTROL_LAST_APPLIED_AT') || '';
  const prevYt = getYouTubeSettings();
  const prevCfg = getStudioConfig();
  const tmpFile = path.join(os.tmpdir(), `ramayana-override-test-${Date.now()}.json`);
  try {
    const t1 = '2099-01-01T00:00:00.000Z';
    const tOlder = '2098-12-31T23:59:59.000Z';
    await fs.writeFile(
      tmpFile,
      JSON.stringify({
        updatedAt: t1,
        youtubePointer: { kandaNumber: 2, nextSarga: 9, nextShloka: 15 },
        studioConfig: { subtitleSettings: { ...prevCfg.subtitleSettings, fontSize: 72, zoom: 1.6 } },
      }),
      'utf8'
    );
    const res1 = await applyCloudControlOverrides(tmpFile);
    assert.equal(res1.applied, true);
    assert.equal(getYouTubeSettings().kandaNumber, 2);
    assert.equal(getYouTubeSettings().nextSarga, 9);
    assert.equal(getYouTubeSettings().nextShloka, 15);
    assert.equal(getStudioConfig().subtitleSettings.fontSize, 72);
    assert.equal(getStudioConfig().subtitleSettings.zoom, 1.6);

    // Older override must NOT overwrite newer pointer
    await fs.writeFile(
      tmpFile,
      JSON.stringify({
        updatedAt: tOlder,
        youtubePointer: { kandaNumber: 1, nextSarga: 1, nextShloka: 1 },
      }),
      'utf8'
    );
    const res2 = await applyCloudControlOverrides(tmpFile);
    assert.equal(res2.applied, false);
    assert.equal(getYouTubeSettings().kandaNumber, 2);
  } finally {
    await fs.rm(tmpFile, { force: true }).catch(() => {});
    saveStudioConfig(prevCfg);
    updateYouTubeSettings({
      kandaNumber: prevYt.kandaNumber,
      nextSarga: prevYt.nextSarga,
      nextShloka: prevYt.nextShloka,
    });
    setAppSecret('CLOUD_CONTROL_LAST_APPLIED_AT', prevLastApplied);
  }
});

test('buildYouTubeUploadResource publishes immediately as public when IMMEDIATE_PUBLIC is requested', () => {
  const pubRes = buildYouTubeUploadResource({
    title: 'Bala Kanda Sarga 1 Shloka 6',
    description: 'Description',
    tags: ['Valmiki Ramayana'],
    madeForKids: false,
    publishAtUtc: 'IMMEDIATE_PUBLIC',
    requirePublishApproval: false,
    approvedForPublish: true,
  });
  assert.equal(pubRes.status.privacyStatus, 'public');
  assert.equal('publishAt' in pubRes.status, false);

  const schedRes = buildYouTubeUploadResource({
    title: 'Bala Kanda Sarga 1 Shloka 6',
    description: 'Description',
    tags: ['Valmiki Ramayana'],
    madeForKids: false,
    publishAtUtc: new Date(Date.now() + 3600_000).toISOString(),
    requirePublishApproval: false,
    approvedForPublish: true,
  });
  assert.equal(schedRes.status.privacyStatus, 'private');
  assert.ok(schedRes.status.publishAt);
});

test('isTransientNetworkError distinguishes transient network glitches from permanent quota/missing-asset errors', () => {
  assert.equal(isTransientNetworkError('Stage 3 YouTube upload failed: fetch failed'), true);
  assert.equal(isTransientNetworkError(new Error('HTTP 503 Service Unavailable')), true);
  assert.equal(
    isTransientNetworkError('Missing Shloka 37 image in IMAGES/BalaKanda/Sarga 1'),
    false
  );
  assert.equal(
    isTransientNetworkError('YouTube Data API v3 upload quota exceeded'),
    false
  );
});

test('pickScheduledTargetSlot enforces same-day prep windows on cron and lets manual triggers run immediately', () => {
  const slots = ['09:00', '15:00', '19:00'];
  const nowMs = Date.parse('2026-12-28T06:00:00.000Z');

  // At 10:00 AM IST with 09:00 already scheduled, 15:00 is 300m away (>225m prep window) -> cron waits cleanly
  const morningWait = pickScheduledTargetSlot({
    slotsIst: slots,
    istDateStr: '2026-12-28',
    minutesOfDay: 10 * 60,
    isScheduledCron: true,
    prepWindowMinutes: 225,
    nowMs,
    getSlotRow: (k) => (k === '2026-12-28_09:00' ? { status: 'scheduled' } : null),
  });
  assert.equal(morningWait.action, 'wait');
  assert.equal(morningWait.slotTime, '15:00');

  // Same time if manually triggered -> runs 15:00 immediately
  const manualRun = pickScheduledTargetSlot({
    slotsIst: slots,
    istDateStr: '2026-12-28',
    minutesOfDay: 10 * 60,
    isScheduledCron: false,
    nowMs,
    getSlotRow: (k) => (k === '2026-12-28_09:00' ? { status: 'scheduled' } : null),
  });
  assert.equal(manualRun.action, 'run');
  assert.equal(manualRun.slotDate, '2026-12-28');
  assert.equal(manualRun.slotTime, '15:00');

  // At 3:23 PM IST (923m) with 09:00 & 15:00 scheduled, 19:00 (1140m) is 217m away -> opens cleanly
  const eveningOpen = pickScheduledTargetSlot({
    slotsIst: slots,
    istDateStr: '2026-12-28',
    minutesOfDay: 15 * 60 + 23,
    isScheduledCron: true,
    prepWindowMinutes: 225,
    nowMs,
    getSlotRow: (k) =>
      k === '2026-12-28_09:00' || k === '2026-12-28_15:00' ? { status: 'scheduled' } : null,
  });
  assert.equal(eveningOpen.action, 'run');
  assert.equal(eveningOpen.slotDate, '2026-12-28');
  assert.equal(eveningOpen.slotTime, '19:00');

  // Transient failure >= 12 min ago retries automatically on backup cron; missing image within 50m cools down
  const transientRetry = pickScheduledTargetSlot({
    slotsIst: slots,
    istDateStr: '2026-12-28',
    minutesOfDay: 16 * 60,
    isScheduledCron: true,
    prepWindowMinutes: 225,
    nowMs,
    getSlotRow: (k) => {
      if (k === '2026-12-28_09:00' || k === '2026-12-28_15:00') return { status: 'scheduled' };
      return {
        status: 'failed',
        errorMessage: 'Stage 3 YouTube upload failed: fetch failed',
        updatedAt: new Date(nowMs - 15 * 60_000).toISOString(),
      };
    },
  });
  assert.equal(transientRetry.action, 'run');

  const missingCooldown = pickScheduledTargetSlot({
    slotsIst: slots,
    istDateStr: '2026-12-28',
    minutesOfDay: 16 * 60,
    isScheduledCron: true,
    prepWindowMinutes: 225,
    nowMs,
    getSlotRow: (k) => {
      if (k === '2026-12-28_09:00' || k === '2026-12-28_15:00') return { status: 'scheduled' };
      return {
        status: 'failed',
        errorMessage: 'Missing Shloka 37 image',
        updatedAt: new Date(nowMs - 15 * 60_000).toISOString(),
      };
    },
  });
  assert.equal(missingCooldown.action, 'skip');
});
