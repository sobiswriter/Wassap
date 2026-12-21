import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DiaryPhotoMoment, MemoryBubble } from '../../types';
import { DiaryBlockView, DiaryText } from '../../utils/diaryMarkdown';
import { formatDiaryEntryDate } from '../../utils/diary';
import {
  buildDiaryFileName,
  diaryExportSignature,
  formatDiaryExportMeta,
  isSafeDiaryDataUrl,
  layoutDiaryExportEntry,
  safeHighlightColor,
  sealedCapsuleLine,
  type DiaryExportInput,
} from '../../utils/diaryExport';
import { DIARY_INK_SAVER, DIARY_MOODS } from '../../utils/diaryThemeTokens';
import { DiaryWaxSeal } from './DiaryWaxSeal';

// D23: the album renders into its own body-level root; print CSS (scoped under body.diary-printing)
// hides everything else, so the studio's own styles never change how the rest of the app prints.

const PrintPhoto: React.FC<{ moment: DiaryPhotoMoment; src?: string }> = ({ moment, src }) => {
  if (!isSafeDiaryDataUrl(src)) return null;
  const caption = [moment.caption?.trim(), moment.takenLabel?.trim()].filter(Boolean).join(' · ');
  return (
    <figure className={`diary-print-photo diary-print-frame-${moment.frameStyle || 'polaroid'}`}>
      <img src={src} alt={moment.caption?.trim() || 'Photo moment'} />
      {caption && <figcaption><DiaryText text={caption} /></figcaption>}
    </figure>
  );
};

const PrintEntry: React.FC<{ input: DiaryExportInput; entry: MemoryBubble }> = ({ input, entry }) => {
  const items = useMemo(() => layoutDiaryExportEntry(entry, input.options), [entry, input.options]);
  const sealed = input.sealedIds.includes(entry.id);
  const mood = entry.mood ? DIARY_MOODS[entry.mood] : undefined;
  return (
    <article className="diary-print-sheet diary-print-entry">
      <header className="diary-print-entry-head">
        {mood && entry.mood && <DiaryWaxSeal className="diary-print-seal" color={mood.seal} glyph={entry.mood} size={26} label={`Mood: ${mood.label}`} />}
        <h2><DiaryText text={entry.title} /></h2>
        <p className="diary-print-meta"><DiaryText text={formatDiaryExportMeta(entry)} /></p>
      </header>
      {sealed ? (
        <div className="diary-print-envelope">
          {entry.sealedPrompt?.trim() && <p className="diary-print-envelope-label"><DiaryText text={entry.sealedPrompt.trim()} /></p>}
          <p>{sealedCapsuleLine(entry)}</p>
        </div>
      ) : (
        <div className="diary-print-body">
          {items.map((item, index) => {
            switch (item.kind) {
              case 'block':
                return (
                  <React.Fragment key={index}>
                    <DiaryBlockView block={item.block} marks={item.marks.map(mark => ({ ...mark, color: safeHighlightColor(mark.color) }))} />
                    {item.notes.map(note => (
                      <p key={note.id} className={`diary-print-note diary-hl-note-${safeHighlightColor(note.color)}`}>✎ <DiaryText text={note.note!.trim()} /></p>
                    ))}
                  </React.Fragment>
                );
              case 'photo':
                return <PrintPhoto key={index} moment={item.moment} src={input.media[item.moment.mediaId]} />;
              case 'gallery':
                return (
                  <div key={index} className="diary-print-gallery">
                    {item.moments.map(moment => <PrintPhoto key={moment.id} moment={moment} src={input.media[moment.mediaId]} />)}
                  </div>
                );
              case 'pin':
                return <p key={index} className="diary-print-pin">🎧 <DiaryText text={item.pin.label} /></p>;
              case 'cards':
                return (
                  <div key={index} className="diary-print-cards">
                    {item.highlights.map(highlight => (
                      <div key={highlight.id} className={`diary-print-card diary-quote-card-${safeHighlightColor(highlight.color)}`}>
                        <p>“<DiaryText text={highlight.quote.trim()} />”</p>
                        {highlight.note?.trim() && <p className="diary-print-card-note"><DiaryText text={highlight.note.trim()} /></p>}
                      </div>
                    ))}
                  </div>
                );
              default:
                return null;
            }
          })}
          <p className="diary-print-signature"><DiaryText text={`— ${diaryExportSignature(input, entry)}`} /></p>
        </div>
      )}
    </article>
  );
};

