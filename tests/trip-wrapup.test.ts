import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TRIP_WRAPUP_MAX_PHOTOS_PER_CALL,
  buildTripDiaryPrompt,
  buildTripSavedMemoryTile,
  chunkTripPhotos,
} from '../utils/tripWrapUp';
import {
  DIARY_ENTRY_FILTERS,
  DIARY_ENTRY_TYPE_LABELS,
  classifyDiaryEntry,
  matchesDiaryFilter,
} from '../utils/diary';
import type { MemoryBubble } from '../types';

test('tripWrapUp: chunks >10 photos safely for Vercel Hobby and builds vivid multi-part prompts', () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `p${i}`, dataUrl: `data:image/jpeg;base64,${i}` }));
  const chunks = chunkTripPhotos(many, TRIP_WRAPUP_MAX_PHOTOS_PER_CALL);
  assert.deepEqual(chunks.map((c) => c.length), [10, 10, 5]);

  const prompt = buildTripDiaryPrompt({
    personaName: 'Maya',
    companionName: 'Sam',
    trip: {
      title: 'Coastal Drive',
      location: 'Alibaug',
      startDate: '2026-12-28',
      endDate: '2026-12-29',
      notes: 'Missed the ferry once and laughed all the way.',
    },
    userNotes: 'Ice cream at sunset!',
    photoCaptions: ['Sea breeze selfie', undefined],
    segmentIndex: 1,
    totalSegments: 2,
    priorSummary: 'Started early with coffee.',
  });
  assert.ok(prompt.includes('part 2 of 2'));
  assert.ok(prompt.includes('Alibaug'));
  assert.ok(prompt.includes('Ice cream at sunset!'));
  assert.ok(prompt.includes('Started early with coffee.'));
  assert.ok(buildTripSavedMemoryTile({ title: 'Coastal Drive', location: 'Alibaug' }, 6).includes('Coastal Drive at Alibaug (6 photos)'));
});

test('diary: trip entryType has label, Trips filter pill, and matchesDiaryFilter support', () => {
  assert.equal(DIARY_ENTRY_TYPE_LABELS.trip, 'Trip');
  assert.ok(DIARY_ENTRY_FILTERS.some((f) => f.id === 'trips' && f.label === 'Trips'));

  const bubble: MemoryBubble = {
    id: 'tb1',
    chatId: 'maya',
    title: 'Weekend Trek',
    startDate: '2026-12-28',
    endDate: '2026-12-28',
    summary: 'Such a calm morning above the clouds.',
    createdAt: new Date().toISOString(),
    entryType: 'trip',
  };
  assert.equal(classifyDiaryEntry(bubble), 'trip');
  assert.equal(matchesDiaryFilter(bubble, 'trips'), true);
  assert.equal(matchesDiaryFilter(bubble, 'stories'), false);
});

test('server & api parity: trip kind wired to gemini-4-hydrogen inside 12-route Vercel Hobby cap', () => {
  const apiFiles = fs.readdirSync('api', { recursive: true }).filter((f) => String(f).endsWith('.ts'));
  assert.equal(apiFiles.length, 12);

  const diaryApi = fs.readFileSync('api/gemini/diary.ts', 'utf8');
  const handler = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  assert.ok(diaryApi.includes("if (kind === 'trip' && payload.tripPrompt)"));
  assert.ok(handler.includes("if (kind === 'trip' && payload.tripPrompt)"));
  assert.ok(diaryApi.includes("'gemini-4-hydrogen'"));
});
