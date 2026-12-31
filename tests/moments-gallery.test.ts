import test from 'node:test';
import assert from 'node:assert/strict';
import type { Chat, StudioMoment, TripRecord } from '../types';
import {
  buildUnifiedMomentsList,
  formatGalleryDateHeading,
  groupMoments,
} from '../utils/momentsGallery';

test('formatGalleryDateHeading labels Today, Yesterday, same-year, and older dates safely', () => {
  assert.equal(formatGalleryDateHeading('2026-12-31', '2026-12-31'), 'Today');
  assert.equal(formatGalleryDateHeading('2026-12-30', '2026-12-31'), 'Yesterday');
  assert.match(formatGalleryDateHeading('2026-12-20', '2026-12-31'), /20 Dec/);
  assert.equal(formatGalleryDateHeading('2025-07-04', '2026-12-31'), '4 Jul 2025');
  assert.equal(formatGalleryDateHeading('', '2026-12-31'), 'Undated');
});

test('buildUnifiedMomentsList merges studio and chat images with trip metadata sorted newest-first', () => {
  const chats: Chat[] = [
    {
      id: 'maya',
      name: 'Maya',
      avatar: '',
      lastMessage: '',
      lastMessageTime: '',
      status: 'offline',
      messages: [
        {
          id: 'm1',
          sender: 'other',
          text: 'Cafe shot',
          image: 'data:image/png;base64,AAA=',
          date: '2026-12-30',
          timestamp: '10:00',
          timestampEpoch: 1000,
        },
        {
          id: 'm_del',
          sender: 'other',
          text: 'Deleted',
          image: 'data:image/png;base64,BBB=',
          isDeleted: true,
          timestamp: '10:01',
          timestampEpoch: 2000,
        },
      ],
    },
  ];
  const studioMoments: StudioMoment[] = [
    {
      id: 's1',
      kind: 'curated',
      mediaId: 'med_s1',
      chatId: 'maya',
      tripId: 't1',
      caption: 'Beach sunset',
      location: 'Goa',
      dateKey: '2026-12-31',
      createdAt: '2026-12-31T08:00:00.000Z',
    },
  ];
  const trips: TripRecord[] = [
    {
      id: 't1',
      title: 'Goa Weekend',
      location: 'Goa',
      startDate: '2026-12-30',
      endDate: '2026-12-31',
      chatIds: ['maya'],
      momentIds: ['s1'],
      source: 'manual',
      createdAt: '2026-12-30T00:00:00.000Z',
    },
  ];

  const list = buildUnifiedMomentsList(chats, studioMoments, trips);
  assert.equal(list.length, 2);
  assert.equal(list[0].studioMomentId, 's1');
  assert.equal(list[0].tripTitle, 'Goa Weekend');
  assert.equal(list[1].kind, 'generated');
  assert.equal(list[1].caption, 'Cafe shot');
});

test('groupMoments supports all, date, trip, companion, and kind groupings cleanly', () => {
  const sample = [
    {
      id: 'a',
      kind: 'curated' as const,
      chatId: 'maya',
      chatName: 'Maya',
      tripId: 't1',
      tripTitle: 'Goa Weekend',
      dateKey: '2026-12-31',
      createdAtMs: 3000,
    },
    {
      id: 'b',
      kind: 'generated' as const,
      chatId: 'maya',
      chatName: 'Maya',
      dateKey: '2026-12-30',
      createdAtMs: 2000,
    },
    {
      id: 'c',
      kind: 'raw' as const,
      dateKey: '',
      createdAtMs: 1000,
    },
  ];

  assert.equal(groupMoments(sample, 'all', '2026-12-31').length, 1);
  assert.equal(groupMoments(sample, 'all', '2026-12-31')[0].items.length, 3);

  const byDate = groupMoments(sample, 'date', '2026-12-31');
  assert.deepEqual(byDate.map((g) => g.title), ['Today', 'Yesterday', 'Undated']);

  const byTrip = groupMoments(sample, 'trip', '2026-12-31');
  assert.deepEqual(byTrip.map((g) => g.title), ['Goa Weekend', 'Loose moments']);

  const byComp = groupMoments(sample, 'companion', '2026-12-31');
  assert.deepEqual(byComp.map((g) => g.title), ['Maya', 'Uploads & raw']);

  const byKind = groupMoments(sample, 'kind', '2026-12-31');
  assert.deepEqual(byKind.map((g) => g.key), ['kind_curated', 'kind_generated', 'kind_raw']);
});
