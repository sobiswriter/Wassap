import { useSyncExternalStore } from 'react';
import type { Chat, DiaryNarrationMeta, MemoryBubble } from '../../types';
import { getMedia } from '../../utils/storage';
import {
  formatDiaryEntryDate,
  getDiaryNotebookTitle,
  resolveCapsuleState,
  sortDiaryEntries,
  type DiaryPrefs,
} from '../../utils/diary';
import { base64ToBytes, buildReadAlongGuide, findReadingPosition, type DiaryReadAlongGuide } from '../../utils/diaryAudio';
import { claimDiaryAudio, releaseDiaryAudio } from './useDiaryMedia';
import { syncDiaryAmbienceToVoiceBook } from '../../utils/diaryAmbience';
import { recordVoiceBookPlayCompleted } from '../../utils/diaryPartCache';

export type DiaryLoopMode = 'all' | 'one' | 'off';

export interface DiaryQueueTrack {
  chatId: string;
  personaName: string;
  personaAvatar?: string;
  notebookTitle: string;
  entryId: string;
  entryTitle: string;
  dateLabel: string;
  narration: DiaryNarrationMeta;
  summary: string;
  readTitleAndDate?: boolean;
}

export interface DiaryReadAlongState {
  entryId: string;
  paragraphIndex: number;
  fraction: number;
  playing: boolean;
}

export interface DiaryPlayerState {
  active: boolean;
  playing: boolean;
  loading: boolean;
  error: string | null;
  track: DiaryQueueTrack | null;
  queue: DiaryQueueTrack[];
  queueIndex: number;
  order: number[];
  orderPos: number;
  loopMode: DiaryLoopMode;
  shuffle: boolean;
  time: number;
  duration: number;
  rate: number;
  reading: DiaryReadAlongState | null;
}

const PREFS_KEY = 'wassap_diary_player_prefs';
const VALID_RATES = [0.85, 1, 1.25, 1.5];

// ---------------------------------------------------------------------------
// Pure queue / playback helpers (exported for unit tests)
// ---------------------------------------------------------------------------

export function nextLoopMode(mode: DiaryLoopMode): DiaryLoopMode {
  if (mode === 'all') return 'one';
  if (mode === 'one') return 'off';
  return 'all';
}

export function buildShuffleOrder(length: number, pinnedIndex = 0, rng: () => number = Math.random): number[] {
  if (length <= 0) return [];
  const safePinned = Math.max(0, Math.min(length - 1, pinnedIndex));
  const rest: number[] = [];
  for (let i = 0; i < length; i += 1) {
    if (i !== safePinned) rest.push(i);
  }
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [safePinned, ...rest];
}

export function resolveNextOrderPos(
  input: { order: number[]; orderPos: number; loopMode: DiaryLoopMode; shuffle: boolean; auto?: boolean },
  rng: () => number = Math.random,
): { order: number[]; orderPos: number; replaySame?: boolean; stop?: boolean } {
  const { order, orderPos, loopMode, shuffle, auto } = input;
  if (!order.length) return { order: [], orderPos: 0, stop: true };
  if (auto && loopMode === 'one') {
    return { order, orderPos, replaySame: true };
  }
  if (orderPos + 1 < order.length) {
    return { order, orderPos: orderPos + 1 };
  }
  if (loopMode === 'all') {
    if (shuffle && order.length > 1) {
      const currentIdx = order[orderPos];
      const fresh = buildShuffleOrder(order.length, currentIdx, rng);
      // Avoid immediately repeating the entry that just ended.
      const rotated = [...fresh.slice(1), fresh[0]];
      return { order: rotated, orderPos: 0 };
    }
    return { order, orderPos: 0 };
  }
  if (auto) return { order, orderPos, stop: true };
  return { order, orderPos: 0 };
}

export function resolvePrevOrderPos(input: {
  order: number[];
  orderPos: number;
  loopMode: DiaryLoopMode;
  currentTime: number;
}): { orderPos: number; restart?: boolean } {
  const { order, orderPos, loopMode, currentTime } = input;
  if (!order.length) return { orderPos: 0, restart: true };
  if (currentTime > 3) return { orderPos, restart: true };
  if (orderPos > 0) return { orderPos: orderPos - 1 };
  if (loopMode === 'all') return { orderPos: order.length - 1 };
  return { orderPos: 0, restart: true };
}

