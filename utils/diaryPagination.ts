import type { DiaryEntryType, DiaryHighlight, MemoryBubble } from '../types';
import { parseDiaryBlocks, type DiaryBlock, type DiaryBlockKind, type DiaryInline } from './diaryMarkdown';
import {
  DIARY_ENTRY_TYPE_LABELS,
  classifyDiaryEntry,
  formatDiaryEntryDate,
  formatWrittenLaterNote,
  getWrittenLaterDays,
  isDiaryCapsuleSealed,
} from './diary';

// Smart pagination for the open-book reader. Pure line-budget logic: every block occupies a whole number of
// lines (the reader's CSS makes each block exactly `lines x --diary-line` tall, with one blank line between
// blocks), so pages never scroll and never clip. The browser passes a canvas-based measurer; tests and the
// fallback use a greedy word-wrap over character counts.

export type DiaryTextVariant = 'body' | 'epigraph' | 'salutation' | 'pullQuote' | 'closing' | 'title' | 'meta';

export interface DiaryTextMeasurer {
  /** Wrapped line count of `inlines` inside the box used for `variant`. */
  countLines(inlines: DiaryInline[], variant: DiaryTextVariant): number;
}

export interface DiaryPageLayout {
  charsPerLine: number;
  titleCharsPerLine: number;
  linesPerPage: number;
  /** Fraction of `linesPerPage` that may be filled (lowered by the reader if a rendered page overflows). */
  capacityFactor: number;
  measure?: DiaryTextMeasurer;
  /** Lines taken by one photo moment and one audio pin (both atomic). */
  momentLines?: number;
  pinLines?: number;
}

export interface DiaryHeaderBlock {
  type: 'header';
  entryType?: DiaryEntryType;
  lines: number;
  badge: string;
  title: string;
  titleLines: number;
  metaLine: string;
  metaLines: number;
  writtenLater: string | null;
  writtenLaterInHeader: boolean;
}
export interface DiaryProseBlock {
  type: 'prose';
  lines: number;
  block: DiaryBlock;
  inlines: DiaryInline[];
  paragraphIndex: number;
  /** Plain-text offset of this fragment inside its block (highlights map onto fragments with it). */
  offset: number;
  continued: boolean;
  continues: boolean;
}
export interface DiaryMomentBlock { type: 'moment'; lines: number; momentId: string }
export interface DiaryAudioPinBlock { type: 'audioPin'; lines: number; pinId: string }
export interface DiaryHighlightsBlock { type: 'highlights'; lines: number; highlightIds: string[] }
/** A highlight's margin note, written under the paragraph that holds the highlighted words. */
export interface DiaryNoteBlock { type: 'note'; lines: number; highlightId: string; text: string; color: string }
export interface DiarySignatureBlock { type: 'signature'; lines: number }
export interface DiaryCapsuleBlock { type: 'capsule'; lines: number }
export interface DiaryGalleryBlock { type: 'gallery'; lines: number; momentIds: string[] }

export type DiaryPageBlock =
  | DiaryHeaderBlock
  | DiaryProseBlock
  | DiaryMomentBlock
  | DiaryAudioPinBlock
  | DiaryHighlightsBlock
  | DiaryNoteBlock
  | DiarySignatureBlock
  | DiaryCapsuleBlock
  | DiaryGalleryBlock;

export interface DiaryPage {
  index: number;
  entryId: string;
  entryPageIndex: number;
  isEntryStart: boolean;
  isEntryEnd: boolean;
  blocks: DiaryPageBlock[];
  usedLines: number;
  capacity: number;
  paragraphIndices: number[];
}

export interface DiaryPaginationOptions {
  todayKey: string;
  /** Phones show "Written N days later" under the header; the spread writes it in the outer margin. */
  writtenLaterInHeader?: boolean;
  /** Overrides the sealed-capsule check (default: `unlockAt` is after today). */
  isSealed?: (entry: MemoryBubble) => boolean;
  /** Per-entry layout (entries may use their own font). */
  layoutForEntry?: (entry: MemoryBubble) => DiaryPageLayout;
  /** The sign-off under the last paragraph (long names wrap instead of being cut). */
  signatureFor?: (entry: MemoryBubble) => string;
}

