import React from 'react';
import {
  isDiarySalutationLine,
  splitDiaryParagraphs,
  tokenizeDiaryInline,
  unwrapItalicLine,
  type DiaryInline,
} from './diary';

// Safe diary typography: every piece of user or persona text is rendered as a React text node.
// No raw HTML injection is used here or anywhere in components/diary (a unit test scans for it).

export type { DiaryInline } from './diary';
export type DiaryBlockKind = 'epigraph' | 'salutation' | 'paragraph' | 'pullQuote' | 'closing';

export interface DiaryBlock {
  kind: DiaryBlockKind;
  /** Index of the source paragraph (blank-line separated) this block came from. */
  paragraphIndex: number;
  inlines: DiaryInline[];
  plainText: string;
}

export const parseDiaryInline = tokenizeDiaryInline;

const EPIGRAPH_MAX_CHARS = 160;
const PULL_QUOTE_MAX_CHARS = 220;
const PULL_QUOTE = /^["“][^"“”\n]+["”][.!?…]*$/;

const toBlock = (kind: DiaryBlockKind, paragraphIndex: number, text: string): DiaryBlock => {
  const inlines = parseDiaryInline(text);
  return { kind, paragraphIndex, inlines, plainText: inlines.map(inline => inline.text).join('') };
};

/**
 * Splits an entry into typographic blocks. Paragraph 0's wholly italic leading lines become the epigraph,
 * a `Dear Diary,` style line becomes the salutation, a short paragraph wholly in quotes becomes a pull-quote,
 * and (with `closing` on, 3+ paragraphs) the final paragraph becomes the whispered closing.
 */
export function parseDiaryBlocks(summary: string | undefined, options: { closing?: boolean } = {}): DiaryBlock[] {
  const paragraphs = splitDiaryParagraphs(summary);
  const blocks: DiaryBlock[] = [];
  let openingDone = false;
  paragraphs.forEach((paragraph, index) => {
    let rest = paragraph;
    if (!openingDone) {
      const lines = paragraph.split('\n');
      const epigraph: string[] = [];
      if (index === 0) {
        while (lines.length && !isDiarySalutationLine(lines[0]) && lines[0].length <= EPIGRAPH_MAX_CHARS && unwrapItalicLine(lines[0]) !== null) {
          epigraph.push(lines.shift() as string);
        }
      }
      const salutation = lines.length && isDiarySalutationLine(lines[0]) ? (lines.shift() as string) : null;
      if (epigraph.length) blocks.push(toBlock('epigraph', index, epigraph.join('\n')));
      if (salutation) blocks.push(toBlock('salutation', index, salutation));
      rest = lines.join('\n').trim();
      // A paragraph that is only the epigraph may be followed by the salutation in the next paragraph.
      openingDone = !(index === 0 && epigraph.length > 0 && !salutation && !rest);
      if (!rest) return;
    }
    const isQuote = !rest.includes('\n') && rest.length <= PULL_QUOTE_MAX_CHARS && PULL_QUOTE.test(rest);
    const isClosing = Boolean(options.closing) && paragraphs.length >= 3 && index === paragraphs.length - 1;
    blocks.push(toBlock(isQuote ? 'pullQuote' : isClosing ? 'closing' : 'paragraph', index, rest));
  });
  return blocks;
}

// Colour emoji sit in a zero line-height span so fallback emoji fonts never stretch a ruled line.
const EMOJI_SEQUENCE = /(\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?)*)/u;

function renderPlain(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  text.split('\n').forEach((line, lineIndex) => {
    if (lineIndex > 0) nodes.push(<br key={`${keyPrefix}-br-${lineIndex}`} />);
    line.split(EMOJI_SEQUENCE).forEach((part, partIndex) => {
      if (!part) return;
      nodes.push(partIndex % 2 === 1
        ? <span key={`${keyPrefix}-${lineIndex}-${partIndex}`} className="diary-emoji">{part}</span>
        : <React.Fragment key={`${keyPrefix}-${lineIndex}-${partIndex}`}>{part}</React.Fragment>);
    });
  });
  return nodes;
}