export const DiaryPrintAlbum: React.FC<{ input: DiaryExportInput }> = ({ input }) => {
  const { options } = input;
  const coverSrc = input.chat.diaryNotebookMeta?.coverMediaId ? input.media[input.chat.diaryNotebookMeta.coverMediaId] : undefined;
  const style = options.inkSaver
    ? ({
      '--diary-paper': DIARY_INK_SAVER.paper,
      '--diary-paper-edge': DIARY_INK_SAVER.paperEdge,
      '--diary-ink': DIARY_INK_SAVER.ink,
      '--diary-muted': DIARY_INK_SAVER.muted,
      '--diary-accent': DIARY_INK_SAVER.accentFor(input.theme),
      '--diary-accent-ink': DIARY_INK_SAVER.accentFor(input.theme),
    } as React.CSSProperties)
    : undefined;
  return (
    <div
      className={`diary-print-album diary-theme-${input.theme} diary-font-${input.font}${options.inkSaver ? ' diary-print-ink-saver' : ''}`}
      style={style}
      data-diary-print=""
    >
      {options.cover && (
        <section className="diary-print-sheet diary-print-cover">
          {isSafeDiaryDataUrl(coverSrc) && <img className="diary-print-cover-photo" src={coverSrc} alt="" />}
          <h1><DiaryText text={input.title} /></h1>
          {input.subtitle && <p className="diary-print-subtitle"><DiaryText text={input.subtitle} /></p>}
          <p className="diary-print-kept"><DiaryText text={input.chat.name} /></p>
        </section>
      )}
      {options.dedication && (input.dedication || input.keptByLine) && (
        <section className="diary-print-sheet diary-print-dedication">
          {input.keptByLine && <p className="diary-print-kicker"><DiaryText text={input.keptByLine} /></p>}
          {input.dedication && <p className="diary-print-dedication-text"><DiaryText text={input.dedication} /></p>}
        </section>
      )}
      {options.toc && input.pages.length > 1 && (
        <section className="diary-print-sheet diary-print-toc">
          <h2>Contents</h2>
          <ol>
            {input.pages.map(entry => (
              <li key={entry.id}>
                <span className="diary-print-toc-title"><DiaryText text={entry.title} /></span>
                <span className="diary-print-toc-date">{formatDiaryEntryDate(entry, 'row')}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {input.pages.map(entry => <PrintEntry key={entry.id} input={input} entry={entry} />)}
    </div>
  );
};

/**
 * Mounts the album on document.body, adds `body.diary-printing`, waits for images to decode, names the PDF
 * through document.title, calls window.print() and restores everything on afterprint.
 */
export const DiaryPrintPortal: React.FC<{ input: DiaryExportInput; onDone: () => void }> = ({ input, onDone }) => {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'diary-print-root';
    return element;
  });
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    document.body.appendChild(host);
    const previousTitle = document.title;
    let finished = false;
    let fallback: number | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('afterprint', finish);
      if (fallback) window.clearTimeout(fallback);
      document.body.classList.remove('diary-printing');
      document.title = previousTitle;
      doneRef.current();
    };
    const run = async () => {
      const images: HTMLImageElement[] = Array.from(host.getElementsByTagName('img'));
      await Promise.all(images.map(image => (image.decode ? image.decode().catch(() => {}) : Promise.resolve())));
      if (finished) return;
      document.body.classList.add('diary-printing');
      document.title = buildDiaryFileName('pdf', input.chat.name);
      window.addEventListener('afterprint', finish);
      window.print();
      // A browser without afterprint support is restored when the page gets focus back.
      if (typeof (window as { onafterprint?: unknown }).onafterprint === 'undefined') fallback = window.setTimeout(finish, 1000);
    };
    const frame = window.requestAnimationFrame(() => { void run(); });
    return () => {
      window.cancelAnimationFrame(frame);
      finished = true;
      window.removeEventListener('afterprint', finish);
      if (fallback) window.clearTimeout(fallback);
      document.body.classList.remove('diary-printing');
      document.title = previousTitle;
      host.remove();
    };
  }, [host, input]);

  return createPortal(<DiaryPrintAlbum input={input} />, host);
};
