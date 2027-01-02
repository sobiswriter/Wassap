import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { AppSettings, Chat, DiaryNarrationMeta, MemoryBubble } from '../../types';
import { DEFAULT_VOICE_MODEL } from '../../constants';
import { synthesizeDiaryChunkTTS } from '../../services/geminiService';
import { getSavedCustomVoices } from '../../utils/customVoices';
import { selectPersonaVoice } from '../../utils/voiceSelection';
import { deleteMedia, saveMedia } from '../../utils/storage';
import { computeDiaryTextHash, diaryNarrationKey, formatDiaryEntryDate, type DiaryPrefs } from '../../utils/diary';
import {
  DEFAULT_PART_CACHE_MAX_PLAYS,
  buildVoiceCacheKey,
  computeVoicePartMatchPlan,
  getCachedPartsMap,
  getVoicePartCacheVersion,
  hashVoiceChunkText,
  loadCachedVoiceEntry,
  saveCachedVoicePart,
  saveStitchedVoiceParts,
  subscribeVoicePartCache,
  type CachedVoiceEntry,
} from '../../utils/diaryPartCache';
import {
  chunkDiaryParagraphsForTts,
  decodeTtsAudio,
  diaryChunkGapsMs,
  prepareDiaryTextForTts,
  stitchWavDataUrls,
  type DiaryTtsChunk,
} from '../../utils/diaryAudio';
import type { UpdateDiaryChat } from './diaryStudioTypes';

// Voice Book synthesis controller (slice 4C + persistent 7-play part cache).
// One recording runs at a time, part by part, with one AbortController. Each finished part is saved
// to IndexedDB (`wassap_diary_voice_parts`) keyed by exact spoken-text hash and kept until the diary
// finishes playing 7 times — so Cancel, Retry, page reloads, and line-edit resyncs only regenerate
// the changed parts instead of re-recording the whole entry.

export interface DiaryVoiceChoice { voiceName: string; voiceLabel: string; voiceModel: string }

/** D26: the persona's voice exactly as voice notes pick it, with a label such as "Aoede (Prebuilt)". */
export function resolveDiaryVoice(chat: Chat, settings: AppSettings, resolvePersonaVoiceName: (chat: Chat) => string): DiaryVoiceChoice {
  const voiceSettings = chat.voiceSettings;
  const voiceName = voiceSettings?.voiceName || resolvePersonaVoiceName(chat);
  const selection = selectPersonaVoice(voiceSettings, voiceName, getSavedCustomVoices());
  let voiceLabel = `${selection.id} (Prebuilt)`;
  if (selection.custom) {
    const designed = selection.item?.type
      ? selection.item.type === 'designed'
      : Boolean(voiceSettings?.enableVoiceDesign && voiceSettings.designedVoiceId === selection.id);
    const name = selection.item?.name || (designed ? voiceSettings?.designedVoiceName : voiceSettings?.replicatedVoiceName) || chat.name;
    voiceLabel = `${name} (${designed ? 'Designed' : 'Replicated'})`;
  }
  return { voiceName, voiceLabel, voiceModel: voiceSettings?.voiceModel || settings.selectedVoiceModel || DEFAULT_VOICE_MODEL };
}

export const planVoiceBook = (entry: MemoryBubble, readTitleAndDate: boolean): DiaryTtsChunk[] =>
  chunkDiaryParagraphsForTts(prepareDiaryTextForTts(entry.summary, { readTitleAndDate, title: entry.title, dateLabel: formatDiaryEntryDate(entry, 'header') }));

// ---------------------------------------------------------------------------
// Module store
// ---------------------------------------------------------------------------

export type VoiceBookJobStatus = 'running' | 'saving' | 'failed' | 'cancelled';
export interface VoiceBookJob {
  chatId: string;
  entryId: string;
  entryTitle: string;
  status: VoiceBookJobStatus;
  total: number;
  done: number;
  /** Number of unchanged parts reused from the 7-play cache during this run. */
  reused?: number;
  /** The part being recorded (0-based), or the one that failed or was interrupted. */
  part: number;
  error?: string;
  /** The provider isn't set up: the message points to Settings. */
  gating?: 'cloud' | 'key';
}

