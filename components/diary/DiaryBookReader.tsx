import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Bookmark, BookOpen, BookText, ChevronLeft, ChevronRight, Download, Feather, Headphones, Highlighter, ImagePlus, List, Lock, MoreHorizontal, Palette, Pencil, Star, Trash2, Upload } from 'lucide-react';
import type { AppSettings, Chat, DiaryFontPreset, DiaryNotebookMeta, DiaryStationeryThemeId, MemoryBubble, UserProfile } from '../../types';
import {
  formatDiaryEntryDate,
  formatDiaryMonthLabel,
  getDiaryNotebookTitle,
  getNotebookLockVersion,
  getNotebookResume,
  peekCapsule,
  resolveCapsuleState,
  resolveEntryFont,
  resolveEntryTheme,
  sortDiaryEntries,
  subscribeNotebookLocks,
  type DiaryPrefs,
} from '../../utils/diary';
import { ImageLightboxModal } from '../ImageLightboxModal';
import {
  createCharMeasurer,
  inlinesText,
  paginateNotebook,
  type DiaryPage,
  type DiaryPageLayout,
  type DiaryTextMeasurer,
  type DiaryTextVariant,
} from '../../utils/diaryPagination';
import type { DiaryInline } from '../../utils/diaryMarkdown';
import { DIARY_FONT_ORDER, type DiaryTextSize } from '../../utils/diaryThemeTokens';
import { DiaryBlankPage, DiaryEntryPage, playDiaryPageMoments, type DiaryPageSide } from './DiaryEntryPage';
import { DiaryCoverPage, DiaryTableOfContents } from './DiaryTableOfContents';
import { DiaryAppearancePopover } from './DiaryAppearancePopover';
import { createPaperRustle, type PaperRustle } from '../../utils/diarySound';
import { DiaryTopbar } from './DiaryTopbar';
import { useDiaryLayer, useDiaryLayers } from './diaryLayers';
import { DiaryVoiceBar, type DiaryReadAlong } from './DiaryVoiceBar';
import { buildNotebookAudioQueue, playDiaryNotebookQueue, useDiaryPlayer } from './diaryAudioPlayer';
import { isVoiceBookBusy, useVoiceBookJob } from './useVoiceBook';
import type { UpdateDiaryChat } from './diaryStudioTypes';
import { DIARY_EASE, diaryFrom, diaryPop, diaryReveal, gsap, prefersReducedMotion } from './diaryMotion';

export type DiaryNotebookSection = 'cover' | 'toc' | 'reader';
export interface DiaryReaderTarget { entryId: string; entryPageIndex: number; seq: number }

