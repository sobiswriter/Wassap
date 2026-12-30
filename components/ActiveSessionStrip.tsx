import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Gamepad2,
  Plus,
  X,
  Check,
  Trash2,
  Clock,
  Globe,
  SlidersHorizontal,
  Wand2,
  Film,
  Play,
  Pause,
  Maximize2,
  SkipForward,
} from 'lucide-react';
import type { ActiveActivitySession, ActiveGameState, ActiveWatchSession } from '../types';
import {
  formatWatchTimestamp,
  getWatchBehaviorOption,
  getWatchElapsedSec,
  getWatchMediaPreset,
  seekWatchSession,
  skipNextWatchBeat,
  toggleWatchRunning,
} from '../utils/movieWatch';
import {
  addActivityChecklistItem,
  bumpGameRound,
  formatElapsedDuration,
  getActivityPreset,
  getGameDefinition,
  removeActivityChecklistItem,
  setActivityStage,
  toggleActivityChecklistItem,
} from '../utils/activityMode';

interface ActiveSessionStripProps {
  activity?: ActiveActivitySession;
  game?: ActiveGameState;
  watch?: ActiveWatchSession;
  onUpdateActivity: (session: ActiveActivitySession) => void;
  onEndActivity: (session: ActiveActivitySession) => void;
  onOpenActivitySetup: () => void;
  onUpdateGame: (game: ActiveGameState) => void;
  onEndGame: (game: ActiveGameState) => void;
  onOpenGamesPicker: () => void;
  onOpenCurator?: () => void;
  onUpdateWatch?: (session: ActiveWatchSession) => void;
  onEndWatch?: (session: ActiveWatchSession) => void;
  onOpenWatchSetup?: () => void;
  onOpenTheater?: () => void;
}