export const DIARY_SIGNATURE_LINES = 2;
const SENTENCE_END = /(?:\.\.\.|[.!?…])["”’)]*$/;

export const getPageCapacity = (layout: DiaryPageLayout) =>
  Math.max(6, Math.floor(layout.linesPerPage * layout.capacityFactor));

// ---------------------------------------------------------------------------
// Character-based measurer (Node tests and fallback)
// ---------------------------------------------------------------------------

const EMOJI_RUN = /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}])?)*)/gu;

export function visualLength(word: string): number {
  return Array.from(word.replace(EMOJI_RUN, '##')).filter(ch => !/[\p{M}\u200D\uFE0F]/u.test(ch)).length;
}

export function wrapLineCount(text: string, width: number, measure: (word: string) => number = visualLength, space = 1): number {
  const limit = Math.max(1, width);
  let total = 0;
  for (const hardLine of text.split('\n')) {
    const words = hardLine.split(/\s+/).filter(Boolean);
    let lines = 1;
    let current = 0;
    for (const word of words) {
      const w = measure(word);
      if (current > 0 && current + space + w <= limit + 0.01) {
        current += space + w;
        continue;
      }
      if (current > 0) lines += 1;
      if (w > limit) {
        lines += Math.ceil(w / limit) - 1;
        current = w - Math.floor(w / limit) * limit || limit;
      } else {
        current = w;
      }
    }
    total += lines;
  }
  return Math.max(1, total);
}

export function createCharMeasurer(layout: Pick<DiaryPageLayout, 'charsPerLine' | 'titleCharsPerLine'>): DiaryTextMeasurer {
  const widths: Record<DiaryTextVariant, number> = {
    body: layout.charsPerLine,
    epigraph: Math.floor(layout.charsPerLine / 0.92),
    salutation: layout.charsPerLine,
    pullQuote: Math.floor(layout.charsPerLine * 0.85),
    closing: Math.floor(layout.charsPerLine * 0.9),
    title: layout.titleCharsPerLine,
    meta: Math.floor(layout.charsPerLine * 1.15),
  };
  return {
    countLines: (inlines, variant) => wrapLineCount(inlines.map(inline => inline.text).join(''), widths[variant]),
  };
}

// ---------------------------------------------------------------------------
// Inline slicing helpers
// ---------------------------------------------------------------------------

export const inlinesText = (inlines: DiaryInline[]) => inlines.map(inline => inline.text).join('');

/** The inline tokens covering plain-text offsets [start, end). */
export function sliceInlines(inlines: DiaryInline[], start: number, end: number): DiaryInline[] {
  const out: DiaryInline[] = [];
  let offset = 0;
  for (const inline of inlines) {
    const from = offset;
    const to = offset + inline.text.length;
    offset = to;
    const a = Math.max(start, from);
    const b = Math.min(end, to);
    if (b > a) out.push({ kind: inline.kind, text: inline.text.slice(a - from, b - from) });
  }
  return out;
}

const variantFor = (kind: DiaryBlockKind): DiaryTextVariant =>
  kind === 'paragraph' ? 'body' : kind;

interface SplitPoint { head: DiaryInline[]; tail: DiaryInline[]; headLines: number; tailLines: number; tailStart: number }

/** Break offsets: index of the whitespace character separating head and tail. */
function breakOffsets(text: string): { sentences: number[]; words: number[] } {
  const sentences: number[] = [];
  const words: number[] = [];
  for (let i = 1; i < text.length - 1; i++) {
    if (!/\s/.test(text[i]) || /\s/.test(text[i - 1])) continue;
    words.push(i);
    if (SENTENCE_END.test(text.slice(Math.max(0, i - 4), i))) sentences.push(i);
  }
  return { sentences, words };
}

