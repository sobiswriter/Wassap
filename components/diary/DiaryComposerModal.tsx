import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Loader2, Mic, RotateCcw, Sparkles, X } from 'lucide-react';
import type { AppSettings, Chat, DiaryAudioPin, DiaryFontPreset, DiaryMoodId, DiaryPhotoMoment, DiaryStationeryThemeId, MemoryBubble, StoryGenerationOptions, UserProfile } from '../../types';
import { getGeminiDiaryEntry, isRawErrorMessage } from '../../services/geminiService';
import { formatDateRangeLabel, getDaysBetween, normalizeDateKey } from '../../utils/dates';
import {
  DIARY_ENTRY_TYPE_LABELS,
  classifyDiaryEntry,
  countDiaryWords,
  createDiaryAssetId,
  createDiaryEntryId,
  diaryPhotoKey,
  formatDiaryDate,
  formatDiaryEntryDate,
  shiftDiaryDateKey,
  getDefaultDiaryTitle,
  getLatestMessageDateKey,
  getMessagesInDiaryRange,
  isDiaryDateKey,
  isDiaryGenerationFailure,
  resolveEntryFont,
  resolveEntryTheme,
  toDiaryGenerationHistory,
  type DiaryPrefs,
} from '../../utils/diary';
import { DiaryBlockView, DiaryText, parseDiaryBlocks } from '../../utils/diaryMarkdown';
import { DIARY_FONTS, DIARY_FONT_ORDER, DIARY_MOODS, DIARY_THEMES, DIARY_THEME_ORDER } from '../../utils/diaryThemeTokens';
import { compressImage } from '../../utils/imageCompressor';
import { deleteMedia, saveMedia } from '../../utils/storage';
import { getAutoDiaryDuplicateNotice, resolveAutoDiaryThresholds } from '../../utils/autoDiary';
import { DiarySheet } from './DiarySheet';
import { DiaryRadioGroup } from './DiaryAppearancePopover';
import { DiaryWaxSeal } from './DiaryWaxSeal';
import { DiaryMomentsDrawer } from './DiaryMomentsDrawer';
import { DiaryStoryOptionsPanel } from './DiaryStoryOptionsPanel';
import { forgetDiaryMedia, primeDiaryMedia, useDiaryMedia } from './useDiaryMedia';
import type { DiaryComposerPrefill } from './diaryStudioTypes';

const WEATHER_SUGGESTIONS = ['Rainy night', 'Winter sun', 'Monsoon evening', 'Foggy morning'];
const ENVELOPE_SUGGESTIONS = ['Open on your birthday', 'Open when you miss me'];
type MoodChoice = DiaryMoodId | 'none';

const MOOD_OPTIONS = [
  { value: 'none' as MoodChoice, label: 'No mood', render: () => <><span className="diary-mood-none" aria-hidden="true" /><span>None</span></> },
  ...(Object.keys(DIARY_MOODS) as DiaryMoodId[]).map(id => ({
    value: id as MoodChoice,
    label: DIARY_MOODS[id].label,
    render: () => (
      <>
        <DiaryWaxSeal color={DIARY_MOODS[id].seal} glyph={id} size={30} />
        <span>{DIARY_MOODS[id].label}</span>
      </>
    ),
  })),
];

const sameIds = (a: Array<{ id: string }>, b: Array<{ id: string }>) => a.map(item => item.id).join('|') === b.map(item => item.id).join('|');

const ComposerThumb: React.FC<{ mediaId: string; pending?: string }> = ({ mediaId, pending }) => {
  const stored = useDiaryMedia(pending ? null : mediaId);
  const src = pending || stored;
  return <span className="diary-moment-thumb">{src ? <img src={src} alt="" draggable={false} /> : null}</span>;
};

interface DiaryComposerModalProps {
  chat: Chat;
  /** The entry being edited; absent for a new page. */
  entry?: MemoryBubble;
  aiMode?: boolean;
  prefill?: DiaryComposerPrefill;
  settings: AppSettings;
  user: UserProfile;
  prefs: DiaryPrefs;
  todayKey: string;
  /** Every entry id in use across notebooks, so a new id never collides. */
  takenIds: Set<string>;
  onSave: (entry: MemoryBubble, isNew: boolean) => boolean;
  onClose: () => void;
}

type PaperChoice = DiaryStationeryThemeId | 'default';
type FontChoice = DiaryFontPreset | 'default';

