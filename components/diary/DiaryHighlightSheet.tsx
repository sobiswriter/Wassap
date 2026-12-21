import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { DiaryHighlight, MemoryBubble } from '../../types';
import { createDiaryAssetId } from '../../utils/diary';
import { DiaryText, parseDiaryBlocks } from '../../utils/diaryMarkdown';
import { DiaryRadioGroup } from './DiaryAppearancePopover';
import { DiarySheet } from './DiarySheet';

type HighlightColor = NonNullable<DiaryHighlight['color']>;

export const DIARY_HIGHLIGHT_COLORS: Array<{ value: HighlightColor; label: string }> = [
  { value: 'amber', label: 'Amber' },
  { value: 'rose', label: 'Rose' },
  { value: 'sage', label: 'Sage' },
  { value: 'ink', label: 'Ink' },
];

/** Colour swatches for highlight pickers (here and in the chat bridge). */
export const highlightColorOptions = () => DIARY_HIGHLIGHT_COLORS.map(option => ({
  ...option,
  render: (checked: boolean) => (
    <>
      <span className={`diary-hl-swatch diary-highlight-${option.value}`} aria-hidden="true" />
      <span>{option.label}</span>
      {checked && <span className="diary-sr-only"> (selected)</span>}
    </>
  ),
}));

/** The entry's sentences, so a highlight can be picked without selecting text (works on touch). */
function entrySentences(summary: string): string[] {
  const seen = new Set<string>();
  const sentences: string[] = [];
  for (const block of parseDiaryBlocks(summary, { closing: true })) {
    for (const part of block.plainText.replace(/\s+/g, ' ').match(/[^.!?…]+(?:[.!?…]+["”’)]*|$)/g) || []) {
      const sentence = part.trim();
      if (sentence.length < 3 || seen.has(sentence)) continue;
      seen.add(sentence);
      sentences.push(sentence);
    }
  }
  return sentences;
}

interface DiaryHighlightSheetProps {
  entry: MemoryBubble;
  /** Editing an existing highlight. */
  highlight?: DiaryHighlight;
  /** Words selected on the page. */
  quote?: string;
  onSave: (highlight: DiaryHighlight) => boolean;
  onRemove: (highlightId: string) => void;
  onClose: () => void;
}

export const DiaryHighlightSheet: React.FC<DiaryHighlightSheetProps> = ({ entry, highlight, quote: selected, onSave, onRemove, onClose }) => {
  const sentences = useMemo(() => (highlight || selected ? [] : entrySentences(entry.summary)), [entry.summary, highlight, selected]);
  const [quote, setQuote] = useState(highlight?.quote || selected?.trim() || '');
  const [color, setColor] = useState<HighlightColor>(highlight?.color || 'amber');
  const [note, setNote] = useState(highlight?.note || '');
  const [error, setError] = useState('');

  // Choosing a line draws the highlighter across it; the lines to choose from are set in one after another.
  // The motion module is loaded on demand: the chat's "To Diary" bridge imports this file for its colour
  // options only, and should not download GSAP for them (inside the studio it is already loaded).
  const previewRef = useRef<HTMLQuoteElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hasQuote = Boolean(quote);
  useLayoutEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import('./diaryMotion').then(({ diaryReveal, gsap, prefersReducedMotion }) => {
      if (cancelled) return;
      const preview = previewRef.current;
      if (hasQuote && preview && !prefersReducedMotion()) {
        const tween = gsap.fromTo(preview, { backgroundSize: '0% 100%' }, { backgroundSize: '100% 100%', duration: 0.62, delay: 0.12, ease: 'power2.inOut', clearProps: 'backgroundSize' });
        stop = () => tween.progress(1).kill();
      } else if (!hasQuote) {
        const options = [...(listRef.current?.querySelectorAll('[role="radio"]') || [])].slice(0, 8);
        const tween = diaryReveal(options, { y: 8, stagger: 0.04, duration: 0.3, delay: 0.08 });
        stop = () => tween?.progress(1).kill();
      }
    });
    return () => { cancelled = true; stop?.(); };
  }, [hasQuote]);

  const save = () => {
    const text = quote.trim();
    if (!text) { setError('Choose the words to highlight first.'); return; }
    const next: DiaryHighlight = { id: highlight?.id || createDiaryAssetId('h'), quote: text, color };
    if (note.trim()) next.note = note.trim();
    if (!onSave(next)) setError("Couldn't save the highlight. Your device storage may be full.");
  };

  return (
    <DiarySheet
      label={highlight ? 'Edit highlight' : 'Highlight'}
      heading={highlight ? 'Edit highlight' : 'Highlight a line'}
      closeLabel="Close highlight"
      className="diary-hl-sheet"
      onClose={onClose}
      footer={(
        <>
          {highlight && (
            <button type="button" className="diary-btn diary-btn-danger diary-foot-start" onClick={() => onRemove(highlight.id)}>
              <Trash2 size={16} aria-hidden="true" />Remove
            </button>
          )}
          <button type="button" className="diary-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="diary-btn diary-btn-primary" onClick={save}>Save highlight</button>
        </>
      )}
    >
      {quote ? (
        <blockquote ref={previewRef} className={`diary-hl-preview diary-highlight-${color}`}>
          “<DiaryText text={quote} />”
          {!highlight && !selected && <button type="button" className="diary-link-btn diary-hl-change" onClick={() => setQuote('')}>Choose another line</button>}
        </blockquote>
      ) : sentences.length ? (
        <div className="diary-field" ref={listRef}>
          <span className="diary-field-label">Choose a line from this page</span>
          <DiaryRadioGroup<string>
            label="Line to highlight"
            options={sentences.map(sentence => ({ value: sentence, label: sentence }))}
            value={null}
            onChange={setQuote}
            className="diary-hl-sentences"
            optionClassName="diary-hl-sentence"
          />
        </div>
      ) : (
        <p className="diary-hint">This page has no words to highlight yet.</p>
      )}
      <div className="diary-field diary-gap-top">
        <span className="diary-field-label">Highlighter</span>
        <DiaryRadioGroup<HighlightColor> label="Highlight colour" options={highlightColorOptions()} value={color} onChange={setColor} className="diary-segmented" optionClassName="diary-chip diary-hl-option" />
      </div>
      <div className="diary-field">
        <label htmlFor="diary-hl-note">Margin note</label>
        <input id="diary-hl-note" className="diary-input" value={note} maxLength={120} placeholder="Why this line stays with you" onChange={event => setNote(event.target.value)} />
        <p className="diary-hint">Written in pencil under the line, in the notebook only.</p>
      </div>
      {error && <p className="diary-error" role="alert">{error}</p>}
    </DiarySheet>
  );
};
