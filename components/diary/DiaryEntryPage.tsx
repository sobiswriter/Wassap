import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DiaryFontPreset, DiaryPhotoMoment, DiaryStationeryThemeId, MemoryBubble } from '../../types';
import { DiaryBlockView, DiaryText, parseDiaryBlocks, type DiaryTextMark } from '../../utils/diaryMarkdown';
import { diaryBlockKey, inlinesText, locateDiaryHighlights, type DiaryPage, type DiaryPageBlock, type DiaryProseBlock } from '../../utils/diaryPagination';
import type { DiaryCapsuleState } from '../../utils/diary';
import { DIARY_MOODS, DIARY_THEMES } from '../../utils/diaryThemeTokens';
import { DiaryAudioPinPill, DiaryPhotoFrame } from './DiaryMomentsDrawer';
import { DiaryCapsuleEnvelope } from './DiaryCapsuleEnvelope';
import { DiaryWaxSeal } from './DiaryWaxSeal';
import { gsap, prefersReducedMotion } from './diaryMotion';

export type DiaryPageSide = 'left' | 'right' | 'single';

// ---------------------------------------------------------------------------
// Page moments: what plays when a page settles into view (GSAP, see diaryMotion.ts)
// ---------------------------------------------------------------------------

/** Photo moments that have developed in this session. Each develops once, the first time its page settles. */
const developedMoments = new Set<string>();

/** Writes `element` in behind a soft ink edge travelling left to right. Returns a function that removes the mask. */
function inkIn(timeline: gsap.core.Timeline, element: HTMLElement, at: number, duration = 0.9): () => void {
  const ink = { edge: 0 };
  const paint = () => {
    const mask = `linear-gradient(100deg, #000 ${ink.edge - 24}%, transparent ${ink.edge}%)`;
    element.style.setProperty('-webkit-mask-image', mask);
    element.style.setProperty('mask-image', mask);
  };
  const unmask = () => {
    element.style.removeProperty('-webkit-mask-image');
    element.style.removeProperty('mask-image');
  };
  paint();
  timeline.to(ink, { edge: 124, duration, ease: 'power1.inOut', onUpdate: paint, onComplete: unmask }, at);
  return unmask;
}

/**
 * Pages settling into view: the mood seal is pressed into the header, the closing flourish and signature are
 * written, a photo seen for the first time develops, and a sealed envelope gets its wax stamped. With `reveal`
 * (a letter that has just been opened) the page's lines are set one after another as well.
 * Nothing here grows past its own block (the reader's no-clipping check measures page bodies).
 * Returns a stop function: it ends every tween and removes the ink masks.
 */
export function playDiaryPageMoments(pages: Element[], options: { reveal?: boolean } = {}): () => void {
  const reduced = prefersReducedMotion();
  const timeline = gsap.timeline();
  const cleanups: Array<() => void> = [];
  pages.forEach((page, order) => {
    const q = gsap.utils.selector(page);
    const films = q('.diary-photo-develop') as HTMLElement[];
    if (reduced) {
      for (const film of films) { film.style.opacity = '0'; developedMoments.add(film.dataset.momentId || ''); }
      return;
    }
    const at = 0.06 + order * 0.06;
    if (options.reveal) {
      timeline.from(q('[data-diary-page-body] > *'), { opacity: 0, y: -6, duration: 0.42, ease: 'power2.out', stagger: 0.07, clearProps: 'opacity,transform' }, at);
    }
    const seal = q('.diary-header-seal');
    if (seal.length) timeline.fromTo(seal, { scale: 0.2, rotation: -50, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.5, ease: 'back.out(2.4)', clearProps: 'transform,opacity' }, at + 0.08);
    for (const path of page.querySelectorAll<SVGPathElement>('.diary-signature-rule path')) {
      const length = typeof path.getTotalLength === 'function' ? path.getTotalLength() : 0;
      if (length > 0) timeline.fromTo(path, { strokeDasharray: length, strokeDashoffset: length }, { strokeDashoffset: 0, duration: 0.45, ease: 'power2.inOut', clearProps: 'strokeDasharray,strokeDashoffset' }, at + 0.04);
    }
    const name = q('.diary-signature-name')[0] as HTMLElement | undefined;
    if (name) cleanups.push(inkIn(timeline, name, at + 0.14, 0.42));
    films.forEach((film, index) => {
      // An instant photo coming up out of the dark. The film stays transparent afterwards (no clearProps). It
      // counts as developed only once that finished on a page still shown: a page re-laid out mid-way (the
      // reader's no-clipping pass can move a photo to the next page) develops it again there.
      const id = film.dataset.momentId || '';
      timeline.fromTo(film, { opacity: 0.94 }, { opacity: 0, duration: 2.2, ease: 'power1.inOut', onComplete: () => { if (film.isConnected) developedMoments.add(id); } }, at + 0.25 + index * 0.18);
      const figure = film.closest('.diary-photo');
      if (figure) timeline.from(figure, { opacity: 0, y: -10, scale: 0.94, duration: 0.6, ease: 'power3.out', clearProps: 'opacity,transform' }, at + index * 0.18);
    });
    const wax = q('.diary-envelope-seal');
    if (wax.length) timeline.fromTo(wax, { scale: 1.7, rotation: -16, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.4, ease: 'power3.in', clearProps: 'transform,opacity' }, at + 0.3);
  });
  return () => {
    timeline.progress(1).kill();
    cleanups.forEach(cleanup => cleanup());
  };
}