export function buildNotebookAudioQueue(chat: Chat, todayKey: string, prefs: DiaryPrefs = {}): DiaryQueueTrack[] {
  const entries = sortDiaryEntries(chat.memoryBubbles);
  const notebookTitle = getDiaryNotebookTitle(chat);
  const tracks: DiaryQueueTrack[] = [];
  for (const entry of entries) {
    if (!entry.narration?.mediaId) continue;
    if (resolveCapsuleState(entry, todayKey, prefs).bodyHidden) continue;
    tracks.push({
      chatId: chat.id,
      personaName: chat.name,
      personaAvatar: chat.avatar,
      notebookTitle,
      entryId: entry.id,
      entryTitle: entry.title,
      dateLabel: formatDiaryEntryDate(entry, 'header'),
      narration: entry.narration,
      summary: entry.summary,
      readTitleAndDate: prefs?.readTitleAndDate,
    });
  }
  return tracks;
}

// ---------------------------------------------------------------------------
// Persisted mini-prefs
// ---------------------------------------------------------------------------

function loadPlayerPrefs(): { loopMode: DiaryLoopMode; shuffle: boolean; rate: number } {
  try {
    if (typeof localStorage === 'undefined') return { loopMode: 'all', shuffle: false, rate: 1 };
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const loopMode: DiaryLoopMode = raw?.loopMode === 'one' || raw?.loopMode === 'off' ? raw.loopMode : 'all';
    const shuffle = raw?.shuffle === true;
    const rate = VALID_RATES.includes(raw?.rate) ? raw.rate : 1;
    return { loopMode, shuffle, rate };
  } catch {
    return { loopMode: 'all', shuffle: false, rate: 1 };
  }
}

function savePlayerPrefs(loopMode: DiaryLoopMode, shuffle: boolean, rate: number) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ loopMode, shuffle, rate }));
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// Singleton audio engine + Media Session integration
// ---------------------------------------------------------------------------

const initialPrefs = loadPlayerPrefs();
let state: DiaryPlayerState = {
  active: false,
  playing: false,
  loading: false,
  error: null,
  track: null,
  queue: [],
  queueIndex: 0,
  order: [],
  orderPos: 0,
  loopMode: initialPrefs.loopMode,
  shuffle: initialPrefs.shuffle,
  time: 0,
  duration: 0,
  rate: initialPrefs.rate,
  reading: null,
};

const listeners = new Set<() => void>();
const lastPositions = new Map<string, number>();
const blobCache = new Map<string, Blob>();
const rememberBlob = (key: string, blob: Blob) => {
  blobCache.delete(key);
  blobCache.set(key, blob);
  while (blobCache.size > 4) blobCache.delete(blobCache.keys().next().value as string);
};

let audioEl: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let currentGuide: DiaryReadAlongGuide | null = null;
let loadToken = 0;
let mediaSessionBound = false;
let callActive = false;
let lastReadingSig = '';

const emit = (patch: Partial<DiaryPlayerState>) => {
  state = { ...state, ...patch };
  listeners.forEach(fn => fn());
};

const getState = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useDiaryPlayer = () => useSyncExternalStore(subscribe, getState, getState);
export const getDiaryPlayerState = () => state;

export function getDiaryResumePosition(entryId: string): number {
  return lastPositions.get(entryId) || 0;
}

export function clearCachedDiaryNarration(mediaId: string) {
  for (const key of Array.from(blobCache.keys())) {
    if (key.startsWith(`${mediaId}|`)) blobCache.delete(key);
  }
}

export function primeDiaryNarrationBlob(narration: Pick<DiaryNarrationMeta, 'mediaId' | 'createdAt'>, blob: Blob) {
  rememberBlob(`${narration.mediaId}|${narration.createdAt}`, blob);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const mime = /^data:([^;,]+)/.exec(dataUrl.slice(0, comma))?.[1] || 'audio/wav';
  return new Blob([base64ToBytes(dataUrl.slice(comma + 1)) as BlobPart], { type: mime });
}

function trackCacheKey(track: DiaryQueueTrack): string {
  return `${track.narration.mediaId}|${track.narration.createdAt}`;
}

function rebuildGuide(track: DiaryQueueTrack | null) {
  if (!track) {
    currentGuide = null;
    return;
  }
  currentGuide = buildReadAlongGuide(track.summary, track.narration.chunks, {
    readTitleAndDate: track.readTitleAndDate,
    title: track.entryTitle,
    dateLabel: track.dateLabel,
  });
}

