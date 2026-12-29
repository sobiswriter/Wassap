import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ACTIVITY_PRESETS,
  GAME_DEFINITIONS,
  addActivityChecklistItem,
  buildActivityContextPrompt,
  buildActivityEndMemoryTile,
  buildFallbackActivityBlueprint,
  buildGameContextPrompt,
  buildGameOpeningMessage,
  bumpGameRound,
  createActivitySession,
  createGameState,
  formatElapsedDuration,
  parseActivityBlueprintJson,
  removeActivityChecklistItem,
  setActivityStage,
  toggleActivityChecklistItem,
} from '../utils/activityMode';
import { parsePersonaBackup } from '../utils/personaBackup';

test('activityMode: presets and fallback blueprint produce clean stages & checklist', () => {
  assert.equal(ACTIVITY_PRESETS.length, 8);
  assert.equal(GAME_DEFINITIONS.length, 5);

  const bp = buildFallbackActivityBlueprint('cafe', 'Indiranagar', 'Sunday Coffee');
  assert.ok(bp.settingSummary.includes('Indiranagar'));
  assert.ok(bp.stages.length >= 3);
  assert.ok(bp.checklist.length >= 3);
  assert.equal(bp.grounded, false);
  assert.equal(bp.source, 'preset');
});

test('activityMode: parseActivityBlueprintJson parses fenced JSON and falls back cleanly on garbage', () => {
  const fallback = buildFallbackActivityBlueprint('walk', 'Marine Drive');
  const fenced = '```json\n{"settingSummary":"Breezy sunset promenade along the sea.","localFlavor":["sea spray","tetrapods"],"stages":["Arrive","Stroll","Sunset","Chai"],"checklist":["Watch sunset","Sip cutting chai"]}\n```';
  const parsed = parseActivityBlueprintJson(fenced, fallback, 'ai-grounded', true);
  assert.equal(parsed.grounded, true);
  assert.equal(parsed.source, 'ai-grounded');
  assert.equal(parsed.settingSummary, 'Breezy sunset promenade along the sea.');
  assert.deepEqual(parsed.stages, ['Arrive', 'Stroll', 'Sunset', 'Chai']);
  assert.equal(parsed.checklist.length, 2);

  const invalid = parseActivityBlueprintJson('not json at all', fallback, 'ai', false);
  assert.equal(invalid, fallback);
});

test('activityMode: session lifecycle helpers clamp stages, toggle/add/remove items, and format compact prompt', () => {
  let session = createActivitySession({
    presetId: 'trek',
    title: 'Sunrise Hill',
    location: 'Nandi Hills',
    vibe: 'curious',
    notes: 'Bring jacket',
  });
  assert.equal(session.stageIndex, 0);

  session = setActivityStage(session, 99);
  assert.equal(session.stageIndex, session.stages.length - 1);
  session = setActivityStage(session, -3);
  assert.equal(session.stageIndex, 0);

  const firstId = session.checklist[0].id;
  session = toggleActivityChecklistItem(session, firstId);
  assert.equal(session.checklist[0].done, true);

  session = addActivityChecklistItem(session, 'Take panoramic selfie');
  const added = session.checklist[session.checklist.length - 1];
  assert.equal(added.text, 'Take panoramic selfie');

  const prompt = buildActivityContextPrompt(session, Date.parse(session.startedAt) + 75 * 60000);
  assert.ok(prompt);
  assert.ok(prompt.includes('Sunrise Hill'));
  assert.ok(prompt.includes('Nandi Hills'));
  assert.ok(prompt.includes('1h 15m'));
  assert.ok(prompt.includes('Bring jacket'));
  assert.ok(prompt.includes('Done so far:'));
  assert.ok(prompt.includes('Still ahead:'));
  assert.ok(prompt.length < 1200, 'prompt context should stay compact and token-lean');

  const tile = buildActivityEndMemoryTile(session, Date.parse(session.startedAt) + 90 * 60000);
  assert.ok(tile.startsWith('[Today] Spent 1h 30m together: Sunrise Hill at Nandi Hills'));

  session = removeActivityChecklistItem(session, added.id);
  assert.ok(!session.checklist.some((i) => i.id === added.id));
});

