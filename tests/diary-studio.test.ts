import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Models } from '@google/genai';
import type { Chat, MemoryBubble, Message } from '../types';
import { parsePersonaBackup } from '../utils/personaBackup';
import { handleVertexDiary } from '../server/vertexHandler';
import {
  STORY_WRITING_STYLE_PRESETS,
  buildStoryOptionsPromptBlock,
  countActiveStoryOptions,
  sanitizeStoryOptions,
} from '../utils/storyOptions';
import {
  DIARY_ENTRY_FILTERS,
  DIARY_ENTRY_TYPE_LABELS,
  DIARY_LOCK_PBKDF2_ITERATIONS,
  applyDiaryImport,
  clampPlacement,
  classifyDiaryEntry,
  collectChatVoiceClips,
  collectDiaryAssetMediaIds,
  computeDiaryTextHash,
  createDiaryEntryId,
  createDiaryLock,
  findOnThisDayMemories,
  formatDiaryMonthSpan,
  formatWrittenLaterNote,
  getCapsuleState,
  getNotebookLockVersion,
  getWrittenLaterDays,
  isDiaryGenerationFailure,
  isNarrationOutOfSync,
  isNotebookLocked,
  isValidDiaryPin,
  lockNotebookSession,
  matchesDiaryFilter,
  planDiaryImport,
  searchDiaryEntries,
  sortDiaryEntries,
  splitDiaryParagraphs,
  subscribeNotebookLocks,
  toDiaryGenerationHistory,
  unlockNotebookSession,
  verifyDiaryPin,
} from '../utils/diary';
import { DiaryBlockView, parseDiaryBlocks, parseDiaryInline } from '../utils/diaryMarkdown';
import { paginateNotebook, type DiaryPage } from '../utils/diaryPagination';
import { DIARY_THEMES, DIARY_THEME_ORDER } from '../utils/diaryThemeTokens';
import {
  DEFAULT_DIARY_EXPORT_OPTIONS,
  buildDiaryBundleEnvelope,
  buildDiaryBundleZip,
  buildDiaryBundleZipParts,
  buildDiaryDocx,
  buildLegacyDiaryJson,
  buildStandaloneDiaryHtml,
  collectDiaryImportAssetSources,
  countBundleAssetSources,
  readDiaryBundleZip,
  readImageDimensions,
  sanitizeDiaryFileName,
  type DiaryExportInput,
} from '../utils/diaryExport';
import {
  DIARY_PARAGRAPH_GAP_MS,
  DIARY_SPLIT_GAP_MS,
  bytesToBase64,
  chunkDiaryParagraphsForTts,
  parseWavBytes,
  prepareDiaryTextForTts,
  stitchWavDataUrls,
} from '../utils/diaryAudio';
import { computeCRC32, createZipArchive, parseZipArchive } from '../utils/zip';
import { synthesizeDiaryChunkTTS } from '../services/geminiService';

// ---------------------------------------------------------------------------
// Synthetic 22-entry fixture (original prose; mirrors the shape of a real 4-month legacy export)
// ---------------------------------------------------------------------------

const PERSONA = 'Mira🌙';
const FOREIGN_CHAT_IDS = ['old-phone-chat', 'tablet-chat-2', 'backup-chat-9'];
const TODAY = '2026-12-20';

const CHRONICLE_LINES = [
  'The interaction began a little after nine, with a photo of a lopsided clay bowl from the pottery class.',
  'We traded opinions on whether a bowl with character is still a bowl, and agreed it is mostly character.',
  'Later the talk drifted to the monsoon timetable and the 7:40 local that never keeps its promises.',
  'She mentioned a terrace garden that needs a pep talk before every storm, so we wrote it one together.',
  'The conversation closed with plans to try the new kulfi stall near the old library steps.',
];

const DIARY_PARAGRAPHS = [
  'Aaj office mein itna kaam tha ki lunch bhi chai ke saath hi khatam hua... phir bhi shaam ko uska message dekh ke sab halka lagne laga.',
  '"Bas paanch minute aur," he said, and then we talked for an hour about clay bowls, train delays and the exact colour of wet rooftops.',
  'I bought two kulfis for ₹500 at the fancy place near the station and immediately regretted the **math**, but the pista one was worth every rupee.',
  'The auto driver hummed old film songs the whole way home and refused the extra ten rupees, which felt like a tiny blessing on a long day 👩🏽‍🍳.',
  'My handwriting gets worse the happier I am, which explains the state of this page 🤦🏻‍♀️ and the ink blot shaped like a tortoise.',
  'Thoda sa dar bhi lag raha tha, par usne kaha "tension mat le" aur sach mein tension chali gayi... kitna ajeeb hai na.',
  'Rain on a tin roof sounds exactly like applause if you are tired enough, and tonight the whole colony clapped for us 🌧️.',
];

const CLOSINGS = [
  'Bas, ab so jaati hoon... kal phir likhungi 🌙',
  'Lights off now, little notebook. Tomorrow has its own pages.',
  'Chalo, neend aa rahi hai... see you after sunrise ✨',
];

const RECOLLECTION_PARAGRAPHS = [
  'Looking back over these days feels like turning a jar of buttons onto the floor and sorting them by colour.',
  'It started with the pottery class, the one where the wheel spun faster than my patience and the teacher called my bowl brave.',
  'Then came the long weekend of rain, when the 7:40 local gave up entirely and we spent the evening describing our windows to each other.',
  '"Stay till the chai gets cold."',
  'On Tuesday the power went out across the lane, and the silence was so sudden that the dogs forgot to bark for a full minute.',
  'Wednesday was the library card saga, which involved a missing photo, a very stern clerk and a surprising amount of laughter.',
  'Thursday we planned a picnic that turned into sitting on the steps of the old library until the guard sighed at us twice.',
  'Friday brought a parcel of seeds for the terrace garden, labelled in handwriting so tiny that we guessed half the names.',
  'Saturday was quiet in the best way, the kind of quiet that settles after a good call, like a room still humming with music.',
  // One paragraph longer than 850 characters (exercises sentence splitting across pages).
  'Sunday deserves its own page, so here it is in one breath: we woke up early for no reason at all, walked to the flower market before the shutters were fully up, bargained badly for marigolds, bought a paper cone of roasted peanuts that we did not need, watched a man repair a bicycle chain with the patience of a monk, got caught in a drizzle that could not decide whether to commit, sheltered under the awning of a shop that sold only brass bells, listened to every single bell being tested by a very serious child, shared one umbrella that was clearly built for a single person, missed the first bus on purpose because the conversation was not finished, caught the second one by running in the most undignified way possible, and reached home soaked, sunburnt and somehow completely rested, which I still cannot explain properly even now that I am writing it all down carefully.',
  'If someone asked me what these days were about, I would say they were about small things done slowly with someone who notices them.',
  'Okay, enough remembering for one night. The buttons are back in the jar, mostly sorted. 🌻',
];

const ymd = (month: number, day: number) => `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const noon = (dateKey: string) => `${dateKey}T12:00:00.000Z`;

function buildFixture(): MemoryBubble[] {
  const entries: MemoryBubble[] = [];
  const chronicleTitles = ['Clay day', 'Late train', 'Terrace pep talk', 'Kulfi plans', 'Umbrella casualty', 'Seed parcel', 'Quiet lane', 'Window report'];
  chronicleTitles.forEach((title, index) => {
    const date = ymd(8, 2 + index * 3);
    const lines = CHRONICLE_LINES.map((line, offset) => CHRONICLE_LINES[(index + offset) % CHRONICLE_LINES.length]);
    entries.push({
      id: `memory-17860${index}0000`,
      chatId: FOREIGN_CHAT_IDS[index % 3],
      title,
      startDate: date,
      endDate: date,
      summary: `Memory from ${date} with ${PERSONA}\n${lines.join(' ')}\n\n${lines.slice(1).join(' ')}\n\n${lines.slice(2).join(' ')}\n\n${lines[0]}\n\n${lines[4]}`,
      createdAt: noon(date),
    });
  });
  for (let index = 0; index < 9; index++) {
    const date = ymd(9 + Math.floor(index / 3), 4 + (index % 3) * 8);
    const paragraphs = DIARY_PARAGRAPHS.map((_, offset) => DIARY_PARAGRAPHS[(index + offset) % DIARY_PARAGRAPHS.length]).slice(0, 4 + (index % 4));
    const opening = `*${Number(date.slice(8))} ${['September', 'October', 'November'][Math.floor(index / 3)]} 2026*\n*Dear Diary,*\n${paragraphs[0]}`;
    entries.push({
      id: `memory-17870${index}0000`,
      chatId: FOREIGN_CHAT_IDS[(index + 1) % 3],
      title: `${PERSONA}'s Diary - ${date}`,
      startDate: date,
      endDate: date,
      summary: [opening, ...paragraphs.slice(1), CLOSINGS[index % CLOSINGS.length]].join('\n\n'),
      createdAt: noon(date),
    });
  }
  // Written two days after its end date (the margin pen note).
  entries[10] = { ...entries[10], startDate: '2026-09-20', endDate: '2026-09-20', createdAt: noon('2026-09-22') };
  entries.push({
    id: 'memory-1788800000000',
    chatId: FOREIGN_CHAT_IDS[0],
    title: `${PERSONA}'s Recollection of Events - Oct 8 - Oct 14, 2026`,
    startDate: '2026-10-08',
    endDate: '2026-10-14',
    summary: RECOLLECTION_PARAGRAPHS.join('\n\n'),
    createdAt: noon('2026-10-13'),
  });
  entries.push({
    id: 'memory-1788900000000',
    chatId: FOREIGN_CHAT_IDS[1],
    title: `${PERSONA}'s Recollection of Events - Nov 20 - Nov 26, 2026`,
    startDate: '2026-11-20',
    endDate: '2026-11-26',
    summary: [...RECOLLECTION_PARAGRAPHS.slice(0, 9), RECOLLECTION_PARAGRAPHS[10], RECOLLECTION_PARAGRAPHS[11]].join('\n\n'),
    createdAt: noon('2026-11-27'),
  });
  entries.push({
    id: 'memory-1789000000000',
    chatId: FOREIGN_CHAT_IDS[2],
    callId: 'call-1789000000000',
    title: 'Call with Mira',
    startDate: '2026-11-30',
    endDate: '2026-11-30',
    summary: 'We talked for forty minutes about the seed parcel and which pots get the sunniest corner.\n\nShe promised to send photos once the first leaves show up.',
    createdAt: noon('2026-11-30'),
  });
  entries.push({
    id: 'memory-1789100000000',
    chatId: FOREIGN_CHAT_IDS[0],
    title: 'For the first morning of next year',
    startDate: '2026-12-10',
    endDate: '2026-12-10',
    summary: 'SECRET-CAPSULE-BODY: open this when the year is new and the terrace is green again.',
    createdAt: noon('2026-12-10'),
    unlockAt: '2027-01-01',
    sealedPrompt: 'Open on new year morning',
  });
  entries.push({
    id: 'memory-1789200000000',
    chatId: FOREIGN_CHAT_IDS[1],
    title: 'Notes from the window seat',
    startDate: '2026-12-12',
    endDate: '2026-12-12',
    summary: 'A page I wrote myself, about the window seat and the pigeons that judge my breakfast.\n\nThey were especially judgmental today.',
    createdAt: noon('2026-12-12'),
    entryType: 'custom',
    tags: ['window', 'pigeons'],
    chapter: 'December Notes',
    weather: 'Winter sun',
    location: 'Window seat',
  });
  // Stored in shuffled order (display order is always computed on read).
  const order = [13, 2, 19, 7, 0, 21, 11, 16, 4, 18, 9, 1, 14, 20, 6, 12, 3, 17, 10, 5, 15, 8];
  return order.map(index => entries[index]);
}