function computeReading(ended = false): DiaryReadAlongState | null {
  const track = state.track;
  const audio = audioEl;
  if (!track || !audio || ended || !state.active) return null;
  const pos = findReadingPosition(track.narration.chunks, audio.currentTime, currentGuide);
  if (!pos) return null;
  return {
    entryId: track.entryId,
    paragraphIndex: pos.paragraphIndex,
    fraction: Math.round(pos.fraction * 50) / 50,
    playing: !audio.paused,
  };
}

function publishReading(ended = false) {
  const next = computeReading(ended);
  const sig = next ? `${next.entryId}|${next.paragraphIndex}|${next.fraction}|${next.playing}` : '';
  if (sig === lastReadingSig) return;
  lastReadingSig = sig;
  emit({ reading: next });
}

function safeArtworkUrl(avatar?: string): MediaImage[] | undefined {
  if (!avatar || typeof avatar !== 'string') return undefined;
  if (/^(https?:|data:image\/|\/)/i.test(avatar)) {
    return [{ src: avatar, sizes: '256x256' }];
  }
  return undefined;
}

function updateMediaSessionMetadata() {
  if (callActive || typeof navigator === 'undefined' || !navigator.mediaSession) return;
  const track = state.track;
  if (!state.active || !track) {
    try { navigator.mediaSession.playbackState = 'none'; } catch {}
    return;
  }
  try {
    const artwork = safeArtworkUrl(track.personaAvatar);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.entryTitle || 'Diary entry',
      artist: `${track.personaName} · ${track.dateLabel}`,
      album: track.notebookTitle || 'Wassap Diary Studio',
      ...(artwork ? { artwork } : {}),
    });
  } catch {}
  updateMediaSessionPlaybackState();
  updateMediaSessionPosition();
}

function updateMediaSessionPlaybackState() {
  if (callActive || typeof navigator === 'undefined' || !navigator.mediaSession) return;
  try {
    navigator.mediaSession.playbackState = !state.active ? 'none' : state.playing ? 'playing' : 'paused';
  } catch {}
}

function updateMediaSessionPosition() {
  if (callActive || typeof navigator === 'undefined' || !navigator.mediaSession || typeof navigator.mediaSession.setPositionState !== 'function') return;
  const audio = audioEl;
  const duration = Number.isFinite(audio?.duration) && (audio?.duration || 0) > 0 ? audio!.duration : state.duration || state.track?.narration.durationSec || 0;
  if (!state.active || !(duration > 0)) return;
  const position = Math.max(0, Math.min(duration, audio?.currentTime || state.time || 0));
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: state.rate || 1,
      position,
    });
  } catch {}
}

const MEDIA_ACTIONS: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
  ['play', () => { void playDiaryPlayer(); }],
  ['pause', () => { pauseDiaryPlayer(); }],
  ['previoustrack', () => { void skipDiaryPrev(); }],
  ['nexttrack', () => { void skipDiaryNext(false); }],
  ['seekbackward', details => { seekDiaryPlayer(state.time - (details.seekOffset || 10)); }],
  ['seekforward', details => { seekDiaryPlayer(state.time + (details.seekOffset || 10)); }],
  ['seekto', details => { if (typeof details.seekTime === 'number') seekDiaryPlayer(details.seekTime); }],
  ['stop', () => { stopDiaryPlayer(); }],
];

function bindMediaSession() {
  if (mediaSessionBound || callActive || typeof navigator === 'undefined' || !navigator.mediaSession) return;
  mediaSessionBound = true;
  for (const [action, handler] of MEDIA_ACTIONS) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch {}
  }
}

function unbindMediaSession() {
  if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
  if (mediaSessionBound) {
    mediaSessionBound = false;
    for (const [action] of MEDIA_ACTIONS) {
      try { navigator.mediaSession.setActionHandler(action, null); } catch {}
    }
  }
  try { navigator.mediaSession.playbackState = 'none'; } catch {}
}

function revokeCurrentUrl() {
  if (currentObjectUrl) {
    try { URL.revokeObjectURL(currentObjectUrl); } catch {}
    currentObjectUrl = null;
  }
}

function ensureAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (audioEl) return audioEl;
  const audio = new Audio();
  audio.preload = 'auto';
  audio.addEventListener('timeupdate', () => {
    const t = audio.currentTime || 0;
    if (state.track && t > 0.5) lastPositions.set(state.track.entryId, t);
    emit({ time: t });
    publishReading(false);
    updateMediaSessionPosition();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      emit({ duration: audio.duration });
      updateMediaSessionPosition();
    }
  });
  audio.addEventListener('durationchange', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      emit({ duration: audio.duration });
      updateMediaSessionPosition();
    }
  });
  audio.addEventListener('play', () => {
    callActive = false;
    bindMediaSession();
    emit({ playing: true, error: null });
    syncDiaryAmbienceToVoiceBook(true);
    publishReading(false);
    updateMediaSessionMetadata();
  });
  audio.addEventListener('pause', () => {
    emit({ playing: false });
    syncDiaryAmbienceToVoiceBook(false);
    publishReading(false);
    updateMediaSessionPlaybackState();
    updateMediaSessionPosition();
  });
  audio.addEventListener('ended', () => {
    if (state.track) {
      lastPositions.delete(state.track.entryId);
      // Track completed plays so cached Voice Book parts are freed automatically after 7 listens.
      void recordVoiceBookPlayCompleted(state.track.entryId);
    }
    emit({ playing: false });
    syncDiaryAmbienceToVoiceBook(false);
    publishReading(true);
    void advanceAfterEnd();
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('wassap:call-start', () => {
      callActive = true;
      audio.pause();
      unbindMediaSession();
    });
  }
  audioEl = audio;
  return audio;
}

async function resolveTrackBlob(track: DiaryQueueTrack): Promise<Blob | null> {
  const key = trackCacheKey(track);
  const cached = blobCache.get(key);
  if (cached) return cached;
  try {
    const data = await getMedia(track.narration.mediaId);
    if (typeof data !== 'string' || !data.startsWith('data:')) return null;
    const blob = dataUrlToBlob(data);
    rememberBlob(key, blob);
    return blob;
  } catch {
    return null;
  }
}

async function loadAndMaybePlay(
  orderPos: number,
  options: { autoPlay: boolean; order?: number[]; direction?: 1 | -1; maxSkip?: number; resume?: boolean; freshBlob?: Blob } = { autoPlay: true },
): Promise<boolean> {
  const token = ++loadToken;
  const order = options.order || state.order;
  const queue = state.queue;
  if (!order.length || !queue.length) {
    emit({ active: false, playing: false, loading: false, track: null, reading: null, error: null });
    unbindMediaSession();
    return false;
  }

  const maxAttempts = Math.min(order.length, options.maxSkip ?? order.length);
  const direction = options.direction || 1;
  let tryPos = ((orderPos % order.length) + order.length) % order.length;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const queueIndex = order[tryPos];
    const track = queue[queueIndex];
    if (!track) break;

    rebuildGuide(track);
    lastReadingSig = '_';
    emit({
      active: true,
      loading: true,
      error: null,
      track,
      queueIndex,
      order,
      orderPos: tryPos,
      duration: track.narration.durationSec || 0,
      time: options.resume ? getDiaryResumePosition(track.entryId) : 0,
      reading: null,
    });

    const blob = attempt === 0 && options.freshBlob ? options.freshBlob : await resolveTrackBlob(track);
    if (token !== loadToken) return false;
    if (!blob) {
      if (attempt + 1 < maxAttempts) {
        tryPos = (tryPos + direction + order.length) % order.length;
        continue;
      }
      emit({
        loading: false,
        playing: false,
        error: "Voice Book audio isn't on this device.",
      });
      return false;
    }

    rememberBlob(trackCacheKey(track), blob);
    const audio = ensureAudio();
    if (!audio) {
      emit({ loading: false, playing: false, error: 'Audio playback is unavailable.' });
      return false;
    }

    revokeCurrentUrl();
    const url = URL.createObjectURL(blob);
    currentObjectUrl = url;
    audio.pause();
    audio.defaultPlaybackRate = state.rate;
    audio.src = url;
    audio.playbackRate = state.rate;

    const resumeAt = options.resume ? getDiaryResumePosition(track.entryId) : 0;
    if (resumeAt > 0.5) {
      const seek = () => {
        if (token !== loadToken) return;
        if (Number.isFinite(audio.duration) && resumeAt < audio.duration - 1) {
          audio.currentTime = resumeAt;
          emit({ time: resumeAt });
        } else {
          lastPositions.delete(track.entryId);
          emit({ time: 0 });
        }
        updateMediaSessionPosition();
      };
      audio.addEventListener('loadedmetadata', seek, { once: true });
    } else {
      audio.currentTime = 0;
    }

    emit({ loading: false });
    bindMediaSession();
    updateMediaSessionMetadata();

    if (options.autoPlay) {
      claimDiaryAudio(audio);
      try {
        await audio.play();
      } catch {
        emit({ playing: false });
        updateMediaSessionPlaybackState();
      }
    }
    return true;
  }

  emit({ loading: false, playing: false, error: 'No Voice Book audio found on this device.' });
  return false;
}

