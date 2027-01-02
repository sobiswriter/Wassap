import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Headphones,
  Lock,
  Mic,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, Chat, DiaryNarrationMeta, MemoryBubble } from '../../types';
import { formatAudioDuration } from '../../utils/audio';
import { getMedia } from '../../utils/storage';
import { normalizeDateKey } from '../../utils/dates';
import { formatDiaryDate, isNarrationOutOfSync, type DiaryPrefs } from '../../utils/diary';
import { downloadDiaryBlob, sanitizeDiaryFileName } from '../../utils/diaryExport';
import { DiaryText } from '../../utils/diaryMarkdown';
import { ConfirmationModal } from '../ConfirmationModal';
import { useDiaryLayer } from './diaryLayers';
import { diaryLeave, diaryPop, diaryReveal, gsap } from './diaryMotion';
import {
  buildNotebookAudioQueue,
  clearCachedDiaryNarration,
  cycleDiaryLoopMode,
  getDiaryResumePosition,
  pauseDiaryPlayer,
  playDiaryNotebookQueue,
  primeDiaryNarrationBlob,
  seekDiaryPlayer,
  setDiaryPlayerRate,
  skipDiaryNext,
  skipDiaryPrev,
  stopDiaryPlayer,
  syncDiaryPlayerEntryMeta,
  toggleDiaryPlayPause,
  toggleDiaryShuffle,
  useDiaryPlayer,
  type DiaryReadAlongState,
} from './diaryAudioPlayer';
import { takeFreshNarration, useVoiceBook } from './useVoiceBook';
import {
  DIARY_AMBIENCE_TRACKS,
  LOCAL_AUDIO_ACCEPT,
  setDiaryAmbienceTrack,
  setDiaryAmbienceVolume,
  setDiaryCustomAudioFile,
  toggleDiaryAmbiencePreview,
  useDiaryAmbience,
  type DiaryAmbienceTrackId,
} from '../../utils/diaryAmbience';
import type { UpdateDiaryChat } from './diaryStudioTypes';

/** What the reader needs for read-along: the spoken paragraph and how far into it the voice is. */
export type DiaryReadAlong = DiaryReadAlongState;

interface DiaryVoiceBarProps {
  chat: Chat;
  entry: MemoryBubble;
  todayKey: string;
  settings: AppSettings;
  prefs: DiaryPrefs;
  layout: 'spread' | 'phone';
  /** A time capsule whose words are still hidden. */
  sealed: boolean;
  resolvePersonaVoiceName: (chat: Chat) => string;
  onUpdateChat: UpdateDiaryChat;
  onUpdatePrefs: (patch: Partial<DiaryPrefs>) => void;
  onReading: (reading: DiaryReadAlong | null) => void;
  onPlayingChange: (entryId: string | null) => void;
  onJumpToPlaying?: (entryId: string) => void;
  onClose: () => void;
}

