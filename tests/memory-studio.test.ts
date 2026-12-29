import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CURATOR_MAX_REFS,
  buildCuratorPrompt,
  buildCuratorReferenceStack,
  buildFallbackCuratorSuggestion,
  parseCuratorSuggestionJson,
} from '../utils/photoCurator';
import {
  DEFAULT_EDITOR_STATE,
  EDITOR_FILTER_PRESETS,
  computeCropRect,
  isDefaultEditorState,
} from '../utils/photoEditor';
import { discoverTripsFromAppData } from '../utils/tripDiscovery';
import { parsePersonaBackup } from '../utils/personaBackup';
import type { Chat, TripRecord } from '../types';

test('photoCurator: opt-out keeps only real photo; opt-in caps at 4 and prioritizes chain lock', () => {
  const rawOnly = buildCuratorReferenceStack({
    sceneImage: 'data:image/jpeg;base64,SCENE',
    personaAvatar: 'data:image/jpeg;base64,AVATAR',
    outfitImage: 'data:image/jpeg;base64,OUTFIT',
    includePersona: false,
  });
  assert.equal(rawOnly.length, 1);
  assert.equal(rawOnly[0].role, 'scene');

  const chained = buildCuratorReferenceStack({
    sceneImage: 'data:image/jpeg;base64,SCENE',
    personaAvatar: 'data:image/jpeg;base64,AVATAR',
    chainPreviousImage: 'data:image/jpeg;base64,CHAIN',
    outfitImage: 'data:image/jpeg;base64,OUTFIT',
    extraImage: 'data:image/jpeg;base64,EXTRA',
    includePersona: true,
    chainEnabled: true,
  });
  assert.equal(chained.length, CURATOR_MAX_REFS);
  assert.deepEqual(
    chained.map((s) => s.role),
    ['scene', 'persona', 'chain', 'outfit']
  );

  const selfiePrompt = buildCuratorPrompt({
    personaName: 'Maya',
    slots: chained,
    userInFrame: true,
    placementText: 'standing beside me smiling',
    outfitText: 'cream knit sweater',
    location: 'Marine Drive',
  });
  assert.ok(selfiePrompt.includes('USER ALREADY IN FRAME (CRITICAL)'));
  assert.ok(selfiePrompt.includes('REAL-PHOTO ANCHOR [Image 1]'));
  assert.ok(selfiePrompt.includes('IDENTITY LOCK [Image 2]'));
  assert.ok(selfiePrompt.includes('CONTINUITY LOCK [Image 3]'));
  assert.ok(selfiePrompt.includes('OUTFIT REFERENCE [Image 4]'));
});

test('photoCurator: parseCuratorSuggestionJson parses persona-voiced JSON and falls back cleanly', () => {
  const fb = buildFallbackCuratorSuggestion('Maya', false, 'Hilltop');
  const parsed = parseCuratorSuggestionJson(
    '```json\n{"personAlreadyInFrame":true,"lightingMood":"warm sunset","cameraAngle":"arm-length selfie","suggestedPlacement":"beside you grinning","suggestedOutfit":"denim jacket","suggestedCaption":"Golden hour","personaNote":"Put me right next to you catching that light!","mood":"playful"}\n```',
    fb
  );
  assert.equal(parsed.personAlreadyInFrame, true);
  assert.equal(parsed.mood, 'playful');
  assert.equal(parsed.suggestedOutfit, 'denim jacket');

  const broken = parseCuratorSuggestionJson('invalid', fb);
  assert.deepEqual(broken, fb);
});

test('photoEditor: crop ratios, presets, and default-state detection behave cleanly', () => {
  assert.equal(isDefaultEditorState(DEFAULT_EDITOR_STATE), true);
  assert.equal(isDefaultEditorState({ ...DEFAULT_EDITOR_STATE, warmth: 10 }), false);
  assert.ok(EDITOR_FILTER_PRESETS.some((p) => p.id === 'match-real'));

  const sq = computeCropRect(1200, 800, '1:1');
  assert.equal(sq.sw, 800);
  assert.equal(sq.sh, 800);
  assert.equal(sq.sx, 200);
  assert.equal(sq.sy, 0);

  const wide = computeCropRect(1000, 1000, '16:9');
  assert.equal(wide.sw, 1000);
  assert.equal(wide.sh, 563);
});