async function advanceAfterEnd() {
  const step = resolveNextOrderPos({
    order: state.order,
    orderPos: state.orderPos,
    loopMode: state.loopMode,
    shuffle: state.shuffle,
    auto: true,
  });
  if (step.replaySame) {
    const audio = audioEl;
    if (audio) {
      audio.currentTime = 0;
      emit({ time: 0 });
      claimDiaryAudio(audio);
      void audio.play().catch(() => emit({ playing: false }));
    }
    return;
  }
  if (step.stop) {
    emit({ playing: false, time: state.duration || state.time });
    updateMediaSessionPlaybackState();
    return;
  }
  await loadAndMaybePlay(step.orderPos, { autoPlay: true, order: step.order, direction: 1, resume: false });
}

// ---------------------------------------------------------------------------
// Public controls
// ---------------------------------------------------------------------------

export async function playDiaryNotebookQueue(
  tracks: DiaryQueueTrack[],
  startEntryId?: string,
  options: { autoPlay?: boolean; rate?: number; freshBlob?: Blob; resume?: boolean } = {},
): Promise<boolean> {
  if (!tracks.length) return false;
  const startIdx = Math.max(0, startEntryId ? tracks.findIndex(t => t.entryId === startEntryId) : 0);
  const rate = options.rate && VALID_RATES.includes(options.rate) ? options.rate : state.rate;
  const order = state.shuffle
    ? buildShuffleOrder(tracks.length, startIdx)
    : tracks.map((_, i) => i);
  const orderPos = state.shuffle ? 0 : startIdx;

  emit({ queue: tracks, rate });
  savePlayerPrefs(state.loopMode, state.shuffle, rate);
  return loadAndMaybePlay(orderPos, {
    autoPlay: options.autoPlay !== false,
    order,
    direction: 1,
    maxSkip: options.autoPlay === false ? 1 : tracks.length,
    resume: options.resume ?? true,
    freshBlob: options.freshBlob,
  });
}

export async function playDiaryPlayer(): Promise<void> {
  const audio = audioEl;
  if (!state.active || !state.track || !audio) return;
  if (!audio.src) {
    await loadAndMaybePlay(state.orderPos, { autoPlay: true, resume: true });
    return;
  }
  if (audio.ended || (state.duration > 0 && audio.currentTime >= state.duration - 0.05)) {
    audio.currentTime = 0;
  }
  callActive = false;
  bindMediaSession();
  claimDiaryAudio(audio);
  try {
    await audio.play();
  } catch {
    emit({ playing: false });
  }
}

export function pauseDiaryPlayer() {
  audioEl?.pause();
}

export function toggleDiaryPlayPause() {
  if (state.loading) return;
  if (state.playing) pauseDiaryPlayer();
  else void playDiaryPlayer();
}

export async function skipDiaryNext(auto = false): Promise<void> {
  if (!state.active || !state.queue.length) return;
  const step = resolveNextOrderPos({
    order: state.order,
    orderPos: state.orderPos,
    loopMode: state.loopMode,
    shuffle: state.shuffle,
    auto,
  });
  if (step.stop) {
    pauseDiaryPlayer();
    return;
  }
  await loadAndMaybePlay(step.orderPos, { autoPlay: true, order: step.order, direction: 1, resume: false });
}

export async function skipDiaryPrev(): Promise<void> {
  if (!state.active || !state.queue.length) return;
  const audio = audioEl;
  const step = resolvePrevOrderPos({
    order: state.order,
    orderPos: state.orderPos,
    loopMode: state.loopMode,
    currentTime: audio?.currentTime || state.time || 0,
  });
  if (step.restart && audio) {
    audio.currentTime = 0;
    emit({ time: 0 });
    publishReading(false);
    updateMediaSessionPosition();
    if (state.playing) void audio.play().catch(() => {});
    return;
  }
  await loadAndMaybePlay(step.orderPos, { autoPlay: true, direction: -1, resume: false });
}