const RATES = [0.85, 1, 1.25, 1.5];
const SKIP_SECONDS = 10;
const LOOP_LABELS = {
  all: 'Loop all entries',
  one: 'Repeat this entry',
  off: 'Loop off',
} as const;
const rateLabel = (rate: number) => `${rate}×`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Checks whether audio exists in IndexedDB (or freshly synthesized) without decoding an extra Audio element. */
function useNarrationAvailable(narration: DiaryNarrationMeta | undefined, isCurrentTrack: boolean): boolean | undefined {
  const key = narration ? `${narration.mediaId}|${narration.createdAt}` : '';
  const [state, setState] = useState<{ key: string; available: boolean } | null>(null);
  useEffect(() => {
    if (!narration) return;
    if (isCurrentTrack) {
      setState({ key, available: true });
      return;
    }
    const fresh = takeFreshNarration(narration);
    if (fresh) {
      primeDiaryNarrationBlob(narration, fresh);
      setState({ key, available: true });
      return;
    }
    let cancelled = false;
    getMedia(narration.mediaId)
      .then(data => {
        if (!cancelled) setState({ key, available: typeof data === 'string' && data.startsWith('data:') });
      })
      .catch(() => { if (!cancelled) setState({ key, available: false }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, isCurrentTrack]);
  if (!narration) return false;
  if (isCurrentTrack) return true;
  return state && state.key === key ? state.available : undefined;
}

/** Asks before a new reading replaces the one on this device (offers selective update when cached parts exist). */
const RegenerateConfirm: React.FC<{
  name: string;
  cachedCount: number;
  changedCount: number;
  total: number;
  onConfirm: () => void;
  onForceFull: () => void;
  onCancel: () => void;
}> = ({ name, cachedCount, changedCount, total, onConfirm, onForceFull, onCancel }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  useDiaryLayer(true, onCancel);
  useEffect(() => {
    const frame = requestAnimationFrame(() => hostRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const smartUpdate = cachedCount > 0 && changedCount < total;
  const title = smartUpdate
    ? changedCount === 0
      ? `Rebind ${total} saved parts?`
      : `Update ${changedCount} changed ${changedCount === 1 ? 'part' : 'parts'}?`
    : 'Record this Voice Book again?';
  const message = smartUpdate
    ? changedCount === 0
      ? `All ${total} parts are already saved on this device. Rebinding stitches them cleanly with zero extra credits.`
      : `${cachedCount} unchanged ${cachedCount === 1 ? 'part is' : 'parts are'} kept from this device — only ${changedCount} edited ${changedCount === 1 ? 'part' : 'parts'} in ${name}'s voice will be re-recorded.`
    : `A new reading in ${name}'s voice will replace the one saved on this device.`;
  const confirmLabel = smartUpdate
    ? changedCount === 0
      ? 'Rebind free'
      : `Update ${changedCount} ${changedCount === 1 ? 'part' : 'parts'}`
    : 'Regenerate';
  return (
    <div ref={hostRef} data-diary-modal="" className="diary-confirm-host">
      <ConfirmationModal
        title={title}
        message={message}
        confirmLabel={confirmLabel}
        isDanger={!smartUpdate}
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        {smartUpdate && (
          <button
            type="button"
            onClick={onForceFull}
            className="text-xs font-medium text-secondary hover:text-primary underline underline-offset-2"
            title="Ignore saved parts and re-record every part fresh"
          >
            Re-record all {total} parts fresh instead
          </button>
        )}
      </ConfirmationModal>
    </div>
  );
};

type BarState = 'sealed' | 'running' | 'saving' | 'failed' | 'cancelled' | 'loading' | 'missing' | 'ready' | 'idle';

/** The Voice Book: record an entry in the persona's voice, then listen in the background with queue, loop, shuffle & read-along. */
export const DiaryVoiceBar: React.FC<DiaryVoiceBarProps> = props => {
  const { chat, entry, todayKey, settings, prefs, layout, sealed, onUpdatePrefs, onClose } = props;
  const book = useVoiceBook({ chat, entry, settings, prefs, resolvePersonaVoiceName: props.resolvePersonaVoiceName, onUpdateChat: props.onUpdateChat });
  const player = useDiaryPlayer();
  const ambience = useDiaryAmbience();
  const narration = entry.narration?.mediaId ? entry.narration : undefined;
  const outOfSync = narration ? isNarrationOutOfSync(entry) : false;
  const isCurrentTrack = Boolean(
    player.active &&
    player.track?.chatId === chat.id &&
    player.track?.entryId === entry.id &&
    (!narration || player.track.narration.createdAt === narration.createdAt),
  );
  const otherTrack = player.active && player.track && (player.track.chatId !== chat.id || player.track.entryId !== entry.id)
    ? player.track
    : null;
  const otherSameNotebook = Boolean(otherTrack && otherTrack.chatId === chat.id && props.onJumpToPlaying);
  const available = useNarrationAvailable(narration, isCurrentTrack);
  const notebookQueue = useMemo(() => buildNotebookAudioQueue(chat, todayKey, prefs), [chat, todayKey, prefs]);
  const hasMultiple = isCurrentTrack ? player.queue.length > 1 : notebookQueue.length > 1;
  const queueTotal = isCurrentTrack ? player.queue.length : notebookQueue.length;
  const queuePosLabel = hasMultiple && isCurrentTrack ? `${player.orderPos + 1}/${queueTotal}` : '';

  const job = book.job;
  const state: BarState = sealed ? 'sealed'
    : job?.status === 'running' ? 'running'
      : job?.status === 'saving' ? 'saving'
        : job?.status === 'failed' ? 'failed'
          : narration
            ? (isCurrentTrack && player.error ? 'missing'
              : available === undefined || (isCurrentTrack && player.loading) ? 'loading'
                : available === false ? 'missing' : 'ready')
            : job?.status === 'cancelled' ? 'cancelled' : 'idle';

  // ---- Background-synced Playback -----------------------------------------------------------------
  const playing = isCurrentTrack && player.playing;
  const time = isCurrentTrack ? player.time : getDiaryResumePosition(entry.id);
  const total = (isCurrentTrack ? player.duration : 0) || narration?.durationSec || 0;
  const rate = RATES.includes(prefs.playbackRate ?? player.rate ?? 1) ? (prefs.playbackRate ?? player.rate ?? 1) : 1;

  // Keep player metadata & read-along guide fresh if entry text or readTitleAndDate changes.
  useEffect(() => {
    if (isCurrentTrack && narration) {
      syncDiaryPlayerEntryMeta(chat.id, entry, prefs.readTitleAndDate);
    }
  }, [isCurrentTrack, chat.id, entry, narration, prefs.readTitleAndDate]);

  useEffect(() => {
    props.onPlayingChange(playing ? entry.id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, entry.id]);

  useEffect(() => {
    if (isCurrentTrack) {
      props.onReading(player.reading && player.reading.entryId === entry.id ? player.reading : null);
    } else {
      props.onReading(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCurrentTrack, player.reading, entry.id]);

  const togglePlay = () => {
    if (!narration || available !== true) return;
    if (isCurrentTrack) {
      toggleDiaryPlayPause();
      return;
    }
    void playDiaryNotebookQueue(notebookQueue, entry.id, { autoPlay: true, rate, resume: true });
  };
  const seekTo = (value: number) => {
    if (!narration || available !== true) return;
    const target = Math.max(0, Math.min(total || 0, value));
    if (isCurrentTrack) {
      seekDiaryPlayer(target);
      return;
    }
    void playDiaryNotebookQueue(notebookQueue, entry.id, { autoPlay: false, rate, resume: false }).then(ok => {
      if (ok) seekDiaryPlayer(target);
    });
  };
  const handlePrev = () => {
    if (isCurrentTrack) {
      void skipDiaryPrev();
      return;
    }
    void playDiaryNotebookQueue(notebookQueue, entry.id, { autoPlay: true, rate, resume: false }).then(ok => {
      if (ok) void skipDiaryPrev();
    });
  };
  const handleNext = () => {
    if (isCurrentTrack) {
      void skipDiaryNext(false);
      return;
    }
    void playDiaryNotebookQueue(notebookQueue, entry.id, { autoPlay: true, rate, resume: false }).then(ok => {
      if (ok) void skipDiaryNext(false);
    });
  };
  const cycleRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setDiaryPlayerRate(next);
    onUpdatePrefs({ playbackRate: next });
  };
  const autoTurn = prefs.autoTurnPages !== false;
  const readTitle = prefs.readTitleAndDate !== false;
  const fileName = `${sanitizeDiaryFileName(chat.name)}_${entry.startDate}_Voice_Book.wav`;
  const download = () => {
    if (!narration) return;
    void getMedia(narration.mediaId).then(data => {
      if (typeof data !== 'string' || !data.startsWith('data:')) return;
      const comma = data.indexOf(',');
      const mime = /^data:([^;,]+)/.exec(data.slice(0, comma))?.[1] || 'audio/wav';
      const binary = atob(data.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      downloadDiaryBlob(new Blob([bytes as BlobPart], { type: mime }), fileName);
    });
  };

  const [confirming, setConfirming] = useState(false);
  const voiceLocalAudioRef = useRef<HTMLInputElement>(null);
  const handleVoiceLocalAudioPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void setDiaryCustomAudioFile(file);
  };
  const regenerate = (forceFull = false) => {
    setConfirming(false);
    if (isCurrentTrack) pauseDiaryPlayer();
    if (narration) clearCachedDiaryNarration(narration.mediaId);
    book.generate(forceFull ? { forceFull: true } : undefined);
  };
  const askRegenerate = () => (state === 'ready' ? setConfirming(true) : regenerate(false));

  const [expanded, setExpanded] = useState(false);
  const collapse = useCallback(() => setExpanded(false), []);
  useDiaryLayer(layout === 'phone' && expanded, collapse);

  // ---- Copy ----------------------------------------------------------------------------------------
  const name = chat.name;
  const part = job ? job.part + 1 : 0;
  const minutes = Math.max(1, Math.round(book.estimatedMinutes));
  const kept = job ? plural(job.done, 'finished part is kept', 'finished parts are kept') : '';
  const recordedOn = narration ? formatDiaryDate(normalizeDateKey(narration.createdAt, ''), 'medium') : '';
  const busyNote = book.busyElsewhere ? `Recording “${book.busyElsewhere.entryTitle}”… one Voice Book at a time.` : '';
  const idleHint = busyNote || [
    `Hear this entry in ${name}'s voice`,
    plural(book.partCount, 'part', 'parts'),
    `about ${minutes} min`,
    ...(book.finishedCount ? [`${book.finishedCount} of ${book.partCount} already recorded`] : []),
  ].join(' · ');

  const reusedNote = job?.reused ? ` · ${job.reused} saved reused` : '';
  let status = '';
  if (state === 'running' && job) status = `Recording part ${part} of ${job.total} in ${name}'s voice${reusedNote}…`;
  else if (state === 'saving' && job) status = `Binding ${plural(job.total, 'part', 'parts')} into one Voice Book${reusedNote}…`;
  else if (state === 'failed' && job) status = `${job.gating ? '' : `Part ${part} of ${job.total} didn't record. `}${job.error || ''}${job.done ? ` ${kept}.` : ''}`;
  else if (state === 'cancelled' && job) status = `Stopped at part ${part} of ${job.total}. ${kept}.`;
  else if (state === 'missing') status = "Voice Book audio isn't on this device — Regenerate";
  else if (state === 'loading') status = 'Opening the Voice Book…';
  else if (state === 'sealed') status = 'This letter is still sealed. Its Voice Book can be recorded once it opens.';

  const progressPct = job && job.total ? Math.round(((job.done + (state === 'running' ? 0.35 : 0)) / job.total) * 100) : 0;
  const playPct = total > 0 ? Math.min(100, (time / total) * 100) : 0;

  // ---- Pieces ----------------------------------------------------------------------------------------
  const pillLabel = book.cachedCount > 0 && book.cachedCount === book.partCount
    ? `Text edited · Rebind ${book.partCount} saved parts (free)`
    : book.cachedCount > 0
      ? `Text edited · Update ${book.changedCount} of ${book.partCount} parts`
      : 'Text edited · Out of sync — Regenerate Voice';
  const pill = outOfSync && (state === 'ready' || state === 'missing') ? (
    <button type="button" className="diary-voice-pill" onClick={askRegenerate}>{pillLabel}</button>
  ) : null;

  const playButton = (
    <button type="button" className="diary-voice-play" aria-label={playing ? 'Pause' : 'Play'} disabled={state !== 'ready'} onClick={togglePlay}>
      {playing ? <Pause size={20} fill="currentColor" aria-hidden="true" /> : <Play size={20} fill="currentColor" aria-hidden="true" />}
    </button>
  );
  const timeline = (
    <div className="diary-voice-timeline">
      <span className="diary-voice-time">{formatAudioDuration(time)}</span>
      <input
        type="range"
        className="diary-voice-range"
        aria-label="Voice Book timeline"
        min={0}
        max={Math.max(0.1, total)}
        step={0.1}
        value={Math.min(time, Math.max(0.1, total))}
        disabled={state !== 'ready'}
        aria-valuetext={`${formatAudioDuration(time)} of ${formatAudioDuration(total)}`}
        style={{ ['--diary-progress' as string]: `${playPct}%` } as React.CSSProperties}
        onChange={event => seekTo(Number(event.target.value))}
      />
      <span className="diary-voice-time">{formatAudioDuration(total)}</span>
    </div>
  );
  const switchButton = (label: string, short: string, checked: boolean, toggle: () => void) => (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="diary-switch diary-voice-switch" onClick={toggle}>
      <span className="diary-switch-track" aria-hidden="true"><span className="diary-switch-knob" /></span>
      <span aria-hidden="true">{short}</span>
    </button>
  );
  const LoopIcon = player.loopMode === 'one' ? Repeat1 : Repeat;
  const transportControls = (
    <>
      {hasMultiple && (
        <button
          type="button"
          className="diary-icon-btn diary-voice-mode"
          aria-label="Shuffle entries"
          aria-pressed={player.shuffle}
          title={player.shuffle ? 'Shuffle on' : 'Shuffle off'}
          onClick={toggleDiaryShuffle}
        >
          <Shuffle size={17} aria-hidden="true" />
        </button>
      )}
      {hasMultiple && (
        <button type="button" className="diary-icon-btn" aria-label="Previous entry" title="Previous entry" onClick={handlePrev}>
          <SkipBack size={18} aria-hidden="true" />
        </button>
      )}
      <button type="button" className="diary-icon-btn diary-voice-skip" aria-label="Back 10 seconds" disabled={state !== 'ready'} onClick={() => seekTo(time - SKIP_SECONDS)}>
        <RotateCcw size={19} aria-hidden="true" /><span aria-hidden="true">10</span>
      </button>
      {layout === 'spread' && playButton}
      <button type="button" className="diary-icon-btn diary-voice-skip" aria-label="Forward 10 seconds" disabled={state !== 'ready'} onClick={() => seekTo(time + SKIP_SECONDS)}>
        <RotateCw size={19} aria-hidden="true" /><span aria-hidden="true">10</span>
      </button>
      {hasMultiple && (
        <button type="button" className="diary-icon-btn" aria-label="Next entry" title="Next entry" onClick={handleNext}>
          <SkipForward size={18} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="diary-icon-btn diary-voice-mode"
        aria-label={LOOP_LABELS[player.loopMode]}
        aria-pressed={player.loopMode !== 'off'}
        title={LOOP_LABELS[player.loopMode]}
        onClick={cycleDiaryLoopMode}
      >
        <LoopIcon size={17} aria-hidden="true" />
      </button>
    </>
  );
  const listenControls = transportControls;
  const extraControls = (
    <>
      <button type="button" className="diary-voice-speed" aria-label="Playback speed" title={`Playback speed: ${rateLabel(rate)}`} onClick={cycleRate}>{rateLabel(rate)}</button>
      {switchButton('Auto-turn pages', 'Auto-turn', autoTurn, () => onUpdatePrefs({ autoTurnPages: !autoTurn }))}
      <button type="button" className="diary-icon-btn" aria-label="Download .wav" title={`Download ${fileName}`} disabled={!available} onClick={download}>
        <Download size={19} aria-hidden="true" />
      </button>
      <button type="button" className="diary-icon-btn" aria-label="Regenerate" title="Record this entry again" disabled={Boolean(book.busyElsewhere)} onClick={askRegenerate}>
        <RefreshCw size={18} aria-hidden="true" />
      </button>
    </>
  );
  const ambienceControls = (
    <div className="diary-voice-ambience" role="region" aria-label="Voice Book background music">
      <Music size={14} className="diary-voice-ambience-icon" aria-hidden="true" />
      <input
        ref={voiceLocalAudioRef}
        type="file"
        accept={LOCAL_AUDIO_ACCEPT}
        aria-label="Choose local MP3 for Voice Book background"
        style={{ display: 'none' }}
        onChange={handleVoiceLocalAudioPick}
      />
      <select
        aria-label="Background track"
        value={ambience.track}
        onChange={event => setDiaryAmbienceTrack(event.target.value as DiaryAmbienceTrackId)}
      >
        {DIARY_AMBIENCE_TRACKS.map(t => (
          <option key={t.id} value={t.id}>{t.id === 'off' ? 'No bg music' : t.label}</option>
        ))}
        {ambience.customTrack && (
          <option value="custom">{`MP3: ${ambience.customTrack.name}`}</option>
        )}
      </select>
      <button
        type="button"
        className="diary-icon-btn diary-voice-ambience-upload"
        aria-label={ambience.customTrack ? 'Replace local MP3' : 'Add local MP3'}
        title={ambience.customTrack ? `Replace ${ambience.customTrack.name}` : 'Add optional local MP3 (stays on this device)'}
        disabled={ambience.customBusy}
        onClick={() => voiceLocalAudioRef.current?.click()}
      >
        <Upload size={13} aria-hidden="true" />
      </button>
      {ambience.track !== 'off' && (
        <>
          <input
            type="range"
            aria-label="Background track volume"
            min={0}
            max={0.6}
            step={0.02}
            value={ambience.volume}
            onChange={event => setDiaryAmbienceVolume(Number(event.target.value))}
          />
          {playing && !ambience.previewing && ambience.playing ? (
            <span className="diary-voice-ambience-sync">Synced</span>
          ) : (
            <button
              type="button"
              className="diary-voice-ambience-btn"
              disabled={ambience.customBusy}
              aria-label={ambience.previewing ? 'Stop background track preview' : 'Preview background track'}
              onClick={toggleDiaryAmbiencePreview}
            >
              {ambience.previewing ? 'Stop' : 'Play'}
            </button>
          )}
        </>
      )}
      {ambience.customError && (
        <p className="diary-voice-ambience-err" role="alert">{ambience.customError}</p>
      )}
    </div>
  );
  const progressBar = (
    <div className="diary-voice-progress" role="progressbar" aria-label="Voice Book recording progress" aria-valuemin={0} aria-valuemax={job?.total || 0} aria-valuenow={job?.done || 0}>
      <span style={{ width: `${progressPct}%` }} />
    </div>
  );
  const titleSwitch = switchButton('Read title & date', 'Read title & date', readTitle, () => onUpdatePrefs({ readTitleAndDate: !readTitle }));
  const generateLabel = 'Generate Voice Book';

  // The bar is blurred glass (a containing block for fixed layers), so the dialog renders at the studio root.
  const sectionRef = useRef<HTMLElement>(null);
  const confirmHost = confirming ? sectionRef.current?.closest<HTMLElement>('[data-app-panel="Diary Studio"]') || document.body : null;
  const confirm = confirming && confirmHost
    ? createPortal(
      <RegenerateConfirm
        name={name}
        cachedCount={book.cachedCount}
        changedCount={book.changedCount}
        total={book.partCount}
        onConfirm={() => regenerate(false)}
        onForceFull={() => regenerate(true)}
        onCancel={() => setConfirming(false)}
      />,
      confirmHost,
    )
    : null;
  const cacheRetentionNote = state === 'ready' && book.cachedCount > 0 && book.playsLeft > 0
    ? ` · ${book.cachedCount}/${book.partCount} parts saved (${book.playsLeft} ${book.playsLeft === 1 ? 'play' : 'plays'} left)`
    : '';
  const voiceLine = state === 'ready' && narration
    ? `${narration.voiceLabel}${recordedOn ? ` · recorded ${recordedOn}` : ''}${cacheRetentionNote}`
    : book.voice.voiceLabel;
  const backgroundChip = otherTrack ? (
    <div className="diary-voice-bg-chip" role="status" aria-label="Playing in background">
      {otherSameNotebook ? (
        <button
          type="button"
          className="diary-voice-bg-jump"
          onClick={() => props.onJumpToPlaying?.(otherTrack.entryId)}
          title={`Return to ${otherTrack.entryTitle}`}
        >
          <Headphones size={13} aria-hidden="true" />
          <span>{`${player.playing ? 'Playing' : 'Paused'}: ${otherTrack.entryTitle}`}</span>
        </button>
      ) : (
        <span className="diary-voice-bg-jump">
          <Headphones size={13} aria-hidden="true" />
          <span>{`${player.playing ? 'Playing' : 'Paused'}: ${otherTrack.entryTitle}`}</span>
        </span>
      )}
      <button
        type="button"
        className="diary-voice-bg-btn"
        aria-label={player.playing ? 'Pause background Voice Book' : 'Resume background Voice Book'}
        onClick={toggleDiaryPlayPause}
      >
        {player.playing ? <Pause size={13} fill="currentColor" aria-hidden="true" /> : <Play size={13} fill="currentColor" aria-hidden="true" />}
      </button>
      <button
        type="button"
        className="diary-voice-bg-btn"
        aria-label="Stop background Voice Book"
        onClick={stopDiaryPlayer}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  ) : null;
  // Closing: the bar sinks out of view before it unmounts (at once under reduced motion). A second tap is ignored.
  const closeBar = () => {
    const section = sectionRef.current;
    if (!section || section.dataset.leaving) return;
    section.dataset.leaving = 'true';
    gsap.set(section, { animation: 'none' });
    void diaryLeave(section, layout === 'spread' ? { y: 18, scale: 0.98, duration: 0.24 } : { y: 28, scale: 1, duration: 0.24 }).then(onClose);
  };
  // Escape and Back close the bar before the notebook. It is a passive layer, so page-turn keys keep working.
  useDiaryLayer(true, closeBar, true);
  // A change of state sets the new controls in one after another (and pops the mini-player's main button);
  // expanding the mini-player unfolds its panel the same way.
  useLayoutEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const rows = section.querySelectorAll(layout === 'spread' ? '.diary-voicebar-body > *' : '.diary-voicebar-panel, .diary-voicebar-panel > *');
    const tween = diaryReveal(rows, { y: 8, stagger: 0.04, duration: 0.3 });
    if (layout === 'phone') diaryPop(section.querySelector('.diary-voicebar-mini > .diary-voice-play'), 0.7);
    return () => { tween?.progress(1).kill(); };
  }, [state, layout, expanded]);

  // ---- Spread: one floating bar under the book ---------------------------------------------------------
  if (layout === 'spread') {
    let body: React.ReactNode;
    if (state === 'ready') {
      body = <>{listenControls}{timeline}{extraControls}{ambienceControls}</>;
    } else if (state === 'running' || state === 'saving') {
      body = (
        <>
          <p className="diary-voice-status" role="status">{status}</p>
          {progressBar}
          <button type="button" className="diary-btn" disabled={state === 'saving'} onClick={book.cancel}>Cancel</button>
        </>
      );
    } else if (state === 'failed') {
      body = (
        <>
          <p className="diary-voice-status diary-voice-status-error" role="status">{status}</p>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => book.generate()}><RotateCcw size={16} aria-hidden="true" />Retry part {part}</button>
          <button type="button" className="diary-btn" onClick={book.dismiss}>Cancel</button>
        </>
      );
    } else if (state === 'idle' || state === 'cancelled') {
      body = (
        <>
          <button type="button" className="diary-btn diary-btn-primary diary-voice-generate" disabled={Boolean(book.busyElsewhere)} onClick={() => book.generate()}>
            <Mic size={17} aria-hidden="true" />{generateLabel}
          </button>
          {titleSwitch}
          <p className="diary-voice-status" role="status">{state === 'cancelled' && !busyNote ? status : idleHint}</p>
        </>
      );
    } else if (state === 'missing') {
      body = (
        <>
          <p className="diary-voice-status" role="status">{status}</p>
          <button type="button" className="diary-btn diary-btn-primary" disabled={Boolean(book.busyElsewhere)} onClick={() => regenerate(false)}><RefreshCw size={16} aria-hidden="true" />Regenerate</button>
        </>
      );
    } else {
      body = <p className="diary-voice-status" role="status">{status}</p>;
    }
    return (
      <section ref={sectionRef} className="diary-voicebar" data-layout="spread" data-state={state} role="region" aria-label="Voice Book">
        <div className="diary-voicebar-head">
          <span className="diary-voicebar-mark" aria-hidden="true">{sealed ? <Lock size={15} /> : <Headphones size={15} />}</span>
          <span className="diary-voicebar-name">Voice Book</span>
          <span className="diary-voicebar-entry"><DiaryText text={entry.title} /></span>
          <span className="diary-voicebar-voice">{voiceLine}</span>
          {queuePosLabel && <span className="diary-voice-queue-pill">{queuePosLabel}</span>}
          <span className="diary-voicebar-spacer" />
          {backgroundChip}
          {pill}
          <button type="button" className="diary-icon-btn diary-voicebar-close" aria-label="Close Voice Book" title="Hide bar (keeps playing in background)" onClick={closeBar}><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="diary-voicebar-body">{body}</div>
        {confirm}
      </section>
    );
  }

  // ---- Phone: a mini-player above the page scrubber that expands on tap ---------------------------------
  let primary: React.ReactNode;
  let line1: React.ReactNode = status;
  let line2: React.ReactNode = '';
  let lineWidth = 0;
  if (state === 'ready' || state === 'loading') {
    primary = playButton;
    line1 = <DiaryText text={entry.title} />;
    line2 = state === 'loading' ? status : `${formatAudioDuration(time)} / ${formatAudioDuration(total)}${queuePosLabel ? ` · ${queuePosLabel}` : ''}${outOfSync ? ' · Out of sync' : ''}`;
    lineWidth = playPct;
  } else if (state === 'running' || state === 'saving') {
    primary = (
      <button type="button" className="diary-voice-play diary-voice-stop" aria-label="Cancel" disabled={state === 'saving'} onClick={book.cancel}>
        <Square size={16} fill="currentColor" aria-hidden="true" />
      </button>
    );
    line2 = 'Finished parts are kept if you stop';
    lineWidth = progressPct;
  } else if (state === 'failed') {
    primary = (
      <button type="button" className="diary-voice-play" aria-label={`Retry part ${part}`} onClick={() => book.generate()}>
        <RotateCcw size={18} aria-hidden="true" />
      </button>
    );
    line1 = job?.gating ? 'Voice Book needs Settings' : `Part ${part} of ${job?.total || 0} didn't record`;
    line2 = job?.error || '';
  } else if (state === 'idle' || state === 'cancelled') {
    primary = (
      <button type="button" className="diary-voice-play" aria-label={generateLabel} disabled={Boolean(book.busyElsewhere)} onClick={() => book.generate()}>
        <Mic size={18} aria-hidden="true" />
      </button>
    );
    line1 = state === 'cancelled' ? 'Voice Book paused' : generateLabel;
    line2 = state === 'cancelled' && job && !busyNote ? `${job.done} of ${job.total} parts kept · tap the mic to go on` : busyNote || `In ${book.voice.voiceLabel} · about ${minutes} min`;
  } else if (state === 'missing') {
    primary = (
      <button type="button" className="diary-voice-play" aria-label="Regenerate" disabled={Boolean(book.busyElsewhere)} onClick={() => regenerate(false)}>
        <RefreshCw size={18} aria-hidden="true" />
      </button>
    );
    line2 = 'Record it again to listen here';
  } else {
    primary = <span className="diary-voice-play" aria-hidden="true"><Lock size={17} /></span>;
    line1 = 'Still sealed';
    line2 = 'It can be read aloud once it opens';
  }

  let panel: React.ReactNode = null;
  if (expanded) {
    let content: React.ReactNode;
    if (state === 'ready') {
      content = (
        <>
          {pill}
          {timeline}
          <div className="diary-voicebar-row diary-voicebar-transport">{listenControls}</div>
          <div className="diary-voicebar-row diary-voicebar-extras">{extraControls}</div>
          {ambienceControls}
          <p className="diary-voice-note">{voiceLine}</p>
        </>
      );
    } else if (state === 'idle' || state === 'cancelled') {
      content = <>{titleSwitch}<p className="diary-voice-note">{idleHint}</p></>;
    } else if (state === 'running' || state === 'saving') {
      content = <>{progressBar}<p className="diary-voice-note">{`In ${book.voice.voiceLabel}. ${job ? `${job.done} of ${job.total} parts finished.` : ''}`}</p></>;
    } else if (state === 'failed') {
      content = (
        <>
          <p className="diary-voice-note diary-voice-status-error">{status}</p>
          <div className="diary-voicebar-row"><button type="button" className="diary-btn" onClick={book.dismiss}>Cancel</button></div>
        </>
      );
    } else {
      content = <>{pill}<p className="diary-voice-note">{status}</p></>;
    }
    panel = <div className="diary-voicebar-panel">{content}</div>;
  }

  return (
    <section ref={sectionRef} className="diary-voicebar" data-layout="phone" data-state={state} data-expanded={expanded ? 'true' : undefined} role="region" aria-label="Voice Book">
      {panel}
      {backgroundChip}
      <div className="diary-voicebar-mini">
        {primary}
        <button type="button" className="diary-voicebar-summary" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
          <span className="diary-voicebar-lines">
            <span className="diary-voicebar-line1" aria-live="polite">{line1}</span>
            {line2 && <span className="diary-voicebar-line2">{line2}</span>}
          </span>
          <span className="diary-sr-only">{expanded ? 'Fewer Voice Book controls' : 'More Voice Book controls'}</span>
          <span className="diary-voicebar-chevron" aria-hidden="true">{expanded ? <ChevronDown size={18} /> : <ChevronUp size={18} />}</span>
          <span className="diary-voicebar-meter" aria-hidden="true"><span style={{ width: `${lineWidth}%` }} /></span>
        </button>
        <button type="button" className="diary-icon-btn diary-voicebar-close" aria-label="Close Voice Book" onClick={closeBar}><X size={18} aria-hidden="true" /></button>
      </div>
      {confirm}
    </section>
  );
};
