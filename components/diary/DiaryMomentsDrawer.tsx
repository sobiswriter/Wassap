import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Pause, Play, Trash2, Upload } from 'lucide-react';
import type { Chat, DiaryAudioPin, DiaryPhotoMoment } from '../../types';
import { collectChatSharedMedia, type SharedMediaItem } from '../../utils/chatMedia';
import { compressImage } from '../../utils/imageCompressor';
import { convertAudioTo24kMonoWav } from '../../utils/audioResampler';
import { formatAudioDuration } from '../../utils/audio';
import { getMedia } from '../../utils/storage';
import {
  clipDiaryText,
  collectChatVoiceClips,
  createDiaryAssetId,
  diaryAudioKey,
  diaryPhotoKey,
  formatDiaryDate,
  splitDiaryParagraphs,
  stripDiaryMarkdown,
  type DiaryVoiceClipSource,
} from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DiaryRadioGroup } from './DiaryAppearancePopover';
import { DiarySheet } from './DiarySheet';
import { claimDiaryAudio, releaseDiaryAudio, useDiaryMedia } from './useDiaryMedia';
import { CameraCaptureModal } from '../CameraCaptureModal';

// Scrapbook moments: Polaroid photos and cassette voice clips pressed into an entry (D8, D10, D11, D12).

type FrameStyle = NonNullable<DiaryPhotoMoment['frameStyle']>;

export type DiaryMomentDraft =
  | { kind: 'photo'; moment: DiaryPhotoMoment; data: string }
  | { kind: 'audio'; pin: DiaryAudioPin; data: string };

const FRAME_OPTIONS: Array<{ value: FrameStyle; label: string }> = [
  { value: 'polaroid', label: 'Polaroid' },
  { value: 'polaroid-black', label: 'Dark Instant' },
  { value: 'polaroid-pastel', label: 'Blush Instant' },
  { value: 'washi', label: 'Washi Tape' },
  { value: 'film-strip', label: 'Film Strip' },
  { value: 'photo-corners', label: 'Album Corners' },
  { value: 'notebook-clip', label: 'Paperclip' },
  { value: 'stamp', label: 'Postage Stamp' },
  { value: 'minimal', label: 'Minimal' },
];
const FRAME_LABEL: Record<FrameStyle, string> = {
  polaroid: 'Polaroid',
  'polaroid-black': 'Dark Instant',
  'polaroid-pastel': 'Blush Instant',
  washi: 'Washi Tape',
  'film-strip': 'Film Strip',
  'photo-corners': 'Album Corners',
  'notebook-clip': 'Paperclip',
  minimal: 'Minimal',
  stamp: 'Postage Stamp',
};

const tiltFor = (frame: FrameStyle) => {
  const range = frame === 'polaroid' || frame === 'polaroid-black' || frame === 'polaroid-pastel' ? 3
    : frame === 'washi' || frame === 'notebook-clip' ? 2
    : 0;
  return range ? Math.round((Math.random() * 2 - 1) * range * 10) / 10 : 0;
};

/** "9:41 PM" from a stored message timestamp (display strings pass through, ISO instants are formatted). */
export function formatClipTime(timestamp: string | undefined): string {
  if (!timestamp) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(timestamp)) {
    const date = new Date(timestamp);
    return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  }
  return timestamp;
}

const readAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const head = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mime = /^data:([^;,]+)/.exec(head)?.[1] || 'application/octet-stream';
  if (!/;base64/i.test(head)) return new Blob([decodeURIComponent(body)], { type: mime });
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** D11: clips become 24 kHz mono WAV; when the browser can't decode one, the original audio is kept. */
async function prepareClip(source: Blob): Promise<{ data: string; durationSec?: number }> {
  try {
    const result = await convertAudioTo24kMonoWav(source);
    return { data: result.dataUrl, durationSec: result.durationSec };
  } catch {
    return { data: await readAsDataUrl(source) };
  }
}