export const ActiveSessionStrip: React.FC<ActiveSessionStripProps> = ({
  activity,
  game,
  watch,
  onUpdateActivity,
  onEndActivity,
  onOpenActivitySetup,
  onUpdateGame,
  onEndGame,
  onOpenGamesPicker,
  onOpenCurator,
  onUpdateWatch,
  onEndWatch,
  onOpenWatchSetup,
  onOpenTheater,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [newItemText, setNewItemText] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmEndWatch, setConfirmEndWatch] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!activity && !watch) return;
    const ms = watch?.running ? 1000 : 30000;
    const id = window.setInterval(() => setNowMs(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [activity?.id, watch?.id, watch?.running]);

  if (!activity && !game && !watch) return null;

  const preset = activity ? getActivityPreset(activity.presetId) : null;
  const elapsed = activity ? formatElapsedDuration(activity.startedAt, nowMs) : '';
  const currentStage = activity
    ? activity.stages[activity.stageIndex] || activity.stages[0] || 'Active'
    : '';
  const doneCount = activity ? activity.checklist.filter((i) => i.done).length : 0;
  const gameDef = game ? getGameDefinition(game.gameType) : null;

  const handleAddChecklist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activity || !newItemText.trim()) return;
    onUpdateActivity(addActivityChecklistItem(activity, newItemText));
    setNewItemText('');
  };

  return (
    <div
      data-active-session-strip="true"
      className="relative z-20 shrink-0 app-header border-b app-border shadow-sm"
    >
      {/* Compact Activity Row */}
      {activity && preset && (
        <div className="px-2.5 sm:px-3.5 py-1.5 flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setExpanded((prev) => !prev);
              setConfirmEnd(false);
            }}
            aria-expanded={expanded}
            className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer group"
          >
            <span className="w-7 h-7 rounded-full bg-[#00a884]/15 text-[#00a884] dark:text-[#21c063] flex items-center justify-center text-sm shrink-0">
              {preset.emoji}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[12px] font-semibold text-primary truncate">
                  {activity.title}
                </span>
                {activity.location && (
                  <span className="hidden sm:inline text-[11px] text-secondary truncate">
                    · {activity.location}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-secondary min-w-0">
                <span className="inline-flex items-center gap-0.5 text-[#008069] dark:text-[#21c063] font-medium shrink-0">
                  <Clock size={10} />
                  {elapsed}
                </span>
                <span className="opacity-50 shrink-0">·</span>
                <span className="truncate">{currentStage}</span>
                {activity.checklist.length > 0 && (
                  <span className="hidden sm:inline shrink-0 opacity-80">
                    ({doneCount}/{activity.checklist.length})
                  </span>
                )}
              </div>
            </div>
            <span className="text-secondary group-hover:text-primary shrink-0 p-1">
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </span>
          </button>

          {onOpenCurator && (
            <button
              type="button"
              onClick={onOpenCurator}
              aria-label="Open Photo Curator"
              title="Curate outing photo"
              className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <Wand2 size={15} />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenGamesPicker}
            aria-label="Play a game"
            title="Games"
            className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <Gamepad2 size={16} />
          </button>

          <button
            type="button"
            onClick={onOpenActivitySetup}
            aria-label="Edit With Me session"
            title="Edit session"
            className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <SlidersHorizontal size={15} />
          </button>
        </div>
      )}

      {/* Expanded Outing Details */}
      {activity && expanded && (
        <div className="px-3 pb-3 pt-1 border-t app-border space-y-2.5 max-h-[44dvh] overflow-y-auto bg-black/[0.02] dark:bg-white/[0.02]">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[12px] text-secondary leading-snug flex-1 min-w-0">
              {activity.spatialSummary}
            </p>
            {activity.grounded && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#00a884]/12 text-[#008069] dark:text-[#21c063] shrink-0">
                <Globe size={10} /> Live
              </span>
            )}
          </div>

          {/* Stages */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {activity.stages.map((st, idx) => {
              const active = idx === activity.stageIndex;
              return (
                <button
                  key={st + idx}
                  type="button"
                  onClick={() => onUpdateActivity(setActivityStage(activity, idx))}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#00a884] text-white'
                      : 'border app-border text-primary hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  {idx + 1}. {st}
                </button>
              );
            })}
          </div>

          {/* Checklist */}
          <div className="space-y-1">
            {activity.checklist.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-2 text-[12px] py-0.5 min-w-0"
              >
                <button
                  type="button"
                  onClick={() => onUpdateActivity(toggleActivityChecklistItem(activity, item.id))}
                  aria-label={item.done ? `Uncheck ${item.text}` : `Check ${item.text}`}
                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    item.done
                      ? 'bg-[#00a884] border-[#00a884] text-white'
                      : 'app-border hover:border-[#00a884]'
                  }`}
                >
                  {item.done && <Check size={12} strokeWidth={3} />}
                </button>
                <span
                  onClick={() => onUpdateActivity(toggleActivityChecklistItem(activity, item.id))}
                  className={`flex-1 min-w-0 truncate cursor-pointer ${
                    item.done ? 'line-through text-secondary' : 'text-primary'
                  }`}
                >
                  {item.text}
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateActivity(removeActivityChecklistItem(activity, item.id))}
                  aria-label={`Remove ${item.text}`}
                  className="text-secondary hover:text-red-500 p-0.5 shrink-0 cursor-pointer"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}

            {activity.checklist.length < 12 && (
              <form onSubmit={handleAddChecklist} className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  maxLength={90}
                  value={newItemText}
                  onChange={(e) => setNewItemText(e.target.value)}
                  placeholder="Add spot or mini-goal..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
                <button
                  type="submit"
                  disabled={!newItemText.trim()}
                  aria-label="Add checklist item"
                  className="px-2.5 py-1.5 rounded-lg bg-[#00a884] text-white disabled:opacity-40 shrink-0 cursor-pointer"
                >
                  <Plus size={14} />
                </button>
              </form>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between gap-2 pt-1 border-t app-border">
            <button
              type="button"
              onClick={onOpenActivitySetup}
              className="text-[11px] font-medium text-[#008069] dark:text-[#21c063] flex items-center gap-1 cursor-pointer"
            >
              <Compass size={12} /> Edit outing
            </button>
            {confirmEnd ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmEnd(false)}
                  className="text-[11px] px-2.5 py-1 rounded-lg border app-border text-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEnd(false);
                    setExpanded(false);
                    onEndActivity(activity);
                  }}
                  className="text-[11px] px-2.5 py-1 rounded-lg bg-red-500 text-white font-medium cursor-pointer"
                >
                  End & Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEnd(true)}
                className="text-[11px] font-medium text-red-500 hover:underline cursor-pointer"
              >
                End outing
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Movie / Series / Anime Watch Row */}
      {watch && onUpdateWatch && onEndWatch && (() => {
        const wPreset = getWatchMediaPreset(watch.mediaType);
        const wBehavior = getWatchBehaviorOption(watch.behavior);
        const stepSec = wPreset.skipStepSec;
        const stepLabel = stepSec >= 60 ? `${Math.round(stepSec / 60)}m` : `${stepSec}s`;
        return (
          <div
            className={`px-2.5 sm:px-3.5 py-1.5 flex items-center gap-1.5 min-w-0 ${
              activity ? 'border-t app-border' : ''
            } bg-purple-500/[0.07]`}
          >
            <span className="w-7 h-7 rounded-full bg-purple-500/20 text-purple-400 flex items-center justify-center shrink-0">
              <Film size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-[12px] font-semibold text-primary truncate">
                  {watch.title}{watch.episode ? ` · ${watch.episode}` : ''}
                </span>
                <span className="hidden sm:inline px-1.5 py-px rounded-full bg-purple-500/15 text-purple-300 text-[9px] font-medium shrink-0">
                  {wBehavior.shortLabel}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-secondary tabular-nums">
                <span className={`font-semibold ${watch.running ? 'text-[#008069] dark:text-[#21c063]' : 'text-amber-500'}`}>
                  {formatWatchTimestamp(getWatchElapsedSec(watch, nowMs))}
                </span>
                <span className="opacity-50">/</span>
                <span>{formatWatchTimestamp(watch.runtimeSec)}</span>
                <span className="hidden sm:inline opacity-75">
                  · {watch.autoNudgeDisabled ? 'timers off' : watch.pacing}
                  {watch.fromCache ? ' · cached' : ''}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdateWatch(seekWatchSession(watch, getWatchElapsedSec(watch, nowMs) - stepSec))}
              aria-label={`Rewind ${stepLabel}`}
              className="hidden sm:flex px-1.5 py-0.5 rounded-md border app-border text-[10px] text-secondary hover:text-primary shrink-0 cursor-pointer"
            >
              -{stepLabel}
            </button>
            <button
              type="button"
              onClick={() => onUpdateWatch(toggleWatchRunning(watch))}
              aria-label={watch.running ? 'Pause movie timer' : 'Resume movie timer'}
              className="w-7 h-7 rounded-full bg-[#00a884] text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              {watch.running ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
            </button>
            <button
              type="button"
              onClick={() => onUpdateWatch(seekWatchSession(watch, getWatchElapsedSec(watch, nowMs) + stepSec))}
              aria-label={`Skip forward ${stepLabel}`}
              className="hidden sm:flex px-1.5 py-0.5 rounded-md border app-border text-[10px] text-secondary hover:text-primary shrink-0 cursor-pointer"
            >
              +{stepLabel}
            </button>
            {wPreset.introSkipSec && (
              <button
                type="button"
                onClick={() => onUpdateWatch(seekWatchSession(watch, getWatchElapsedSec(watch, nowMs) + wPreset.introSkipSec!))}
                aria-label="Skip intro"
                title={`Skip ${wPreset.id === 'anime' ? 'OP/ED' : 'intro'} (+${formatWatchTimestamp(wPreset.introSkipSec)})`}
                className="hidden md:flex px-1.5 py-0.5 rounded-md border border-purple-400/40 text-purple-300 text-[10px] hover:bg-purple-500/15 shrink-0 cursor-pointer"
              >
                {wPreset.id === 'anime' ? 'OP+' : 'Intro+'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onUpdateWatch(skipNextWatchBeat(watch, nowMs))}
              aria-label="Skip next timer beat"
              title="Skip next auto-timer beat"
              className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-secondary hover:text-amber-400 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <SkipForward size={13} />
            </button>
            {onOpenTheater && (
              <button
                type="button"
                onClick={onOpenTheater}
                aria-label="Open Theater Mode"
                title="Theater Mode"
                className="w-7 h-7 rounded-full flex items-center justify-center text-secondary hover:text-purple-400 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <Maximize2 size={13} />
              </button>
            )}
            {onOpenWatchSetup && (
              <button
                type="button"
                onClick={onOpenWatchSetup}
                aria-label="Edit Movie Watch session"
                className="w-7 h-7 rounded-full flex items-center justify-center text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <SlidersHorizontal size={13} />
              </button>
            )}
            {confirmEndWatch ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmEndWatch(false);
                  onEndWatch(watch);
                }}
                className="px-2 py-0.5 rounded-md bg-red-500 text-white text-[10px] font-medium shrink-0 cursor-pointer"
              >
                End
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEndWatch(true)}
                aria-label="End Movie Watch"
                className="w-7 h-7 rounded-full flex items-center justify-center text-secondary hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>
        );
      })()}

      {/* Compact Active Game Row */}
      {game && gameDef && (
        <div
          className={`px-2.5 sm:px-3.5 py-1.5 flex items-center gap-2 min-w-0 ${
            activity ? 'border-t app-border bg-[#00a884]/[0.05]' : 'bg-[#00a884]/[0.06]'
          }`}
        >
          <span className="text-sm leading-none shrink-0">{gameDef.emoji}</span>
          <div className="flex-1 min-w-0 flex items-center gap-1.5">
            <span className="text-[12px] font-semibold text-primary truncate">{gameDef.label}</span>
            {game.topic && (
              <span className="hidden sm:inline text-[11px] text-secondary truncate">
                · {game.topic}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onUpdateGame(bumpGameRound(game, 1))}
            title="Advance round counter"
            className="px-2 py-0.5 rounded-full bg-[#00a884]/15 text-[#008069] dark:text-[#21c063] text-[11px] font-semibold shrink-0 cursor-pointer hover:bg-[#00a884]/25"
          >
            Rd {game.round} +
          </button>
          <button
            type="button"
            onClick={() => onEndGame(game)}
            aria-label="End game"
            title="End game"
            className="w-7 h-7 rounded-full flex items-center justify-center text-secondary hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
};
