import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import type { Chat, MemoryBubble, Message, PermaMemoryItem, SessionMemoryState } from '../types';
import {
  buildCombinedRemRecallBlock,
  buildPassiveConsolidationPrompt,
  buildPassiveSourceDigest,
  buildPermaMemoryContextBlock,
  curatePassiveMemoryResult,
  inferPermaDraftFromMessage,
  isTemporaryPermaItem,
  mergePermaMemories,
  normalizePermaMemoryKey,
  PASSIVE_SYNC_COOLDOWN_MS,
  pruneExpiredTemporaryPermaMemories,
  resolvePermaDateCountdown,
  shouldRunPassiveConsolidation,
} from '../utils/permaMemory';
import {
  ACTIVE_SYNC_MIN_MESSAGES,
  applyLocalSessionUpdate,
  buildSessionMemoryContextBlock,
  buildSessionMemoryExtractorPrompt,
  buildYesterdayReviewPrompt,
  extractPermaCandidatesFromAiJson,
  formatStructuredMemoryDoc,
  mergeAiSessionMemoryResult,
  mergeYesterdayReviewResult,
  parseStructuredMemoryDoc,
} from '../utils/sessionMemory';
import { parsePersonaBackup } from '../utils/personaBackup';
import { handleVertexDiary } from '../server/vertexHandler';
import { runPassiveConsolidationDetailed, runYesterdayMemoryReviewDetailed } from '../services/geminiService';
import { runManualActiveMemorySync, runManualPassiveMemorySync } from '../services/memorySyncService';

const makeMsg = (id: string, sender: 'me' | 'other', text: string, extra: Partial<Message> = {}): Message => ({
  id,
  sender,
  text,
  timestamp: '10:00',
  date: '2026-12-04',
  ...extra,
});

const countApiFunctions = (dir: string): number => {
  let count = 0;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) count += countApiFunctions(full);
    else if (/\.(ts|js)$/.test(entry)) count += 1;
  }
  return count;
};

test('resolvePermaDateCountdown handles Today, Tomorrow, Future, Yesterday, Yearly & Monthly rollovers', () => {
  const today = resolvePermaDateCountdown('2026-12-04', 'none', '2026-12-04');
  assert.equal(today?.badgeLabel, 'Today');
  assert.equal(today?.isUrgent, true);

  const tomorrow = resolvePermaDateCountdown('2026-12-05', 'none', '2026-12-04');
  assert.equal(tomorrow?.badgeLabel, 'Tomorrow');
  assert.equal(tomorrow?.diffDays, 1);
  assert.equal(tomorrow?.isUrgent, true);

  const inThree = resolvePermaDateCountdown('2026-12-07', 'none', '2026-12-04');
  assert.equal(inThree?.badgeLabel, 'In 3d');
  assert.equal(inThree?.isUrgent, true);

  const yesterday = resolvePermaDateCountdown('2026-12-03', 'none', '2026-12-04');
  assert.equal(yesterday?.badgeLabel, 'Yesterday');
  assert.equal(yesterday?.isUrgent, true);
  assert.match(yesterday?.promptPhrase || '', /ask warmly/i);

  // Yearly birthday from 2001 coming up tomorrow in 2026
  const yearlyUpcoming = resolvePermaDateCountdown('2001-12-05', 'yearly', '2026-12-04');
  assert.equal(yearlyUpcoming?.badgeLabel, 'Tomorrow');
  assert.equal(yearlyUpcoming?.targetDate, '2026-12-05');

  // Yearly birthday already passed earlier in year -> rolls to next year unless yesterday
  const yearlyPassed = resolvePermaDateCountdown('2001-05-14', 'yearly', '2026-12-04');
  assert.equal(yearlyPassed?.targetDate, '2027-05-14');

  // Monthly date clamps short months cleanly (31st -> Feb 28)
  const monthlyClamp = resolvePermaDateCountdown('2026-01-31', 'monthly', '2026-02-27');
  assert.equal(monthlyClamp?.badgeLabel, 'Tomorrow');
  assert.equal(monthlyClamp?.targetDate, '2026-02-28');
});