/** A shared chat photo, copied and compressed for the diary (D10: never a reference to chat media). */
export async function loadSharedPhoto(item: Pick<SharedMediaItem, 'inlineSrc' | 'mediaId'>): Promise<string> {
  const source = item.inlineSrc || (item.mediaId ? await getMedia(item.mediaId) : null);
  if (!source) throw new Error('missing');
  return compressImage(source, 1280, 0.85);
}

export const getChatPhotos = (chat: Chat, limit = 60) =>
  collectChatSharedMedia(chat).media.filter(item => !item.isVideo).sort((a, b) => b.sortOrder - a.sortOrder).slice(0, limit);

// ---------------------------------------------------------------------------
// Rendering in the book
// ---------------------------------------------------------------------------

interface DiaryPhotoFrameProps {
  moment: DiaryPhotoMoment;
  /** A not-yet-stored image (composer preview); otherwise the photo loads from IndexedDB. */
  src?: string;
  onOpen?: () => void;
  /** On the page: the photo starts under a dark instant-film layer that the page moments fade out. */
  develop?: boolean;
}

export const DiaryPhotoFrame: React.FC<DiaryPhotoFrameProps> = ({ moment, src: override, onOpen, develop }) => {
  const stored = useDiaryMedia(override ? null : moment.mediaId);
  const src = override || stored;
  const frame: FrameStyle = moment.frameStyle || 'polaroid';
  const tilt = Math.max(-4, Math.min(4, Number(moment.rotation) || 0));
  const caption = moment.caption?.trim();
  const taken = moment.takenLabel?.trim();
  return (
    <figure className={`diary-photo diary-photo-${frame}`} style={{ ['--diary-tilt' as string]: `${tilt}deg` } as React.CSSProperties} data-moment-id={moment.id}>
      {frame === 'washi' && (
        <>
          <span className="diary-photo-tape diary-photo-tape-a" aria-hidden="true" />
          <span className="diary-photo-tape diary-photo-tape-b" aria-hidden="true" />
        </>
      )}
      {frame === 'photo-corners' && (
        <>
          <span className="diary-photo-corner diary-photo-corner-tl" aria-hidden="true" />
          <span className="diary-photo-corner diary-photo-corner-tr" aria-hidden="true" />
          <span className="diary-photo-corner diary-photo-corner-br" aria-hidden="true" />
          <span className="diary-photo-corner diary-photo-corner-bl" aria-hidden="true" />
        </>
      )}
      {frame === 'notebook-clip' && <span className="diary-photo-clip" aria-hidden="true" />}
      <div className="diary-photo-window">
        {src ? (
          onOpen ? (
            <button type="button" className="diary-photo-open" aria-label={caption ? `Open photo: ${caption}` : 'Open photo'} onClick={onOpen}>
              <img src={src} alt="" draggable={false} />
            </button>
          ) : <img src={src} alt={caption || ''} draggable={false} />
        ) : (
          <span className="diary-photo-missing">{src === null ? 'Photo not on this device' : ''}</span>
        )}
        {develop && src !== null && <span className="diary-photo-develop" data-moment-id={moment.id} aria-hidden="true" />}
      </div>
      {(frame === 'polaroid' || frame === 'polaroid-black' || frame === 'polaroid-pastel' || caption || taken) && (
        <figcaption>
          {caption && <span className="diary-photo-caption"><DiaryText text={caption} /></span>}
          {taken && <span className="diary-photo-taken"><DiaryText text={taken} /></span>}
        </figcaption>
      )}
    </figure>
  );
};

const CassetteArt: React.FC<{ spinning: boolean }> = ({ spinning }) => (
  <svg className={`diary-cassette${spinning ? ' diary-cassette-spin' : ''}`} width="34" height="24" viewBox="0 0 34 24" aria-hidden="true">
    <rect x="1" y="1" width="32" height="22" rx="3" fill="currentColor" fillOpacity=".14" stroke="currentColor" strokeWidth="1.2" />
    <rect x="6" y="5" width="22" height="9" rx="4.5" fill="none" stroke="currentColor" strokeWidth="1" />
    <g className="diary-reel"><circle cx="11" cy="9.5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.1" /><path d="M11 7.4v4.2M8.9 9.5h4.2" stroke="currentColor" strokeWidth=".9" /></g>
    <g className="diary-reel"><circle cx="23" cy="9.5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.1" /><path d="M23 7.4v4.2M20.9 9.5h4.2" stroke="currentColor" strokeWidth=".9" /></g>
    <path d="M8 23l2.5-5h13l2.5 5" fill="none" stroke="currentColor" strokeWidth="1" />
  </svg>
);