export function seekDiaryPlayer(seconds: number) {
  const audio = audioEl;
  if (!audio || !state.active || !audio.src) return;
  const max = state.duration || audio.duration || 0;
  const target = Math.max(0, Math.min(max > 0 ? max : seconds, seconds));
  audio.currentTime = target;
  if (state.track && target > 0.5) lastPositions.set(state.track.entryId, target);
  emit({ time: target });
  publishReading(false);
  updateMediaSessionPosition();
}

export function setDiaryPlayerRate(rate: number) {
  if (!VALID_RATES.includes(rate)) return;
  if (audioEl) {
    audioEl.defaultPlaybackRate = rate;
    audioEl.playbackRate = rate;
  }
  emit({ rate });
  savePlayerPrefs(state.loopMode, state.shuffle, rate);
  updateMediaSessionPosition();
}

export function cycleDiaryLoopMode() {
  const loopMode = nextLoopMode(state.loopMode);
  emit({ loopMode });
  savePlayerPrefs(loopMode, state.shuffle, state.rate);
}

export function toggleDiaryShuffle() {
  const shuffle = !state.shuffle;
  const length = state.queue.length;
  const currentIdx = state.queueIndex;
  const order = length
    ? (shuffle ? buildShuffleOrder(length, currentIdx) : state.queue.map((_, i) => i))
    : [];
  const orderPos = length ? (shuffle ? 0 : currentIdx) : 0;
  emit({ shuffle, order, orderPos });
  savePlayerPrefs(state.loopMode, shuffle, state.rate);
}

export function stopDiaryPlayer() {
  loadToken += 1;
  if (audioEl) {
    audioEl.pause();
    releaseDiaryAudio(audioEl);
    audioEl.removeAttribute('src');
  }
  revokeCurrentUrl();
  currentGuide = null;
  lastReadingSig = '';
  unbindMediaSession();
  emit({
    active: false,
    playing: false,
    loading: false,
    error: null,
    track: null,
    queue: [],
    queueIndex: 0,
    order: [],
    orderPos: 0,
    time: 0,
    duration: 0,
    reading: null,
  });
  syncDiaryAmbienceToVoiceBook(false);
}

export function syncDiaryPlayerEntryMeta(chatId: string, entry: MemoryBubble, readTitleAndDate?: boolean) {
  if (!state.active) return;
  let changed = false;
  const queue = state.queue.map(track => {
    if (track.chatId !== chatId || track.entryId !== entry.id) return track;
    if (!entry.narration?.mediaId) return track;
    if (
      track.entryTitle === entry.title &&
      track.summary === entry.summary &&
      track.narration.createdAt === entry.narration.createdAt &&
      track.readTitleAndDate === readTitleAndDate
    ) {
      return track;
    }
    changed = true;
    return {
      ...track,
      entryTitle: entry.title,
      summary: entry.summary,
      dateLabel: formatDiaryEntryDate(entry, 'header'),
      narration: entry.narration,
      readTitleAndDate,
    };
  });
  if (!changed) return;
  const current = queue[state.queueIndex] || null;
  if (current && state.track?.entryId === current.entryId) {
    rebuildGuide(current);
    emit({ queue, track: current });
    updateMediaSessionMetadata();
  } else {
    emit({ queue });
  }
}

export function removeDeletedDiaryTrack(chatId: string, entryId: string) {
  if (!state.active) return;
  const removedIdx = state.queue.findIndex(t => t.chatId === chatId && t.entryId === entryId);
  if (removedIdx < 0) return;
  const wasPlayingCurrent = state.track?.chatId === chatId && state.track?.entryId === entryId;
  const wasPlaying = state.playing;
  const queue = state.queue.filter((_, i) => i !== removedIdx);
  lastPositions.delete(entryId);
  if (!queue.length) {
    stopDiaryPlayer();
    return;
  }
  const order = state.order
    .filter(i => i !== removedIdx)
    .map(i => (i > removedIdx ? i - 1 : i));
  const safeOrderPos = Math.min(state.orderPos, order.length - 1);
  const nextQueueIndex = order[safeOrderPos];
  emit({ queue, order, orderPos: safeOrderPos, queueIndex: nextQueueIndex });
  if (wasPlayingCurrent) {
    void loadAndMaybePlay(safeOrderPos, { autoPlay: wasPlaying, order, direction: 1, resume: false });
  }
}