const makeChat = (id: string, name: string, extra: Partial<Chat> = {}): Chat => ({
  id, name, avatar: '', lastMessage: '', lastMessageTime: '', messages: [], ...extra,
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

// ---------------------------------------------------------------------------
// 4A.1 Schema and persona backups
// ---------------------------------------------------------------------------

const richBubble = (): MemoryBubble => ({
  id: 'memory-1', chatId: 'chat-1', title: 'Full page 🌙', startDate: '2026-12-01', endDate: '2026-12-02',
  summary: 'Body text.', createdAt: noon('2026-12-02'), updatedAt: noon('2026-12-03'), callId: 'call-1',
  entryType: 'custom', mood: 'heartfelt', location: 'Rooftop', weather: 'Rainy night', chapter: 'Exam Week',
  tags: ['rain', 'tea'], themeId: 'midnight-gold', fontPreset: 'handwritten', isBookmarked: true, isFavorite: false,
  unlockAt: '2027-02-14', sealedPrompt: 'Open when you miss me', signOff: '— M',
  photoMoments: [{ id: 'p1', mediaId: 'diary-photo-memory-1-p1', caption: 'Window', takenLabel: '4:15 PM', frameStyle: 'polaroid', rotation: -2.5, afterParagraph: 1, sourceMessageId: 'm1', createdAt: noon('2026-12-02') }],
  audioPins: [{ id: 'a1', mediaId: 'diary-audio-memory-1-a1', label: 'Her laugh', durationSec: 13, afterParagraph: 0, sourceMessageId: 'm2', createdAt: noon('2026-12-02') }],
  highlights: [{ id: 'h1', quote: 'Body text.', color: 'rose', note: 'This one.' }],
  narration: { mediaId: 'diary-narration-memory-1', voiceLabel: 'Aoede (Prebuilt)', voiceModel: 'gemini-3.8-flash-tts', durationSec: 42.5, createdAt: noon('2026-12-03'), sourceTextHash: 'a1b2c3d4', chunkCount: 2, chunks: [{ paragraphIndices: [0], startSec: 0, endSec: 20 }, { paragraphIndices: [1, 2], startSec: 20.48, endSec: 42.5 }] },
});

test('persona backups round-trip every optional Phase 4 field and the notebook meta', () => {
  const persona = {
    name: 'Mira🌙',
    memoryBubbles: [richBubble()],
    diaryNotebookMeta: {
      coverTitle: 'Rooftop Pages', coverSubtitle: 'Monsoon to winter', dedication: 'For the person who notices small things.',
      coverTheme: 'kraft-scrapbook', coverMediaId: 'diary-cover-chat-1', defaultTheme: 'ruled-ledger', defaultFont: 'typewriter',
      defaultSignOff: 'M.', soundEffects: true, lastOpenedBubbleId: 'memory-1', lastOpenedPageIndex: 3,
      lock: { enabled: true, saltHex: 'ab'.repeat(16), hashHex: 'cd'.repeat(32), hint: 'Rooftop year', updatedAt: noon('2026-12-04') },
    },
  };
  const backup = { version: 1, type: 'wassap-persona-backup', exportedAt: noon('2026-12-05'), persona };
  assert.deepEqual(parsePersonaBackup(JSON.parse(JSON.stringify(backup))), persona);
});

test('persona backups still accept minimal and legacy shapes', () => {
  assert.deepEqual(parsePersonaBackup({ name: 'Arjun' }), { name: 'Arjun' });
  const legacy = { id: 'memory-9', chatId: 'x', title: 'Old', startDate: '2026-08-02', endDate: '2026-08-02', summary: 'Plain.', createdAt: noon('2026-08-02') };
  assert.deepEqual(parsePersonaBackup({ name: 'Arjun', memoryBubbles: [legacy] }).memoryBubbles, [legacy]);
});

test('persona backups reject malformed Phase 4 fields', () => {
  const base = richBubble();
  const cases: unknown[] = [
    { name: 'A', memoryBubbles: [{ ...base, themeId: 'neon' }] },
    { name: 'A', memoryBubbles: [{ ...base, photoMoments: [{ ...base.photoMoments![0], rotation: 'x' }] }] },
    { name: 'A', memoryBubbles: [{ ...base, photoMoments: [{}] }] },
    { name: 'A', diaryNotebookMeta: { lock: { enabled: 'yes', saltHex: 'ab', hashHex: 'cd', updatedAt: 'now' } } },
    { name: 'A', memoryBubbles: [{ ...base, narration: { ...base.narration!, chunks: [{ paragraphIndices: ['a'], startSec: 0, endSec: 1 }] } }] },
  ];
  for (const raw of cases) assert.throws(() => parsePersonaBackup(raw), /Invalid persona backup/);
});

test('Phase 4 adds no Vercel functions (api/ stays within the Hobby limit)', () => {
  assert.ok(countApiFunctions(join(process.cwd(), 'api')) <= 12);
});

// ---------------------------------------------------------------------------
// 4A.2 Core utilities
// ---------------------------------------------------------------------------

test('classifies all 22 legacy-shaped entries without errors', () => {
  const counts: Record<string, number> = {};
  for (const entry of buildFixture()) {
    const type = classifyDiaryEntry(entry);
    counts[type] = (counts[type] || 0) + 1;
  }
  assert.deepEqual(counts, { chronicle: 8, diary: 9, recollection: 2, call: 1, capsule: 1, custom: 1 });
  assert.equal(DIARY_ENTRY_TYPE_LABELS.call, 'Call Summary');
  assert.equal(DIARY_ENTRY_TYPE_LABELS.story, 'Story');
  assert.equal(classifyDiaryEntry({ ...buildFixture()[0], entryType: 'capsule' }), 'capsule');
  assert.equal(classifyDiaryEntry({ ...buildFixture()[0], entryType: 'story' }), 'story');
  assert.ok(DIARY_ENTRY_FILTERS.some(f => f.id === 'stories' && f.label === 'Stories'));
  const storyEntry = { ...buildFixture()[0], id: 'story-1', entryType: 'story' as const };
  assert.equal(matchesDiaryFilter(storyEntry, 'stories'), true);
  assert.equal(matchesDiaryFilter(buildFixture()[0], 'stories'), false);
  const callHistory = toDiaryGenerationHistory([{
    id: 'call-msg',
    sender: 'other',
    senderName: 'Maya',
    text: '',
    timestamp: '21:10',
    date: '2026-12-20',
    call: { id: 'c1', duration: 95, outcome: 'ended', diary: 'none', summary: 'Talked about weekend coffee.' },
  }]);
  assert.match(callHistory[0].text, /VOICE CALL RECORD.*95s.*weekend coffee/i);

  // Optional Storycraft controls: empty by default, author-locked when style/POV/language are set
  assert.equal(countActiveStoryOptions({}), 0);
  assert.equal(buildStoryOptionsPromptBlock('Maya', {}), '');
  assert.equal(sanitizeStoryOptions({ language: '   ', writingStyle: '' }), undefined);
  assert.ok(STORY_WRITING_STYLE_PRESETS.some(p => /Arthur Conan Doyle/i.test(p.label)));
  assert.ok(STORY_WRITING_STYLE_PRESETS.some(p => /George Orwell/i.test(p.label)));
  const optsBlock = buildStoryOptionsPromptBlock('Maya', {
    language: 'Hinglish',
    length: 'Short story (~350–550 words)',
    pov: 'Third-person close',
    writingStyle: 'Arthur Conan Doyle (Sherlock Holmes)',
    background: 'Met at the corner cafe last winter.',
  });
  assert.match(optsBlock, /OVERRIDE FOR THIS STORY ONLY.*Hinglish/);
  assert.match(optsBlock, /CRITICAL AUTHOR LOCK.*STILL 100% Maya/s);
  assert.match(optsBlock, /corner cafe last winter/);
  const standaloneDiary = readFileSync('api/gemini/diary.ts', 'utf8');
  assert.match(standaloneDiary, /buildStandaloneStoryOptionsBlock/);
  assert.match(standaloneDiary, /USER-SELECTED \$\{kind === 'story' \? 'STORY' : 'ENTRY'\} LANGUAGE/);
  assert.equal(countActiveStoryOptions({ writingStyle: 'Custom poet', background: 'Old letters' }), 2);

  // Diary/Recollection mode keeps compatible journal preferences and omits story-only POV/pacing/ending
  const diaryOptsBlock = buildStoryOptionsPromptBlock('Maya', {
    language: 'Urdu',
    length: 'Medium story (~700–1,000 words)',
    pov: 'Third-person literary narrator',
    writingStyle: 'Rabindranath Tagore',
    genreMood: 'Nostalgic / bittersweet',
    tense: 'Past tense',
    openingHook: 'Sensory atmosphere',
    pacing: 'Brisk & cinematic',
    endingTone: 'Soft cliffhanger',
    voiceCadence: 'Gentle bedtime rhythm',
    background: 'Rainy bookstore memory',
    focusNote: 'Stay warm',
  }, { mode: 'diary' });
  assert.match(diaryOptsBlock, /OPTIONAL JOURNAL PREFERENCES/);
  assert.match(diaryOptsBlock, /Urdu/);
  assert.match(diaryOptsBlock, /Rabindranath Tagore/);
  assert.match(diaryOptsBlock, /Gentle bedtime rhythm/);
  assert.match(diaryOptsBlock, /Rainy bookstore memory/);
  assert.doesNotMatch(diaryOptsBlock, /Narrative Perspective \(POV\)/);
  assert.doesNotMatch(diaryOptsBlock, /Pacing & Dialogue Balance/);
  assert.doesNotMatch(diaryOptsBlock, /Ending Feel/);
  assert.equal(buildStoryOptionsPromptBlock('Maya', { pov: 'Third-person', pacing: 'Fast', endingTone: 'Cliffhanger' }, { mode: 'diary' }), '');
});

test('handleVertexDiary forwards storyOptions across single-day diary, multi-day recollection, and story (clamping temperature)', async () => {
  const captured: any[] = [];
  const transport = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    captured.push(args);
    return { text: 'Generated entry.' };
  });
  const prevEmail = process.env.GCP_CLIENT_EMAIL;
  const prevKey = process.env.GCP_PRIVATE_KEY;
  process.env.GCP_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
  process.env.GCP_PRIVATE_KEY = 'synthetic-key';
  try {
    const base = {
      persona: { name: 'Maya', language: 'English' },
      messageHistory: [{ sender: 'me', text: 'Rainy coffee talk', date: '2026-12-20', timestamp: '19:00' }],
      userProfile: { name: 'Alex', about: '', status: '', avatar: '' },
    };
    // 1. Single-day diary with Hinglish + Orwell + background (and story-only POV ignored!)
    const diaryRes = await handleVertexDiary({
      ...base,
      startDate: '2026-12-20',
      endDate: '2026-12-20',
      storyOptions: { language: 'Hinglish', writingStyle: 'George Orwell', pov: 'Third-person', background: 'Met last autumn' },
    });
    assert.equal(diaryRes.ok, true);
    const diaryPrompt = captured[0].contents[0].parts[0].text;
    assert.match(diaryPrompt, /USER-SELECTED ENTRY LANGUAGE.*Hinglish/);
    assert.match(diaryPrompt, /George Orwell/);
    assert.match(diaryPrompt, /STILL 100% Maya/);
    assert.doesNotMatch(diaryPrompt, /Narrative Perspective \(POV\)/);

    // 2. Multi-day recollection with journal preferences
    const recollRes = await handleVertexDiary({
      ...base,
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      storyOptions: { length: 'Long story (~1,300–1,900 words)', voiceCadence: 'Gentle bedtime rhythm' },
    });
    assert.equal(recollRes.ok, true);
    const recollPrompt = captured[1].contents[0].parts[0].text;
    assert.match(recollPrompt, /OPTIONAL JOURNAL PREFERENCES/);
    assert.match(recollPrompt, /Gentle bedtime rhythm/);

    // 3. Story clamps temperature 2.8 -> 1.5 and honors POV + sourceText
    const storyRes = await handleVertexDiary({
      ...base,
      kind: 'story',
      temperature: 2.8,
      sourceText: 'Two umbrellas by the metro gate.',
      sourceLabel: 'Notes',
      startDate: '2026-12-20',
      endDate: '2026-12-20',
      storyOptions: { pov: 'Third-person close', endingTone: 'Soft cliffhanger' },
    });
    assert.equal(storyRes.ok, true);
    assert.equal(captured[2].config.temperature, 1.5);
    const storyPrompt = captured[2].contents[0].parts[0].text;
    assert.match(storyPrompt, /Two umbrellas by the metro gate/);
    assert.match(storyPrompt, /Narrative Perspective \(POV\): Third-person close/);
    assert.match(storyPrompt, /Ending Feel: Close with Soft cliffhanger/);
  } finally {
    transport.mock.restore();
    if (prevEmail === undefined) delete process.env.GCP_CLIENT_EMAIL; else process.env.GCP_CLIENT_EMAIL = prevEmail;
    if (prevKey === undefined) delete process.env.GCP_PRIVATE_KEY; else process.env.GCP_PRIVATE_KEY = prevKey;
  }
});