test('mergePermaMemories deduplicates cleanly and honors dismissedPermaKeys', () => {
  const existing: PermaMemoryItem[] = [
    {
      id: 'p1',
      text: "User's birthday is May 14",
      category: 'date',
      eventDate: '2026-05-14',
      recurrence: 'yearly',
      source: 'auto-rollover',
      pinned: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ];

  const dismissedKey = normalizePermaMemoryKey('Prefers oat milk latte');
  const merged = mergePermaMemories(
    existing,
    [
      {
        text: "User's birthday is May 14",
        category: 'date',
        eventDate: '2026-05-14',
        recurrence: 'yearly',
        pinned: true,
        source: 'pin',
      },
      {
        text: 'Prefers oat milk latte',
        category: 'preference',
        source: 'auto-acute',
      },
      {
        text: 'Has calc midterm exam on Friday morning',
        category: 'promise',
        eventDate: '2026-12-05',
      },
    ],
    { dismissedKeys: [dismissedKey], defaultSource: 'auto-acute' }
  );

  assert.equal(merged.length, 2);
  const bday = merged.find((i) => i.id === 'p1');
  assert.equal(bday?.pinned, true);
  assert.equal(bday?.source, 'pin');
  assert.ok(!merged.some((i) => /oat milk/i.test(i.text)));
});

test('buildPermaMemoryContextBlock prioritizes urgent/pinned items with human countdown cues', () => {
  const items: PermaMemoryItem[] = [
    {
      id: 'far',
      text: 'Loves dark chocolate',
      category: 'preference',
      source: 'manual',
      pinned: false,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'urgent',
      text: 'Physics presentation at college',
      category: 'date',
      eventDate: '2026-12-05',
      recurrence: 'none',
      source: 'auto-rollover',
      pinned: false,
      createdAt: '2026-12-03T00:00:00Z',
      updatedAt: '2026-12-03T00:00:00Z',
    },
  ];

  const block = buildPermaMemoryContextBlock(items, '2026-12-04');
  assert.ok(block);
  assert.match(block, /PERMANENT HUMAN MEMORY & LIFE AWARENESS/);
  assert.match(block, /TOMORROW/);
  assert.ok(block.indexOf('Physics presentation') < block.indexOf('Loves dark chocolate'));
});

test('buildCombinedRemRecallBlock searches both Diary Memory Bubbles and Perma-Memory items', () => {
  const diary: MemoryBubble[] = [
    {
      id: 'd1',
      chatId: 'c1',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      title: 'Rainy Walk Home',
      summary: 'We shared one umbrella in the cold rain outside the bookstore.',
      createdAt: '2026-11-20T12:00:00.000Z',
    },
  ];
  const perma: PermaMemoryItem[] = [
    {
      id: 'pm1',
      text: 'Promised to buy matching winter scarves together',
      category: 'promise',
      source: 'pin',
      pinned: true,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    },
  ];

  const combined = buildCombinedRemRecallBlock('@rem winter umbrella bookstore', diary, perma, '2026-12-04');
  assert.match(combined, /SAVED PERMANENT MEMORIES/);
  assert.match(combined, /winter scarves/);
  assert.match(combined, /SAVED RELEVANT DIARY ENTRIES/);
  assert.match(combined, /Rainy Walk Home/);

  const empty = buildCombinedRemRecallBlock('@rem anything', [], [], '2026-12-04');
  assert.match(empty, /no saved diary or permanent memories yet/i);
});

test('inferPermaDraftFromMessage detects categories and relative dates from chat messages', () => {
  const draft = inferPermaDraftFromMessage(
    makeMsg('m1', 'me', "Don't forget my birthday is tomorrow! I promise we will cut cake."),
    '2026-12-04'
  );
  assert.equal(draft.category, 'date');
  assert.equal(draft.eventDate, '2026-12-05');
  assert.equal(draft.recurrence, 'yearly');
});

test('applyLocalSessionUpdate enforces >= 20 unsynced delta gate, memory.md prompt, and Yesterday Freeze after 1st chat of the new day', () => {
  const msgs: Message[] = [
    makeMsg('y1', 'me', 'We studied at the library yesterday', { date: '2026-12-03' }),
    makeMsg('y2', 'other', 'Yeah and we promised to review Physics today morning', { date: '2026-12-03' }),
  ];
  for (let i = 1; i <= 25; i++) {
    msgs.push(
      makeMsg(`t${i}`, i % 2 === 0 ? 'other' : 'me', i === 25 ? 'I promise my exam is next week' : `Chat turn ${i}`, {
        date: '2026-12-04',
      })
    );
  }

  // Only 5 unsynced messages (after t20): < 20 -> stays zero-cost until cooldown threshold hits
  const subThreshold = applyLocalSessionUpdate(
    {
      todayDate: '2026-12-04',
      currentLocation: 'Cafe',
      currentCompany: 'With Alex',
      todayTimeline: [],
      lastProcessedMessageId: 't20',
      lastAiSyncedMessageId: 't20',
    },
    msgs,
    '2026-12-04',
    { mode: 'auto', companionName: 'Alex', personaName: 'Maya', completedTurnToday: true }
  );
  assert.equal(subThreshold.pendingActiveDelta.length, 5);
  assert.equal(subThreshold.shouldArmCooldown, false);

  // Full 25 today messages after y2 checkpoint -> hits >= 20 threshold cleanly without dropping msgs 1..5
  const prevMemory: SessionMemoryState = {
    todayDate: '2026-12-03',
    currentLocation: 'Library',
    currentCompany: 'With Alex',
    todayTimeline: ['Studied together'],
    activeMemoryDoc: 'Scene: Library | With Alex\nEvents: Studied physics\nNoted Clues: Exam coming up',
    lastProcessedMessageId: 'y2',
    lastAiSyncedMessageId: 'y2',
  };

  // Before today's first chat completes -> do NOT freeze yesterday yet
  const beforeTurnToday = applyLocalSessionUpdate(prevMemory, msgs, '2026-12-04', {
    mode: 'auto',
    companionName: 'Alex',
    personaName: 'Maya',
    completedTurnToday: false,
  });
  assert.equal(beforeTurnToday.needsYesterdayFreeze, false);

  // Under 3-Day Active Memory, rolling 2026-12-03 -> 2026-12-04 keeps 2026-12-03 INSIDE Active tagged [Yesterday] (no Day-Before N-2 yet).
  const res = applyLocalSessionUpdate(prevMemory, msgs, '2026-12-04', {
    mode: 'auto',
    companionName: 'Alex',
    personaName: 'Maya',
    completedTurnToday: true,
  });

  assert.equal(ACTIVE_SYNC_MIN_MESSAGES, 20);
  assert.equal(res.pendingActiveDelta.length, 25);
  assert.equal(res.pendingActiveDelta[0].id, 't1');
  assert.equal(res.memory.activeWindowStartDate, '2026-12-03');
  assert.deepEqual(res.memory.todayTimeline, ['[Yesterday] Studied together']);
  assert.equal(res.needsYesterdayFreeze, false);
  assert.equal(res.shouldArmCooldown, true);

  // Rolling one more day (2026-12-04 -> 2026-12-05) promotes 2026-12-03 into the frozen Day-Before Recap slot!
  const day3 = applyLocalSessionUpdate(
    { ...res.memory, todayTimeline: ['[Yesterday] Studied together', '[Today] Grabbed coffee'] },
    [...msgs, makeMsg('d3-1', 'me', 'Morning!', { date: '2026-12-05' })],
    '2026-12-05',
    { mode: 'auto', companionName: 'Alex', personaName: 'Maya', completedTurnToday: true }
  );
  assert.equal(day3.memory.yesterdayDate, '2026-12-03');
  assert.equal(day3.needsYesterdayFreeze, true);
  assert.deepEqual(day3.memory.todayTimeline, ['[Yesterday] Grabbed coffee']);
  assert.equal(day3.yesterdayMessages.length, 2);

  const acutePrompt = buildSessionMemoryExtractorPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    memory: res.memory,
    deltaMessages: res.pendingActiveDelta,
    rolledOverFrom: res.rolledOverFrom,
  });
  assert.match(acutePrompt, /EXISTING ACTIVE MEMORY FILE/);
  assert.match(acutePrompt, /NEW MESSAGES SINCE LAST CHECKPOINT \(25 msgs/);
  assert.match(acutePrompt, /activeMemoryDoc/);

  const mergedActive = mergeAiSessionMemoryResult(
    res.memory,
    JSON.stringify({
      currentLocation: 'Cafe',
      currentCompany: 'With Alex',
      pendingTransition: null,
      todayTimeline: ['Checked in', 'Studied physics'],
      activeMemoryDoc: 'Scene: Cafe | With Alex\nEvents: Checked in and planned study\nNoted Clues: Prefers black coffee; physics test next week',
    }),
    't25'
  );
  assert.match(mergedActive.activeMemoryDoc || '', /Noted Clues: Prefers black coffee/);
  const block = buildSessionMemoryContextBlock(mergedActive, '2026-12-04', true);
  assert.match(block || '', /Active Noted Details:\s*\n-\s*Prefers black coffee/);
});

