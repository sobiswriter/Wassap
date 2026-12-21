import React from 'react';
import {
  Headphones,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { formatAudioDuration } from '../utils/audio';
import {
  cycleDiaryLoopMode,
  skipDiaryNext,
  skipDiaryPrev,
  stopDiaryPlayer,
  toggleDiaryPlayPause,
  toggleDiaryShuffle,
  useDiaryPlayer,
} from './diary/diaryAudioPlayer';

interface DiaryMiniPlayerProps {
  variant: 'inbox' | 'chat' | 'desktop';
  onOpenEntry: (chatId: string, entryId: string) => void;
}

const LOOP_TITLES = {
  all: 'Loop all entries',
  one: 'Repeat this entry',
  off: 'Loop off',
} as const;

export const DiaryMiniPlayer: React.FC<DiaryMiniPlayerProps> = ({ variant, onOpenEntry }) => {
  const player = useDiaryPlayer();
  if (!player.active || !player.track) return null;

  const { track, playing, loading, error, time, duration, loopMode, shuffle, queue, orderPos } = player;
  const total = duration || track.narration.durationSec || 0;
  const pct = total > 0 ? Math.min(100, Math.max(0, (time / total) * 100)) : 0;
  const hasMultiple = queue.length > 1;
  const LoopIcon = loopMode === 'one' ? Repeat1 : Repeat;

  const containerClass =
    variant === 'desktop'
      ? 'hidden md:flex fixed bottom-3 left-[76px] w-[386px] max-w-[calc(100vw-92px)] z-[1200] rounded-xl shadow-lg border app-border'
      : variant === 'chat'
        ? 'flex md:hidden relative w-full border-t border-b subtle-divider shrink-0 z-20'
        : 'flex md:hidden relative w-full border-t subtle-divider shrink-0 z-20';

  return (
    <div
      data-diary-mini-player={variant}
      role="region"
      aria-label="Diary Voice Book Player"
      className={`${containerClass} flex-col app-panel text-primary overflow-hidden select-none`}
    >
      {/* Hairline progress bar */}
      <div className="h-[2px] w-full bg-black/10 dark:bg-white/10 overflow-hidden" aria-hidden="true">
        <div
          className="h-full bg-[#00a884] transition-[width] duration-200 linear"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-center gap-1 px-2 py-1.5 min-h-[50px]">
        {/* Track button: jumps straight back to this entry inside Diary Studio */}
        <button
          type="button"
          onClick={() => onOpenEntry(track.chatId, track.entryId)}
          title="Open in Diary Studio"
          className="flex items-center gap-2 min-w-0 flex-1 text-left rounded-lg px-1 py-0.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
        >
          {track.personaAvatar ? (
            <img
              src={track.personaAvatar}
              alt=""
              className="hidden min-[360px]:block w-8 h-8 rounded-full object-cover shrink-0 border app-border"
            />
          ) : (
            <span className="hidden min-[360px]:flex w-8 h-8 rounded-full bg-[#00a884]/15 text-[#00a884] items-center justify-center shrink-0">
              <Headphones size={15} aria-hidden="true" />
            </span>
          )}
          <span className="min-w-0 flex-1 block">
            <span className="block text-[12.5px] font-semibold leading-tight truncate text-primary">
              {track.entryTitle}
            </span>
            <span className="block text-[11px] leading-tight truncate text-secondary tabular-nums">
              {error
                ? error
                : variant === 'desktop'
                  ? `${track.personaName} · ${formatAudioDuration(time)} / ${formatAudioDuration(total)}${hasMultiple ? ` · ${orderPos + 1}/${queue.length}` : ''}`
                  : `${formatAudioDuration(time)} / ${formatAudioDuration(total)}${hasMultiple ? ` · ${orderPos + 1}/${queue.length}` : ''}`}
            </span>
          </span>
        </button>

        {/* Playback controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          {hasMultiple && (
            <button
              type="button"
              onClick={toggleDiaryShuffle}
              aria-label="Shuffle diary entries"
              aria-pressed={shuffle}
              title={shuffle ? 'Shuffle on' : 'Shuffle off'}
              className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                shuffle
                  ? 'text-[#00a884] bg-[#00a884]/15'
                  : 'text-secondary hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <Shuffle size={14} aria-hidden="true" />
            </button>
          )}
          {hasMultiple && (
            <button
              type="button"
              onClick={() => void skipDiaryPrev()}
              aria-label="Previous diary entry"
              title="Previous entry"
              className="w-7 h-7 flex items-center justify-center rounded-full text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <SkipBack size={15} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={toggleDiaryPlayPause}
            aria-label={playing ? 'Pause diary' : 'Play diary'}
            disabled={loading}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-[#00a884] hover:bg-[#008069] text-white shadow-sm transition-transform active:scale-95 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : playing ? (
              <Pause size={15} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={15} fill="currentColor" className="ml-0.5" aria-hidden="true" />
            )}
          </button>
          {hasMultiple && (
            <button
              type="button"
              onClick={() => void skipDiaryNext(false)}
              aria-label="Next diary entry"
              title="Next entry"
              className="w-7 h-7 flex items-center justify-center rounded-full text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <SkipForward size={15} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={cycleDiaryLoopMode}
            aria-label={LOOP_TITLES[loopMode]}
            aria-pressed={loopMode !== 'off'}
            title={LOOP_TITLES[loopMode]}
            className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors cursor-pointer ${
              loopMode !== 'off'
                ? 'text-[#00a884] bg-[#00a884]/15'
                : 'text-secondary hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            <LoopIcon size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={stopDiaryPlayer}
            aria-label="Stop diary playback"
            title="Stop & close"
            className="w-7 h-7 flex items-center justify-center rounded-full text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
