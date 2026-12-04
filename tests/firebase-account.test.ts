import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chunkBackupJson,
  reassembleBackupChunks,
  sanitizeBackupPayload,
  summarizeBackupPayload,
} from '../services/firebaseAccount';
import type { Chat } from '../types';

test('sanitizeBackupPayload resets transient online/busy statuses and strips redundant media duplicates', () => {
  const chats: Chat[] = [
    {
      id: 'c1',
      name: 'Maya',
      avatar: '/favicon.svg',
      lastMessage: 'hey',
      lastMessageTime: '10:00',
      status: 'typing...',
      messages: [
        { id: 'm1', sender: 'me', text: 'hey', timestamp: '10:00' },
        {
          id: 'm2',
          sender: 'other',
          text: 'photo',
          mediaId: 'media-1',
          image: 'data:image/png;base64,' + 'A'.repeat(700),
          timestamp: '10:01',
        },
      ],
      sessionMemory: {
        todayDate: '2026-12-04',
        currentLocation: 'Library',
        currentCompany: 'With Alex',
        todayTimeline: ['Met at library'],
      },
    },
    {
      id: 'g1',
      name: 'Study Group',
      avatar: '/favicon.svg',
      lastMessage: '',
      lastMessageTime: '',
      isGroup: true,
      status: 'online',
      messages: [],
    },
  ];

  const counts = summarizeBackupPayload({ chats });
  assert.deepEqual(counts, { chatCount: 2, messageCount: 2, personaCount: 1 });

  const sanitized = sanitizeBackupPayload({ chats });
  const parsed = JSON.parse(sanitized.serialized);
  assert.equal(parsed.chats[0].status, 'offline');
  assert.equal(parsed.chats[1].status, 'offline');
  assert.equal(parsed.chats[0].messages[1].image, undefined);
  assert.equal(parsed.chats[0].messages[1].mediaId, 'media-1');
  assert.equal(parsed.chats[0].sessionMemory.currentLocation, 'Library');
  assert.ok(sanitized.summary.totalBytes > 0);
});

test('chunkBackupJson splits UTF-8 payloads safely including surrogate-pair emojis and reassembleBackupChunks restores identically', () => {
  const emojiText = '☕🥐✨🎉🙂 '.repeat(120);
  const originalPayload = {
    chats: [
      {
        id: 'maya',
        name: 'Maya',
        avatar: '/favicon.svg',
        lastMessage: '',
        lastMessageTime: '09:01',
        status: 'offline',
        messages: [
          { id: '1', sender: 'me', text: emojiText, timestamp: '09:00' },
          { id: '2', sender: 'other', text: 'Second fragment '.repeat(100), timestamp: '09:01' },
        ],
      },
    ],
    exportedAt: '2026-12-04T12:00:00.000Z',
  };

  const json = JSON.stringify(originalPayload);
  const maxBytes = 700;
  const chunks = chunkBackupJson(json, maxBytes);
  assert.ok(chunks.length >= 3, `Expected multiple chunks, got ${chunks.length}`);

  const enc = new TextEncoder();
  for (const chunk of chunks) {
    assert.ok(enc.encode(chunk).byteLength <= maxBytes, 'Chunk must strictly stay under maxBytes UTF-8 ceiling');
  }

  // Reassemble in shuffled order to verify index sorting
  const shuffled = chunks.map((data, index) => ({ index, data })).reverse();
  const restored = reassembleBackupChunks(shuffled);
  assert.deepEqual(restored, originalPayload);

  assert.throws(() => reassembleBackupChunks([]), /no data chunks/);
  assert.throws(() => reassembleBackupChunks([{ index: 1, data: '{}' }]), /incomplete/);
});