test('sorts by startDate, then endDate, then createdAt (never createdAt alone)', () => {
  const sorted = sortDiaryEntries(buildFixture());
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]];
    assert.ok(a.startDate < b.startDate || (a.startDate === b.startDate && (a.endDate < b.endDate || (a.endDate === b.endDate && a.createdAt <= b.createdAt))), `order broken at ${i}`);
  }
  const late = { id: 'late', chatId: 'c', title: 'Late', startDate: '2026-11-12', endDate: '2026-11-12', summary: 'x', createdAt: noon('2026-11-14') };
  const early = { id: 'early', chatId: 'c', title: 'Next day', startDate: '2026-11-13', endDate: '2026-11-13', summary: 'x', createdAt: noon('2026-11-13') };
  const single = { id: 'single', chatId: 'c', title: 'One day', startDate: '2026-11-12', endDate: '2026-11-12', summary: 'x', createdAt: noon('2026-11-12') };
  const span = { id: 'span', chatId: 'c', title: 'Span', startDate: '2026-11-12', endDate: '2026-11-15', summary: 'x', createdAt: noon('2026-11-11') };
  assert.deepEqual(sortDiaryEntries([early, span, late, single]).map(entry => entry.id), ['single', 'late', 'span', 'early']);
  const fixture = buildFixture();
  assert.deepEqual(fixture.map(entry => entry.id), buildFixture().map(entry => entry.id), 'sorting must not mutate the stored array');
});

test('written-later margin note counts local days after the end date', () => {
  const fixture = buildFixture();
  const late = fixture.find(entry => entry.startDate === '2026-09-20')!;
  assert.equal(getWrittenLaterDays(late), 2);
  assert.equal(formatWrittenLaterNote(2), 'Written 2 days later');
  assert.equal(formatWrittenLaterNote(1), 'Written 1 day later');
  assert.equal(formatWrittenLaterNote(0), null);
  const earlyWritten = fixture.find(entry => entry.id === 'memory-1788800000000')!;
  assert.equal(getWrittenLaterDays(earlyWritten), 0);
});

test('splits paragraphs on blank lines and keeps single newlines inside', () => {
  assert.deepEqual(splitDiaryParagraphs('One\r\nline two\r\n\r\n\r\nTwo  \n \nThree'), ['One\nline two', 'Two', 'Three']);
  const recollection = buildFixture().find(entry => entry.id === 'memory-1788800000000')!;
  assert.equal(splitDiaryParagraphs(recollection.summary).length, 12);
  assert.ok(splitDiaryParagraphs(recollection.summary).some(paragraph => paragraph.length > 850));
});

test('formats month spans across months and years', () => {
  assert.equal(formatDiaryMonthSpan(buildFixture()), 'Aug – Dec 2026');
  const entry = (startDate: string, endDate = startDate) => ({ id: startDate, chatId: 'c', title: 't', startDate, endDate, summary: 's', createdAt: noon(startDate) });
  assert.equal(formatDiaryMonthSpan([entry('2025-12-30'), entry('2026-02-01')]), 'Dec 2025 – Feb 2026');
  assert.equal(formatDiaryMonthSpan([entry('2026-12-01', '2026-12-09')]), 'Dec 2026');
  assert.equal(formatDiaryMonthSpan([]), '');
});

