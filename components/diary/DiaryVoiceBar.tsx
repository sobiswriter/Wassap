import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, Download, Headphones, Lock, Mic, Pause, Play, RefreshCw, RotateCcw, RotateCw, Square, X } from 'lucide-react';
import type { AppSettings, Chat, DiaryNarrationMeta, MemoryBubble } from '../../types';
import { formatAudioDuration } from '../../utils/audio';
import { getMedia } from '../../utils/storage';
import { normalizeDateKey } from '../../utils/dates';
import { formatDiaryDate, formatDiaryEntryDate, isNarrationOutOfSync, type DiaryPrefs } from '../../utils/diary';
import { base64ToBytes, buildReadAlongGuide, findReadingPosition } from '../../utils/diaryAudio';
import { downloadDiaryBlob, sanitizeDiaryFileName } from '../../utils/diaryExport';
import { DiaryText } from '../../utils/diaryMarkdown';
import { ConfirmationModal } from '../ConfirmationModal';
import { useDiaryLayer } from './diaryLayers';
import { diaryLeave, diaryPop, diaryReveal, gsap } from './diaryMotion';
import { claimDiaryAudio, releaseDiaryAudio } from './useDiaryMedia';
import { takeFreshNarration, useVoiceBook } from './useVoiceBook';
import type { UpdateDiaryChat } from './diaryStudioTypes';

/** What the reader needs for read-along: the spoken paragraph and how far into it the voice is. */
export interface DiaryReadAlong { entryId: string; paragraphIndex: number; fraction: number; playing: boolean }

interface DiaryVoiceBarProps {
  chat: Chat;
  entry: MemoryBubble;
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
  onClose: () => void;
}

const RATES = [0.85, 1, 1.25, 1.5];
const SKIP_SECONDS = 10;
const rateLabel = (rate: number) => `${rate}×`;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

// Where each entry's Voice Book was paused, for this page session.
const lastPositions = new Map<string, number>();
// A few decoded narrations, so turning between entries never decodes the same audio twice.
const blobCache = new Map<string, Blob>();
const rememberBlob = (key: string, blob: Blob) => {
  blobCache.delete(key);
  blobCache.set(key, blob);
  while (blobCache.size > 3) blobCache.delete(blobCache.keys().next().value as string);
};

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const mime = /^data:([^;,]+)/.exec(dataUrl.slice(0, comma))?.[1] || 'audio/wav';
  return new Blob([base64ToBytes(dataUrl.slice(comma + 1)) as BlobPart], { type: mime });
}

