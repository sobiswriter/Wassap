import type { ActiveWatchSession, MovieBeat, SrtCue, WatchPacing } from '../types';

export interface WatchPacingConfig {
  id: WatchPacing;
  label: string;
  desc: string;
  idleSec: number;
  majorBeatIdleSec: number;
  cooldownSec: number;
}

export const WATCH_PACING_OPTIONS: WatchPacingConfig[] = [
  { id: 'manual', label: 'Manual', desc: 'Only replies when you text or snap', idleSec: Infinity, majorBeatIdleSec: Infinity, cooldownSec: Infinity },
  { id: 'quiet', label: 'Quiet', desc: '1–2 big nudges across a movie', idleSec: 35 * 60, majorBeatIdleSec: 15 * 60, cooldownSec: 28 * 60 },
  { id: 'normal', label: 'Normal', desc: '3–4 natural reactions if quiet', idleSec: 20 * 60, majorBeatIdleSec: 10 * 60, cooldownSec: 15 * 60 },
  { id: 'chatty', label: 'Chatty', desc: 'Lively watch-along pings on turns', idleSec: 12 * 60, majorBeatIdleSec: 5 * 60, cooldownSec: 8 * 60 },
];

export const getWatchPacingConfig = (pacing: WatchPacing): WatchPacingConfig =>
  WATCH_PACING_OPTIONS.find((p) => p.id === pacing) || WATCH_PACING_OPTIONS[2];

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

export function buildFallbackMovieBeatSheet(title: string, runtimeMin = 120): { runtimeSec: number; beats: MovieBeat[]; grounded: boolean } {
  const safeMin = Math.max(20, Math.min(300, Math.round(runtimeMin)));
  const runtimeSec = safeMin * 60;
  const cleanTitle = title.trim().slice(0, 80) || 'this movie';
  const at = (pct: number) => Math.round(runtimeSec * pct);
  return {
    runtimeSec,
    grounded: false,
    beats: [
      { id: 'b1', atSec: at(0.08), label: 'Opening vibe', mood: 'curious', spoilerSafeCue: `Early setup of ${cleanTitle} is underway.`, reactionHint: 'Comment softly on the opening tone or visuals.', importance: 1 },
      { id: 'b2', atSec: at(0.24), label: 'First hook', mood: 'intrigued', spoilerSafeCue: 'The main conflict or premise has kicked in.', reactionHint: 'React naturally to how the plot just started moving.', importance: 2 },
      { id: 'b3', atSec: at(0.48), label: 'Midpoint turn', mood: 'surprised', spoilerSafeCue: `Around halfway through ${cleanTitle} — stakes just shifted.`, reactionHint: 'Ask casually if they caught how the tone just changed.', importance: 3 },
      { id: 'b4', atSec: at(0.72), label: 'Tension builds', mood: 'nervous', spoilerSafeCue: 'Heading into the tense final stretch.', reactionHint: 'Whisper a nervous or hyped reaction without guessing spoilers.', importance: 2 },
      { id: 'b5', atSec: at(0.88), label: 'Big climax', mood: 'gasped', spoilerSafeCue: 'Major climax sequence happening around now.', reactionHint: 'React with genuine excitement or disbelief right beside them.', importance: 3 },
      { id: 'b6', atSec: at(0.97), label: 'Ending credits', mood: 'smiling', spoilerSafeCue: `${cleanTitle} is wrapping up.`, reactionHint: 'Offer a warm debrief thought once credits hit.', importance: 2 },
    ],
  };
}

export function parseMovieBeatSheetJson(
  rawText: string,
  fallback: { runtimeSec: number; beats: MovieBeat[]; grounded: boolean },
  grounded = false
): { runtimeSec: number; beats: MovieBeat[]; grounded: boolean } {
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
    const runtimeSec = Number.isFinite(rawRuntime) && rawRuntime >= 600 && rawRuntime <= 18000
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
        const imp = Number(b?.importance);
        const importance: 1 | 2 | 3 = imp >= 3 ? 3 : imp === 2 ? 2 : 1;
        return {
          id: `beat_${i}_${atSec}`,
          atSec,
          label,
          mood: clean(b?.mood, 24) || 'watching closely',
          spoilerSafeCue: cue,
          reactionHint: clean(b?.reactionHint, 160) || 'React warmly as if watching together.',
          importance,
        } satisfies MovieBeat;
      })
      .filter((b: MovieBeat | null): b is MovieBeat => Boolean(b))
      .sort((a: MovieBeat, b: MovieBeat) => a.atSec - b.atSec)
      .slice(0, 14);
    if (beats.length < 2) return fallback;
    return { runtimeSec, beats, grounded };
  } catch {
    return fallback;
  }
}

