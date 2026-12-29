import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildFallbackMovieBeatSheet,
  buildWatchContextPrompt,
  buildWatchEndMemoryTile,
  createWatchSession,
  evaluateWatchNudgeEligibility,
  formatWatchTimestamp,
  getRecentSrtWindow,
  getUnlockedBeats,
  getWatchElapsedSec,
  parseMovieBeatSheetJson,
  parseSrtSubtitles,
  parseWatchTimestamp,
  seekWatchSession,
  toggleWatchRunning,
} from '../utils/movieWatch';
import { parsePersonaBackup } from '../utils/personaBackup';

test('movieWatch: timestamps, play/pause, and seek math stay accurate', () => {
  assert.equal(formatWatchTimestamp(65), '01:05');
  assert.equal(formatWatchTimestamp(3725), '1:02:05');
  assert.equal(parseWatchTimestamp('1:02:05'), 3725);
  assert.equal(parseWatchTimestamp('12:30'), 750);

  let s = createWatchSession({
    title: 'Interstellar',
    startSec: 120,
    pacing: 'normal',
    whisperMode: true,
  });
  const start = s.lastResumedAtMs!;
  assert.equal(getWatchElapsedSec(s, start + 30_000), 150);

  s = toggleWatchRunning(s, start + 30_000);
  assert.equal(s.running, false);
  assert.equal(getWatchElapsedSec(s, start + 120_000), 150);

  s = seekWatchSession(s, 300, start + 120_000);
  assert.equal(getWatchElapsedSec(s, start + 120_000), 300);
});

test('movieWatch: SRT parser and spoiler-free filters NEVER leak future cues or beats', () => {
  const sampleSrt = [
    '1',
    '00:00:10,000 --> 00:00:14,500',
    '<i>Do not go gentle</i>',
    '',
    '2',
    '00:01:00,000 --> 00:01:04,000',
    'Stay right here.',
    '',
    '3',
    '00:10:00,000 --> 00:10:05,000',
    'FUTURE TWIST LINE',
  ].join('\n');

  const cues = parseSrtSubtitles(sampleSrt);
  assert.equal(cues.length, 3);
  assert.equal(cues[0].text, 'Do not go gentle');

  const window = getRecentSrtWindow(cues, 80, 45);
  assert.deepEqual(window.map((c) => c.text), ['Stay right here.']);
  assert.ok(!JSON.stringify(window).includes('FUTURE TWIST'));

  const fb = buildFallbackMovieBeatSheet('Interstellar', 100);
  const unlocked = getUnlockedBeats(fb.beats, 2000);
  assert.ok(unlocked.every((b) => b.atSec <= 2000));
});

test('movieWatch: parseMovieBeatSheetJson handles markdown fences and falls back on invalid text', () => {
  const fb = buildFallbackMovieBeatSheet('Dune', 155);
  const parsed = parseMovieBeatSheetJson(
    '```json\n{"runtimeSec":9300,"beats":[{"atSec":900,"label":"Arrival","mood":"awed","spoilerSafeCue":"First landing on Arrakis.","reactionHint":"Comment on the scale.","importance":2},{"atSec":5400,"label":"Major turn","mood":"gasped","spoilerSafeCue":"The ambush unfolds.","reactionHint":"React softly!","importance":3}]}\n```',
    fb,
    true
  );
  assert.equal(parsed.grounded, true);
  assert.equal(parsed.beats.length, 2);
  assert.equal(parsed.beats[1].importance, 3);
  assert.equal(parseMovieBeatSheetJson('nope', fb, false), fb);
});

test('movieWatch: idle auto-text nudges respect manual, paused, idle window, cooldown, and spoiler-free guard', () => {
  const baseMs = Date.parse('2026-12-30T20:00:00.000Z');
  const sheet = {
    runtimeSec: 7200,
    grounded: true,
    beats: [
      { id: 'b1', atSec: 600, label: 'Hook', mood: 'curious', spoilerSafeCue: 'Premise locked in.', reactionHint: 'Whisper about it.', importance: 2 as const },
      { id: 'b2', atSec: 3600, label: 'Big Twist', mood: 'gasped', spoilerSafeCue: 'Everything flipped.', reactionHint: 'Check in!', importance: 3 as const },
    ],
  };

  const session = {
    ...createWatchSession({ title: 'Inception', pacing: 'normal', whisperMode: true, beatSheet: sheet }),
    lastResumedAtMs: baseMs,
    baseElapsedSec: 0,
  };

  // User spoke 2 min ago -> not idle enough
  assert.equal(evaluateWatchNudgeEligibility({ session, lastUserMessageAtMs: baseMs + 700_000, nowMs: baseMs + 800_000 }), null);

  // Elapsed 12 min, user quiet 12 min -> normal majorBeatIdleSec is 10m -> eligible!
  const hit = evaluateWatchNudgeEligibility({ session, lastUserMessageAtMs: baseMs, nowMs: baseMs + 720_000 });
  assert.ok(hit);
  assert.equal(hit.beat.id, 'b1');
  assert.ok(hit.promptContext.includes('[MOVIE WATCH NUDGE]'));
  assert.ok(!hit.promptContext.includes('Everything flipped'));

  // Cooldown blocks immediate second ping
  assert.equal(
    evaluateWatchNudgeEligibility({
      session: { ...session, lastNudgeAtMs: baseMs + 720_000 },
      lastUserMessageAtMs: baseMs,
      nowMs: baseMs + 900_000,
    }),
    null
  );

  // Manual or paused blocks all pings
  assert.equal(evaluateWatchNudgeEligibility({ session: { ...session, pacing: 'manual' }, lastUserMessageAtMs: baseMs, nowMs: baseMs + 4000_000 }), null);
  assert.equal(evaluateWatchNudgeEligibility({ session: { ...session, running: false }, lastUserMessageAtMs: baseMs, nowMs: baseMs + 4000_000 }), null);

  const ctx = buildWatchContextPrompt(session, baseMs + 720_000);
  assert.ok(ctx && ctx.includes('Whisper mode ON') && ctx.includes('Premise locked in.'));
  assert.ok(!ctx.includes('Everything flipped'));
  assert.ok(buildWatchEndMemoryTile(session, baseMs + 3600_000).includes('Watched Inception together'));
});

test('personaBackup & 12-route API parity: activeWatchSession validated and movie-beatsheet wired', () => {
  const apiFiles = fs.readdirSync('api', { recursive: true }).filter((f) => String(f).endsWith('.ts'));
  assert.equal(apiFiles.length, 12);

  const ws = createWatchSession({ title: 'Dune', pacing: 'quiet', whisperMode: true });
  const parsed = parsePersonaBackup({ name: 'Test', activeWatchSession: ws });
  assert.equal(parsed.activeWatchSession?.title, 'Dune');

  const bad = structuredClone({ name: 'Test', activeWatchSession: ws }) as any;
  bad.activeWatchSession.pacing = 'loud';
  assert.throws(() => parsePersonaBackup(bad));

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const serverApi = fs.readFileSync('server/api.ts', 'utf8');
  assert.ok(genApi.includes("payload?.action === 'movie-beatsheet'"));
  assert.ok(serverApi.includes("payload?.action === 'movie-beatsheet'"));
});