const splitTags = (value: string) => value.split(',').map(tag => tag.trim().replace(/^#/, '')).filter(Boolean);

/** A friendly line for the failure strings getGeminiDiaryEntry returns instead of throwing. */
function describeFailure(text: string): string {
  const value = (text || '').trim();
  if (!value) return 'The diary came back empty. Try again in a moment.';
  if (isRawErrorMessage(value) || value.startsWith('{') || value.includes('"error"')) return 'The diary writer hit a snag. Try again in a moment.';
  return value;
}

export const DiaryComposerModal: React.FC<DiaryComposerModalProps> = ({ chat, entry, aiMode, prefill, settings, user, prefs, todayKey, takenIds, onSave, onClose }) => {
  const initial = useMemo(() => {
    if (entry) {
      return {
        title: entry.title, start: entry.startDate, end: entry.endDate, body: entry.summary,
        location: entry.location || '', weather: entry.weather || '', chapter: entry.chapter || '', tags: entry.tags || [],
        paper: (entry.themeId || 'default') as PaperChoice, font: (entry.fontPreset || 'default') as FontChoice,
      };
    }
    const start = prefill?.startDate || (aiMode ? getLatestMessageDateKey(chat) || todayKey : todayKey);
    const end = prefill?.endDate && prefill.endDate >= start ? prefill.endDate : start;
    return {
      title: prefill?.title ?? (aiMode ? getDefaultDiaryTitle(chat.name, start, end) : ''),
      start, end, body: prefill?.summary || '', location: '', weather: '', chapter: '', tags: [] as string[],
      paper: 'default' as PaperChoice, font: 'default' as FontChoice,
    };
    // The form is seeded once when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [title, setTitle] = useState(initial.title);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [body, setBody] = useState(initial.body);
  const [location, setLocation] = useState(initial.location);
  const [weather, setWeather] = useState(initial.weather);
  const [chapter, setChapter] = useState(initial.chapter);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagDraft, setTagDraft] = useState('');
  const [paper, setPaper] = useState<PaperChoice>(initial.paper);
  const [font, setFont] = useState<FontChoice>(initial.font);
  const [pane, setPane] = useState<'write' | 'preview'>('write');
  const [aiWritten, setAiWritten] = useState(false);
  const [isStoryMode, setIsStoryMode] = useState(Boolean(prefill?.storyMode || prefill?.entryType === 'story' || (entry && classifyDiaryEntry(entry) === 'story')));
  const [storySourceKind, setStorySourceKind] = useState<'custom' | 'entry' | 'chat'>(
    prefill?.storySourceText ? 'custom' : 'chat',
  );
  const [storySourceEntryId, setStorySourceEntryId] = useState('');
  const [storySourceText, setStorySourceText] = useState(prefill?.storySourceText || '');
  const [storySourceLabel, setStorySourceLabel] = useState(prefill?.storySourceLabel || '');
  const [creativity, setCreativity] = useState(
    typeof prefill?.creativity === 'number' && Number.isFinite(prefill.creativity)
      ? Math.max(0, Math.min(1.5, prefill.creativity))
      : 0.9,
  );
  const [storyOptions, setStoryOptions] = useState<StoryGenerationOptions>(() => prefill?.storyOptions || {});
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState('');
  const [aiError, setAiError] = useState('');
  const [undoBody, setUndoBody] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const requestToken = useRef(0);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; requestToken.current += 1; }, []);

  // ---- Scrapbook, mood and time capsule (4B) ------------------------------------------------
  // The entry id exists from the start, so pending photos and clips already have their final `diary-*` keys.
  const [draftId] = useState(() => entry?.id || createDiaryEntryId(takenIds));
  const [mood, setMood] = useState<MoodChoice>(entry?.mood || 'none');
  const initialUnlock = entry?.unlockAt || shiftDiaryDateKey(todayKey, 30);
  const [capsuleOn, setCapsuleOn] = useState(Boolean(entry?.unlockAt));
  const [unlockAt, setUnlockAt] = useState(initialUnlock);
  const [envelope, setEnvelope] = useState(entry?.sealedPrompt || '');
  const [photos, setPhotos] = useState<DiaryPhotoMoment[]>(entry?.photoMoments || []);
  const [pins, setPins] = useState<DiaryAudioPin[]>(entry?.audioPins || []);
  // Data URLs of moments added here; nothing is written to IndexedDB until Save entry.
  const [pendingData, setPendingData] = useState<Record<string, string>>({});
  const [momentsTab, setMomentsTab] = useState<'photos' | 'audio' | null>(null);
  const [saving, setSaving] = useState(false);
  const [preparingPhotos, setPreparingPhotos] = useState(Boolean(prefill?.photoSources?.length));

  // Photos chosen in the chat ("New entry from selection") arrive as pending Polaroids for the gallery page.
  useEffect(() => {
    const sources = prefill?.photoSources || [];
    if (entry || !sources.length) return;
    let cancelled = false;
    (async () => {
      const added: DiaryPhotoMoment[] = [];
      const data: Record<string, string> = {};
      for (const source of sources) {
        try {
          const image = await compressImage(source.src, 1280, 0.85);
          const id = createDiaryAssetId('p');
          const moment: DiaryPhotoMoment = { id, mediaId: diaryPhotoKey(draftId, id), frameStyle: 'polaroid', rotation: Math.round((Math.random() * 6 - 3) * 10) / 10, createdAt: new Date().toISOString() };
          if (source.caption?.trim()) moment.caption = source.caption.trim().slice(0, 90);
          if (source.sourceMessageId) moment.sourceMessageId = source.sourceMessageId;
          added.push(moment);
          data[moment.mediaId] = image;
        } catch {
          // A photo that can't be read is simply left out of the new page.
        }
      }
      if (cancelled || !mounted.current) return;
      setPhotos(current => [...current, ...added]);
      setPendingData(current => ({ ...current, ...data }));
      setPreparingPhotos(false);
    })();
    return () => { cancelled = true; };
    // Seeded once when the composer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const removeMoment = (kind: 'photo' | 'audio', id: string) => {
    const item = kind === 'photo' ? photos.find(moment => moment.id === id) : pins.find(pin => pin.id === id);
    if (!item) return;
    if (kind === 'photo') setPhotos(current => current.filter(moment => moment.id !== id));
    else setPins(current => current.filter(pin => pin.id !== id));
    setPendingData(current => {
      if (!(item.mediaId in current)) return current;
      const next = { ...current };
      delete next[item.mediaId];
      return next;
    });
  };

  const dirty = title !== initial.title || start !== initial.start || end !== initial.end || body !== initial.body
    || location !== initial.location || weather !== initial.weather || chapter !== initial.chapter
    || tags.join('\u0001') !== initial.tags.join('\u0001') || tagDraft.trim() !== '' || paper !== initial.paper || font !== initial.font
    || mood !== (entry?.mood || 'none') || capsuleOn !== Boolean(entry?.unlockAt)
    || (capsuleOn && (unlockAt !== initialUnlock || envelope !== (entry?.sealedPrompt || '')))
    || !sameIds(photos, entry?.photoMoments || []) || !sameIds(pins, entry?.audioPins || []);

  const requestClose = () => {
    if (momentsTab) { setMomentsTab(null); return; }
    if (confirmDiscard) { setConfirmDiscard(false); return; }
    if (saving) return;
    if (dirty || generating) setConfirmDiscard(true);
    else onClose();
  };

  // Keep an untouched default title in step with the dates.
  const updateDates = (nextStart: string, nextEnd: string) => {
    const wasDefault = title === getDefaultDiaryTitle(chat.name, start, end);
    setStart(nextStart);
    setEnd(nextEnd);
    if (wasDefault && isDiaryDateKey(nextStart) && isDiaryDateKey(nextEnd) && nextEnd >= nextStart) setTitle(getDefaultDiaryTitle(chat.name, nextStart, nextEnd));
  };

  const meta = chat.diaryNotebookMeta;
  const notebookTheme = resolveEntryTheme(null, meta, prefs);
  const notebookFont = resolveEntryFont(null, meta, prefs);
  const previewTheme = paper === 'default' ? notebookTheme : paper;
  const previewFont = font === 'default' ? notebookFont : font;
  const chapters = useMemo(() => Array.from(new Set((chat.memoryBubbles || []).map(bubble => bubble.chapter?.trim()).filter((value): value is string => Boolean(value)))).sort(), [chat.memoryBubbles]);

  const describeCreativity = (val: number) => (val <= 0.4 ? 'Faithful' : val <= 0.85 ? 'Warm' : val <= 1.2 ? 'Expressive' : 'Cinematic');
  const selectableSourceEntries = useMemo(
    () => (chat.memoryBubbles || []).filter(item => item.id !== entry?.id && (!item.unlockAt || item.unlockAt <= todayKey)),
    [chat.memoryBubbles, entry?.id, todayKey],
  );
  const pickedStoryEntry = selectableSourceEntries.find(item => item.id === storySourceEntryId);
  const effectiveStoryText = storySourceKind === 'entry'
    ? (pickedStoryEntry?.summary || '')
    : storySourceKind === 'custom'
      ? storySourceText
      : '';
  const effectiveStoryLabel = storySourceKind === 'entry'
    ? (pickedStoryEntry ? `From entry: ${pickedStoryEntry.title}` : '')
    : storySourceKind === 'custom'
      ? (storySourceLabel || 'From selected source material')
      : '';

  // ---- AI writing --------------------------------------------------------
  const messagesInRange = useMemo(() => (isDiaryDateKey(start) && isDiaryDateKey(end) ? getMessagesInDiaryRange(chat, start, end) : []), [chat, start, end]);
  const aiBlockedReason = isStoryMode
    ? (
        !isDiaryDateKey(start) || !isDiaryDateKey(end)
          ? 'Choose the dates first.'
          : end < start
            ? 'The end date is before the start date.'
            : storySourceKind === 'chat' && !messagesInRange.length
              ? `No messages with ${chat.name} on these dates yet.`
              : storySourceKind === 'entry' && !pickedStoryEntry
                ? 'Choose an existing diary entry as source material.'
                : storySourceKind === 'custom' && !storySourceText.trim()
                  ? 'Add or paste source notes for this story first.'
                  : ''
      )
    : !isDiaryDateKey(start) || !isDiaryDateKey(end)
      ? 'Choose the dates first.'
      : end < start
        ? 'The end date is before the start date.'
        : getDaysBetween(start, end) > 31
          ? 'AI diaries can cover up to 31 days at a time.'
          : !messagesInRange.length
            ? `No messages with ${chat.name} on these dates yet.`
            : '';

  const writeWithAi = async () => {
    if (aiBlockedReason || generating) return;
    const token = ++requestToken.current;
    setGenerating(true);
    setAiError('');
    setFormError('');
    setProgress(isStoryMode ? `${chat.name} is weaving this story (creativity ${creativity.toFixed(1)})…` : `${chat.name} is remembering these days…`);
    try {
      const text = await getGeminiDiaryEntry(
        {
          name: chat.name,
          about: chat.about,
          role: chat.role,
          speechStyle: chat.speechStyle,
          language: chat.language,
          systemInstruction: chat.systemInstruction,
          humaneSettings: chat.humaneSettings,
        },
        isStoryMode && storySourceKind !== 'chat' ? [] : toDiaryGenerationHistory(messagesInRange),
        start,
        end,
        settings,
        user,
        status => { if (token === requestToken.current && mounted.current) setProgress(status); },
        isStoryMode
          ? { kind: 'story', temperature: creativity, sourceText: effectiveStoryText, sourceLabel: effectiveStoryLabel, storyOptions }
          : { storyOptions },
      );
      if (token !== requestToken.current || !mounted.current) return;
      if (isDiaryGenerationFailure(text)) { setAiError(describeFailure(text)); return; }
      setUndoBody(body.trim() ? body : null);
      setBody(text.trim());
      setAiWritten(true);
      setPane('preview');
    } catch {
      if (token === requestToken.current && mounted.current) setAiError("Couldn't reach the diary writer. Check your connection and try again.");
    } finally {
      if (token === requestToken.current && mounted.current) { setGenerating(false); setProgress(''); }
    }
  };

  // ---- Formatting helpers ------------------------------------------------
  const wrapSelection = (before: string, after: string, placeholder: string) => {
    const element = textareaRef.current;
    if (!element) return;
    const { selectionStart, selectionEnd, value } = element;
    const raw = value.slice(selectionStart, selectionEnd);
    // Markers must touch the words, so surrounding spaces stay outside them.
    const lead = raw.match(/^\s*/)?.[0] || '';
    const trail = raw.match(/\s*$/)?.[0] || '';
    const inner = raw.trim() || placeholder;
    const next = `${value.slice(0, selectionStart)}${lead}${before}${inner}${after}${trail}${value.slice(selectionEnd)}`;
    setBody(next);
    const from = selectionStart + lead.length + before.length;
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(from, from + inner.length);
    });
  };

  const addTags = (value: string) => {
    const incoming = splitTags(value);
    if (!incoming.length) return;
    setTags(current => {
      const seen = new Set(current.map(tag => tag.toLocaleLowerCase()));
      const next = [...current];
      for (const tag of incoming) {
        const key = tag.toLocaleLowerCase();
        if (!seen.has(key)) { seen.add(key); next.push(tag); }
      }
      return next;
    });
  };

  // ---- Save ----------------------------------------------------------------
  const save = async () => {
    if (saving) return;
    setFormError('');
    const startKey = normalizeDateKey(start, '');
    const endKey = normalizeDateKey(end, startKey);
    if (!isDiaryDateKey(startKey) || !isDiaryDateKey(endKey)) { setFormError('Choose the dates for this page.'); return; }
    if (endKey < startKey) { setFormError('The end date is before the start date.'); return; }
    if (!body.trim()) { setFormError('Write a few words first. Even one line makes a page.'); return; }
    if (capsuleOn) {
      if (!isDiaryDateKey(unlockAt)) { setFormError('Choose the day this letter unlocks.'); return; }
      if (unlockAt <= todayKey && unlockAt !== entry?.unlockAt) { setFormError('Choose an unlock day after today.'); return; }
    }
    if (entry && !dirty) { onClose(); return; }
    // Pending photos and clips are stored first, so the page never points at media that isn't there.
    const pendingIds = [...photos, ...pins].map(item => item.mediaId).filter(id => id in pendingData);
    setSaving(true);
    try {
      for (const mediaId of pendingIds) await saveMedia(mediaId, pendingData[mediaId]);
    } catch {
      for (const mediaId of pendingIds) void deleteMedia(mediaId).catch(() => {});
      if (mounted.current) { setSaving(false); setFormError("Couldn't store the photos and clips on this device. Storage may be full."); }
      return;
    }
    if (!mounted.current) return;
    const now = new Date().toISOString();
    const finalTags = tagDraft.trim() ? [...tags, ...splitTags(tagDraft).filter(tag => !tags.some(own => own.toLocaleLowerCase() === tag.toLocaleLowerCase()))] : tags;
    const next: MemoryBubble = entry
      ? { ...entry }
      : { id: draftId, chatId: chat.id, title: '', startDate: startKey, endDate: endKey, summary: '', createdAt: now };
    next.title = title.trim() || `${chat.name} - ${formatDateRangeLabel(startKey, endKey)}`;
    next.startDate = startKey;
    next.endDate = endKey;
    next.summary = body.trim();
    const setText = (key: 'location' | 'weather' | 'chapter', value: string) => {
      if (value.trim()) next[key] = value.trim();
      else delete next[key];
    };
    setText('location', location);
    setText('weather', weather);
    setText('chapter', chapter);
    if (finalTags.length) next.tags = finalTags; else delete next.tags;
    if (paper === 'default') delete next.themeId; else next.themeId = paper;
    if (font === 'default') delete next.fontPreset; else next.fontPreset = font;
    if (mood === 'none') delete next.mood; else next.mood = mood;
    if (photos.length) next.photoMoments = photos; else delete next.photoMoments;
    if (pins.length) next.audioPins = pins; else delete next.audioPins;
    if (capsuleOn) {
      next.unlockAt = unlockAt;
      if (envelope.trim()) next.sealedPrompt = envelope.trim(); else delete next.sealedPrompt;
      next.entryType = 'capsule';
    } else {
      delete next.unlockAt;
      delete next.sealedPrompt;
      if (next.entryType === 'capsule') delete next.entryType;
    }
    if (entry) next.updatedAt = now;
    else if (isStoryMode && !capsuleOn) next.entryType = 'story';
    else if (!aiWritten && !capsuleOn) next.entryType = 'custom';
    if (!onSave(next, !entry)) {
      for (const mediaId of pendingIds) void deleteMedia(mediaId).catch(() => {});
      setSaving(false);
      setFormError("Couldn't save this page. Your device storage may be full.");
      return;
    }
    for (const mediaId of pendingIds) primeDiaryMedia(mediaId, pendingData[mediaId]);
    // Moments removed while editing lose their media only once the edit is saved.
    const kept = new Set([...photos, ...pins].map(item => item.mediaId));
    for (const old of [...(entry?.photoMoments || []), ...(entry?.audioPins || [])]) {
      if (kept.has(old.mediaId) || !old.mediaId.startsWith('diary-')) continue;
      forgetDiaryMedia(old.mediaId);
      void deleteMedia(old.mediaId).catch(() => {});
    }
  };

  // ---- Preview -------------------------------------------------------------
  const draftType = capsuleOn ? 'capsule' : isStoryMode ? 'story' : classifyDiaryEntry({
    id: 'draft', chatId: chat.id, title, startDate: start, endDate: end, summary: body, createdAt: '',
    ...(entry ? { entryType: entry.entryType === 'capsule' ? undefined : entry.entryType, callId: entry.callId } : aiWritten ? {} : { entryType: 'custom' as const }),
  });
  const moodSeal = mood !== 'none' ? DIARY_MOODS[mood] : undefined;
  const blocks = useMemo(() => parseDiaryBlocks(body, { closing: true }), [body]);
  const previewMeta = [isDiaryDateKey(start) ? formatDiaryEntryDate({ startDate: start, endDate: isDiaryDateKey(end) && end >= start ? end : start }, 'header') : '', location.trim(), weather.trim()].filter(Boolean).join(' · ');
  const signature = entry?.signOff?.trim() || meta?.defaultSignOff?.trim() || chat.name;
  const words = countDiaryWords(body);

  const footer = confirmDiscard ? (
    <div className="diary-discard" role="alert">
      <p>{generating ? `Stop writing and discard this page?` : 'Discard this page? These words won’t be saved.'}</p>
      <div className="diary-discard-actions">
        <button type="button" className="diary-btn" onClick={() => setConfirmDiscard(false)}>Keep writing</button>
        <button type="button" className="diary-btn diary-btn-danger" onClick={onClose}>Discard</button>
      </div>
    </div>
  ) : (
    <>
      {formError && <p className="diary-error diary-foot-error" role="alert">{formError}</p>}
      <button type="button" className="diary-btn" onClick={requestClose} disabled={saving}>Cancel</button>
      <button type="button" className="diary-btn diary-btn-primary" onClick={() => void save()} disabled={generating || saving || preparingPhotos}>{saving ? 'Saving…' : 'Save entry'}</button>
    </>
  );

  return (
    <>
    <DiarySheet
      label={entry ? (isStoryMode ? 'Edit story' : 'Edit diary entry') : (isStoryMode ? 'New Story' : 'New diary entry')}
      heading={entry ? (isStoryMode ? 'Edit story' : 'Edit diary entry') : isStoryMode ? 'New Story · AI' : aiMode ? 'New diary entry · AI' : 'New diary entry'}
      closeLabel="Close composer"
      onClose={requestClose}
      animated
      canLeave={() => !momentsTab && !confirmDiscard && !saving && !dirty && !generating}
      wide
      full
      footer={footer}
      bodyClassName="diary-composer"
    >
      <div className="diary-composer-panes diary-segmented" role="group" aria-label="Composer view">
        <button type="button" className="diary-chip" aria-pressed={pane === 'write'} onClick={() => setPane('write')}>Write</button>
        <button type="button" className="diary-chip" aria-pressed={pane === 'preview'} onClick={() => setPane('preview')}>Preview</button>
      </div>
      <div className="diary-composer-grid" data-pane={pane}>
        <div className="diary-composer-form">
          <div className="diary-field">
            <label htmlFor="diary-compose-title">Title</label>
            <input id="diary-compose-title" className="diary-input" value={title} maxLength={140} placeholder={`${chat.name} - ${isDiaryDateKey(start) ? formatDateRangeLabel(start, isDiaryDateKey(end) ? end : start) : 'a day worth keeping'}`} onChange={event => setTitle(event.target.value)} />
          </div>
          <div className="diary-row">
            <div className="diary-field">
              <label htmlFor="diary-compose-start">Start date</label>
              <input id="diary-compose-start" className="diary-input" type="date" value={start} onChange={event => { const value = event.target.value; updateDates(value, end && value && end < value ? value : end); }} />
            </div>
            <div className="diary-field">
              <label htmlFor="diary-compose-end">End date</label>
              <input id="diary-compose-end" className="diary-input" type="date" value={end} min={start || undefined} onChange={event => updateDates(start, event.target.value)} />
            </div>
          </div>

          {!entry && (
            <div className="diary-field">
              <span className="diary-field-label">Entry type</span>
              <div className="diary-segmented" role="group" aria-label="Entry type">
                <button type="button" className="diary-chip" aria-pressed={!isStoryMode} onClick={() => setIsStoryMode(false)}>Diary</button>
                <button type="button" className="diary-chip" aria-pressed={isStoryMode} onClick={() => setIsStoryMode(true)}>Story</button>
              </div>
            </div>
          )}

          <div className={`diary-ai-panel${aiMode || isStoryMode ? ' diary-ai-panel-lead' : ''}`}>
            {isStoryMode && (
              <div className="diary-story-controls">
                <div className="diary-field">
                  <span className="diary-field-label">Story source</span>
                  <div className="diary-segmented" role="group" aria-label="Story source">
                    <button type="button" className="diary-chip" aria-pressed={storySourceKind === 'chat'} onClick={() => setStorySourceKind('chat')}>Chat range</button>
                    <button type="button" className="diary-chip" aria-pressed={storySourceKind === 'entry'} onClick={() => {
                      setStorySourceKind('entry');
                      if (!storySourceEntryId && selectableSourceEntries[0]) setStorySourceEntryId(selectableSourceEntries[0].id);
                    }}>Existing entry</button>
                    <button type="button" className="diary-chip" aria-pressed={storySourceKind === 'custom'} onClick={() => setStorySourceKind('custom')}>Selected / notes</button>
                  </div>
                </div>
                {storySourceKind === 'entry' && (
                  <div className="diary-field">
                    <label htmlFor="diary-story-source-entry">Choose source entry</label>
                    <select
                      id="diary-story-source-entry"
                      className="diary-select"
                      value={storySourceEntryId}
                      onChange={event => {
                        const id = event.target.value;
                        setStorySourceEntryId(id);
                        const chosen = selectableSourceEntries.find(item => item.id === id);
                        if (chosen && (!title || title.endsWith(' - Story'))) setTitle(`${chosen.title} — Story`);
                      }}
                    >
                      {selectableSourceEntries.length === 0
                        ? <option value="">No unsealed entries yet</option>
                        : selectableSourceEntries.map(item => <option key={item.id} value={item.id}>{`${item.title} · ${formatDiaryEntryDate(item, 'row')}`}</option>)}
                    </select>
                  </div>
                )}
                {storySourceKind === 'custom' && (
                  <div className="diary-field">
                    <label htmlFor="diary-story-source-text">Source notes, messages, or excerpts</label>
                    <textarea
                      id="diary-story-source-text"
                      className="diary-textarea"
                      rows={4}
                      value={storySourceText}
                      placeholder="Paste chat highlights, events, call notes, or any scene you want turned into a full story…"
                      onChange={event => setStorySourceText(event.target.value)}
                    />
                  </div>
                )}
                <div className="diary-creativity-panel">
                  <div className="diary-creativity-head">
                    <label htmlFor="diary-story-creativity">Creativity (temperature)</label>
                    <span className="diary-creativity-badge">{`${creativity.toFixed(1)} · ${describeCreativity(creativity)}`}</span>
                  </div>
                  <input
                    id="diary-story-creativity"
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.1}
                    value={creativity}
                    onChange={event => setCreativity(Number(event.target.value))}
                    className="diary-creativity-slider"
                  />
                  <p className="diary-hint">0.0–0.4 stays faithful · 0.5–0.8 warm &amp; vivid · 0.9–1.2 expressive &amp; romantic · 1.3–1.5 bold &amp; cinematic.</p>
                </div>
                <DiaryStoryOptionsPanel
                  personaName={chat.name}
                  value={storyOptions}
                  onChange={setStoryOptions}
                />
              </div>
            )}
            {!isStoryMode && (
              <div className="diary-story-controls">
                <DiaryStoryOptionsPanel
                  personaName={chat.name}
                  mode="diary"
                  value={storyOptions}
                  onChange={setStoryOptions}
                />
              </div>
            )}
            <div className="diary-ai-row">
              <button type="button" className={`diary-btn${aiMode || isStoryMode ? ' diary-btn-primary' : ''}`} onClick={() => void writeWithAi()} disabled={Boolean(aiBlockedReason) || generating}>
                {generating ? <Loader2 size={17} className="diary-spin" aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
                {isStoryMode ? 'Generate Story with AI' : 'Write with AI'}
              </button>
              <p className="diary-hint">
                {aiBlockedReason || (isStoryMode
                  ? `${chat.name} crafts a rich narrative Story in their voice (saved separately, Voice Book ready).`
                  : `${chat.name} writes this page from ${messagesInRange.length} message${messagesInRange.length === 1 ? '' : 's'} on these dates, in their own voice.`)}
              </p>
            </div>
            {generating && progress && <p className="diary-loading-line" role="status"><Loader2 size={14} className="diary-spin" aria-hidden="true" />{progress}</p>}
            {!entry && settings.autoDiaryEnabled !== false && (() => {
              const { dailyMin, recollectionMin } = resolveAutoDiaryThresholds(settings);
              return (
                <p className="diary-hint">
                  Auto-diary is on: days with {dailyMin}+ messages (and {recollectionMin}+ over 2 days) write automatically after midnight — no need to make one unless you want it early.
                </p>
              );
            })()}
            {!entry && (() => {
              const dupNotice = getAutoDiaryDuplicateNotice(chat.memoryBubbles, start, end);
              return dupNotice ? (
                <div className="diary-banner" role="status">
                  <span>{dupNotice}</span>
                </div>
              ) : null;
            })()}
            {aiError && (
              <div className="diary-banner" role="alert">
                <span>{aiError}</span>
                <button type="button" className="diary-btn" onClick={() => void writeWithAi()} disabled={Boolean(aiBlockedReason)}><RotateCcw size={15} aria-hidden="true" />Retry</button>
              </div>
            )}
            {undoBody !== null && !generating && (
              <p className="diary-hint diary-undo-line">
                The AI page replaced your draft.{' '}
                <button type="button" className="diary-link-btn" onClick={() => { setBody(undoBody); setUndoBody(null); setAiWritten(false); }}>Undo</button>
              </p>
            )}
          </div>

          <div className="diary-field">
            <label htmlFor="diary-compose-body">Entry text</label>
            <div className="diary-format-bar" role="toolbar" aria-label="Formatting">
              <button type="button" className="diary-chip diary-fmt" aria-label="Italic" title="Italic: *words*" onClick={() => wrapSelection('*', '*', 'softly')}><em>I</em></button>
              <button type="button" className="diary-chip diary-fmt" aria-label="Bold" title="Bold: **words**" onClick={() => wrapSelection('**', '**', 'this mattered')}><strong>B</strong></button>
              <button type="button" className="diary-chip diary-fmt" aria-label="Quote" title="Quote: “words”" onClick={() => wrapSelection('“', '”', 'something they said')}>“ ”</button>
              <span className="diary-hint diary-word-count" aria-live="polite">{words ? `${words.toLocaleString()} word${words === 1 ? '' : 's'}` : ''}</span>
            </div>
            <textarea
              id="diary-compose-body"
              ref={textareaRef}
              className="diary-textarea diary-compose-body"
              rows={12}
              value={body}
              placeholder={'Dear Diary,\n\nWrite it the way you would say it at midnight. A blank line starts a new paragraph.'}
              style={{ fontFamily: DIARY_FONTS[previewFont].stack }}
              onChange={event => { setBody(event.target.value); setFormError(''); }}
            />
          </div>

          <div className="diary-row diary-row-wrap">
            <div className="diary-field">
              <label htmlFor="diary-compose-location">Location</label>
              <input id="diary-compose-location" className="diary-input" value={location} maxLength={80} placeholder="Rooftop, Pune" onChange={event => setLocation(event.target.value)} />
            </div>
            <div className="diary-field">
              <label htmlFor="diary-compose-weather">Weather</label>
              <input id="diary-compose-weather" className="diary-input" value={weather} maxLength={60} placeholder="Rainy night" onChange={event => setWeather(event.target.value)} />
            </div>
          </div>
          <div className="diary-chip-row" role="group" aria-label="Weather suggestions">
            {WEATHER_SUGGESTIONS.map(item => (
              <button key={item} type="button" className="diary-chip" aria-pressed={weather === item} onClick={() => setWeather(current => (current === item ? '' : item))}>{item}</button>
            ))}
          </div>
          <div className="diary-field diary-gap-top">
            <label htmlFor="diary-compose-chapter">Chapter</label>
            <input id="diary-compose-chapter" className="diary-input" list="diary-compose-chapters" value={chapter} maxLength={60} placeholder="December Notes" onChange={event => setChapter(event.target.value)} />
            <datalist id="diary-compose-chapters">{chapters.map(item => <option key={item} value={item} />)}</datalist>
          </div>
          <div className="diary-field">
            <label htmlFor="diary-compose-tags">Tags</label>
            <input
              id="diary-compose-tags"
              className="diary-input"
              value={tagDraft}
              placeholder="Type a tag, then Enter"
              onChange={event => {
                const value = event.target.value;
                if (value.includes(',')) { addTags(value); setTagDraft(''); } else setTagDraft(value);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); addTags(tagDraft); setTagDraft(''); }
                else if (event.key === 'Backspace' && !tagDraft && tags.length) setTags(current => current.slice(0, -1));
              }}
              onBlur={() => { if (tagDraft.trim()) { addTags(tagDraft); setTagDraft(''); } }}
            />
            {tags.length > 0 && (
              <div className="diary-tag-list">
                {tags.map(tag => (
                  <span key={tag} className="diary-tag">
                    #<DiaryText text={tag} />
                    <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => setTags(current => current.filter(item => item !== tag))}><X size={14} aria-hidden="true" /></button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="diary-field">
            <span className="diary-field-label">Mood</span>
            <DiaryRadioGroup<MoodChoice> label="Mood" options={MOOD_OPTIONS} value={mood} onChange={setMood} className="diary-mood-grid" optionClassName="diary-mood-option" />
          </div>

          <div className="diary-field">
            <span className="diary-field-label">Photos &amp; voice clips</span>
            {(photos.length > 0 || pins.length > 0) && (
              <ul className="diary-composer-moments" aria-label="Moments on this page">
                {photos.map(moment => (
                  <li key={moment.id}>
                    <ComposerThumb mediaId={moment.mediaId} pending={pendingData[moment.mediaId]} />
                    <span className="diary-composer-moment-text"><DiaryText text={moment.caption?.trim() || 'Photo'} /></span>
                    <button type="button" className="diary-icon-btn" aria-label={`Remove photo${moment.caption ? `: ${moment.caption}` : ''}`} onClick={() => removeMoment('photo', moment.id)}><X size={16} aria-hidden="true" /></button>
                  </li>
                ))}
                {pins.map(pin => (
                  <li key={pin.id}>
                    <span className="diary-moment-thumb diary-moment-thumb-audio" aria-hidden="true"><Mic size={18} /></span>
                    <span className="diary-composer-moment-text"><DiaryText text={pin.label} /></span>
                    <button type="button" className="diary-icon-btn" aria-label={`Remove clip: ${pin.label}`} onClick={() => removeMoment('audio', pin.id)}><X size={16} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            )}
            {preparingPhotos && <p className="diary-loading-line" role="status"><Loader2 size={14} className="diary-spin" aria-hidden="true" />Developing the photos from your chat…</p>}
            <div className="diary-composer-moment-actions">
              <button type="button" className="diary-btn" onClick={() => setMomentsTab('photos')}><ImagePlus size={17} aria-hidden="true" />Add photo</button>
              <button type="button" className="diary-btn" onClick={() => setMomentsTab('audio')}><Mic size={17} aria-hidden="true" />Add audio</button>
            </div>
          </div>

          <div className="diary-field diary-capsule-fields">
            <button type="button" role="switch" aria-checked={capsuleOn} className="diary-switch" onClick={() => setCapsuleOn(on => !on)}>
              <span className="diary-switch-track" aria-hidden="true"><span className="diary-switch-knob" /></span>
              <span>Seal as Time Capsule</span>
            </button>
            {capsuleOn && (
              <>
                <div className="diary-row diary-gap-top">
                  <div className="diary-field">
                    <label htmlFor="diary-compose-unlock">Unlock date</label>
                    <input id="diary-compose-unlock" className="diary-input" type="date" min={shiftDiaryDateKey(todayKey, 1)} value={unlockAt} onChange={event => setUnlockAt(event.target.value)} />
                  </div>
                  <div className="diary-field">
                    <label htmlFor="diary-compose-envelope">Envelope label</label>
                    <input id="diary-compose-envelope" className="diary-input" value={envelope} maxLength={80} placeholder="Open when you miss me" onChange={event => setEnvelope(event.target.value)} />
                  </div>
                </div>
                <div className="diary-chip-row" role="group" aria-label="Envelope suggestions">
                  {ENVELOPE_SUGGESTIONS.map(item => (
                    <button key={item} type="button" className="diary-chip" aria-pressed={envelope === item} onClick={() => setEnvelope(current => (current === item ? '' : item))}>{item}</button>
                  ))}
                </div>
                <p className="diary-hint">
                  {isDiaryDateKey(unlockAt) ? `The page waits in a sealed envelope until ${formatDiaryDate(unlockAt, 'long')}. ` : ''}
                  It can be opened early, just for that visit, and it never shows up in search until then.
                </p>
              </>
            )}
          </div>

          <div className="diary-row diary-row-wrap">
            <div className="diary-field">
              <label htmlFor="diary-compose-paper">Paper</label>
              <select id="diary-compose-paper" className="diary-select" value={paper} onChange={event => setPaper(event.target.value as PaperChoice)}>
                <option value="default">Notebook default</option>
                {DIARY_THEME_ORDER.map(id => <option key={id} value={id}>{DIARY_THEMES[id].label}</option>)}
              </select>
            </div>
            <div className="diary-field">
              <label htmlFor="diary-compose-font">Font</label>
              <select id="diary-compose-font" className="diary-select" value={font} onChange={event => setFont(event.target.value as FontChoice)}>
                <option value="default">Notebook default</option>
                {DIARY_FONT_ORDER.map(id => <option key={id} value={id}>{DIARY_FONTS[id].label}</option>)}
              </select>
            </div>
          </div>
        </div>

        <div className="diary-composer-preview" role="region" aria-label="Live preview">
          <p className="diary-field-label">Live preview</p>
          <div className={`diary-preview-paper diary-paper diary-theme-${previewTheme} diary-font-${previewFont} diary-size-m`}>
            <div className="diary-entry-badges">
              <span className="diary-type-badge" data-entry-type={draftType}>{DIARY_ENTRY_TYPE_LABELS[draftType]}</span>
              {moodSeal && mood !== 'none' && <DiaryWaxSeal className="diary-header-seal" color={moodSeal.seal} glyph={mood} size={24} label={`Mood: ${moodSeal.label}`} />}
            </div>
            <h3 className="diary-entry-title"><DiaryText text={title.trim() || 'Untitled page'} /></h3>
            {previewMeta && <p className="diary-entry-meta"><DiaryText text={previewMeta} /></p>}
            <div className="diary-preview-body">
              {blocks.length
                ? blocks.map((block, index) => <DiaryBlockView key={`${block.paragraphIndex}-${index}`} block={block} />)
                : <p className="diary-preview-empty">Your words appear here as they will on the page.</p>}
              {blocks.length > 0 && (
                <div className="diary-signature">
                  <div className="diary-signature-rule" aria-hidden="true">
                    <svg viewBox="0 0 120 14" fill="none"><path d="M2 9c14-8 26 4 40-1s18-7 30-2 16 4 22 1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                  </div>
                  <p className="diary-signature-name"><DiaryText text={`— ${signature}`} /></p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </DiarySheet>
    {momentsTab && (
      <DiaryMomentsDrawer
        chat={chat}
        entryId={draftId}
        summary={body}
        photoMoments={photos}
        audioPins={pins}
        pendingData={pendingData}
        initialTab={momentsTab}
        onAdd={draft => {
          const mediaId = draft.kind === 'photo' ? draft.moment.mediaId : draft.pin.mediaId;
          setPendingData(current => ({ ...current, [mediaId]: draft.data }));
          if (draft.kind === 'photo') setPhotos(current => [...current, draft.moment]);
          else setPins(current => [...current, draft.pin]);
          return true;
        }}
        onRemove={removeMoment}
        onClose={() => setMomentsTab(null)}
      />
    )}
    </>
  );
};