interface DiaryBookReaderProps {
  chat: Chat;
  user: UserProfile;
  prefs: DiaryPrefs;
  todayKey: string;
  section: DiaryNotebookSection;
  target: DiaryReaderTarget | null;
  backLabel: string;
  backText?: string;
  onBack: () => void;
  onSectionChange: (section: DiaryNotebookSection) => void;
  onUpdateChat: UpdateDiaryChat;
  onUpdatePrefs: (patch: Partial<DiaryPrefs>) => void;
  onPositionChange: (entryId: string, entryPageIndex: number) => void;
  onNewEntry: () => void;
  onEditEntry: (entryId: string) => void;
  onMakeStory?: (entryId: string) => void;
  onExport: (entryId?: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onEditCover: () => void;
  onImport: () => void;
  onSaveError: () => void;
  onAddMoments: (entryId: string) => void;
  onHighlight: (entryId: string, options?: { quote?: string; highlightId?: string }) => void;
  /** Sets up a PIN, or locks an already protected notebook again. */
  onLockNotebook: () => void;
  settings: AppSettings;
  /** Picks the persona's voice exactly as voice notes do (Voice Book). */
  resolvePersonaVoiceName: (chat: Chat) => string;
}

interface Anchor { entryId: string; entryPageIndex: number }

/** Room kept under the book on the spread while the Voice Book bar floats there. */
const VOICEBAR_ROOM = 118;

/** The page that holds the spoken words: the paragraph's fragments in page order, split by `fraction`. */
function findReadingPage(pages: DiaryPage[], firstPage: number | undefined, reading: DiaryReadAlong): number | null {
  if (firstPage === undefined) return null;
  const fragments: Array<{ page: number; length: number }> = [];
  for (let index = firstPage; index < pages.length && pages[index].entryId === reading.entryId; index += 1) {
    for (const block of pages[index].blocks) {
      if (block.type === 'prose' && block.paragraphIndex === reading.paragraphIndex) fragments.push({ page: index, length: inlinesText(block.inlines).length });
    }
  }
  if (!fragments.length) return null;
  let remaining = reading.fraction * fragments.reduce((sum, fragment) => sum + fragment.length, 0);
  for (const fragment of fragments) {
    if (remaining <= fragment.length) return fragment.page;
    remaining -= fragment.length;
  }
  return fragments[fragments.length - 1].page;
}

const PAGE_RATIO = 0.75;
const SPREAD_SIDE_ROOM = 152;
const BOOK_PADDING_X = 28;
const BOOK_PADDING_Y = 24;
/** The spread's 3D leaf turn (GSAP). */
const TURN_MS = 580;

// ---------------------------------------------------------------------------
// Small hooks
// ---------------------------------------------------------------------------

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setSize(previous => (previous && Math.abs(previous.width - rect.width) < 0.5 && Math.abs(previous.height - rect.height) < 0.5 ? previous : { width: rect.width, height: rect.height }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

// ---------------------------------------------------------------------------
// Measurement: a hidden probe page per font, read with getComputedStyle, then canvas word wrapping
// ---------------------------------------------------------------------------

interface VariantMetrics { width: number; regular: string; italic: string; bold: string }
interface FontMetrics { lineHeight: number; linesPerPage: number; avgChar: number; variants: Record<DiaryTextVariant, VariantMetrics> }

const PROBE_VARIANTS: Array<{ variant: DiaryTextVariant; tag: 'p' | 'blockquote' | 'h2'; className: string }> = [
  { variant: 'body', tag: 'p', className: 'diary-block diary-paragraph' },
  { variant: 'epigraph', tag: 'p', className: 'diary-block diary-epigraph' },
  { variant: 'salutation', tag: 'p', className: 'diary-block diary-salutation' },
  { variant: 'pullQuote', tag: 'blockquote', className: 'diary-block diary-pullquote' },
  { variant: 'closing', tag: 'p', className: 'diary-block diary-closing' },
  { variant: 'title', tag: 'h2', className: 'diary-entry-title' },
  { variant: 'meta', tag: 'p', className: 'diary-entry-meta' },
];
const SAMPLE = 'The rain kept tapping on the window while we talked about everything and nothing at all, aur phir chai thandi ho gayi.';

let sharedContext: CanvasRenderingContext2D | null | undefined;
const canvasContext = () => {
  if (sharedContext === undefined) {
    try { sharedContext = document.createElement('canvas').getContext('2d'); } catch { sharedContext = null; }
  }
  return sharedContext;
};

function measureProbe(page: HTMLElement): FontMetrics | null {
  const body = page.querySelector<HTMLElement>('[data-probe-body]');
  const ctx = canvasContext();
  if (!body) return null;
  const lineHeight = parseFloat(getComputedStyle(body).lineHeight) || 29;
  const variants = {} as Record<DiaryTextVariant, VariantMetrics>;
  for (const { variant } of PROBE_VARIANTS) {
    const element = body.querySelector<HTMLElement>(`[data-variant="${variant}"]`);
    if (!element) return null;
    const style = getComputedStyle(element);
    const width = element.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0');
    const family = style.fontFamily;
    const size = style.fontSize;
    variants[variant] = {
      width: Math.max(40, width),
      regular: `${style.fontStyle} ${style.fontWeight} ${size} ${family}`,
      italic: `italic ${style.fontWeight} ${size} ${family}`,
      bold: `${style.fontStyle} 650 ${size} ${family}`,
    };
  }
  let avgChar = parseFloat(getComputedStyle(body).fontSize) * 0.5;
  if (ctx) {
    ctx.font = variants.body.regular;
    avgChar = ctx.measureText(SAMPLE).width / SAMPLE.length;
  }
  return { lineHeight, linesPerPage: Math.max(6, Math.floor((body.clientHeight - 3) / lineHeight)), avgChar, variants };
}

function createCanvasMeasurer(metrics: FontMetrics): DiaryTextMeasurer | null {
  const ctx = canvasContext();
  if (!ctx) return null;
  const cache = new Map<string, number>();
  const widthOf = (text: string, font: string) => {
    const key = `${font}\u0001${text}`;
    let width = cache.get(key);
    if (width === undefined) {
      if (cache.size > 60000) cache.clear();
      ctx.font = font;
      width = ctx.measureText(text).width;
      cache.set(key, width);
    }
    return width;
  };
  return {
    countLines(inlines: DiaryInline[], variant: DiaryTextVariant) {
      const v = metrics.variants[variant];
      const limit = v.width + 0.5;
      let lines = 1;
      let line = 0;
      let word = 0;
      let hasWord = false;
      let space = 0;
      const placeWord = () => {
        if (!hasWord) return;
        if (line === 0) line = word;
        else if (line + space + word <= limit) line += space + word;
        else { lines += 1; line = word; }
        if (line > limit) {
          const extra = Math.ceil(line / limit) - 1;
          lines += extra;
          line -= extra * limit;
        }
        word = 0;
        hasWord = false;
        space = 0;
      };
      for (const inline of inlines) {
        const font = inline.kind === 'em' ? v.italic : inline.kind === 'strong' ? v.bold : v.regular;
        for (const part of inline.text.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            placeWord();
            const breaks = (part.match(/\n/g) || []).length;
            if (breaks) { lines += breaks; line = 0; space = 0; }
            else space = widthOf(' ', font);
          } else {
            word += widthOf(part, font);
            hasWord = true;
          }
        }
      }
      placeWord();
      return lines;
    },
  };
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export const DiaryBookReader: React.FC<DiaryBookReaderProps> = props => {
  const { chat, user, prefs, todayKey, target, backLabel, backText, onBack, onSectionChange, onUpdateChat, onUpdatePrefs, onPositionChange } = props;
  // An empty notebook has no pages to read yet, so it rests on its cover.
  const section: DiaryNotebookSection = chat.memoryBubbles?.length || props.section !== 'reader' ? props.section : 'cover';
  const isSpread = useMediaQuery('(min-width: 1024px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  // Below 360 px the phone toolbar has room for seven 44 px buttons, so "Edit entry" moves into More.
  const narrowPhone = useMediaQuery('(max-width: 359.98px)');
  const layers = useDiaryLayers();
  const meta = chat.diaryNotebookMeta;
  const entries = useMemo(() => sortDiaryEntries(chat.memoryBubbles), [chat.memoryBubbles]);
  const entryById = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const notebookTheme = resolveEntryTheme(null, meta, prefs);
  const notebookFont = resolveEntryFont(null, meta, prefs);
  const textSize: DiaryTextSize = prefs.textSize || 'M';
  const title = getDiaryNotebookTitle(chat);

  const stageRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  const stageSize = useElementSize(stageRef);

  // Spread page size follows the stage; the phone sheet takes its size from CSS (the probe sits in the same slot).
  const pageBox = useMemo(() => {
    if (!stageSize || !isSpread) return null;
    const availableHeight = stageSize.height - 18 - BOOK_PADDING_Y;
    const availableWidth = (stageSize.width - SPREAD_SIDE_ROOM - BOOK_PADDING_X) / 2;
    const height = Math.max(300, Math.min(availableHeight, availableWidth / PAGE_RATIO));
    return { width: Math.floor(height * PAGE_RATIO), height: Math.floor(height) };
  }, [stageSize, isSpread]);

  const [metrics, setMetrics] = useState<Record<DiaryFontPreset, FontMetrics> | null>(null);
  const metricsKey = useRef('');
  const [capacityFactor, setCapacityFactor] = useState(1);
  const overflowPasses = useRef(0);

  useLayoutEffect(() => {
    const root = probeRef.current;
    if (!root || !stageSize) return;
    const next = {} as Record<DiaryFontPreset, FontMetrics>;
    for (const font of DIARY_FONT_ORDER) {
      const page = root.querySelector<HTMLElement>(`[data-probe-font="${font}"]`);
      const measured = page ? measureProbe(page) : null;
      if (!measured) return;
      next[font] = measured;
    }
    const key = JSON.stringify(next);
    if (key === metricsKey.current) return;
    metricsKey.current = key;
    overflowPasses.current = 0;
    setCapacityFactor(1);
    setMetrics(next);
  }, [stageSize, pageBox, isSpread, textSize, notebookTheme]);

  const measurers = useMemo(() => {
    if (!metrics) return null;
    const result = {} as Record<DiaryFontPreset, DiaryTextMeasurer | null>;
    for (const font of DIARY_FONT_ORDER) result[font] = createCanvasMeasurer(metrics[font]);
    return result;
  }, [metrics]);

  const layouts = useMemo(() => {
    if (!metrics || !measurers) return null;
    const result = {} as Record<DiaryFontPreset, DiaryPageLayout>;
    for (const font of DIARY_FONT_ORDER) {
      const m = metrics[font];
      const charsPerLine = Math.max(12, Math.floor(m.variants.body.width / m.avgChar));
      const base: DiaryPageLayout = {
        charsPerLine,
        titleCharsPerLine: Math.max(8, Math.floor(m.variants.title.width / (m.avgChar * 1.36))),
        linesPerPage: m.linesPerPage,
        capacityFactor,
        momentLines: Math.max(5, Math.min(11, Math.round((m.variants.body.width * 0.82) / m.lineHeight))),
        pinLines: 2,
      };
      result[font] = { ...base, measure: measurers[font] || createCharMeasurer(base) };
    }
    return result;
  }, [metrics, measurers, capacityFactor]);

  const signatureFor = useCallback((entry: MemoryBubble) => entry.signOff?.trim() || meta?.defaultSignOff?.trim() || chat.name, [meta?.defaultSignOff, chat.name]);
  // Capsules opened early live in this tab's session; broken seals live in device prefs (D15).
  const sessionVersion = useSyncExternalStore(subscribeNotebookLocks, getNotebookLockVersion, getNotebookLockVersion);
  const capsuleOf = useCallback((entry: MemoryBubble) => resolveCapsuleState(entry, todayKey, prefs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayKey, prefs.brokenSeals, sessionVersion]);
  const isBodyHidden = useCallback((entry: MemoryBubble) => capsuleOf(entry).bodyHidden, [capsuleOf]);
  const pagination = useMemo(() => {
    if (!layouts || !entries.length) return null;
    return paginateNotebook(entries, layouts[notebookFont], {
      todayKey,
      writtenLaterInHeader: !isSpread,
      layoutForEntry: entry => layouts[resolveEntryFont(entry, meta, prefs)],
      signatureFor,
      isSealed: isBodyHidden,
    });
    // `meta` matters only through its default font and sign-off, so saving the reading position never re-paginates.
  }, [layouts, entries, notebookFont, todayKey, isSpread, prefs.defaultFont, meta?.defaultFont, signatureFor, isBodyHidden]);
  const pages = pagination?.pages || [];

  // ---- Position -----------------------------------------------------------
  const [anchor, setAnchor] = useState<Anchor | null>(() => {
    if (target) return { entryId: target.entryId, entryPageIndex: target.entryPageIndex };
    const resume = getNotebookResume(chat);
    return resume ? { entryId: resume.entry.id, entryPageIndex: resume.pageIndex } : null;
  });
  const lastTargetSeq = useRef(target?.seq);
  useEffect(() => {
    if (!target || target.seq === lastTargetSeq.current) return;
    lastTargetSeq.current = target.seq;
    setAnchor({ entryId: target.entryId, entryPageIndex: target.entryPageIndex });
  }, [target]);

  const currentIndex = useMemo(() => {
    if (!pagination || !pages.length || !anchor) return 0;
    const first = pagination.entryFirstPage[anchor.entryId];
    if (first === undefined) return 0;
    let index = Math.min(first + Math.max(0, anchor.entryPageIndex), pages.length - 1);
    while (index > first && pages[index].entryId !== anchor.entryId) index -= 1;
    return index;
  }, [pagination, pages, anchor]);
  const leftIndex = isSpread ? currentIndex - (currentIndex % 2) : currentIndex;
  const step = isSpread ? 2 : 1;
  // The page the reader navigated to (it may be the right-hand page of a spread, for example an entry opened
  // from Contents that starts on an odd page). Toolbar actions and the saved position follow this page.
  const currentPage: DiaryPage | undefined = pages[currentIndex];
  const activeEntry = currentPage ? entryById.get(currentPage.entryId) : undefined;

  const goToIndex = useCallback((index: number) => {
    if (!pages.length) return;
    let next = Math.max(0, Math.min(pages.length - 1, index));
    if (isSpread) next -= next % 2;
    const page = pages[next];
    setAnchor({ entryId: page.entryId, entryPageIndex: page.entryPageIndex });
  }, [pages, isSpread]);

  useEffect(() => {
    if (section !== 'reader' || !currentPage) return;
    onPositionChange(currentPage.entryId, currentPage.entryPageIndex);
  }, [section, currentPage, onPositionChange]);

  // ---- Page turns -----------------------------------------------------------
  const [turn, setTurn] = useState<{ direction: 'next' | 'prev'; from: number; to: number } | null>(null);
  const turnRef = useRef(turn);
  turnRef.current = turn;
  /** How the page on view arrived without a leaf turn: `near` is a one-step turn, otherwise a jump. */
  const [enter, setEnter] = useState<{ key: number; dir: 1 | -1; near: boolean } | null>(null);
  const finishTurn = useCallback(() => {
    const running = turnRef.current;
    if (!running) return;
    turnRef.current = null;
    goToIndex(running.to);
    setTurn(null);
  }, [goToIndex]);

  // Optional paper rustle (diaryNotebookMeta.soundEffects). The AudioContext is created on the first sound only.
  const rustleRef = useRef<PaperRustle | null>(null);
  const soundOnRef = useRef(false);
  soundOnRef.current = meta?.soundEffects === true;
  useEffect(() => () => { rustleRef.current?.dispose(); rustleRef.current = null; }, []);
  const playRustle = useCallback(() => {
    if (!soundOnRef.current) return;
    if (!rustleRef.current) rustleRef.current = createPaperRustle();
    rustleRef.current.play();
  }, []);

  const turnTo = useCallback((index: number, source: 'button' | 'swipe' | 'auto' = 'button') => {
    if (!pages.length) return;
    let to = Math.max(0, Math.min(pages.length - 1, index));
    if (isSpread) to -= to % 2;
    const running = turnRef.current;
    const from = running ? running.to : leftIndex;
    if (running) finishTurn();
    if (to === from) return;
    // No rustle over a Voice Book narration's own page turns.
    if (source !== 'auto') playRustle();
    if (isSpread && !reducedMotion && Math.abs(to - from) === 2 && source !== 'swipe') {
      const next = { direction: to > from ? 'next' as const : 'prev' as const, from, to };
      turnRef.current = next;
      setTurn(next);
      return;
    }
    goToIndex(to);
    setEnter(source === 'swipe' || reducedMotion ? null : { key: to, dir: to > from ? 1 : -1, near: Math.abs(to - from) === (isSpread ? 2 : 1) });
  }, [pages.length, isSpread, reducedMotion, leftIndex, finishTurn, goToIndex, playRustle]);

  // A fallback in case the leaf's timeline never completes (a tab hidden mid-turn stops animation frames).
  useEffect(() => {
    if (!turn) return;
    const timer = window.setTimeout(finishTurn, TURN_MS + 420);
    return () => window.clearTimeout(timer);
  }, [turn, finishTurn]);

  // The leaf lifts slowly off the page, sweeps across the spine and settles: its faces darken as they tip
  // away from the light, the page it uncovers comes out of shadow and the page it lands on darkens under it.
  const leafRef = useRef<HTMLDivElement>(null);
  const finishTurnRef = useRef(finishTurn);
  finishTurnRef.current = finishTurn;
  useLayoutEffect(() => {
    const leaf = leafRef.current;
    if (!turn || !leaf) return;
    const q = gsap.utils.selector(leaf.parentElement);
    const forward = turn.direction === 'next';
    const seconds = TURN_MS / 1000;
    const half = seconds / 2;
    const timeline = gsap.timeline({ onComplete: () => finishTurnRef.current() });
    timeline
      .fromTo(leaf, { rotationY: 0 }, { rotationY: forward ? -180 : 180, duration: seconds, ease: 'power2.inOut' }, 0)
      // It lifts a little toward the reader on its way over the spine.
      .fromTo(leaf, { z: 0 }, { z: 22, duration: half, ease: 'sine.out', yoyo: true, repeat: 1 }, 0)
      .fromTo(q('.diary-leaf-front > .diary-leaf-shade'), { opacity: 0 }, { opacity: 1, duration: half, ease: 'power1.in' }, 0)
      .fromTo(q('.diary-leaf-back > .diary-leaf-shade'), { opacity: 1 }, { opacity: 0, duration: half, ease: 'power1.out' }, half)
      .fromTo(q(forward ? '.diary-book-shade-right' : '.diary-book-shade-left'), { opacity: 1 }, { opacity: 0, duration: seconds * 0.75, ease: 'power2.out' }, 0)
      .fromTo(q(forward ? '.diary-book-shade-left' : '.diary-book-shade-right'), { opacity: 0 }, { opacity: 0.85, duration: half, ease: 'power2.in' }, half);
    return () => { timeline.kill(); };
  }, [turn]);

  const canPrev = leftIndex > 0;
  const canNext = leftIndex + step < pages.length;
  const next = useCallback(() => { if (leftIndex + step < pages.length || turnRef.current) turnTo((turnRef.current?.to ?? leftIndex) + step); }, [leftIndex, step, pages.length, turnTo]);
  const prev = useCallback(() => { if (leftIndex > 0 || turnRef.current) turnTo((turnRef.current?.to ?? leftIndex) - step); }, [leftIndex, step, turnTo]);

  // ArrowLeft / ArrowRight turn pages (never while typing or while a sheet is open).
  useEffect(() => {
    if (section !== 'reader') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const element = event.target as HTMLElement | null;
      if (element?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
      if (layers && layers.size() > 0) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); next(); }
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); prev(); }
      else if (event.key === 'Home') { event.preventDefault(); turnTo(0); }
      else if (event.key === 'End') { event.preventDefault(); turnTo(pages.length - 1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [section, next, prev, turnTo, pages.length, layers]);

  // D7: never clip. If a rendered page overflows, re-paginate a little looser (at most three passes).
  useLayoutEffect(() => {
    if (section === 'cover' || !pagination) return;
    const stage = stageRef.current;
    if (!stage) return;
    const overflowing = [...stage.querySelectorAll<HTMLElement>('[data-diary-page-body]')].some(body => body.scrollHeight > body.clientHeight + 1);
    if (overflowing && overflowPasses.current < 3) {
      overflowPasses.current += 1;
      setCapacityFactor(factor => Math.max(0.7, Math.round((factor - 0.06) * 100) / 100));
    }
  });

  // ---- Entry actions ---------------------------------------------------------
  const toggleFlag = (flag: 'isBookmarked' | 'isFavorite', button?: HTMLElement) => {
    if (!activeEntry) return;
    // Turning a flag on gives its icon a small pop (nothing under reduced motion).
    if (!activeEntry[flag]) diaryPop(button?.firstElementChild, 0.55);
    const saved = onUpdateChat(chat.id, current => ({
      ...current,
      memoryBubbles: (current.memoryBubbles || []).map(bubble => {
        if (bubble.id !== activeEntry.id) return bubble;
        const updated: MemoryBubble = { ...bubble };
        // Un-toggling removes the key, so a toggled-off entry is byte-identical to the original.
        if (bubble[flag]) delete updated[flag];
        else updated[flag] = true;
        return updated;
      }),
    }));
    if (!saved) props.onSaveError();
  };

  const updateMeta = (patch: Partial<DiaryNotebookMeta>) => {
    const saved = onUpdateChat(chat.id, current => ({ ...current, diaryNotebookMeta: { ...(current.diaryNotebookMeta || {}), ...patch } }));
    if (!saved) props.onSaveError();
  };

  const clearEntryOverride = () => {
    if (!activeEntry) return;
    onUpdateChat(chat.id, current => ({
      ...current,
      memoryBubbles: (current.memoryBubbles || []).map(bubble => {
        if (bubble.id !== activeEntry.id) return bubble;
        const { themeId: _theme, fontPreset: _font, ...rest } = bubble;
        return rest as MemoryBubble;
      }),
    }));
  };

  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useDiaryLayer(menuOpen, closeMenu);
  const [scrub, setScrub] = useState<number | null>(null);

  // ---- Voice Book: backed by the persistent global audio player so playback survives leaving Diary Studio ----
  const diaryPlayer = useDiaryPlayer();
  const playingHere = diaryPlayer.active && diaryPlayer.track?.chatId === chat.id ? diaryPlayer.track : null;
  const [voiceOpen, setVoiceOpen] = useState(() => Boolean(playingHere));
  const [voicePlayingId, setVoicePlayingId] = useState<string | null>(() => (playingHere && diaryPlayer.playing ? playingHere.entryId : null));
  const [reading, setReading] = useState<DiaryReadAlong | null>(null);
  const voiceJob = useVoiceBookJob();
  // Always target the entry currently on screen so unrecorded entries always show Generate Voice Book,
  // even while another entry keeps playing in the background.
  const voiceEntry = activeEntry;
  const activeEntryIdRef = useRef<string | null>(activeEntry?.id || null);
  activeEntryIdRef.current = activeEntry?.id || null;
  const pendingListenRef = useRef(false);
  const closeVoice = useCallback(() => {
    setVoiceOpen(false);
    setReading(null);
  }, []);
  useEffect(() => {
    if (section === 'reader' && pendingListenRef.current) {
      pendingListenRef.current = false;
      setVoiceOpen(true);
    } else if (section !== 'reader' && !pendingListenRef.current) {
      closeVoice();
    }
  }, [section, closeVoice]);

  // If Next/Prev/auto-advance switches entries while the user is actively viewing the playing entry, turn to follow.
  // Never yank the reader away if they browsed to a different (e.g. unrecorded) entry.
  const prevTrackEntryRef = useRef<string | null>(playingHere?.entryId || null);
  useEffect(() => {
    const nextEntryId = playingHere?.entryId || null;
    const prevEntryId = prevTrackEntryRef.current;
    prevTrackEntryRef.current = nextEntryId;
    if (!nextEntryId || nextEntryId === prevEntryId || !voiceOpen || section !== 'reader') return;
    if (activeEntryIdRef.current && prevEntryId && activeEntryIdRef.current !== prevEntryId) return;
    if (prefs.autoTurnPages === false || !pagination) return;
    const firstPage = pagination.entryFirstPage[nextEntryId];
    if (typeof firstPage === 'number') turnTo(firstPage, 'auto');
  }, [playingHere?.entryId, voiceOpen, section, prefs.autoTurnPages, pagination, turnTo]);

  // Auto-turn: when the voice crosses onto another page of the entry on view, the book follows.
  // A reader browsing a different entry is never pulled back, and manual turns inside the entry
  // are only overridden once the narration reaches a new page.
  const lastAutoPage = useRef<number | null>(null);
  useEffect(() => {
    if (!reading || !pagination) { lastAutoPage.current = null; return; }
    if (prefs.autoTurnPages === false) return;
    const target = findReadingPage(pages, pagination.entryFirstPage[reading.entryId], reading);
    if (target === null || target === lastAutoPage.current) return;
    lastAutoPage.current = target;
    const visible = isSpread ? [leftIndex, leftIndex + 1] : [leftIndex];
    if (visible.includes(target) || !visible.some(index => pages[index]?.entryId === reading.entryId)) return;
    turnTo(target, 'auto');
  }, [reading, pagination, pages, isSpread, leftIndex, prefs.autoTurnPages, turnTo]);

  // ---- Photos open in the lightbox (a layer, so Escape and Back close it first) ----
  const [lightbox, setLightbox] = useState<{ entryId: string; momentId: string } | null>(null);
  const closeLightbox = useCallback(() => setLightbox(null), []);
  useDiaryLayer(Boolean(lightbox), closeLightbox);
  const openPhoto = useCallback((entryId: string, momentId: string) => setLightbox({ entryId, momentId }), []);

  // ---- Selecting words on a page offers "+ Highlight" ----
  const [selectionChip, setSelectionChip] = useState<{ x: number; y: number; below: boolean; quote: string; entryId: string } | null>(null);
  useEffect(() => {
    if (section !== 'reader') { setSelectionChip(null); return; }
    let frame = 0;
    const update = () => {
      frame = 0;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) { setSelectionChip(null); return; }
      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const element = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement) as Element | null;
      const body = element?.closest('[data-diary-page-body]');
      const pageElement = element?.closest('[data-diary-page]');
      const quote = selection.toString().replace(/\s+/g, ' ').trim();
      if (!body || !pageElement || !stageRef.current?.contains(body) || quote.length < 3 || quote.length > 400) { setSelectionChip(null); return; }
      const entryId = pageElement.getAttribute('data-entry-id') || '';
      const rect = range.getBoundingClientRect();
      // On touch screens the system's copy menu sits above a selection, so the chip goes below it there.
      const below = window.matchMedia('(pointer: coarse)').matches && rect.bottom + 72 < window.innerHeight;
      setSelectionChip({ x: Math.min(window.innerWidth - 80, Math.max(80, rect.left + rect.width / 2)), y: below ? rect.bottom : Math.max(64, rect.top), below, quote, entryId });
    };
    const onChange = () => { if (!frame) frame = requestAnimationFrame(update); };
    document.addEventListener('selectionchange', onChange);
    return () => {
      document.removeEventListener('selectionchange', onChange);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [section]);
  const highlightSelection = () => {
    if (!selectionChip) return;
    const { entryId, quote } = selectionChip;
    window.getSelection()?.removeAllRanges();
    setSelectionChip(null);
    props.onHighlight(entryId, { quote });
  };

  const openEntry = (entryId: string) => {
    setAnchor({ entryId, entryPageIndex: 0 });
    onSectionChange('reader');
  };
  const continueReading = () => {
    if (!anchor) {
      const resume = getNotebookResume(chat);
      setAnchor(resume ? { entryId: resume.entry.id, entryPageIndex: resume.pageIndex } : entries[0] ? { entryId: entries[0].id, entryPageIndex: 0 } : null);
    }
    onSectionChange('reader');
  };
  const playNotebookFromCover = () => {
    const queue = buildNotebookAudioQueue(chat, todayKey, prefs);
    if (!queue.length) return;
    pendingListenRef.current = true;
    openEntry(queue[0].entryId);
    setVoiceOpen(true);
    void playDiaryNotebookQueue(queue, queue[0].entryId, { autoPlay: true, rate: prefs.playbackRate, resume: true });
  };

  // ---- Rendering helpers -------------------------------------------------------
  const pageStyle = pageBox ? { width: pageBox.width, height: pageBox.height } : undefined;
  const shortTitle = title.length <= 34 ? title : chat.name;
  const renderPage = (index: number, side: DiaryPageSide, extraStyle?: React.CSSProperties) => {
    const page = pages[index];
    const blankSide = side === 'single' ? 'right' : side;
    if (!page) return <DiaryBlankPage key={`blank-${index}-${side}`} side={blankSide} theme={notebookTheme} font={notebookFont} style={{ ...pageStyle, ...extraStyle }} />;
    const entry = entryById.get(page.entryId);
    if (!entry) return null;
    const month = formatDiaryMonthLabel(entry.startDate);
    return (
      <DiaryEntryPage
        key={`page-${index}-${side}`}
        page={page}
        entry={entry}
        side={side}
        theme={resolveEntryTheme(entry, meta, prefs)}
        font={resolveEntryFont(entry, meta, prefs)}
        totalPages={pages.length}
        runningHead={side === 'right' || side === 'single' ? month : shortTitle}
        signature={signatureFor(entry)}
        style={{ ...pageStyle, ...extraStyle }}
        capsule={entry.unlockAt ? capsuleOf(entry) : undefined}
        onOpenEarly={peekCapsule}
        onBreakSeal={entryId => { if (!(prefs.brokenSeals || []).includes(entryId)) onUpdatePrefs({ brokenSeals: [...(prefs.brokenSeals || []), entryId] }); }}
        onOpenPhoto={openPhoto}
        onEditHighlight={(entryId, highlightId) => props.onHighlight(entryId, { highlightId })}
        readingParagraph={reading && reading.entryId === entry.id ? reading.paragraphIndex : undefined}
      />
    );
  };

  const subtitle = section === 'cover' ? 'Cover & dedication' : section === 'toc' ? 'Contents' : activeEntry ? formatDiaryEntryDate(activeEntry, 'row') : '';
  const inReader = section === 'reader' && pages.length > 0;
  const entryHasOverride = Boolean(activeEntry?.themeId || activeEntry?.fontPreset);
  // A sealed letter's words stay hidden, so it can't be edited, highlighted or scrapbooked until it opens.
  const activeHidden = activeEntry ? isBodyHidden(activeEntry) : false;

  // ---- Motion (diaryMotion.ts) ----------------------------------------------------------------------
  // Arriving in the reader: the book (or the phone sheet) rises onto the desk, then its chrome follows.
  useLayoutEffect(() => {
    if (!inReader) return;
    const stage = stageRef.current;
    const notebook = stage?.closest('.diary-notebook');
    const tweens = [
      diaryFrom(stage?.querySelector(isSpread ? '.diary-spread-stage' : '[data-diary-sheet]'), { opacity: 0, y: isSpread ? 18 : 30, scale: isSpread ? 0.985 : 1, duration: 0.62, ease: DIARY_EASE.glide }),
      diaryReveal(notebook?.querySelectorAll('.diary-reader-toolbar, .diary-reader-footer'), { y: 10, delay: 0.14, stagger: 0.06 }),
    ];
    return () => tweens.forEach(tween => tween?.progress(1).kill());
  }, [inReader, isSpread]);

  // Pages settling into view play their moments (seal, signature, photos, wax). The key also changes when a
  // sealed letter on view opens, and then its lines are set one by one.
  const visibleIndexes = isSpread ? [leftIndex, leftIndex + 1] : [leftIndex];
  const arrivalKey = inReader && !turn ? `${isSpread ? 's' : 'p'}:${leftIndex}:${visibleIndexes.map(index => pages[index]?.blocks[0]?.type || '-').join(',')}` : '';
  const lastArrival = useRef('');
  useLayoutEffect(() => {
    const previous = lastArrival.current.split(':');
    lastArrival.current = arrivalKey;
    const stage = stageRef.current;
    if (!arrivalKey || !stage) return;
    const [kind, index, blocks] = arrivalKey.split(':');
    const reveal = previous[0] === kind && previous[1] === index && (previous[2] || '').includes('capsule') && !blocks.includes('capsule');
    // A jump on the spread (Home, End, a Voice Book turn of several pages) slides the new pages in.
    if (isSpread && enter && enter.key === leftIndex) diaryReveal(stage.querySelectorAll('.diary-book-pages > div'), { x: enter.dir * 16, y: 0, duration: 0.42, stagger: 0.04 });
    const pageElements = [...stage.querySelectorAll(isSpread ? '.diary-book-pages > div > [data-diary-page]' : '[data-slot="current"] [data-diary-page]')];
    return playDiaryPageMoments(pageElements, { reveal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivalKey]);

  // A new paper, font or text size cross-fades the pages instead of swapping them in one frame.
  const appearanceKey = `${notebookTheme}|${notebookFont}|${textSize}`;
  const lastAppearance = useRef(appearanceKey);
  useLayoutEffect(() => {
    if (lastAppearance.current === appearanceKey) return;
    lastAppearance.current = appearanceKey;
    if (inReader) diaryFrom(stageRef.current?.querySelectorAll(isSpread ? '.diary-book-pages [data-diary-page]' : '[data-slot="current"] [data-diary-page]'), { opacity: 0.3, duration: 0.4, ease: 'power1.out' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appearanceKey]);

  // Bookmarking drops the ribbon over the top edge of the entry's pages.
  const ribbonWatch = useRef<{ id?: string; on: boolean }>({ on: false });
  useLayoutEffect(() => {
    const id = activeEntry?.id;
    const on = Boolean(activeEntry?.isBookmarked);
    const was = ribbonWatch.current;
    ribbonWatch.current = { id, on };
    if (!id || was.id !== id || was.on || !on || prefersReducedMotion()) return;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
    const ribbons = stageRef.current?.querySelectorAll(`[data-entry-id="${escaped}"] .diary-ribbon`);
    if (ribbons?.length) gsap.fromTo(ribbons, { yPercent: -100 }, { yPercent: 0, duration: 0.6, ease: 'back.out(1.5)', clearProps: 'transform' });
  }, [activeEntry?.id, activeEntry?.isBookmarked]);

  // The "+ Highlight" chip pops up beside the selected words.
  const chipRef = useRef<HTMLButtonElement>(null);
  const chipShown = Boolean(selectionChip && inReader);
  useLayoutEffect(() => { if (chipShown) diaryPop(chipRef.current, 0.7); }, [chipShown]);

  // The phone's contents drawer slides away after it closes, so it stays mounted (inert) for its exit.
  const [drawerLeaving, setDrawerLeaving] = useState(false);
  const [lastSection, setLastSection] = useState(section);
  if (lastSection !== section) {
    setLastSection(section);
    setDrawerLeaving(lastSection === 'toc' && !isSpread && !reducedMotion);
  }

  const entryActions = activeEntry && inReader ? (
    <>
      <button type="button" className="diary-icon-btn" aria-label="Bookmark entry" aria-pressed={Boolean(activeEntry.isBookmarked)} title={activeEntry.isBookmarked ? 'Remove bookmark' : 'Bookmark this entry'} onClick={event => toggleFlag('isBookmarked', event.currentTarget)}>
        <Bookmark size={20} fill={activeEntry.isBookmarked ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      <button type="button" className="diary-icon-btn" aria-label="Favorite entry" aria-pressed={Boolean(activeEntry.isFavorite)} title={activeEntry.isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={event => toggleFlag('isFavorite', event.currentTarget)}>
        <Star size={20} fill={activeEntry.isFavorite ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      {(!activeHidden || voiceOpen) && (
        <button
          type="button"
          className="diary-icon-btn diary-voice-toggle"
          aria-label="Voice Book"
          aria-pressed={voiceOpen}
          title={activeEntry.narration ? 'Listen in their voice' : 'Hear this entry in their voice'}
          data-narrated={activeEntry.narration ? 'true' : undefined}
          data-recording={isVoiceBookBusy(voiceJob) ? 'true' : undefined}
          onClick={() => (voiceOpen ? closeVoice() : setVoiceOpen(true))}
        >
          <Headphones size={20} aria-hidden="true" />
        </button>
      )}
      <button type="button" className="diary-icon-btn" aria-label="Appearance" aria-expanded={appearanceOpen} title="Paper, font and text size" onClick={() => setAppearanceOpen(open => !open)}>
        <Palette size={20} aria-hidden="true" />
      </button>
      {!activeHidden && (
        <button type="button" className="diary-icon-btn" aria-label="Add moments" title="Add photos and voice clips" onClick={() => props.onAddMoments(activeEntry.id)}>
          <ImagePlus size={19} aria-hidden="true" />
        </button>
      )}
      {!activeHidden && isSpread && (
        <button type="button" className="diary-icon-btn" aria-label="Add highlight" title="+ Highlight a line" onClick={() => props.onHighlight(activeEntry.id)}>
          <Highlighter size={19} aria-hidden="true" />
        </button>
      )}
      {!activeHidden && (isSpread || !narrowPhone) && (
        <button type="button" className="diary-icon-btn" aria-label="Edit entry" title="Edit this entry" onClick={() => props.onEditEntry(activeEntry.id)}>
          <Pencil size={19} aria-hidden="true" />
        </button>
      )}
      {isSpread && (
        <button type="button" className="diary-icon-btn" aria-label="Export" title="Export" onClick={() => props.onExport(activeEntry.id)}>
          <Download size={19} aria-hidden="true" />
        </button>
      )}
    </>
  ) : null;

  const moreButton = (
    <div className="diary-menu-anchor">
      <button type="button" className="diary-icon-btn" aria-label="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>
      {menuOpen && (
        <>
          <div className="diary-popover-catcher" onPointerDown={closeMenu} aria-hidden="true" />
          <div className="diary-menu diary-paper" role="menu" aria-label="More">
            <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onNewEntry(); }}><Feather size={18} aria-hidden="true" />New entry</button>
            {inReader && activeEntry && !isSpread && <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onExport(activeEntry.id); }}><Download size={18} aria-hidden="true" />Export</button>}
            {!inReader && entries.length > 0 && <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onExport(); }}><Download size={18} aria-hidden="true" />Export notebook</button>}
            <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onImport(); }}><Upload size={18} aria-hidden="true" />Import</button>
            {inReader && activeEntry && !activeHidden && !isSpread && <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onHighlight(activeEntry.id); }}><Highlighter size={18} aria-hidden="true" />+ Highlight</button>}
            {inReader && activeEntry && !activeHidden && !isSpread && narrowPhone && <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onEditEntry(activeEntry.id); }}><Pencil size={18} aria-hidden="true" />Edit entry</button>}
            {inReader && activeEntry && !activeHidden && props.onMakeStory && <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onMakeStory?.(activeEntry.id); }}><BookText size={18} aria-hidden="true" />Make Story</button>}
            <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onEditCover(); }}><Pencil size={18} aria-hidden="true" />Edit cover</button>
            <button type="button" role="menuitem" onClick={() => { closeMenu(); props.onLockNotebook(); }}><Lock size={18} aria-hidden="true" />Lock notebook</button>
            {inReader && activeEntry && <button type="button" role="menuitem" className="diary-menu-danger" onClick={() => { closeMenu(); props.onDeleteEntry(activeEntry.id); }}><Trash2 size={18} aria-hidden="true" />Delete entry</button>}
          </div>
        </>
      )}
    </div>
  );

  const navButtons = section === 'reader'
    ? <button type="button" className="diary-icon-btn" aria-label="Contents" title="Contents" onClick={() => onSectionChange('toc')}><List size={21} aria-hidden="true" /></button>
    : section === 'toc'
      ? null
      : entries.length > 0 ? <button type="button" className="diary-icon-btn" aria-label="Contents" title="Contents" onClick={() => onSectionChange('toc')}><List size={21} aria-hidden="true" /></button> : null;

  const coverButton = section !== 'cover'
    ? <button type="button" className="diary-icon-btn" aria-label="Notebook cover" title="Cover & dedication" onClick={() => onSectionChange('cover')}><BookOpen size={20} aria-hidden="true" /></button>
    : null;

  // ---- Stage ---------------------------------------------------------------
  let stageContent: React.ReactNode = null;
  if (inReader && isSpread && pageBox) {
    const bookHeight = pageBox.height + BOOK_PADDING_Y;
    // With the Voice Book open the book eases up and a touch smaller, so the bar floats beneath it
    // without re-flowing a single page.
    const voiceScale = voiceOpen && stageSize ? Math.max(0.6, Math.min(1, (stageSize.height - VOICEBAR_ROOM - 12) / bookHeight)) : 1;
    const bookStyle: React.CSSProperties = {
      width: pageBox.width * 2 + BOOK_PADDING_X,
      height: bookHeight,
      ...(voiceOpen ? { transform: `translateY(${-VOICEBAR_ROOM / 2}px) scale(${voiceScale})` } : {}),
    };
    let leftPage: React.ReactNode;
    let rightPage: React.ReactNode;
    let leaf: React.ReactNode = null;
    if (turn) {
      const forward = turn.direction === 'next';
      leftPage = renderPage(forward ? turn.from : turn.to, 'left');
      rightPage = renderPage(forward ? turn.to + 1 : turn.from + 1, 'right');
      leaf = (
        <>
          <span className="diary-book-shade diary-book-shade-left" aria-hidden="true" />
          <span className="diary-book-shade diary-book-shade-right" aria-hidden="true" />
          <div ref={leafRef} className="diary-leaf" data-direction={turn.direction}>
            <div className="diary-leaf-face diary-leaf-front">
              {renderPage(forward ? turn.from + 1 : turn.from, forward ? 'right' : 'left')}
              <span className="diary-leaf-shade" aria-hidden="true" />
            </div>
            <div className="diary-leaf-face diary-leaf-back">
              {renderPage(forward ? turn.to : turn.to + 1, forward ? 'left' : 'right')}
              <span className="diary-leaf-shade" aria-hidden="true" />
            </div>
          </div>
        </>
      );
    } else {
      leftPage = <div key={`l${leftIndex}`}>{renderPage(leftIndex, 'left')}</div>;
      rightPage = <div key={`r${leftIndex}`}>{renderPage(leftIndex + 1, 'right')}</div>;
    }
    stageContent = (
      <div className="diary-spread-stage" data-turning={turn ? turn.direction : undefined}>
        <button type="button" className="diary-turn-btn diary-turn-prev" aria-label="Previous page" onClick={prev} disabled={!canPrev && !turn}><ChevronLeft size={26} aria-hidden="true" /></button>
        <div className="diary-book" style={bookStyle}>
          <div className="diary-book-pages" style={{ width: pageBox.width * 2, height: pageBox.height }}>
            {leftPage}
            {rightPage}
            {leaf}
          </div>
        </div>
        <button type="button" className="diary-turn-btn diary-turn-next" aria-label="Next page" onClick={next} disabled={!canNext && !turn}><ChevronRight size={26} aria-hidden="true" /></button>
      </div>
    );
  } else if (inReader && !isSpread) {
    stageContent = (
      <DiarySheetStage
        index={leftIndex}
        hasPrev={canPrev}
        hasNext={canNext}
        reducedMotion={reducedMotion}
        enter={enter && enter.key === leftIndex ? enter : null}
        renderPage={renderPage}
        onTurn={(dir, source) => turnTo(leftIndex + dir, source === 'tap' ? 'button' : 'swipe')}
      />
    );
  }

  const probe = (
    <div ref={probeRef} className={isSpread ? 'diary-probe' : 'diary-sheet-viewport diary-probe-slot'} aria-hidden="true">
      {DIARY_FONT_ORDER.map(font => (
        <div
          key={font}
          data-probe-font={font}
          className={`diary-page diary-paper ${isSpread ? 'diary-page-left' : 'diary-page-single'} diary-theme-${notebookTheme} diary-font-${font}`}
          style={isSpread ? { ...pageStyle, position: 'absolute', left: 0, top: 0 } : undefined}
        >
          <div className="diary-page-inner">
            <div className="diary-running-head"><span>Probe</span></div>
            <div className="diary-page-body" data-probe-body="">
              {PROBE_VARIANTS.map(({ variant, tag: Tag, className }) => <Tag key={variant} className={className} data-variant={variant}>M</Tag>)}
            </div>
            <div className="diary-folio">Page</div>
          </div>
        </div>
      ))}
    </div>
  );

  const contents = (
    <DiaryTableOfContents
      chat={chat}
      entries={entries}
      entryFirstPage={pagination?.entryFirstPage || null}
      todayKey={todayKey}
      isBodyHidden={isBodyHidden}
      variant={isSpread ? 'spread' : 'drawer'}
      closing={section !== 'toc'}
      onClosed={() => setDrawerLeaving(false)}
      onOpenEntry={openEntry}
      onOpenCover={() => onSectionChange('cover')}
      onClose={() => onSectionChange(entries.length ? 'reader' : 'cover')}
    />
  );

  const voiceBar = voiceOpen && inReader && voiceEntry ? (
    <DiaryVoiceBar
      key={voiceEntry.id}
      chat={chat}
      entry={voiceEntry}
      todayKey={todayKey}
      settings={props.settings}
      prefs={prefs}
      layout={isSpread ? 'spread' : 'phone'}
      sealed={isBodyHidden(voiceEntry)}
      resolvePersonaVoiceName={props.resolvePersonaVoiceName}
      onUpdateChat={onUpdateChat}
      onUpdatePrefs={onUpdatePrefs}
      onReading={setReading}
      onPlayingChange={setVoicePlayingId}
      onJumpToPlaying={entryId => openEntry(entryId)}
      onClose={closeVoice}
    />
  ) : null;

  const scrubIndex = scrub ?? leftIndex;
  const scrubEntry = pages[scrubIndex] ? entryById.get(pages[scrubIndex].entryId) : undefined;
  const progress = pages.length > 1 ? (scrubIndex / (pages.length - 1)) * 100 : 0;

  return (
    <div className={`diary-notebook diary-size-${textSize.toLowerCase()}`} data-diary-reader="" data-spread={isSpread ? 'true' : 'false'}>
      <DiaryTopbar backLabel={backLabel} backText={backText} onBack={onBack} title={title} subtitle={subtitle}>
        {isSpread ? (
          <>
            {coverButton}
            {navButtons}
            {entryActions && <span className="diary-topbar-divider" aria-hidden="true" />}
            {entryActions}
            {moreButton}
          </>
        ) : (
          <>
            {navButtons}
            {!inReader && moreButton}
          </>
        )}
      </DiaryTopbar>
      {!isSpread && inReader && (
        <div className="diary-reader-toolbar" role="toolbar" aria-label="Entry actions">
          {coverButton}
          <span className="diary-toolbar-spacer" />
          {entryActions}
          {moreButton}
        </div>
      )}
      <div className="diary-notebook-body">
      <div className="diary-stage" ref={stageRef} data-hidden={section === 'cover' || (section === 'toc' && isSpread) ? 'true' : undefined}>
        {probe}
        {stageContent}
        {section === 'reader' && !pages.length && entries.length > 0 && <p className="diary-turning-note" role="status">Turning to your page…</p>}
        {isSpread && voiceBar}
      </div>
      {!isSpread && voiceBar}
      {inReader && (
        <footer className="diary-reader-footer">
          {!isSpread && <button type="button" className="diary-icon-btn" aria-label="Previous page" onClick={prev} disabled={!canPrev}><ChevronLeft size={24} aria-hidden="true" /></button>}
          <div className="diary-scrubber-wrap">
            {scrub !== null && scrubEntry && (
              <div className="diary-scrubber-bubble" style={{ left: `${Math.min(88, Math.max(12, progress))}%` }}>
                <strong>{scrubEntry.title}</strong>
                {formatDiaryEntryDate(scrubEntry, 'row')} · Page {scrubIndex + 1}
              </div>
            )}
            <span className="diary-scrubber-label">
              {activeEntry && <span className="diary-scrubber-title">{activeEntry.title}</span>}
              <span className="diary-scrubber-page">{activeEntry ? ' · ' : ''}Page {leftIndex + 1}{isSpread && leftIndex + 1 < pages.length ? `–${leftIndex + 2}` : ''} of {pages.length}</span>
            </span>
            <input
              type="range"
              className="diary-scrubber"
              aria-label="Page scrubber"
              min={1}
              max={pages.length}
              step={1}
              value={scrubIndex + 1}
              aria-valuetext={`Page ${scrubIndex + 1} of ${pages.length}${scrubEntry ? `, ${scrubEntry.title}` : ''}`}
              style={{ ['--diary-progress' as string]: `${progress}%` } as React.CSSProperties}
              onChange={event => {
                const value = Number(event.target.value) - 1;
                setScrub(value);
                // Scrubbing jumps straight to the page: no turn plays for it.
                setEnter(null);
                goToIndex(value);
              }}
              onPointerUp={() => setScrub(null)}
              onKeyUp={() => setScrub(null)}
              onBlur={() => setScrub(null)}
            />
          </div>
          {!isSpread && <button type="button" className="diary-icon-btn" aria-label="Next page" onClick={next} disabled={!canNext}><ChevronRight size={24} aria-hidden="true" /></button>}
        </footer>
      )}
      {section === 'cover' && (
        <DiaryCoverPage
          chat={chat}
          user={user}
          todayKey={todayKey}
          hasResume={Boolean(getNotebookResume(chat))}
          onOpenToc={() => onSectionChange('toc')}
          onContinue={continueReading}
          onPlayNotebook={playNotebookFromCover}
          onEditCover={props.onEditCover}
          onNewEntry={props.onNewEntry}
          onImport={props.onImport}
        />
      )}
      {section === 'toc' && isSpread && contents}
      </div>
      {(section === 'toc' || drawerLeaving) && !isSpread && contents}
      {appearanceOpen && (
        <DiaryAppearancePopover
          theme={notebookTheme}
          font={notebookFont}
          textSize={textSize}
          entryOverride={entryHasOverride}
          onTheme={(theme: DiaryStationeryThemeId) => updateMeta({ defaultTheme: theme })}
          onFont={(font: DiaryFontPreset) => updateMeta({ defaultFont: font })}
          onTextSize={size => onUpdatePrefs({ textSize: size })}
          paperSound={meta?.soundEffects === true}
          onPaperSound={on => {
            updateMeta({ soundEffects: on });
            soundOnRef.current = on;
            if (on) playRustle();
            else { rustleRef.current?.dispose(); rustleRef.current = null; }
          }}
          onUseNotebookPaper={clearEntryOverride}
          onClose={() => setAppearanceOpen(false)}
        />
      )}
      {selectionChip && inReader && (
        <button
          ref={chipRef}
          type="button"
          className="diary-selection-chip"
          data-below={selectionChip.below ? 'true' : undefined}
          style={{ left: selectionChip.x, top: selectionChip.y }}
          onPointerDown={event => event.preventDefault()}
          onClick={highlightSelection}
        >
          <Highlighter size={16} aria-hidden="true" />+ Highlight
        </button>
      )}
      {lightbox && (() => {
        const entry = entryById.get(lightbox.entryId);
        const moments = entry?.photoMoments || [];
        if (!entry || !moments.length) return null;
        const items = moments.map(moment => ({ id: moment.id, mediaId: moment.mediaId, caption: moment.caption || moment.takenLabel, senderName: entry.title }));
        return (
          <div data-diary-modal="" className="diary-lightbox-host">
            <ImageLightboxModal items={items} initialIndex={Math.max(0, moments.findIndex(moment => moment.id === lightbox.momentId))} onClose={closeLightbox} />
          </div>
        );
      })()}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Phone sheet: a small stack of paper. Turning forward slides the page off to the left and uncovers the next
// one lying beneath it; turning back slides the previous page in over it. Touch input stays synchronous
// (changedTouches, refs and rAF; no React state per move) and GSAP drives every settle.
// ---------------------------------------------------------------------------

interface DiarySheetStageProps {
  index: number;
  hasPrev: boolean;
  hasNext: boolean;
  reducedMotion: boolean;
  /** How the page on view arrived: `near` is a one-page turn (played as a sheet turn), otherwise a jump. */
  enter: { dir: 1 | -1; near: boolean } | null;
  renderPage: (index: number, side: DiaryPageSide) => React.ReactNode;
  onTurn: (dir: 1 | -1, source: 'swipe' | 'tap') => void;
}

/** Space left between a sheet that has slid fully away and the viewport edge. */
const SHEET_GAP = 24;
/** The sheet underneath rests a touch smaller and in shadow until the one above has moved off it. */
const UNDER_SCALE = 0.955;
const UNDER_SHADE = 0.32;
/** Outer strips (share of the width) where a quick tap turns the page. */
const TAP_EDGE = 0.22;
/** The hint that the sheet can be swiped plays once per app session. */
let sheetHintPlayed = false;

const isInteractive = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest('button, a, input, textarea, select, mark, [role="button"], [contenteditable], .diary-photo'));

