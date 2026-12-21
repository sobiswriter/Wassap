import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNotebookAudioQueue,
  buildShuffleOrder,
  nextLoopMode,
  resolveNextOrderPos,
  resolvePrevOrderPos,
} from '../components/diary/diaryAudioPlayer';
import type { Chat, MemoryBubble } from '../types';

function makeEntry(id: string, startDate: string, extra: Partial<MemoryBubble> = {}): MemoryBubble {
  return {
    id,
    chatId: 'c1',
    title: `Entry ${id}`,
    startDate,
    endDate: startDate,
    summary: `Summary for ${id}`,
    createdAt: `${startDate}T12:00:00.000Z`,
    ...extra,
  };
}

function makeNarration(id: string, durationSec = 60) {
  return {
    mediaId: `diary-narration-${id}`,
    voiceLabel: 'Aoede (Prebuilt)',
    voiceModel: 'gemini-3.8-flash-tts',
    durationSec,
    createdAt: '2026-12-20T12:00:00.000Z',
    sourceTextHash: 'hash',
    chunkCount: 1,
  };
}

test('buildShuffleOrder pins the active index first and returns a complete permutation', () => {
  const rng = () => 0.42;
  const order = buildShuffleOrder(5, 2, rng);
  assert.equal(order[0], 2);
  assert.deepEqual([...order].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.deepEqual(buildShuffleOrder(0, 0), []);
  assert.deepEqual(buildShuffleOrder(1, 0), [0]);
});

test('nextLoopMode cycles all -> one -> off -> all', () => {
  assert.equal(nextLoopMode('all'), 'one');
  assert.equal(nextLoopMode('one'), 'off');
  assert.equal(nextLoopMode('off'), 'all');
});

test('resolveNextOrderPos handles repeat-one, loop-all, shuffle wrap without immediate repeat, and stop on off', () => {
  assert.deepEqual(
    resolveNextOrderPos({ order: [0, 1, 2], orderPos: 1, loopMode: 'one', shuffle: false, auto: true }),
    { order: [0, 1, 2], orderPos: 1, replaySame: true },
  );
  // Manual Next still advances even in repeat-one mode.
  assert.deepEqual(
    resolveNextOrderPos({ order: [0, 1, 2], orderPos: 1, loopMode: 'one', shuffle: false, auto: false }),
    { order: [0, 1, 2], orderPos: 2 },
  );
  assert.deepEqual(
    resolveNextOrderPos({ order: [0, 1, 2], orderPos: 2, loopMode: 'all', shuffle: false, auto: true }),
    { order: [0, 1, 2], orderPos: 0 },
  );
  const shuffledWrap = resolveNextOrderPos(
    { order: [0, 1, 2], orderPos: 2, loopMode: 'all', shuffle: true, auto: true },
    () => 0.3,
  );
  assert.equal(shuffledWrap.orderPos, 0);
  assert.notEqual(shuffledWrap.order[0], 2, 'Reshuffled wrap should not immediately repeat the track that just finished');
  assert.deepEqual([...shuffledWrap.order].sort((a, b) => a - b), [0, 1, 2]);

  assert.deepEqual(
    resolveNextOrderPos({ order: [0, 1, 2], orderPos: 2, loopMode: 'off', shuffle: false, auto: true }),
    { order: [0, 1, 2], orderPos: 2, stop: true },
  );
});

test('resolvePrevOrderPos restarts after 3s, steps backward otherwise, and respects loopMode at start', () => {
  assert.deepEqual(resolvePrevOrderPos({ order: [0, 1, 2], orderPos: 1, loopMode: 'all', currentTime: 5 }), { orderPos: 1, restart: true });
  assert.deepEqual(resolvePrevOrderPos({ order: [0, 1, 2], orderPos: 1, loopMode: 'all', currentTime: 1.5 }), { orderPos: 0 });
  assert.deepEqual(resolvePrevOrderPos({ order: [0, 1, 2], orderPos: 0, loopMode: 'all', currentTime: 0.5 }), { orderPos: 2 });
  assert.deepEqual(resolvePrevOrderPos({ order: [0, 1, 2], orderPos: 0, loopMode: 'off', currentTime: 0.5 }), { orderPos: 0, restart: true });
});

test('buildNotebookAudioQueue sorts chronologically and excludes non-narrated entries and sealed time capsules', () => {
  const chat: Chat = {
    id: 'c1',
    name: 'Mira',
    avatar: '/favicon.svg',
    lastMessage: '',
    lastMessageTime: '',
    status: 'offline',
    messages: [],
    memoryBubbles: [
      makeEntry('later', '2026-12-10', { narration: makeNarration('later', 90) }),
      makeEntry('no-audio', '2026-12-05'),
      makeEntry('sealed', '2026-12-02', { unlockAt: '2027-01-01', narration: makeNarration('sealed', 45) }),
      makeEntry('first', '2026-12-01', { narration: makeNarration('first', 120) }),
    ],
  };
  const queue = buildNotebookAudioQueue(chat, '2026-12-21');
  assert.deepEqual(queue.map(track => track.entryId), ['first', 'later']);
  assert.equal(queue[0].personaName, 'Mira');
  assert.equal(queue[0].narration.durationSec, 120);
});