test('search matches titles, prose, tags, chapters and dates but never a sealed capsule body', () => {
  const chat = makeChat('mira', PERSONA, { memoryBubbles: buildFixture() });
  const search = (query: string) => searchDiaryEntries([chat], query, TODAY);
  assert.equal(search('Umbrella casualty')[0]?.field, 'title');
  const prose = search('brass bells');
  assert.ok(prose.length >= 1 && prose[0].field === 'prose');
  assert.equal(prose[0].snippet.slice(prose[0].matchStart, prose[0].matchStart + prose[0].matchLength).toLowerCase(), 'brass bells');
  assert.equal(search('#pigeons')[0]?.field, 'tag');
  assert.equal(search('December Notes')[0]?.field, 'chapter');
  assert.ok(search('30 November 2026').some(result => result.field === 'date'));
  assert.equal(search('SECRET-CAPSULE-BODY').length, 0);
  const envelope = search('new year morning');
  assert.equal(envelope.length, 1);
  assert.ok(!envelope[0].snippet.includes('SECRET'));
  // Once the unlock day arrives the letter becomes searchable.
  assert.equal(searchDiaryEntries([chat], 'SECRET-CAPSULE-BODY', '2027-01-01').length, 1);
});

test('plans legacy imports: dedupe, chatId remap, skipped entries and cross-persona ids', () => {
  const target = makeChat('mira', PERSONA);
  const legacy = JSON.parse(JSON.stringify(buildFixture()));
  const plan = planDiaryImport(legacy, target, [target]);
  assert.equal(plan.sourceKind, 'legacy-array');
  assert.equal(plan.newCount, 22);
  assert.equal(plan.duplicateCount, 0);
  assert.ok(plan.entries.every(entry => entry.chatId === 'mira'));
  const imported = applyDiaryImport(target, plan);
  assert.equal(imported.memoryBubbles!.length, 22);
  assert.equal(imported.memoryEnabled, undefined, 'import must not toggle @rem recall');

  const again = planDiaryImport(legacy, imported, [imported]);
  assert.equal(again.newCount, 0);
  assert.equal(again.duplicateCount, 22);
  assert.deepEqual(applyDiaryImport(imported, again).memoryBubbles, imported.memoryBubbles);

  const broken = [...legacy.slice(0, 2), { ...legacy[2], summary: undefined }];
  const brokenPlan = planDiaryImport(broken, target, [target]);
  assert.equal(brokenPlan.newCount, 2);
  assert.equal(brokenPlan.skippedCount, 1);

  const other = makeChat('arjun', 'Arjun', { memoryBubbles: [{ ...legacy[0], chatId: 'arjun', photoMoments: [{ id: 'p1', mediaId: `diary-photo-${legacy[0].id}-p1`, createdAt: noon('2026-08-02') }] }] });
  const collidingEntry = { ...legacy[0], photoMoments: [{ id: 'p1', mediaId: `diary-photo-${legacy[0].id}-p1`, createdAt: noon('2026-08-02') }] };
  const collision = planDiaryImport([collidingEntry], target, [target, other]);
  assert.equal(collision.newCount, 1);
  assert.notEqual(collision.entries[0].id, legacy[0].id);
  assert.equal(collision.entries[0].photoMoments![0].mediaId, `diary-photo-${collision.entries[0].id}-p1`);
  assert.equal(collision.assetKeyMap[`diary-photo-${legacy[0].id}-p1`], `diary-photo-${collision.entries[0].id}-p1`);
});

test('plans V2 envelope imports and fills only empty cover fields', () => {
  const source = makeChat('src', PERSONA, { avatar: 'data:image/png;base64,AAAA', diaryNotebookMeta: { coverTitle: 'Rooftop Pages', dedication: 'For you.', lastOpenedBubbleId: 'x', lock: { enabled: true, saltHex: 'a', hashHex: 'b', updatedAt: 'now' } } });
  const envelope = JSON.parse(JSON.stringify(buildDiaryBundleEnvelope(source, buildFixture().slice(0, 5))));
  const target = makeChat('mira', PERSONA, { diaryNotebookMeta: { coverTitle: 'Keep my title' } });
  const plan = planDiaryImport(envelope, target, [target]);
  assert.equal(plan.sourceKind, 'v2-envelope');
  assert.equal(plan.newCount, 5);
  assert.equal(plan.personaName, PERSONA);
  const imported = applyDiaryImport(target, plan);
  assert.equal(imported.diaryNotebookMeta!.coverTitle, 'Keep my title');
  assert.equal(imported.diaryNotebookMeta!.dedication, 'For you.');
  assert.equal(imported.diaryNotebookMeta!.lock, undefined);
  assert.equal(imported.diaryNotebookMeta!.lastOpenedBubbleId, undefined);
  assert.throws(() => planDiaryImport({ hello: 'world' }, target, [target]), /isn't a Wassap diary export/);
});

test('AI diary history mirrors the chat dialog labels', () => {
  const at = { timestamp: '10:00', date: '2026-12-01' };
  const messages: Message[] = [
    { id: '1', sender: 'other', text: 'hi', voiceMediaId: 'v', voiceDuration: 75, ...at },
    { id: '2', sender: 'me', text: '', attachment: { name: 'clip.mp4', data: '', type: 'video' }, ...at },
    { id: '3', sender: 'me', text: 'look', mediaId: 'img', ...at },
    { id: '4', sender: 'me', text: '', isSticker: true, attachment: { name: 'Cat', data: '', type: 'image' }, ...at },
    { id: '5', sender: 'me', text: '', isGif: true, ...at },
    { id: '6', sender: 'me', text: '', attachment: { name: 'notes.pdf', data: '', type: 'document' }, ...at },
    { id: '7', sender: 'other', text: 'plain words', isEvent: true, eventTitle: 'Doorbell', ...at },
  ];
  assert.deepEqual(toDiaryGenerationHistory(messages).map(item => item.text), [
    '[Voice Note (1:15)]: "hi"',
    '[Shared Video: "clip.mp4"]',
    '[Shared Photo: "look"]',
    '[Shared Photo: "Cat"]',
    '[Sent GIF animation: "GIF"]',
    '[Shared Document: "notes.pdf"]',
    'plain words',
  ]);
  assert.equal(toDiaryGenerationHistory(messages)[6].eventTitle, 'Doorbell');
});

test('recognizes diary generation failure strings and accepts normal prose', () => {
  for (const failure of [
    'Built-in Cloud (Vertex AI) is locked. Please enter the passcode in Settings to unlock server credits.',
    "API Key not configured. Please enter your Gemini AI Studio API key in Settings, or switch to 'Built-in (Vertex AI)' mode.",
    "Unable to connect to the built-in Vertex AI server (timeout). Try again later or switch to 'Custom API Key' in Settings.",
    'Unable to generate diary entry at this time. Please try again later.',
    'Diary generation was cancelled.',
    'Vertex AI server encountered an error while writing diary.',
    "I couldn't find the words for this journal reflection right now...",
    '',
  ]) assert.equal(isDiaryGenerationFailure(failure), true, failure);
  assert.equal(isDiaryGenerationFailure('*Dear Diary,*\nThe rain came back tonight and so did the good mood.'), false);
});

test('creates collision-free entry ids and collects only diary asset keys', () => {
  assert.equal(createDiaryEntryId([], 5), 'memory-5');
  assert.equal(createDiaryEntryId(['memory-5', 'memory-5-2'], 5), 'memory-5-3');
  assert.deepEqual(collectDiaryAssetMediaIds([richBubble(), { ...richBubble(), photoMoments: [{ id: 'x', mediaId: 'chat-media-1', createdAt: 'now' }] }]).sort(), [
    'diary-audio-memory-1-a1', 'diary-narration-memory-1', 'diary-photo-memory-1-p1',
  ]);
});

// ---------------------------------------------------------------------------
// 4A.3 Markdown and pagination
// ---------------------------------------------------------------------------

test('diary markdown renders italic, bold, quotes, emoji and ₹ with no raw HTML', () => {
  const summary = '<img src=x onerror=alert(1)> *Dear Diary,* **bold**\n\n"Stay till the chai gets cold."\n\n🐦🌙 ₹1000 uff yeh baarish...';
  const html = renderToStaticMarkup(React.createElement(React.Fragment, null,
    ...parseDiaryBlocks(summary).map((block, index) => React.createElement(DiaryBlockView, { block, key: index }))));
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('<em>Dear Diary,</em>'));
  assert.ok(html.includes('<strong>bold</strong>'));
  assert.ok(html.includes('diary-pullquote'));
  assert.ok(html.includes('🐦') && html.includes('🌙'));
  assert.ok(html.includes('₹1000 uff yeh baarish...'));
  assert.deepEqual(parseDiaryInline('snake_case_name and 5 * 3 and *open'), [{ kind: 'text', text: 'snake_case_name and 5 * 3 and *open' }]);
  assert.deepEqual(parseDiaryInline('_soft_ **loud** *quiet*').map(token => token.kind), ['em', 'text', 'strong', 'text', 'em']);
});

test('no diary component or utility uses dangerouslySetInnerHTML', () => {
  const files = [
    ...readdirSync('components/diary').map(name => join('components/diary', name)),
    ...readdirSync('utils').filter(name => name.startsWith('diary')).map(name => join('utils', name)),
  ];
  assert.ok(files.length >= 5);
  for (const file of files) assert.ok(!readFileSync(file, 'utf8').includes('dangerouslySetInnerHTML'), file);
});

test('detects the epigraph, salutation, pull-quote and closing', () => {
  const blocks = parseDiaryBlocks('*14 September 2026*\n*Dear Diary,*\nAaj ka din lamba tha.\n\n"Bas paanch minute aur."\n\nWe walked home slowly.\n\nGood night, notebook.', { closing: true });
  assert.deepEqual(blocks.map(block => block.kind), ['epigraph', 'salutation', 'paragraph', 'pullQuote', 'paragraph', 'closing']);
  assert.equal(blocks[0].plainText, '14 September 2026');
  const split = parseDiaryBlocks('*11:40 PM, Friday*\n\n3-4 March,\nThe train was late again.', { closing: true });
  assert.deepEqual(split.map(block => block.kind), ['epigraph', 'salutation', 'paragraph']);
  assert.equal(parseDiaryBlocks('So today, we went out.\n\nNothing else.').some(block => block.kind === 'salutation'), false);
});

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

