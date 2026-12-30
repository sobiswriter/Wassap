import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, BookOpen, Camera, Feather, Headphones, ImagePlus, Lock, Mail, Mic, Pencil, Search, Star, Trash2, Upload, X } from 'lucide-react';
import type { Chat, DiaryNotebookMeta, DiaryStationeryThemeId, MemoryBubble, UserProfile } from '../../types';
import {
  DIARY_ENTRY_FILTERS,
  DIARY_ENTRY_TYPE_LABELS,
  classifyDiaryEntry,
  collectDiaryTags,
  diaryCoverKey,
  filterDiaryEntries,
  formatDiaryEntryDate,
  getDiaryNotebookTitle,
  groupDiaryEntries,
  hasNotebookLock,
  isDiaryCapsuleSealed,
  resolveCoverTheme,
  searchDiaryEntries,
  summarizeNotebook,
  type DiaryEntryFilter,
} from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DIARY_MOODS } from '../../utils/diaryThemeTokens';
import { compressImage } from '../../utils/imageCompressor';
import { deleteMedia, saveMedia } from '../../utils/storage';
import { DiaryCoverArt } from './DiaryNotebookCoverCard';
import { DiaryRadioGroup, paperOptions } from './DiaryAppearancePopover';
import { primeDiaryMedia, useDiaryMedia } from './useDiaryMedia';
import { useDiaryLayer } from './diaryLayers';
import { DiarySheet } from './DiarySheet';
import { DiaryChatPhotoGrid, loadSharedPhoto } from './DiaryMomentsDrawer';
import { CameraCaptureModal } from '../CameraCaptureModal';
import { DIARY_EASE, diaryCountUp, diaryFlyFrom, diaryFrom, diaryReveal, gsap, takeDiaryOrigin, useDiaryMotion } from './diaryMotion';

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const Flourish = () => (
  <svg width="120" height="16" viewBox="0 0 120 16" fill="none" aria-hidden="true">
    <path d="M4 8h38M78 8h38" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    <path d="M60 2c4 3 4 9 0 12-4-3-4-9 0-12Z" fill="currentColor" opacity=".8" />
    <circle cx="49" cy="8" r="1.6" fill="currentColor" /><circle cx="71" cy="8" r="1.6" fill="currentColor" />
  </svg>
);

// ---------------------------------------------------------------------------
// Cover and dedication
// ---------------------------------------------------------------------------

interface DiaryCoverPageProps {
  chat: Chat;
  user: UserProfile;
  todayKey: string;
  hasResume: boolean;
  onOpenToc: () => void;
  onContinue: () => void;
  onPlayNotebook?: () => void;
  onEditCover: () => void;
  onNewEntry: () => void;
  onImport: () => void;
}