test('activityMode: formatElapsedDuration handles minutes and hours', () => {
  const start = '2026-12-30T10:00:00.000Z';
  assert.equal(formatElapsedDuration(start, Date.parse('2026-12-30T10:14:00.000Z')), '14m');
  assert.equal(formatElapsedDuration(start, Date.parse('2026-12-30T12:00:00.000Z')), '2h');
  assert.equal(formatElapsedDuration(start, Date.parse('2026-12-30T12:08:00.000Z')), '2h 8m');
});

test('activityMode: games state, round bump, opening message, and prompt work for all 5 games', () => {
  for (const def of GAME_DEFINITIONS) {
    let g = createGameState({ gameType: def.id, topic: 'Sci-Fi', starterRole: 'persona' });
    assert.equal(g.round, 1);
    g = bumpGameRound(g, 1);
    assert.equal(g.round, 2);
    const opener = buildGameOpeningMessage(g);
    assert.ok(opener.includes(def.label));
    assert.ok(opener.includes('Sci-Fi'));
    const ctx = buildGameContextPrompt(g);
    assert.ok(ctx && ctx.includes(def.label) && ctx.includes('Round: 2'));
  }
});

test('personaBackup: validates optional activeActivitySession and activeGameState cleanly', () => {
  const session = createActivitySession({ presetId: 'cafe', location: 'Downtown', vibe: 'cozy' });
  const game = createGameState({ gameType: 'word-chain', topic: 'Food' });
  const backup = {
    version: 1,
    type: 'wassap-persona-backup',
    exportedAt: new Date().toISOString(),
    persona: {
      name: 'Test Companion',
      avatar: 'https://example.com/a.jpg',
      activeActivitySession: session,
      activeGameState: game,
    },
  };
  const valid = parsePersonaBackup(backup);
  assert.ok(valid);
  assert.equal(valid.activeActivitySession?.presetId, 'cafe');
  assert.equal(valid.activeGameState?.gameType, 'word-chain');

  const badPreset = structuredClone(backup) as any;
  badPreset.persona.activeActivitySession.presetId = 'invalid-preset';
  assert.throws(() => parsePersonaBackup(badPreset));

  const badGame = structuredClone(backup) as any;
  badGame.persona.activeGameState.gameType = 'chess';
  assert.throws(() => parsePersonaBackup(badGame));
});

test('server & api parity: activity-blueprint and forceSearchGrounding stay synced within 12-route Vercel cap', () => {
  const apiFiles = fs
    .readdirSync('api', { recursive: true })
    .filter((f) => String(f).endsWith('.ts'));
  assert.equal(apiFiles.length, 12, 'Vercel Hobby ceiling requires exactly 12 API route files');

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const handler = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  const serverApi = fs.readFileSync('server/api.ts', 'utf8');

  assert.ok(genApi.includes("payload?.action === 'activity-blueprint'"));
  assert.ok(genApi.includes('forceSearchGrounding'));
  assert.ok(handler.includes('handleVertexActivityBlueprint'));
  assert.ok(handler.includes('forceSearchGrounding'));
  assert.ok(serverApi.includes("payload?.action === 'activity-blueprint'"));

  const msgInput = fs.readFileSync('components/MessageInput.tsx', 'utf8');
  assert.ok(!msgInput.includes('>Contact text<'), 'static Contact text stub should be replaced');
  assert.ok(!msgInput.includes('>Poll text<'), 'static Poll text stub should be replaced');
  assert.ok(!msgInput.includes('Shared Contact Card'), 'static Shared Contact Card payload should be gone');
  assert.ok(msgInput.includes('>With Me<'));
  assert.ok(msgInput.includes('>Games<'));
});