function trySplit(
  inlines: DiaryInline[],
  variant: DiaryTextVariant,
  room: number,
  measure: DiaryTextMeasurer,
  wasteAllowance: number,
): SplitPoint | null {
  const text = inlinesText(inlines);
  if (room < 2) return null;
  const { sentences, words } = breakOffsets(text);
  const evaluate = (offset: number): SplitPoint => {
    const head = sliceInlines(inlines, 0, offset);
    let tailStart = offset;
    while (tailStart < text.length && /\s/.test(text[tailStart])) tailStart += 1;
    const tail = sliceInlines(inlines, tailStart, text.length);
    return { head, tail, headLines: measure.countLines(head, variant), tailLines: measure.countLines(tail, variant), tailStart };
  };
  // Largest offset whose head still fits (line counts never shrink as the head grows).
  const best = (candidates: number[]): SplitPoint | null => {
    let lo = 0;
    let hi = candidates.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (measure.countLines(sliceInlines(inlines, 0, candidates[mid]), variant) <= room) { found = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    for (let i = found; i >= 0; i--) {
      const point = evaluate(candidates[i]);
      if (point.headLines < 2) return null;
      if (point.tailLines >= 2) return point;
    }
    return null;
  };
  const sentence = best(sentences);
  if (sentence && room - sentence.headLines <= wasteAllowance) return sentence;
  return best(words) || sentence;
}

// ---------------------------------------------------------------------------
// Entry and notebook pagination
// ---------------------------------------------------------------------------

function buildHeader(entry: MemoryBubble, measure: DiaryTextMeasurer, options: DiaryPaginationOptions): DiaryHeaderBlock {
  const title = (entry.title || '').trim() || 'Untitled page';
  const metaLine = [formatDiaryEntryDate(entry, 'header'), entry.location?.trim(), entry.weather?.trim()].filter(Boolean).join(' · ');
  const writtenLater = formatWrittenLaterNote(getWrittenLaterDays(entry));
  const titleLines = measure.countLines([{ kind: 'text', text: title }], 'title');
  const metaLines = metaLine ? measure.countLines([{ kind: 'text', text: metaLine }], 'meta') : 0;
  const writtenLaterInHeader = Boolean(options.writtenLaterInHeader && writtenLater);
  const entryType = classifyDiaryEntry(entry);
  return {
    type: 'header',
    entryType,
    badge: DIARY_ENTRY_TYPE_LABELS[entryType],
    title,
    titleLines,
    metaLine,
    metaLines,
    writtenLater,
    writtenLaterInHeader,
    lines: 1 + titleLines + metaLines + (writtenLaterInHeader ? 1 : 0),
  };
}

const clampAnchor = (value: unknown, paragraphCount: number): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(Math.max(0, Math.round(value)), paragraphCount);
};

// ---------------------------------------------------------------------------
// Highlights: the first occurrence of each quote in the prose gets the wash; the rest become quote cards
// ---------------------------------------------------------------------------

export interface DiaryHighlightRange { id: string; start: number; end: number; color: string }
export interface DiaryHighlightLayout {
  /** Ranges inside each block's plain text, keyed by diaryBlockKey. */
  ranges: Record<string, DiaryHighlightRange[]>;
  /** Highlight ids with a margin note, written after the block that holds them. */
  notesAfter: Record<string, string[]>;
  /** Highlights whose words are not in the prose (or came from the chat): quote cards on the last page. */
  loose: string[];
}

/** Paragraph index plus kind is unique inside one entry (a paragraph yields at most one block of each kind). */
export const diaryBlockKey = (block: Pick<DiaryBlock, 'paragraphIndex' | 'kind'>) => `${block.paragraphIndex}:${block.kind}`;

/** Whitespace-insensitive search (a selection across a line break reads as a space). */
function findLoosely(haystack: string, needle: string): { start: number; end: number } | null {
  const target = needle.replace(/\s+/g, ' ').trim();
  if (!target) return null;
  let normalized = '';
  const map: number[] = [];
  for (let i = 0; i < haystack.length; i += 1) {
    const isSpace = /\s/.test(haystack[i]);
    if (isSpace && normalized.endsWith(' ')) continue;
    normalized += isSpace ? ' ' : haystack[i];
    map.push(i);
  }
  const index = normalized.indexOf(target);
  if (index === -1) return null;
  return { start: map[index], end: map[index + target.length - 1] + 1 };
}

