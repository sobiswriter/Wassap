import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Feather, Highlighter, ImagePlus } from 'lucide-react';
import type { AppSettings, Chat, DiaryHighlight, DiaryPhotoMoment, Message } from '../../types';
import { getAppDateKey, getMessageDateKey } from '../../utils/dates';
import {
  clipDiaryText,
  createDiaryAssetId,
  diaryPhotoKey,
  formatDiaryDate,
  formatDiaryEntryDate,
  isDiaryBodyHidden,
  isDiaryDateKey,
  isNotebookLocked,
  readDiaryPrefs,
  resolveEntryTheme,
  sortDiaryEntries,
} from '../../utils/diary';
import { compressImage } from '../../utils/imageCompressor';
import { deleteMedia, getMedia, saveMedia } from '../../utils/storage';
import { DiaryRadioGroup } from './DiaryAppearancePopover';
import { DiarySheet } from './DiarySheet';
import { highlightColorOptions } from './DiaryHighlightSheet';
import { formatClipTime } from './DiaryMomentsDrawer';
import { primeDiaryMedia } from './useDiaryMedia';
import type { DiaryStudioRequest, UpdateDiaryChat } from './diaryStudioTypes';
import './diaryThemes.css';

type HighlightColor = NonNullable<DiaryHighlight['color']>;

interface DiarySaveFromChatModalProps {
  request: { chatId: string; messageIds: string[] };
  chats: Chat[];
  settings: AppSettings;
  onUpdateChat: UpdateDiaryChat;
  /** Opens Diary Studio (a prefilled composer, or the entry that was just added to). */
  onOpenStudio: (request: DiaryStudioRequest) => void;
  onClose: () => void;
}

const hasVoice = (message: Message) => Boolean(message.voiceMediaId || message.voiceAttachment || message.attachment?.type === 'audio');