/** Draws the highlighter across words that were just highlighted on this page. */
function strokeHighlights(root: HTMLElement, ids: string[]) {
  ids.forEach((id, order) => {
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
    const marks = root.querySelectorAll(`mark[data-highlight-id="${escaped}"]`);
    if (marks.length) gsap.fromTo(marks, { backgroundSize: '0% 100%' }, { backgroundSize: '100% 100%', duration: 0.6, delay: 0.1 + order * 0.2, ease: 'power2.inOut', stagger: 0.16, clearProps: 'backgroundSize' });
    const card = root.querySelector(`.diary-quote-card[data-highlight-id="${escaped}"]`);
    if (card) gsap.fromTo(card, { opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1, duration: 0.5, delay: 0.12, ease: 'power3.out', clearProps: 'opacity,transform' });
  });
}

/** A photo on the page. One not yet developed this session carries the dark film the page moments fade out. */
const PagePhoto: React.FC<{ moment: DiaryPhotoMoment; onOpen?: () => void }> = ({ moment, onOpen }) => {
  const [develop] = useState(() => !developedMoments.has(moment.id) && !prefersReducedMotion());
  return <DiaryPhotoFrame moment={moment} onOpen={onOpen} develop={develop} />;
};

interface DiaryEntryPageProps {
  page: DiaryPage;
  entry: MemoryBubble;
  side: DiaryPageSide;
  theme: DiaryStationeryThemeId;
  font: DiaryFontPreset;
  totalPages: number;
  runningHead: string;
  signature: string;
  style?: React.CSSProperties;
  /** Time-capsule state (with this tab's early openings and this device's broken seals). */
  capsule?: DiaryCapsuleState;
  onOpenEarly?: (entryId: string) => void;
  onBreakSeal?: (entryId: string) => void;
  onOpenPhoto?: (entryId: string, momentId: string) => void;
  onEditHighlight?: (entryId: string, highlightId: string) => void;
  /** The paragraph the Voice Book is reading aloud on this entry (read-along illumination). */
  readingParagraph?: number;
}

const lineHeight = (lines: number) => ({ height: `calc(var(--diary-line) * ${lines})` });

