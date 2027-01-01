import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DIARY_FONTS,
  DIARY_FONT_ORDER,
  DIARY_THEMES,
  DIARY_THEME_ORDER,
  isDiaryFontPreset,
  isDiaryThemeId,
} from '../utils/diaryThemeTokens';
import {
  DIARY_AMBIENCE_TRACKS,
  MAX_CUSTOM_AUDIO_BYTES,
  formatAudioFileSize,
  getDiaryAmbienceState,
  isSupportedLocalAudioFile,
  setDiaryAmbienceTrack,
  setDiaryAmbienceVolume,
  setDiaryCustomAudioFile,
  stopDiaryAmbiencePreview,
  toggleDiaryAmbiencePreview,
} from '../utils/diaryAmbience';
import { parsePersonaBackup } from '../utils/personaBackup';

test('Diary Studio ships 12 synced stationery themes and 8 offline-safe fonts', () => {
  assert.equal(DIARY_THEME_ORDER.length, 12);
  assert.equal(DIARY_FONT_ORDER.length, 8);
  const css = fs.readFileSync('components/diary/diaryThemes.css', 'utf8');

  for (const id of DIARY_THEME_ORDER) {
    assert.ok(isDiaryThemeId(id), `isDiaryThemeId(${id})`);
    assert.ok(DIARY_THEMES[id].label.length > 0);
    assert.match(css, new RegExp(`\\.diary-theme-${id}\\s*\\{`));
  }
  for (const id of DIARY_FONT_ORDER) {
    assert.ok(isDiaryFontPreset(id), `isDiaryFontPreset(${id})`);
    assert.ok(DIARY_FONTS[id].stack.includes('Nirmala UI'));
    assert.match(css, new RegExp(`\\.diary-font-${id}\\s*\\{`));
  }
});

test('All 9 Polaroid & scrapbook picture frames validate in backups, CSS, and HTML export', () => {
  const frames = [
    'polaroid',
    'washi',
    'minimal',
    'stamp',
    'polaroid-black',
    'polaroid-pastel',
    'film-strip',
    'photo-corners',
    'notebook-clip',
  ] as const;
  const css = fs.readFileSync('components/diary/diaryThemes.css', 'utf8');
  const exportSrc = fs.readFileSync('utils/diaryExport.ts', 'utf8');
  const drawerSrc = fs.readFileSync('components/diary/DiaryMomentsDrawer.tsx', 'utf8');

  for (const f of frames) {
    assert.match(css, new RegExp(`\\.diary-photo-${f}\\b`), `CSS missing .diary-photo-${f}`);
    assert.match(exportSrc, new RegExp(f), `diaryExport missing ${f}`);
    assert.match(drawerSrc, new RegExp(`value:\\s*'${f}'`), `DiaryMomentsDrawer missing ${f}`);
  }

  const backup = parsePersonaBackup({
    version: 1,
    persona: {
      id: 'maya',
      name: 'Maya',
      memoryBubbles: [
        {
          id: 'e1',
          chatId: 'maya',
          title: 'Day 1',
          startDate: '2026-12-30',
          endDate: '2026-12-30',
          summary: 'Warm evening',
          createdAt: '2026-12-30T12:00:00Z',
          themeId: 'starry-plum',
          fontPreset: 'storybook-script',
          photoMoments: [
            { id: 'p1', mediaId: 'm1', frameStyle: 'film-strip', createdAt: '2026-12-30T12:00:00Z' },
            { id: 'p2', mediaId: 'm2', frameStyle: 'photo-corners', createdAt: '2026-12-30T12:00:00Z' },
            { id: 'p3', mediaId: 'm3', frameStyle: 'polaroid-black', createdAt: '2026-12-30T12:00:00Z' },
            { id: 'p4', mediaId: 'm4', frameStyle: 'polaroid-pastel', createdAt: '2026-12-30T12:00:00Z' },
            { id: 'p5', mediaId: 'm5', frameStyle: 'notebook-clip', createdAt: '2026-12-30T12:00:00Z' },
          ],
        },
      ],
    },
  });
  assert.ok(backup, 'parsePersonaBackup must accept new themes, fonts, and frames');
});

test('Diary ambience tracks manage selection, clamped volume, and preview safely without AudioContext', () => {
  assert.equal(DIARY_AMBIENCE_TRACKS.length, 6);
  setDiaryAmbienceTrack('music-box');
  assert.equal(getDiaryAmbienceState().track, 'music-box');

  setDiaryAmbienceVolume(9);
  assert.equal(getDiaryAmbienceState().volume, 0.6);
  setDiaryAmbienceVolume(-2);
  assert.equal(getDiaryAmbienceState().volume, 0);
  setDiaryAmbienceVolume(0.28);
  assert.equal(getDiaryAmbienceState().volume, 0.28);

  toggleDiaryAmbiencePreview();
  assert.equal(getDiaryAmbienceState().previewing, true);
  stopDiaryAmbiencePreview();
  assert.equal(getDiaryAmbienceState().previewing, false);

  setDiaryAmbienceTrack('off');
  assert.equal(getDiaryAmbienceState().track, 'off');

  // Cannot select 'custom' when no local file is stored.
  setDiaryAmbienceTrack('custom');
  assert.equal(getDiaryAmbienceState().track, 'off');
});

test('Local MP3 validation supports Android MIME quirks and rejects invalid or oversized files', async () => {
  assert.equal(isSupportedLocalAudioFile({ name: 'rain.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isSupportedLocalAudioFile({ name: 'lullaby.mp3', type: 'application/octet-stream' }), true);
  assert.equal(isSupportedLocalAudioFile({ name: 'voice.m4a', type: '' }), true);
  assert.equal(isSupportedLocalAudioFile({ name: 'calm.ogg', type: 'audio/ogg' }), true);
  assert.equal(isSupportedLocalAudioFile({ name: 'photo.jpg', type: 'image/jpeg' }), false);
  assert.equal(isSupportedLocalAudioFile({ name: 'notes.txt', type: 'text/plain' }), false);

  assert.equal(formatAudioFileSize(0), '0 KB');
  assert.equal(formatAudioFileSize(1500), '1 KB');
  assert.equal(formatAudioFileSize(2.4 * 1024 * 1024), '2.4 MB');

  const badFile = new File(['not audio'], 'notes.txt', { type: 'text/plain' });
  assert.equal(await setDiaryCustomAudioFile(badFile), false);
  assert.match(getDiaryAmbienceState().customError || '', /MP3/i);

  const emptyFile = new File([], 'empty.mp3', { type: 'audio/mpeg' });
  assert.equal(await setDiaryCustomAudioFile(emptyFile), false);
  assert.match(getDiaryAmbienceState().customError || '', /empty/i);

  const fakeLarge = {
    name: 'huge.mp3',
    type: 'audio/mpeg',
    size: MAX_CUSTOM_AUDIO_BYTES + 1,
  } as File;
  assert.equal(await setDiaryCustomAudioFile(fakeLarge), false);
  assert.match(getDiaryAmbienceState().customError || '', /25 MB/i);
});