/** The vintage cassette pill: plays the clip from IndexedDB and pauses any other diary sound. */
export const DiaryAudioPinPill: React.FC<{ pin: DiaryAudioPin }> = ({ pin }) => {
  const src = useDiaryMedia(pin.mediaId);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => () => {
    const audio = audioRef.current;
    if (audio) { audio.pause(); releaseDiaryAudio(audio); }
  }, []);
  if (src === null) {
    return (
      <span className="diary-pin diary-pin-missing" role="note">
        <CassetteArt spinning={false} />
        <span className="diary-pin-label">Clip not on this device · <DiaryText text={pin.label} /></span>
      </span>
    );
  }
  const toggle = () => {
    if (!src) return;
    let audio = audioRef.current;
    if (!audio) {
      const element = new Audio(src);
      element.preload = 'auto';
      element.addEventListener('play', () => setPlaying(true));
      element.addEventListener('pause', () => setPlaying(false));
      element.addEventListener('ended', () => { setPlaying(false); setElapsed(0); releaseDiaryAudio(element); });
      element.addEventListener('timeupdate', () => setElapsed(element.currentTime));
      audioRef.current = element;
      audio = element;
    }
    if (audio.paused) {
      claimDiaryAudio(audio);
      void audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  };
  const total = Number.isFinite(pin.durationSec) ? (pin.durationSec as number) : 0;
  const showTime = total > 0 || elapsed > 0;
  // The tape winds across the pill while it plays (a scaleX fill, eased by a CSS transition).
  const length = total || audioRef.current?.duration || 0;
  const progress = length > 0 && (playing || elapsed > 0) ? Math.min(1, elapsed / length) : 0;
  return (
    <button
      type="button"
      className="diary-pin"
      data-playing={playing ? 'true' : undefined}
      aria-label={`${playing ? 'Pause' : 'Play'} voice clip: ${pin.label}`}
      disabled={src === undefined}
      onClick={toggle}
      style={{ ['--diary-pin-progress' as string]: progress.toFixed(3) } as React.CSSProperties}
    >
      <span className="diary-pin-fill" aria-hidden="true" />
      <CassetteArt spinning={playing} />
      <span className="diary-pin-play" aria-hidden="true" key={playing ? 'pause' : 'play'}>{playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}</span>
      <span className="diary-pin-label"><DiaryText text={pin.label} /></span>
      {showTime && <span className="diary-pin-time">{formatAudioDuration(playing || elapsed > 0 ? elapsed : total)}</span>}
    </button>
  );
};

// ---------------------------------------------------------------------------
// Pickers
// ---------------------------------------------------------------------------

const ChatThumb: React.FC<{ item: SharedMediaItem }> = ({ item }) => {
  const stored = useDiaryMedia(item.inlineSrc ? null : item.mediaId);
  const src = item.inlineSrc || stored;
  return src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <span className="diary-thumb-empty" aria-hidden="true" />;
};

/** The persona chat's photos, newest first (also used by the cover editor). */
export const DiaryChatPhotoGrid: React.FC<{ chat: Chat; busyId?: string | null; onPick: (item: SharedMediaItem) => void }> = ({ chat, busyId, onPick }) => {
  const photos = useMemo(() => getChatPhotos(chat), [chat]);
  if (!photos.length) return <p className="diary-hint">No photos in this chat yet. You can upload one from this device.</p>;
  return (
    <div className="diary-thumb-grid" role="list">
      {photos.map(item => (
        <div role="listitem" key={item.id}>
          <button
            type="button"
            className="diary-thumb"
            aria-label={`Photo from ${item.senderName}${item.date ? `, ${formatDiaryDate(item.date, 'medium')}` : ''}`}
            aria-busy={busyId === item.id}
            disabled={Boolean(busyId)}
            onClick={() => onPick(item)}
          >
            <ChatThumb item={item} />
          </button>
        </div>
      ))}
    </div>
  );
};

