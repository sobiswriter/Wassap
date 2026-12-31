import type { Chat, StudioMoment, TripRecord } from '../types';
import { getMessageDateKey } from './dates';

export type MomentKind = 'generated' | 'curated' | 'raw' | 'edited';
export type MomentKindFilter = 'all' | MomentKind;
export type MomentGroupMode = 'all' | 'date' | 'trip' | 'companion' | 'kind';
export type MomentLayoutMode = 'grid' | 'cozy';

export interface UnifiedMomentItem {
  id: string;
  kind: MomentKind;
  chatId?: string;
  chatName?: string;
  tripId?: string;
  tripTitle?: string;
  mediaId?: string;
  inlineUrl?: string;
  caption?: string;
  location?: string;
  dateKey: string;
  createdAtMs: number;
  studioMomentId?: string;
}

export interface MomentGroup {
  key: string;
  title: string;
  subtitle?: string;
  items: UnifiedMomentItem[];
}

export const MOMENT_KIND_LABELS: Record<MomentKind, string> = {
  generated: 'AI',
  curated: 'Curated',
  edited: 'Edited',
  raw: 'Raw',
};

const KIND_ORDER: MomentKind[] = ['curated', 'generated', 'edited', 'raw'];
const KIND_GROUP_TITLES: Record<MomentKind, string> = {
  curated: 'Curated Moments',
  generated: 'AI Chat Photos',
  edited: 'Edited Keepsakes',
  raw: 'Raw Captures',
};

/**
 * Combines Studio moments (curated / raw / edited) with AI-generated persona photos from chats
 * without duplicating image blobs in storage.
 */
export function buildUnifiedMomentsList(
  chats: Chat[],
  studioMoments: StudioMoment[],
  trips: TripRecord[] = []
): UnifiedMomentItem[] {
  const tripById = new Map<string, TripRecord>();
  const tripByMomentId = new Map<string, TripRecord>();
  for (const t of trips || []) {
    tripById.set(t.id, t);
    for (const mId of t.momentIds || []) {
      tripByMomentId.set(mId, t);
    }
  }

  const out: UnifiedMomentItem[] = [];

  for (const m of studioMoments || []) {
    const chat = m.chatId ? chats.find((c) => c.id === m.chatId) : undefined;
    const trip = (m.tripId ? tripById.get(m.tripId) : undefined) || tripByMomentId.get(m.id);
    out.push({
      id: `studio_${m.id}`,
      kind: m.kind,
      chatId: m.chatId,
      chatName: chat?.name,
      tripId: trip?.id || m.tripId,
      tripTitle: trip?.title,
      mediaId: m.mediaId,
      caption: m.caption,
      location: m.location,
      dateKey: m.dateKey || '',
      createdAtMs: Date.parse(m.createdAt) || 0,
      studioMomentId: m.id,
    });
  }

  for (const chat of chats || []) {
    for (const msg of chat.messages || []) {
      if (msg.isDeleted || msg.isEvent || msg.sender !== 'other') continue;
      const isPhoto = msg.attachment?.type === 'image' || Boolean(msg.image);
      if (!isPhoto) continue;
      const mediaId = msg.mediaId || msg.attachment?.mediaId;
      const inlineUrl =
        msg.image && (msg.image.startsWith('data:') || msg.image.startsWith('http'))
          ? msg.image
          : msg.attachment?.data && msg.attachment.data.startsWith('data:')
            ? msg.attachment.data
            : undefined;
      if (!mediaId && !inlineUrl) continue;
      const trip = tripByMomentId.get(msg.id);
      out.push({
        id: `msg_${chat.id}_${msg.id}`,
        kind: 'generated',
        chatId: chat.id,
        chatName: chat.name,
        tripId: trip?.id,
        tripTitle: trip?.title,
        mediaId,
        inlineUrl,
        caption: msg.text,
        dateKey: getMessageDateKey(msg) || '',
        createdAtMs: msg.timestampEpoch || 0,
      });
    }
  }

  return out.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * Formats YYYY-MM-DD safely without timezone drift into human-friendly gallery headings.
 */
export function formatGalleryDateHeading(dateKey: string, todayKey?: string): string {
  const clean = (dateKey || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'Undated';
  const ref = todayKey && /^\d{4}-\d{2}-\d{2}$/.test(todayKey)
    ? todayKey
    : (() => {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      })();
  if (clean === ref) return 'Today';

  const toUtcMs = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const diffDays = Math.round((toUtcMs(ref) - toUtcMs(clean)) / 86_400_000);
  if (diffDays === 1) return 'Yesterday';

  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const month = dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const weekday = dt.toLocaleString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const sameYear = ref.slice(0, 4) === clean.slice(0, 4);
  return sameYear ? `${weekday}, ${d} ${month}` : `${d} ${month} ${y}`;
}

/**
 * Arranges moments into delicate groups (All, Date, Trip, Companion, or Type).
 */
export function groupMoments(
  items: UnifiedMomentItem[],
  groupBy: MomentGroupMode,
  todayKey?: string
): MomentGroup[] {
  if (items.length === 0) return [];
  if (groupBy === 'all') {
    return [{ key: 'all', title: 'All moments', items }];
  }

  const buckets = new Map<string, MomentGroup>();
  const ensure = (key: string, title: string, subtitle?: string) => {
    let g = buckets.get(key);
    if (!g) {
      g = { key, title, subtitle, items: [] };
      buckets.set(key, g);
    }
    return g;
  };

  if (groupBy === 'date') {
    for (const it of items) {
      const k = /^\d{4}-\d{2}-\d{2}$/.test(it.dateKey) ? it.dateKey : 'undated';
      const title = k === 'undated' ? 'Undated' : formatGalleryDateHeading(k, todayKey);
      ensure(k, title, k === 'undated' ? undefined : k).items.push(it);
    }
    return Array.from(buckets.values()).sort((a, b) => {
      if (a.key === 'undated') return 1;
      if (b.key === 'undated') return -1;
      return b.key.localeCompare(a.key);
    });
  }

  if (groupBy === 'trip') {
    for (const it of items) {
      if (it.tripId && it.tripTitle) {
        ensure(`trip_${it.tripId}`, it.tripTitle, it.location).items.push(it);
      } else {
        ensure('loose', 'Loose moments', 'Not linked to a trip yet').items.push(it);
      }
    }
    return Array.from(buckets.values()).sort((a, b) => {
      if (a.key === 'loose') return 1;
      if (b.key === 'loose') return -1;
      return (b.items[0]?.createdAtMs || 0) - (a.items[0]?.createdAtMs || 0);
    });
  }

  if (groupBy === 'companion') {
    for (const it of items) {
      if (it.chatId && it.chatName) {
        ensure(`chat_${it.chatId}`, it.chatName).items.push(it);
      } else {
        ensure('uploads', 'Uploads & raw').items.push(it);
      }
    }
    return Array.from(buckets.values()).sort((a, b) => {
      if (a.key === 'uploads') return 1;
      if (b.key === 'uploads') return -1;
      return (b.items[0]?.createdAtMs || 0) - (a.items[0]?.createdAtMs || 0);
    });
  }

  // kind
  for (const kind of KIND_ORDER) {
    const groupItems = items.filter((it) => it.kind === kind);
    if (groupItems.length > 0) {
      ensure(`kind_${kind}`, KIND_GROUP_TITLES[kind]).items.push(...groupItems);
    }
  }
  return Array.from(buckets.values());
}
