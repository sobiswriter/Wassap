import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import type { Message, SessionMemoryState } from '../types';
import {
  ACTIVE_MAX_EVENT_TILES,
  ACTIVE_SYNC_COOLDOWN_MS,
  applyLocalSessionUpdate,
  buildSessionMemoryContextBlock,
  buildSessionMemoryExtractorPrompt,
  formatStructuredMemoryDoc,
  mergeAiSessionMemoryResult,
  parseStructuredMemoryDoc,
  rolloverSessionMemory,
} from '../utils/sessionMemory';
import { parsePersonaBackup } from '../utils/personaBackup';
import { handleVertexDiary } from '../server/vertexHandler';
import { syncSessionMemoryDetailed, syncSessionMemoryWithAI } from '../services/geminiService';

const makeMsg = (id: string, sender: 'me' | 'other', text: string, extra: Partial<Message> = {}): Message => ({
  id,
  sender,
  text,
  timestamp: '09:15',
  date: '2026-12-03',
  ...extra,
});

test('rolloverSessionMemory enforces a 3-day Today + Yesterday active window plus Day-Before recap', () => {
  const day1: SessionMemoryState = {
    todayDate: '2026-12-02',
    currentLocation: 'Cafe near college',
    currentCompany: 'With Alex',
    todayTimeline: ['Texted about breakfast', 'Went to college', 'At cafe sitting together'],
    yesterdayDate: '2026-12-01',
    yesterdaySummary: 'Old summary from 2 days ago that stays in frozen slot on day 2',
  };

  // Next day (diff = 1): day1 stays INSIDE Active tagged [Yesterday], and day0 stays in Day-Before Recap slot
  const nextDay = rolloverSessionMemory(day1, '2026-12-03');
  assert.equal(nextDay.rolledOver, true);
  assert.equal(nextDay.memory.todayDate, '2026-12-03');
  assert.equal(nextDay.memory.activeWindowStartDate, '2026-12-02');
  assert.deepEqual(nextDay.memory.todayTimeline, [
    '[Yesterday] Texted about breakfast',
    '[Yesterday] Went to college',
    '[Yesterday] At cafe sitting together',
  ]);
  assert.equal(nextDay.memory.yesterdayDate, '2026-12-01');
  assert.equal(nextDay.memory.currentLocation, 'Cafe near college');

  // Next day again (diff = 1, 2026-12-04): [Yesterday] (2026-12-02) rolls out into frozen Day-Before Recap slot!
  const day3 = rolloverSessionMemory(
    { ...nextDay.memory, todayTimeline: [...nextDay.memory.todayTimeline, '[Today] Watched sunset'] },
    '2026-12-04'
  );
  assert.equal(day3.memory.yesterdayDate, '2026-12-02');
  assert.match(day3.memory.yesterdaySummary || '', /Went to college/);
  assert.deepEqual(day3.memory.todayTimeline, ['[Yesterday] Watched sunset']);

  // Skip 2 days (diff = 2): 2026-12-04's [Today] rolls straight into frozen Day-Before Recap; 2026-12-03's [Yesterday] archives into Passive backlog
  const day3WithToday = { ...day3.memory, todayTimeline: [...day3.memory.todayTimeline, '[Today] Dinner at rooftop'] };
  const skipped2 = rolloverSessionMemory(day3WithToday, '2026-12-06');
  assert.equal(skipped2.rolledOver, true);
  assert.equal(skipped2.memory.yesterdayDate, '2026-12-04');
  assert.match(skipped2.memory.yesterdaySummary || '', /Dinner at rooftop/);
  assert.match(skipped2.memory.pendingPassiveActiveDoc || '', /Watched sunset/);

  // Skip 3+ days (diff >= 3): stale Day-Before recap is pruned automatically
  const skipped3 = rolloverSessionMemory(day3.memory, '2026-12-08');
  assert.equal(skipped3.rolledOver, true);
  assert.equal(skipped3.memory.yesterdayDate, undefined);
  assert.equal(skipped3.memory.yesterdaySummary, undefined);
  assert.equal(skipped3.memory.currentLocation, '');
});