const MomentThumb: React.FC<{ moment: DiaryPhotoMoment; src?: string }> = ({ moment, src }) => {
  const stored = useDiaryMedia(src ? null : moment.mediaId);
  const shown = src || stored;
  return <span className="diary-moment-thumb">{shown ? <img src={shown} alt="" draggable={false} /> : null}</span>;
};

const toPlacement = (value: string): number | undefined => (value === 'top' ? 0 : value === 'end' ? undefined : Number(value));

function placementLabel(after: number | undefined, kind: 'photo' | 'audio'): string {
  if (after === undefined) return kind === 'photo' ? 'Gallery page at end' : 'End of entry';
  return after === 0 ? 'Top of entry' : `After paragraph ${after}`;
}

const PlacementSelect: React.FC<{ id: string; value: string; paragraphs: string[]; kind: 'photo' | 'audio'; onChange: (value: string) => void }> = ({ id, value, paragraphs, kind, onChange }) => (
  <div className="diary-field">
    <label htmlFor={id}>Placement</label>
    <select id={id} className="diary-select" value={value} onChange={event => onChange(event.target.value)}>
      <option value="top">Top of entry</option>
      {paragraphs.map((paragraph, index) => (
        <option key={index} value={String(index + 1)}>
          {`After paragraph ${index + 1} · ${clipDiaryText(stripDiaryMarkdown(paragraph).replace(/\s+/g, ' '), 34)}`}
        </option>
      ))}
      <option value="end">{kind === 'photo' ? 'Gallery page at end' : 'End of entry'}</option>
    </select>
  </div>
);

interface PhotoDraft { data: string; sourceMessageId?: string; caption: string; taken: string; frame: FrameStyle; placement: string }
interface ClipDraft { data: string; durationSec?: number; sourceMessageId?: string; label: string; placement: string }

interface DiaryMomentsDrawerProps {
  chat: Chat;
  /** The entry the moments belong to (the composer passes its pre-generated id). */
  entryId: string;
  summary: string;
  photoMoments: DiaryPhotoMoment[];
  audioPins: DiaryAudioPin[];
  /** Data URLs of moments that are not stored yet (the composer stores them with the entry). */
  pendingData?: Record<string, string>;
  initialTab?: 'photos' | 'audio';
  /** Live mode stores and commits immediately; pending mode keeps the draft until Save entry. */
  onAdd: (draft: DiaryMomentDraft) => boolean | Promise<boolean>;
  onRemove: (kind: 'photo' | 'audio', id: string) => void;
  onClose: () => void;
}

