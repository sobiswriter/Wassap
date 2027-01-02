import { hashDiaryText } from './diary';

// Persistent per-part Voice Book PCM cache.
// Keeps synthesized 24 kHz mono Int16 parts in IndexedDB (`wassap_diary_voice_parts`) until the entry
// finishes playing `maxPlays` times (default 7). When lines are edited and the user updates/resyncs
// the Voice Book, unchanged parts are matched by exact spoken-text hash and reused at $0 cost;
// only edited/added parts are sent to TTS again. Once playCount reaches 7, raw part blobs are freed
// automatically while the final stitched `.wav` (`diary-narration-<id>`) remains playable forever.

export const DEFAULT_PART_CACHE_MAX_PLAYS = 7;

const PARTS_DB_NAME = 'wassap_diary_voice_parts';
const PARTS_DB_VERSION = 1;
const PARTS_STORE = 'entries';

export interface CachedVoicePart {
  partHash: string;
  pcm: ArrayBuffer;
  byteLength: number;
}

export interface CachedVoiceEntry {
  entryId: string;
  voiceKey: string;
  parts: CachedVoicePart[];
  playCount: number;
  maxPlays: number;
  updatedAt: string;
}

export interface VoicePartCacheMeta {
  voiceKey: string;
  partCount: number;
  playCount: number;
  maxPlays: number;
  playsLeft: number;
  updatedAt: string;
}

export interface VoicePartMatchPlan {
  total: number;
  cachedCount: number;
  changedCount: number;
  changedIndices: number[];
  matchedIndices: number[];
  playsLeft: number;
  playCount: number;
  maxPlays: number;
}

// Fast in-memory mirror (also serves Node unit tests where indexedDB is undefined).
const memoryCache = new Map<string, CachedVoiceEntry>();
const metaListeners = new Set<() => void>();
let metaVersion = 0;
const notifyMetaChange = () => {
  metaVersion += 1;
  metaListeners.forEach(fn => fn());
};

export const subscribeVoicePartCache = (listener: () => void) => {
  metaListeners.add(listener);
  return () => { metaListeners.delete(listener); };
};
export const getVoicePartCacheVersion = () => metaVersion;

export const buildVoiceCacheKey = (voiceName: string, voiceModel: string): string =>
  `${voiceName}|${voiceModel}`;

export const hashVoiceChunkText = (text: string): string => hashDiaryText(text);

function copyPcmToArrayBuffer(samples: Int16Array): ArrayBuffer {
  const copy = new Int16Array(samples.length);
  copy.set(samples);
  return copy.buffer;
}

function arrayBufferToPcm(buffer: ArrayBuffer): Int16Array {
  return new Int16Array(buffer.slice(0));
}

function openPartsDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PARTS_DB_NAME, PARTS_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PARTS_STORE)) {
          db.createObjectStore(PARTS_STORE, { keyPath: 'entryId' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(entryId: string): Promise<CachedVoiceEntry | null> {
  const db = await openPartsDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PARTS_STORE, 'readonly');
      const req = tx.objectStore(PARTS_STORE).get(entryId);
      req.onsuccess = () => {
        const val = req.result as CachedVoiceEntry | undefined;
        resolve(val && Array.isArray(val.parts) ? val : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = tx.onabort = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbPut(record: CachedVoiceEntry): Promise<void> {
  const db = await openPartsDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PARTS_STORE, 'readwrite');
      tx.objectStore(PARTS_STORE).put(record);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbDelete(entryId: string): Promise<void> {
  const db = await openPartsDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PARTS_STORE, 'readwrite');
      tx.objectStore(PARTS_STORE).delete(entryId);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

/** Loads the cached part record for an entry from memory or IndexedDB. */
export async function loadCachedVoiceEntry(entryId: string): Promise<CachedVoiceEntry | null> {
  if (!entryId) return null;
  const cached = memoryCache.get(entryId);
  if (cached) return cached;
  const stored = await idbGet(entryId);
  if (stored) {
    memoryCache.set(entryId, stored);
    notifyMetaChange();
    return stored;
  }
  return null;
}

/** Builds a fast `partHash -> Int16Array` lookup map for the entry only if `voiceKey` matches. */
export function getCachedPartsMap(
  record: CachedVoiceEntry | null | undefined,
  voiceKey: string,
): Map<string, Int16Array> {
  const map = new Map<string, Int16Array>();
  if (!record || record.voiceKey !== voiceKey || record.playCount >= record.maxPlays) return map;
  for (const part of record.parts) {
    if (part?.partHash && part.pcm instanceof ArrayBuffer && part.pcm.byteLength > 0) {
      map.set(part.partHash, arrayBufferToPcm(part.pcm));
    }
  }
  return map;
}

/** Computes which chunks in `chunkTexts` are already cached vs need fresh TTS generation. */
export function computeVoicePartMatchPlan(
  record: CachedVoiceEntry | null | undefined,
  voiceKey: string,
  chunkTexts: string[],
): VoicePartMatchPlan {
  const valid = Boolean(record && record.voiceKey === voiceKey && record.playCount < record.maxPlays);
  const availableHashes = new Set<string>(
    valid ? record!.parts.filter(p => p?.partHash && p.byteLength > 0).map(p => p.partHash) : [],
  );
  const matchedIndices: number[] = [];
  const changedIndices: number[] = [];
  chunkTexts.forEach((text, index) => {
    const hash = hashVoiceChunkText(text);
    if (availableHashes.has(hash)) matchedIndices.push(index);
    else changedIndices.push(index);
  });
  const maxPlays = valid ? record!.maxPlays : DEFAULT_PART_CACHE_MAX_PLAYS;
  const playCount = valid ? record!.playCount : 0;
  return {
    total: chunkTexts.length,
    cachedCount: matchedIndices.length,
    changedCount: changedIndices.length,
    changedIndices,
    matchedIndices,
    playCount,
    maxPlays,
    playsLeft: Math.max(0, maxPlays - playCount),
  };
}

/** Synchronous cached metadata read (returns null if not yet loaded into memory). */
export function peekVoicePartCacheMeta(entryId: string, voiceKey: string): VoicePartCacheMeta | null {
  const record = memoryCache.get(entryId);
  if (!record || record.voiceKey !== voiceKey || record.playCount >= record.maxPlays) return null;
  return {
    voiceKey: record.voiceKey,
    partCount: record.parts.length,
    playCount: record.playCount,
    maxPlays: record.maxPlays,
    playsLeft: Math.max(0, record.maxPlays - record.playCount),
    updatedAt: record.updatedAt,
  };
}

/**
 * Persists a single newly synthesized part right away (so closing the app at Part 7/10 keeps Parts 1–7).
 * Preserves existing cached parts for the same `voiceKey` so unchanged parts remain reusable during edits.
 */
export async function saveCachedVoicePart(params: {
  entryId: string;
  voiceKey: string;
  chunkText: string;
  pcm: Int16Array;
  maxPlays?: number;
}): Promise<CachedVoiceEntry> {
  const { entryId, voiceKey, chunkText, pcm, maxPlays = DEFAULT_PART_CACHE_MAX_PLAYS } = params;
  const existing = await loadCachedVoiceEntry(entryId);
  const hash = hashVoiceChunkText(chunkText);
  const baseParts = existing && existing.voiceKey === voiceKey && existing.playCount < existing.maxPlays
    ? existing.parts.filter(p => p.partHash !== hash)
    : [];
  const buf = copyPcmToArrayBuffer(pcm);
  const next: CachedVoiceEntry = {
    entryId,
    voiceKey,
    parts: [...baseParts, { partHash: hash, pcm: buf, byteLength: buf.byteLength }],
    playCount: 0,
    maxPlays,
    updatedAt: new Date().toISOString(),
  };
  memoryCache.set(entryId, next);
  notifyMetaChange();
  await idbPut(next);
  return next;
}

/**
 * Commits the exact active parts after a successful stitch (pruning obsolete edited chunks),
 * resetting playCount to 0 so the updated narration retains its parts for another 7 full plays.
 */
export async function saveStitchedVoiceParts(params: {
  entryId: string;
  voiceKey: string;
  chunks: Array<{ text: string; pcm: Int16Array }>;
  maxPlays?: number;
}): Promise<CachedVoiceEntry> {
  const { entryId, voiceKey, chunks, maxPlays = DEFAULT_PART_CACHE_MAX_PLAYS } = params;
  const seen = new Set<string>();
  const parts: CachedVoicePart[] = [];
  for (const chunk of chunks) {
    const hash = hashVoiceChunkText(chunk.text);
    if (seen.has(hash)) continue;
    seen.add(hash);
    const buf = copyPcmToArrayBuffer(chunk.pcm);
    parts.push({ partHash: hash, pcm: buf, byteLength: buf.byteLength });
  }
  const record: CachedVoiceEntry = {
    entryId,
    voiceKey,
    parts,
    playCount: 0,
    maxPlays,
    updatedAt: new Date().toISOString(),
  };
  memoryCache.set(entryId, record);
  notifyMetaChange();
  await idbPut(record);
  return record;
}

/**
 * Increments the completed-play counter for an entry. Once `playCount >= maxPlays` (default 7),
 * deletes the cached raw part blobs automatically to free storage while leaving the stitched WAV intact.
 */
export async function recordVoiceBookPlayCompleted(entryId: string): Promise<{ playCount: number; maxPlays: number; purged: boolean } | null> {
  const record = await loadCachedVoiceEntry(entryId);
  if (!record) return null;
  const nextCount = record.playCount + 1;
  if (nextCount >= record.maxPlays) {
    await deleteCachedVoiceParts(entryId);
    return { playCount: nextCount, maxPlays: record.maxPlays, purged: true };
  }
  const updated: CachedVoiceEntry = {
    ...record,
    playCount: nextCount,
    updatedAt: new Date().toISOString(),
  };
  memoryCache.set(entryId, updated);
  notifyMetaChange();
  await idbPut(updated);
  return { playCount: nextCount, maxPlays: record.maxPlays, purged: false };
}

/** Deletes all cached raw Voice Book parts for one entry. */
export async function deleteCachedVoiceParts(entryId: string): Promise<void> {
  if (!entryId) return;
  memoryCache.delete(entryId);
  notifyMetaChange();
  await idbDelete(entryId);
}

/** Deletes cached raw parts for multiple entries (e.g. Clear Chat). */
export async function deleteCachedVoicePartsMany(entryIds: string[]): Promise<void> {
  for (const id of entryIds) {
    await deleteCachedVoiceParts(id);
  }
}

/** Clears memory cache (for unit tests only). */
export function _clearVoicePartMemoryCacheForTests() {
  memoryCache.clear();
  notifyMetaChange();
}
