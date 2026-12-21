import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BookOpen, Download, Lock, Plus, Sparkles, Upload } from 'lucide-react';
import type { Chat } from '../../types';
import {
  getDiaryEntrySnippet,
  getDiaryNotebookTitle,
  getNotebookLockVersion,
  getNotebookResume,
  isDiaryBodyHidden,
  isNotebookLocked,
  readDiaryPrefs,
  resolveCoverTheme,
  subscribeNotebookLocks,
  summarizeNotebook,
} from '../../utils/diary';
import { buildDefaultAvatarDataUrl } from '../../utils/chatMedia';
import { useDiaryMedia } from './useDiaryMedia';
import type { DiaryStudioIntent } from './diaryStudioTypes';
import './diaryThemes.css';

type CoverSize = 'sm' | 'md' | 'lg';

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Persona portrait with an initials fallback when the avatar is missing or offline. */
export const DiaryAvatar: React.FC<{ src?: string; name: string; className?: string }> = ({ src, name, className }) => {
  const fallback = useMemo(() => buildDefaultAvatarDataUrl(name), [name]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <img className={className} src={!src || failed ? fallback : src} alt="" draggable={false} onError={() => setFailed(true)} />;
};

interface CoverArtProps {
  chat: Chat;
  todayKey: string;
  size: CoverSize;
  locked?: boolean;
}

/** The cloth-bound cover itself: weave, stitched spine, foil title, locket portrait and bookplate. */
export const DiaryCoverArt: React.FC<CoverArtProps> = ({ chat, todayKey, size, locked }) => {
  const summary = useMemo(() => summarizeNotebook(chat, todayKey), [chat, todayKey]);
  const coverPhoto = useDiaryMedia(chat.diaryNotebookMeta?.coverMediaId);
  const title = getDiaryNotebookTitle(chat);
  const empty = summary.entryCount === 0;
  return (
    <div className={`diary-cover diary-cover-${size} diary-theme-${resolveCoverTheme(chat)}${empty ? ' diary-cover-empty' : ''}`} aria-hidden="true">
      <span className="diary-cover-frame" />
      <span className="diary-cover-ribbon" />
      {locked && <Lock className="diary-cover-lock" size={size === 'sm' ? 12 : 16} />}
      <div className="diary-cover-locket">
        <DiaryAvatar src={coverPhoto || chat.avatar} name={chat.name} />
      </div>
      {size !== 'sm' && <p className="diary-cover-emboss">{title}</p>}
      {size === 'lg' && chat.diaryNotebookMeta?.coverSubtitle && <p className="diary-cover-subtitle">{chat.diaryNotebookMeta.coverSubtitle}</p>}
      {size !== 'sm' && (
        <div className="diary-cover-plate">
          {empty ? (
            <>
              <p><strong>Begin this journal</strong></p>
              <p className="diary-cover-plate-muted">No pages yet</p>
            </>
          ) : (
            <>
              <p><strong>{plural(summary.entryCount, 'entry', 'entries')}</strong></p>
              <p className="diary-cover-plate-muted diary-cover-plate-counts">
                <span>🎧 {summary.narratedCount}</span>
                <span aria-hidden="true">·</span>
                <span>📷 {summary.photoCount}</span>
              </p>
              {summary.spanLabel && <p className="diary-cover-plate-muted">{summary.spanLabel}</p>}
            </>
          )}
        </div>
      )}
      {size === 'sm' && <span className="diary-cover-sm-rule" />}
      {/* Light passing over the cloth when the cover page or lock screen opens (GSAP, diaryMotion.ts). */}
      {size === 'lg' && <span className="diary-cover-sheen"><span /></span>}
    </div>
  );
};

interface DiaryNotebookCoverCardProps {
  chat: Chat;
  variant: 'shelf' | 'profile' | 'cover';
  todayKey: string;
  locked?: boolean;
  /** Shelf: open the notebook. Profile: the primary Open Notebook action. */
  onOpen?: () => void;
  /** Shelf: the hanging ribbon jumps back to the last page read. */
  onContinue?: () => void;
  /** Profile: the compact row (+ New Entry, AI Diary, Import, Export). */
  onAction?: (intent: DiaryStudioIntent) => void;
}

export const DiaryNotebookCoverCard: React.FC<DiaryNotebookCoverCardProps> = ({ chat, variant, todayKey, locked: lockedProp, onOpen, onContinue, onAction }) => {
  // The lock registry is per-tab state; Contact info re-renders when a notebook is locked or unlocked.
  useSyncExternalStore(subscribeNotebookLocks, getNotebookLockVersion, getNotebookLockVersion);
  const locked = lockedProp ?? isNotebookLocked(chat);
  const summary = useMemo(() => summarizeNotebook(chat, todayKey), [chat, todayKey]);
  const title = getDiaryNotebookTitle(chat);
  const resume = getNotebookResume(chat);
  const descriptionId = useId();
  // Contact info: the notebook settles onto the card and the lines and buttons follow. Contact info loads
  // with chat, so GSAP is fetched on demand here (it plays once the motion chunk arrives, or not at all).
  const profileRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (variant !== 'profile') return;
    let cancelled = false;
    let ctx: { revert: () => void } | undefined;
    const startedAt = performance.now();
    void import('./diaryMotion').then(({ DIARY_EASE, diaryFrom, diaryReveal, gsap, prefersReducedMotion }) => {
      const root = profileRef.current;
      // Skip the entrance if the motion chunk took long enough that the card already painted visibly.
      if (cancelled || !root || prefersReducedMotion() || performance.now() - startedAt > 120) return;
      ctx = gsap.context(() => {
        diaryFrom(root.querySelector('.diary-profile-cover'), { opacity: 0, y: 14, rotation: -6, scale: 0.9, duration: 0.6, ease: DIARY_EASE.settle, transformOrigin: '50% 100%' });
        diaryReveal(root.querySelectorAll('.diary-profile-info > *'), { x: 10, y: 0, stagger: 0.06, duration: 0.4, delay: 0.1 });
        diaryReveal(root.querySelectorAll(':scope > .diary-btn, .diary-profile-row > .diary-btn'), { y: 10, stagger: 0.05, duration: 0.34, delay: 0.18 });
      }, root);
    });
    return () => { cancelled = true; ctx?.revert(); };
  }, [variant]);

  if (variant === 'cover') return <DiaryCoverArt chat={chat} todayKey={todayKey} size="lg" locked={locked} />;

  if (variant === 'shelf') {
    const description = summary.entryCount
      ? `${title}. ${plural(summary.entryCount, 'entry', 'entries')}${summary.spanLabel ? `, ${summary.spanLabel}` : ''}. ${summary.narratedCount} narrated, ${summary.photoCount} photos.`
      : `${title}. Begin this journal.`;
    return (
      <div className="diary-shelf-slot">
        <span id={descriptionId} className="diary-sr-only">{description}</span>
        <button type="button" className="diary-shelf-book" aria-label={`Open ${chat.name}'s journal`} aria-describedby={descriptionId} title={title} onClick={onOpen}>
          <DiaryCoverArt chat={chat} todayKey={todayKey} size="md" locked={locked} />
        </button>
        {resume && onContinue && !locked && (
          <button type="button" className="diary-shelf-ribbon" aria-label="Continue where you stopped" title={`Continue: ${resume.entry.title}`} onClick={onContinue}>
            <span />
          </button>
        )}
      </div>
    );
  }

  const latest = summary.latestEntry;
  const snippet = latest && !locked ? getDiaryEntrySnippet(latest, todayKey, 120, isDiaryBodyHidden(latest, todayKey, readDiaryPrefs())) : '';
  return (
    <section ref={profileRef} aria-label="Diary notebook" className={`diary-profile-card diary-theme-${resolveCoverTheme(chat)}`}>
      <div className="diary-profile-top">
        <div className="diary-profile-cover"><DiaryCoverArt chat={chat} todayKey={todayKey} size="sm" locked={locked} /></div>
        <div className="diary-profile-info">
          <h5>{title}</h5>
          {summary.entryCount ? (
            <>
              <p className="diary-profile-meta">
                <span>{plural(summary.entryCount, 'entry', 'entries')}</span>
                <span>🎧 {plural(summary.narratedCount, 'Voice Book')}</span>
                <span>📷 {plural(summary.photoCount, 'photo')}</span>
              </p>
              {summary.spanLabel && <p>{summary.spanLabel}</p>}
            </>
          ) : (
            <p>No pages yet. Begin this journal with a first entry, an AI diary, or an older memories file.</p>
          )}
        </div>
      </div>
      {summary.entryCount > 0 && (locked ? <p className="diary-profile-snippet">Locked</p> : snippet && <p className="diary-profile-snippet">“{snippet}”</p>)}
      <button type="button" className="diary-btn diary-btn-primary" onClick={onOpen}>
        <BookOpen size={18} aria-hidden="true" /> Open Notebook
      </button>
      <div className="diary-profile-row">
        <button type="button" className="diary-btn" aria-label="+ New Entry" onClick={() => onAction?.({ type: 'compose' })}><Plus size={16} aria-hidden="true" />New Entry</button>
        <button type="button" className="diary-btn" aria-label="AI Diary" onClick={() => onAction?.({ type: 'compose', ai: true })}><Sparkles size={16} aria-hidden="true" />AI Diary</button>
        <button type="button" className="diary-btn" aria-label="Import" onClick={() => onAction?.({ type: 'import' })}><Upload size={16} aria-hidden="true" />Import</button>
        <button type="button" className="diary-btn" aria-label="Export" onClick={() => onAction?.({ type: 'export' })} disabled={!summary.entryCount}><Download size={16} aria-hidden="true" />Export</button>
      </div>
    </section>
  );
};