export const DiaryMomentsDrawer: React.FC<DiaryMomentsDrawerProps> = ({ chat, entryId, summary, photoMoments, audioPins, pendingData, initialTab = 'photos', onAdd, onRemove, onClose }) => {
  const [tab, setTab] = useState<'photos' | 'audio'>(initialTab);
  const [busy, setBusy] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [photo, setPhoto] = useState<PhotoDraft | null>(null);
  const [clip, setClip] = useState<ClipDraft | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const clipInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const paragraphs = useMemo(() => splitDiaryParagraphs(summary), [summary]);
  const clips = useMemo(() => collectChatVoiceClips(chat).slice(0, 40), [chat]);

  const begin = (key: string) => { setBusy(key); setError(''); setStatus(''); };
  const finish = () => { if (mounted.current) setBusy(null); };

  const startPhoto = async (key: string, load: () => Promise<string>, extra: Partial<PhotoDraft> = {}) => {
    begin(key);
    try {
      const data = await load();
      if (mounted.current) setPhoto({ data, caption: '', taken: '', frame: 'polaroid', placement: paragraphs.length >= 2 ? '1' : 'end', ...extra });
    } catch {
      if (mounted.current) setError("That photo couldn't be opened on this device. Try another one.");
    } finally { finish(); }
  };

  const pickChatPhoto = (item: SharedMediaItem) => void startPhoto(item.id, () => loadSharedPhoto(item), {
    sourceMessageId: item.messageId,
    taken: [item.date ? formatDiaryDate(item.date, 'medium') : '', formatClipTime(item.timestamp)].filter(Boolean).join(', '),
  });

  const savePhoto = async () => {
    if (!photo || busy) return;
    const id = createDiaryAssetId('p');
    const moment: DiaryPhotoMoment = { id, mediaId: diaryPhotoKey(entryId, id), frameStyle: photo.frame, createdAt: new Date().toISOString() };
    const tilt = tiltFor(photo.frame);
    if (tilt) moment.rotation = tilt;
    if (photo.caption.trim()) moment.caption = photo.caption.trim();
    if (photo.taken.trim()) moment.takenLabel = photo.taken.trim();
    const after = toPlacement(photo.placement);
    if (after !== undefined) moment.afterParagraph = after;
    if (photo.sourceMessageId) moment.sourceMessageId = photo.sourceMessageId;
    begin('save');
    const ok = await onAdd({ kind: 'photo', moment, data: photo.data });
    if (!mounted.current) return;
    setBusy(null);
    if (ok) { setPhoto(null); setStatus('Photo pressed onto the page.'); }
    else setError("Couldn't keep that photo. Your device storage may be full.");
  };

  const clipLabel = (source: DiaryVoiceClipSource) =>
    [source.senderName, [source.date ? formatDiaryDate(source.date, 'short') : '', formatClipTime(source.timestamp)].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

  const pickChatClip = async (source: DiaryVoiceClipSource) => {
    begin(source.messageId);
    try {
      const raw = source.inlineSrc || (source.mediaId ? await getMedia(source.mediaId) : null);
      if (!raw) throw new Error('missing');
      const prepared = await prepareClip(dataUrlToBlob(raw));
      if (mounted.current) setClip({ data: prepared.data, durationSec: prepared.durationSec ?? source.durationSec, sourceMessageId: source.messageId, label: clipLabel(source).slice(0, 60), placement: 'end' });
    } catch {
      if (mounted.current) setError("That voice note isn't on this device any more.");
    } finally { finish(); }
  };

  const uploadClip = async (file?: File) => {
    if (!file) return;
    begin('upload-clip');
    try {
      const prepared = await prepareClip(file);
      if (mounted.current) setClip({ data: prepared.data, durationSec: prepared.durationSec, label: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Voice clip', placement: 'end' });
    } catch {
      if (mounted.current) setError("That clip couldn't be read. Try an MP3, M4A, OGG or WAV file.");
    } finally { finish(); }
  };

  const saveClip = async () => {
    if (!clip || busy) return;
    const id = createDiaryAssetId('a');
    const pin: DiaryAudioPin = { id, mediaId: diaryAudioKey(entryId, id), label: clip.label.trim() || 'Voice clip', createdAt: new Date().toISOString() };
    if (Number.isFinite(clip.durationSec)) pin.durationSec = Math.round((clip.durationSec as number) * 10) / 10;
    const after = toPlacement(clip.placement);
    if (after !== undefined) pin.afterParagraph = after;
    if (clip.sourceMessageId) pin.sourceMessageId = clip.sourceMessageId;
    begin('save');
    const ok = await onAdd({ kind: 'audio', pin, data: clip.data });
    if (!mounted.current) return;
    setBusy(null);
    if (ok) { setClip(null); setStatus('Voice clip pinned to the page.'); }
    else setError("Couldn't keep that clip. Your device storage may be full.");
  };

  const selectTab = (next: 'photos' | 'audio') => { setTab(next); setError(''); setStatus(''); };

  return (
    <DiarySheet label="Add moments" heading="Photos & voice clips" closeLabel="Close moments" onClose={onClose} animated className="diary-moments-sheet">
      <div className="diary-segmented diary-moments-tabs" role="tablist" aria-label="Moment type">
        <button type="button" role="tab" id="diary-moments-tab-photos" aria-controls="diary-moments-panel" aria-selected={tab === 'photos'} className="diary-chip" aria-pressed={tab === 'photos'} onClick={() => selectTab('photos')}>Photos</button>
        <button type="button" role="tab" id="diary-moments-tab-audio" aria-controls="diary-moments-panel" aria-selected={tab === 'audio'} className="diary-chip" aria-pressed={tab === 'audio'} onClick={() => selectTab('audio')}>Voice clips</button>
      </div>
      <div id="diary-moments-panel" role="tabpanel" aria-labelledby={`diary-moments-tab-${tab}`} className="diary-moments-panel">
        {(busy && busy !== 'save') && <p className="diary-loading-line" role="status">{tab === 'photos' ? 'Developing the photo…' : 'Winding the tape…'}</p>}
        {status && <p className="diary-hint diary-moments-status" role="status">{status}</p>}
        {error && <p className="diary-error" role="alert">{error}</p>}

        {tab === 'photos' ? (
          <>
            {photoMoments.length > 0 && (
              <ul className="diary-moment-list" aria-label="Photos in this entry">
                {photoMoments.map(moment => (
                  <li key={moment.id}>
                    <MomentThumb moment={moment} src={pendingData?.[moment.mediaId]} />
                    <span className="diary-moment-list-text">
                      <strong><DiaryText text={moment.caption?.trim() || FRAME_LABEL[moment.frameStyle || 'polaroid']} /></strong>
                      <span className="diary-hint">{placementLabel(moment.afterParagraph, 'photo')}</span>
                    </span>
                    <button type="button" className="diary-icon-btn" aria-label={`Remove photo${moment.caption ? `: ${moment.caption}` : ''}`} onClick={() => onRemove('photo', moment.id)}>
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {photo ? (
              <div className="diary-moment-form">
                <div className="diary-moment-preview">
                  <DiaryPhotoFrame moment={{ id: 'preview', mediaId: '', frameStyle: photo.frame, caption: photo.caption, takenLabel: photo.taken, rotation: photo.frame === 'polaroid' || photo.frame === 'polaroid-black' || photo.frame === 'polaroid-pastel' ? -2 : 0, createdAt: '' }} src={photo.data} />
                </div>
                <div className="diary-field">
                  <span className="diary-field-label">Frame</span>
                  <DiaryRadioGroup<FrameStyle> label="Frame" options={FRAME_OPTIONS} value={photo.frame} onChange={frame => setPhoto(current => (current ? { ...current, frame } : current))} className="diary-segmented" />
                </div>
                <div className="diary-field">
                  <label htmlFor="diary-moment-caption">Caption</label>
                  <input id="diary-moment-caption" className="diary-input" value={photo.caption} maxLength={90} placeholder="The window seat, still warm" onChange={event => { const caption = event.target.value; setPhoto(current => (current ? { ...current, caption } : current)); }} />
                </div>
                <div className="diary-field">
                  <label htmlFor="diary-moment-taken">Taken label</label>
                  <input id="diary-moment-taken" className="diary-input" value={photo.taken} maxLength={60} placeholder="Cafe window, 4:15 PM" onChange={event => { const taken = event.target.value; setPhoto(current => (current ? { ...current, taken } : current)); }} />
                </div>
                <PlacementSelect id="diary-moment-placement" kind="photo" value={photo.placement} paragraphs={paragraphs} onChange={placement => setPhoto(current => (current ? { ...current, placement } : current))} />
                <div className="diary-moment-actions">
                  <button type="button" className="diary-btn" onClick={() => setPhoto(null)} disabled={busy === 'save'}>Choose another</button>
                  <button type="button" className="diary-btn diary-btn-primary" onClick={() => void savePhoto()} disabled={Boolean(busy)}>Save moment</button>
                </div>
              </div>
            ) : (
              <>
                <div className="diary-moment-sources">
                  <button type="button" className="diary-btn" onClick={() => photoInput.current?.click()} disabled={Boolean(busy)}><Upload size={16} aria-hidden="true" />Upload photo</button>
                  <button type="button" className="diary-btn" onClick={() => setShowCamera(true)} disabled={Boolean(busy)}><Camera size={16} aria-hidden="true" />Take photo</button>
                  <input ref={photoInput} type="file" accept="image/*" hidden data-testid="diary-photo-input" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void startPhoto('upload', () => compressImage(file, 1280, 0.85)); }} />
                </div>
                {showCamera && (
                  <CameraCaptureModal
                    title="Capture diary moment"
                    chatName={chat.name}
                    primaryActionLabel="Use moment"
                    onCapture={(_dataUrl, file) => {
                      void startPhoto('upload', () => compressImage(file, 1280, 0.85));
                    }}
                    onClose={() => setShowCamera(false)}
                  />
                )}
                <section aria-label="From chat media" className="diary-moment-section">
                  <h3 className="diary-field-label">From chat media</h3>
                  <DiaryChatPhotoGrid chat={chat} busyId={busy} onPick={pickChatPhoto} />
                </section>
              </>
            )}
          </>
        ) : (
          <>
            {audioPins.length > 0 && (
              <ul className="diary-moment-list" aria-label="Voice clips in this entry">
                {audioPins.map(pin => (
                  <li key={pin.id}>
                    <span className="diary-moment-thumb diary-moment-thumb-audio" aria-hidden="true"><CassetteArt spinning={false} /></span>
                    <span className="diary-moment-list-text">
                      <strong><DiaryText text={pin.label} /></strong>
                      <span className="diary-hint">{[placementLabel(pin.afterParagraph, 'audio'), pin.durationSec ? formatAudioDuration(pin.durationSec) : ''].filter(Boolean).join(' · ')}</span>
                    </span>
                    <button type="button" className="diary-icon-btn" aria-label={`Remove clip: ${pin.label}`} onClick={() => onRemove('audio', pin.id)}>
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {clip ? (
              <div className="diary-moment-form">
                <audio className="diary-clip-preview" src={clip.data} controls preload="metadata" aria-label="Preview clip" />
                <div className="diary-field">
                  <label htmlFor="diary-clip-label">Label</label>
                  <input id="diary-clip-label" className="diary-input" value={clip.label} maxLength={60} placeholder="Her laugh at 1:30 AM" onChange={event => { const label = event.target.value; setClip(current => (current ? { ...current, label } : current)); }} />
                </div>
                <PlacementSelect id="diary-clip-placement" kind="audio" value={clip.placement} paragraphs={paragraphs} onChange={placement => setClip(current => (current ? { ...current, placement } : current))} />
                <div className="diary-moment-actions">
                  <button type="button" className="diary-btn" onClick={() => setClip(null)} disabled={busy === 'save'}>Choose another</button>
                  <button type="button" className="diary-btn diary-btn-primary" onClick={() => void saveClip()} disabled={Boolean(busy)}>Pin audio</button>
                </div>
              </div>
            ) : (
              <>
                <div className="diary-moment-sources">
                  <button type="button" className="diary-btn" onClick={() => clipInput.current?.click()} disabled={Boolean(busy)}><Upload size={16} aria-hidden="true" />Upload clip</button>
                  <input ref={clipInput} type="file" accept="audio/*" hidden data-testid="diary-clip-input" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void uploadClip(file); }} />
                </div>
                <section aria-label="From chat voice notes" className="diary-moment-section">
                  <h3 className="diary-field-label">From chat voice notes</h3>
                  {clips.length ? (
                    <ul className="diary-clip-list">
                      {clips.map(source => (
                        <li key={source.messageId}>
                          <button type="button" className="diary-clip-row" disabled={Boolean(busy)} aria-busy={busy === source.messageId} onClick={() => void pickChatClip(source)}>
                            <CassetteArt spinning={busy === source.messageId} />
                            <span>
                              <strong><DiaryText text={clipLabel(source)} /></strong>
                              {source.text?.trim() && <span className="diary-hint"><DiaryText text={clipDiaryText(source.text.trim(), 70)} /></span>}
                            </span>
                            {source.durationSec ? <span className="diary-clip-time">{formatAudioDuration(source.durationSec)}</span> : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="diary-hint">No voice notes in this chat yet. You can upload a clip from this device.</p>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </DiarySheet>
  );
};