test('tripDiscovery: spots planned With Me events, outing diaries, photo clusters, and respects dismissed keys', () => {
  const chats = [
    {
      id: 'maya',
      name: 'Maya',
      avatar: '/favicon.svg',
      lastMessage: 'Hi',
      lastMessageTime: '18:00',
      messages: [
        {
          id: 'e1',
          sender: 'me',
          isEvent: true,
          eventTitle: 'With Me Ended',
          text: 'Wrapped up "Sunset Drive" at Marine Drive after 1h 20m',
          timestamp: '19:00',
          date: '2026-12-28',
        },
        {
          id: 'p1',
          sender: 'other',
          attachment: { type: 'image', data: 'x', name: 'a.jpg', mimeType: 'image/jpeg' },
          text: 'shot 1',
          timestamp: '18:00',
          date: '2026-12-29',
        },
        {
          id: 'p2',
          sender: 'other',
          attachment: { type: 'image', data: 'y', name: 'b.jpg', mimeType: 'image/jpeg' },
          text: 'shot 2',
          timestamp: '18:05',
          date: '2026-12-29',
        },
      ],
      memoryBubbles: [
        {
          id: 'b1',
          chatId: 'maya',
          title: 'Cafe Hopping Afternoon',
          startDate: '2026-12-27',
          endDate: '2026-12-27',
          summary: 'Tried two cozy cafes near the park.',
          createdAt: '2026-12-27T18:00:00Z',
        },
      ],
      sessionMemory: {
        todayDate: '2026-12-28',
        currentLocation: '',
        currentCompany: '',
        todayTimeline: [
          '[Today] Spent 1h 20m together: Sunset Drive at Marine Drive',
          '[Today] Saved Trip Diary: Sunset Drive at Marine Drive (2 photos)',
          '[Today] spontaneous cafe run near library',
        ],
      },
    },
  ] as unknown as Chat[];

  const discovered = discoverTripsFromAppData(chats, []);
  assert.ok(discovered.some((t) => t.title === 'Sunset Drive' && t.source === 'planned' && t.location === 'Marine Drive'));
  assert.ok(!discovered.some((t) => t.title.includes('Spent 1h 20m together')));
  assert.ok(!discovered.some((t) => t.title.includes('Saved Trip Diary:')));
  assert.ok(discovered.some((t) => t.title.includes('spontaneous cafe run')));
  assert.ok(discovered.some((t) => t.title === 'Cafe Hopping Afternoon'));
  assert.ok(discovered.some((t) => t.title.includes('2 photos')));

  const firstKey = discovered[0].sourceKey!;
  const afterDismiss = discoverTripsFromAppData(chats, [], [firstKey]);
  assert.ok(!afterDismiss.some((t) => t.sourceKey === firstKey));

  const saved: TripRecord[] = [discovered[1]];
  const afterSave = discoverTripsFromAppData(chats, saved, [firstKey]);
  assert.ok(!afterSave.some((t) => t.sourceKey === discovered[1].sourceKey));
});

test('personaBackup & Vercel 12-route cap: wardrobePresets validated and zero new API files added', () => {
  const apiFiles = fs.readdirSync('api', { recursive: true }).filter((f) => String(f).endsWith('.ts'));
  assert.equal(apiFiles.length, 12);

  const ok = parsePersonaBackup({
    name: 'Test',
    wardrobePresets: [
      { id: 'wp1', name: 'Denim Day', description: 'blue jacket, white tee', createdAt: new Date().toISOString() },
    ],
  });
  assert.equal(ok.wardrobePresets?.[0].name, 'Denim Day');

  assert.throws(() =>
    parsePersonaBackup({
      name: 'Test',
      wardrobePresets: [{ id: 123, name: 'Bad', createdAt: new Date().toISOString() }],
    })
  );

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const imgApi = fs.readFileSync('api/gemini/image-generate.ts', 'utf8');
  const serverApi = fs.readFileSync('server/api.ts', 'utf8');
  assert.ok(genApi.includes("payload?.action === 'curator-suggest'"));
  assert.ok(serverApi.includes("payload?.action === 'curator-suggest'"));
  assert.ok(imgApi.includes('payload.curatorMode'));
});