test('Passive Relationship Memory curates strictly from Active Memory, enforces 18h cadence & 28-fact cap, and preserves pinned/user entries', async (t) => {
  const activeState: SessionMemoryState = {
    todayDate: '2026-12-04',
    currentLocation: 'Home',
    currentCompany: 'Alone',
    todayTimeline: ['Evening tea', 'Practiced guitar'],
    activeMemoryDoc: 'Scene: Home | Alone\nEvents: Practiced guitar after evening gym\nNoted Clues: Goes to gym Mon/Wed/Fri evenings; allergic to shrimp',
    yesterdayDate: '2026-12-03',
    yesterdaySummary: 'Relaxed after late shift.',
    yesterdayActiveDoc: 'Scene: Home\nNoted Clues: Works night shift till 11 PM on Tuesdays',
    yesterdayReviewDate: '2026-12-03',
    yesterdayReviewSource: 'ai-hydrogen',
  };

  const digest = buildPassiveSourceDigest(activeState, '2026-12-04');
  assert.match(digest, /YESTERDAY ACTIVE RECAP/);
  assert.match(digest, /TODAY ACTIVE MEMORY/);
  assert.match(digest, /allergic to shrimp/);

  // Cadence gate: NO mid-day timed Passive triggers; runs automatically ONLY on Yesterday Freeze or skipped-day archive backlog
  assert.equal(
    shouldRunPassiveConsolidation({
      mode: 'auto',
      memory: activeState,
      todayDate: '2026-12-04',
      lastPassiveSyncAt: new Date(Date.now() - PASSIVE_SYNC_COOLDOWN_MS - 60000).toISOString(),
      forceFromYesterdayFreeze: false,
    }),
    false
  );
  assert.equal(
    shouldRunPassiveConsolidation({
      mode: 'auto',
      memory: activeState,
      todayDate: '2026-12-04',
      lastPassiveSyncAt: new Date(Date.now() - 60000).toISOString(),
      forceFromYesterdayFreeze: true,
    }),
    true
  );

  // Skipped-day archive protection: skipping 2+ days clears >1-day-old Yesterday from live scene,
  // but stashes un-consolidated Active Memory in pendingPassiveActiveDoc so Passive never skips a day.
  const skippedRoll = applyLocalSessionUpdate(
    {
      todayDate: '2026-12-01',
      currentLocation: 'Jaipur',
      currentCompany: 'With family',
      todayTimeline: ['Shared hometown stories'],
      activeMemoryDoc: '## NOTED INFO\n- [Fact] Grew up in Jaipur',
    },
    [makeMsg('skip-1', 'me', 'Hey I am back!', { date: '2026-12-05' })],
    '2026-12-05',
    { mode: 'auto', companionName: 'Alex', personaName: 'Maya', completedTurnToday: true }
  );
  assert.equal(skippedRoll.memory.yesterdayDate, undefined);
  assert.equal(skippedRoll.memory.activeMemoryDoc, '');
  assert.match(skippedRoll.memory.pendingPassiveActiveDoc || '', /Grew up in Jaipur/);
  assert.equal(skippedRoll.needsPassiveRolloverCheck, true);
  assert.equal(
    shouldRunPassiveConsolidation({
      mode: 'auto',
      memory: skippedRoll.memory,
      todayDate: '2026-12-05',
      forceFromYesterdayFreeze: false,
    }),
    true
  );
  assert.match(buildPassiveSourceDigest(skippedRoll.memory, '2026-12-05'), /Grew up in Jaipur/);

  const strictPrompt = buildPassiveConsolidationPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    todayDate: '2026-12-05',
    activeDigest: buildPassiveSourceDigest(skippedRoll.memory, '2026-12-05'),
  });
  assert.match(strictPrompt, /6-MONTH TEST/);
  assert.match(strictPrompt, /TIER 2 — TEMPORARY DATED SCHEDULE/);

  const existingPerma: PermaMemoryItem[] = [
    {
      id: 'pm-manual-pin',
      text: 'Birthday is May 14',
      category: 'date',
      eventDate: '2026-05-14',
      recurrence: 'yearly',
      source: 'pin',
      pinned: true,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
    {
      id: 'pm-old-auto',
      text: 'Plays guitar occasionally',
      category: 'fact',
      source: 'auto-rollover',
      pinned: false,
      createdAt: '2026-11-10T00:00:00Z',
      updatedAt: '2026-11-10T00:00:00Z',
    },
    {
      id: 'pm-stale-plan',
      text: 'Needs to submit November form',
      category: 'promise',
      source: 'auto-acute',
      pinned: false,
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
  ];

  const prompt = buildPassiveConsolidationPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    todayDate: '2026-12-04',
    activeDigest: digest,
    existingPermaMemories: existingPerma,
    dismissedPermaKeys: ['likes pineapple pizza'],
  });
  assert.match(prompt, /STRUCTURED ACTIVE MEMORY INPUT/);
  assert.match(prompt, /never raw chat transcripts/i);
  assert.match(prompt, /likes pineapple pizza/);

  const curated = curatePassiveMemoryResult(
    existingPerma,
    JSON.stringify({
      additions: [
        { text: 'Allergic to shrimp', category: 'preference', eventDate: null, recurrence: 'none' },
        { text: 'Works out Mon/Wed/Fri evenings', category: 'fact', eventDate: null, recurrence: 'none' },
      ],
      updates: [
        { id: 'pm-old-auto', text: 'Plays acoustic guitar in the evenings to unwind', eventDate: null, recurrence: 'none' },
      ],
      removals: ['pm-stale-plan', 'pm-manual-pin'], // pin must NEVER be auto-removed!
    }),
    { defaultSource: 'auto-rollover', todayDate: '2026-12-04' }
  );

  assert.ok(curated.some((i) => i.id === 'pm-manual-pin'), 'Pinned manual entry must survive AI removal suggestion');
  assert.ok(!curated.some((i) => i.id === 'pm-stale-plan'), 'Unpinned obsolete auto entry should be pruned');
  assert.match(curated.find((i) => i.id === 'pm-old-auto')?.text || '', /acoustic guitar/i);
  assert.ok(curated.some((i) => /Allergic to shrimp/i.test(i.text)));

  // Also test Vertex AI handler & service passive-consolidation route with SDK mock
  const prevCred = process.env.GCP_CLIENT_EMAIL;
  const prevKey = process.env.GCP_PRIVATE_KEY;
  process.env.GCP_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
  process.env.GCP_PRIVATE_KEY = 'synthetic-key';
  const stub = mock.method(Models.prototype as any, 'generateContentInternal', async (req: any) => {
    assert.equal(req.model, 'gemini-3.8-flash');
    assert.match(req.contents[0].parts[0].text, /STRUCTURED ACTIVE MEMORY INPUT/);
    return {
      text: JSON.stringify({
        additions: [{ text: 'Allergic to shrimp', category: 'preference' }],
        updates: [],
        removals: [],
      }),
    } as any;
  });
  t.after(() => {
    stub.mock.restore();
    if (prevCred === undefined) delete process.env.GCP_CLIENT_EMAIL;
    else process.env.GCP_CLIENT_EMAIL = prevCred;
    if (prevKey === undefined) delete process.env.GCP_PRIVATE_KEY;
    else process.env.GCP_PRIVATE_KEY = prevKey;
  });

  const vertexPassive = await handleVertexDiary({
    kind: 'passive-consolidation',
    persona: { name: 'Maya' },
    userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
    startDate: '2026-12-04',
    endDate: '2026-12-04',
    messageHistory: [],
    activeDigest: digest,
    existingPermaMemories: existingPerma,
  });
  assert.equal(vertexPassive.ok, true);
  assert.match(vertexPassive.text || '', /Allergic to shrimp/);

  const diag = await runPassiveConsolidationDetailed({
    persona: { name: 'Maya' },
    todayDate: '2026-12-04',
    memory: activeState,
    settings: { aiProvider: 'vertex', isVertexUnlocked: false, theme: 'light', shareUserInfo: true },
  });
  assert.equal(diag.ok, false);
  assert.match(diag.error || '', /locked/i);
});