const DiarySheetStage: React.FC<DiarySheetStageProps> = ({ index, hasPrev, hasNext, reducedMotion, enter, renderPage, onTurn }) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const live = useRef({ hasPrev, hasNext, reducedMotion, onTurn });
  live.current = { hasPrev, hasNext, reducedMotion, onTurn };
  const motion = useRef<gsap.core.Animation | null>(null);

  // One number places all three sheets. x < 0: the current sheet has slid x px left over the next one.
  // x > 0: the previous sheet has come x px in from the left over the current one. 0 is at rest.
  // `incoming` marks the sheet being uncovered or brought in, so its seal and signature wait until it settles.
  const paint = useCallback((x: number, band = false, incoming = false) => {
    const track = trackRef.current;
    const viewport = viewportRef.current;
    if (!track || !viewport) return;
    const width = viewport.clientWidth + SHEET_GAP;
    const slot = (name: string) => track.querySelector<HTMLElement>(`:scope > [data-slot="${name}"]`);
    const place = (element: HTMLElement | null, tx: number, scale: number, shade: number, isIncoming = false) => {
      if (!element) return;
      element.style.transform = `translate3d(${tx.toFixed(2)}px,0,0) scale(${scale.toFixed(4)})`;
      const layer = element.querySelector<HTMLElement>(':scope > .diary-sheet-shade');
      if (layer) layer.style.opacity = shade > 0.001 ? shade.toFixed(3) : '0';
      if (isIncoming) element.dataset.incoming = 'true';
      else delete element.dataset.incoming;
    };
    const prev = slot('prev');
    const current = slot('current');
    const next = slot('next');
    if (band || x === 0) {
      place(current, x, 1, 0);
      place(prev, -width, 1, 0);
      place(next, 0, UNDER_SCALE, UNDER_SHADE);
    } else if (x < 0) {
      const p = Math.min(1, -x / width);
      place(current, x, 1, 0);
      place(next, 0, UNDER_SCALE + (1 - UNDER_SCALE) * p, UNDER_SHADE * (1 - p), incoming);
      place(prev, -width, 1, 0);
    } else {
      const p = Math.min(1, x / width);
      place(prev, -width + x, 1, 0, incoming);
      place(current, 0, 1 - (1 - UNDER_SCALE) * p, UNDER_SHADE * p);
      place(next, 0, UNDER_SCALE, UNDER_SHADE);
    }
  }, []);

  /** Back to rest: every sheet in place, the hidden ones hidden again. */
  const rest = useCallback(() => {
    motion.current?.kill();
    motion.current = null;
    paint(0);
    const track = trackRef.current;
    if (track) delete track.dataset.dragging;
  }, [paint]);

  /** Glides x from `from` to `to`, then calls `done`. */
  const run = useCallback((from: number, to: number, duration: number, done: () => void, options: { band?: boolean; incoming?: boolean; ease?: string } = {}) => {
    motion.current?.kill();
    const track = trackRef.current;
    if (!track) return;
    track.dataset.dragging = 'true';
    const state = { x: from };
    paint(from, options.band, options.incoming);
    motion.current = gsap.to(state, {
      x: to,
      duration,
      ease: options.ease || 'power3.out',
      onUpdate: () => paint(state.x, options.band, options.incoming),
      onComplete: () => { motion.current = null; done(); },
    });
  }, [paint]);

  // A new page on view: settle everything, then play how it arrived. A button, key or edge tap plays the same
  // sheet turn as a swipe; a longer jump lets the page fade in from the side it came from.
  useLayoutEffect(() => {
    rest();
    const viewport = viewportRef.current;
    if (!viewport || reducedMotion || !enter) return;
    const width = viewport.clientWidth + SHEET_GAP;
    if (enter.near) run(enter.dir === 1 ? width : -width, 0, 0.36, rest);
    else diaryFrom(viewport.querySelector('[data-slot="current"] [data-diary-page]'), { opacity: 0, x: enter.dir * 18, duration: 0.28 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Settle any in-progress slide immediately if the viewport width changes (e.g. phone rotation or resize).
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    let lastWidth = viewport.clientWidth;
    const ro = new ResizeObserver(() => {
      const w = viewport.clientWidth;
      if (Math.abs(w - lastWidth) > 1) {
        lastWidth = w;
        rest();
      }
    });
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [rest]);

  // Once per session, a moment after the sheet first appears, its edge lifts to show the page beneath.
  useEffect(() => {
    if (sheetHintPlayed) return;
    const timer = window.setTimeout(() => {
      const viewport = viewportRef.current;
      const track = trackRef.current;
      if (sheetHintPlayed || motion.current || !viewport || !track || !live.current.hasNext || live.current.reducedMotion) return;
      sheetHintPlayed = true;
      track.dataset.dragging = 'true';
      const state = { x: 0 };
      const peek = -Math.min(46, viewport.clientWidth * 0.14);
      motion.current = gsap.timeline({ onComplete: rest })
        .to(state, { x: peek, duration: 0.46, ease: 'power2.out', onUpdate: () => paint(state.x) })
        .to(state, { x: 0, duration: 0.6, ease: 'power2.inOut', onUpdate: () => paint(state.x) }, '+=0.12');
    }, 1300);
    return () => window.clearTimeout(timer);
  }, [paint, rest]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;
    let startX = 0, startY = 0, startT = 0, lastX = 0, lastT = 0, velocity = 0, offset = 0, frame = 0;
    let band = false;
    let selectionAtStart = false;
    let mode: 'idle' | 'pending' | 'horizontal' | 'vertical' = 'idle';
    const incoming = () => !live.current.reducedMotion;
    const paintFrame = () => { frame = 0; paint(offset, band, incoming()); };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length > 1) { mode = 'idle'; return; }
      // A touch during a settle (or the hint) completes it at once, so quick flips are never swallowed.
      motion.current?.progress(1);
      const touch = event.changedTouches[0];
      startX = lastX = touch.clientX;
      startY = touch.clientY;
      startT = lastT = event.timeStamp || performance.now();
      velocity = 0;
      offset = 0;
      band = false;
      const selection = window.getSelection?.();
      selectionAtStart = Boolean(selection && !selection.isCollapsed);
      mode = 'pending';
    };
    const onMove = (event: TouchEvent) => {
      if (mode === 'idle' || mode === 'vertical') return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (mode === 'pending') {
        if (Math.abs(dx) > Math.abs(dy) + 8) {
          mode = 'horizontal';
          track.dataset.dragging = 'true';
        } else if (Math.hypot(dx, dy) > 12) {
          mode = 'vertical';
          return;
        } else return;
      }
      event.preventDefault();
      const now = event.timeStamp || performance.now();
      if (now > lastT) velocity = (touch.clientX - lastX) / (now - lastT);
      lastX = touch.clientX;
      lastT = now;
      band = (dx > 0 && !live.current.hasPrev) || (dx < 0 && !live.current.hasNext);
      offset = band ? dx * 0.28 : dx;
      if (!frame) frame = requestAnimationFrame(paintFrame);
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      if (mode === 'pending') {
        mode = 'idle';
        // A quick tap on an outer edge turns the page (never on photos, clips, highlights or with words selected).
        const now = event.timeStamp || performance.now();
        if (now - startT > 320 || selectionAtStart || isInteractive(event.target)) return;
        const rect = viewport.getBoundingClientRect();
        const at = (touch.clientX - rect.left) / rect.width;
        const dir: 1 | -1 | 0 = at > 1 - TAP_EDGE ? 1 : at < TAP_EDGE ? -1 : 0;
        if (!dir || !(dir === 1 ? live.current.hasNext : live.current.hasPrev)) return;
        event.preventDefault(); // no click lands on the page that slides in under the finger
        live.current.onTurn(dir, 'tap');
        return;
      }
      if (mode !== 'horizontal') { mode = 'idle'; return; }
      mode = 'idle';
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      const dx = touch.clientX - startX;
      const now = event.timeStamp || performance.now();
      if (now > lastT) velocity = (touch.clientX - lastX) / Math.max(1, now - lastT) || velocity;
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      const allowed = dir === 1 ? live.current.hasNext : live.current.hasPrev;
      const flung = Math.abs(velocity) > 0.45 && Math.sign(velocity) === Math.sign(dx);
      const width = viewport.clientWidth + SHEET_GAP;
      if (allowed && !band && (Math.abs(dx) > 56 || flung)) {
        const target = -dir * width;
        if (live.current.reducedMotion) { paint(target); live.current.onTurn(dir, 'swipe'); return; }
        // A fling finishes faster than a slow drag released past the threshold.
        const remaining = Math.abs(target - dx) / width;
        const duration = Math.max(0.16, Math.min(0.38, remaining * (flung ? 0.32 : 0.46)));
        run(dx, target, duration, () => live.current.onTurn(dir, 'swipe'), { incoming: incoming() });
      } else if (live.current.reducedMotion) rest();
      else run(offset, 0, 0.32, rest, { band, incoming: incoming(), ease: 'power2.out' });
    };
    const onCancel = () => {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      if (mode === 'horizontal') run(offset, 0, 0.3, rest, { band });
      mode = 'idle';
    };
    viewport.addEventListener('touchstart', onStart, { passive: true });
    viewport.addEventListener('touchmove', onMove, { passive: false });
    viewport.addEventListener('touchend', onEnd, { passive: false });
    viewport.addEventListener('touchcancel', onCancel);
    return () => {
      viewport.removeEventListener('touchstart', onStart);
      viewport.removeEventListener('touchmove', onMove);
      viewport.removeEventListener('touchend', onEnd);
      viewport.removeEventListener('touchcancel', onCancel);
      if (frame) cancelAnimationFrame(frame);
      motion.current?.kill();
    };
  }, [paint, rest, run]);

  const shade = <span className="diary-sheet-shade" aria-hidden="true" />;
  return (
    <div className="diary-sheet-viewport" ref={viewportRef} data-diary-sheet="">
      <div className="diary-sheet-track" ref={trackRef}>
        {hasPrev && <div className="diary-sheet-slot" data-slot="prev">{renderPage(index - 1, 'single')}{shade}</div>}
        <div key={index} className="diary-sheet-slot" data-slot="current">
          {renderPage(index, 'single')}
          {shade}
        </div>
        {hasNext && <div className="diary-sheet-slot" data-slot="next">{renderPage(index + 1, 'single')}{shade}</div>}
      </div>
    </div>
  );
};