/** Where a chat photo's pixels live: an inline data URL / link, or an IndexedDB media id. */
function photoSourceOf(message: Message): { inline?: string; mediaId?: string } | null {
  if (message.isDeleted || message.isSticker || message.isGif || message.attachment?.isGif) return null;
  const type = message.attachment?.type;
  if (type && type !== 'image') return null;
  const inline = [message.attachment?.data, message.image].find((value): value is string => typeof value === 'string' && Boolean(value) && !/^data:audio\//i.test(value));
  const rawId = message.attachment?.mediaId || message.mediaId;
  const mediaId = rawId && rawId !== message.voiceMediaId ? rawId : undefined;
  if (type === 'image' || inline || (mediaId && !type && !hasVoice(message))) return { inline, mediaId };
  return null;
}

async function resolvePhoto(message: Message): Promise<string> {
  const source = photoSourceOf(message);
  const stored = source?.mediaId ? await getMedia(source.mediaId) : null;
  const src = stored || source?.inline;
  if (!src) throw new Error('missing');
  return src;
}

/** "To Diary" from the chat selection bar: keep chosen words as highlights or photos as Polaroids. */
export const DiarySaveFromChatModal: React.FC<DiarySaveFromChatModalProps> = ({ request, chats, settings, onUpdateChat, onOpenStudio, onClose }) => {
  const chat = chats.find(item => item.id === request.chatId);
  const todayKey = getAppDateKey(settings);
  const prefs = useMemo(() => readDiaryPrefs(), []);
  const selected = useMemo(() => {
    const ids = new Set(request.messageIds);
    return (chat?.messages || []).filter(message => ids.has(message.id) && !message.isDeleted);
  }, [chat?.messages, request.messageIds]);
  const texts = useMemo(() => selected.filter(message => message.text?.trim() && !hasVoice(message) && !message.isEvent && !message.call), [selected]);
  const photos = useMemo(() => selected.filter(message => photoSourceOf(message)), [selected]);
  const entries = useMemo(
    () => (chat ? sortDiaryEntries(chat.memoryBubbles).reverse().filter(entry => !isDiaryBodyHidden(entry, todayKey, prefs)) : []),
    [chat, todayKey, prefs],
  );
  const defaultEntryId = useMemo(() => {
    const firstDate = selected.length ? getMessageDateKey(selected[0]) : '';
    const containing = entries.find(entry => entry.startDate <= firstDate && firstDate <= (entry.endDate || entry.startDate));
    return (containing || entries[0])?.id || '';
  }, [entries, selected]);
  const [entryId, setEntryId] = useState(defaultEntryId);
  const [color, setColor] = useState<HighlightColor>('amber');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ message: string; entryId: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const locked = Boolean(chat && isNotebookLocked(chat));
  const target = entries.find(entry => entry.id === entryId);

  // Escape closes the dialog (App's panel shortcuts never see it).
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      latestClose.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => latestClose.current(), 6500);
    return () => window.clearTimeout(timer);
  }, [done]);

  if (!chat || chat.isGroup) return null;
  const theme = resolveEntryTheme(null, chat.diaryNotebookMeta, prefs);
  const rootClass = `diary-bridge-root diary-theme-${theme} diary-font-literary-serif diary-size-m`;

  if (done) {
    return (
      <div className={`${rootClass} diary-bridge-passive`}>
        <div className="diary-toast-region" aria-live="polite">
          <div className="diary-toast">
            <span>{done.message}</span>
            <button type="button" className="diary-btn" onClick={() => onOpenStudio({ origin: 'chat', chatId: chat.id, intent: { type: 'read', bubbleId: done.entryId } })}>Open entry</button>
          </div>
        </div>
      </div>
    );
  }

  const appendToEntry = (change: Partial<Record<'highlights' | 'photoMoments', Array<DiaryHighlight | DiaryPhotoMoment>>>) => onUpdateChat(chat.id, current => ({
    ...current,
    memoryBubbles: (current.memoryBubbles || []).map(bubble => {
      if (bubble.id !== entryId) return bubble;
      const next = { ...bubble };
      if (change.highlights) next.highlights = [...(bubble.highlights || []), ...(change.highlights as DiaryHighlight[])];
      if (change.photoMoments) next.photoMoments = [...(bubble.photoMoments || []), ...(change.photoMoments as DiaryPhotoMoment[])];
      return next;
    }),
  }));

  const addHighlights = () => {
    if (!target || !texts.length || busy) return;
    setError('');
    const additions: DiaryHighlight[] = texts.map(message => ({ id: createDiaryAssetId('h'), quote: clipDiaryText(message.text.trim().replace(/\s+/g, ' '), 280), color }));
    if (!appendToEntry({ highlights: additions })) { setError("Couldn't save. Your device storage may be full."); return; }
    setDone({ message: `${additions.length === 1 ? 'A highlight was' : `${additions.length} highlights were`} kept in “${target.title}”`, entryId: target.id });
  };

  const addPolaroids = async () => {
    if (!target || !photos.length || busy) return;
    setBusy(true);
    setError('');
    const moments: DiaryPhotoMoment[] = [];
    const stored: string[] = [];
    for (const message of photos) {
      try {
        const data = await compressImage(await resolvePhoto(message), 1280, 0.85);
        const id = createDiaryAssetId('p');
        const mediaId = diaryPhotoKey(target.id, id);
        await saveMedia(mediaId, data);
        primeDiaryMedia(mediaId, data);
        stored.push(mediaId);
        const date = getMessageDateKey(message);
        const moment: DiaryPhotoMoment = {
          id,
          mediaId,
          frameStyle: 'polaroid',
          rotation: Math.round((Math.random() * 6 - 3) * 10) / 10,
          sourceMessageId: message.id,
          createdAt: new Date().toISOString(),
        };
        const taken = [isDiaryDateKey(date) ? formatDiaryDate(date, 'medium') : '', formatClipTime(message.timestamp)].filter(Boolean).join(', ');
        if (taken) moment.takenLabel = taken;
        if (message.text?.trim()) moment.caption = clipDiaryText(message.text.trim(), 90);
        moments.push(moment);
      } catch {
        // A photo that is no longer on this device is skipped.
      }
    }
    if (!mounted.current) return;
    setBusy(false);
    if (!moments.length) { setError("Those photos aren't on this device any more."); return; }
    if (!appendToEntry({ photoMoments: moments })) {
      for (const mediaId of stored) void deleteMedia(mediaId).catch(() => {});
      setError("Couldn't save. Your device storage may be full.");
      return;
    }
    setDone({ message: `${moments.length === 1 ? 'A Polaroid was' : `${moments.length} Polaroids were`} added to “${target.title}”`, entryId: target.id });
  };

  const startNewEntry = async () => {
    if (busy) return;
    setBusy(true);
    const dates = selected.map(message => getMessageDateKey(message)).filter(isDiaryDateKey).sort();
    const startDate = dates[0] || todayKey;
    const endDate = dates[dates.length - 1] || startDate;
    const summary = texts.map(message => `“${message.text.trim().replace(/\s*\n+\s*/g, ' ')}”`).join('\n\n');
    const photoSources: Array<{ src: string; caption?: string; sourceMessageId?: string }> = [];
    for (const message of photos) {
      try { photoSources.push({ src: await resolvePhoto(message), caption: message.text?.trim() || undefined, sourceMessageId: message.id }); }
      catch { /* skipped: not on this device */ }
    }
    if (!mounted.current) return;
    onOpenStudio({ origin: 'chat', chatId: chat.id, intent: { type: 'compose', prefill: { title: `${chat.name} - Cherished Moment`, startDate, endDate, summary, photoSources } } });
  };

  const counts = [
    texts.length ? `${texts.length} message${texts.length === 1 ? '' : 's'}` : '',
    photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className={rootClass}>
      <DiarySheet
        label="Save to Diary Studio"
        closeLabel="Close save to diary"
        onClose={onClose}
        animated
        footer={(
          <>
            <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="diary-btn diary-btn-primary" onClick={() => void startNewEntry()} disabled={busy || (!texts.length && !photos.length)}>
              <Feather size={16} aria-hidden="true" />New entry from selection
            </button>
          </>
        )}
      >
        <p className="diary-hint">{counts ? `Selected: ${counts}.` : 'These messages have no words or photos to keep.'}</p>
        {locked ? (
          <div className="diary-bridge-locked">
            <p>{chat.name}'s notebook is locked. Unlock it in Diary Studio to add to an entry, or start a new page from these messages.</p>
            <button type="button" className="diary-btn" onClick={() => onOpenStudio({ origin: 'chat', chatId: chat.id, intent: { type: 'read' } })}>Open Diary Studio</button>
          </div>
        ) : entries.length ? (
          <>
            <div className="diary-field diary-gap-top">
              <label htmlFor="diary-bridge-entry">Diary entry</label>
              <select id="diary-bridge-entry" className="diary-select" value={entryId} onChange={event => setEntryId(event.target.value)}>
                {entries.map(entry => <option key={entry.id} value={entry.id}>{`${entry.title} · ${formatDiaryEntryDate(entry, 'row')}`}</option>)}
              </select>
            </div>
            {texts.length > 0 && (
              <div className="diary-field">
                <span className="diary-field-label">Highlighter</span>
                <DiaryRadioGroup<HighlightColor> label="Highlight colour" options={highlightColorOptions()} value={color} onChange={setColor} className="diary-segmented" optionClassName="diary-chip diary-hl-option" />
              </div>
            )}
            <div className="diary-bridge-actions">
              <button type="button" className="diary-btn" onClick={addHighlights} disabled={busy || !texts.length || !target}>
                <Highlighter size={16} aria-hidden="true" />Add as highlight
              </button>
              <button type="button" className="diary-btn" onClick={() => void addPolaroids()} disabled={busy || !photos.length || !target}>
                <ImagePlus size={16} aria-hidden="true" />Add as Polaroid
              </button>
            </div>
            <p className="diary-hint">Highlights become pull-quote cards on the entry's last page. Polaroids go to its gallery page.</p>
          </>
        ) : (
          <p className="diary-hint diary-gap-top">{chat.name}'s journal has no entries yet. Start one from these messages.</p>
        )}
        {busy && <p className="diary-loading-line" role="status">Pressing them into the pages…</p>}
        {error && <p className="diary-error" role="alert">{error}</p>}
      </DiarySheet>
    </div>
  );
};
