import type { MemoryBubble } from '../types';

// IndexedDB keys for Diary Studio binaries (photos, audio pins, narrations, cover photo).
// Kept dependency-free so App's eager bundle can import it for Clear Chat cleanup.
export const DIARY_MEDIA_PREFIX = 'diary-';

export const diaryPhotoKey = (bubbleId: string, momentId: string) => `diary-photo-${bubbleId}-${momentId}`;
export const diaryAudioKey = (bubbleId: string, pinId: string) => `diary-audio-${bubbleId}-${pinId}`;
export const diaryNarrationKey = (bubbleId: string) => `diary-narration-${bubbleId}`;
export const diaryCoverKey = (chatId: string) => `diary-cover-${chatId}`;

/**
 * Every diary-owned IndexedDB key referenced by these bubbles (photo moments, audio pins, narration).
 * Only ids that start with `diary-` are returned, so chat media is never touched by diary cleanup.
 */
export function collectDiaryAssetMediaIds(bubbles?: MemoryBubble[]): string[] {
  const ids = new Set<string>();
  const add = (id?: string) => {
    if (typeof id === 'string' && id.startsWith(DIARY_MEDIA_PREFIX)) ids.add(id);
  };
  for (const bubble of bubbles || []) {
    if (!bubble) continue;
    for (const moment of bubble.photoMoments || []) add(moment?.mediaId);
    for (const pin of bubble.audioPins || []) add(pin?.mediaId);
    add(bubble.narration?.mediaId);
  }
  return Array.from(ids);
}