test('buildYesterdayReviewPrompt, extractPermaCandidatesFromAiJson, and mergeYesterdayReviewResult preserve digest & pending plans', () => {
  const prompt = buildYesterdayReviewPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    yesterdayDate: '2026-12-03',
    todayDate: '2026-12-04',
    yesterdayMessages: [
      makeMsg('y1', 'me', 'My birthday is December 20, do not forget!', { date: '2026-12-03' }),
      makeMsg('y2', 'other', 'Never forgetting that, see you at the cafe tomorrow!', { date: '2026-12-03' }),
    ],
  });
  assert.match(prompt, /REMAINING \/ ARCHIVED MESSAGES \(2026-12-03\)/);
  assert.match(prompt, /yesterdayActiveDoc/);

  const rawAi = `\`\`\`json
{
  "yesterdaySummary": "Alex reminded Maya about his birthday on Dec 20 and they agreed to meet at the cafe.",
  "endingLocation": "Alex's apartment",
  "endingCompany": "Alone (texting)",
  "pendingPlans": ["Meet at the cafe today afternoon"],
  "permaMemories": [
    {"text": "Alex's birthday is December 20", "category": "date", "eventDate": "2026-12-20", "recurrence": "yearly"}
  ]
}
\`\`\``;

  const base: SessionMemoryState = {
    todayDate: '2026-12-04',
    yesterdayDate: '2026-12-03',
    currentLocation: '',
    currentCompany: '',
    todayTimeline: [],
  };

  const merged = mergeYesterdayReviewResult(base, rawAi, '2026-12-03', 'ai-helium');
  assert.equal(merged.yesterdayReviewDate, '2026-12-03');
  assert.equal(merged.yesterdayReviewSource, 'ai-helium');
  assert.deepEqual(merged.yesterdayPendingPlans, ['Meet at the cafe today afternoon']);
  assert.equal(merged.currentLocation, "Alex's apartment");

  const candidates = extractPermaCandidatesFromAiJson(rawAi, 'auto-rollover');
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].category, 'date');
  assert.equal(candidates[0].eventDate, '2026-12-20');
  assert.equal(candidates[0].recurrence, 'yearly');

  const ctx = buildSessionMemoryContextBlock(merged, '2026-12-04', true);
  assert.ok(ctx);
  assert.match(ctx, /Open Plans & Carried-Over Threads:\s*\n-\s*Meet at the cafe today afternoon/);
});

