import type {
  ActiveWatchSession,
  MovieBeat,
  SrtCue,
  WatchBehavior,
  WatchMediaType,
  WatchPacing,
} from '../types';

export interface WatchPacingConfig {
  id: WatchPacing;
  label: string;
  desc: string;
  idleSec: number;
  majorBeatIdleSec: number;
  cooldownSec: number;
}

export interface WatchMediaPreset {
  id: WatchMediaType;
  label: string;
  shortLabel: string;
  defaultRuntimeMin: number;
  skipStepSec: number;
  introSkipSec?: number;
  toleranceSec: number;
  defaultIncludePrior: boolean;
  placeholderTitle: string;
  placeholderEpisode: string;
  pacing: Record<WatchPacing, { idleSec: number; majorBeatIdleSec: number; cooldownSec: number }>;
}

export const WATCH_MEDIA_PRESETS: WatchMediaPreset[] = [
  {
    id: 'movie',
    label: 'Movie',
    shortLabel: 'Movie',
    defaultRuntimeMin: 120,
    skipStepSec: 60,
    toleranceSec: 150,
    defaultIncludePrior: false,
    placeholderTitle: 'e.g. Interstellar, Dune, Your Name...',
    placeholderEpisode: 'e.g. Director Cut',
    pacing: {
      manual: { idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
      quiet: { idleSec: 35 * 60, majorBeatIdleSec: 15 * 60, cooldownSec: 28 * 60 },
      normal: { idleSec: 20 * 60, majorBeatIdleSec: 10 * 60, cooldownSec: 15 * 60 },
      chatty: { idleSec: 12 * 60, majorBeatIdleSec: 5 * 60, cooldownSec: 8 * 60 },
    },
  },
  {
    id: 'web-series',
    label: 'Web Series',
    shortLabel: 'Series',
    defaultRuntimeMin: 48,
    skipStepSec: 30,
    introSkipSec: 60,
    toleranceSec: 90,
    defaultIncludePrior: true,
    placeholderTitle: 'e.g. Severance, Dark, Breaking Bad...',
    placeholderEpisode: 'e.g. S2E3',
    pacing: {
      manual: { idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
      quiet: { idleSec: 16 * 60, majorBeatIdleSec: 8 * 60, cooldownSec: 14 * 60 },
      normal: { idleSec: 10 * 60, majorBeatIdleSec: 5 * 60, cooldownSec: 8 * 60 },
      chatty: { idleSec: 6 * 60, majorBeatIdleSec: 2.5 * 60, cooldownSec: 4.5 * 60 },
    },
  },
  {
    id: 'anime',
    label: 'Anime Ep',
    shortLabel: 'Anime',
    defaultRuntimeMin: 24,
    skipStepSec: 30,
    introSkipSec: 90, // standard 1:30 OP/ED skip
    toleranceSec: 60,
    defaultIncludePrior: true,
    placeholderTitle: 'e.g. Attack on Titan, Frieren, JJK...',
    placeholderEpisode: 'e.g. S2E5',
    pacing: {
      manual: { idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
      quiet: { idleSec: 10 * 60, majorBeatIdleSec: 5 * 60, cooldownSec: 8 * 60 },
      normal: { idleSec: 6 * 60, majorBeatIdleSec: 3 * 60, cooldownSec: 5 * 60 },
      chatty: { idleSec: 3.5 * 60, majorBeatIdleSec: 1.5 * 60, cooldownSec: 2.5 * 60 },
    },
  },
  {
    id: 'custom',
    label: 'Custom',
    shortLabel: 'Custom',
    defaultRuntimeMin: 60,
    skipStepSec: 30,
    toleranceSec: 90,
    defaultIncludePrior: false,
    placeholderTitle: 'e.g. Documentary, OVA, Special...',
    placeholderEpisode: 'e.g. Part 1',
    pacing: {
      manual: { idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
      quiet: { idleSec: 20 * 60, majorBeatIdleSec: 10 * 60, cooldownSec: 16 * 60 },
      normal: { idleSec: 12 * 60, majorBeatIdleSec: 6 * 60, cooldownSec: 9 * 60 },
      chatty: { idleSec: 6 * 60, majorBeatIdleSec: 3 * 60, cooldownSec: 5 * 60 },
    },
  },
];

export const getWatchMediaPreset = (mediaType?: WatchMediaType): WatchMediaPreset =>
  WATCH_MEDIA_PRESETS.find((m) => m.id === mediaType) || WATCH_MEDIA_PRESETS[0];

export interface WatchBehaviorOption {
  id: WatchBehavior;
  label: string;
  shortLabel: string;
  desc: string;
}

export const WATCH_BEHAVIOR_OPTIONS: WatchBehaviorOption[] = [
  {
    id: 'blind',
    label: 'Watching Blind',
    shortLabel: 'Blind',
    desc: 'Acts like a first-time watch too — zero spoilers beyond current timestamp',
  },
  {
    id: 'rewatch',
    label: 'Rewatching With You',
    shortLabel: 'Rewatch',
    desc: 'Already seen it — drops playful mini-teases, fixes misunderstandings & hypes moments',
  },
  {
    id: 'analyst',
    label: 'Deep Discussion',
    shortLabel: 'Discuss',
    desc: 'Ready for lore, themes, foreshadowing & full breakdowns whenever you ask',
  },
];

export const getWatchBehaviorOption = (behavior?: WatchBehavior): WatchBehaviorOption =>
  WATCH_BEHAVIOR_OPTIONS.find((b) => b.id === behavior) || WATCH_BEHAVIOR_OPTIONS[0];

export const WATCH_PACING_OPTIONS: WatchPacingConfig[] = [
  { id: 'manual', label: 'Manual', desc: 'Only replies when you text or snap', idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
  { id: 'quiet', label: 'Quiet', desc: '1–2 big nudges across the watch', idleSec: 35 * 60, majorBeatIdleSec: 15 * 60, cooldownSec: 28 * 60 },
  { id: 'normal', label: 'Normal', desc: 'Natural reactions when quiet', idleSec: 20 * 60, majorBeatIdleSec: 10 * 60, cooldownSec: 15 * 60 },
  { id: 'chatty', label: 'Chatty', desc: 'Lively pings on key turns', idleSec: 12 * 60, majorBeatIdleSec: 5 * 60, cooldownSec: 8 * 60 },
];

export const getWatchPacingConfig = (
  pacing: WatchPacing,
  mediaType?: WatchMediaType,
  overrides?: { customIdleMin?: number; customCooldownMin?: number }
): WatchPacingConfig => {
  const base = WATCH_PACING_OPTIONS.find((p) => p.id === pacing) || WATCH_PACING_OPTIONS[2];
  const presetTiming = getWatchMediaPreset(mediaType).pacing[pacing] || base;
  const idleOverride =
    typeof overrides?.customIdleMin === 'number' && Number.isFinite(overrides.customIdleMin) && overrides.customIdleMin > 0
      ? Math.max(30, Math.min(180 * 60, Math.round(overrides.customIdleMin * 60)))
      : null;
  const cooldownOverride =
    typeof overrides?.customCooldownMin === 'number' && Number.isFinite(overrides.customCooldownMin) && overrides.customCooldownMin > 0
      ? Math.max(30, Math.min(180 * 60, Math.round(overrides.customCooldownMin * 60)))
      : null;
  return {
    ...base,
    idleSec: idleOverride ?? presetTiming.idleSec,
    majorBeatIdleSec: idleOverride ? Math.max(30, Math.round(idleOverride * 0.65)) : presetTiming.majorBeatIdleSec,
    cooldownSec: cooldownOverride ?? presetTiming.cooldownSec,
  };
};

// Temporary client-side watch dossier cache (prevents repeating grounded search during playback or replays)
export const WATCH_CACHE_STORAGE_KEY = 'wassap_watch_cache_v1';
export const WATCH_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const WATCH_CACHE_MAX_ENTRIES = 25;

export interface WatchBeatSheetResult {
  runtimeSec: number;
  mediaType?: WatchMediaType;
  beats: MovieBeat[];
  seriesPriorSummary?: string;
  aftermathSummary?: string;
  grounded: boolean;
  fromCache?: boolean;
  cacheKey?: string;
  fetchedAt?: string;
}

interface WatchCacheRecord {
  key: string;
  savedAtMs: number;
  data: WatchBeatSheetResult;
}

export function buildWatchCacheKey(input: {
  title: string;
  episode?: string;
  mediaType?: WatchMediaType;
}): string {
  const norm = (s?: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return [
    input.mediaType || 'movie',
    norm(input.title),
    norm(input.episode),
  ].join('|');
}

function readAllWatchCache(nowMs = Date.now()): WatchCacheRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(WATCH_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r: any) => r && typeof r.key === 'string' && typeof r.savedAtMs === 'number' && r.data && Array.isArray(r.data.beats))
      .filter((r: WatchCacheRecord) => nowMs - r.savedAtMs < WATCH_CACHE_TTL_MS);
  } catch {
    return [];
  }
}

export function readWatchCache(key: string, nowMs = Date.now()): WatchBeatSheetResult | null {
  if (!key) return null;
  const records = readAllWatchCache(nowMs);
  const hit = records.find((r) => r.key === key);
  if (!hit) return null;
  return { ...hit.data, fromCache: true, cacheKey: key };
}

export function writeWatchCache(key: string, data: WatchBeatSheetResult, nowMs = Date.now()): void {
  if (!key || typeof localStorage === 'undefined') return;
  try {
    const others = readAllWatchCache(nowMs).filter((r) => r.key !== key);
    const next: WatchCacheRecord[] = [
      {
        key,
        savedAtMs: nowMs,
        data: { ...data, fromCache: false, cacheKey: key, fetchedAt: data.fetchedAt || new Date(nowMs).toISOString() },
      },
      ...others,
    ].slice(0, WATCH_CACHE_MAX_ENTRIES);
    localStorage.setItem(WATCH_CACHE_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

export function deleteWatchCacheEntry(key: string): void {
  if (!key || typeof localStorage === 'undefined') return;
  try {
    const next = readAllWatchCache().filter((r) => r.key !== key);
    localStorage.setItem(WATCH_CACHE_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

export function listWatchCacheStats(nowMs = Date.now()): { count: number; maxEntries: number } {
  return { count: readAllWatchCache(nowMs).length, maxEntries: WATCH_CACHE_MAX_ENTRIES };
}

export function clearWatchCache(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(WATCH_CACHE_STORAGE_KEY);
  } catch {}
}

/** Reuses cached series prior context from any other episode of the same show to avoid redundant search cost. */
export function findCachedShowPriorSummary(
  mediaType: WatchMediaType,
  title: string,
  nowMs = Date.now()
): string | undefined {
  const normTitle = String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normTitle) return undefined;
  const prefix = `${mediaType}|${normTitle}|`;
  const hit = readAllWatchCache(nowMs).find((r) => r.key.startsWith(prefix) && r.data.seriesPriorSummary);
  return hit?.data.seriesPriorSummary;
}

/** Advances common episode labels (e.g. "S1E5" -> "S1E6", "Ep 12" -> "Ep 13", "Episode 3" -> "Episode 4"). */
export function incrementEpisodeLabel(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'Ep 2';
  const match = clean.match(/^(.*?)(\d+)([^\d]*)$/);
  if (!match) return `${clean} 2`;
  const [, prefix, numStr, suffix] = match;
  const nextNum = String(Number(numStr) + 1).padStart(numStr.length, '0');
  return `${prefix}${nextNum}${suffix}`;
}

/** Builds a compact continuity note from a finished episode so binge-watching stays synced without extra search cost. */
export function buildPriorCarryoverNote(prev: ActiveWatchSession): string {
  const ep = prev.episode ? ` ${prev.episode}` : '';
  const tail = prev.aftermathSummary || prev.beats?.slice(-1)[0]?.spoilerSafeCue || '';
  const base = `Previously on ${prev.title}${ep}: ${tail}`.replace(/\s+/g, ' ').trim();
  return base.slice(0, 260);
}

export function formatWatchTimestamp(totalSec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function parseWatchTimestamp(input: string): number {
  const clean = String(input || '').trim();
  if (!clean) return 0;
  const parts = clean.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  if (parts.length === 2) return Math.floor(parts[0] * 60 + parts[1]);
  return Math.floor(parts[0] * 60);
}

export function getWatchElapsedSec(session: ActiveWatchSession, nowMs = Date.now()): number {
  const base = Math.max(0, Math.floor(session.baseElapsedSec || 0));
  if (!session.running || !session.lastResumedAtMs) return Math.min(base, session.runtimeSec + 600);
  const delta = Math.max(0, Math.floor((nowMs - session.lastResumedAtMs) / 1000));
  return Math.min(base + delta, session.runtimeSec + 600);
}

export function toggleWatchRunning(session: ActiveWatchSession, nowMs = Date.now()): ActiveWatchSession {
  if (session.running) {
    return {
      ...session,
      baseElapsedSec: getWatchElapsedSec(session, nowMs),
      running: false,
      lastResumedAtMs: undefined,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }
  return {
    ...session,
    running: true,
    lastResumedAtMs: nowMs,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function seekWatchSession(session: ActiveWatchSession, nextSec: number, nowMs = Date.now()): ActiveWatchSession {
  const clamped = Math.max(0, Math.min(session.runtimeSec, Math.floor(nextSec)));
  return {
    ...session,
    baseElapsedSec: clamped,
    lastResumedAtMs: session.running ? nowMs : undefined,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function skipNextWatchBeat(session: ActiveWatchSession, nowMs = Date.now()): ActiveWatchSession {
  const elapsed = getWatchElapsedSec(session, nowMs);
  const next = (session.beats || [])
    .filter((b) => !b.skipped && !b.triggered && b.atSec <= elapsed + 90)
    .sort((a, b) => a.atSec - b.atSec)[0];
  if (!next) {
    const upcoming = (session.beats || [])
      .filter((b) => !b.skipped && !b.triggered)
      .sort((a, b) => a.atSec - b.atSec)[0];
    if (!upcoming) return session;
    return {
      ...session,
      beats: session.beats.map((b) => (b.id === upcoming.id ? { ...b, skipped: true } : b)),
      updatedAt: new Date(nowMs).toISOString(),
    };
  }
  return {
    ...session,
    beats: session.beats.map((b) => (b.id === next.id ? { ...b, skipped: true } : b)),
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function parseSrtTimestampSec(raw: string): number {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
}

export function parseSrtSubtitles(srtText: string): SrtCue[] {
  if (!srtText || typeof srtText !== 'string') return [];
  const blocks = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n{2,}/);
  const cues: SrtCue[] = [];
  for (const block of blocks) {
    if (cues.length >= 3000) break;
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeIdx].split('-->').map((s) => s.trim().split(' ')[0]);
    const startSec = parseSrtTimestampSec(startRaw);
    const endSec = parseSrtTimestampSec(endRaw);
    const text = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);
    if (text && endSec >= startSec) {
      cues.push({ startSec, endSec, text });
    }
  }
  return cues;
}

/** STRICTLY SPOILER-FREE: only cues ending at or before currentSec. */
export function getRecentSrtWindow(cues: SrtCue[] | undefined, currentSec: number, windowSec = 45): SrtCue[] {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const minSec = Math.max(0, currentSec - windowSec);
  return cues.filter((c) => c.endSec <= currentSec && c.endSec >= minSec).slice(-12);
}

/** STRICTLY SPOILER-FREE: only beats at or before currentSec. */
export function getUnlockedBeats(beats: MovieBeat[], currentSec: number): MovieBeat[] {
  return (beats || []).filter((b) => b.atSec <= currentSec).sort((a, b) => a.atSec - b.atSec);
}

/** Assigns contiguous endSec ranges so episode context is cleanly time-stacked. */
export function stackBeatRanges(beats: MovieBeat[], runtimeSec: number): MovieBeat[] {
  const sorted = [...(beats || [])].sort((a, b) => a.atSec - b.atSec);
  return sorted.map((beat, idx) => {
    const nextStart = sorted[idx + 1]?.atSec ?? runtimeSec;
    const computedEnd = Math.max(beat.atSec + 30, Math.min(runtimeSec, nextStart));
    return {
      ...beat,
      endSec: typeof beat.endSec === 'number' && Number.isFinite(beat.endSec) && beat.endSec > beat.atSec
        ? Math.min(runtimeSec, Math.floor(beat.endSec))
        : computedEnd,
    };
  });
}

export function buildFallbackMovieBeatSheet(
  title: string,
  runtimeMin?: number,
  mediaType: WatchMediaType = 'movie'
): WatchBeatSheetResult {
  const preset = getWatchMediaPreset(mediaType);
  const safeMin = Math.max(5, Math.min(360, Math.round(runtimeMin || preset.defaultRuntimeMin)));
  const runtimeSec = safeMin * 60;
  const cleanTitle = title.trim().slice(0, 80) || 'this watch';
  const at = (pct: number) => Math.round(runtimeSec * pct);

  const rawBeats: MovieBeat[] = mediaType === 'anime'
    ? [
        { id: 'b1', atSec: at(0.06), label: 'Opening / Cold open', mood: 'curious', spoilerSafeCue: `Early setup & OP window for ${cleanTitle}.`, reactionHint: 'React softly to the OP or cold open tone.', importance: 1 },
        { id: 'b2', atSec: at(0.24), label: 'First scene', mood: 'intrigued', spoilerSafeCue: 'Episode conflict and character setup are underway.', reactionHint: 'Comment on what this episode is setting up.', importance: 2 },
        { id: 'b3', atSec: at(0.48), label: 'Mid-episode eyecatch', mood: 'surprised', spoilerSafeCue: `Around halfway through ${cleanTitle} — shifting into part B.`, reactionHint: 'React to how part A just wrapped up.', importance: 2 },
        { id: 'b4', atSec: at(0.75), label: 'Climax peak', mood: 'gasped', spoilerSafeCue: 'High-stakes confrontation or reveal happening around now.', reactionHint: 'React with genuine hype or tension.', importance: 3 },
        { id: 'b5', atSec: at(0.92), label: 'Ending / Post-ED', mood: 'smiling', spoilerSafeCue: `${cleanTitle} is wrapping up with ED or preview.`, reactionHint: 'Share a warm closing thought or tease the next episode.', importance: 2 },
      ]
    : mediaType === 'web-series'
      ? [
          { id: 'b1', atSec: at(0.06), label: 'Cold open', mood: 'curious', spoilerSafeCue: `Cold open and theme window of ${cleanTitle}.`, reactionHint: 'Comment on the opening tone.', importance: 1 },
          { id: 'b2', atSec: at(0.25), label: 'Act one hook', mood: 'intrigued', spoilerSafeCue: 'Main episode thread is moving forward.', reactionHint: 'React naturally to the premise shift.', importance: 2 },
          { id: 'b3', atSec: at(0.50), label: 'Mid-episode turn', mood: 'surprised', spoilerSafeCue: `Halfway through ${cleanTitle} — stakes just tilted.`, reactionHint: 'Ask casually if they caught that detail.', importance: 3 },
          { id: 'b4', atSec: at(0.76), label: 'Escalation', mood: 'nervous', spoilerSafeCue: 'Heading into the big ending beat.', reactionHint: 'Drop a tense whisper.', importance: 2 },
          { id: 'b5', atSec: at(0.94), label: 'Cliffhanger / Credits', mood: 'gasped', spoilerSafeCue: `${cleanTitle} is hitting its final beat.`, reactionHint: 'React to how the episode ends.', importance: 3 },
        ]
      : [
          { id: 'b1', atSec: at(0.08), label: 'Opening vibe', mood: 'curious', spoilerSafeCue: `Early setup of ${cleanTitle} is underway.`, reactionHint: 'Comment softly on the opening tone or visuals.', importance: 1 },
          { id: 'b2', atSec: at(0.24), label: 'First hook', mood: 'intrigued', spoilerSafeCue: 'The main conflict or premise has kicked in.', reactionHint: 'React naturally to how the plot just started moving.', importance: 2 },
          { id: 'b3', atSec: at(0.48), label: 'Midpoint turn', mood: 'surprised', spoilerSafeCue: `Around halfway through ${cleanTitle} — stakes just shifted.`, reactionHint: 'Ask casually if they caught how the tone just changed.', importance: 3 },
          { id: 'b4', atSec: at(0.72), label: 'Tension builds', mood: 'nervous', spoilerSafeCue: 'Heading into the tense final stretch.', reactionHint: 'Whisper a nervous or hyped reaction without guessing spoilers.', importance: 2 },
          { id: 'b5', atSec: at(0.88), label: 'Big climax', mood: 'gasped', spoilerSafeCue: 'Major climax sequence happening around now.', reactionHint: 'React with genuine excitement or disbelief right beside them.', importance: 3 },
          { id: 'b6', atSec: at(0.97), label: 'Ending credits', mood: 'smiling', spoilerSafeCue: `${cleanTitle} is wrapping up.`, reactionHint: 'Offer a warm debrief thought once credits hit.', importance: 2 },
        ];

  return {
    runtimeSec,
    mediaType,
    grounded: false,
    beats: stackBeatRanges(rawBeats, runtimeSec),
  };
}

export function parseMovieBeatSheetJson(
  rawText: string,
  fallback: WatchBeatSheetResult,
  grounded = false
): WatchBeatSheetResult {
  const text = String(rawText || '').trim();
  if (!text) return fallback;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last <= first) return fallback;
  const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  try {
    const parsed = JSON.parse(candidate.slice(first, last + 1));
    if (!parsed || typeof parsed !== 'object') return fallback;
    const rawRuntime = Number((parsed as any).runtimeSec || (Number((parsed as any).runtimeMin) || 0) * 60);
    const runtimeSec = Number.isFinite(rawRuntime) && rawRuntime >= 300 && rawRuntime <= 21600
      ? Math.floor(rawRuntime)
      : fallback.runtimeSec;
    const rawBeats = Array.isArray((parsed as any).beats) ? (parsed as any).beats : [];
    const beats: MovieBeat[] = rawBeats
      .map((b: any, i: number) => {
        const atSecRaw = Number(b?.atSec);
        const atSec = Number.isFinite(atSecRaw) ? Math.max(0, Math.min(runtimeSec, Math.floor(atSecRaw))) : -1;
        const label = clean(b?.label, 48);
        const cue = clean(b?.spoilerSafeCue, 180);
        if (atSec < 0 || !label || !cue) return null;
        const endSecRaw = Number(b?.endSec);
        const endSec = Number.isFinite(endSecRaw) && endSecRaw > atSec
          ? Math.min(runtimeSec, Math.floor(endSecRaw))
          : undefined;
        const details = clean(b?.details, 260) || undefined;
        const imp = Number(b?.importance);
        const importance: 1 | 2 | 3 = imp >= 3 ? 3 : imp === 2 ? 2 : 1;
        return {
          id: `beat_${i}_${atSec}`,
          atSec,
          ...(endSec ? { endSec } : {}),
          label,
          mood: clean(b?.mood, 24) || 'watching closely',
          spoilerSafeCue: cue,
          ...(details ? { details } : {}),
          reactionHint: clean(b?.reactionHint, 160) || 'React warmly as if watching together.',
          importance,
        } satisfies MovieBeat;
      })
      .filter((b: MovieBeat | null): b is MovieBeat => Boolean(b))
      .sort((a: MovieBeat, b: MovieBeat) => a.atSec - b.atSec)
      .slice(0, 14);
    if (beats.length < 2) return fallback;
    const seriesPriorSummary = clean((parsed as any).seriesPriorSummary, 460) || undefined;
    const aftermathSummary = clean((parsed as any).aftermathSummary, 420) || undefined;
    return {
      runtimeSec,
      mediaType: fallback.mediaType,
      beats: stackBeatRanges(beats, runtimeSec),
      ...(seriesPriorSummary ? { seriesPriorSummary } : {}),
      ...(aftermathSummary ? { aftermathSummary } : {}),
      grounded,
    };
  } catch {
    return fallback;
  }
}

export function createWatchSession(input: {
  title: string;
  episode?: string;
  mediaType?: WatchMediaType;
  behavior?: WatchBehavior;
  startSec?: number;
  runtimeMin?: number;
  pacing: WatchPacing;
  autoNudgeDisabled?: boolean;
  customIdleMin?: number;
  customCooldownMin?: number;
  whisperMode: boolean;
  includePriorContext?: boolean;
  priorContextNote?: string;
  includeAfterContext?: boolean;
  afterContextNote?: string;
  beatSheet?: WatchBeatSheetResult;
  srtCues?: SrtCue[];
}): ActiveWatchSession {
  const nowMs = Date.now();
  const mediaType = input.mediaType || input.beatSheet?.mediaType || 'movie';
  const preset = getWatchMediaPreset(mediaType);
  const sheet = input.beatSheet || buildFallbackMovieBeatSheet(input.title, input.runtimeMin, mediaType);
  const effectiveRuntimeSec =
    typeof input.runtimeMin === 'number' && Number.isFinite(input.runtimeMin) && input.runtimeMin >= 5
      ? Math.min(21600, Math.round(input.runtimeMin * 60))
      : sheet.runtimeSec;
  const startSec = Math.max(0, Math.min(effectiveRuntimeSec, Math.floor(input.startSec || 0)));
  // Any beat already far behind the chosen resume timestamp starts marked triggered so we don't spam immediately.
  const beats = stackBeatRanges(sheet.beats, effectiveRuntimeSec).map((b) => ({
    ...b,
    triggered: b.atSec < startSec - Math.min(60, preset.skipStepSec) ? true : Boolean(b.triggered),
  }));
  const behavior: WatchBehavior = input.behavior || 'blind';
  const includePriorContext = input.includePriorContext ?? preset.defaultIncludePrior;
  const includeAfterContext = input.includeAfterContext ?? (behavior === 'rewatch');

  return {
    id: `watch_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: input.title.trim().slice(0, 90),
    episode: input.episode?.trim().slice(0, 50) || undefined,
    mediaType,
    behavior,
    startedAt: new Date(nowMs).toISOString(),
    baseElapsedSec: startSec,
    running: true,
    lastResumedAtMs: nowMs,
    runtimeSec: effectiveRuntimeSec,
    pacing: input.pacing,
    autoNudgeDisabled: Boolean(input.autoNudgeDisabled),
    customIdleMin:
      typeof input.customIdleMin === 'number' && Number.isFinite(input.customIdleMin) && input.customIdleMin > 0
        ? Math.min(180, Math.max(0.5, Math.round(input.customIdleMin * 10) / 10))
        : undefined,
    customCooldownMin:
      typeof input.customCooldownMin === 'number' && Number.isFinite(input.customCooldownMin) && input.customCooldownMin > 0
        ? Math.min(180, Math.max(0.5, Math.round(input.customCooldownMin * 10) / 10))
        : undefined,
    whisperMode: input.whisperMode,
    includePriorContext,
    priorContextNote: input.priorContextNote?.trim().slice(0, 320) || undefined,
    seriesPriorSummary: sheet.seriesPriorSummary,
    includeAfterContext,
    afterContextNote: input.afterContextNote?.trim().slice(0, 320) || undefined,
    aftermathSummary: sheet.aftermathSummary,
    grounded: Boolean(sheet.grounded),
    fromCache: Boolean(sheet.fromCache),
    cacheKey: sheet.cacheKey,
    fetchedAt: sheet.fetchedAt,
    beats,
    srtCues: input.srtCues && input.srtCues.length > 0 ? input.srtCues.slice(0, 3000) : undefined,
    lastMood: 'watching closely',
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function buildWatchContextPrompt(
  session?: ActiveWatchSession | null,
  nowMs = Date.now()
): string | undefined {
  if (!session) return undefined;
  const mediaType = session.mediaType || 'movie';
  const preset = getWatchMediaPreset(mediaType);
  const behavior: WatchBehavior = session.behavior || 'blind';
  const elapsed = getWatchElapsedSec(session, nowMs);
  const unlocked = getUnlockedBeats(session.beats, elapsed);
  const latestBeat = unlocked[unlocked.length - 1];
  const earlierBeats = unlocked.slice(0, -1).slice(-3);
  const recentSrt = getRecentSrtWindow(session.srtCues, elapsed, 35).slice(-6);
  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;
  const allowAfterContext = Boolean(session.includeAfterContext) && behavior !== 'blind';
  const nextBeat = (session.beats || [])
    .filter((b) => b.atSec > elapsed)
    .sort((a, b) => a.atSec - b.atSec)[0];

  const lines: string[] = [
    `[${preset.label.toUpperCase()} WATCH | ${getWatchBehaviorOption(behavior).shortLabel.toUpperCase()}]`,
    `${titleLabel} | ${formatWatchTimestamp(elapsed)}/${formatWatchTimestamp(session.runtimeSec)} (${session.running ? 'playing' : 'paused'})`,
  ];

  if (session.includePriorContext && (session.seriesPriorSummary || session.priorContextNote)) {
    const parts = [session.seriesPriorSummary, session.priorContextNote].filter(Boolean).join(' ');
    lines.push(`Prior: ${parts.slice(0, 300)}`);
  }

  if (earlierBeats.length > 0) {
    const digest = earlierBeats
      .map((b) => `${formatWatchTimestamp(b.atSec)} ${b.label}: ${b.spoilerSafeCue}`)
      .join(' | ');
    lines.push(`So far: ${digest.slice(0, 280)}`);
  }

  if (latestBeat) {
    const endLabel = latestBeat.endSec ? `–${formatWatchTimestamp(latestBeat.endSec)}` : '';
    const detail = latestBeat.details ? ` (${latestBeat.details.slice(0, 140)})` : '';
    lines.push(
      `Now (${formatWatchTimestamp(latestBeat.atSec)}${endLabel} ${latestBeat.label}): ${latestBeat.spoilerSafeCue}${detail}`
    );
  }

  // Nearby-frame horizon strictly for rewatch/analyst modes — NEVER leaked in blind mode!
  if (behavior !== 'blind' && nextBeat && nextBeat.atSec - elapsed <= preset.toleranceSec) {
    lines.push(`Coming right up (~${formatWatchTimestamp(nextBeat.atSec)} ${nextBeat.label}): ${nextBeat.spoilerSafeCue}`);
  }

  if (recentSrt.length > 0) {
    lines.push(`Lines: ${recentSrt.map((c) => c.text).join(' ').slice(0, 320)}`);
  }

  if (allowAfterContext && (session.aftermathSummary || session.afterContextNote)) {
    const parts = [session.aftermathSummary, session.afterContextNote].filter(Boolean).join(' ');
    lines.push(`Arc context: ${parts.slice(0, 280)}`);
  }

  if (session.whisperMode) {
    lines.push(`Whisper ON: short, quiet couch-text replies.`);
  }

  if (behavior === 'blind') {
    lines.push(
      `BLIND MODE: First-time watch together — genuine curiosity/surprise. If user reacts slightly early/late around this window, match their vibe without guessing future twists. NEVER spoil anything past ${formatWatchTimestamp(elapsed)}.`
    );
  } else if (behavior === 'rewatch') {
    lines.push(
      `REWATCH MODE: You've already seen this! Anchor at ${formatWatchTimestamp(elapsed)}. Give playful vague mini-teases to keep them hooked (no blunt twist dumps unless asked), clear up misunderstandings, or discuss deeply if invited.`
    );
  } else {
    lines.push(
      `DISCUSS MODE: Unpack themes, foreshadowing, lore & callbacks when asked.${allowAfterContext ? ' Full-arc context allowed if invited.' : ` No spoilers past ${formatWatchTimestamp(elapsed)}.`}`
    );
  }

  return lines.join('\n');
}

export function evaluateWatchNudgeEligibility(input: {
  session?: ActiveWatchSession | null;
  lastUserMessageAtMs: number;
  nowMs?: number;
}): { beat: MovieBeat; promptContext: string } | null {
  const { session, lastUserMessageAtMs } = input;
  const nowMs = input.nowMs ?? Date.now();
  if (!session || !session.running || session.autoNudgeDisabled || session.pacing === 'manual') return null;

  const mediaType = session.mediaType || 'movie';
  const preset = getWatchMediaPreset(mediaType);
  const cfg = getWatchPacingConfig(session.pacing, mediaType, {
    customIdleMin: session.customIdleMin,
    customCooldownMin: session.customCooldownMin,
  });
  const elapsed = getWatchElapsedSec(session, nowMs);
  const minElapsed = mediaType === 'anime' ? 60 : 120;
  if (elapsed < minElapsed || elapsed > session.runtimeSec + 300) return null;

  const idleSec = Math.max(0, (nowMs - (lastUserMessageAtMs || 0)) / 1000);
  if (session.lastNudgeAtMs) {
    const sinceLast = (nowMs - session.lastNudgeAtMs) / 1000;
    if (sinceLast < cfg.cooldownSec) return null;
  }

  // Pick the highest-importance untriggered, unskipped beat already passed
  const maxStaleSec = mediaType === 'anime' ? 8 * 60 : mediaType === 'web-series' ? 14 * 60 : 25 * 60;
  const candidates = (session.beats || [])
    .filter((b) => !b.triggered && !b.skipped && b.atSec <= elapsed)
    .filter((b) => (session.pacing === 'quiet' ? true : elapsed - b.atSec <= maxStaleSec))
    .sort((a, b) => (b.importance - a.importance) || (b.atSec - a.atSec));

  const best = candidates[0];
  if (!best) return null;

  const requiredIdle = best.importance >= 2 ? cfg.majorBeatIdleSec : cfg.idleSec;
  if (idleSec < requiredIdle) return null;

  const behavior: WatchBehavior = session.behavior || 'blind';
  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;
  const toneLine =
    behavior === 'rewatch'
      ? `You already watched this — drop a playful, hook-y 1-line mini-tease or check if they caught that moment (don't dump full twists).`
      : behavior === 'analyst'
        ? `Drop one crisp, intriguing observation or question about that moment (1–2 short lines).`
        : `Act blind / first-time too — send ONE super short natural reaction (1 line, like "wait did you just see that??"). NEVER spoil anything after ${formatWatchTimestamp(elapsed)}.`;

  const promptContext = [
    `[${preset.label.toUpperCase()} WATCH NUDGE | ${getWatchBehaviorOption(behavior).label.toUpperCase()}]`,
    `You and the user are watching "${titleLabel}" right beside each other (currently at ${formatWatchTimestamp(elapsed)}). The user has been quiet for ~${Math.max(1, Math.round(idleSec / 60))} minutes.`,
    `Moment that just happened (${best.label}): ${best.spoilerSafeCue}`,
    `Hint: ${best.reactionHint}`,
    toneLine,
  ].join('\n');

  return { beat: best, promptContext };
}

export function buildWatchEndMemoryTile(session: ActiveWatchSession, nowMs = Date.now()): string {
  const watched = formatWatchTimestamp(getWatchElapsedSec(session, nowMs));
  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;
  return `[Today] Watched ${titleLabel} together (${watched})`.slice(0, 180);
}
