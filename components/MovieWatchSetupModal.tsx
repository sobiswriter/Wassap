import React, { useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import {
  X,
  Film,
  Sparkles,
  Loader2,
  Globe,
  VolumeX,
  Zap,
  Upload,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  Database,
  RefreshCw,
  Plus,
  SkipForward,
  Trash2,
} from 'lucide-react';
import type {
  ActiveWatchSession,
  AppSettings,
  Chat,
  MovieBeat,
  SrtCue,
  WatchBehavior,
  WatchMediaType,
  WatchPacing,
} from '../types';
import {
  WATCH_BEHAVIOR_OPTIONS,
  WATCH_MEDIA_PRESETS,
  WATCH_PACING_OPTIONS,
  buildFallbackMovieBeatSheet,
  buildWatchCacheKey,
  clearWatchCache,
  createWatchSession,
  formatWatchTimestamp,
  getWatchElapsedSec,
  getWatchMediaPreset,
  getWatchPacingConfig,
  listWatchCacheStats,
  parseSrtSubtitles,
  parseWatchTimestamp,
  readWatchCache,
  seekWatchSession,
  stackBeatRanges,
} from '../utils/movieWatch';
import { generateMovieBeatSheet } from '../services/geminiService';

export interface WatchNextEpisodeDraft {
  title: string;
  episode: string;
  mediaType?: WatchMediaType;
  behavior?: WatchBehavior;
  pacing: WatchPacing;
  whisperMode: boolean;
  runtimeMin: number;
  customIdleMin?: number;
  customCooldownMin?: number;
  priorContextNote: string;
}

interface MovieWatchSetupModalProps {
  chat: Chat;
  settings: AppSettings;
  existingSession?: ActiveWatchSession;
  nextEpisodeDraft?: WatchNextEpisodeDraft;
  onClose: () => void;
  onStart: (session: ActiveWatchSession) => void;
  onUpdate: (session: ActiveWatchSession) => void;
  onEnd: (session: ActiveWatchSession) => void;
  onNextEpisode?: (prevSession: ActiveWatchSession) => void;
}

function fmtMin(sec: number): string {
  if (!Number.isFinite(sec)) return 'Off';
  const m = sec / 60;
  return Number.isInteger(m) ? `${m}m` : `${m.toFixed(1)}m`;
}

export const MovieWatchSetupModal: React.FC<MovieWatchSetupModalProps> = ({
  chat,
  settings,
  existingSession,
  nextEpisodeDraft,
  onClose,
  onStart,
  onUpdate,
  onEnd,
  onNextEpisode,
}) => {
  useBackHandler(true, onClose);
  const initialMedia: WatchMediaType = existingSession?.mediaType || nextEpisodeDraft?.mediaType || 'movie';
  const initialPreset = getWatchMediaPreset(initialMedia);

  const [mediaType, setMediaType] = useState<WatchMediaType>(initialMedia);
  const [title, setTitle] = useState(existingSession?.title || nextEpisodeDraft?.title || '');
  const [episode, setEpisode] = useState(existingSession?.episode || nextEpisodeDraft?.episode || '');
  const [runtimeMin, setRuntimeMin] = useState<string>(
    String(
      existingSession
        ? Math.max(5, Math.round(existingSession.runtimeSec / 60))
        : (nextEpisodeDraft?.runtimeMin || initialPreset.defaultRuntimeMin)
    )
  );
  const [startStamp, setStartStamp] = useState(
    existingSession ? formatWatchTimestamp(getWatchElapsedSec(existingSession)) : '00:00'
  );
  const [behavior, setBehavior] = useState<WatchBehavior>(
    existingSession?.behavior || nextEpisodeDraft?.behavior || 'blind'
  );
  const [pacing, setPacing] = useState<WatchPacing>(
    existingSession?.pacing || nextEpisodeDraft?.pacing || 'normal'
  );
  const [autoNudgeDisabled, setAutoNudgeDisabled] = useState<boolean>(
    Boolean(existingSession?.autoNudgeDisabled)
  );
  const [customIdleMin, setCustomIdleMin] = useState<string>(
    existingSession?.customIdleMin
      ? String(existingSession.customIdleMin)
      : (nextEpisodeDraft?.customIdleMin ? String(nextEpisodeDraft.customIdleMin) : '')
  );
  const [customCooldownMin, setCustomCooldownMin] = useState<string>(
    existingSession?.customCooldownMin
      ? String(existingSession.customCooldownMin)
      : (nextEpisodeDraft?.customCooldownMin ? String(nextEpisodeDraft.customCooldownMin) : '')
  );
  const [whisperMode, setWhisperMode] = useState<boolean>(
    existingSession?.whisperMode ?? nextEpisodeDraft?.whisperMode ?? true
  );
  const [includePriorContext, setIncludePriorContext] = useState<boolean>(
    existingSession?.includePriorContext ?? (nextEpisodeDraft ? true : initialPreset.defaultIncludePrior)
  );
  const [priorContextNote, setPriorContextNote] = useState<string>(
    existingSession?.priorContextNote || nextEpisodeDraft?.priorContextNote || ''
  );
  const [includeAfterContext, setIncludeAfterContext] = useState<boolean>(
    existingSession?.includeAfterContext ?? (nextEpisodeDraft?.behavior === 'rewatch')
  );
  const [afterContextNote, setAfterContextNote] = useState<string>(
    existingSession?.afterContextNote || ''
  );
  // Default to cheap parametric knowledge (~₹0.05) — opt in to single upfront Web Search (~₹1–3) for brand-new/obscure titles!
  const [useSearchGrounding, setUseSearchGrounding] = useState<boolean>(false);
  const [forceRefreshCache, setForceRefreshCache] = useState<boolean>(false);
  const [cacheRevision, setCacheRevision] = useState(0);
  const [showTimersPanel, setShowTimersPanel] = useState<boolean>(Boolean(existingSession));
  const [editedBeats, setEditedBeats] = useState<MovieBeat[]>(existingSession?.beats || []);
  const [newBeatTime, setNewBeatTime] = useState('05:00');
  const [newBeatLabel, setNewBeatLabel] = useState('');
  const [newBeatCue, setNewBeatCue] = useState('');

  const [srtCues, setSrtCues] = useState<SrtCue[]>(existingSession?.srtCues || []);
  const [srtName, setSrtName] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const srtRef = useRef<HTMLInputElement>(null);

  const preset = getWatchMediaPreset(mediaType);

  const cacheStats = useMemo(() => listWatchCacheStats(), [cacheRevision, existingSession]);

  const cacheHit = useMemo(() => {
    if (existingSession || !title.trim()) return null;
    const key = buildWatchCacheKey({ title, episode, mediaType });
    return readWatchCache(key);
  }, [existingSession, title, episode, mediaType, forceRefreshCache, cacheRevision]);

  const handlePickMediaType = (next: WatchMediaType) => {
    setMediaType(next);
    if (!existingSession) {
      const nextPreset = getWatchMediaPreset(next);
      setRuntimeMin(String(nextPreset.defaultRuntimeMin));
      setIncludePriorContext(nextPreset.defaultIncludePrior);
    }
  };

  const handlePickBehavior = (next: WatchBehavior) => {
    setBehavior(next);
    if (next === 'blind') {
      setIncludeAfterContext(false);
    } else if (next === 'rewatch') {
      setIncludeAfterContext(true);
    }
  };

  const handleSrtPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseSrtSubtitles(text);
      if (parsed.length === 0) {
        setErrorMsg('No valid subtitle lines found in that .srt file.');
        return;
      }
      setSrtCues(parsed);
      setSrtName(file.name);
      setErrorMsg('');
    } catch {
      setErrorMsg('Could not read that subtitle file.');
    }
  };

  const parsedRuntimeMin = (() => {
    const n = Number(runtimeMin);
    return Number.isFinite(n) && n >= 5 && n <= 360 ? Math.round(n) : preset.defaultRuntimeMin;
  })();

  const parsedIdleOverride = (() => {
    const n = Number(customIdleMin);
    return Number.isFinite(n) && n >= 0.5 && n <= 180 ? n : undefined;
  })();

  const parsedCooldownOverride = (() => {
    const n = Number(customCooldownMin);
    return Number.isFinite(n) && n >= 0.5 && n <= 180 ? n : undefined;
  })();

  const handleStart = async (quickPresetOnly: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Enter a movie, anime, or show title first.');
      return;
    }
    setErrorMsg('');
    const startSec = parseWatchTimestamp(startStamp);

    const commonInput = {
      title: cleanTitle,
      episode,
      mediaType,
      behavior,
      startSec,
      runtimeMin: parsedRuntimeMin,
      pacing,
      autoNudgeDisabled,
      customIdleMin: parsedIdleOverride,
      customCooldownMin: parsedCooldownOverride,
      whisperMode,
      includePriorContext,
      priorContextNote,
      includeAfterContext: behavior === 'blind' ? false : includeAfterContext,
      afterContextNote,
      srtCues,
    };

    if (quickPresetOnly) {
      const sheet = buildFallbackMovieBeatSheet(cleanTitle, parsedRuntimeMin, mediaType);
      onStart(createWatchSession({ ...commonInput, beatSheet: sheet }));
      onClose();
      return;
    }

    setStarting(true);
    try {
      const res = await generateMovieBeatSheet({
        title: cleanTitle,
        episode: episode.trim() || undefined,
        mediaType,
        targetRuntimeMin: parsedRuntimeMin,
        language: chat.language,
        useSearchGrounding,
        forceRefresh: forceRefreshCache,
        settings,
      });
      onStart(createWatchSession({ ...commonInput, beatSheet: res.beatSheet }));
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start watch mode. Try Quick.');
    } finally {
      setStarting(false);
    }
  };

  const handleAddCustomBeat = () => {
    const cleanLabel = newBeatLabel.trim().slice(0, 48);
    const cleanCue = newBeatCue.trim().slice(0, 180);
    if (!cleanLabel || !cleanCue) return;
    const runtimeSec = parsedRuntimeMin * 60;
    const atSec = Math.max(0, Math.min(runtimeSec, parseWatchTimestamp(newBeatTime)));
    const nextBeat: MovieBeat = {
      id: `custom_${Date.now().toString(36)}`,
      atSec,
      label: cleanLabel,
      mood: 'watching closely',
      spoilerSafeCue: cleanCue,
      reactionHint: 'React warmly right at this moment.',
      importance: 2,
    };
    setEditedBeats((prev) => stackBeatRanges([...prev, nextBeat], runtimeSec));
    setNewBeatLabel('');
    setNewBeatCue('');
  };

  const handleSaveEdit = () => {
    if (!existingSession) return;
    const seekSec = parseWatchTimestamp(startStamp);
    const runtimeSec = parsedRuntimeMin * 60;
    const nextBeats = stackBeatRanges(editedBeats, runtimeSec);
    const updated = seekWatchSession(
      {
        ...existingSession,
        title: title.trim() || existingSession.title,
        episode: episode.trim() || undefined,
        mediaType,
        behavior,
        runtimeSec,
        pacing,
        autoNudgeDisabled,
        customIdleMin: parsedIdleOverride,
        customCooldownMin: parsedCooldownOverride,
        whisperMode,
        includePriorContext,
        priorContextNote: priorContextNote.trim().slice(0, 320) || undefined,
        includeAfterContext: behavior === 'blind' ? false : includeAfterContext,
        afterContextNote: afterContextNote.trim().slice(0, 320) || undefined,
        beats: nextBeats,
        srtCues: srtCues.length > 0 ? srtCues : undefined,
      },
      seekSec
    );
    onUpdate(updated);
    onClose();
  };

  return (
    <div
      data-modal="movie-watch-setup"
      className="fixed inset-0 z-[4500] flex items-end md:items-center justify-center bg-black/65 backdrop-blur-[2px] p-0 md:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !starting) onClose();
      }}
    >
      <div className="w-full max-w-[520px] max-h-[92dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
              <Film size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-primary truncate">
                {existingSession ? 'Manage Watch Session' : `Watch Together · ${chat.name}`}
              </h2>
              <p className="text-[11px] text-secondary truncate">
                Cached single search · time-stacked context
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={starting}
            aria-label="Close Movie Watch setup"
            className="w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {/* Media Type Presets */}
          <div>
            <label className="block text-[11px] font-medium text-secondary mb-1.5">
              What are you watching?
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {WATCH_MEDIA_PRESETS.map((m) => {
                const active = m.id === mediaType;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handlePickMediaType(m.id)}
                    className={`px-2 py-2 rounded-xl border text-center transition-all cursor-pointer min-w-0 ${
                      active
                        ? 'border-purple-400 bg-purple-500/15 text-primary font-semibold ring-1 ring-purple-400/40'
                        : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="text-[11px] leading-tight truncate">{m.shortLabel}</div>
                    <div className="text-[10px] text-secondary tabular-nums mt-0.5">{m.defaultRuntimeMin}m</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Title, Episode, Timestamp */}
          <div className="space-y-2">
            <div>
              <label htmlFor="watch-title" className="block text-[12px] font-medium text-secondary mb-1">
                {preset.label} title
              </label>
              <input
                id="watch-title"
                type="text"
                maxLength={90}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setForceRefreshCache(false);
                }}
                placeholder={preset.placeholderTitle}
                className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[14px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="watch-episode" className="block text-[11px] font-medium text-secondary mb-1">
                  Season / Ep <span className="opacity-70">(optional)</span>
                </label>
                <input
                  id="watch-episode"
                  type="text"
                  maxLength={50}
                  value={episode}
                  onChange={(e) => {
                    setEpisode(e.target.value);
                    setForceRefreshCache(false);
                  }}
                  placeholder={preset.placeholderEpisode}
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary outline-none focus:border-[#00a884]"
                />
              </div>
              <div>
                <label htmlFor="watch-start" className="block text-[11px] font-medium text-secondary mb-1">
                  Timestamp
                </label>
                <div className="relative">
                  <Clock size={13} className="text-secondary absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="watch-start"
                    type="text"
                    maxLength={10}
                    value={startStamp}
                    onChange={(e) => setStartStamp(e.target.value)}
                    placeholder="00:00"
                    className="w-full pl-8 pr-2.5 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary tabular-nums outline-none focus:border-[#00a884]"
                  />
                </div>
              </div>
            </div>

            {/* Cache status banner */}
            {cacheHit && !forceRefreshCache && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#00a884]/10 border border-[#00a884]/30 text-[11px]">
                <span className="flex items-center gap-1.5 text-[#0f6b36] dark:text-[#6ee7a0] min-w-0 truncate">
                  <Database size={13} className="shrink-0" />
                  <span className="truncate">Cached ({cacheHit.beats.length} windows · 0 search calls)</span>
                </span>
                <button
                  type="button"
                  onClick={() => setForceRefreshCache(true)}
                  className="inline-flex items-center gap-1 text-primary font-medium hover:underline shrink-0 cursor-pointer"
                >
                  <RefreshCw size={11} /> Refresh
                </button>
              </div>
            )}
            {existingSession?.fromCache && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#00a884]/10 border border-[#00a884]/25 text-[11px] text-[#0f6b36] dark:text-[#6ee7a0]">
                <Database size={12} className="shrink-0" />
                <span>Loaded from temporary watch cache — ₹0 search cost during playback</span>
              </div>
            )}
            {!existingSession && cacheStats.count > 0 && (
              <div className="flex items-center justify-between gap-2 px-2.5 text-[10px] text-secondary">
                <span>{cacheStats.count}/{cacheStats.maxEntries} episodes cached locally (14-day TTL)</span>
                <button
                  type="button"
                  onClick={() => {
                    clearWatchCache();
                    setCacheRevision((v) => v + 1);
                  }}
                  className="hover:text-red-400 underline cursor-pointer shrink-0"
                >
                  Clear cache
                </button>
              </div>
            )}
          </div>

          {/* Persona Behavior Mode */}
          <div>
            <label className="block text-[12px] font-medium text-secondary mb-1.5">
              How should {chat.name} watch with you?
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {WATCH_BEHAVIOR_OPTIONS.map((opt) => {
                const active = opt.id === behavior;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handlePickBehavior(opt.id)}
                    className={`px-2 py-2 rounded-xl border text-center transition-all cursor-pointer min-w-0 ${
                      active
                        ? 'border-[#00a884] bg-[#00a884]/12 ring-1 ring-[#00a884]/40 text-primary font-semibold'
                        : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="text-[11px] leading-tight truncate">{opt.shortLabel}</div>
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-secondary mt-1 leading-snug">
              {WATCH_BEHAVIOR_OPTIONS.find((b) => b.id === behavior)?.desc}
            </p>
          </div>

          {/* Before-hand & After-hand Context Toggles */}
          <div className="rounded-xl border app-border p-3 space-y-2.5">
            <div className="text-[12px] font-semibold text-primary">Story context memory</div>

            <div className="space-y-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={includePriorContext}
                onClick={() => setIncludePriorContext((v) => !v)}
                className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-primary">Before-hand context</div>
                  <div className="text-[10px] text-secondary leading-snug">
                    Include previous seasons, prequels &amp; earlier episodes (great for sequels/anime)
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                    includePriorContext ? 'bg-[#00a884] justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow" />
                </span>
              </button>
              {includePriorContext && (
                <input
                  type="text"
                  maxLength={320}
                  value={priorContextNote}
                  onChange={(e) => setPriorContextNote(e.target.value)}
                  placeholder="Optional custom recap note (e.g. Finished S1 yesterday)"
                  className="w-full px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t app-border">
              <button
                type="button"
                role="switch"
                disabled={behavior === 'blind'}
                aria-checked={behavior === 'blind' ? false : includeAfterContext}
                onClick={() => setIncludeAfterContext((v) => !v)}
                className={`w-full flex items-center justify-between gap-3 text-left ${
                  behavior === 'blind' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-primary">After-hand / full-arc context</div>
                  <div className="text-[10px] text-secondary leading-snug">
                    {behavior === 'blind'
                      ? 'Locked OFF in Blind mode so future spoilers never slip out'
                      : 'Allows playful mini-teases, clearing confusion & deep post-arc discussion'}
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                    behavior !== 'blind' && includeAfterContext
                      ? 'bg-purple-500 justify-end'
                      : 'bg-black/20 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow" />
                </span>
              </button>
              {behavior !== 'blind' && includeAfterContext && (
                <input
                  type="text"
                  maxLength={320}
                  value={afterContextNote}
                  onChange={(e) => setAfterContextNote(e.target.value)}
                  placeholder="Optional hint/discussion note (e.g. Tease without spoiling the ending)"
                  className="w-full px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-purple-400"
                />
              )}
            </div>
          </div>

          {/* Reaction Pacing */}
          <div>
            <label className="block text-[12px] font-medium text-secondary mb-1.5">
              Auto-text pacing ({preset.shortLabel} presets)
            </label>
            <div className="grid grid-cols-2 gap-2">
              {WATCH_PACING_OPTIONS.map((opt) => {
                const active = opt.id === pacing;
                const timing = getWatchPacingConfig(opt.id, mediaType);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPacing(opt.id)}
                    className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'border-[#00a884] bg-[#00a884]/12 ring-1 ring-[#00a884]/40'
                        : 'app-border hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[12px] font-semibold text-primary">{opt.label}</span>
                      {opt.id !== 'manual' && (
                        <span className="text-[10px] text-secondary tabular-nums">
                          {fmtMin(timing.majorBeatIdleSec)}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-secondary leading-snug mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Timers, Delays & Timestamps */}
          <div className="rounded-xl border app-border overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTimersPanel((v) => !v)}
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
            >
              <span className="text-[12px] font-semibold text-primary">
                Timers, delays &amp; timestamps
              </span>
              {showTimersPanel ? <ChevronUp size={15} className="text-secondary" /> : <ChevronDown size={15} className="text-secondary" />}
            </button>
            {showTimersPanel && (
              <div className="px-3 pb-3 pt-2 border-t app-border space-y-3 bg-black/[0.02] dark:bg-white/[0.02]">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoNudgeDisabled}
                  onClick={() => setAutoNudgeDisabled((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-primary">Skip auto-timers (delays off)</div>
                    <div className="text-[10px] text-secondary">Keep timestamp sync active without sending idle pings</div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                      autoNudgeDisabled ? 'bg-amber-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow" />
                  </span>
                </button>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="watch-runtime-min" className="block text-[10px] text-secondary mb-1">
                      Runtime (min)
                    </label>
                    <input
                      id="watch-runtime-min"
                      type="number"
                      min={5}
                      max={360}
                      value={runtimeMin}
                      onChange={(e) => setRuntimeMin(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary tabular-nums outline-none focus:border-[#00a884]"
                    />
                  </div>
                  <div>
                    <label htmlFor="watch-idle-min" className="block text-[10px] text-secondary mb-1">
                      Idle delay (m)
                    </label>
                    <input
                      id="watch-idle-min"
                      type="number"
                      min={0.5}
                      max={180}
                      step={0.5}
                      placeholder={fmtMin(getWatchPacingConfig(pacing, mediaType).idleSec)}
                      value={customIdleMin}
                      onChange={(e) => setCustomIdleMin(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary tabular-nums outline-none focus:border-[#00a884]"
                    />
                  </div>
                  <div>
                    <label htmlFor="watch-cooldown-min" className="block text-[10px] text-secondary mb-1">
                      Cooldown (m)
                    </label>
                    <input
                      id="watch-cooldown-min"
                      type="number"
                      min={0.5}
                      max={180}
                      step={0.5}
                      placeholder={fmtMin(getWatchPacingConfig(pacing, mediaType).cooldownSec)}
                      value={customCooldownMin}
                      onChange={(e) => setCustomCooldownMin(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary tabular-nums outline-none focus:border-[#00a884]"
                    />
                  </div>
                </div>

                {/* Stacked Timestamp Beats Editor (available once watch session exists) */}
                {existingSession && (
                  <div className="space-y-2 pt-2 border-t app-border">
                    <div className="text-[11px] font-medium text-secondary">
                      Stacked timestamp windows ({editedBeats.length})
                    </div>
                    <div className="space-y-1.5 max-h-[180px] overflow-y-auto pr-1">
                      {editedBeats.map((b) => (
                        <div
                          key={b.id}
                          className={`flex items-start gap-2 px-2 py-1.5 rounded-lg border app-border text-[11px] ${
                            b.skipped ? 'opacity-45' : ''
                          }`}
                        >
                          <span className="font-mono text-[10px] text-[#008069] dark:text-[#21c063] shrink-0 pt-0.5 tabular-nums">
                            {formatWatchTimestamp(b.atSec)}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-primary truncate">{b.label}</div>
                            <div className="text-[10px] text-secondary truncate">{b.spoilerSafeCue}</div>
                          </div>
                          <button
                            type="button"
                            title={b.skipped ? 'Unskip beat' : 'Skip beat timer'}
                            onClick={() =>
                              setEditedBeats((prev) =>
                                prev.map((item) => (item.id === b.id ? { ...item, skipped: !item.skipped } : item))
                              )
                            }
                            className="p-1 text-secondary hover:text-amber-500 shrink-0 cursor-pointer"
                          >
                            <SkipForward size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${b.label}`}
                            onClick={() => setEditedBeats((prev) => prev.filter((item) => item.id !== b.id))}
                            className="p-1 text-secondary hover:text-red-500 shrink-0 cursor-pointer"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-[72px_1fr] gap-1.5">
                      <input
                        type="text"
                        maxLength={8}
                        value={newBeatTime}
                        onChange={(e) => setNewBeatTime(e.target.value)}
                        placeholder="05:00"
                        className="px-2 py-1.5 rounded-lg border app-border bg-transparent text-[11px] text-primary tabular-nums outline-none"
                      />
                      <input
                        type="text"
                        maxLength={48}
                        value={newBeatLabel}
                        onChange={(e) => setNewBeatLabel(e.target.value)}
                        placeholder="Moment label"
                        className="px-2 py-1.5 rounded-lg border app-border bg-transparent text-[11px] text-primary outline-none"
                      />
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        maxLength={180}
                        value={newBeatCue}
                        onChange={(e) => setNewBeatCue(e.target.value)}
                        placeholder="What happens at this timestamp..."
                        className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border app-border bg-transparent text-[11px] text-primary outline-none"
                      />
                      <button
                        type="button"
                        disabled={!newBeatLabel.trim() || !newBeatCue.trim()}
                        onClick={handleAddCustomBeat}
                        className="px-2.5 py-1.5 rounded-lg bg-[#00a884] text-white text-[11px] font-medium disabled:opacity-40 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Plus size={12} /> Add
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Optional .srt subtitle import */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border app-border">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-primary flex items-center gap-1.5">
                {srtCues.length > 0 && <CheckCircle2 size={13} className="text-[#00a884] shrink-0" />}
                <span className="truncate">
                  {srtCues.length > 0 ? `${srtCues.length} subtitle lines loaded` : 'Optional .srt subtitles'}
                </span>
              </div>
              <p className="text-[10px] text-secondary truncate">
                {srtName || 'Last 45s of dialogue — zero spoilers'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => srtRef.current?.click()}
              className="px-2.5 py-1.5 rounded-lg border app-border text-[11px] font-medium text-primary flex items-center gap-1 shrink-0 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Upload size={12} /> {srtCues.length > 0 ? 'Replace' : 'Import'}
            </button>
            <input ref={srtRef} type="file" accept=".srt,text/plain" className="hidden" onChange={handleSrtPick} />
          </div>

          {/* Whisper toggle */}
          <button
            type="button"
            onClick={() => setWhisperMode((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border app-border text-left cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
                <VolumeX size={14} className="text-purple-400 shrink-0" />
                Whisper / text-only mode
              </div>
              <p className="text-[10px] text-secondary mt-0.5">
                Keeps reactions short &amp; quiet so she never blasts audio over scenes
              </p>
            </div>
            <span
              aria-hidden="true"
              className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                whisperMode ? 'bg-[#00a884] justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>

          {/* Cost-Smart Fetch Mode */}
          {!existingSession && (
            <div className="rounded-xl border app-border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-primary flex items-center gap-1.5">
                  <Globe size={14} className="text-[#00a884] shrink-0" />
                  Setup info source
                </span>
                <span className="text-[10px] font-semibold text-[#008069] dark:text-[#21c063] tabular-nums">
                  {cacheHit && !forceRefreshCache
                    ? 'Est. ₹0 (cached)'
                    : useSearchGrounding
                      ? 'Est. ₹1–3 once'
                      : 'Est. ~₹0.05'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setUseSearchGrounding(false)}
                  className={`px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                    !useSearchGrounding
                      ? 'border-[#00a884] bg-[#00a884]/12 text-primary font-semibold'
                      : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="text-[11px]">AI Knowledge</div>
                  <div className="text-[9.5px] font-normal text-secondary mt-0.5">Cheapest · popular titles</div>
                </button>
                <button
                  type="button"
                  onClick={() => setUseSearchGrounding(true)}
                  className={`px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                    useSearchGrounding
                      ? 'border-purple-400 bg-purple-500/12 text-primary font-semibold'
                      : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <div className="text-[11px]">Web Search Once</div>
                  <div className="text-[9.5px] font-normal text-secondary mt-0.5">Best for new/obscure eps</div>
                </button>
              </div>
              <p className="text-[10px] text-secondary leading-snug">
                Fetched once at start and cached locally — zero repeated searches during playback.
              </p>
            </div>
          )}

          {errorMsg && (
            <p className="text-[12px] text-amber-500 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t app-border flex items-center gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] bg-black/[0.02] dark:bg-white/[0.02]">
          {existingSession ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onEnd(existingSession);
                  onClose();
                }}
                className="px-3 py-2.5 rounded-xl border border-red-500/40 text-red-500 text-[12px] font-medium cursor-pointer shrink-0"
              >
                End
              </button>
              {onNextEpisode && (existingSession.mediaType === 'anime' || existingSession.mediaType === 'web-series') && (
                <button
                  type="button"
                  onClick={() => onNextEpisode(existingSession)}
                  className="px-3 py-2.5 rounded-xl border border-purple-400/50 bg-purple-500/12 text-purple-300 text-[12px] font-semibold cursor-pointer shrink-0"
                >
                  Next Ep
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveEdit}
                className="flex-1 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold cursor-pointer"
              >
                Save changes
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStart(true)}
                className="px-3 py-2.5 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Zap size={14} /> Quick
              </button>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStart(false)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
              >
                {starting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" /> Caching episode...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} /> {cacheHit && !forceRefreshCache ? 'Start (Cached)' : 'Start Watch Mode'}
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
