import type { Chat, TripRecord } from '../types';
import { getMessageDateKey } from './dates';

const OUTING_KEYWORDS_RE =
  /\b(trip|vacation|getaway|weekend|trek|hike|trail|cafe|coffee|brunch|dinner|lunch|drive|road\s?trip|beach|sunset|park|museum|concert|mall|market|movie|cinema|outing|walk|picnic|temple|fort|hill|lake)\b/i;

function makeTripKey(date: string, title: string, chatId?: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  return `det:${chatId || 'any'}:${date}:${slug}`;
}

/**
 * Zero-AI-cost discovery of planned & unplanned trips/outings across chats,
 * "With Me" event markers, 3-Day Active Memory tiles, and Diary Studio entries.
 */
export function discoverTripsFromAppData(
  chats: Chat[],
  existingTrips: TripRecord[],
  dismissedKeys: string[] = []
): TripRecord[] {
  const existingKeys = new Set<string>([
    ...existingTrips.map((t) => t.sourceKey).filter((k): k is string => Boolean(k)),
    ...dismissedKeys,
  ]);
  const found: TripRecord[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidate: Omit<TripRecord, 'id' | 'createdAt'> & { sourceKey: string }) => {
    if (existingKeys.has(candidate.sourceKey) || seen.has(candidate.sourceKey)) return;
    seen.add(candidate.sourceKey);
    found.push({
      ...candidate,
      id: `trip_det_${Math.random().toString(36).slice(2, 9)}`,
      createdAt: new Date().toISOString(),
    });
  };

  for (const chat of chats || []) {
    if (!chat || !Array.isArray(chat.messages)) continue;

    // 1. Completed / started "With Me" event markers
    for (const msg of chat.messages) {
      if (msg.isDeleted || !msg.isEvent) continue;
      if (msg.eventTitle === 'With Me Ended' || msg.eventTitle === 'With Me Started') {
        const quoted = msg.text?.match(/"([^"]+)"/)?.[1]?.trim();
        const atMatch = msg.text?.match(/\bat\s+([^()]+?)(?:\s+after|\s+together|\s*$)/i)?.[1]?.trim();
        const dateKey = getMessageDateKey(msg);
        if (!quoted || !dateKey) continue;
        const sourceKey = makeTripKey(dateKey, quoted, chat.id);
        pushCandidate({
          title: quoted,
          location: atMatch,
          startDate: dateKey,
          endDate: dateKey,
          chatIds: [chat.id],
          momentIds: [],
          source: 'planned',
          sourceKey,
        });
      }
    }

    // 2. Diary Studio entries with outing/trip flavor
    for (const bubble of chat.memoryBubbles || []) {
      const text = `${bubble.title || ''} ${bubble.summary || ''}`;
      if (!OUTING_KEYWORDS_RE.test(text)) continue;
      const start = bubble.startDate || bubble.createdAt?.slice(0, 10);
      if (!start) continue;
      const title = (bubble.title || '').trim().slice(0, 64) || 'Shared Outing';
      pushCandidate({
        title,
        startDate: start,
        endDate: bubble.endDate || start,
        chatIds: [chat.id],
        momentIds: [],
        notes: (bubble.summary || '').slice(0, 160),
        source: 'detected',
        sourceKey: makeTripKey(start, title, chat.id),
      });
    }

    // 3. Clustered photo days (2+ images on the same day hinting at an outing/moment batch)
    const photosByDate = new Map<string, number>();
    for (const msg of chat.messages) {
      if (msg.isDeleted || msg.isEvent) continue;
      const isPhoto = msg.attachment?.type === 'image' || Boolean(msg.image);
      if (!isPhoto) continue;
      const d = getMessageDateKey(msg);
      if (!d) continue;
      photosByDate.set(d, (photosByDate.get(d) || 0) + 1);
    }
    for (const [dateKey, count] of photosByDate.entries()) {
      if (count < 2) continue;
      const title = `${chat.name} · ${count} photos`;
      pushCandidate({
        title,
        startDate: dateKey,
        endDate: dateKey,
        chatIds: [chat.id],
        momentIds: [],
        notes: `${count} photos shared on ${dateKey}`,
        source: 'detected',
        sourceKey: makeTripKey(dateKey, `photos-${count}`, chat.id),
      });
    }

    // 4. 3-Day Active Memory tiles matching outing keywords (skip auto-logged With Me summaries already covered by step 1)
    const tiles = chat.sessionMemory?.todayTimeline || [];
    const activeDate = chat.sessionMemory?.todayDate || new Date().toISOString().slice(0, 10);
    for (const tile of tiles) {
      if (!OUTING_KEYWORDS_RE.test(tile)) continue;
      const cleaned = tile.replace(/^\[(Today|Yesterday)\]\s*/i, '').trim().slice(0, 64);
      if (!cleaned) continue;
      if (/^(Spent\s+\S+(?:\s+\S+)?\s+together:|Saved Trip Diary:)/i.test(cleaned)) continue;
      pushCandidate({
        title: cleaned,
        startDate: activeDate,
        endDate: activeDate,
        chatIds: [chat.id],
        momentIds: [],
        source: 'detected',
        sourceKey: makeTripKey(activeDate, cleaned, chat.id),
      });
    }
  }

  return found
    .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''))
    .slice(0, 20);
}