/** The narration as a Blob: `undefined` while loading, `null` when the audio isn't on this device. */
function useNarrationBlob(narration: DiaryNarrationMeta | undefined): Blob | null | undefined {
  const key = narration ? `${narration.mediaId}|${narration.createdAt}` : '';
  const [state, setState] = useState<{ key: string; blob: Blob | null } | null>(null);
  useEffect(() => {
    if (!narration) return;
    const ready = blobCache.get(key) || takeFreshNarration(narration);
    if (ready) {
      rememberBlob(key, ready);
      setState({ key, blob: ready });
      return;
    }
    let cancelled = false;
    getMedia(narration.mediaId)
      .then(data => {
        if (cancelled) return;
        if (typeof data !== 'string' || !data.startsWith('data:')) { setState({ key, blob: null }); return; }
        const blob = dataUrlToBlob(data);
        rememberBlob(key, blob);
        setState({ key, blob });
      })
      .catch(() => { if (!cancelled) setState({ key, blob: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!narration) return null;
  return state && state.key === key ? state.blob : undefined;
}

/** Asks before a new reading replaces the one on this device (a layer, so Escape and Back cancel it). */
const RegenerateConfirm: React.FC<{ name: string; onConfirm: () => void; onCancel: () => void }> = ({ name, onConfirm, onCancel }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  useDiaryLayer(true, onCancel);
  useEffect(() => {
    const frame = requestAnimationFrame(() => hostRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={hostRef} data-diary-modal="" className="diary-confirm-host">
      <ConfirmationModal
        title="Record this Voice Book again?"
        message={`A new reading in ${name}'s voice will replace the one saved on this device.`}
        confirmLabel="Regenerate"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </div>
  );
};

type BarState = 'sealed' | 'running' | 'saving' | 'failed' | 'cancelled' | 'loading' | 'missing' | 'ready' | 'idle';

/** The Voice Book: record an entry in the persona's voice, then listen with read-along and page turns. */
export const DiaryVoiceBar: React.FC<DiaryVoiceBarProps> = props => {
  const { chat, entry, settings, prefs, layout, sealed, onUpdatePrefs, onClose } = props;
  const book = useVoiceBook({ chat, entry, settings, prefs, resolvePersonaVoiceName: props.resolvePersonaVoiceName, onUpdateChat: props.onUpdateChat });
  const narration = entry.narration?.mediaId ? entry.narration : undefined;
  const outOfSync = narration ? isNarrationOutOfSync(entry) : false;
  const blob = useNarrationBlob(narration);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) { setUrl(null); return; }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  const job = book.job;
  const state: BarState = sealed ? 'sealed'
    : job?.status === 'running' ? 'running'
      : job?.status === 'saving' ? 'saving'
        : job?.status === 'failed' ? 'failed'
          : narration ? (blob === undefined ? 'loading' : blob === null ? 'missing' : 'ready')
            : job?.status === 'cancelled' ? 'cancelled' : 'idle';

  // ---- Playback ----------------------------------------------------------------------------------
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const total = duration || narration?.durationSec || 0;
  const rate = RATES.includes(prefs.playbackRate ?? 1) ? (prefs.playbackRate ?? 1) : 1;
  const dateLabel = formatDiaryEntryDate(entry, 'header');
  const guide = useMemo(
    () => (narration && !outOfSync ? buildReadAlongGuide(entry.summary, narration.chunks, { readTitleAndDate: prefs.readTitleAndDate, title: entry.title, dateLabel }) : null),
    [narration, outOfSync, entry.summary, entry.title, dateLabel, prefs.readTitleAndDate],
  );

  // Read-along starts once the listener plays or moves the timeline (never on a silent restore).
  const engaged = useRef(false);
  const lastReport = useRef('');
  const live = useRef({ narration, guide, entryId: entry.id, onReading: props.onReading, onPlayingChange: props.onPlayingChange });
  live.current = { narration, guide, entryId: entry.id, onReading: props.onReading, onPlayingChange: props.onPlayingChange };
  const report = useCallback((audio: HTMLAudioElement | null, ended = false) => {
    const current = live.current;
    const position = !ended && audio && engaged.current && current.narration ? findReadingPosition(current.narration.chunks, audio.currentTime, current.guide) : null;
    const next: DiaryReadAlong | null = position
      ? { entryId: current.entryId, paragraphIndex: position.paragraphIndex, fraction: Math.round(position.fraction * 50) / 50, playing: Boolean(audio && !audio.paused) }
      : null;
    const signature = next ? `${next.paragraphIndex}|${next.fraction}|${next.playing}` : '';
    if (signature === lastReport.current) return;
    lastReport.current = signature;
    current.onReading(next);
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;
    const onTime = () => {
      setTime(audio.currentTime);
      if (audio.currentTime > 0.5) lastPositions.set(live.current.entryId, audio.currentTime);
      report(audio);
    };
    const onPlay = () => { setPlaying(true); live.current.onPlayingChange(live.current.entryId); report(audio); };
    const onPause = () => { setPlaying(false); live.current.onPlayingChange(null); report(audio); };
    const onEnded = () => {
      setPlaying(false);
      engaged.current = false;
      lastPositions.delete(live.current.entryId);
      live.current.onPlayingChange(null);
      report(audio, true);
    };
    const onDuration = () => { if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration); };
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('loadedmetadata', onDuration);
    audio.addEventListener('durationchange', onDuration);
    // A call owns the speaker: the Voice Book pauses when one starts.
    const onCallStart = () => audio.pause();
    window.addEventListener('wassap:call-start', onCallStart);
    return () => {
      window.removeEventListener('wassap:call-start', onCallStart);
      audio.pause();
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('loadedmetadata', onDuration);
      audio.removeEventListener('durationchange', onDuration);
      releaseDiaryAudio(audio);
      audio.removeAttribute('src');
      live.current.onPlayingChange(null);
      live.current.onReading(null);
    };
  }, [report]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    engaged.current = false;
    report(null);
    setDuration(0);
    if (!url) {
      audio.pause();
      audio.removeAttribute('src');
      setTime(0);
      return;
    }
    audio.defaultPlaybackRate = rate;
    audio.src = url;
    audio.playbackRate = rate;
    const resume = lastPositions.get(entry.id) || 0;
    setTime(resume);
    if (resume > 0) {
      const seek = () => { if (resume < audio.duration - 1) audio.currentTime = resume; else setTime(0); };
      audio.addEventListener('loadedmetadata', seek, { once: true });
      return () => audio.removeEventListener('loadedmetadata', seek);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
  }, [rate]);
  // A new recording or an edit can change the timings: re-read the position.
  useEffect(() => { if (engaged.current) { lastReport.current = '_'; report(audioRef.current); } }, [guide, report]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    if (!audio.paused) { audio.pause(); return; }
    engaged.current = true;
    if (audio.ended || (total > 0 && audio.currentTime >= total - 0.05)) audio.currentTime = 0;
    claimDiaryAudio(audio);
    void audio.play().catch(() => setPlaying(false));
  };
  const seekTo = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    engaged.current = true;
    const target = Math.max(0, Math.min(total || audio.duration || 0, value));
    audio.currentTime = target;
    setTime(target);
    report(audio);
  };
  const cycleRate = () => onUpdatePrefs({ playbackRate: RATES[(RATES.indexOf(rate) + 1) % RATES.length] });
  const autoTurn = prefs.autoTurnPages !== false;
  const readTitle = prefs.readTitleAndDate !== false;
  const fileName = `${sanitizeDiaryFileName(chat.name)}_${entry.startDate}_Voice_Book.wav`;
  const download = () => { if (blob) downloadDiaryBlob(blob, fileName); };

  const [confirming, setConfirming] = useState(false);
  const regenerate = () => {
    setConfirming(false);
    audioRef.current?.pause();
    book.generate();
  };
  const askRegenerate = () => (state === 'ready' ? setConfirming(true) : regenerate());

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

  let status = '';
  if (state === 'running' && job) status = `Recording part ${part} of ${job.total} in ${name}'s voice…`;
  else if (state === 'saving' && job) status = `Binding ${plural(job.total, 'part', 'parts')} into one Voice Book…`;
  else if (state === 'failed' && job) status = `${job.gating ? '' : `Part ${part} of ${job.total} didn't record. `}${job.error || ''}${job.done ? ` ${kept}.` : ''}`;
  else if (state === 'cancelled' && job) status = `Stopped at part ${part} of ${job.total}. ${kept}.`;
  else if (state === 'missing') status = "Voice Book audio isn't on this device — Regenerate";
  else if (state === 'loading') status = 'Opening the Voice Book…';
  else if (state === 'sealed') status = 'This letter is still sealed. Its Voice Book can be recorded once it opens.';

  const progressPct = job && job.total ? Math.round(((job.done + (state === 'running' ? 0.35 : 0)) / job.total) * 100) : 0;
  const playPct = total > 0 ? Math.min(100, (time / total) * 100) : 0;

  // ---- Pieces ----------------------------------------------------------------------------------------
  const pill = outOfSync && (state === 'ready' || state === 'missing') ? (
    <button type="button" className="diary-voice-pill" onClick={askRegenerate}>Text edited · Out of sync — Regenerate Voice</button>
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
  const listenControls = (
    <>
      <button type="button" className="diary-icon-btn diary-voice-skip" aria-label="Back 10 seconds" disabled={state !== 'ready'} onClick={() => seekTo(time - SKIP_SECONDS)}>
        <RotateCcw size={19} aria-hidden="true" /><span aria-hidden="true">10</span>
      </button>
      {layout === 'spread' && playButton}
      <button type="button" className="diary-icon-btn diary-voice-skip" aria-label="Forward 10 seconds" disabled={state !== 'ready'} onClick={() => seekTo(time + SKIP_SECONDS)}>
        <RotateCw size={19} aria-hidden="true" /><span aria-hidden="true">10</span>
      </button>
    </>
  );
  const extraControls = (
    <>
      <button type="button" className="diary-voice-speed" aria-label="Playback speed" title={`Playback speed: ${rateLabel(rate)}`} onClick={cycleRate}>{rateLabel(rate)}</button>
      {switchButton('Auto-turn pages', 'Auto-turn', autoTurn, () => onUpdatePrefs({ autoTurnPages: !autoTurn }))}
      <button type="button" className="diary-icon-btn" aria-label="Download .wav" title={`Download ${fileName}`} disabled={!blob} onClick={download}>
        <Download size={19} aria-hidden="true" />
      </button>
      <button type="button" className="diary-icon-btn" aria-label="Regenerate" title="Record this entry again" disabled={Boolean(book.busyElsewhere)} onClick={askRegenerate}>
        <RefreshCw size={18} aria-hidden="true" />
      </button>
    </>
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
    ? createPortal(<RegenerateConfirm name={name} onConfirm={regenerate} onCancel={() => setConfirming(false)} />, confirmHost)
    : null;
  const voiceLine = state === 'ready' && narration ? `${narration.voiceLabel}${recordedOn ? ` · recorded ${recordedOn}` : ''}` : book.voice.voiceLabel;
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
      body = <>{listenControls}{timeline}{extraControls}</>;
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
          <button type="button" className="diary-btn diary-btn-primary" onClick={book.generate}><RotateCcw size={16} aria-hidden="true" />Retry part {part}</button>
          <button type="button" className="diary-btn" onClick={book.dismiss}>Cancel</button>
        </>
      );
    } else if (state === 'idle' || state === 'cancelled') {
      body = (
        <>
          <button type="button" className="diary-btn diary-btn-primary diary-voice-generate" disabled={Boolean(book.busyElsewhere)} onClick={book.generate}>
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
          <button type="button" className="diary-btn diary-btn-primary" disabled={Boolean(book.busyElsewhere)} onClick={regenerate}><RefreshCw size={16} aria-hidden="true" />Regenerate</button>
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
          <span className="diary-voicebar-spacer" />
          {pill}
          <button type="button" className="diary-icon-btn diary-voicebar-close" aria-label="Close Voice Book" title="Close Voice Book" onClick={closeBar}><X size={18} aria-hidden="true" /></button>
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
    line2 = state === 'loading' ? status : `${formatAudioDuration(time)} / ${formatAudioDuration(total)}${outOfSync ? ' · Out of sync' : ''}`;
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
      <button type="button" className="diary-voice-play" aria-label={`Retry part ${part}`} onClick={book.generate}>
        <RotateCcw size={18} aria-hidden="true" />
      </button>
    );
    line1 = job?.gating ? 'Voice Book needs Settings' : `Part ${part} of ${job?.total || 0} didn't record`;
    line2 = job?.error || '';
  } else if (state === 'idle' || state === 'cancelled') {
    primary = (
      <button type="button" className="diary-voice-play" aria-label={generateLabel} disabled={Boolean(book.busyElsewhere)} onClick={book.generate}>
        <Mic size={18} aria-hidden="true" />
      </button>
    );
    line1 = state === 'cancelled' ? 'Voice Book paused' : generateLabel;
    line2 = state === 'cancelled' && job && !busyNote ? `${job.done} of ${job.total} parts kept · tap the mic to go on` : busyNote || `In ${book.voice.voiceLabel} · about ${minutes} min`;
  } else if (state === 'missing') {
    primary = (
      <button type="button" className="diary-voice-play" aria-label="Regenerate" disabled={Boolean(book.busyElsewhere)} onClick={regenerate}>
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
          <div className="diary-voicebar-row">{listenControls}{extraControls}</div>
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