function checkPagination(name: string, layout: { charsPerLine: number; titleCharsPerLine: number; linesPerPage: number; capacityFactor: number }, checkFill = true) {
  const entries = sortDiaryEntries(buildFixture());
  const { pages, entryFirstPage } = paginateNotebook(entries, layout, { todayKey: TODAY, writtenLaterInHeader: true });
  const byEntry = new Map<string, DiaryPage[]>();
  pages.forEach((page, index) => {
    assert.equal(page.index, index);
    assert.ok(page.blocks.length > 0, `${name}: empty page ${index}`);
    assert.ok(page.usedLines <= page.capacity, `${name}: page ${index} over capacity (${page.usedLines}/${page.capacity})`);
    byEntry.set(page.entryId, [...(byEntry.get(page.entryId) || []), page]);
  });
  for (const entry of entries) {
    const entryPages = byEntry.get(entry.id)!;
    assert.equal(entryFirstPage[entry.id], entryPages[0].index, `${name}: ${entry.id} does not start a page`);
    assert.ok(entryPages[0].isEntryStart && entryPages[entryPages.length - 1].isEntryEnd);
    if (entry.unlockAt && TODAY < entry.unlockAt) {
      assert.equal(entryPages.length, 1);
      assert.equal(entryPages[0].blocks[0].type, 'capsule');
      continue;
    }
    assert.equal(entryPages[0].blocks[0].type, 'header');
    assert.ok(entryPages[0].blocks.some(block => block.type === 'prose'), `${name}: header page without prose`);
    const prose = entryPages.flatMap(page => page.blocks).filter(block => block.type === 'prose');
    assert.equal(normalize(prose.map(block => block.type === 'prose' ? block.inlines.map(inline => inline.text).join('') : '').join(' ')),
      normalize(parseDiaryBlocks(entry.summary, { closing: true }).map(block => block.plainText).join(' ')), `${name}: text lost in ${entry.id}`);
    const proseBlocks = new Set(prose.map(block => block.type === 'prose' ? block.block : null)).size;
    entryPages.forEach((page, index) => {
      const first = page.blocks[0];
      if (proseBlocks >= 2 && first.type === 'prose' && first.block.kind === 'closing') {
        assert.ok(first.continued || page.blocks.some(block => block.type === 'prose' && block.block.kind !== 'closing'), `${name}: closing alone on ${entry.id} page ${index}`);
      }
      const next = entryPages[index + 1];
      if (checkFill && next && next.blocks[0].type === 'prose') {
        assert.ok(page.usedLines >= page.capacity * 0.6, `${name}: page ${page.index} only ${page.usedLines}/${page.capacity} full`);
      }
    });
    const last = entryPages[entryPages.length - 1].blocks;
    assert.ok(last.some(block => block.type === 'signature'), `${name}: missing signature in ${entry.id}`);
  }
  return pages.length;
}

test('paginates the fixture into balanced, lossless pages at phone and spread sizes', () => {
  const phonePages = checkPagination('phone', { charsPerLine: 34, titleCharsPerLine: 24, linesPerPage: 22, capacityFactor: 0.94 });
  const spreadPages = checkPagination('spread', { charsPerLine: 58, titleCharsPerLine: 40, linesPerPage: 30, capacityFactor: 0.94 });
  assert.ok(phonePages > spreadPages && spreadPages >= 22);
  // An 11-line page after the reader's last overflow fallback: still lossless, unclipped and correctly ordered.
  checkPagination('tight', { charsPerLine: 30, titleCharsPerLine: 20, linesPerPage: 14, capacityFactor: 0.82 }, false);
});

// ---------------------------------------------------------------------------
// 4A.4 JSON exports
// ---------------------------------------------------------------------------

test('sanitizes download file names but keeps letters of any script', () => {
  assert.equal(sanitizeDiaryFileName('Mira🐦 / <Diary>?'), 'Mira_Diary');
  assert.equal(sanitizeDiaryFileName('मीरा की डायरी'), 'मीरा_की_डायरी');
  assert.equal(sanitizeDiaryFileName('🌙✨'), 'Persona');
  assert.equal(sanitizeDiaryFileName(''), 'Persona');
});

test('legacy JSON export round-trips through the importer with the 7 core keys', () => {
  const entries = buildFixture().map(entry => ({ ...entry, mood: 'warm' as const, tags: ['x'] }));
  const parsed = JSON.parse(buildLegacyDiaryJson(entries));
  assert.equal(parsed.length, 22);
  for (const item of parsed) {
    const keys = Object.keys(item).filter(key => key !== 'callId');
    assert.deepEqual(keys, ['id', 'chatId', 'title', 'startDate', 'endDate', 'summary', 'createdAt']);
  }
  const target = makeChat('arjun', 'Arjun');
  assert.equal(planDiaryImport(parsed, target, [target]).newCount, 22);
});

test('V2 bundle envelope keeps emoji names and strips the lock and reading position', () => {
  const chat = makeChat('mira', PERSONA, { diaryNotebookMeta: { coverTitle: 'Rooftop Pages', lastOpenedBubbleId: 'a', lastOpenedPageIndex: 2, lock: { enabled: true, saltHex: 'a', hashHex: 'b', updatedAt: 'now' } } });
  const envelope = buildDiaryBundleEnvelope(chat, buildFixture());
  assert.equal(envelope.version, 2);
  assert.equal(envelope.type, 'wassap-diary-bundle');
  assert.equal(envelope.persona.name, PERSONA);
  assert.deepEqual(envelope.persona.notebookMeta, { coverTitle: 'Rooftop Pages' });
  assert.equal(envelope.entries.length, 22);
});

// ---------------------------------------------------------------------------
// 4A.6 Theme tokens and CSS stay in sync
// ---------------------------------------------------------------------------

test('diaryThemes.css declares exactly the token values for all six papers', () => {
  const css = readFileSync('components/diary/diaryThemes.css', 'utf8');
  const clean = (value: string) => value.replace(/\s+/g, '').toLowerCase();
  for (const id of DIARY_THEME_ORDER) {
    const match = css.match(new RegExp(`\\.diary-theme-${id}\\s*\\{([^}]*)\\}`));
    assert.ok(match, `missing .diary-theme-${id}`);
    const vars = Object.fromEntries(Array.from(match![1].matchAll(/--diary-([a-z-]+)\s*:\s*([^;]+);/g)).map(([, key, value]) => [key, clean(value)]));
    const tokens = DIARY_THEMES[id];
    for (const [key, value] of Object.entries({ backdrop: tokens.backdrop, paper: tokens.paper, 'paper-edge': tokens.paperEdge, ink: tokens.ink, muted: tokens.muted, accent: tokens.accent, gutter: tokens.gutter, cloth: tokens.cover.cloth, 'cloth-deep': tokens.cover.clothDeep, foil: tokens.cover.foil })) {
      assert.equal(vars[key], clean(value), `${id} --diary-${key}`);
    }
    if (tokens.extras?.ruleLine) assert.equal(vars['rule-line'], clean(tokens.extras.ruleLine));
    if (tokens.extras?.marginRule) assert.equal(vars['margin-rule'], clean(tokens.extras.marginRule));
    if (tokens.extras?.ornamentOpacity !== undefined) assert.equal(vars['ornament-opacity'], String(tokens.extras.ornamentOpacity));
  }
});

// ---------------------------------------------------------------------------
// 4B: capsules, On This Day, PIN lock, voice clips and placement
// ---------------------------------------------------------------------------

test('time capsule state hides body while sealed or ready and opens when peeked or broken', () => {
  const sealed = getCapsuleState({ unlockAt: '2026-12-31' }, '2026-12-17');
  assert.equal(sealed.isCapsule, true);
  assert.equal(sealed.sealed, true);
  assert.equal(sealed.ready, false);
  assert.equal(sealed.bodyHidden, true);
  assert.equal(sealed.daysLeft, 14);
  assert.equal(sealed.countdownLabel, 'Unlocks in 14 days — Dec 31, 2026');

  const ready = getCapsuleState({ unlockAt: '2026-12-17' }, '2026-12-17');
  assert.equal(ready.ready, true);
  assert.equal(ready.sealed, false);
  assert.equal(ready.bodyHidden, true);

  const peeked = getCapsuleState({ unlockAt: '2026-12-31' }, '2026-12-17', { peeked: true });
  assert.equal(peeked.sealed, false);
  assert.equal(peeked.open, true);
  assert.equal(peeked.bodyHidden, false);

  const redated = getCapsuleState({ unlockAt: '2026-12-31' }, '2026-12-17', { broken: true });
  assert.equal(redated.sealed, true, 'a broken capsule re-dated into the future must seal again');
  assert.equal(redated.bodyHidden, true);

  const broken = getCapsuleState({ unlockAt: '2026-12-17' }, '2026-12-17', { broken: true });
  assert.equal(broken.open, true);
  assert.equal(broken.bodyHidden, false);
});