const SignatureFlourish = () => (
  <svg viewBox="0 0 120 14" fill="none" aria-hidden="true">
    <path d="M2 9c14-8 26 4 40-1s18-7 30-2 16 4 22 1M98 7l6-3m0 0 6 3m-6-3v8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

const PencilMark = () => (
  <svg className="diary-hl-note-pencil" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" /><path d="M13.5 7.5l3 3" />
  </svg>
);

/** One physical page of the open book: running head, paginated blocks and the folio. */
export const DiaryEntryPage: React.FC<DiaryEntryPageProps> = ({ page, entry, side, theme, font, totalPages, runningHead, signature, style, capsule, onOpenEarly, onBreakSeal, onOpenPhoto, onEditHighlight, readingParagraph }) => {
  const header = page.blocks.find(block => block.type === 'header');
  const marginNote = header && header.type === 'header' && !header.writtenLaterInHeader ? header.writtenLater : null;
  const highlights = useMemo(
    () => (entry.highlights?.length ? locateDiaryHighlights(entry.highlights, parseDiaryBlocks(entry.summary, { closing: true })) : null),
    [entry.highlights, entry.summary],
  );
  const onMark = onEditHighlight ? (id: string) => onEditHighlight(entry.id, id) : undefined;

  // A highlight saved while this page is open is drawn on with the highlighter (not on first render).
  const pageRef = useRef<HTMLElement>(null);
  const seenHighlights = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    const ids = (entry.highlights || []).map(item => item.id);
    const seen = seenHighlights.current;
    seenHighlights.current = new Set(ids);
    const fresh = seen ? ids.filter(id => !seen.has(id)) : [];
    if (fresh.length && pageRef.current && !prefersReducedMotion()) strokeHighlights(pageRef.current, fresh);
  }, [entry.highlights]);

  const marksFor = (block: DiaryProseBlock): DiaryTextMark[] | undefined => {
    const ranges = highlights?.ranges[diaryBlockKey(block.block)];
    if (!ranges?.length) return undefined;
    const start = block.offset || 0;
    const end = start + inlinesText(block.inlines).length;
    const marks = ranges
      .filter(range => range.end > start && range.start < end)
      .map(range => ({ id: range.id, color: range.color, start: Math.max(0, range.start - start), end: Math.min(end, range.end) - start }));
    return marks.length ? marks : undefined;
  };

  const renderBlock = (block: DiaryPageBlock, index: number) => {
    switch (block.type) {
      case 'header': {
        const mood = entry.mood ? DIARY_MOODS[entry.mood] : undefined;
        return (
          <header key={`h${index}`} className="diary-entry-header">
            <div className="diary-entry-badges">
              <span className="diary-type-badge" data-entry-type={block.entryType}>{block.badge}</span>
              {capsule?.isCapsule && capsule.open && <span className="diary-opened-note">Opened{capsule.sealed || capsule.daysLeft ? ' early' : ''}</span>}
              {mood && entry.mood && <DiaryWaxSeal className="diary-header-seal" color={mood.seal} glyph={entry.mood} size={24} label={`Mood: ${mood.label}`} />}
            </div>
            <h2 className="diary-entry-title"><DiaryText text={block.title} /></h2>
            {block.metaLine && <p className="diary-entry-meta"><DiaryText text={block.metaLine} /></p>}
            {block.writtenLaterInHeader && block.writtenLater && <p className="diary-written-later-inline">{block.writtenLater}</p>}
          </header>
        );
      }
      case 'prose':
        return <DiaryBlockView key={`p${index}`} block={block.block} inlines={block.inlines} continued={block.continued} continues={block.continues} reading={readingParagraph === block.paragraphIndex} marks={marksFor(block)} onMark={onMark} />;
      case 'note':
        return (
          <p key={`n${index}`} className={`diary-hl-note diary-hl-note-${block.color}`} style={lineHeight(block.lines)}>
            <PencilMark /><span className="diary-hl-note-text"><DiaryText text={block.text} /></span>
          </p>
        );
      case 'signature':
        return (
          <div key={`s${index}`} className="diary-signature">
            <div className="diary-signature-rule"><SignatureFlourish /></div>
            <p className="diary-signature-name"><DiaryText text={`— ${signature}`} /></p>
          </div>
        );
      case 'capsule':
        return (
          <div key={`c${index}`} className="diary-capsule-page" style={lineHeight(block.lines)}>
            <DiaryCapsuleEnvelope
              entry={entry}
              state={capsule || { isCapsule: true, sealed: true, ready: false, open: false, bodyHidden: true, daysLeft: 0, unlockLabel: '', countdownLabel: '' }}
              accent={DIARY_THEMES[theme].accent}
              onOpenEarly={() => onOpenEarly?.(entry.id)}
              onBreakSeal={() => onBreakSeal?.(entry.id)}
            />
          </div>
        );
      case 'moment': {
        const moment = (entry.photoMoments || []).find(item => item.id === block.momentId);
        return (
          <div key={`m${index}`} className="diary-moment" style={lineHeight(block.lines)}>
            {moment && <PagePhoto moment={moment} onOpen={onOpenPhoto ? () => onOpenPhoto(entry.id, moment.id) : undefined} />}
          </div>
        );
      }
      case 'gallery': {
        const moments = block.momentIds.map(id => (entry.photoMoments || []).find(item => item.id === id)).filter((item): item is NonNullable<typeof item> => Boolean(item));
        const rows = Math.max(1, Math.ceil(moments.length / 2));
        return (
          <div
            key={`g${index}`}
            className="diary-gallery"
            data-count={moments.length}
            style={{ ...lineHeight(block.lines), gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
          >
            {moments.map(moment => (
              <div key={moment.id} className="diary-gallery-cell">
                <PagePhoto moment={moment} onOpen={onOpenPhoto ? () => onOpenPhoto(entry.id, moment.id) : undefined} />
              </div>
            ))}
          </div>
        );
      }
      case 'audioPin': {
        const pin = (entry.audioPins || []).find(item => item.id === block.pinId);
        return (
          <div key={`a${index}`} className="diary-pin-row" style={lineHeight(block.lines)}>
            {pin && <DiaryAudioPinPill pin={pin} />}
          </div>
        );
      }
      case 'highlights': {
        const items = (entry.highlights || []).filter(item => block.highlightIds.includes(item.id));
        return (
          <div key={`q${index}`} className="diary-quote-cards" style={lineHeight(block.lines)}>
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                className={`diary-quote-card diary-quote-card-${item.color || 'amber'}`}
                data-highlight-id={item.id}
                aria-label={`Kept words: ${item.quote}${item.note ? `. Note: ${item.note}` : ''}. Edit highlight`}
                onClick={() => onEditHighlight?.(entry.id, item.id)}
              >
                <span className="diary-quote-card-text">“<DiaryText text={item.quote.trim()} />”</span>
                {item.note?.trim() && <span className="diary-quote-card-note"><DiaryText text={item.note.trim()} /></span>}
              </button>
            ))}
          </div>
        );
      }
      default:
        return null;
    }
  };

  return (
    <article
      ref={pageRef}
      data-diary-page=""
      data-page-index={page.index}
      data-entry-id={entry.id}
      data-diary-capsule={capsule?.isCapsule && capsule.open ? 'open' : undefined}
      aria-label={`Page ${page.index + 1} of ${totalPages}`}
      className={`diary-page diary-paper diary-page-${side} diary-theme-${theme} diary-font-${font}`}
      style={style}
    >
      {entry.isBookmarked && <span className="diary-ribbon" aria-hidden="true" />}
      {theme === 'kraft-scrapbook' && page.isEntryStart && (
        <>
          <span className="diary-washi diary-washi-left" aria-hidden="true" />
          <span className="diary-washi diary-washi-right" aria-hidden="true" />
        </>
      )}
      {marginNote && <span className="diary-margin-note">{marginNote}</span>}
      <div className="diary-page-inner">
        <div className="diary-running-head" aria-hidden="true"><span><DiaryText text={runningHead} /></span></div>
        <div className="diary-page-body" data-diary-page-body="">
          {page.blocks.map(renderBlock)}
        </div>
        <div className="diary-folio" data-diary-folio="">Page {page.index + 1} of {totalPages}</div>
      </div>
    </article>
  );
};

/** The cream end-paper that pairs with an odd last page on the spread. */
export const DiaryBlankPage: React.FC<{ side: 'left' | 'right'; theme: DiaryStationeryThemeId; font: DiaryFontPreset; label?: string; style?: React.CSSProperties }> = ({ side, theme, font, label, style }) => (
  <div data-diary-blank="" className={`diary-page diary-paper diary-page-${side} diary-page-blank diary-theme-${theme} diary-font-${font}`} style={style} aria-hidden="true">
    <div className="diary-page-inner">{label}</div>
  </div>
);