export function locateDiaryHighlights(highlights: DiaryHighlight[] | undefined, blocks: DiaryBlock[]): DiaryHighlightLayout {
  const layout: DiaryHighlightLayout = { ranges: {}, notesAfter: {}, loose: [] };
  for (const highlight of highlights || []) {
    if (!highlight?.id || !highlight.quote?.trim()) continue;
    let placed = false;
    for (const block of blocks) {
      const found = findLoosely(block.plainText, highlight.quote);
      if (!found) continue;
      const key = diaryBlockKey(block);
      const taken = layout.ranges[key] || [];
      if (taken.some(range => range.start < found.end && found.start < range.end)) continue;
      layout.ranges[key] = [...taken, { id: highlight.id, start: found.start, end: found.end, color: highlight.color || 'amber' }];
      if (highlight.note?.trim()) layout.notesAfter[key] = [...(layout.notesAfter[key] || []), highlight.id];
      placed = true;
      break;
    }
    if (!placed) layout.loose.push(highlight.id);
  }
  return layout;
}

type StreamItem =
  | { kind: 'prose'; block: DiaryBlock; isLastProse: boolean; notes: DiaryNoteBlock[] }
  | { kind: 'atomic'; block: DiaryMomentBlock | DiaryAudioPinBlock };

export function paginateDiaryEntry(entry: MemoryBubble, layout: DiaryPageLayout, options: DiaryPaginationOptions): DiaryPage[] {
  const measure = layout.measure || createCharMeasurer(layout);
  const capacity = getPageCapacity(layout);
  const sealed = options.isSealed ? options.isSealed(entry) : isDiaryCapsuleSealed(entry, options.todayKey);
  const pages: Array<{ blocks: DiaryPageBlock[]; used: number }> = [];
  let page = { blocks: [] as DiaryPageBlock[], used: 0 };
  pages.push(page);
  // One blank line separates blocks; the signature's own flourish line already separates it from the text.
  const gapBefore = (block: Pick<DiaryPageBlock, 'type'>) => (page.blocks.length && block.type !== 'signature' ? 1 : 0);
  const newPage = () => { page = { blocks: [], used: 0 }; pages.push(page); };
  const room = () => capacity - page.used - (page.blocks.length ? 1 : 0);
  const place = (block: DiaryPageBlock) => { page.used += gapBefore(block) + block.lines; page.blocks.push(block); };

  if (sealed) {
    place({ type: 'capsule', lines: capacity });
  } else {
    place(buildHeader(entry, measure, options));
    const blocks = parseDiaryBlocks(entry.summary, { closing: true });
    const paragraphCount = blocks.length ? blocks[blocks.length - 1].paragraphIndex + 1 : 0;
    const momentLines = Math.max(3, Math.min(layout.momentLines ?? 9, capacity - 2));
    const pinLines = Math.max(1, layout.pinLines ?? 2);
    const anchored = new Map<number, Array<DiaryMomentBlock | DiaryAudioPinBlock>>();
    const gallery: string[] = [];
    const anchor = (position: number | null, block: DiaryMomentBlock | DiaryAudioPinBlock) => {
      if (position === null) return false;
      if (!anchored.has(position)) anchored.set(position, []);
      anchored.get(position)!.push(block);
      return true;
    };
    for (const moment of entry.photoMoments || []) {
      if (!anchor(clampAnchor(moment.afterParagraph, paragraphCount), { type: 'moment', lines: momentLines, momentId: moment.id })) gallery.push(moment.id);
    }
    for (const pin of entry.audioPins || []) {
      anchor(clampAnchor(pin.afterParagraph, paragraphCount) ?? paragraphCount, { type: 'audioPin', lines: pinLines, pinId: pin.id });
    }

    const highlightLayout = locateDiaryHighlights(entry.highlights, blocks);
    const highlightById = new Map((entry.highlights || []).filter(Boolean).map(highlight => [highlight.id, highlight]));
    const notesFor = (block: DiaryBlock): DiaryNoteBlock[] => (highlightLayout.notesAfter[diaryBlockKey(block)] || []).flatMap(id => {
      const highlight = highlightById.get(id);
      const text = highlight?.note?.trim();
      if (!highlight || !text) return [];
      return [{ type: 'note' as const, highlightId: id, text, color: highlight.color || 'amber', lines: measure.countLines([{ kind: 'text', text: `~ ${text}` }], 'closing') }];
    });

    const stream: StreamItem[] = [];
    for (const item of anchored.get(0) || []) stream.push({ kind: 'atomic', block: item });
    blocks.forEach((block, index) => {
      stream.push({ kind: 'prose', block, isLastProse: index === blocks.length - 1, notes: notesFor(block) });
      const next = blocks[index + 1];
      if (!next || next.paragraphIndex !== block.paragraphIndex) {
        for (const item of anchored.get(block.paragraphIndex + 1) || []) stream.push({ kind: 'atomic', block: item });
      }
    });
    if (!blocks.length) {
      for (const [position, items] of anchored) if (position !== 0) items.forEach(item => stream.push({ kind: 'atomic', block: item }));
    }

    const wasteAllowance = Math.max(3, Math.floor(capacity * 0.15));
    const signatureName = options.signatureFor?.(entry);
    const signatureLines = signatureName
      ? 1 + measure.countLines([{ kind: 'text', text: `— ${signatureName}` }], 'salutation')
      : DIARY_SIGNATURE_LINES;
    const signatureCost = signatureLines;
    let proseSeen = 0;

    // Moves at least two lines of the last prose fragment on this page to the next page (keep-with-next).
    // A page's only block is split rather than moved whole, so no page is ever left empty.
    const pullTailToNextPage = () => {
      const last = page.blocks[page.blocks.length - 1];
      if (!last || last.type !== 'prose') { newPage(); return; }
      const keepHead = last.lines >= 4
        ? trySplit(last.inlines, variantFor(last.block.kind), last.lines - 2, measure, 2)
        : null;
      if (page.blocks.length < 2 && !(keepHead && keepHead.headLines >= 2)) { newPage(); return; }
      page.blocks.pop();
      page.used -= last.lines + (page.blocks.length ? 1 : 0);
      if (keepHead && keepHead.headLines >= 2) {
        place({ ...last, inlines: keepHead.head, lines: keepHead.headLines, continues: true });
        newPage();
        place({ ...last, inlines: keepHead.tail, lines: keepHead.tailLines, offset: last.offset + keepHead.tailStart, continued: true });
      } else {
        newPage();
        place(last);
      }
    };

    // The signature takes no blank line before it, so its free room is counted without the gap.
    const placeAtomic = (block: DiaryPageBlock) => {
      if (block.lines > capacity - page.used - gapBefore(block) && page.blocks.length) newPage();
      place(block);
    };

    for (const item of stream) {
      if (item.kind === 'atomic') {
        placeAtomic(item.block);
        continue;
      }
      const { block, isLastProse, notes } = item;
      const variant = variantFor(block.kind);
      // The signed last block keeps room for its notes and the signature, so neither is left alone on a page.
      const reserve = isLastProse ? signatureCost + notes.reduce((sum, note) => sum + note.lines + 1, 0) : 0;
      let inlines = block.inlines;
      let continued = false;
      let offset = 0;
      const fragment = (parts: DiaryInline[], lines: number, continues: boolean): DiaryProseBlock => ({
        type: 'prose', block, inlines: parts, lines, paragraphIndex: block.paragraphIndex, offset, continued, continues,
      });
      for (let guard = 0; guard < 400; guard++) {
        const lines = measure.countLines(inlines, variant);
        const available = room();
        if (lines + reserve <= available) { place(fragment(inlines, lines, false)); break; }
        // Short pull-quotes and closings read as one breath, so they move whole rather than split, as long as
        // the page they leave stays at least 60% full (a closing pulls its previous lines along with it).
        const linesKeptIfPulled = () => {
          const last = page.blocks[page.blocks.length - 1];
          if (!last || last.type !== 'prose' || page.blocks.length < 2) return page.used;
          return page.used - (last.lines >= 4 ? 2 : last.lines + 1);
        };
        const keepWhole = !continued && lines <= 4 && (
          block.kind === 'pullQuote' || (block.kind === 'closing' && linesKeptIfPulled() >= capacity * 0.6)
        );
        const split = keepWhole ? null : trySplit(inlines, variant, available, measure, wasteAllowance);
        if (split) {
          place(fragment(split.head, split.headLines, true));
          newPage();
          inlines = split.tail;
          offset += split.tailStart;
          continued = true;
          continue;
        }
        if (!page.blocks.length) {
          // Nothing fits even on a fresh page (one giant word): place it and let the reader re-measure.
          place(fragment(inlines, lines, false));
          break;
        }
        // Moving whole: the closing (or the signed last block) never starts a page on its own.
        if (!continued && proseSeen > 0 && (block.kind === 'closing' || isLastProse)) pullTailToNextPage();
        else newPage();
      }
      proseSeen += 1;
      for (const note of notes) placeAtomic(note);
      if (isLastProse) placeAtomic({ type: 'signature', lines: signatureLines });
    }
    if (!blocks.length) place({ type: 'signature', lines: signatureLines });

    // Quote cards for highlights whose words are not on these pages (saved from the chat, or edited away).
    for (const id of highlightLayout.loose) {
      const highlight = highlightById.get(id);
      if (!highlight) continue;
      const quoteLines = measure.countLines([{ kind: 'text', text: `“${highlight.quote.trim()}”` }], 'pullQuote');
      const noteLines = highlight.note?.trim() ? measure.countLines([{ kind: 'text', text: highlight.note.trim() }], 'closing') : 0;
      placeAtomic({ type: 'highlights', highlightIds: [id], lines: Math.min(capacity, quoteLines + noteLines + 1) });
    }

    if (gallery.length) {
      const perPage = Math.max(1, Math.floor((capacity + 1) / (momentLines + 1)) * 2);
      for (let i = 0; i < gallery.length; i += perPage) {
        newPage();
        const ids = gallery.slice(i, i + perPage);
        place({ type: 'gallery', lines: Math.min(capacity, Math.ceil(ids.length / 2) * (momentLines + 1) - 1), momentIds: ids });
      }
    }
  }

  const nonEmpty = pages.filter(candidate => candidate.blocks.length);
  return nonEmpty.map((candidate, entryPageIndex) => ({
    index: entryPageIndex,
    entryId: entry.id,
    entryPageIndex,
    isEntryStart: entryPageIndex === 0,
    isEntryEnd: entryPageIndex === nonEmpty.length - 1,
    blocks: candidate.blocks,
    usedLines: candidate.used,
    capacity,
    paragraphIndices: Array.from(new Set(candidate.blocks.flatMap(block => (block.type === 'prose' ? [block.paragraphIndex] : [])))),
  }));
}

/** Every entry starts on a new page; `entryFirstPage` maps entry ids to their first global page index. */
export function paginateNotebook(entries: MemoryBubble[], layout: DiaryPageLayout, options: DiaryPaginationOptions): { pages: DiaryPage[]; entryFirstPage: Record<string, number> } {
  const pages: DiaryPage[] = [];
  const entryFirstPage: Record<string, number> = {};
  for (const entry of entries) {
    const entryPages = paginateDiaryEntry(entry, options.layoutForEntry?.(entry) || layout, options);
    entryFirstPage[entry.id] = pages.length;
    for (const entryPage of entryPages) pages.push({ ...entryPage, index: pages.length });
  }
  return { pages, entryFirstPage };
}