test('applyLocalSessionUpdate avoids AI calls and noisy regex overwrites in auto mode while keeping local-only mode working', () => {
  const smallTalk = [
    makeMsg('m1', 'me', 'hey'),
    makeMsg('m2', 'other', 'heyy'),
  ];
  const autoSmallTalk = applyLocalSessionUpdate(undefined, smallTalk, '2026-12-04', { mode: 'auto', companionName: 'Alex' });
  assert.equal(autoSmallTalk.shouldAiSync, false, 'Casual 2-message greeting should not spend an AI call');

  const sceneShift = [
    makeMsg('m1', 'me', 'hey', { date: '2026-12-04' }),
    makeMsg('m2', 'other', 'heyy', { date: '2026-12-04' }),
    makeMsg('m3', 'me', 'heading to the cafe now, meet me there?', { date: '2026-12-04' }),
    makeMsg('m4', 'other', 'on my way, sitting next to the window!', { date: '2026-12-04' }),
  ];
  const autoCue = applyLocalSessionUpdate(undefined, sceneShift, '2026-12-04', { mode: 'auto', companionName: 'Alex' });
  assert.equal(ACTIVE_SYNC_COOLDOWN_MS, 3 * 60 * 1000, 'Active Memory cooldown must be 3 minutes');
  assert.equal(ACTIVE_MAX_EVENT_TILES, 25, 'Active Memory must support 25 event tiles');
  assert.equal(autoCue.shouldAiSync, false, 'Mid-chat <20-msg turns stay queued until >= 20 unsynced messages + 3m rest cooldown');
  assert.equal(autoCue.pendingActiveDelta.length, 4);
  assert.equal(autoCue.memory.todayTimeline.length, 0, 'Auto mode must not pollute timeline with regex snippets before 20+ msg AI sync');
  assert.equal(autoCue.memory.currentLocation, '');

  const localOnly = applyLocalSessionUpdate(undefined, sceneShift, '2026-12-04', { mode: 'local', companionName: 'Alex' });
  assert.equal(localOnly.shouldAiSync, false, 'Local-only mode must never invoke AI');
  assert.ok(localOnly.memory.todayTimeline.length > 0);
  assert.match(localOnly.memory.currentCompany, /Alex/);
});

test('user manual corrections act as authoritative guardrail and are never clobbered by in-flight AI sync', () => {
  const editedState: SessionMemoryState = {
    todayDate: '2026-12-04',
    currentLocation: 'Library study room',
    currentCompany: 'With Alex (in person)',
    todayTimeline: ['Met at college', 'Studying together in library'],
    lastProcessedMessageId: 'm4',
    userEditedAt: '2026-12-04T10:00:00.000Z',
    userEditedAfterMessageId: 'm4',
    userCorrectionNote: 'User corrected wrong cafe guess',
  };

  const history = [
    makeMsg('m1', 'me', 'we were at the cafe earlier', { date: '2026-12-04' }),
    makeMsg('m4', 'other', 'yeah earlier', { date: '2026-12-04' }),
    makeMsg('m5', 'me', 'quiet here in the library', { date: '2026-12-04' }),
  ];

  // Unprocessed delta starts strictly AFTER m4
  const local = applyLocalSessionUpdate(editedState, history, '2026-12-04', { mode: 'auto', companionName: 'Alex' });
  assert.deepEqual(local.unprocessedMessages.map(m => m.id), ['m5']);

  // Extractor prompt explicitly instructs AI to respect the user's manual correction
  const prompt = buildSessionMemoryExtractorPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    memory: editedState,
    deltaMessages: local.unprocessedMessages,
  });
  assert.match(prompt, /USER AUTHORITATIVE CORRECTION/);
  assert.match(prompt, /Library study room/);

  // In-flight AI sync started before user edit must NOT overwrite the user's newer edit
  const staleAiMerge = mergeAiSessionMemoryResult(
    editedState,
    JSON.stringify({ currentLocation: 'Cafe', currentCompany: 'Alone', todayTimeline: ['Old cafe'] }),
    'm4',
    '2026-12-04T09:50:00.000Z'
  );
  assert.equal(staleAiMerge.currentLocation, 'Library study room');
  assert.equal(staleAiMerge.currentCompany, 'With Alex (in person)');
});

