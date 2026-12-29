import React, { useRef, useState } from 'react';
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
} from 'lucide-react';
import type { ActiveWatchSession, AppSettings, Chat, SrtCue, WatchPacing } from '../types';
import {
  WATCH_PACING_OPTIONS,
  buildFallbackMovieBeatSheet,
  createWatchSession,
  formatWatchTimestamp,
  getWatchElapsedSec,
  parseSrtSubtitles,
  parseWatchTimestamp,
  seekWatchSession,
} from '../utils/movieWatch';
import { generateMovieBeatSheet } from '../services/geminiService';

interface MovieWatchSetupModalProps {
  chat: Chat;
  settings: AppSettings;
  existingSession?: ActiveWatchSession;
  onClose: () => void;
  onStart: (session: ActiveWatchSession) => void;
  onUpdate: (session: ActiveWatchSession) => void;
  onEnd: (session: ActiveWatchSession) => void;
}

export const MovieWatchSetupModal: React.FC<MovieWatchSetupModalProps> = ({
  chat,
  settings,
  existingSession,
  onClose,
  onStart,
  onUpdate,
  onEnd,
}) => {
  const [title, setTitle] = useState(existingSession?.title || '');
  const [episode, setEpisode] = useState(existingSession?.episode || '');
  const [startStamp, setStartStamp] = useState(
    existingSession ? formatWatchTimestamp(getWatchElapsedSec(existingSession)) : '00:00'
  );
  const [pacing, setPacing] = useState<WatchPacing>(existingSession?.pacing || 'normal');
  const [whisperMode, setWhisperMode] = useState<boolean>(existingSession?.whisperMode ?? true);
  const [useSearchGrounding, setUseSearchGrounding] = useState<boolean>(true);
  const [srtCues, setSrtCues] = useState<SrtCue[]>(existingSession?.srtCues || []);
  const [srtName, setSrtName] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const srtRef = useRef<HTMLInputElement>(null);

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

  const handleStart = async (quickPresetOnly: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Enter a movie or show title first.');
      return;
    }
    setErrorMsg('');
    const startSec = parseWatchTimestamp(startStamp);

    if (quickPresetOnly) {
      const sheet = buildFallbackMovieBeatSheet(cleanTitle);
      onStart(
        createWatchSession({
          title: cleanTitle,
          episode,
          startSec,
          pacing,
          whisperMode,
          beatSheet: sheet,
          srtCues,
        })
      );
      onClose();
      return;
    }

    setStarting(true);
    try {
      const res = await generateMovieBeatSheet({
        title: cleanTitle,
        episode: episode.trim() || undefined,
        language: chat.language,
        useSearchGrounding,
        settings,
      });
      onStart(
        createWatchSession({
          title: cleanTitle,
          episode,
          startSec,
          pacing,
          whisperMode,
          beatSheet: res.beatSheet,
          srtCues,
        })
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start watch mode. Try Quick.');
    } finally {
      setStarting(false);
    }
  };

  const handleSaveEdit = () => {
    if (!existingSession) return;
    const seekSec = parseWatchTimestamp(startStamp);
    const updated = seekWatchSession(
      {
        ...existingSession,
        title: title.trim() || existingSession.title,
        episode: episode.trim() || undefined,
        pacing,
        whisperMode,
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
      <div className="w-full max-w-[500px] max-h-[92dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
              <Film size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-primary truncate">
                {existingSession ? 'Manage Movie Watch' : `Movie Watch · ${chat.name}`}
              </h2>
              <p className="text-[11px] text-secondary truncate">
                Spoiler-free timer sync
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
          {/* Title & Episode */}
          <div className="space-y-2">
            <div>
              <label htmlFor="watch-title" className="block text-[12px] font-medium text-secondary mb-1">
                Movie or show title
              </label>
              <input
                id="watch-title"
                type="text"
                maxLength={90}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Interstellar, Dune, Severance..."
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
                  onChange={(e) => setEpisode(e.target.value)}
                  placeholder="e.g. S1E4"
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
          </div>

          {/* Reaction Pacing */}
          <div>
            <label className="block text-[12px] font-medium text-secondary mb-1.5">
              Auto-text pacing when you&apos;re quiet
            </label>
            <div className="grid grid-cols-2 gap-2">
              {WATCH_PACING_OPTIONS.map((opt) => {
                const active = opt.id === pacing;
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
                    <div className="text-[12px] font-semibold text-primary">{opt.label}</div>
                    <div className="text-[10px] text-secondary leading-snug mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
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
                Keeps reactions short & quiet so she never blasts audio over scenes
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

          {/* Search Grounding toggle */}
          {!existingSession && (
            <button
              type="button"
              onClick={() => setUseSearchGrounding((v) => !v)}
              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border app-border text-left cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
                  <Globe size={14} className="text-[#00a884] shrink-0" />
                  Google Search beat sheet
                </div>
                <p className="text-[10px] text-secondary mt-0.5">
                  Runs once at start to map real scene timestamps & runtime
                </p>
              </div>
              <span
                aria-hidden="true"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  useSearchGrounding ? 'bg-[#00a884] justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow" />
              </span>
            </button>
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
                className="px-3.5 py-2.5 rounded-xl border border-red-500/40 text-red-500 text-[13px] font-medium cursor-pointer shrink-0"
              >
                End watch
              </button>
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
                    <Loader2 size={15} className="animate-spin" /> Mapping scenes...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} /> Start Watch Mode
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
