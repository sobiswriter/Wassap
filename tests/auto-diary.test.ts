import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_AUTO_DIARY_MIN_MESSAGES,
  DEFAULT_AUTO_RECOLLECTION_MIN_MESSAGES,
  addDaysToDateKey,
  buildAutoDiaryEntryTitle,
  formatAutoDiaryToast,
  getAutoDiaryDuplicateNotice,
  hasDiaryEntryForDate,
  hasRecollectionForRange,
  planAutoDiaryTasks,
  recordAutoDiaryAttempt,
  resolveAutoDiaryThresholds,
} from '../utils/autoDiary';
import type { Chat, MemoryBubble, Message } from '../types';

function makeMessages(date: string, count: number, extra: Partial<Message> = {}): Message[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `${date}-${idx}`,
    sender: idx % 2 === 0 ? 'me' : 'other',
    text: `Message ${idx}`,
    timestamp: '12:00',
    date,
    ...extra,
  }));
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 'c1',
    name: 'Mira',
    avatar: '/favicon.svg',
    lastMessage: '',
    lastMessageTime: '',
    status: 'offline',
    messages: [],
    memoryBubbles: [],
    ...overrides,
  };
}

test('resolveAutoDiaryThresholds defaults ON with 80 daily and 300 2-day recollection thresholds', () => {
  assert.deepEqual(resolveAutoDiaryThresholds(), {
    enabled: true,
    dailyMin: DEFAULT_AUTO_DIARY_MIN_MESSAGES,
    recollectionMin: DEFAULT_AUTO_RECOLLECTION_MIN_MESSAGES,
  });
  assert.equal(resolveAutoDiaryThresholds({ theme: 'dark', shareUserInfo: true, autoDiaryEnabled: false }).enabled, false);
  assert.equal(resolveAutoDiaryThresholds({ theme: 'dark', shareUserInfo: true, autoDiaryMinMessages: 5 }).dailyMin, 5);
  assert.equal(resolveAutoDiaryThresholds({ theme: 'dark', shareUserInfo: true, autoRecollectionMinMessages: 45 }).recollectionMin, 45);
  assert.equal(resolveAutoDiaryThresholds({ theme: 'dark', shareUserInfo: true, autoDiaryMinMessages: 1000 }).dailyMin, 1000);
  assert.equal(resolveAutoDiaryThresholds({ theme: 'dark', shareUserInfo: true, autoDiaryMinMessages: 0 }).dailyMin, DEFAULT_AUTO_DIARY_MIN_MESSAGES);
  assert.equal(addDaysToDateKey('2026-12-21', -1), '2026-12-20');
  assert.equal(addDaysToDateKey('2026-12-21', -2), '2026-12-19');
});

test('planAutoDiaryTasks schedules daily diaries at 80+ msgs and ALSO keeps a 2-day recollection at 300+ msgs', () => {
  const chat = makeChat({
    messages: [
      ...makeMessages('2026-12-19', 160),
      ...makeMessages('2026-12-20', 150),
      ...makeMessages('2026-12-20', 10, { isDeleted: true }),
      ...makeMessages('2026-12-20', 5, { isEvent: true }),
      ...makeMessages('2026-12-21', 200), // today (in progress) — never triggers yet
    ],
  });
  const tasks = planAutoDiaryTasks(chat, '2026-12-21');
  assert.deepEqual(tasks.map(t => [t.kind, t.startDate, t.endDate, t.messageCount]), [
    ['diary', '2026-12-19', '2026-12-19', 160],
    ['diary', '2026-12-20', '2026-12-20', 150],
    ['recollection', '2026-12-19', '2026-12-20', 310],
  ]);

  assert.equal(buildAutoDiaryEntryTitle('Mira', 'diary', '2026-12-20', '2026-12-20').startsWith('Mira - '), true);
  assert.match(buildAutoDiaryEntryTitle('Mira', 'recollection', '2026-12-19', '2026-12-20'), /Recollection of Events/);
  assert.equal(
    formatAutoDiaryToast('Mira', [{ entryType: 'diary' }, { entryType: 'diary' }, { entryType: 'recollection' }]),
    'Mira wrote 2 diaries & a 2-day recollection',
  );
});

test('planAutoDiaryTasks respects existing diaries/recollections separately, skips <80 days, groups, disabled settings, and retry cap', () => {
  const existingDiary: MemoryBubble = {
    id: 'm1',
    chatId: 'c1',
    title: 'Manual day',
    startDate: '2026-12-20',
    endDate: '2026-12-20',
    summary: 'Already wrote this.',
    createdAt: '2026-12-20T23:00:00.000Z',
    entryType: 'diary',
  };
  const existingRecollection: MemoryBubble = {
    id: 'm2',
    chatId: 'c1',
    title: 'Mira - Recollection of Events (19–20 Dec 2026)',
    startDate: '2026-12-19',
    endDate: '2026-12-20',
    summary: 'Already recollected.',
    createdAt: '2026-12-21T00:05:00.000Z',
    entryType: 'recollection',
  };

  assert.equal(hasDiaryEntryForDate([existingDiary], '2026-12-20'), true);
  assert.equal(hasDiaryEntryForDate([existingRecollection], '2026-12-20'), false);
  assert.equal(hasRecollectionForRange([existingDiary], '2026-12-19', '2026-12-20'), false);
  assert.equal(hasRecollectionForRange([existingRecollection], '2026-12-19', '2026-12-20'), true);
  assert.match(getAutoDiaryDuplicateNotice([existingDiary], '2026-12-20', '2026-12-20') || '', /already exists/);
  assert.match(getAutoDiaryDuplicateNotice([existingRecollection], '2026-12-19', '2026-12-20') || '', /already covers/);

  // Only dayBefore (2026-12-19) remains missing when yesterday already has a manual diary and 2-day recollection exists.
  const chat = makeChat({
    messages: [
      ...makeMessages('2026-12-19', 85),
      ...makeMessages('2026-12-20', 220),
    ],
    memoryBubbles: [existingDiary, existingRecollection],
  });
  assert.deepEqual(planAutoDiaryTasks(chat, '2026-12-21').map(t => t.key), ['diary:2026-12-19']);

  // Below threshold (79 msgs) does not trigger.
  assert.deepEqual(planAutoDiaryTasks(makeChat({ messages: makeMessages('2026-12-20', 79) }), '2026-12-21'), []);

  // Group chat, memory off, setting off, and retry cap all skip cleanly.
  assert.deepEqual(planAutoDiaryTasks(makeChat({ isGroup: true, messages: makeMessages('2026-12-20', 100) }), '2026-12-21'), []);
  assert.deepEqual(planAutoDiaryTasks(makeChat({ memoryEnabled: false, messages: makeMessages('2026-12-20', 100) }), '2026-12-21'), []);
  assert.deepEqual(
    planAutoDiaryTasks(makeChat({ messages: makeMessages('2026-12-20', 100) }), '2026-12-21', { theme: 'dark', shareUserInfo: true, autoDiaryEnabled: false }),
    [],
  );

  const attempts = recordAutoDiaryAttempt(
    recordAutoDiaryAttempt({ 'diary:2026-12-01': 2 }, 'diary:2026-12-20', '2026-12-21'),
    'diary:2026-12-20',
    '2026-12-21',
  );
  assert.equal(attempts['diary:2026-12-01'], undefined, 'old attempt keys should be pruned');
  assert.equal(attempts['diary:2026-12-20'], 2);
  assert.deepEqual(planAutoDiaryTasks(makeChat({ messages: makeMessages('2026-12-20', 100), autoDiaryAttemptedKeys: attempts }), '2026-12-21'), []);
});