test('On This Day returns earlier month/year matches newest first and excludes sealed/locked/today/future', () => {
  const makeEntry = (id: string, date: string, extra: Partial<MemoryBubble> = {}): MemoryBubble => ({
    id, chatId: 'a', title: id, startDate: date, endDate: date, summary: `Entry ${id}`, createdAt: noon(date), ...extra,
  });
  const unlocked = makeChat('a', 'Mira', {
    memoryBubbles: [
      makeEntry('nov20', '2026-11-20'),
      makeEntry('aug20', '2026-08-20'),
      makeEntry('yr25', '2025-12-20'),
      makeEntry('dec19', '2026-12-19'),
      makeEntry('today', '2026-12-20'),
      makeEntry('future', '2027-01-20'),
      makeEntry('sealed', '2026-10-20', { unlockAt: '2027-01-01' }),
    ],
  });
  const locked = makeChat('b', 'Arjun', {
    diaryNotebookMeta: { lock: { enabled: true, saltHex: 'aa', hashHex: 'bb', updatedAt: noon('2026-12-01') } },
    memoryBubbles: [makeEntry('locked-hit', '2026-11-20', { chatId: 'b' })],
  });
  const hits = findOnThisDayMemories([unlocked, locked], '2026-12-20');
  assert.deepEqual(hits.map(item => [item.entry.id, item.label]), [
    ['nov20', '1 month ago today'],
    ['aug20', '4 months ago today'],
    ['yr25', '1 year ago today'],
  ]);
});

test('notebook PIN lock uses salted PBKDF2-SHA256, rejects bad PINs and updates session registry', async () => {
  assert.equal(DIARY_LOCK_PBKDF2_ITERATIONS, 150000);
  assert.equal(isValidDiaryPin('12'), false);
  assert.equal(isValidDiaryPin('12a4'), false);
  assert.equal(isValidDiaryPin('2468'), true);
  assert.equal(isValidDiaryPin('12345678'), true);
  assert.equal(isValidDiaryPin('123456789'), false);

  const lockA = await createDiaryLock('2468', 'Rooftop');
  const lockB = await createDiaryLock('2468', 'Rooftop');
  assert.match(lockA.saltHex, /^[0-9a-f]{32}$/);
  assert.match(lockA.hashHex, /^[0-9a-f]{64}$/);
  assert.notEqual(lockA.saltHex, lockB.saltHex);
  assert.notEqual(lockA.hashHex, lockB.hashHex);
  assert.equal(await verifyDiaryPin('2468', lockA), true);
  assert.equal(await verifyDiaryPin('1357', lockA), false);

  const chat = makeChat('pin-test', 'Mira', { diaryNotebookMeta: { lock: lockA } });
  let ticks = 0;
  const unsub = subscribeNotebookLocks(() => { ticks += 1; });
  try {
    const startVer = getNotebookLockVersion();
    assert.equal(isNotebookLocked(chat), true);
    unlockNotebookSession(chat.id);
    assert.equal(isNotebookLocked(chat), false);
    assert.equal(getNotebookLockVersion(), startVer + 1);
    lockNotebookSession(chat.id);
    assert.equal(isNotebookLocked(chat), true);
    assert.equal(ticks, 2);
  } finally {
    unsub();
  }
});

test('collectChatVoiceClips collects voice notes/audio files only and clampPlacement bounds anchors', () => {
  const clips = collectChatVoiceClips({
    name: 'Mira',
    messages: [
      { id: 'm1', sender: 'other', text: 'vm', timestamp: '10:00', voiceMediaId: 'voice-1', voiceDuration: 12 },
      { id: 'm2', sender: 'me', text: 'va', timestamp: '10:01', voiceAttachment: { data: 'data:audio/wav;base64,AA==', mimeType: 'audio/wav', duration: 5 } },
      { id: 'm3', sender: 'other', text: 'att', timestamp: '10:02', attachment: { type: 'audio', name: 'clip.mp3', data: 'data:audio/mpeg;base64,AA==' } },
      { id: 'm4', sender: 'other', text: 'photo', timestamp: '10:03', mediaId: 'img-1', attachment: { type: 'image', name: 'pic.jpg' } },
      { id: 'm5', sender: 'other', text: 'del', timestamp: '10:04', voiceMediaId: 'voice-del', isDeleted: true },
    ] as Message[],
  });
  assert.deepEqual(clips.map(clip => clip.messageId), ['m3', 'm2', 'm1']);
  assert.equal(clampPlacement(undefined, 4), undefined);
  assert.equal(clampPlacement(-2, 4), 0);
  assert.equal(clampPlacement(2.4, 4), 2);
  assert.equal(clampPlacement(9, 4), 4);
});

// ---------------------------------------------------------------------------
// 4C: Voice Book sanitizer, chunker, WAV stitcher, hash and TTS wrapper
// ---------------------------------------------------------------------------

function makePcmWav(samples: Int16Array, sampleRate: number, options: { listChunk?: boolean; unknownDataSize?: boolean } = {}): string {
  const pcmBytes = samples.length * 2;
  const listBytes = options.listChunk ? 12 : 0; // "LIST" + size(4) + "INFO"
  const buf = new Uint8Array(44 + listBytes + pcmBytes);
  const view = new DataView(buf.buffer);
  const tag = (at: number, text: string) => { for (let i = 0; i < 4; i += 1) view.setUint8(at + i, text.charCodeAt(i)); };
  tag(0, 'RIFF');
  view.setUint32(4, buf.length - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  let pos = 36;
  if (options.listChunk) {
    tag(pos, 'LIST');
    view.setUint32(pos + 4, 4, true);
    tag(pos + 8, 'INFO');
    pos += 12;
  }
  tag(pos, 'data');
  view.setUint32(pos + 4, options.unknownDataSize ? 0xffffffff : pcmBytes, true);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(pos + 8 + i * 2, samples[i], true);
  return `data:audio/wav;base64,${bytesToBase64(buf)}`;
}

test('prepareDiaryTextForTts cleans markdown, emoji and currency without altering meaning', () => {
  const prepared = prepareDiaryTextForTts(
    '*Dear Diary,* **bold** 🌻✨ 🤦🏻‍♀️ ₹1000 *sighs* "pagal" aaj ka din...',
    { title: 'Rainy night 🌙', dateLabel: '14 Sep 2026', readTitleAndDate: true },
  );
  const spoken = prepared.paragraphs.map(p => p.spokenText).join(' ');
  assert.ok(!spoken.includes('*'));
  assert.ok(!/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F]/u.test(spoken));
  assert.ok(spoken.includes('1000 rupees'));
  assert.ok(spoken.includes('pagal'));
  assert.ok(spoken.includes('aaj ka din...'));
  assert.ok(spoken.includes('[sighs]'));
  assert.equal(prepared.intro, 'Rainy night. 14 Sep 2026.');
  assert.ok(!/[\p{Extended_Pictographic}]/u.test(prepared.intro || ''));
});

test('chunkDiaryParagraphsForTts keeps every chunk <= 850 chars and preserves spoken text', () => {
  const entries = buildFixture();
  for (const entry of entries) {
    const prepared = prepareDiaryTextForTts(entry.summary, { readTitleAndDate: false });
    const chunks = chunkDiaryParagraphsForTts(prepared, { targetMin: 450, targetMax: 700, hardMax: 850 });
    assert.ok(chunks.length >= 1);
    for (const chunk of chunks) {
      assert.ok(chunk.text.length <= 850, `${entry.id} chunk ${chunk.index} length ${chunk.text.length}`);
    }
    const norm = (text: string) => text.replace(/\s+/g, ' ').trim();
    assert.equal(norm(chunks.map(c => c.text).join(' ')), norm(prepared.paragraphs.map(p => p.spokenText).join(' ')), `lossless chunks for ${entry.id}`);
    if (entry.id === 'memory-1788800000000') {
      assert.ok(chunks.length >= 3 && chunks.length <= 6, `recollection chunk count: ${chunks.length}`);
    }
  }
});

test('stitchWavDataUrls resamples, accepts headerless PCM and LIST/streamed WAV, and writes exact gaps/offsets', () => {
  const s1 = new Int16Array(2400).fill(1000);
  const s2 = new Int16Array(9600).fill(2000); // 48 kHz -> 4800 @ 24 kHz
  const s3 = new Int16Array(1200).fill(-1000);
  const s3Bytes = new Uint8Array(s3.length * 2);
  const s3View = new DataView(s3Bytes.buffer);
  for (let i = 0; i < s3.length; i += 1) s3View.setInt16(i * 2, s3[i], true);

  const stitched = stitchWavDataUrls(
    [makePcmWav(s1, 24000, { listChunk: true, unknownDataSize: true }), makePcmWav(s2, 48000), bytesToBase64(s3Bytes)],
    [DIARY_PARAGRAPH_GAP_MS, DIARY_SPLIT_GAP_MS],
  );
  const expectedDataBytes = (2400 + 11520 + 4800 + 4800 + 1200) * 2;
  assert.equal(expectedDataBytes, 49440);
  assert.equal(stitched.bytes.length, 44 + expectedDataBytes);
  const view = new DataView(stitched.bytes.buffer, stitched.bytes.byteOffset, stitched.bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...stitched.bytes.slice(at, at + 4));
  assert.equal(tag(0), 'RIFF');
  assert.equal(view.getUint32(4, true), 36 + expectedDataBytes);
  assert.equal(tag(8), 'WAVE');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint32(28, true), 48000); // byteRate
  assert.equal(view.getUint16(32, true), 2); // blockAlign
  assert.equal(view.getUint16(34, true), 16); // bitsPerSample
  const parsed = parseWavBytes(stitched.bytes);
  assert.equal(parsed?.data.length, expectedDataBytes);
  assert.ok(Math.abs(stitched.durationSec - 1.03) < 1e-6);
  const expectedOffsets = [[0, 0.1], [0.58, 0.78], [0.98, 1.03]];
  stitched.chunkOffsets.forEach((offset, index) => {
    assert.ok(Math.abs(offset.startSec - expectedOffsets[index][0]) < 1e-6, `start ${index}: ${offset.startSec}`);
    assert.ok(Math.abs(offset.endSec - expectedOffsets[index][1]) < 1e-6, `end ${index}: ${offset.endSec}`);
  });
});