let job: VoiceBookJob | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

const getJob = () => job;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const setJob = (next: VoiceBookJob | null) => {
  job = next;
  listeners.forEach(listener => listener());
};

export const useVoiceBookJob = () => useSyncExternalStore(subscribe, getJob, getJob);
export const isVoiceBookBusy = (current: VoiceBookJob | null) => current?.status === 'running' || current?.status === 'saving';

/** Stops the recording (studio close, a call starting). Finished parts are kept for a later resume. */
export function cancelVoiceBook() {
  controller?.abort();
}

/** Clears a failed or stopped notice; finished parts stay cached. */
export function dismissVoiceBookJob(entryId: string) {
  if (job && job.entryId === entryId && !isVoiceBookBusy(job)) setJob(null);
}

// Freshly stitched audio, handed to the player so it needn't read IndexedDB and decode the data URL again.
const freshAudio = new Map<string, Blob>();
export function takeFreshNarration(narration: Pick<DiaryNarrationMeta, 'mediaId' | 'createdAt'>): Blob | undefined {
  const key = `${narration.mediaId}|${narration.createdAt}`;
  const blob = freshAudio.get(key);
  freshAudio.delete(key);
  return blob;
}

function describeFailure(error: string | undefined): { message: string; gating?: VoiceBookJob['gating'] } {
  const text = error || '';
  if (/Built-in Cloud \(Vertex AI\) is locked/i.test(text)) {
    return { gating: 'cloud', message: 'Built-in Cloud is locked. Unlock it with your passcode in Settings, then try again.' };
  }
  if (/API Key not configured/i.test(text)) {
    return { gating: 'key', message: 'Add your Gemini API key in Settings (Custom API key), then try again.' };
  }
  if (/timed out|timeout/i.test(text)) return { message: 'The voice took too long to answer.' };
  if (/Unable to connect|Failed to fetch|NetworkError|offline/i.test(text)) return { message: "Couldn't reach the voice service. Check your connection." };
  if (/\b403\b|permission_denied|billing|quota/i.test(text)) return { message: 'The voice service refused access (check billing, quota, or key permissions in Settings).' };
  if (/\b404\b|not found/i.test(text)) return { message: 'The selected voice model is unavailable on this endpoint.' };
  return { message: 'The voice service could not record this part.' };
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

export interface VoiceBookRequest {
  chat: Chat;
  entry: MemoryBubble;
  settings: AppSettings;
  voice: DiaryVoiceChoice;
  readTitleAndDate: boolean;
  /** Ignore saved parts and record every chunk fresh from TTS. */
  forceFull?: boolean;
  onUpdateChat: UpdateDiaryChat;
}

/**
 * Records only missing/edited parts (reusing unchanged parts from the 7-play cache unless `forceFull`),
 * stitches, stores `diary-narration-<id>`, commits `narration`, and keeps the active parts cached for 7 plays.
 */
export async function startVoiceBook(request: VoiceBookRequest): Promise<void> {
  if (isVoiceBookBusy(job)) return;
  const { chat, entry, settings, voice, forceFull = false, onUpdateChat } = request;
  const chunks = planVoiceBook(entry, request.readTitleAndDate);
  const base = { chatId: chat.id, entryId: entry.id, entryTitle: entry.title, total: chunks.length };
  if (!chunks.length) {
    setJob({ ...base, status: 'failed', done: 0, part: 0, error: 'This entry has no words to read aloud yet.' });
    return;
  }

  const voiceKey = buildVoiceCacheKey(voice.voiceName, voice.voiceModel);
  const cachedRecord = forceFull ? null : await loadCachedVoiceEntry(entry.id);
  const cachedByHash = getCachedPartsMap(cachedRecord, voiceKey);
  const parts: Array<Int16Array | undefined> = chunks.map(chunk => cachedByHash.get(hashVoiceChunkText(chunk.text)));
  const reused = parts.filter(Boolean).length;
  const done = () => parts.filter(Boolean).length;

  const abort = new AbortController();
  controller = abort;
  const onCallStart = () => abort.abort();
  window.addEventListener('wassap:call-start', onCallStart);
  try {
    for (let index = 0; index < chunks.length; index += 1) {
      if (parts[index]) continue;
      setJob({ ...base, status: 'running', done: done(), reused, part: index });
      const result = await synthesizeDiaryChunkTTS({
        text: chunks[index].text,
        voiceName: voice.voiceName,
        settings,
        persona: { name: chat.name, language: chat.language, speechStyle: chat.speechStyle, role: chat.role },
        voiceSettings: chat.voiceSettings,
        signal: abort.signal,
      });
      if (abort.signal.aborted) {
        setJob({ ...base, status: 'cancelled', done: done(), reused, part: index });
        return;
      }
      if (!result.ok || !result.audioDataUrl) {
        const failure = describeFailure(result.error);
        setJob({ ...base, status: 'failed', done: done(), reused, part: index, error: failure.message, gating: failure.gating });
        return;
      }
      try {
        const pcm = decodeTtsAudio(result.audioDataUrl);
        if (!pcm.length) throw new Error('The voice sent back an empty recording.');
        parts[index] = pcm;
        // Persist immediately so closing/reloading mid-run never loses finished parts.
        void saveCachedVoicePart({
          entryId: entry.id,
          voiceKey,
          chunkText: chunks[index].text,
          pcm,
          maxPlays: DEFAULT_PART_CACHE_MAX_PLAYS,
        });
      } catch (error) {
        setJob({ ...base, status: 'failed', done: done(), reused, part: index, error: (error as Error)?.message || 'This part could not be read.' });
        return;
      }
    }

    setJob({ ...base, status: 'saving', done: chunks.length, reused, part: chunks.length - 1 });
    // Let "Binding" paint before the stitch work runs.
    await new Promise(resolve => window.setTimeout(resolve, 40));
    if (abort.signal.aborted) {
      setJob({ ...base, status: 'cancelled', done: chunks.length, reused, part: chunks.length - 1 });
      return;
    }
    const stitched = stitchWavDataUrls(parts as Int16Array[], diaryChunkGapsMs(chunks));
    const mediaId = diaryNarrationKey(entry.id);
    try {
      await saveMedia(mediaId, stitched.dataUrl);
    } catch {
      setJob({ ...base, status: 'failed', done: chunks.length, reused, part: chunks.length - 1, error: "Couldn't keep the Voice Book on this device. Storage may be full." });
      return;
    }
    const narration: DiaryNarrationMeta = {
      mediaId,
      voiceLabel: voice.voiceLabel,
      voiceModel: voice.voiceModel,
      durationSec: round3(stitched.durationSec),
      createdAt: new Date().toISOString(),
      sourceTextHash: computeDiaryTextHash(entry.summary),
      chunkCount: chunks.length,
      chunks: stitched.chunkOffsets.map((offset, index) => ({
        paragraphIndices: chunks[index].paragraphIndices,
        startSec: round3(offset.startSec),
        endSec: round3(offset.endSec),
      })),
    };
    let found = false;
    const saved = onUpdateChat(chat.id, current => ({
      ...current,
      memoryBubbles: (current.memoryBubbles || []).map(bubble => {
        if (bubble.id !== entry.id) return bubble;
        found = true;
        return { ...bubble, narration };
      }),
    }));
    if (!found) {
      // The entry was deleted while it was being recorded: nothing should keep its audio.
      void deleteMedia(mediaId).catch(() => {});
      setJob(null);
      return;
    }
    if (!saved) {
      setJob({ ...base, status: 'failed', done: chunks.length, reused, part: chunks.length - 1, error: "Couldn't save the Voice Book. Your device storage may be full." });
      return;
    }
    // Retain only the active parts in IndexedDB for 7 completed plays (prunes obsolete edited parts).
    await saveStitchedVoiceParts({
      entryId: entry.id,
      voiceKey,
      chunks: chunks.map((chunk, index) => ({ text: chunk.text, pcm: parts[index] as Int16Array })),
      maxPlays: DEFAULT_PART_CACHE_MAX_PLAYS,
    });
    freshAudio.clear();
    freshAudio.set(`${mediaId}|${narration.createdAt}`, new Blob([stitched.bytes], { type: 'audio/wav' }));
    setJob(null);
  } finally {
    window.removeEventListener('wassap:call-start', onCallStart);
    if (controller === abort) controller = null;
  }
}

// ---------------------------------------------------------------------------
// Hook for one entry
// ---------------------------------------------------------------------------

export interface UseVoiceBookOptions {
  chat: Chat;
  entry: MemoryBubble;
  settings: AppSettings;
  prefs: DiaryPrefs;
  resolvePersonaVoiceName: (chat: Chat) => string;
  onUpdateChat: UpdateDiaryChat;
}

export function useVoiceBook({ chat, entry, settings, prefs, resolvePersonaVoiceName, onUpdateChat }: UseVoiceBookOptions) {
  const current = useVoiceBookJob();
  const cacheVersion = useSyncExternalStore(subscribeVoicePartCache, getVoicePartCacheVersion, getVoicePartCacheVersion);
  const readTitleAndDate = prefs.readTitleAndDate !== false;
  const voice = useMemo(
    () => resolveDiaryVoice(chat, settings, resolvePersonaVoiceName),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat.id, chat.name, chat.voiceSettings, settings.selectedVoiceModel, resolvePersonaVoiceName],
  );
  const voiceKey = useMemo(() => buildVoiceCacheKey(voice.voiceName, voice.voiceModel), [voice.voiceName, voice.voiceModel]);
  const chunks = useMemo(() => planVoiceBook(entry, readTitleAndDate), [entry, readTitleAndDate]);
  const chunkTexts = useMemo(() => chunks.map(c => c.text), [chunks]);
  const [cachedEntry, setCachedEntry] = useState<CachedVoiceEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadCachedVoiceEntry(entry.id).then(rec => {
      if (!cancelled) setCachedEntry(rec);
    });
    return () => { cancelled = true; };
  }, [entry.id, cacheVersion]);

  const matchPlan = useMemo(
    () => computeVoicePartMatchPlan(cachedEntry, voiceKey, chunkTexts),
    [cachedEntry, voiceKey, chunkTexts],
  );
  const spokenChars = useMemo(() => chunks.reduce((sum, chunk) => sum + chunk.text.length, 0), [chunks]);
  const mine = current && current.entryId === entry.id && current.chatId === chat.id ? current : null;
  const elsewhere = current && !mine && isVoiceBookBusy(current) ? current : null;
  const generate = useCallback((options?: { forceFull?: boolean }) => {
    void startVoiceBook({
      chat,
      entry,
      settings,
      voice,
      readTitleAndDate,
      forceFull: Boolean(options?.forceFull),
      onUpdateChat,
    });
  }, [chat, entry, settings, voice, readTitleAndDate, onUpdateChat]);

  return {
    voice,
    job: mine,
    busyElsewhere: elsewhere,
    partCount: chunks.length,
    finishedCount: mine && isVoiceBookBusy(mine) ? mine.done : matchPlan.cachedCount,
    cachedCount: matchPlan.cachedCount,
    changedCount: matchPlan.changedCount,
    playCount: matchPlan.playCount,
    maxPlays: matchPlan.maxPlays,
    playsLeft: matchPlan.playsLeft,
    // Gemini voices speak roughly 14 characters a second.
    estimatedMinutes: spokenChars / 14 / 60,
    generate,
    cancel: cancelVoiceBook,
    dismiss: () => dismissVoiceBookJob(entry.id),
  };
}