export const DiaryCoverPage: React.FC<DiaryCoverPageProps> = ({ chat, user, todayKey, hasResume, onOpenToc, onContinue, onPlayNotebook, onEditCover, onNewEntry, onImport }) => {
  const summary = useMemo(() => summarizeNotebook(chat, todayKey), [chat, todayKey]);
  const meta = chat.diaryNotebookMeta;
  // The app's default profile name is "You", which reads best in lower case inside a sentence.
  const rawName = user.name?.trim() || '';
  const userName = !rawName || rawName.toLowerCase() === 'you' ? 'you' : rawName;
  const minutes = summary.narratedMinutes;
  const scrollRef = useRef<HTMLDivElement>(null);

  // Opening the notebook: the cover arrives (out of its Shelf slot or the lock screen when we know where it
  // was), the first page swings open beside it on wide screens or rises below it on phones, and its lines are
  // set in reading order. Everything stays interactive while it plays.
  useDiaryMotion(scrollRef, (reduced, root) => {
    const q = gsap.utils.selector(root);
    const cover = q('.diary-cover-hero .diary-cover')[0];
    const paper = q('.diary-dedication')[0];
    const origin = takeDiaryOrigin(chat.id);
    if (reduced) { diaryReveal([cover, paper]); return; }
    const wide = window.matchMedia('(min-width: 1024px)').matches;
    if (!diaryFlyFrom(cover, origin, { duration: 0.72 })) {
      diaryFrom(cover, { opacity: 0, y: 34, rotationX: 16, transformPerspective: 900, transformOrigin: '50% 100%', duration: 0.7 });
    }
    diaryFrom(q('.diary-cover-hero .diary-cover-ribbon'), { scaleY: 0, transformOrigin: '50% 0%', duration: 0.55, delay: 0.46, ease: DIARY_EASE.settle });
    const band = q('.diary-cover-hero .diary-cover-sheen > span')[0];
    if (band) gsap.fromTo(band, { xPercent: 0, skewX: -16, opacity: 1 }, { xPercent: 340, duration: 1.2, delay: 0.5, ease: 'power2.inOut', clearProps: 'opacity,transform' });
    if (wide) diaryFrom(paper, { opacity: 0, rotationY: -64, transformPerspective: 1700, transformOrigin: '0% 50%', duration: 0.95, delay: 0.24 });
    else diaryFrom(paper, { opacity: 0, y: 40, duration: 0.7, delay: 0.16 });
    const lines = wide ? 0.46 : 0.32;
    diaryReveal(q('.diary-dedication-kicker, .diary-dedication-title, .diary-dedication-sub'), { y: 10, delay: lines, stagger: 0.08, duration: 0.55 });
    diaryFrom(q('.diary-dedication-rule svg'), { opacity: 0, scaleX: 0, duration: 0.7, delay: lines + 0.2, stagger: 0.32, ease: 'power2.inOut' });
    diaryReveal(q('.diary-stats li'), { y: 12, delay: lines + 0.34, stagger: 0.06 });
    for (const stat of q('.diary-stats strong')) diaryCountUp(stat, { delay: lines + 0.38 });
    diaryReveal(q('.diary-cover-actions > *, .diary-cover-hint'), { y: 12, delay: lines + 0.5, stagger: 0.06 });
    // The dedication is written in: a soft ink edge travels across its lines.
    const note = q('.diary-dedication-note')[0] as HTMLElement | undefined;
    if (!note) return;
    const ink = { edge: 0 };
    const paint = () => {
      const mask = `linear-gradient(115deg, #000 ${ink.edge - 24}%, transparent ${ink.edge}%)`;
      note.style.setProperty('-webkit-mask-image', mask);
      note.style.setProperty('mask-image', mask);
    };
    const unmask = () => { note.style.removeProperty('-webkit-mask-image'); note.style.removeProperty('mask-image'); };
    paint();
    gsap.to(ink, { edge: 124, duration: 1.4, delay: lines + 0.3, ease: 'power1.inOut', onUpdate: paint, onComplete: unmask });
    return unmask;
  }, [chat.id]);

  return (
    <div ref={scrollRef} className="diary-cover-scroll" data-diary-section="cover">
      <div className="diary-cover-layout">
        <div className="diary-cover-hero"><DiaryCoverArt chat={chat} todayKey={todayKey} size="lg" /></div>
        <section className="diary-dedication diary-paper" aria-label="Cover and dedication">
          <p className="diary-dedication-kicker"><DiaryText text={`Kept by ${chat.name} · with ${userName}`} /></p>
          <h2 className="diary-dedication-title"><DiaryText text={getDiaryNotebookTitle(chat)} /></h2>
          <p className="diary-dedication-sub"><DiaryText text={meta?.coverSubtitle?.trim() || summary.spanLabel || 'A notebook waiting for its first page'} /></p>
          <div className="diary-dedication-rule"><Flourish /></div>
          <p className="diary-dedication-note"><DiaryText text={meta?.dedication?.trim() || `For ${userName}.`} /></p>
          <div className="diary-dedication-rule"><Flourish /></div>
          <ul className="diary-stats" aria-label="Notebook details">
            <li><strong>{summary.entryCount.toLocaleString()}</strong><span>{summary.entryCount === 1 ? 'entry' : 'entries'}</span></li>
            <li><strong>{summary.totalWords.toLocaleString()}</strong><span>words written</span></li>
            <li><strong>{summary.spanLabel || '—'}</strong><span>date span</span></li>
            <li><strong>{minutes >= 1 ? Math.round(minutes).toLocaleString() : minutes > 0 ? '< 1' : '0'}</strong><span>narrated minutes</span></li>
          </ul>
          <div className="diary-cover-actions">
            {summary.entryCount ? (
              <>
                <button type="button" className="diary-btn diary-btn-primary" onClick={onContinue}><BookOpen size={18} aria-hidden="true" />Continue Reading</button>
                {summary.narratedCount > 0 && onPlayNotebook && (
                  <button type="button" className="diary-btn" onClick={onPlayNotebook}><Headphones size={17} aria-hidden="true" />Listen</button>
                )}
                <button type="button" className="diary-btn" onClick={onOpenToc}>Open Table of Contents</button>
              </>
            ) : (
              <>
                <button type="button" className="diary-btn diary-btn-primary" onClick={onNewEntry}><Feather size={18} aria-hidden="true" />Write the first entry</button>
                <button type="button" className="diary-btn" onClick={onImport}><Upload size={17} aria-hidden="true" />Import</button>
              </>
            )}
            <button type="button" className="diary-btn" onClick={onEditCover}><Pencil size={16} aria-hidden="true" />Edit cover</button>
          </div>
          {summary.entryCount > 0 && !hasResume && <p className="diary-hint diary-cover-hint">Continue Reading opens the first page.</p>}
        </section>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Cover editor
// ---------------------------------------------------------------------------

interface DiaryCoverEditorProps {
  chat: Chat;
  onSave: (patch: Partial<DiaryNotebookMeta>, remove: Array<keyof DiaryNotebookMeta>) => boolean;
  onClose: () => void;
  /** Opens the PIN check that removes this notebook's lock. */
  onRemoveLock?: () => void;
}

export const DiaryCoverEditor: React.FC<DiaryCoverEditorProps> = ({ chat, onSave, onClose, onRemoveLock }) => {
  const meta = chat.diaryNotebookMeta || {};
  const [title, setTitle] = useState(meta.coverTitle || '');
  const [subtitle, setSubtitle] = useState(meta.coverSubtitle || '');
  const [dedication, setDedication] = useState(meta.dedication || '');
  const [signOff, setSignOff] = useState(meta.defaultSignOff || '');
  const [cloth, setCloth] = useState<DiaryStationeryThemeId>(resolveCoverTheme(chat));
  const storedPhoto = useDiaryMedia(meta.coverMediaId);
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const shownPhoto = photo === undefined ? storedPhoto : photo;
  const [fromChat, setFromChat] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [showCoverCamera, setShowCoverCamera] = useState(false);

  const pickPhoto = async (file?: File) => {
    if (!file) return;
    setError('');
    try {
      setPhoto(await compressImage(file, 1280, 0.85));
    } catch {
      setError("That photo couldn't be read. Try a JPEG or PNG.");
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const patch: Partial<DiaryNotebookMeta> = { coverTheme: cloth };
      const remove: Array<keyof DiaryNotebookMeta> = [];
      const text = (value: string, key: 'coverTitle' | 'coverSubtitle' | 'dedication' | 'defaultSignOff') => {
        if (value.trim()) patch[key] = value.trim(); else remove.push(key);
      };
      text(title, 'coverTitle');
      text(subtitle, 'coverSubtitle');
      text(dedication, 'dedication');
      text(signOff, 'defaultSignOff');
      const key = diaryCoverKey(chat.id);
      if (photo) {
        await saveMedia(key, photo);
        primeDiaryMedia(key, photo);
        patch.coverMediaId = key;
      } else if (photo === null && meta.coverMediaId) {
        if (meta.coverMediaId.startsWith('diary-')) await deleteMedia(meta.coverMediaId);
        primeDiaryMedia(meta.coverMediaId, null);
        remove.push('coverMediaId');
      }
      if (onSave(patch, remove)) onClose();
      else setError("Couldn't save the cover. Your device storage may be full.");
    } catch {
      setError("Couldn't save the cover photo on this device.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DiarySheet
      label="Edit cover"
      closeLabel="Close cover editor"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={() => void save()} disabled={busy}>Save cover</button>
        </>
      )}
    >
          <div className="diary-field">
            <label htmlFor="diary-cover-title">Cover title</label>
            <input id="diary-cover-title" className="diary-input" value={title} placeholder={`${chat.name}'s Journal`} onChange={event => setTitle(event.target.value)} maxLength={80} />
          </div>
          <div className="diary-field">
            <label htmlFor="diary-cover-subtitle">Subtitle</label>
            <input id="diary-cover-subtitle" className="diary-input" value={subtitle} placeholder="Monsoon to winter, 2026" onChange={event => setSubtitle(event.target.value)} maxLength={90} />
          </div>
          <div className="diary-field">
            <label htmlFor="diary-cover-dedication">Dedication</label>
            <textarea id="diary-cover-dedication" className="diary-textarea" rows={3} value={dedication} placeholder="A few words for the first page" onChange={event => setDedication(event.target.value)} maxLength={400} />
          </div>
          <div className="diary-field">
            <label htmlFor="diary-cover-signoff">Default sign-off</label>
            <input id="diary-cover-signoff" className="diary-input" value={signOff} placeholder={chat.name} onChange={event => setSignOff(event.target.value)} maxLength={60} />
            <p className="diary-hint">Written under the last line of every entry, after the dash.</p>
          </div>
          <div className="diary-field">
            <span className="diary-field-label">Cover cloth</span>
            <DiaryRadioGroup label="Cover cloth" options={paperOptions()} value={cloth} onChange={setCloth} className="diary-swatches" optionClassName="diary-swatch" />
          </div>
          <div className="diary-field">
            <span className="diary-field-label">Cover photo</span>
            <div className="diary-cover-photo-row">
              {shownPhoto ? <img src={shownPhoto} alt="Cover photo preview" className="diary-cover-photo-preview" /> : <span className="diary-cover-photo-empty"><ImagePlus size={22} aria-hidden="true" /></span>}
              <div className="diary-cover-photo-actions">
                <button type="button" className="diary-btn" onClick={() => fileRef.current?.click()}><Upload size={16} aria-hidden="true" />{shownPhoto ? 'Replace photo' : 'Choose photo'}</button>
                <button type="button" className="diary-btn" onClick={() => setShowCoverCamera(true)}><Camera size={16} aria-hidden="true" />Take photo</button>
                <button type="button" className="diary-btn" aria-expanded={fromChat} onClick={() => setFromChat(open => !open)}><ImagePlus size={16} aria-hidden="true" />From shared media</button>
                {shownPhoto && <button type="button" className="diary-btn" onClick={() => setPhoto(null)}><Trash2 size={16} aria-hidden="true" />Remove</button>}
              </div>
            </div>
            <p className="diary-hint">Shown in the cover locket instead of the profile photo. Stored only on this device.</p>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={event => { void pickPhoto(event.target.files?.[0]); event.target.value = ''; }} />
            {fromChat && (
              <div className="diary-cover-chat-photos">
                <DiaryChatPhotoGrid
                  chat={chat}
                  busyId={picking}
                  onPick={async item => {
                    setPicking(item.id);
                    setError('');
                    try { setPhoto(await loadSharedPhoto(item)); setFromChat(false); }
                    catch { setError("That photo isn't on this device any more."); }
                    finally { setPicking(null); }
                  }}
                />
              </div>
            )}
            {showCoverCamera && (
              <CameraCaptureModal
                title="Capture cover photo"
                chatName={chat.name}
                defaultAspect="1:1"
                primaryActionLabel="Use cover photo"
                onCapture={(_dataUrl, file) => { void pickPhoto(file); }}
                onClose={() => setShowCoverCamera(false)}
              />
            )}
          </div>
          {hasNotebookLock(chat) && onRemoveLock && (
            <div className="diary-field">
              <span className="diary-field-label">Lock</span>
              <p className="diary-hint">This notebook asks for its PIN when opened.</p>
              <button type="button" className="diary-btn diary-gap-top-sm" onClick={onRemoveLock}><Lock size={16} aria-hidden="true" />Remove lock</button>
            </div>
          )}
          {error && <p className="diary-error" role="alert">{error}</p>}
    </DiarySheet>
  );
};

// ---------------------------------------------------------------------------
// Table of contents
// ---------------------------------------------------------------------------

interface DiaryTableOfContentsProps {
  chat: Chat;
  entries: MemoryBubble[];
  entryFirstPage: Record<string, number> | null;
  todayKey: string;
  /** Time capsules whose letter is still hidden (sealed, or ready but unbroken). */
  isBodyHidden?: (entry: MemoryBubble) => boolean;
  variant: 'spread' | 'drawer';
  /** The phone drawer after it closed: it stays mounted (inert) while it slides away, then calls `onClosed`. */
  closing?: boolean;
  onClosed?: () => void;
  onOpenEntry: (entryId: string) => void;
  onOpenCover: () => void;
  onClose: () => void;
}

/** Rows to animate in: only the first screenful, so a long contents list costs nothing extra. */
const ROW_REVEAL_LIMIT = 14;

const EntryRow: React.FC<{ entry: MemoryBubble; page?: number; todayKey: string; sealed?: boolean; onOpen: () => void }> = ({ entry, page, todayKey, sealed: hidden, onOpen }) => {
  const type = classifyDiaryEntry(entry);
  const mood = entry.mood ? DIARY_MOODS[entry.mood] : undefined;
  const photos = entry.photoMoments?.length || 0;
  const sealed = hidden ?? isDiaryCapsuleSealed(entry, todayKey);
  return (
    <button type="button" className="diary-toc-row" data-diary-toc-row="" data-entry-id={entry.id} onClick={onOpen}>
      <span>
        <span className="diary-toc-title"><DiaryText text={entry.title || 'Untitled page'} /></span>
        <span className="diary-toc-sub">
          <span className="diary-toc-badge" data-entry-type={type}>{DIARY_ENTRY_TYPE_LABELS[type]}</span>
          <span>{formatDiaryEntryDate(entry, 'row')}</span>
          {mood && <span className="diary-mood-dot" style={{ background: mood.seal }} title={mood.label} aria-label={`Mood: ${mood.label}`} />}
          {photos > 0 && <span className="diary-toc-icon"><Camera size={13} aria-hidden="true" />{photos}<span className="diary-sr-only"> photos</span></span>}
          {(entry.audioPins?.length || 0) > 0 && <span className="diary-toc-icon"><Mic size={13} aria-hidden="true" /><span className="diary-sr-only">Voice clips</span></span>}
          {entry.narration?.mediaId && <span className="diary-toc-icon"><Headphones size={13} aria-hidden="true" /><span className="diary-sr-only">Narrated</span></span>}
          {sealed && <span className="diary-toc-icon"><Mail size={13} aria-hidden="true" /><span className="diary-sr-only">Sealed until {entry.unlockAt}</span></span>}
          {entry.isFavorite && <span className="diary-toc-icon diary-toc-icon-accent"><Star size={13} fill="currentColor" aria-hidden="true" /><span className="diary-sr-only">Favorite</span></span>}
          {entry.isBookmarked && <span className="diary-toc-icon diary-toc-icon-accent"><Bookmark size={13} fill="currentColor" aria-hidden="true" /><span className="diary-sr-only">Bookmarked</span></span>}
        </span>
      </span>
      {page !== undefined && <span className="diary-toc-page"><span className="diary-sr-only">Page </span>{page + 1}</span>}
    </button>
  );
};

export const DiaryTableOfContents: React.FC<DiaryTableOfContentsProps> = ({ chat, entries, entryFirstPage, todayKey, isBodyHidden, variant, closing = false, onClosed, onOpenEntry, onOpenCover, onClose }) => {
  const [mode, setMode] = useState<'month' | 'chapter'>('month');
  const [filter, setFilter] = useState<DiaryEntryFilter>('all');
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // Escape and Back close the contents (back to the page you were reading) before leaving the notebook.
  useDiaryLayer(!closing, onClose);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const live = useRef({ onClose, onClosed });
  live.current = { onClose, onClosed };
  const allTags = useMemo(() => collectDiaryTags(entries), [entries]);
  const groups = useMemo(() => {
    let visible = filterDiaryEntries(entries, filter, tags);
    if (query.trim()) {
      const matches = new Set(searchDiaryEntries([{ ...chat, memoryBubbles: visible }], query, todayKey, 10000, { isBodyHidden }).map(result => result.entry.id));
      visible = visible.filter(entry => matches.has(entry.id));
    }
    return groupDiaryEntries(visible, mode);
  }, [entries, filter, tags, query, mode, chat, todayKey, isBodyHidden]);
  const rowCount = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const toggleTag = (tag: string) => setTags(current => current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag]);

  // ---- Motion (diaryMotion.ts) ----------------------------------------------------------------------
  // Opening: the phone drawer slides up from the bottom edge (the spread's page rises), then the first rows
  // are set in one after another.
  useDiaryMotion(rootRef, (reduced, root) => {
    const panel = panelRef.current;
    if (variant === 'drawer' && !reduced) {
      gsap.fromTo(root, { opacity: 0 }, { opacity: 1, duration: 0.26, ease: 'power1.out', clearProps: 'opacity' });
      gsap.fromTo(panel, { yPercent: 100 }, { yPercent: 0, duration: 0.56, ease: 'expo.out', clearProps: 'transform' });
    } else {
      diaryFrom(panel, { opacity: 0, y: 18, duration: 0.5 });
    }
    diaryReveal([...root.querySelectorAll('[data-diary-toc-row]')].slice(0, ROW_REVEAL_LIMIT), { y: 12, delay: reduced ? 0 : 0.16, stagger: 0.035 });
  });

  // Closing (phone): the drawer slides back down while the page rises behind it. Reopened mid-way, it returns.
  const wasClosing = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    if (variant !== 'drawer' || !root || !panel) return;
    if (closing) {
      wasClosing.current = true;
      gsap.killTweensOf([root, panel]);
      const timeline = gsap.timeline({ onComplete: () => live.current.onClosed?.() });
      timeline.to(panel, { yPercent: 100, duration: 0.3, ease: 'power2.in' }, 0).to(root, { opacity: 0, duration: 0.28, ease: 'power1.in' }, 0.04);
      return () => { timeline.kill(); };
    }
    if (wasClosing.current) {
      wasClosing.current = false;
      gsap.killTweensOf([root, panel]);
      gsap.to(panel, { yPercent: 0, y: 0, duration: 0.42, ease: 'power3.out', clearProps: 'transform' });
      gsap.to(root, { opacity: 1, duration: 0.2, clearProps: 'opacity' });
    }
  }, [closing, variant]);

  // Phone: drag the drawer down by its top edge or heading to put it away.
  useEffect(() => {
    const panel = panelRef.current;
    if (variant !== 'drawer' || !panel) return;
    const setY = gsap.quickSetter(panel, 'y', 'px') as (value: number) => void;
    let startY = 0, lastY = 0, lastT = 0, velocity = 0, dy = 0;
    let active = false, dragging = false;
    const onStart = (event: TouchEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      active = event.touches.length === 1 && Boolean(target?.closest('.diary-toc-grip, .diary-toc-heading')) && !target?.closest('button, input, a, [role="radio"]');
      if (!active) return;
      startY = lastY = event.changedTouches[0].clientY;
      lastT = event.timeStamp || performance.now();
      velocity = 0;
      dy = 0;
      dragging = false;
    };
    const onMove = (event: TouchEvent) => {
      if (!active) return;
      const y = event.changedTouches[0].clientY;
      dy = Math.max(0, y - startY);
      if (!dragging && dy < 6) return;
      dragging = true;
      event.preventDefault();
      const now = event.timeStamp || performance.now();
      if (now > lastT) velocity = (y - lastY) / (now - lastT);
      lastY = y;
      lastT = now;
      gsap.killTweensOf(panel, 'y');
      setY(dy);
    };
    const onEnd = () => {
      if (!active || !dragging) { active = false; return; }
      active = false;
      if (dy > panel.offsetHeight * 0.28 || velocity > 0.5) live.current.onClose();
      else gsap.to(panel, { y: 0, duration: 0.34, ease: 'power3.out' });
    };
    panel.addEventListener('touchstart', onStart, { passive: true });
    panel.addEventListener('touchmove', onMove, { passive: false });
    panel.addEventListener('touchend', onEnd);
    panel.addEventListener('touchcancel', onEnd);
    return () => {
      panel.removeEventListener('touchstart', onStart);
      panel.removeEventListener('touchmove', onMove);
      panel.removeEventListener('touchend', onEnd);
      panel.removeEventListener('touchcancel', onEnd);
    };
  }, [variant]);

  // Filtering: rows that newly appear flow in; regrouping (month, chapter, a filter or tag) sets them all again.
  const shownRows = useRef<Set<string> | null>(null);
  const listKey = `${mode}|${filter}|${tags.join(',')}`;
  const lastListKey = useRef(listKey);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-diary-toc-row]')];
    const before = shownRows.current;
    shownRows.current = new Set(rows.map(row => row.dataset.entryId || ''));
    const regrouped = lastListKey.current !== listKey;
    lastListKey.current = listKey;
    if (!before) return;
    const fresh = regrouped ? rows : rows.filter(row => !before.has(row.dataset.entryId || ''));
    if (fresh.length) diaryReveal(fresh.slice(0, ROW_REVEAL_LIMIT), { y: 8, stagger: 0.03, duration: 0.3 });
    if (regrouped) diaryReveal(root.querySelectorAll('.diary-toc-group h3'), { y: 6, duration: 0.3 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  const body = (
    <>
      <div className="diary-toc-head">
        <div className="diary-toc-heading">
          <h2 id="diary-toc-heading">Contents</h2>
          <span className="diary-hint">{plural(rowCount, 'entry', 'entries')}</span>
          <div className="diary-toolbar-spacer" />
          <button type="button" className="diary-btn" onClick={onOpenCover}>Cover</button>
          <button type="button" className="diary-icon-btn" aria-label="Close contents" onClick={onClose}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="diary-toc-tools">
          <label className="diary-toc-search">
            <Search size={16} aria-hidden="true" />
            <input
              className="diary-input"
              type="search"
              aria-label="Search this notebook"
              placeholder="Search pages"
              value={query}
              data-diary-escape="local"
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }}
            />
          </label>
          <DiaryRadioGroup<'month' | 'chapter'> label="Group by" options={[{ value: 'month', label: 'Month' }, { value: 'chapter', label: 'Chapter' }]} value={mode} onChange={setMode} className="diary-segmented" />
        </div>
        <DiaryRadioGroup<DiaryEntryFilter> label="Filter entries" options={DIARY_ENTRY_FILTERS.map(item => ({ value: item.id, label: item.label }))} value={filter} onChange={setFilter} className="diary-toc-filters" />
        {allTags.length > 0 && (
          <div className="diary-toc-filters" aria-label="Tags" role="group">
            {allTags.map(tag => <button key={tag} type="button" className="diary-chip" aria-pressed={tags.includes(tag)} onClick={() => toggleTag(tag)}>#{tag}</button>)}
          </div>
        )}
      </div>
      <div className="diary-toc-list">
        {rowCount === 0 ? (
          <p className="diary-hint diary-toc-empty">{entries.length ? 'No pages match. Try another word or filter.' : 'No pages yet. The first entry will appear here.'}</p>
        ) : (
          <div className="diary-toc-columns">
            {groups.map(group => (
              <section key={group.key} className="diary-toc-group" aria-label={group.label}>
                <h3><DiaryText text={group.label} /></h3>
                {group.entries.map(entry => (
                  <EntryRow key={entry.id} entry={entry} page={entryFirstPage?.[entry.id]} todayKey={todayKey} sealed={isBodyHidden?.(entry)} onOpen={() => onOpenEntry(entry.id)} />
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  );

  if (variant === 'drawer') {
    return (
      <div
        ref={rootRef}
        className="diary-scrim diary-toc-scrim"
        aria-hidden={closing ? 'true' : undefined}
        inert={closing}
        onPointerDown={event => { if (!closing && event.target === event.currentTarget) onClose(); }}
      >
        <div
          ref={panelRef}
          className="diary-toc-drawer diary-paper"
          role="dialog"
          aria-modal="true"
          aria-labelledby="diary-toc-heading"
          data-diary-section={closing ? undefined : 'toc'}
          data-diary-modal={closing ? undefined : ''}
          tabIndex={-1}
        >
          <span className="diary-toc-grip" aria-hidden="true"><span className="diary-grabber" /></span>
          {body}
        </div>
      </div>
    );
  }
  return (
    <div ref={rootRef} className="diary-toc-spread" data-diary-section="toc">
      <div ref={panelRef} className="diary-toc-book diary-paper" role="region" aria-labelledby="diary-toc-heading">{body}</div>
    </div>
  );
};
