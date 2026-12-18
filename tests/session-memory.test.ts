import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import type { Message, SessionMemoryState } from '../types';
import {
  ACTIVE_SYNC_COOLDOWN_MS,
  applyLocalSessionUpdate,
  buildSessionMemoryContextBlock,
  buildSessionMemoryExtractorPrompt,
  mergeAiSessionMemoryResult,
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

test('rolloverSessionMemory enforces a strict 2-day Today + Yesterday window', () => {
  const day1: SessionMemoryState = {
    todayDate: '2026-12-02',
    currentLocation: 'Cafe near college',
    currentCompany: 'With Alex',
    todayTimeline: ['Texted about breakfast', 'Went to college', 'At cafe sitting together'],
    yesterdayDate: '2026-12-01',
    yesterdaySummary: 'Old summary from 2 days ago that should roll off',
  };

  // Next day (diff = 1): day1 becomes yesterdaySummary, old day0 is dropped, todayTimeline resets
  const nextDay = rolloverSessionMemory(day1, '2026-12-03');
  assert.equal(nextDay.rolledOver, true);
  assert.equal(nextDay.memory.todayDate, '2026-12-03');
  assert.deepEqual(nextDay.memory.todayTimeline, []);
  assert.equal(nextDay.memory.yesterdayDate, '2026-12-02');
  assert.match(nextDay.memory.yesterdaySummary || '', /Went to college/);
  assert.match(nextDay.memory.yesterdaySummary || '', /Cafe near college/);
  assert.equal(nextDay.memory.currentLocation, 'Cafe near college');

  // Skip 2+ days: yesterday older than 1 day is pruned automatically
  const skipped = rolloverSessionMemory(nextDay.memory, '2026-12-06');
  assert.equal(skipped.rolledOver, true);
  assert.equal(skipped.memory.yesterdayDate, undefined);
  assert.equal(skipped.memory.yesterdaySummary, undefined);
  assert.equal(skipped.memory.currentLocation, '');
});

test('applyLocalSessionUpdate avoids AI calls for trivial small talk and handles local-only mode at zero cost', () => {
  const smallTalk = [
    makeMsg('m1', 'me', 'hey'),
    makeMsg('m2', 'other', 'heyy'),
  ];
  const autoSmallTalk = applyLocalSessionUpdate(undefined, smallTalk, '2026-12-04', { mode: 'auto', companionName: 'Alex' });
  assert.equal(autoSmallTalk.shouldAiSync, false, 'Casual 2-message greeting should not spend an AI call');

  const sceneShift = [
    makeMsg('m1', 'me', 'hey'),
    makeMsg('m2', 'other', 'heyy'),
    makeMsg('m3', 'me', 'heading to the cafe now, meet me there?'),
    makeMsg('m4', 'other', 'on my way, sitting next to the window!'),
  ];
  const autoCue = applyLocalSessionUpdate(undefined, sceneShift, '2026-12-04', { mode: 'auto', companionName: 'Alex' });
  assert.equal(ACTIVE_SYNC_COOLDOWN_MS, 3 * 60 * 1000, 'Active Memory cooldown must be 3 minutes');
  assert.equal(autoCue.shouldAiSync, false, 'Mid-chat <20-msg turns stay local until >= 20 unsynced messages + 3m rest cooldown');
  assert.ok(autoCue.memory.todayTimeline.length > 0);
  assert.match(autoCue.memory.currentLocation, /^cafe$/i);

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
  assert.match(standaloneDiary, /RULES FOR ACTIVE MEMORY/);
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

test('Smart Auto immediately updates local scene/timeline on early turns and reports clear diagnostics when unconfigured', async () => {
  // Even on a single 2-message turn before AI threshold hits, Smart Auto extracts local timeline & scene cues right away
  const autoTurn1 = applyLocalSessionUpdate(
    undefined,
    [
      makeMsg('m1', 'me', 'Just walked into the library now to study for finals'),
      makeMsg('m2', 'other', 'Nice, sitting beside you with iced coffee!'),
    ],
    '2026-12-04',
    { mode: 'auto', companionName: 'Alex', personaName: 'Maya' }
  );
  assert.equal(autoTurn1.memory.currentLocation, 'library');
  assert.ok(autoTurn1.memory.todayTimeline.length >= 1);
  assert.equal(autoTurn1.memory.lastProcessedMessageId, 'm2');
  assert.equal(autoTurn1.memory.lastSyncSource, 'local');
  assert.equal(autoTurn1.shouldAiSync, false);

  // Syncing with AI advances lastAiSyncedMessageId independently while preserving data
  const mergedAi = mergeAiSessionMemoryResult(
    autoTurn1.memory,
    JSON.stringify({
      currentLocation: 'University Library',
      currentCompany: 'With Alex (studying)',
      pendingTransition: null,
      todayTimeline: ['Arrived at university library with iced coffee'],
    }),
    'm2'
  );
  assert.equal(mergedAi.lastAiSyncedMessageId, 'm2');
  assert.equal(mergedAi.lastSyncSource, 'auto-ai');

  // Detailed diagnostic helper surfaces actionable reason when Vertex is locked or Studio key missing
  const lockedVertexDiag = await syncSessionMemoryDetailed({
    persona: { name: 'Maya' },
    memory: autoTurn1.memory,
    deltaMessages: [{ sender: 'me', text: 'at the library' }],
    settings: { aiProvider: 'vertex', isVertexUnlocked: false, theme: 'light', shareUserInfo: true },
  });
  assert.equal(lockedVertexDiag.ok, false);
  assert.match(lockedVertexDiag.error || '', /locked/i);

  const missingStudioDiag = await syncSessionMemoryDetailed({
    persona: { name: 'Maya' },
    memory: autoTurn1.memory,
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