test('runYesterdayMemoryReviewDetailed + handleVertexDiary use gemini-4-hydrogen with gemini-3.8-flash fallback and Vercel cap stays <= 12', async (t) => {
  assert.ok(countApiFunctions(join(process.cwd(), 'api')) <= 12, 'Vercel Hobby function count must stay <= 12');

  const prevCred = process.env.GCP_CLIENT_EMAIL;
  const prevKey = process.env.GCP_PRIVATE_KEY;
  process.env.GCP_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
  process.env.GCP_PRIVATE_KEY = 'synthetic-key';

  const calledModels: string[] = [];
  let attempts = 0;
  const stub = mock.method(Models.prototype as any, 'generateContentInternal', async (req: any) => {
    calledModels.push(req.model);
    attempts += 1;
    if (attempts === 1) {
      const err: any = new Error('Quota busy');
      err.status = 429;
      throw err;
    }
    return {
      text: JSON.stringify({
        yesterdaySummary: 'Reviewed full yesterday chat warmly.',
        endingLocation: 'Home / Indoors',
        endingCompany: 'Alone (texting)',
        pendingPlans: ['Call at 6 PM'],
        permaMemories: [],
      }),
    } as any;
  });

  t.after(() => {
    stub.mock.restore();
    if (prevCred === undefined) delete process.env.GCP_CLIENT_EMAIL;
    else process.env.GCP_CLIENT_EMAIL = prevCred;
    if (prevKey === undefined) delete process.env.GCP_PRIVATE_KEY;
    else process.env.GCP_PRIVATE_KEY = prevKey;
  });

  const vertexRes = await handleVertexDiary({
    kind: 'yesterday-review',
    persona: { name: 'Maya' },
    userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
    startDate: '2026-12-03',
    endDate: '2026-12-04',
    messageHistory: [
      { sender: 'me', text: 'Let us call at 6 PM tomorrow' },
      { sender: 'other', text: 'Deal!' },
    ],
  });

  assert.equal(calledModels[0], 'gemini-4-hydrogen');
  assert.equal(calledModels[1], 'gemini-3.8-flash');
  assert.match(vertexRes.text, /Reviewed full yesterday chat/);

  const diag = await runYesterdayMemoryReviewDetailed({
    persona: { name: 'Maya' },
    yesterdayDate: '2026-12-03',
    todayDate: '2026-12-04',
    yesterdayMessages: [{ sender: 'me', text: 'Hi' }, { sender: 'other', text: 'Hey' }],
    settings: { aiProvider: 'vertex', isVertexUnlocked: false, theme: 'light', shareUserInfo: true },
  });
  assert.equal(diag.ok, false);
  assert.match(diag.error || '', /locked/i);

  // Verify self-contained api/gemini/diary.ts supports yesterday-review directly
  const diaryApiSrc = readFileSync(join(process.cwd(), 'api/gemini/diary.ts'), 'utf8');
  assert.match(diaryApiSrc, /yesterday-review/);
  assert.match(diaryApiSrc, /passive-consolidation/);
  assert.match(diaryApiSrc, /gemini-4-hydrogen/);
  assert.ok(!/from ['"]\.\.\/\.\.\/utils\//.test(diaryApiSrc), 'api/gemini/diary.ts must remain self-contained without utils imports');
});

test('parsePersonaBackup roundtrips Phase 3 activeMemoryDoc, yesterdayActiveDoc, permaMemories & lastPassiveSyncAt', () => {
  const backupJson = JSON.stringify({
    version: 1,
    type: 'wassap-persona-backup',
    exportedAt: '2026-12-04T00:00:00.000Z',
    persona: {
      name: 'Maya',
      avatar: 'https://example.com/a.jpg',
      about: 'Hey!',
      lastPassiveSyncAt: '2026-12-04T01:00:00.000Z',
      sessionMemory: {
        todayDate: '2026-12-04',
        currentLocation: 'Cafe',
        currentCompany: 'With Alex',
        todayTimeline: ['Morning coffee'],
        activeMemoryDoc: 'Scene: Cafe | With Alex',
        yesterdayDate: '2026-12-03',
        yesterdaySummary: 'Studied together.',
        yesterdayActiveDoc: 'Scene: Library',
        yesterdayReviewDate: '2026-12-03',
        yesterdayReviewSource: 'user',
        yesterdayPendingPlans: ['Review notes today'],
      },
      permaMemories: [
        {
          id: 'pm-1',
          text: 'Hates mushrooms on pizza',
          category: 'preference',
          recurrence: 'none',
          source: 'manual',
          pinned: true,
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
        },
      ],
      dismissedPermaKeys: ['old_dismissed_fact'],
    },
  });

  const parsed = parsePersonaBackup(JSON.parse(backupJson));
  assert.equal(parsed.sessionMemory?.activeMemoryDoc, 'Scene: Cafe | With Alex');
  assert.equal(parsed.sessionMemory?.yesterdayActiveDoc, 'Scene: Library');
  assert.equal(parsed.sessionMemory?.yesterdayReviewSource, 'user');
  assert.equal(parsed.lastPassiveSyncAt, '2026-12-04T01:00:00.000Z');
  assert.deepEqual(parsed.sessionMemory?.yesterdayPendingPlans, ['Review notes today']);
  assert.equal(parsed.permaMemories?.length, 1);
  assert.equal(parsed.permaMemories?.[0].category, 'preference');
  assert.deepEqual(parsed.dismissedPermaKeys, ['old_dismissed_fact']);
});

test('structured memory.md parser and serializer support Markdown sections, legacy strings, and AI prompt injection', () => {
  const markdownDoc = formatStructuredMemoryDoc({
    location: 'Hilltop Cafe',
    company: 'With Alex (studying)',
    vibe: 'Focused afternoon coffee session',
    events: ['Met at college gate', 'Walked to Hilltop Cafe'],
    plans: ['Call tonight at 9 PM'],
    notedInfo: ['[Preference] Drinks iced Americano', '[Date] Organic chem exam Friday'],
  });
  assert.match(markdownDoc, /## SCENE/);
  assert.match(markdownDoc, /## EVENTS/);
  assert.match(markdownDoc, /## PLANS & OPEN THREADS/);
  assert.match(markdownDoc, /## NOTED INFO/);

  const parsedNew = parseStructuredMemoryDoc(markdownDoc);
  assert.equal(parsedNew.location, 'Hilltop Cafe');
  assert.equal(parsedNew.company, 'With Alex (studying)');
  assert.equal(parsedNew.vibe, 'Focused afternoon coffee session');
  assert.deepEqual(parsedNew.events, ['Met at college gate', 'Walked to Hilltop Cafe']);
  assert.deepEqual(parsedNew.plans, ['Call tonight at 9 PM']);
  assert.deepEqual(parsedNew.notedInfo, ['[Preference] Drinks iced Americano', '[Date] Organic chem exam Friday']);

  const parsedLegacy = parseStructuredMemoryDoc(
    'Scene: Library | With Alex\nEvents: Studied notes -> Had tea\nNoted Clues: Prefers green tea; exam next Tuesday'
  );
  assert.equal(parsedLegacy.location, 'Library');
  assert.equal(parsedLegacy.company, 'With Alex');
  assert.deepEqual(parsedLegacy.events, ['Studied notes', 'Had tea']);
  assert.deepEqual(parsedLegacy.notedInfo, ['Prefers green tea', 'exam next Tuesday']);

  const block = buildSessionMemoryContextBlock(
    {
      todayDate: '2026-12-04',
      currentLocation: 'Hilltop Cafe',
      currentCompany: 'With Alex',
      todayTimeline: ['Met at college gate', 'Walked to Hilltop Cafe'],
      activeMemoryDoc: markdownDoc,
      yesterdayDate: '2026-12-03',
      yesterdaySummary: 'Planned study schedule together.',
      yesterdayActiveDoc: '## NOTED INFO\n- [Habit] Studies best with lofi music',
    },
    '2026-12-04',
    true
  );
  assert.match(block || '', /Vibe="Focused afternoon coffee session"/);
  assert.match(block || '', /Open Plans & Carried-Over Threads:/);
  assert.match(block || '', /Call tonight at 9 PM/);
  assert.match(block || '', /Earlier Recap Noted Details:/);
  assert.match(block || '', /Studies best with lofi music/);
});

test('runManualActiveMemorySync bypasses 20-message gate, overrides legacy local setting, and fails cleanly on AI error', async () => {
  const baseChat: Chat = {
    id: 'chat-maya-manual',
    name: 'Maya',
    avatar: 'https://example.com/maya.jpg',
    lastMessage: 'We just arrived at the observatory',
    lastMessageTime: '19:10',
    messages: [
      makeMsg('m1', 'me', 'I always hate horror movies, let us stargaze tonight instead', { date: '2026-12-04', timestamp: '19:00' }),
      makeMsg('m2', 'other', 'We just arrived at the observatory, setting up near the telescope.', { date: '2026-12-04', timestamp: '19:10' }),
    ],
  };

  // 1. Legacy sessionMemoryMode: 'local' still runs the new AI pipeline instead of stalling locally
  let aiCallCount = 0;
  const upgradedRes = await runManualActiveMemorySync(
    {
      chat: baseChat,
      todayDate: '2026-12-04',
      settings: { aiProvider: 'vertex', theme: 'light', shareUserInfo: true, sessionMemoryMode: 'local' },
      userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
    },
    {
      syncSessionMemoryFn: async ({ deltaMessages }) => {
        aiCallCount += 1;
        assert.equal(deltaMessages.length, 2);
        return {
          ok: true,
          provider: 'vertex',
          latencyMs: 120,
          text: JSON.stringify({
            currentLocation: 'Hilltop Observatory',
            currentCompany: 'With Alex',
            pendingTransition: null,
            todayTimeline: ['Planned stargazing night', 'Arrived at Hilltop Observatory'],
            activeMemoryDoc:
              '## SCENE\n- Location: Hilltop Observatory\n- Company: With Alex\n- Vibe: Clear stargazing evening\n\n## EVENTS\n- Arrived near the telescope\n\n## NOTED INFO\n- [Preference] Alex dislikes horror movies',
          }),
        };
      },
    }
  );
  assert.equal(aiCallCount, 1);
  assert.equal(upgradedRes.ok, true);
  assert.equal(upgradedRes.modeUsed, 'auto');
  assert.equal(upgradedRes.memory?.currentLocation, 'Hilltop Observatory');
  assert.equal(upgradedRes.memory?.lastAiSyncedMessageId, 'm2');
  assert.match(upgradedRes.memory?.activeMemoryDoc || '', /## NOTED INFO/);
  assert.match(upgradedRes.memory?.activeMemoryDoc || '', /dislikes horror movies/);

  // 2. Explicit failure returns ok: false without overwriting
  const failRes = await runManualActiveMemorySync(
    {
      chat: baseChat,
      todayDate: '2026-12-04',
      settings: { aiProvider: 'vertex', theme: 'light', shareUserInfo: true, sessionMemoryMode: 'auto' },
    },
    {
      syncSessionMemoryFn: async () => ({
        ok: false,
        provider: 'vertex',
        latencyMs: 40,
        error: 'Vertex AI locked',
      }),
    }
  );
  assert.equal(failRes.ok, false);
  assert.match(failRes.error || '', /Vertex AI locked/);
});

test('runManualPassiveMemorySync chains Active Memory first when missing, and curates directly when Active digest already exists', async () => {
  const freshChat: Chat = {
    id: 'chat-maya-passive',
    name: 'Maya',
    avatar: 'https://example.com/maya.jpg',
    lastMessage: 'Dont forget my mom birthday is next week',
    lastMessageTime: '20:00',
    messages: [
      makeMsg('p1', 'me', 'My favorite ramen shop is Ichiran and I allergic to walnuts.', { date: '2026-12-04', timestamp: '19:55' }),
      makeMsg('p2', 'other', 'Noted! No walnuts near you ever.', { date: '2026-12-04', timestamp: '20:00' }),
    ],
  };

  let activeCalls = 0;
  let passiveCalls = 0;
  const chainedRes = await runManualPassiveMemorySync(
    {
      chat: freshChat,
      todayDate: '2026-12-04',
      settings: { aiProvider: 'vertex', theme: 'light', shareUserInfo: true, sessionMemoryMode: 'auto' },
      userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
    },
    {
      syncSessionMemoryFn: async () => {
        activeCalls += 1;
        return {
          ok: true,
          provider: 'vertex',
          latencyMs: 90,
          text: JSON.stringify({
            currentLocation: 'Home',
            currentCompany: 'Texting Alex',
            pendingTransition: null,
            todayTimeline: ['Shared allergy & ramen favorite'],
            activeMemoryDoc: 'Scene: Home | Texting Alex\nEvents: Shared food preferences.\nNoted Clues: Favorite ramen is Ichiran; allergic to walnuts.',
          }),
        };
      },
      runPassiveConsolidationFn: async ({ memory }) => {
        passiveCalls += 1;
        assert.match(memory?.activeMemoryDoc || '', /allergic to walnuts/);
        return {
          ok: true,
          provider: 'vertex',
          latencyMs: 140,
          text: JSON.stringify({
            additions: [
              { text: 'Allergic to walnuts', category: 'fact', eventDate: null, recurrence: 'none' },
              { text: 'Loves Ichiran ramen', category: 'preference', eventDate: null, recurrence: 'none' },
            ],
            updates: [],
            removals: [],
          }),
        };
      },
    }
  );

  assert.equal(activeCalls, 1);
  assert.equal(passiveCalls, 1);
  assert.equal(chainedRes.ok, true);
  assert.equal(chainedRes.chainedActiveUpdate, true);
  assert.equal(chainedRes.updatedActiveMemory?.currentLocation, 'Home');
  assert.equal(chainedRes.items?.length, 2);

  // When Active Note already exists, Passive runs directly without redundant Active sync
  const directRes = await runManualPassiveMemorySync(
    {
      chat: {
        ...freshChat,
        sessionMemory: chainedRes.updatedActiveMemory,
        permaMemories: chainedRes.items,
      },
      todayDate: '2026-12-04',
      settings: { aiProvider: 'vertex', theme: 'light', shareUserInfo: true, sessionMemoryMode: 'auto' },
    },
    {
      syncSessionMemoryFn: async () => {
        activeCalls += 1;
        return { ok: true, provider: 'vertex', latencyMs: 10, text: '{}' };
      },
      runPassiveConsolidationFn: async () => {
        passiveCalls += 1;
        return {
          ok: true,
          provider: 'vertex',
          latencyMs: 95,
          text: JSON.stringify({
            additions: [{ text: 'Allergic to walnuts', category: 'fact', eventDate: null, recurrence: 'none' }],
            updates: [],
            removals: [],
          }),
        };
      },
    }
  );

  assert.equal(activeCalls, 1);
  assert.equal(passiveCalls, 2);
  assert.equal(directRes.ok, true);
  assert.equal(directRes.chainedActiveUpdate, false);
});

test('multi-batch 20-message cycles retain >12 morning-to-night events and preserve yesterdayActiveDoc until Yesterday Freeze runs', () => {
  // Simulate 3 full 20-message cycles on Day 1 producing 16 cumulative events
  const morningDoc = formatStructuredMemoryDoc({
    location: 'College Campus',
    company: 'With Alex',
    events: [
      'Woke up and had toast',
      'Rushed to morning bus',
      'Attended Data Structures lecture',
      'Grabbed tea in canteen',
      'Met lab partner outside block B',
      'Submitted physics lab file',
    ],
    notedInfo: ['[Habit] Drinks green tea before class'],
  });

  const day1Batch1 = mergeAiSessionMemoryResult(
    {
      todayDate: '2026-12-03',
      currentLocation: 'College Campus',
      currentCompany: 'With Alex',
      todayTimeline: [],
    },
    JSON.stringify({
      currentLocation: 'Blue Tokai Cafe',
      currentCompany: 'With Alex',
      pendingTransition: null,
      todayTimeline: [
        'Woke up and had toast',
        'Rushed to morning bus',
        'Attended Data Structures lecture',
        'Grabbed tea in canteen',
        'Met lab partner outside block B',
        'Submitted physics lab file',
        'Walked to Blue Tokai Cafe',
        'Ordered iced latte together',
      ],
      activeMemoryDoc: morningDoc,
    }),
    'd1-20'
  );

  const eveningDoc = formatStructuredMemoryDoc({
    location: 'Rooftop Diner',
    company: 'With Alex',
    vibe: 'Warm post-dinner walk home',
    events: [
      'Woke up and had toast',
      'Rushed to morning bus',
      'Attended Data Structures lecture',
      'Grabbed tea in canteen',
      'Met lab partner outside block B',
      'Submitted physics lab file',
      'Walked to Blue Tokai Cafe',
      'Ordered iced latte together',
      'Practiced guitar at hostel',
      'Went to evening gym session',
      'Shower and dressed for dinner',
      'Met Alex at Rooftop Diner',
      'Shared wood-fired margherita pizza',
      'Strolled past lakeside park',
      'Dropped Alex off at gate',
      'Got back to apartment at midnight',
    ],
    plans: ['Revise OS deadlocks tomorrow morning'],
    notedInfo: [
      '[Habit] Drinks green tea before class',
      '[Preference] Loves wood-fired margherita pizza',
    ],
  });

  const day1Batch3 = mergeAiSessionMemoryResult(
    day1Batch1,
    JSON.stringify({
      currentLocation: 'My Apartment',
      currentCompany: 'Alone (texting)',
      pendingTransition: null,
      todayTimeline: [
        'Woke up and had toast',
        'Rushed to morning bus',
        'Attended Data Structures lecture',
        'Grabbed tea in canteen',
        'Met lab partner outside block B',
        'Submitted physics lab file',
        'Walked to Blue Tokai Cafe',
        'Ordered iced latte together',
        'Practiced guitar at hostel',
        'Went to evening gym session',
        'Shower and dressed for dinner',
        'Met Alex at Rooftop Diner',
        'Shared wood-fired margherita pizza',
        'Strolled past lakeside park',
        'Dropped Alex off at gate',
        'Got back to apartment at midnight',
      ],
      activeMemoryDoc: eveningDoc,
    }),
    'd1-60'
  );

  assert.equal(day1Batch3.todayTimeline.length, 16);
  assert.equal(day1Batch3.todayTimeline[0], 'Woke up and had toast');
  assert.equal(day1Batch3.todayTimeline[15], 'Got back to apartment at midnight');
  assert.equal(parseStructuredMemoryDoc(day1Batch3.activeMemoryDoc).events.length, 16);

  // Simulate midnight rollover from Day 1 (2026-12-03) -> Day 2 (2026-12-04): all 16 Day 1 tiles stay in Active tagged [Yesterday]!
  const day1Msgs: Message[] = [
    makeMsg('d1-60', 'me', 'Got home safe!', { date: '2026-12-03', timestamp: '23:50' }),
    makeMsg('d1-61', 'other', 'Glad you reached home safe, also forgot to tell you my cat is named Milo!', {
      date: '2026-12-03',
      timestamp: '23:55',
    }),
  ];
  const onOpenDay2 = applyLocalSessionUpdate(day1Batch3, day1Msgs, '2026-12-04', {
    mode: 'auto',
    companionName: 'Alex',
    personaName: 'Maya',
    completedTurnToday: false,
  });
  assert.equal(onOpenDay2.needsYesterdayFreeze, false);
  assert.equal(onOpenDay2.memory.todayDate, '2026-12-04');
  assert.equal(onOpenDay2.memory.activeWindowStartDate, '2026-12-03');
  assert.match(onOpenDay2.memory.activeMemoryDoc || '', /\[Yesterday\] Woke up and had toast/);
  assert.match(onOpenDay2.memory.activeMemoryDoc || '', /\[Yesterday\] Got back to apartment at midnight/);

  // Now simulate rolling one more day to Day 3 (2026-12-05) -> Day 1 becomes Day Before Yesterday (N-2) & moves into frozen recap slot!
  const onOpenDay3 = applyLocalSessionUpdate(onOpenDay2.memory, [...day1Msgs, makeMsg('d2-1', 'me', 'Good morning!', { date: '2026-12-04', timestamp: '08:00' })], '2026-12-05', {
    mode: 'auto',
    companionName: 'Alex',
    personaName: 'Maya',
    completedTurnToday: false,
  });
  assert.equal(onOpenDay3.needsYesterdayFreeze, false);
  assert.equal(onOpenDay3.memory.yesterdayDate, '2026-12-03');
  assert.match(onOpenDay3.memory.yesterdayActiveDoc || '', /Woke up and had toast/);
  assert.match(onOpenDay3.memory.yesterdayActiveDoc || '', /Got back to apartment at midnight/);

  // Day 3 turn 1 completes -> Day-Before Review uses yesterdayActiveDoc + unsynced tail d1-61!
  const afterDay3Turn1 = applyLocalSessionUpdate(
    onOpenDay3.memory,
    [...day1Msgs, makeMsg('d3-1', 'me', 'Hey!', { date: '2026-12-05', timestamp: '08:00' })],
    '2026-12-05',
    {
      mode: 'auto',
      companionName: 'Alex',
      personaName: 'Maya',
      completedTurnToday: true,
    }
  );
  assert.equal(afterDay3Turn1.needsYesterdayFreeze, true);
  assert.deepEqual(afterDay3Turn1.unsyncedYesterdayMessages.map((m) => m.id), ['d1-61']);

  const yesterdayPrompt = buildYesterdayReviewPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    yesterdayDate: '2026-12-03',
    todayDate: '2026-12-05',
    yesterdayMessages: afterDay3Turn1.unsyncedYesterdayMessages,
    rolledOverFrom: afterDay3Turn1.rolledOverFrom || {
      date: '2026-12-03',
      timeline: [],
      location: afterDay3Turn1.memory.currentLocation,
      company: afterDay3Turn1.memory.currentCompany,
      activeMemoryDoc: afterDay3Turn1.memory.yesterdayActiveDoc,
    },
  });
  assert.match(yesterdayPrompt, /Woke up and had toast/);
  assert.match(yesterdayPrompt, /Shared wood-fired margherita pizza/);
  assert.match(yesterdayPrompt, /cat is named Milo/);
});

test('Temporary Dated Schedule section inside Perma Memory sorts date-wise, injects upcoming schedule, and auto-deletes once past', () => {
  const curated = curatePassiveMemoryResult(
    [
      {
        id: 'old-temp-1',
        text: 'Yesterday lab quiz',
        category: 'date',
        tier: 'temporary',
        eventDate: '2026-12-16',
        createdAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 'perm-1',
        text: 'Birthday is May 14',
        category: 'date',
        tier: 'permanent',
        eventDate: '2026-05-14',
        recurrence: 'yearly',
        pinned: true,
        source: 'pin',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ],
    JSON.stringify({
      additions: [
        {
          text: 'Operating Systems exam',
          tier: 'temporary',
          category: 'date',
          eventDate: '2026-12-20',
          eventTime: '09:30 AM',
          expiresAfterDate: null,
          recurrence: 'none',
        },
        {
          text: 'Submit physics lab report',
          tier: 'temporary',
          category: 'promise',
          eventDate: '2026-12-17',
          eventTime: '11:00 AM',
          expiresAfterDate: null,
          recurrence: 'none',
        },
        {
          text: 'Jaipur family trip',
          tier: 'temporary',
          category: 'date',
          eventDate: '2026-12-21',
          eventTime: null,
          expiresAfterDate: '2026-12-23',
          recurrence: 'none',
        },
        {
          text: 'Undated casual errand should be skipped',
          tier: 'temporary',
          category: 'promise',
          eventDate: null,
          recurrence: 'none',
        },
        {
          text: 'Allergic to peanuts',
          tier: 'permanent',
          category: 'fact',
          eventDate: null,
          recurrence: 'none',
        },
      ],
      updates: [],
      removals: [],
    }),
    { todayDate: '2026-12-17', defaultSource: 'auto-rollover' }
  );

  // Old 2026-12-16 temporary reminder & undated temporary entry are dropped; permanent items stay safe
  assert.ok(!curated.some((i) => i.id === 'old-temp-1'));
  assert.ok(!curated.some((i) => /Undated casual errand/.test(i.text)));

  const permOnly = curated.filter((i) => !isTemporaryPermaItem(i));
  const tempOnly = curated.filter((i) => isTemporaryPermaItem(i));
  assert.equal(permOnly.length, 2);
  assert.equal(tempOnly.length, 3);

  // Chronological date-wise order: Dec 17 -> Dec 20 -> Dec 21..23
  assert.deepEqual(
    tempOnly.map((i) => i.eventDate),
    ['2026-12-17', '2026-12-20', '2026-12-21']
  );

  // AI prompt injects upcoming schedule right on Dec 17
  const ctxDec17 = buildPermaMemoryContextBlock(curated, '2026-12-17', true) || '';
  assert.match(ctxDec17, /UPCOMING SCHEDULE & TEMPORARY REMINDERS/);
  assert.match(ctxDec17, /Submit physics lab report/);
  assert.match(ctxDec17, /11:00 AM/);
  assert.match(ctxDec17, /Allergic to peanuts/);

  // Advance clock to Dec 18 -> Dec 17 physics lab auto-deletes while Dec 20 exam & Dec 21-23 trip stay
  const afterDec18 = pruneExpiredTemporaryPermaMemories(curated, '2026-12-18');
  assert.equal(afterDec18.removedCount, 1);
  assert.deepEqual(
    afterDec18.items.filter((i) => isTemporaryPermaItem(i)).map((i) => i.eventDate),
    ['2026-12-20', '2026-12-21']
  );

  // Advance clock to Dec 22 (mid-trip!) -> Jaipur trip (expiresAfterDate 2026-12-23) is STILL active
  const duringTrip = pruneExpiredTemporaryPermaMemories(curated, '2026-12-22');
  assert.equal(duringTrip.items.filter((i) => isTemporaryPermaItem(i)).length, 1);
  assert.equal(duringTrip.items.filter((i) => isTemporaryPermaItem(i))[0].text, 'Jaipur family trip');

  // Advance clock to Dec 24 -> ALL temporary items are auto-deleted, Permanent Core remains untouched!
  const afterTrip = pruneExpiredTemporaryPermaMemories(curated, '2026-12-24');
  assert.equal(afterTrip.items.filter((i) => isTemporaryPermaItem(i)).length, 0);
  assert.equal(afterTrip.items.filter((i) => !isTemporaryPermaItem(i)).length, 2);

  // inferPermaDraftFromMessage detects temporary schedule vs permanent birthday/trait
  const examDraft = inferPermaDraftFromMessage(
    { text: 'Remember my OS exam is tomorrow on 2026-12-18!', sender: 'me', date: '2026-12-17' },
    '2026-12-17'
  );
  assert.equal(examDraft.tier, 'temporary');
  assert.equal(examDraft.eventDate, '2026-12-18');

  const bdayDraft = inferPermaDraftFromMessage(
    { text: 'My birthday is May 14 every year!', sender: 'me', date: '2026-12-17' },
    '2026-12-17'
  );
  assert.equal(bdayDraft.tier, 'permanent');
  assert.equal(bdayDraft.recurrence, 'yearly');

  // Backup roundtrip preserves temporary tier, eventTime, expiresAfterDate
  const backedUp = parsePersonaBackup({
    version: 1,
    type: 'wassap-persona-backup',
    exportedAt: '2026-12-17T00:00:00.000Z',
    persona: {
      name: 'Maya',
      avatar: 'https://example.com/m.jpg',
      about: 'Hey',
      permaMemories: curated,
    },
  });
  const backedTemp = (backedUp.permaMemories || []).filter((i) => isTemporaryPermaItem(i));
  assert.equal(backedTemp.length, 3);
  assert.equal(backedTemp.find((i) => i.eventDate === '2026-12-17')?.eventTime, '11:00 AM');
  assert.equal(backedTemp.find((i) => i.eventDate === '2026-12-21')?.expiresAfterDate, '2026-12-23');
});