test('computeDiaryTextHash ignores emoji/markdown-only edits and flags spoken word changes', () => {
  const base = '*Dear Diary,* today was **warm** and quiet.';
  const hash = computeDiaryTextHash(base);
  assert.equal(computeDiaryTextHash(base), hash);
  assert.equal(computeDiaryTextHash('Dear Diary, today was warm and quiet. 🌙'), hash);
  const changed = 'Dear Diary, today was cold and quiet.';
  assert.notEqual(computeDiaryTextHash(changed), hash);
  const narration = { mediaId: 'diary-narration-1', voiceLabel: 'Aoede (Prebuilt)', voiceModel: 'm', durationSec: 10, createdAt: noon(TODAY), sourceTextHash: hash, chunkCount: 1 };
  assert.equal(isNarrationOutOfSync({ summary: base, narration }), false);
  assert.equal(isNarrationOutOfSync({ summary: changed, narration }), true);
});

test('synthesizeDiaryChunkTTS supports Studio SDK, Built-in Cloud, locked cloud, and abort', async () => {
  const pcm = Buffer.from(new Uint8Array(480)).toString('base64');
  const genMock = mock.method(Models.prototype as any, 'generateContentInternal', async (req: any) => {
    assert.equal(req.config?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName, 'Aoede');
    return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm } }] } }] };
  });
  let fetchCalled = 0;
  let lastBody: any = null;
  const fetchMock = mock.method(globalThis, 'fetch', async (url: any, init: any) => {
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    fetchCalled += 1;
    assert.match(String(url), /\/api\/gemini\/tts$/);
    lastBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ ok: true, audioData: `data:audio/wav;base64,${pcm}` }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  try {
    const studioRes = await synthesizeDiaryChunkTTS({
      text: 'Hello diary.',
      voiceName: 'Aoede',
      settings: { theme: 'dark', shareUserInfo: true, aiProvider: 'studio', apiKey: 'AIzaTestKey' },
      persona: { name: 'Mira' },
    });
    assert.equal(studioRes.ok, true);
    assert.match(studioRes.audioDataUrl || '', /^data:audio\/wav;base64,UklGR/);

    const lockedRes = await synthesizeDiaryChunkTTS({
      text: 'Hello diary.',
      voiceName: 'Aoede',
      settings: { theme: 'dark', shareUserInfo: true, aiProvider: 'vertex', isVertexUnlocked: false },
      persona: { name: 'Mira' },
    });
    assert.equal(lockedRes.ok, false);
    assert.equal(fetchCalled, 0);

    const cloudRes = await synthesizeDiaryChunkTTS({
      text: 'Cloud diary line.',
      voiceName: 'Aoede',
      settings: { theme: 'dark', shareUserInfo: true, aiProvider: 'vertex', isVertexUnlocked: true },
      persona: { name: 'Mira' },
    });
    assert.equal(cloudRes.ok, true);
    assert.equal(lastBody.text, 'Cloud diary line.');
    assert.equal(lastBody.voiceName, 'Aoede');

    const abort = new AbortController();
    abort.abort();
    const abortedRes = await synthesizeDiaryChunkTTS({
      text: 'Stop early.',
      voiceName: 'Aoede',
      settings: { theme: 'dark', shareUserInfo: true, aiProvider: 'vertex', isVertexUnlocked: true },
      persona: { name: 'Mira' },
      signal: abort.signal,
    });
    assert.equal(abortedRes.ok, false);
  } finally {
    genMock.mock.restore();
    fetchMock.mock.restore();
  }
});

// ---------------------------------------------------------------------------
// 4D: zip reader, docx, standalone HTML, bundle round-trip & cross-persona guard
// ---------------------------------------------------------------------------

function makeDeflatedZip(name: string, data: Uint8Array, options: { encrypted?: boolean } = {}): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const deflated = deflateRawSync(data);
  const crc = computeCRC32(data);
  const local = new Uint8Array(30 + nameBytes.length + deflated.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(6, 0x0800 | (options.encrypted ? 0x0001 : 0), true);
  lv.setUint16(8, 8, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, deflated.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(deflated, 30 + nameBytes.length);

  const cd = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(cd.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint16(8, 0x0800 | (options.encrypted ? 0x0001 : 0), true);
  cv.setUint16(10, 8, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, deflated.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, nameBytes.length, true);
  cd.set(nameBytes, 46);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, cd.length, true);
  ev.setUint32(16, local.length, true);

  const out = new Uint8Array(local.length + cd.length + eocd.length);
  out.set(local, 0);
  out.set(cd, local.length);
  out.set(eocd, local.length + cd.length);
  return out;
}

function assertWellFormedXml(xml: string, label: string) {
  const cleaned = xml.replace(/<\?xml[^?]*\?>/, '');
  const stack: string[] = [];
  const tokenRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(cleaned))) {
    assert.equal(match.index, cursor, `${label}: unexpected XML token near ${cleaned.slice(cursor, cursor + 40)}`);
    cursor = match.index + match[0].length;
    if (match[5] !== undefined) {
      assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(match[5]), `${label}: unescaped & in text`);
      continue;
    }
    const [, closing, tag, , selfClosing] = match;
    if (selfClosing) continue;
    if (closing) assert.equal(stack.pop(), tag, `${label}: mismatched closing </${tag}>`);
    else stack.push(tag);
  }
  assert.equal(cursor, cleaned.length, `${label}: trailing unparsed XML`);
  assert.deepEqual(stack, [], `${label}: unclosed XML tags`);
}

// Minimal 1x1 JPEG bytes with a valid SOF0 marker (width=4, height=3).
const SYNTHETIC_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x03, 0x00, 0x04, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9,
]);
const SYNTHETIC_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x08,
]);

test('parseZipArchive round-trips Store/Deflate archives and rejects corrupt or encrypted zips', async () => {
  const allBytes = new Uint8Array(256).map((_, i) => i);
  const storeZip = createZipArchive([
    { name: 'photos/🐦-1.jpg', data: allBytes },
    { name: 'manifest.json', data: '{"note":"मीरा 🌙"}' },
    { name: 'empty.txt', data: new Uint8Array(0) },
  ]);
  const parsed = await parseZipArchive(storeZip);
  assert.deepEqual(parsed.map(e => e.name), ['photos/🐦-1.jpg', 'manifest.json', 'empty.txt']);
  assert.deepEqual(parsed[0].data, allBytes);
  assert.equal(new TextDecoder().decode(parsed[1].data), '{"note":"मीरा 🌙"}');
  assert.equal(parsed[2].data.length, 0);

  const deflated = await parseZipArchive(makeDeflatedZip('hello.txt', new TextEncoder().encode('Hello deflated diary!')));
  assert.equal(new TextDecoder().decode(deflated[0].data), 'Hello deflated diary!');

  const corrupted = storeZip.slice();
  corrupted[corrupted.indexOf(42)] ^= 0xff;
  await assert.rejects(() => parseZipArchive(corrupted), /integrity check/);
  await assert.rejects(() => parseZipArchive(makeDeflatedZip('secret.txt', new Uint8Array([1]), { encrypted: true })), /encrypted/);
});

test('readImageDimensions parses JPEG SOF0, PNG IHDR, and exits cleanly on malformed length=0', () => {
  assert.deepEqual(readImageDimensions(SYNTHETIC_JPEG), { width: 4, height: 3 });
  assert.deepEqual(readImageDimensions(SYNTHETIC_PNG), { width: 16, height: 8 });
  const badJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert.equal(readImageDimensions(badJpeg), null);
});

