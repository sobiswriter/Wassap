import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import type { MemoryBubble, Message, PermaMemoryItem, SessionMemoryState } from '../types';
import {
  buildCombinedRemRecallBlock,
  buildPermaMemoryContextBlock,
  inferPermaDraftFromMessage,
  mergePermaMemories,
  normalizePermaMemoryKey,
  resolvePermaDateCountdown,
} from '../utils/permaMemory';
import {
  applyLocalSessionUpdate,
  buildSessionMemoryContextBlock,
  buildSessionMemoryExtractorPrompt,
  buildYesterdayReviewPrompt,
  extractPermaCandidatesFromAiJson,
  mergeYesterdayReviewResult,
} from '../utils/sessionMemory';
import { parsePersonaBackup } from '../utils/personaBackup';
import { handleVertexDiary } from '../server/vertexHandler';
import { runYesterdayMemoryReviewDetailed } from '../services/geminiService';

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

test('applyLocalSessionUpdate enforces 20-msg acute window, perma cue trigger, and yesterday AI review gate', () => {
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

  const prevMemory: SessionMemoryState = {
    todayDate: '2026-12-03',
    currentLocation: 'Library',
    currentCompany: 'With Alex',
    todayTimeline: ['Studied together'],
    lastProcessedMessageId: 't23',
    lastAiSyncedMessageId: 't23',
  };

  const res = applyLocalSessionUpdate(prevMemory, msgs, '2026-12-04', {
    mode: 'auto',
    companionName: 'Alex',
    personaName: 'Maya',
  });

  assert.equal(res.acuteMessages.length, 20);
  assert.equal(res.acuteMessages[0].id, 't6');
  assert.equal(res.yesterdayMessages.length, 2);
  assert.equal(res.needsYesterdayAiReview, true);
  // t24 + t25 = 2 messages with perma cue "promise" / "exam" -> triggers acute sync at >= 2!
  assert.equal(res.shouldAiSync, true);

  const acutePrompt = buildSessionMemoryExtractorPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    memory: res.memory,
    deltaMessages: res.acuteMessages,
    rolledOverFrom: res.rolledOverFrom,
    existingPermaMemories: [{ text: 'Drinks black coffee', category: 'preference' }],
  });
  assert.match(acutePrompt, /UP TO LAST 20 MESSAGES/);
  assert.match(acutePrompt, /ALREADY KNOWN PERMANENT FACTS/);
  assert.match(acutePrompt, /Drinks black coffee/);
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
  assert.match(prompt, /YESTERDAY'S CONVERSATION \(2026-12-03\)/);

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

  const merged = mergeYesterdayReviewResult(base, rawAi, '2026-12-03', 'ai-hydrogen');
  assert.equal(merged.yesterdayReviewDate, '2026-12-03');
  assert.equal(merged.yesterdayReviewSource, 'ai-hydrogen');
  assert.deepEqual(merged.yesterdayPendingPlans, ['Meet at the cafe today afternoon']);
  assert.equal(merged.currentLocation, "Alex's apartment");

  const candidates = extractPermaCandidatesFromAiJson(rawAi, 'auto-rollover');
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].category, 'date');
  assert.equal(candidates[0].eventDate, '2026-12-20');
  assert.equal(candidates[0].recurrence, 'yearly');

  const ctx = buildSessionMemoryContextBlock(merged, '2026-12-04', true);
  assert.ok(ctx);
  assert.match(ctx, /Carried over from Yesterday: Meet at the cafe today afternoon/);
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
  assert.match(diaryApiSrc, /gemini-4-hydrogen/);
  assert.ok(!/from ['"]\.\.\/\.\.\/utils\//.test(diaryApiSrc), 'api/gemini/diary.ts must remain self-contained without utils imports');
});

test('parsePersonaBackup roundtrips Phase 3 permaMemories, dismissedPermaKeys, and yesterdayReview metadata', () => {
  const backupJson = JSON.stringify({
    version: 1,
    type: 'wassap-persona-backup',
    exportedAt: '2026-12-04T00:00:00.000Z',
    persona: {
      name: 'Maya',
      avatar: 'https://example.com/a.jpg',
      about: 'Hey!',
      sessionMemory: {
        todayDate: '2026-12-04',
        currentLocation: 'Cafe',
        currentCompany: 'With Alex',
        todayTimeline: ['Morning coffee'],
        yesterdayDate: '2026-12-03',
        yesterdaySummary: 'Studied together.',
        yesterdayReviewDate: '2026-12-03',
        yesterdayReviewSource: 'ai-hydrogen',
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
  assert.equal(parsed.sessionMemory?.yesterdayReviewSource, 'ai-hydrogen');
  assert.deepEqual(parsed.sessionMemory?.yesterdayPendingPlans, ['Review notes today']);
  assert.equal(parsed.permaMemories?.length, 1);
  assert.equal(parsed.permaMemories?.[0].category, 'preference');
  assert.deepEqual(parsed.dismissedPermaKeys, ['old_dismissed_fact']);
});