test('buildSessionMemoryContextBlock omits empty state and formats compact grounded prompt when populated', () => {
  assert.equal(buildSessionMemoryContextBlock(undefined, '2026-12-04', true), undefined);
  assert.equal(buildSessionMemoryContextBlock({
    todayDate: '2026-12-04',
    currentLocation: '',
    currentCompany: '',
    todayTimeline: [],
  }, '2026-12-04', true), undefined);

  const block = buildSessionMemoryContextBlock({
    todayDate: '2026-12-04',
    currentLocation: 'Cafe',
    currentCompany: 'With Alex',
    todayTimeline: ['Texted about breakfast', 'Went to college', 'At cafe'],
    yesterdayDate: '2026-12-03',
    yesterdaySummary: 'Stayed up late talking about exams.',
  }, '2026-12-04', true);
  assert.ok(block);
  assert.match(block!, /Cafe/);
  assert.match(block!, /With Alex/);
  assert.match(block!, /Texted about breakfast -> Went to college -> At cafe/);
  assert.match(block!, /Stayed up late talking about exams/);
  assert.equal(buildSessionMemoryContextBlock({
    todayDate: '2026-12-04',
    currentLocation: 'Cafe',
    currentCompany: 'With Alex',
    todayTimeline: ['At cafe'],
  }, '2026-12-04', false), undefined);
});

test('Studio and local Vertex session-memory endpoints use gemini-3.8-flash with minimal thinking and match diary parity', async () => {
  const captured: any[] = [];
  const transport = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    captured.push(args);
    return {
      text: JSON.stringify({
        currentLocation: 'Cafe',
        currentCompany: 'With Alex',
        todayTimeline: ['Went to college', 'At cafe'],
      }),
    };
  });

  try {
    const studioText = await syncSessionMemoryWithAI({
      persona: { name: 'Maya' },
      memory: { todayDate: '2026-12-04', currentLocation: '', currentCompany: '', todayTimeline: [] },
      deltaMessages: [{ sender: 'me', text: 'sitting at the cafe with you' }],
      userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
      settings: { aiProvider: 'studio', apiKey: 'synthetic-key', theme: 'light', shareUserInfo: true },
    });
    assert.ok(studioText);
    assert.equal(captured[0].model, 'gemini-3.8-flash');
    assert.equal(captured[0].config.maxOutputTokens, 4096);
    assert.equal(captured[0].config.thinkingConfig, undefined);

    const prevCred = process.env.GCP_CLIENT_EMAIL;
    const prevKey = process.env.GCP_PRIVATE_KEY;
    process.env.GCP_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
    process.env.GCP_PRIVATE_KEY = 'synthetic-key';
    try {
      const vertexRes = await handleVertexDiary({
        kind: 'session-memory',
        persona: { name: 'Maya' },
        messageHistory: [{ sender: 'me', text: 'sitting at the cafe with you' }],
        startDate: '2026-12-04',
        endDate: '2026-12-04',
        sessionMemory: { todayDate: '2026-12-04', currentLocation: '', currentCompany: '', todayTimeline: [] },
        userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
      });
      assert.equal(vertexRes.ok, true);
      assert.equal(captured[1].model, 'gemini-3.8-flash');
      assert.equal(captured[1].config.maxOutputTokens, 4096);
      assert.equal(captured[1].config.thinkingConfig, undefined);
    } finally {
      if (prevCred === undefined) delete process.env.GCP_CLIENT_EMAIL;
      else process.env.GCP_CLIENT_EMAIL = prevCred;
      if (prevKey === undefined) delete process.env.GCP_PRIVATE_KEY;
      else process.env.GCP_PRIVATE_KEY = prevKey;
    }
  } finally {
    transport.mock.restore();
  }

  // Ensure standalone api/gemini/diary.ts mirrors the session-memory guardrail prompt
  const standaloneDiary = readFileSync('api/gemini/diary.ts', 'utf8');
  assert.match(standaloneDiary, /kind === 'session-memory'/);
  assert.match(standaloneDiary, /kind === 'passive-consolidation'/);
  assert.match(standaloneDiary, /USER AUTHORITATIVE CORRECTION/);
  assert.match(standaloneDiary, /RULES FOR STRUCTURED ACTIVE MEMORY/);
  assert.match(standaloneDiary, /25-TILE 2-DAY ACTIVE WINDOW/);
  assert.match(standaloneDiary, /kind === 'story'/);
  assert.match(standaloneDiary, /pendingTransition/);

  // Persona backup preserves valid sessionMemory (including pendingTransition) and rejects invalid shapes
  const validBackup = parsePersonaBackup({
    name: 'Maya',
    sessionMemory: {
      todayDate: '2026-12-04',
      currentLocation: 'Cafe',
      currentCompany: 'With Alex',
      todayTimeline: ['Went to college'],
      pendingTransition: { destination: "Alex's place", proposedBy: 'me', turnsObserved: 1 },
    },
  });
  assert.equal(validBackup.sessionMemory?.currentLocation, 'Cafe');
  assert.equal(validBackup.sessionMemory?.pendingTransition?.destination, "Alex's place");
  assert.throws(() => parsePersonaBackup({ name: 'Maya', sessionMemory: { todayDate: 123 } }), /Invalid persona backup/);
});