export function createWatchSession(input: {
  title: string;
  episode?: string;
  startSec?: number;
  pacing: WatchPacing;
  whisperMode: boolean;
  beatSheet?: { runtimeSec: number; beats: MovieBeat[]; grounded: boolean };
  srtCues?: SrtCue[];
}): ActiveWatchSession {
  const nowMs = Date.now();
  const sheet = input.beatSheet || buildFallbackMovieBeatSheet(input.title);
  const startSec = Math.max(0, Math.min(sheet.runtimeSec, Math.floor(input.startSec || 0)));
  // Any beat already far behind the chosen resume timestamp starts marked triggered so we don't spam immediately.
  const beats = sheet.beats.map((b) => ({
    ...b,
    triggered: b.atSec < startSec - 60 ? true : false,
  }));
  return {
    id: `watch_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: input.title.trim().slice(0, 90),
    episode: input.episode?.trim().slice(0, 50) || undefined,
    startedAt: new Date(nowMs).toISOString(),
    baseElapsedSec: startSec,
    running: true,
    lastResumedAtMs: nowMs,
    runtimeSec: sheet.runtimeSec,
    pacing: input.pacing,
    whisperMode: input.whisperMode,
    grounded: Boolean(sheet.grounded),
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
  const elapsed = getWatchElapsedSec(session, nowMs);
  const unlocked = getUnlockedBeats(session.beats, elapsed);
  const latestBeat = unlocked[unlocked.length - 1];
  const recentSrt = getRecentSrtWindow(session.srtCues, elapsed, 45);
  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;

  const lines: string[] = [
    `[MOVIE WATCH MODE — SHARED VIEWING]`,
    `Watching together: ${titleLabel} | Timestamp: ${formatWatchTimestamp(elapsed)} / ${formatWatchTimestamp(session.runtimeSec)} (${session.running ? 'playing' : 'paused'})`,
  ];
  if (latestBeat) {
    lines.push(`Current unlocked moment (${formatWatchTimestamp(latestBeat.atSec)} — ${latestBeat.label}): ${latestBeat.spoilerSafeCue}`);
  }
  if (recentSrt.length > 0) {
    lines.push(`Recent dialogue (last ~45s): ${recentSrt.map((c) => c.text).join(' ')}`);
  }
  if (session.whisperMode) {
    lines.push(`Whisper mode ON: keep replies short, quiet, cozy, like whispering on the couch.`);
  }
  lines.push(
    `CRITICAL SPOILER-FREE RULE: NEVER reveal, hint at, or reference anything occurring AFTER ${formatWatchTimestamp(elapsed)}. React naturally as if sitting right beside the user watching in real time.`
  );
  return lines.join('\n');
}

export function evaluateWatchNudgeEligibility(input: {
  session?: ActiveWatchSession | null;
  lastUserMessageAtMs: number;
  nowMs?: number;
}): { beat: MovieBeat; promptContext: string } | null {
  const { session, lastUserMessageAtMs } = input;
  const nowMs = input.nowMs ?? Date.now();
  if (!session || !session.running || session.pacing === 'manual') return null;

  const cfg = getWatchPacingConfig(session.pacing);
  const elapsed = getWatchElapsedSec(session, nowMs);
  if (elapsed < 120 || elapsed > session.runtimeSec + 300) return null;

  const idleSec = Math.max(0, (nowMs - (lastUserMessageAtMs || 0)) / 1000);
  if (session.lastNudgeAtMs) {
    const sinceLast = (nowMs - session.lastNudgeAtMs) / 1000;
    if (sinceLast < cfg.cooldownSec) return null;
  }

  // Pick the highest-importance untriggered beat already passed
  const candidates = (session.beats || [])
    .filter((b) => !b.triggered && b.atSec <= elapsed)
    .filter((b) => (session.pacing === 'quiet' ? true : elapsed - b.atSec <= 25 * 60))
    .sort((a, b) => (b.importance - a.importance) || (b.atSec - a.atSec));

  const best = candidates[0];
  if (!best) return null;

  const requiredIdle = best.importance >= 2 ? cfg.majorBeatIdleSec : cfg.idleSec;
  if (idleSec < requiredIdle) return null;

  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;
  const promptContext = [
    `[MOVIE WATCH NUDGE]`,
    `You and the user are watching "${titleLabel}" right beside each other (currently at ${formatWatchTimestamp(elapsed)}). The user has been quietly absorbed in the movie for ~${Math.max(1, Math.round(idleSec / 60))} minutes.`,
    `Moment that just happened (${best.label}): ${best.spoilerSafeCue}`,
    `Hint: ${best.reactionHint}`,
    `Send ONE super short, natural spontaneous nudge (1 line, WhatsApp-style, like "wait did you just see that??" or "okay no way..."). NEVER spoil anything after ${formatWatchTimestamp(elapsed)}.`,
  ].join('\n');

  return { beat: best, promptContext };
}

export function buildWatchEndMemoryTile(session: ActiveWatchSession, nowMs = Date.now()): string {
  const watched = formatWatchTimestamp(getWatchElapsedSec(session, nowMs));
  const titleLabel = session.episode ? `${session.title} (${session.episode})` : session.title;
  return `[Today] Watched ${titleLabel} together (${watched})`.slice(0, 180);
}