/** Plain text (titles, names, labels) with the same emoji and line-break handling as diary prose. */
export const DiaryText: React.FC<{ text: string }> = ({ text }) => <>{renderPlain(text || '', 't')}</>;

/** A highlighter wash over plain-text offsets [start, end) of the rendered inlines. */
export interface DiaryTextMark { id: string; start: number; end: number; color: string }

const wrapInline = (kind: DiaryInline['kind'], key: string, content: React.ReactNode) =>
  kind === 'em' ? <em key={key}>{content}</em> : kind === 'strong' ? <strong key={key}>{content}</strong> : <React.Fragment key={key}>{content}</React.Fragment>;

export const DiaryInlineText: React.FC<{ inlines: DiaryInline[]; marks?: DiaryTextMark[]; onMark?: (id: string) => void }> = ({ inlines, marks, onMark }) => {
  if (!marks?.length) return <>{inlines.map((inline, index) => wrapInline(inline.kind, String(index), renderPlain(inline.text, `i${index}`)))}</>;
  const nodes: React.ReactNode[] = [];
  let offset = 0;
  inlines.forEach((inline, index) => {
    const from = offset;
    const to = offset + inline.text.length;
    offset = to;
    const cuts = new Set<number>([from, to]);
    for (const mark of marks) {
      if (mark.start > from && mark.start < to) cuts.add(mark.start);
      if (mark.end > from && mark.end < to) cuts.add(mark.end);
    }
    const points = Array.from(cuts).sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const key = `${index}-${i}`;
      const content = wrapInline(inline.kind, `w${key}`, renderPlain(inline.text.slice(a - from, b - from), `i${key}`));
      const mark = marks.find(item => item.start <= a && item.end >= b);
      if (!mark) { nodes.push(<React.Fragment key={key}>{content}</React.Fragment>); continue; }
      nodes.push(
        <mark
          key={key}
          className={`diary-highlight diary-highlight-${mark.color}`}
          data-highlight-id={mark.id}
          {...(onMark ? {
            role: 'button',
            tabIndex: 0,
            title: 'Edit highlight',
            onClick: () => onMark(mark.id),
            onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onMark(mark.id); } },
          } : {})}
        >
          {content}
        </mark>,
      );
    }
  });
  return <>{nodes}</>;
};

const BLOCK_CLASS: Record<DiaryBlockKind, string> = {
  epigraph: 'diary-epigraph',
  salutation: 'diary-salutation',
  paragraph: 'diary-paragraph',
  pullQuote: 'diary-pullquote',
  closing: 'diary-closing',
};

export interface DiaryBlockViewProps {
  block: DiaryBlock;
  /** A page-sized fragment of the block; defaults to the whole block. */
  inlines?: DiaryInline[];
  /** The fragment continues text from the previous page. */
  continued?: boolean;
  /** The fragment continues on the next page. */
  continues?: boolean;
  /** Read-along illumination while the Voice Book narrates this paragraph. */
  reading?: boolean;
  className?: string;
  /** Highlighter washes, relative to this fragment's text. */
  marks?: DiaryTextMark[];
  onMark?: (id: string) => void;
}

export const DiaryBlockView: React.FC<DiaryBlockViewProps> = ({ block, inlines, continued, continues, reading, className, marks, onMark }) => {
  const classes = ['diary-block', BLOCK_CLASS[block.kind], className].filter(Boolean).join(' ');
  const attributes = {
    className: classes,
    'data-paragraph-index': block.paragraphIndex,
    'data-block-kind': block.kind,
    ...(continued ? { 'data-continued': 'true' } : {}),
    ...(continues ? { 'data-continues': 'true' } : {}),
    ...(reading ? { 'data-reading': 'true' } : {}),
  };
  const text = <DiaryInlineText inlines={inlines || block.inlines} marks={marks} onMark={onMark} />;
  const content = block.kind === 'salutation' ? <span className="diary-salutation-text">{text}</span> : text;
  return block.kind === 'pullQuote'
    ? <blockquote {...attributes}>{content}</blockquote>
    : <p {...attributes}>{content}</p>;
};
