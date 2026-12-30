import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  WATCH_CACHE_MAX_ENTRIES,
  WATCH_CACHE_STORAGE_KEY,
  WATCH_CACHE_TTL_MS,
  buildFallbackMovieBeatSheet,
  buildPriorCarryoverNote,
  buildWatchCacheKey,
  buildWatchContextPrompt,
  buildWatchEndMemoryTile,
  clearWatchCache,
  createWatchSession,
  deleteWatchCacheEntry,
  evaluateWatchNudgeEligibility,
  findCachedShowPriorSummary,
  formatWatchTimestamp,
  getRecentSrtWindow,
  getUnlockedBeats,
  getWatchElapsedSec,
  getWatchMediaPreset,
  getWatchPacingConfig,
  incrementEpisodeLabel,
  listWatchCacheStats,
  parseMovieBeatSheetJson,
  parseSrtSubtitles,
  parseWatchTimestamp,
  readWatchCache,
  seekWatchSession,
  skipNextWatchBeat,
  toggleWatchRunning,
  writeWatchCache,
} from '../utils/movieWatch';
import { parsePersonaBackup } from '../utils/personaBackup';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mock = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
  (globalThis as any).localStorage = mock;
  return store;
}

test('movieWatch: media presets, timestamps, play/pause, and seek math stay accurate', () => {
  assert.equal(formatWatchTimestamp(65), '01:05');
  assert.equal(formatWatchTimestamp(3725), '1:02:05');
  assert.equal(parseWatchTimestamp('1:02:05'), 3725);
  assert.equal(parseWatchTimestamp('12:30'), 750);

  assert.equal(getWatchMediaPreset('movie').defaultRuntimeMin, 120);
  assert.equal(getWatchMediaPreset('web-series').defaultRuntimeMin, 48);
  assert.equal(getWatchMediaPreset('anime').defaultRuntimeMin, 24);
  assert.equal(getWatchMediaPreset('anime').introSkipSec, 90);
  assert.equal(getWatchMediaPreset('anime').defaultIncludePrior, true);
  assert.equal(getWatchMediaPreset('movie').defaultIncludePrior, false);

  // Anime pacing delays are shorter than movie delays
  assert.ok(getWatchPacingConfig('normal', 'anime').majorBeatIdleSec < getWatchPacingConfig('normal', 'movie').majorBeatIdleSec);
  // Custom overrides win over preset defaults
  assert.equal(getWatchPacingConfig('normal', 'movie', { customIdleMin: 4, customCooldownMin: 7 }).idleSec, 240);
  assert.equal(getWatchPacingConfig('normal', 'movie', { customIdleMin: 4, customCooldownMin: 7 }).cooldownSec, 420);

  let s = createWatchSession({
    title: 'Interstellar',
    mediaType: 'movie',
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

test('movieWatch: temporary client cache reuses key across behavior/context toggles and respects TTL + LRU', () => {
  installMemoryLocalStorage();
  const k1 = buildWatchCacheKey({ title: 'Attack on Titan', episode: 'S2E5', mediaType: 'anime' });
  const k2 = buildWatchCacheKey({ title: '  attack on titan  ', episode: 's2e5', mediaType: 'anime' });
  assert.equal(k1, k2);

  const now = Date.now();
  const sheet = buildFallbackMovieBeatSheet('Attack on Titan', 24, 'anime');
  writeWatchCache(k1, { ...sheet, seriesPriorSummary: 'Wall Rose breached.', aftermathSummary: 'Huge reveal.' }, now);

  const hit = readWatchCache(k1, now + 60_000);
  assert.ok(hit);
  assert.equal(hit.fromCache, true);
  assert.equal(hit.seriesPriorSummary, 'Wall Rose breached.');
  assert.equal(hit.aftermathSummary, 'Huge reveal.');

  // Expired past TTL
  assert.equal(readWatchCache(k1, now + WATCH_CACHE_TTL_MS + 1000), null);

  // LRU cap
  for (let i = 0; i < WATCH_CACHE_MAX_ENTRIES + 5; i++) {
    writeWatchCache(`anime|show-${i}|e1`, sheet, now + i);
  }
  const rawList = JSON.parse(localStorage.getItem(WATCH_CACHE_STORAGE_KEY) || '[]');
  assert.equal(rawList.length, WATCH_CACHE_MAX_ENTRIES);

  deleteWatchCacheEntry(`anime|show-${WATCH_CACHE_MAX_ENTRIES + 4}|e1`);
  assert.equal(readWatchCache(`anime|show-${WATCH_CACHE_MAX_ENTRIES + 4}|e1`, now + 100), null);
});

test('movieWatch: SRT parser and stacked blind vs rewatch/analyst context gating', () => {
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

  const sheet = parseMovieBeatSheetJson(
    JSON.stringify({
      runtimeSec: 1440,
      seriesPriorSummary: 'Season 1 ended with the breach.',
      aftermathSummary: 'Major character identity payoff at episode end.',
      beats: [
        { atSec: 90, endSec: 360, label: 'Cold open', mood: 'curious', spoilerSafeCue: 'Tension on the ridge.', details: 'Rainy night guard talk.', reactionHint: 'Comment softly.', importance: 1 },
        { atSec: 420, endSec: 840, label: 'Part A turn', mood: 'intrigued', spoilerSafeCue: 'Something feels off with the squad.', details: 'Quiet glances.', reactionHint: 'React gently.', importance: 2 },
        { atSec: 1100, endSec: 1400, label: 'Climax', mood: 'gasped', spoilerSafeCue: 'FUTURE BETRAYAL TWIST.', reactionHint: 'Huge gasp!', importance: 3 },
      ],
    }),
    buildFallbackMovieBeatSheet('Show', 24, 'anime'),
    true
  );
  assert.equal(sheet.seriesPriorSummary, 'Season 1 ended with the breach.');
  assert.equal(sheet.aftermathSummary, 'Major character identity payoff at episode end.');

  const baseMs = Date.parse('2026-12-30T20:00:00.000Z');
  // BLIND mode: prior context allowed, aftermath & future beats STRICTLY withheld, earlier beat stacked!
  const blindSession = {
    ...createWatchSession({
      title: 'Show',
      episode: 'S2E5',
      mediaType: 'anime',
      behavior: 'blind',
      includePriorContext: true,
      includeAfterContext: true, // must still be withheld in blind mode!
      pacing: 'normal',
      whisperMode: true,
      beatSheet: sheet,
    }),
    lastResumedAtMs: baseMs,
    baseElapsedSec: 0,
  };
  const blindCtx = buildWatchContextPrompt(blindSession, baseMs + 500_000)!;
  assert.ok(blindCtx.includes('Season 1 ended with the breach.'));
  assert.ok(blindCtx.includes('Tension on the ridge.')); // stacked earlier beat
  assert.ok(blindCtx.includes('Quiet glances.')); // active window details
  assert.ok(!blindCtx.includes('FUTURE BETRAYAL TWIST'));
  assert.ok(!blindCtx.includes('Major character identity payoff'));

  // REWATCH mode: mini-teases + aftermath knowledge enabled
  const rewatchSession = {
    ...blindSession,
    behavior: 'rewatch' as const,
    includeAfterContext: true,
    includePriorContext: false,
  };
  const rewatchCtx = buildWatchContextPrompt(rewatchSession, baseMs + 500_000)!;
  assert.ok(!rewatchCtx.includes('Season 1 ended with the breach.'));
  assert.ok(rewatchCtx.includes('Major character identity payoff'));
  assert.ok(rewatchCtx.includes('mini-teases'));

  // ANALYST mode without after-hand context stays spoiler-free
  const analystNoAfter = {
    ...blindSession,
    behavior: 'analyst' as const,
    includeAfterContext: false,
  };
  const analystCtx = buildWatchContextPrompt(analystNoAfter, baseMs + 500_000)!;
  assert.ok(analystCtx.includes('DISCUSS MODE'));
  assert.ok(!analystCtx.includes('Major character identity payoff'));

  const unlocked = getUnlockedBeats(sheet.beats, 600);
  assert.ok(unlocked.every((b) => b.atSec <= 600));
});

test('movieWatch: idle nudges respect skip flags, autoNudgeDisabled, custom timers, and behavior tone', () => {
  const baseMs = Date.parse('2026-12-30T20:00:00.000Z');
  const sheet = {
    runtimeSec: 1440,
    mediaType: 'anime' as const,
    grounded: true,
    beats: [
      { id: 'b1', atSec: 240, endSec: 600, label: 'Hook', mood: 'curious', spoilerSafeCue: 'Premise locked in.', reactionHint: 'Whisper about it.', importance: 2 as const },
      { id: 'b2', atSec: 900, endSec: 1300, label: 'Big Twist', mood: 'gasped', spoilerSafeCue: 'Everything flipped.', reactionHint: 'Check in!', importance: 3 as const },
    ],
  };

  let session = {
    ...createWatchSession({
      title: 'Frieren',
      episode: 'S1E1',
      mediaType: 'anime',
      behavior: 'rewatch',
      pacing: 'normal',
      customIdleMin: 2,
      customCooldownMin: 3,
      whisperMode: true,
      beatSheet: sheet,
    }),
    lastResumedAtMs: baseMs,
    baseElapsedSec: 0,
  } as ReturnType<typeof createWatchSession>;

  // Anime normal + customIdleMin=2 (majorBeatIdleSec ~ 1.3m). Elapsed 5m, quiet 3m -> eligible!
  const hit = evaluateWatchNudgeEligibility({ session, lastUserMessageAtMs: baseMs + 120_000, nowMs: baseMs + 300_000 });
  assert.ok(hit);
  assert.equal(hit.beat.id, 'b1');
  assert.ok(hit.promptContext.includes('ANIME EP WATCH NUDGE'));
  assert.ok(hit.promptContext.includes('mini-tease'));

  // autoNudgeDisabled skips auto-timers cleanly
  assert.equal(
    evaluateWatchNudgeEligibility({ session: { ...session, autoNudgeDisabled: true }, lastUserMessageAtMs: baseMs, nowMs: baseMs + 300_000 }),
    null
  );

  // skipNextWatchBeat marks b1 skipped -> no longer triggers at 5m
  session = skipNextWatchBeat(session, baseMs + 300_000);
  assert.equal(session.beats.find((b) => b.id === 'b1')?.skipped, true);
  assert.equal(evaluateWatchNudgeEligibility({ session, lastUserMessageAtMs: baseMs, nowMs: baseMs + 300_000 }), null);

  // Manual or paused blocks all pings
  assert.equal(evaluateWatchNudgeEligibility({ session: { ...session, pacing: 'manual' }, lastUserMessageAtMs: baseMs, nowMs: baseMs + 1000_000 }), null);
  assert.equal(evaluateWatchNudgeEligibility({ session: { ...session, running: false }, lastUserMessageAtMs: baseMs, nowMs: baseMs + 1000_000 }), null);
  assert.ok(buildWatchEndMemoryTile(session, baseMs + 1000_000).includes('Watched Frieren (S1E1) together'));
});

test('personaBackup & 12-route API parity: new watch fields validated and backend synced', () => {
  const apiFiles = fs.readdirSync('api', { recursive: true }).filter((f) => String(f).endsWith('.ts'));
  assert.equal(apiFiles.length, 12);

  const ws = createWatchSession({
    title: 'Dune',
    mediaType: 'movie',
    behavior: 'rewatch',
    includePriorContext: true,
    priorContextNote: 'Loved Part 1',
    includeAfterContext: true,
    customIdleMin: 10,
    customCooldownMin: 15,
    pacing: 'quiet',
    whisperMode: true,
  });
  const parsed = parsePersonaBackup({ name: 'Test', activeWatchSession: ws });
  assert.equal(parsed.activeWatchSession?.behavior, 'rewatch');
  assert.equal(parsed.activeWatchSession?.mediaType, 'movie');

  const badBehavior = structuredClone({ name: 'Test', activeWatchSession: ws }) as any;
  badBehavior.activeWatchSession.behavior = 'spoiler-bot';
  assert.throws(() => parsePersonaBackup(badBehavior));

  const badMedia = structuredClone({ name: 'Test', activeWatchSession: ws }) as any;
  badMedia.activeWatchSession.mediaType = 'podcast';
  assert.throws(() => parsePersonaBackup(badMedia));

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const serverHandler = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  const serverApi = fs.readFileSync('server/api.ts', 'utf8');
  assert.ok(genApi.includes('seriesPriorSummary') && genApi.includes('aftermathSummary') && genApi.includes('mediaType'));
  assert.ok(serverHandler.includes('seriesPriorSummary') && serverHandler.includes('aftermathSummary') && serverHandler.includes('mediaType'));
  assert.ok(serverApi.includes("payload?.action === 'movie-beatsheet'"));
});

test('movieWatch: episode roll-forward, cross-episode prior cache reuse, next-beat horizon, and token efficiency', () => {
  installMemoryLocalStorage();
  assert.equal(incrementEpisodeLabel('S1E5'), 'S1E6');
  assert.equal(incrementEpisodeLabel('S02E09'), 'S02E10');
  assert.equal(incrementEpisodeLabel('Ep 12'), 'Ep 13');
  assert.equal(incrementEpisodeLabel(''), 'Ep 2');

  const sheet = buildFallbackMovieBeatSheet('Frieren', 24, 'anime');
  writeWatchCache('anime|frieren|s1e5', { ...sheet, seriesPriorSummary: 'Journey north begins.' });
  assert.equal(findCachedShowPriorSummary('anime', 'Frieren'), 'Journey north begins.');
  assert.equal(listWatchCacheStats().count, 1);
  clearWatchCache();
  assert.equal(listWatchCacheStats().count, 0);

  const prev = createWatchSession({
    title: 'Frieren',
    episode: 'S1E5',
    mediaType: 'anime',
    pacing: 'normal',
    whisperMode: true,
    beatSheet: { ...sheet, aftermathSummary: 'They reach the village gate.' },
  });
  const carryover = buildPriorCarryoverNote(prev);
  assert.match(carryover, /Previously on Frieren S1E5/i);
  assert.match(carryover, /village gate/i);

  // Next-beat horizon: strictly hidden in Blind, visible in Rewatch when within toleranceSec
  const baseMs = Date.parse('2026-12-30T20:00:00.000Z');
  const nearSheet = {
    runtimeSec: 1440,
    mediaType: 'anime' as const,
    grounded: true,
    beats: [
      { id: 'a1', atSec: 100, endSec: 300, label: 'Start', mood: 'curious', spoilerSafeCue: 'Opening cue.', reactionHint: 'Hi', importance: 1 as const },
      { id: 'a2', atSec: 330, endSec: 600, label: 'Secret turn', mood: 'gasped', spoilerSafeCue: 'UPCOMING SECRET MOMENT', reactionHint: 'Ooh', importance: 3 as const },
    ],
  };
  const blindNear = {
    ...createWatchSession({ title: 'Frieren', mediaType: 'anime', behavior: 'blind', pacing: 'normal', whisperMode: true, beatSheet: nearSheet }),
    baseElapsedSec: 290,
    lastResumedAtMs: baseMs,
  };
  const blindOut = buildWatchContextPrompt(blindNear, baseMs)!;
  assert.ok(!blindOut.includes('UPCOMING SECRET MOMENT'), 'Blind mode must never expose upcoming horizon beats');

  const rewatchNear = { ...blindNear, behavior: 'rewatch' as const };
  const rewatchOut = buildWatchContextPrompt(rewatchNear, baseMs)!;
  assert.ok(rewatchOut.includes('Coming right up') && rewatchOut.includes('UPCOMING SECRET MOMENT'));

  // Cost efficiency check in App.tsx: watch-checkin slices history to last 10 & gates beat marking on res.ok
  const appSrc = fs.readFileSync('App.tsx', 'utf8');
  assert.match(appSrc, /isWatchNudge \? targetChat\.messages\.slice\(-10\) : targetChat\.messages/);
  assert.match(appSrc, /watchCheckInBackoffRef/);
});
