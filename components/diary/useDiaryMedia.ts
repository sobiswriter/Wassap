import { useEffect, useState } from 'react';
import { getMedia } from '../../utils/storage';

// Loads an IndexedDB data URL (diary photos, covers, audio) with a small LRU cache.
// Returns `undefined` while loading and `null` when the media is not on this device.

const MAX_CACHED = 24;
const cache = new Map<string, string | null>();

const remember = (id: string, value: string | null) => {
  cache.delete(id);
  cache.set(id, value);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
};

export function forgetDiaryMedia(id: string) {
  cache.delete(id);
}

// Only one diary sound plays at a time: a voice clip pauses the Voice Book and vice versa.
let currentAudio: HTMLAudioElement | null = null;
export function claimDiaryAudio(audio: HTMLAudioElement) {
  if (currentAudio && currentAudio !== audio && !currentAudio.paused) currentAudio.pause();
  currentAudio = audio;
}
export function releaseDiaryAudio(audio: HTMLAudioElement) {
  if (currentAudio === audio) currentAudio = null;
}

export function primeDiaryMedia(id: string, value: string | null) {
  remember(id, value);
}

export function useDiaryMedia(mediaId: string | undefined | null): string | null | undefined {
  const [value, setValue] = useState<string | null | undefined>(() => (mediaId && cache.has(mediaId) ? cache.get(mediaId) : undefined));
  useEffect(() => {
    if (!mediaId) { setValue(null); return; }
    if (cache.has(mediaId)) { setValue(cache.get(mediaId)); return; }
    let cancelled = false;
    setValue(undefined);
    getMedia(mediaId)
      .then(data => {
        const result = typeof data === 'string' && data ? data : null;
        remember(mediaId, result);
        if (!cancelled) setValue(result);
      })
      .catch(() => { if (!cancelled) setValue(null); });
    return () => { cancelled = true; };
  }, [mediaId]);
  return value;
}