test('extracts scene updates with User > Persona > History priority and 2-stage location transition verdict', () => {
  // 1. User message overrides conflicting Persona location in the same delta
  const priorityRes = applyLocalSessionUpdate(
    {
      todayDate: '2026-12-04',
      currentLocation: 'Dorm room',
      currentCompany: 'Alone',
      todayTimeline: [],
      lastProcessedMessageId: 'm0',
    },
    [
      makeMsg('m0', 'me', 'waking up'),
      makeMsg('m1', 'me', 'just walked into the library now'),
      makeMsg('m2', 'other', 'sitting at the cafe right now'),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(priorityRes.memory.currentLocation, 'library');

  // If user message does not mention a location, Persona cue fills the undetermined location
  const personaFallback = applyLocalSessionUpdate(
    {
      todayDate: '2026-12-04',
      currentLocation: '',
      currentCompany: '',
      todayTimeline: [],
      lastProcessedMessageId: 'm0',
    },
    [
      makeMsg('m0', 'me', 'hey'),
      makeMsg('m1', 'me', 'how is your morning going?'),
      makeMsg('m2', 'other', 'just walked into the bookstore now'),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(personaFallback.memory.currentLocation, 'bookstore');

  // 2. Two-stage location transition verdict: proposal stages pendingTransition without teleporting
  const staged = applyLocalSessionUpdate(
    {
      todayDate: '2026-12-04',
      currentLocation: 'Cafe',
      currentCompany: 'With Maya (together)',
      todayTimeline: ['At Cafe'],
      lastProcessedMessageId: 'm0',
    },
    [
      makeMsg('m0', 'me', 'good coffee'),
      makeMsg('m1', 'me', "let's go to my place"),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(staged.memory.currentLocation, 'Cafe');
  assert.equal(staged.memory.pendingTransition?.destination, "Alex's place");
  assert.equal(staged.memory.pendingTransition?.turnsObserved, 1);

  // Explicit rejection clears pendingTransition and keeps currentLocation
  const rejected = applyLocalSessionUpdate(
    staged.memory,
    [
      makeMsg('m1', 'me', "let's go to my place"),
      makeMsg('m2', 'other', "nah let's stay here for a bit"),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(rejected.memory.currentLocation, 'Cafe');
  assert.equal(rejected.memory.pendingTransition, undefined);

  // Confirming arrival immediately promotes pendingTransition -> currentLocation
  const arrived = applyLocalSessionUpdate(
    staged.memory,
    [
      makeMsg('m1', 'me', "let's go to my place"),
      makeMsg('m2', 'other', "we're here, unlocked the door"),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(arrived.memory.currentLocation, "Alex's place");
  assert.equal(arrived.memory.pendingTransition, undefined);

  // Otherwise 2 additional unopposed delta turns (turnsObserved hits 3) promote pendingTransition
  const turn2 = applyLocalSessionUpdate(
    staged.memory,
    [
      makeMsg('m1', 'me', "let's go to my place"),
      makeMsg('m2', 'other', 'grabbing my bag now'),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(turn2.memory.currentLocation, 'Cafe');
  assert.equal(turn2.memory.pendingTransition?.turnsObserved, 2);

  const turn3 = applyLocalSessionUpdate(
    turn2.memory,
    [
      makeMsg('m2', 'other', 'grabbing my bag now'),
      makeMsg('m3', 'me', 'walking up the stairs'),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(turn3.memory.currentLocation, "Alex's place");
  assert.equal(turn3.memory.pendingTransition, undefined);
});

test('Auto mode preserves user edits on <20 turns, enforces 25-tile capacity without chopping Plans/Noted Info, and triggers AI recompose prompt when full', async () => {
  // 1. User-locked scene/timeline is NEVER altered by <20 messages in auto mode
  const userLocked: SessionMemoryState = {
    todayDate: '2026-12-04',
    currentLocation: 'Rooftop Cafe',
    currentCompany: 'With Alex',
    todayTimeline: ['Morning walk', 'Met at Rooftop Cafe'],
    activeMemoryDoc: formatStructuredMemoryDoc({
      location: 'Rooftop Cafe',
      company: 'With Alex',
      events: ['Morning walk', 'Met at Rooftop Cafe'],
      plans: ['Watch movie tonight'],
      notedInfo: ['[Preference] Likes cold brew'],
    }),
    userEditedAt: '2026-12-04T10:00:00.000Z',
    userEditedAfterMessageId: 'm0',
    lastAiSyncedMessageId: 'm0',
    lastProcessedMessageId: 'm0',
  };
  const afterTurn = applyLocalSessionUpdate(
    userLocked,
    [
      makeMsg('m0', 'me', 'Old msg', { date: '2026-12-04' }),
      makeMsg('m1', 'me', 'Just walked into the library now to study for finals', { date: '2026-12-04' }),
      makeMsg('m2', 'other', 'Nice, sitting beside you with iced coffee!', { date: '2026-12-04' }),
    ],
    '2026-12-04',
    { mode: 'auto', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(afterTurn.memory.currentLocation, 'Rooftop Cafe', 'Auto mode must preserve user-edited location before 20+ msg sync');
  assert.deepEqual(afterTurn.memory.todayTimeline, ['Morning walk', 'Met at Rooftop Cafe']);
  assert.equal(afterTurn.pendingActiveDelta.length, 2);
  assert.equal(afterTurn.shouldAiSync, false);

  // 2. Full 25-tile Active Memory preserves ALL 25 events + Plans + Noted Info and switches prompt to recompose mode
  const twentyFiveEvents = Array.from({ length: 25 }, (_, i) => `Event tile number ${i + 1} with crisp activity detail`);
  const fullDoc = formatStructuredMemoryDoc({
    location: 'University Campus',
    company: 'With Alex',
    vibe: 'Busy full day',
    events: twentyFiveEvents,
    plans: ['Call tonight at 9 PM', 'Finish lab report'],
    notedInfo: ['[Preference] Drinks iced Americano', '[Habit] Studies late after 10 PM'],
  });
  const parsedFull = parseStructuredMemoryDoc(fullDoc);
  assert.equal(parsedFull.events.length, 25, 'All 25 tiles must survive serialization');
  assert.equal(parsedFull.plans.length, 2, 'Plans must never be truncated off the bottom');
  assert.equal(parsedFull.notedInfo.length, 2, 'Noted Info must never be truncated off the bottom');

  const fullPrompt = buildSessionMemoryExtractorPrompt({
    personaName: 'Maya',
    companionName: 'Alex',
    memory: { ...userLocked, todayTimeline: twentyFiveEvents, activeMemoryDoc: fullDoc },
    deltaMessages: [{ sender: 'me', text: 'Grabbed dinner together at the night market' }],
  });
  assert.match(fullPrompt, /CAPACITY FULL \(25\/25 tiles\): You MUST recompose and condense/);

  // 3. Merging AI response keeps todayTimeline and activeMemoryDoc ## EVENTS strictly unified
  const synced = mergeAiSessionMemoryResult(
    userLocked,
    JSON.stringify({
      currentLocation: 'Night Market',
      currentCompany: 'With Alex',
      pendingTransition: null,
      todayTimeline: ['Morning walk', 'Met at Rooftop Cafe', 'Dinner at Night Market'],
      activeMemoryDoc: formatStructuredMemoryDoc({
        location: 'Night Market',
        company: 'With Alex',
        events: ['Morning walk', 'Met at Rooftop Cafe', 'Dinner at Night Market'],
        plans: ['Walk home safely'],
        notedInfo: ['[Preference] Loves spicy street noodles'],
      }),
    }),
    'm20'
  );
  assert.equal(synced.lastAiSyncedMessageId, 'm20');
  assert.equal(synced.lastSyncSource, 'auto-ai');
  assert.deepEqual(parseStructuredMemoryDoc(synced.activeMemoryDoc).events, synced.todayTimeline);

  // Detailed diagnostic helper surfaces actionable reason when Vertex is locked or Studio key missing
  const lockedVertexDiag = await syncSessionMemoryDetailed({
    persona: { name: 'Maya' },
    memory: afterTurn.memory,
    deltaMessages: [{ sender: 'me', text: 'at the library' }],
    settings: { aiProvider: 'vertex', isVertexUnlocked: false, theme: 'light', shareUserInfo: true },
  });
  assert.equal(lockedVertexDiag.ok, false);
  assert.match(lockedVertexDiag.error || '', /locked/i);

  const missingStudioDiag = await syncSessionMemoryDetailed({
    persona: { name: 'Maya' },
    memory: afterTurn.memory,
    deltaMessages: [{ sender: 'me', text: 'at the library' }],
    settings: { aiProvider: 'studio', apiKey: '', theme: 'light', shareUserInfo: true },
  });
  assert.equal(missingStudioDiag.ok, false);
  assert.match(missingStudioDiag.error || '', /API key/i);

  // Natural indoor/texting cues produce readable Location, Company, and concise title chips in In-House Local
  const naturalIndoor = applyLocalSessionUpdate(
    undefined,
    [
      makeMsg('n1', 'me', "Now stay in and don't go out checking in for me okay?"),
      makeMsg('n2', 'other', "Okay, staying in tonight, text me before you sleep!"),
    ],
    '2026-12-04',
    { mode: 'local', companionName: 'Sobi', personaName: 'Maya' }
  );
  assert.equal(naturalIndoor.memory.currentLocation, 'Home / Indoors');
  assert.equal(naturalIndoor.memory.currentCompany, 'Alone (texting)');
  assert.ok(naturalIndoor.memory.todayTimeline.some(step => /At Home \/ Indoors|Checking in|Checked in|Staying in/i.test(step)));

  // Multi-day scouring fills Yesterday Recap + Today Timeline + multi-hit contextual Cafe/Apartment inference
  const multiDayHistory: Message[] = [
    makeMsg('y1', 'me', 'Went to college for morning lecture with professor', { date: '2026-12-03' }),
    makeMsg('y2', 'other', 'Yeah that whiteboard lecture took forever', { date: '2026-12-03' }),
    makeMsg('y3', 'me', 'Heading back to my apartment now, miss you', { date: '2026-12-03' }),
    makeMsg('t1', 'me', 'Good morning! Ordering a latte from the barista', { date: '2026-12-04' }),
    makeMsg('t2', 'other', 'At Blue Tokai? Sitting across from you by the window table', { date: '2026-12-04' }),
    makeMsg('t3', 'me', 'Grabbed coffee, let us walk to my apartment later', { date: '2026-12-04' }),
  ];
  const scoured = applyLocalSessionUpdate(undefined, multiDayHistory, '2026-12-04', {
    mode: 'local',
    companionName: 'Sobi',
    personaName: 'Sohali',
  });
  assert.equal(scoured.memory.yesterdayDate, '2026-12-03');
  assert.match(scoured.memory.yesterdaySummary || '', /College|apartment/i);
  assert.equal(scoured.memory.currentLocation, 'Blue Tokai');
  assert.equal(scoured.memory.currentCompany, 'With Sobi (together)');
  assert.ok(scoured.memory.todayTimeline.length >= 2);
});
