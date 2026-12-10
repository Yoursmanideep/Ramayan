import test from 'node:test';
import assert from 'node:assert/strict';
import { validateInputFileSet } from './inputValidator';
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