test('docx, standalone HTML, and zip bundle exports are valid, escaped, and guard cross-persona keys', async () => {
  const photoKey = 'diary-photo-entry-1-p1';
  const pinKey = 'diary-audio-entry-1-a1';
  const narrKey = 'diary-narration-entry-1';
  const photoUrl = `data:image/jpeg;base64,${bytesToBase64(SYNTHETIC_JPEG)}`;
  const audioUrl = makePcmWav(new Int16Array(240), 24000);
  const entry: MemoryBubble = {
    id: 'entry-1',
    chatId: 'mira',
    title: 'Tom & "Jerry\'s" <Diary> </script><script>window.__x=1</script>',
    startDate: '2026-12-10',
    endDate: '2026-12-10',
    summary: 'Paragraph one with **bold** and *italic*.\n\n"A pull quote."\n\nGoodnight.',
    createdAt: noon('2026-12-10'),
    photoMoments: [{ id: 'p1', mediaId: photoKey, frameStyle: 'washi', caption: 'Tea & rain', createdAt: noon('2026-12-10') }],
    audioPins: [{ id: 'a1', mediaId: pinKey, label: 'Laugh', durationSec: 1, createdAt: noon('2026-12-10') }],
    narration: { mediaId: narrKey, voiceLabel: 'Aoede (Prebuilt)', voiceModel: 'm', durationSec: 1, createdAt: noon('2026-12-10'), sourceTextHash: '00000000', chunkCount: 1 },
  };
  const chat = makeChat('mira', PERSONA, { memoryBubbles: [entry], diaryNotebookMeta: { coverTitle: 'Keepsake', coverMediaId: 'diary-cover-mira' } });
  const input: DiaryExportInput = {
    chat,
    entries: [entry],
    pages: [entry],
    sealedIds: [],
    title: 'Keepsake',
    theme: 'cream-parchment',
    font: 'literary-serif',
    media: { [photoKey]: photoUrl, [pinKey]: audioUrl, [narrKey]: audioUrl, 'diary-cover-mira': photoUrl },
    options: { ...DEFAULT_DIARY_EXPORT_OPTIONS, includeAudio: true, keepsake: true },
  };

  const docxParts = await parseZipArchive(buildDiaryDocx(input));
  const partMap = new Map(docxParts.map(part => [part.name, part.data]));
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/media/image1.jpg']) {
    assert.ok(partMap.has(name), `missing docx part ${name}`);
  }
  const decoder = new TextDecoder();
  for (const [name, bytes] of partMap) {
    if (name.endsWith('.xml') || name.endsWith('.rels')) assertWellFormedXml(decoder.decode(bytes), name);
  }
  const docXml = decoder.decode(partMap.get('word/document.xml')!);
  const relsXml = decoder.decode(partMap.get('word/_rels/document.xml.rels')!);
  assert.ok(docXml.includes('Tom &amp; &quot;Jerry&apos;s&quot; &lt;Diary&gt;'));
  for (const [, relId] of docXml.matchAll(/r:embed="([^"]+)"/g)) {
    assert.ok(relsXml.includes(`Id="${relId}"`), `unresolved r:embed ${relId}`);
  }

  const html = buildStandaloneDiaryHtml(input);
  assert.equal((html.match(/<script\b/gi) || []).length, 1, 'XSS title must not inject a second <script>');
  assert.ok(html.includes('&lt;/script&gt;&lt;script&gt;window.__x=1&lt;/script&gt;'));
  assert.ok(html.includes(`--paper:${DIARY_THEMES['cream-parchment'].paper}`));
  assert.ok(html.includes('.frame-washi'));
  assert.ok(html.includes('data:image/jpeg;base64,'));
  assert.ok(!/https?:\/\//i.test(html), 'standalone HTML must contain no remote URLs');
  assert.ok(html.includes('<audio controls'));
  const htmlNoAudio = buildStandaloneDiaryHtml({ ...input, options: { ...input.options, includeAudio: false } });
  assert.ok(!htmlNoAudio.includes('<audio'));

  const bundleBytes = buildDiaryBundleZip(input);
  const bundle = await readDiaryBundleZip(bundleBytes);
  const target = makeChat('arjun', 'Arjun');
  const plan = planDiaryImport(bundle.raw, target, [target], { sourceKind: 'zip-bundle' });
  assert.equal(plan.newCount, 1);
  assert.equal(plan.photoCount, 1);
  assert.equal(plan.audioPinCount, 1);
  assert.equal(plan.narrationCount, 1);
  assert.equal(plan.notebookMeta?.coverMediaId, 'diary-cover-arjun');
  assert.equal(plan.assetKeyMap['diary-cover-mira'], 'diary-cover-arjun');

  // Security check: a non-colliding entry pointing at another persona's cover key gets rekeyed.
  const crafted = {
    version: 2,
    type: 'wassap-diary-bundle',
    exportedAt: noon(TODAY),
    persona: { name: 'Other' },
    entries: [{
      ...entry,
      id: 'unique-entry-999',
      photoMoments: [{ id: 'p9', mediaId: 'diary-cover-mira', createdAt: noon(TODAY) }],
    }],
  };
  const safePlan = planDiaryImport(crafted, target, [chat, target], { sourceKind: 'zip-bundle' });
  assert.equal(safePlan.entries[0].photoMoments?.[0].mediaId, 'diary-photo-unique-entry-999-p9');
  assert.equal(safePlan.assetKeyMap['diary-cover-mira'], 'diary-photo-unique-entry-999-p9');
});

test('zip bundle parts match archive bytes, avoid duplicating WAVs inside keepsake.html, and restore missing media into existing entries', async () => {
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';
  const wav = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';
  const clip = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAE=';
  const entry: MemoryBubble = {
    id: 'memory-zip-1',
    chatId: 'mira',
    title: 'Rainy Walk',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    summary: 'Walked by the park.',
    createdAt: noon('2026-12-01'),
    photoMoments: [{ id: 'p1', mediaId: 'diary-photo-memory-zip-1-p1', createdAt: noon('2026-12-01') }],
    audioPins: [{ id: 'a1', mediaId: 'diary-audio-memory-zip-1-a1', label: 'Rain', durationSec: 2, createdAt: noon('2026-12-01') }],
    narration: {
      mediaId: 'diary-narration-memory-zip-1',
      voiceLabel: 'Aoede (Prebuilt)',
      voiceModel: 'gemini-3.8-flash-tts',
      durationSec: 3,
      createdAt: noon('2026-12-01'),
      sourceTextHash: 'hash1',
      chunkCount: 1,
    },
  };
  const sourceChat: Chat = {
    ...makeChat('mira', 'Mira'),
    memoryBubbles: [entry],
    diaryNotebookMeta: { coverMediaId: 'diary-cover-mira' },
  };
  const input = {
    chat: sourceChat,
    entries: [entry],
    pages: [entry],
    sealedIds: [],
    title: "Mira's Journal",
    theme: 'cream-parchment' as const,
    font: 'literary-serif' as const,
    media: {
      'diary-photo-memory-zip-1-p1': photo,
      'diary-audio-memory-zip-1-a1': clip,
      'diary-narration-memory-zip-1': wav,
      'diary-cover-mira': photo,
    },
    options: { ...DEFAULT_DIARY_EXPORT_OPTIONS, includeAudio: true, keepsake: true },
  };

  const archiveBytes = buildDiaryBundleZip(input);
  const partsBlob = new Blob(buildDiaryBundleZipParts(input), { type: 'application/zip' });
  const partsBytes = new Uint8Array(await partsBlob.arrayBuffer());
  assert.equal(partsBytes.length, archiveBytes.length);

  const archiveBundle = await readDiaryBundleZip(archiveBytes);
  const bundle = await readDiaryBundleZip(partsBytes);
  assert.deepEqual(
    { ...(bundle.raw as Record<string, unknown>), exportedAt: 'fixed' },
    { ...(archiveBundle.raw as Record<string, unknown>), exportedAt: 'fixed' },
  );
  assert.deepEqual(bundle.assets, archiveBundle.assets);
  const decoder = new TextDecoder('utf-8');
  const keepsakeHtml = decoder.decode(bundle.files.get('keepsake.html')!);
  assert.ok(!keepsakeHtml.includes('<audio'), 'embedded keepsake.html should omit duplicate base64 audio when WAVs are bundled');
  assert.ok(bundle.files.has('narrations/memory-zip-1.wav'));
  assert.ok(bundle.files.has('audio-pins/memory-zip-1-a1.wav'));
  assert.ok(bundle.files.has('photos/memory-zip-1-p1.jpg'));
  assert.ok(bundle.files.has('cover/cover.jpg'));

  // Re-import into a notebook that already has the entry's text (e.g., from Cloud Save) without its media metadata.
  const existingEntry: MemoryBubble = {
    id: 'local-copy-1',
    chatId: 'mira-b',
    title: 'Rainy Walk',
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    summary: 'Walked by the park. (local edit)',
    createdAt: noon('2026-12-01'),
  };
  const target: Chat = { ...makeChat('mira-b', 'Mira'), memoryBubbles: [existingEntry] };
  const plan = planDiaryImport(bundle.raw, target, [target], { sourceKind: 'zip-bundle' });
  assert.equal(plan.newCount, 0);
  assert.equal(plan.duplicateCount, 1);
  assert.equal(plan.mediaMerges?.length, 1);

  const sources = collectDiaryImportAssetSources(plan, bundle, target, { includeExisting: true });
  const counts = countBundleAssetSources(sources);
  assert.deepEqual(counts, { photos: 1, clips: 1, narrations: 1, covers: 1 });
  assert.ok(sources.filter(s => s.kind !== 'cover').every(s => s.forExisting));
  assert.ok(sources.some(s => s.key === 'diary-narration-local-copy-1'));
  assert.ok(sources.some(s => s.key === 'diary-photo-local-copy-1-p1'));
  assert.ok(sources.some(s => s.key === 'diary-audio-local-copy-1-a1'));

  // Applying with only the photo available merges only the photo (never attaches dead narration/clip pointers).
  const photoOnly = new Set(['diary-photo-local-copy-1-p1', 'diary-cover-mira-b']);
  const partialMerged = applyDiaryImport(target, plan, photoOnly);
  assert.equal(partialMerged.memoryBubbles?.[0].summary, 'Walked by the park. (local edit)');
  assert.equal(partialMerged.memoryBubbles?.[0].photoMoments?.length, 1);
  assert.equal(partialMerged.memoryBubbles?.[0].audioPins, undefined);
  assert.equal(partialMerged.memoryBubbles?.[0].narration, undefined);

  // Applying with all bundled keys merges photos, audio pins, and narration cleanly without duplicating the entry.
  const allKeys = new Set(sources.map(s => s.key));
  const fullMerged = applyDiaryImport(target, plan, allKeys);
  assert.equal(fullMerged.memoryBubbles?.length, 1);
  assert.equal(fullMerged.memoryBubbles?.[0].photoMoments?.[0].mediaId, 'diary-photo-local-copy-1-p1');
  assert.equal(fullMerged.memoryBubbles?.[0].audioPins?.[0].mediaId, 'diary-audio-local-copy-1-a1');
  assert.equal(fullMerged.memoryBubbles?.[0].narration?.mediaId, 'diary-narration-local-copy-1');
  assert.equal(fullMerged.diaryNotebookMeta?.coverMediaId, 'diary-cover-mira-b');
});
