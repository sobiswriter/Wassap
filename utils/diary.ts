import type {
  Chat,
  DiaryAudioPin,
  DiaryEntryType,
  DiaryFontPreset,
  DiaryNarrationMeta,
  DiaryNotebookMeta,
  DiaryPhotoMoment,
  DiaryStationeryThemeId,
  MemoryBubble,
  Message,
} from '../types';
import { formatDateRangeLabel, getDaysBetween, getMessageDateKey, isDateInRange, normalizeDateKey } from './dates';
import { isRawErrorMessage } from '../services/geminiService';
import { stripEmojis } from './audio';
import { DIARY_DEFAULT_FONT, DIARY_DEFAULT_THEME, isDiaryFontPreset, isDiaryThemeId, type DiaryTextSize } from './diaryThemeTokens';

import { diaryAudioKey, diaryCoverKey, diaryNarrationKey, diaryPhotoKey } from './diaryAssets';
export * from './diaryAssets';

// Diary Studio data helpers. Everything here is computed on read: browsing, sorting or classifying never
// rewrites the stored `memoryBubbles` array (its order also feeds the persona prompt).

export const DIARY_ENTRY_TYPE_LABELS: Record<DiaryEntryType, string> = {
  diary: 'Diary',
  recollection: 'Recollection',
  chronicle: 'Chronicle',
  story: 'Story',
  trip: 'Trip',
  call: 'Call Summary',
  custom: 'Custom',
  capsule: 'Time Capsule',
};

const ENTRY_TYPES = Object.keys(DIARY_ENTRY_TYPE_LABELS) as DiaryEntryType[];
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const str = (value: unknown) => (typeof value === 'string' ? value : '');
export const isDiaryDateKey = (value: unknown): value is string => typeof value === 'string' && DATE_KEY.test(value);

/** Explicit `entryType` wins; otherwise the spec rules apply in order. */
export function classifyDiaryEntry(entry: MemoryBubble): DiaryEntryType {
  if (entry.entryType && ENTRY_TYPES.includes(entry.entryType)) return entry.entryType;
  if (entry.callId) return 'call';
  if (entry.unlockAt) return 'capsule';
  if (/recollection of events|weekly chronicle/i.test(str(entry.title))) return 'recollection';
  if (/^Memory from /i.test(str(entry.summary).trim())) return 'chronicle';
  return 'diary';
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const compareInstants = (a: string, b: string) => {
  const left = Date.parse(a);
  const right = Date.parse(b);
  if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return left < right ? -1 : 1;
  return compareText(a, b);
};

/** Chronological order: startDate, then endDate, then createdAt (never createdAt alone). */
export function compareDiaryEntries(a: MemoryBubble, b: MemoryBubble): number {
  return compareText(str(a.startDate), str(b.startDate))
    || compareText(str(a.endDate), str(b.endDate))
    || compareInstants(str(a.createdAt), str(b.createdAt))
    || compareText(str(a.id), str(b.id));
}

export function sortDiaryEntries(entries: MemoryBubble[] | undefined): MemoryBubble[] {
  return [...(entries || [])].filter(Boolean).sort(compareDiaryEntries);
}

/** Days between the entry's last day and the local day it was written (0 when written on time). */
export function getWrittenLaterDays(entry: MemoryBubble): number {
  if (!isDiaryDateKey(entry.endDate) || !entry.createdAt) return 0;
  const written = normalizeDateKey(entry.createdAt, '');
  if (!isDiaryDateKey(written)) return 0;
  const days = getDaysBetween(entry.endDate, written);
  return days >= 1 ? days : 0;
}

export function formatWrittenLaterNote(days: number): string | null {
  if (!(days >= 1)) return null;
  return days === 1 ? 'Written 1 day later' : `Written ${days} days later`;
}

/** Blank lines separate paragraphs; single newlines stay inside a paragraph as line breaks. */
export function splitDiaryParagraphs(summary: string | undefined): string[] {
  return str(summary)
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map(paragraph => paragraph.split('\n').map(line => line.trim()).join('\n').trim())
    .filter(Boolean);
}

export function countDiaryWords(text: string | undefined): number {
  return (str(text).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu) || []).length;
}

// ---------------------------------------------------------------------------
// Inline markdown tokens (shared by the React renderer, search and snippets)
// ---------------------------------------------------------------------------

export type DiaryInlineKind = 'text' | 'em' | 'strong';
export interface DiaryInline { kind: DiaryInlineKind; text: string }

const isBlank = (ch?: string) => !ch || /\s/.test(ch);
const isWordChar = (ch?: string) => Boolean(ch) && /[\p{L}\p{N}_]/u.test(ch as string);

function findStrongClose(text: string, from: number): number {
  for (let j = from + 1; j < text.length - 1; j++) {
    if (text[j] === '\n') return -1;
    if (text[j] === '*' && text[j + 1] === '*' && !isBlank(text[j - 1]) && text[j - 1] !== '*' && text[j + 2] !== '*') return j;
  }
  return -1;
}

function findEmClose(text: string, from: number): number {
  for (let j = from + 1; j < text.length; j++) {
    if (text[j] === '\n') return -1;
    if (text[j] === '*' && text[j + 1] !== '*' && text[j - 1] !== '*' && !isBlank(text[j - 1])) return j;
  }
  return -1;
}

function findUnderscoreClose(text: string, from: number): number {
  for (let j = from + 1; j < text.length; j++) {
    if (text[j] === '\n') return -1;
    if (text[j] === '_' && !isBlank(text[j - 1]) && !isWordChar(text[j + 1])) return j;
  }
  return -1;
}

/**
 * `**bold**` before `*italic*`; a marker opens only before a non-space and closes only after one;
 * `_italic_` only at word boundaries (snake_case stays literal); unmatched markers stay literal text.
 */
export function tokenizeDiaryInline(input: string | undefined): DiaryInline[] {
  const text = str(input);
  const out: DiaryInline[] = [];
  let buffer = '';
  const push = (kind: DiaryInlineKind, value: string) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += value;
    else out.push({ kind, text: value });
  };
  const flush = () => { push('text', buffer); buffer = ''; };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '*' && text[i + 1] === '*' && !isBlank(text[i + 2]) && text[i + 2] !== '*') {
      const close = findStrongClose(text, i + 2);
      if (close > 0) { flush(); push('strong', text.slice(i + 2, close)); i = close + 2; continue; }
    } else if (ch === '*' && text[i + 1] !== '*' && text[i - 1] !== '*' && !isBlank(text[i + 1])) {
      const close = findEmClose(text, i + 1);
      if (close > 0) { flush(); push('em', text.slice(i + 1, close)); i = close + 1; continue; }
    } else if (ch === '_' && !isWordChar(text[i - 1]) && !isBlank(text[i + 1]) && text[i + 1] !== '_') {
      const close = findUnderscoreClose(text, i + 1);
      if (close > 0) { flush(); push('em', text.slice(i + 1, close)); i = close + 1; continue; }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return out;
}

export const stripDiaryMarkdown = (text: string | undefined) => tokenizeDiaryInline(text).map(token => token.text).join('');

/** The inner text when the whole line is one italic span, else null. */
export function unwrapItalicLine(line: string): string | null {
  const tokens = tokenizeDiaryInline(line.trim());
  return tokens.length === 1 && tokens[0].kind === 'em' ? tokens[0].text : null;
}

const MONTH_PATTERN = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY_PATTERN = '\\d{1,2}(?:st|nd|rd|th)?';
const DATE_SALUTATION = new RegExp(`^(?:${DAY_PATTERN}(?:\\s*[-–—]\\s*${DAY_PATTERN})?\\s+${MONTH_PATTERN}|${MONTH_PATTERN}\\s+${DAY_PATTERN}(?:\\s*[-–—]\\s*${DAY_PATTERN})?)(?:\\s+\\d{4})?\\s*,$`, 'i');
const GREETING_SALUTATION = /^(?:my\s+)?(?:dear(?:est)?|hey|hi|hello)\s+[^,\n]{1,32},$/i;

/** `Dear Diary,` / `Dear Journal,` / a date phrase ending in a comma such as `3-4 March,` (italic or not). */
export function isDiarySalutationLine(line: string): boolean {
  const inner = (unwrapItalicLine(line) ?? line).trim();
  if (!inner || inner.length > 48) return false;
  return GREETING_SALUTATION.test(inner) || DATE_SALUTATION.test(inner);
}

/** Readable prose without markdown markers, opening epigraph or salutation (for snippets and previews). */
export function getDiaryLeadText(summary: string | undefined): string {
  const paragraphs = splitDiaryParagraphs(summary);
  if (paragraphs.length) {
    const lines = paragraphs[0].split('\n');
    const isOpeningLine = (line: string) => (unwrapItalicLine(line) !== null && line.length <= 160) || isDiarySalutationLine(line);
    while (lines.length && isOpeningLine(lines[0])) lines.shift();
    if (lines.length) paragraphs[0] = lines.join('\n');
    else paragraphs.shift();
  }
  return collapseWhitespace(paragraphs.map(stripDiaryMarkdown).join(' '));
}

const collapseWhitespace = (value: string) => value.replace(/\s+/g, ' ').trim();

export function clipDiaryText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.–—-]+$/, '')}…`;
}

// ---------------------------------------------------------------------------
// Dates and labels
// ---------------------------------------------------------------------------

const dateParts = (dateKey: string) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return { year, month: month - 1, day };
};

export function formatDiaryDate(dateKey: string | undefined, style: 'long' | 'medium' | 'short' = 'medium'): string {
  if (!isDiaryDateKey(dateKey)) return '';
  const { year, month, day } = dateParts(dateKey);
  if (style === 'short') return `${day} ${MONTHS_SHORT[month]}`;
  if (style === 'medium') return `${day} ${MONTHS_SHORT[month]} ${year}`;
  const weekday = WEEKDAYS[new Date(year, month, day).getDay()];
  return `${weekday}, ${day} ${MONTHS_LONG[month]} ${year}`;
}

export const formatDiaryMonthLabel = (dateKey: string | undefined) => {
  if (!isDiaryDateKey(dateKey)) return '';
  const { year, month } = dateParts(dateKey);
  return `${MONTHS_LONG[month]} ${year}`;
};

/** "Saturday, 13 December 2026", "13 – 14 December 2026", "28 November – 2 December 2026". */
export function formatDiaryEntryDate(entry: Pick<MemoryBubble, 'startDate' | 'endDate'>, style: 'header' | 'row' = 'header'): string {
  const start = entry.startDate;
  const end = isDiaryDateKey(entry.endDate) ? entry.endDate : start;
  if (!isDiaryDateKey(start)) return str(start);
  if (start === end || !isDiaryDateKey(end)) return style === 'header' ? formatDiaryDate(start, 'long') : formatDiaryDate(start, 'medium');
  const a = dateParts(start);
  const b = dateParts(end);
  const months = style === 'header' ? MONTHS_LONG : MONTHS_SHORT;
  if (a.year === b.year && a.month === b.month) return `${a.day} – ${b.day} ${months[b.month]} ${b.year}`;
  if (a.year === b.year) return `${a.day} ${months[a.month]} – ${b.day} ${months[b.month]} ${b.year}`;
  return `${a.day} ${months[a.month]} ${a.year} – ${b.day} ${months[b.month]} ${b.year}`;
}

/** "Aug – Dec 2026", "Dec 2025 – Feb 2026" or "Dec 2026". */
export function formatDiaryMonthSpan(entries: MemoryBubble[] | undefined): string {
  const dates = (entries || []).flatMap(entry => [entry?.startDate, entry?.endDate]).filter(isDiaryDateKey).sort();
  if (!dates.length) return '';
  const first = dateParts(dates[0]);
  const last = dateParts(dates[dates.length - 1]);
  if (first.year === last.year && first.month === last.month) return `${MONTHS_SHORT[first.month]} ${first.year}`;
  if (first.year === last.year) return `${MONTHS_SHORT[first.month]} – ${MONTHS_SHORT[last.month]} ${last.year}`;
  return `${MONTHS_SHORT[first.month]} ${first.year} – ${MONTHS_SHORT[last.month]} ${last.year}`;
}

// ---------------------------------------------------------------------------
// Notebooks
// ---------------------------------------------------------------------------

/** One notebook per persona (groups have none), in the app's chat order. */
export const getPersonaNotebooks = (chats: Chat[]): Chat[] => (chats || []).filter(chat => chat && !chat.isGroup);

export const getDiaryNotebookTitle = (chat: Pick<Chat, 'name' | 'diaryNotebookMeta'>) =>
  chat.diaryNotebookMeta?.coverTitle?.trim() || `${chat.name}'s Journal`;

/** A time capsule is sealed until its unlock day (4B adds open-early and seal-breaking on top). */
export const isDiaryCapsuleSealed = (entry: MemoryBubble, todayKey: string) =>
  isDiaryDateKey(entry.unlockAt) && todayKey < entry.unlockAt;

/** `hidden` overrides the date-only sealed check (a capsule stays hidden until its seal is broken). */
export function getDiaryEntrySnippet(entry: MemoryBubble, todayKey: string, maxLength = 150, hidden?: boolean): string {
  if (hidden ?? isDiaryCapsuleSealed(entry, todayKey)) {
    if (entry.sealedPrompt?.trim()) return `Sealed letter · ${entry.sealedPrompt.trim()}`;
    return isDiaryDateKey(entry.unlockAt) && todayKey >= entry.unlockAt
      ? 'Sealed letter · ready to open'
      : `Sealed letter · opens ${formatDiaryDate(entry.unlockAt, 'medium')}`;
  }
  return clipDiaryText(getDiaryLeadText(entry.summary), maxLength);
}

export interface DiaryNotebookSummary {
  entryCount: number;
  narratedCount: number;
  photoCount: number;
  audioPinCount: number;
  spanLabel: string;
  totalWords: number;
  narratedMinutes: number;
  latestEntry?: MemoryBubble;
}

export function summarizeNotebook(chat: Pick<Chat, 'memoryBubbles'>, todayKey: string): DiaryNotebookSummary {
  const entries = sortDiaryEntries(chat.memoryBubbles);
  let narratedCount = 0, photoCount = 0, audioPinCount = 0, totalWords = 0, narratedSeconds = 0;
  for (const entry of entries) {
    if (entry.narration?.mediaId) {
      narratedCount += 1;
      narratedSeconds += Number.isFinite(entry.narration.durationSec) ? entry.narration.durationSec : 0;
    }
    photoCount += Array.isArray(entry.photoMoments) ? entry.photoMoments.length : 0;
    audioPinCount += Array.isArray(entry.audioPins) ? entry.audioPins.length : 0;
    if (!isDiaryCapsuleSealed(entry, todayKey)) totalWords += countDiaryWords(stripDiaryMarkdown(entry.summary));
  }
  return {
    entryCount: entries.length,
    narratedCount,
    photoCount,
    audioPinCount,
    spanLabel: formatDiaryMonthSpan(entries),
    totalWords,
    narratedMinutes: narratedSeconds / 60,
    latestEntry: entries[entries.length - 1],
  };
}

/** The saved reading position when its entry still exists. */
export function getNotebookResume(chat: Pick<Chat, 'memoryBubbles' | 'diaryNotebookMeta'>): { entry: MemoryBubble; pageIndex: number } | null {
  const id = chat.diaryNotebookMeta?.lastOpenedBubbleId;
  const entry = id ? (chat.memoryBubbles || []).find(bubble => bubble?.id === id) : undefined;
  if (!entry) return null;
  const pageIndex = chat.diaryNotebookMeta?.lastOpenedPageIndex;
  return { entry, pageIndex: Number.isInteger(pageIndex) && (pageIndex as number) > 0 ? (pageIndex as number) : 0 };
}

export interface DiaryEntryGroup { key: string; label: string; entries: MemoryBubble[] }

export function groupDiaryEntries(entries: MemoryBubble[], mode: 'month' | 'chapter'): DiaryEntryGroup[] {
  const groups = new Map<string, DiaryEntryGroup>();
  let loose: DiaryEntryGroup | null = null;
  for (const entry of sortDiaryEntries(entries)) {
    if (mode === 'month') {
      const key = isDiaryDateKey(entry.startDate) ? entry.startDate.slice(0, 7) : 'undated';
      if (!groups.has(key)) groups.set(key, { key, label: formatDiaryMonthLabel(entry.startDate) || 'Undated', entries: [] });
      groups.get(key)!.entries.push(entry);
    } else {
      const chapter = entry.chapter?.trim();
      if (!chapter) {
        loose = loose || { key: 'chapter:', label: 'Loose pages', entries: [] };
        loose.entries.push(entry);
        continue;
      }
      const key = `chapter:${chapter.toLocaleLowerCase()}`;
      if (!groups.has(key)) groups.set(key, { key, label: chapter, entries: [] });
      groups.get(key)!.entries.push(entry);
    }
  }
  const list = Array.from(groups.values());
  return loose ? [...list, loose] : list;
}

export type DiaryEntryFilter = 'all' | 'diaries' | 'stories' | 'trips' | 'recollections' | 'chronicles' | 'calls' | 'capsules' | 'narrated' | 'favorites' | 'bookmarked';

export const DIARY_ENTRY_FILTERS: Array<{ id: DiaryEntryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'diaries', label: 'Diaries' },
  { id: 'stories', label: 'Stories' },
  { id: 'trips', label: 'Trips' },
  { id: 'recollections', label: 'Recollections' },
  { id: 'chronicles', label: 'Chronicles' },
  { id: 'calls', label: 'Calls' },
  { id: 'capsules', label: 'Time Capsules' },
  { id: 'narrated', label: 'Narrated 🎧' },
  { id: 'favorites', label: 'Favorites ★' },
  { id: 'bookmarked', label: 'Bookmarked' },
];

export function matchesDiaryFilter(entry: MemoryBubble, filter: DiaryEntryFilter): boolean {
  const type = classifyDiaryEntry(entry);
  switch (filter) {
    case 'diaries': return type === 'diary' || type === 'custom';
    case 'stories': return type === 'story';
    case 'trips': return type === 'trip';
    case 'recollections': return type === 'recollection';
    case 'chronicles': return type === 'chronicle';
    case 'calls': return type === 'call';
    case 'capsules': return type === 'capsule' || Boolean(entry.unlockAt);
    case 'narrated': return Boolean(entry.narration?.mediaId);
    case 'favorites': return entry.isFavorite === true;
    case 'bookmarked': return entry.isBookmarked === true;
    default: return true;
  }
}

/** Entries that pass the filter and carry every selected tag. */
export function filterDiaryEntries(entries: MemoryBubble[], filter: DiaryEntryFilter, tags: string[] = []): MemoryBubble[] {
  const wanted = tags.map(tag => tag.toLocaleLowerCase());
  return entries.filter(entry => matchesDiaryFilter(entry, filter)
    && wanted.every(tag => (entry.tags || []).some(own => own.toLocaleLowerCase() === tag)));
}

export function collectDiaryTags(entries: MemoryBubble[]): string[] {
  const seen = new Map<string, string>();
  for (const entry of entries) for (const tag of entry.tags || []) {
    const clean = tag.trim();
    if (clean && !seen.has(clean.toLocaleLowerCase())) seen.set(clean.toLocaleLowerCase(), clean);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export type DiarySearchField = 'title' | 'envelope' | 'tag' | 'chapter' | 'location' | 'weather' | 'date' | 'prose';
export interface DiarySearchResult {
  chatId: string;
  entry: MemoryBubble;
  snippet: string;
  field: DiarySearchField;
  /** Position of the match inside `snippet`, for `<mark>` highlighting. */
  matchStart: number;
  matchLength: number;
}

const dateSearchLabels = (entry: MemoryBubble) => [
  formatDiaryEntryDate(entry, 'header'),
  formatDiaryEntryDate(entry, 'row'),
  formatDiaryMonthLabel(entry.startDate),
  formatDiaryMonthLabel(entry.endDate),
  isDiaryDateKey(entry.startDate) && isDiaryDateKey(entry.endDate) ? formatDateRangeLabel(entry.startDate, entry.endDate) : '',
  str(entry.startDate),
  str(entry.endDate),
].filter(Boolean);

function windowAround(text: string, index: number, length: number, radius = 64) {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + length + radius);
  let from = start;
  let to = end;
  if (from > 0) { const space = text.indexOf(' ', from); if (space !== -1 && space < index) from = space + 1; }
  if (to < text.length) { const space = text.lastIndexOf(' ', to); if (space > index + length) to = space; }
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return { snippet: `${prefix}${text.slice(from, to)}${suffix}`, matchStart: prefix.length + index - from };
}

/**
 * Full-text search across notebooks: title, prose, tags, chapter, location, weather and date labels.
 * Sealed time capsules match only on their title and envelope label, so a letter never leaks early.
 */
export function searchDiaryEntries(
  notebooks: Chat[],
  query: string,
  todayKey: string,
  limit = 80,
  options: { isBodyHidden?: (entry: MemoryBubble) => boolean } = {},
): DiarySearchResult[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const results: DiarySearchResult[] = [];
  for (const chat of notebooks) {
    for (const entry of sortDiaryEntries(chat.memoryBubbles)) {
      const sealed = options.isBodyHidden ? options.isBodyHidden(entry) : isDiaryCapsuleSealed(entry, todayKey);
      const candidates: Array<{ field: DiarySearchField; text: string }> = [{ field: 'title', text: str(entry.title) }];
      if (entry.sealedPrompt) candidates.push({ field: 'envelope', text: entry.sealedPrompt });
      if (!sealed) {
        for (const tag of entry.tags || []) candidates.push({ field: 'tag', text: `#${tag}` });
        if (entry.chapter) candidates.push({ field: 'chapter', text: entry.chapter });
        if (entry.location) candidates.push({ field: 'location', text: entry.location });
        if (entry.weather) candidates.push({ field: 'weather', text: entry.weather });
        for (const label of dateSearchLabels(entry)) candidates.push({ field: 'date', text: label });
        candidates.push({ field: 'prose', text: collapseWhitespace(stripDiaryMarkdown(splitDiaryParagraphs(entry.summary).join(' '))) });
      }
      for (const candidate of candidates) {
        const index = candidate.text.toLocaleLowerCase().indexOf(needle);
        if (index === -1) continue;
        if (candidate.field === 'prose') {
          const around = windowAround(candidate.text, index, needle.length);
          results.push({ chatId: chat.id, entry, field: 'prose', snippet: around.snippet, matchStart: around.matchStart, matchLength: needle.length });
        } else {
          results.push({ chatId: chat.id, entry, field: candidate.field, snippet: candidate.text, matchStart: index, matchLength: needle.length });
        }
        break;
      }
      if (results.length >= limit) return results;
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Import planning (legacy MemoryBubble[] arrays and the V2 bundle envelope)
// ---------------------------------------------------------------------------

export type DiaryImportSourceKind = 'legacy-array' | 'v2-envelope' | 'zip-bundle';

export interface DiaryExistingEntryMediaMerge {
  entryId: string;
  photoMoments?: DiaryPhotoMoment[];
  audioPins?: DiaryAudioPin[];
  narration?: DiaryNarrationMeta;
}

export interface DiaryImportPlan {
  entries: MemoryBubble[];
  newCount: number;
  duplicateCount: number;
  skippedCount: number;
  photoCount: number;
  audioPinCount: number;
  narrationCount: number;
  notebookMeta?: DiaryNotebookMeta;
  sourceKind: DiaryImportSourceKind;
  /** Old IndexedDB key -> new key, for entries that needed a fresh id or merged into an existing entry. */
  assetKeyMap: Record<string, string>;
  /** IndexedDB keys belonging to matched existing entries (so a .zip can restore missing media). */
  existingMediaKeys?: string[];
  /** Missing photos/audio pins/narration metadata that can be added to matched existing entries. */
  mediaMerges?: DiaryExistingEntryMediaMerge[];
  personaName?: string;
  sourceChatIds: string[];
}

export class DiaryImportError extends Error {}

interface DiaryImportSource {
  entries: unknown[];
  sourceKind: DiaryImportSourceKind;
  notebookMeta?: unknown;
  personaName?: string;
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readDiaryImportSource(raw: unknown): DiaryImportSource {
  if (Array.isArray(raw)) return { entries: raw, sourceKind: 'legacy-array' };
  if (isObject(raw) && raw.type === 'wassap-diary-bundle' && Array.isArray(raw.entries)) {
    if (raw.version !== 2) throw new DiaryImportError('This diary bundle comes from a newer version of Wassap.');
    return {
      entries: raw.entries,
      sourceKind: 'v2-envelope',
      notebookMeta: isObject(raw.persona) ? raw.persona.notebookMeta : undefined,
      personaName: isObject(raw.persona) && typeof raw.persona.name === 'string' ? raw.persona.name : undefined,
    };
  }
  throw new DiaryImportError("This file isn't a Wassap diary export. Choose a memories .json file.");
}

const IMPORT_STRING_FIELDS = ['updatedAt', 'callId', 'location', 'weather', 'chapter', 'sealedPrompt', 'signOff'] as const;
const IMPORT_MOODS = ['warm', 'nostalgic', 'late-night', 'playful', 'heartfelt', 'milestone', 'quiet', 'bittersweet'];

/** Keeps every key (unknown ones pass through) but drops optional Phase 4 fields that have the wrong shape. */
function sanitizeImportedEntry(raw: Record<string, any>): MemoryBubble | null {
  if (['id', 'title', 'startDate', 'endDate', 'summary', 'createdAt'].some(key => typeof raw[key] !== 'string')) return null;
  const startDate = normalizeDateKey(raw.startDate, '');
  const endDate = normalizeDateKey(raw.endDate, startDate);
  if (!isDiaryDateKey(startDate) || !raw.id.trim()) return null;
  const entry: Record<string, any> = { ...raw, startDate, endDate: isDiaryDateKey(endDate) ? endDate : startDate };
  for (const key of IMPORT_STRING_FIELDS) if (entry[key] !== undefined && typeof entry[key] !== 'string') delete entry[key];
  for (const key of ['isBookmarked', 'isFavorite']) if (entry[key] !== undefined && typeof entry[key] !== 'boolean') delete entry[key];
  if (entry.entryType !== undefined && !ENTRY_TYPES.includes(entry.entryType)) delete entry.entryType;
  if (entry.mood !== undefined && !IMPORT_MOODS.includes(entry.mood)) delete entry.mood;
  if (entry.themeId !== undefined && !isDiaryThemeId(entry.themeId)) delete entry.themeId;
  if (entry.fontPreset !== undefined && !isDiaryFontPreset(entry.fontPreset)) delete entry.fontPreset;
  if (entry.unlockAt !== undefined) {
    const unlock = typeof entry.unlockAt === 'string' ? normalizeDateKey(entry.unlockAt, '') : '';
    if (isDiaryDateKey(unlock)) entry.unlockAt = unlock;
    else delete entry.unlockAt;
  }
  if (entry.tags !== undefined) {
    const tags = Array.isArray(entry.tags) ? entry.tags.filter((tag: unknown) => typeof tag === 'string' && tag.trim()) : [];
    if (tags.length) entry.tags = tags; else delete entry.tags;
  }
  const list = (key: string, required: string[]) => {
    if (entry[key] === undefined) return;
    const items = Array.isArray(entry[key]) ? entry[key].filter((item: unknown) => isObject(item) && required.every(field => typeof (item as any)[field] === 'string')) : [];
    if (items.length) entry[key] = items; else delete entry[key];
  };
  list('photoMoments', ['id', 'mediaId', 'createdAt']);
  list('audioPins', ['id', 'mediaId', 'label', 'createdAt']);
  list('highlights', ['id', 'quote']);
  if (entry.narration !== undefined) {
    const narration = entry.narration;
    const valid = isObject(narration)
      && ['mediaId', 'voiceLabel', 'voiceModel', 'createdAt', 'sourceTextHash'].every(field => typeof narration[field] === 'string')
      && Number.isFinite(narration.durationSec) && Number.isFinite(narration.chunkCount);
    if (!valid) delete entry.narration;
  }
  return entry as MemoryBubble;
}

const META_TEXT_FIELDS = ['coverTitle', 'coverSubtitle', 'dedication', 'defaultSignOff'] as const;

/** Imported notebook settings: cover and defaults only. The lock and reading position are never imported. */
export function sanitizeImportedNotebookMeta(raw: unknown, options: { keepCoverMedia?: boolean } = {}): DiaryNotebookMeta | undefined {
  if (!isObject(raw)) return undefined;
  const meta: DiaryNotebookMeta = {};
  for (const key of META_TEXT_FIELDS) if (typeof raw[key] === 'string' && raw[key].trim()) meta[key] = raw[key];
  if (isDiaryThemeId(raw.coverTheme)) meta.coverTheme = raw.coverTheme;
  if (isDiaryThemeId(raw.defaultTheme)) meta.defaultTheme = raw.defaultTheme;
  if (isDiaryFontPreset(raw.defaultFont)) meta.defaultFont = raw.defaultFont;
  if (options.keepCoverMedia && typeof raw.coverMediaId === 'string' && raw.coverMediaId) meta.coverMediaId = raw.coverMediaId;
  return Object.keys(meta).length ? meta : undefined;
}

export function createDiaryEntryId(existingIds: Iterable<string>, now = Date.now()): string {
  const taken = existingIds instanceof Set ? existingIds : new Set(existingIds);
  const base = `memory-${now}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

const duplicateKey = (entry: Pick<MemoryBubble, 'createdAt' | 'startDate' | 'title'>) => `${entry.createdAt}|${entry.startDate}|${entry.title}`;

const rekeyAsset = (mediaId: string, from: string, to: string) => (mediaId.startsWith(from) ? `${to}${mediaId.slice(from.length)}` : mediaId);

/**
 * Plans an import into `target` without writing anything: dedupes by id or by createdAt + startDate + title,
 * gives a fresh id to entries whose id another persona already owns, and remaps `chatId` to the target.
 */
export function planDiaryImport(raw: unknown, target: Chat, allChats: Chat[], options: { sourceKind?: 'zip-bundle' } = {}): DiaryImportPlan {
  const source = readDiaryImportSource(raw);
  if (options.sourceKind) source.sourceKind = options.sourceKind;
  const existing = target.memoryBubbles || [];
  const existingIds = new Set(existing.map(entry => entry.id));
  const existingById = new Map(existing.map(entry => [entry.id, entry]));
  const existingByKey = new Map(existing.map(entry => [duplicateKey(entry), entry]));
  const foreignIds = new Set<string>();
  for (const chat of allChats) if (chat.id !== target.id) for (const entry of chat.memoryBubbles || []) if (entry?.id) foreignIds.add(entry.id);
  const usedIds = new Set<string>([...existingIds, ...foreignIds]);
  const seenInFile = new Set<string>();
  const sourceChatIds = new Set<string>();
  const assetKeyMap: Record<string, string> = {};
  const existingMediaKeys = new Set<string>();
  const mediaMerges: DiaryExistingEntryMediaMerge[] = [];
  const entries: MemoryBubble[] = [];
  let duplicateCount = 0;
  let skippedCount = 0;
  let stamp = Date.now();

  for (const item of source.entries) {
    const clean = isObject(item) ? sanitizeImportedEntry(item) : null;
    if (!clean) { skippedCount += 1; continue; }
    if (typeof clean.chatId === 'string' && clean.chatId) sourceChatIds.add(clean.chatId);
    const matchedExisting = existingById.get(clean.id) || existingByKey.get(duplicateKey(clean));
    if (matchedExisting || seenInFile.has(clean.id)) {
      duplicateCount += 1;
      if (matchedExisting && !seenInFile.has(clean.id) && source.sourceKind === 'zip-bundle') {
        seenInFile.add(clean.id);
        const existingPhotoById = new Map((matchedExisting.photoMoments || []).map(moment => [moment.id, moment]));
        const existingPinById = new Map((matchedExisting.audioPins || []).map(pin => [pin.id, pin]));
        const addPhotos: DiaryPhotoMoment[] = [];
        const addPins: DiaryAudioPin[] = [];
        let addNarration: DiaryNarrationMeta | undefined;

        for (const moment of clean.photoMoments || []) {
          const own = existingPhotoById.get(moment.id);
          if (own) {
            if (moment.mediaId !== own.mediaId) assetKeyMap[moment.mediaId] = own.mediaId;
            existingMediaKeys.add(own.mediaId);
          } else {
            const nextKey = diaryPhotoKey(matchedExisting.id, moment.id);
            if (moment.mediaId !== nextKey) assetKeyMap[moment.mediaId] = nextKey;
            existingMediaKeys.add(nextKey);
            addPhotos.push({ ...moment, mediaId: nextKey });
          }
        }
        for (const pin of clean.audioPins || []) {
          const own = existingPinById.get(pin.id);
          if (own) {
            if (pin.mediaId !== own.mediaId) assetKeyMap[pin.mediaId] = own.mediaId;
            existingMediaKeys.add(own.mediaId);
          } else {
            const nextKey = diaryAudioKey(matchedExisting.id, pin.id);
            if (pin.mediaId !== nextKey) assetKeyMap[pin.mediaId] = nextKey;
            existingMediaKeys.add(nextKey);
            addPins.push({ ...pin, mediaId: nextKey });
          }
        }
        if (clean.narration) {
          if (matchedExisting.narration) {
            if (clean.narration.mediaId !== matchedExisting.narration.mediaId) {
              assetKeyMap[clean.narration.mediaId] = matchedExisting.narration.mediaId;
            }
            existingMediaKeys.add(matchedExisting.narration.mediaId);
          } else {
            const nextKey = diaryNarrationKey(matchedExisting.id);
            if (clean.narration.mediaId !== nextKey) assetKeyMap[clean.narration.mediaId] = nextKey;
            existingMediaKeys.add(nextKey);
            addNarration = { ...clean.narration, mediaId: nextKey };
          }
        }
        if (addPhotos.length || addPins.length || addNarration) {
          mediaMerges.push({
            entryId: matchedExisting.id,
            ...(addPhotos.length ? { photoMoments: addPhotos } : {}),
            ...(addPins.length ? { audioPins: addPins } : {}),
            ...(addNarration ? { narration: addNarration } : {}),
          });
        }
      }
      continue;
    }
    seenInFile.add(clean.id);
    let entry: MemoryBubble = { ...clean, chatId: target.id };
    const originalId = entry.id;
    if (usedIds.has(entry.id)) {
      entry = { ...entry, id: createDiaryEntryId(usedIds, stamp++) };
    }
    const targetId = entry.id;
    const remapAsset = (mediaId: string, oldPrefix: string, newPrefix: string, fallbackKey: string): string => {
      if (targetId !== originalId && mediaId.startsWith(oldPrefix)) {
        const next = rekeyAsset(mediaId, oldPrefix, newPrefix);
        if (next !== mediaId) assetKeyMap[mediaId] = next;
        return next;
      }
      if (newPrefix.endsWith('-') ? mediaId.startsWith(newPrefix) : mediaId === newPrefix) return mediaId;
      // Guard against imported manifests referencing another persona's cover or entry media key.
      assetKeyMap[mediaId] = fallbackKey;
      return fallbackKey;
    };
    if (entry.photoMoments || entry.audioPins || entry.narration) {
      const oldNarrationKey = `diary-narration-${originalId}`;
      const newNarrationKey = `diary-narration-${targetId}`;
      entry = {
        ...entry,
        ...(entry.photoMoments ? { photoMoments: entry.photoMoments.map(moment => ({ ...moment, mediaId: remapAsset(moment.mediaId, `diary-photo-${originalId}-`, `diary-photo-${targetId}-`, diaryPhotoKey(targetId, moment.id)) })) } : {}),
        ...(entry.audioPins ? { audioPins: entry.audioPins.map(pin => ({ ...pin, mediaId: remapAsset(pin.mediaId, `diary-audio-${originalId}-`, `diary-audio-${targetId}-`, diaryAudioKey(targetId, pin.id)) })) } : {}),
        ...(entry.narration ? { narration: { ...entry.narration, mediaId: remapAsset(entry.narration.mediaId, oldNarrationKey, newNarrationKey, newNarrationKey) } } : {}),
      };
    }
    usedIds.add(entry.id);
    entries.push(entry);
  }

  const notebookMeta = sanitizeImportedNotebookMeta(source.notebookMeta, { keepCoverMedia: source.sourceKind === 'zip-bundle' });
  // A bundled cover photo is stored under the target notebook's own cover key.
  if (notebookMeta?.coverMediaId) {
    const coverKey = diaryCoverKey(target.id);
    if (notebookMeta.coverMediaId !== coverKey) assetKeyMap[notebookMeta.coverMediaId] = coverKey;
    notebookMeta.coverMediaId = coverKey;
    if (source.sourceKind === 'zip-bundle' && target.diaryNotebookMeta?.coverMediaId) {
      existingMediaKeys.add(target.diaryNotebookMeta.coverMediaId);
    }
  }

  return {
    entries,
    newCount: entries.length,
    duplicateCount,
    skippedCount,
    photoCount: entries.reduce((sum, entry) => sum + (entry.photoMoments?.length || 0), 0),
    audioPinCount: entries.reduce((sum, entry) => sum + (entry.audioPins?.length || 0), 0),
    narrationCount: entries.filter(entry => entry.narration).length,
    notebookMeta,
    sourceKind: source.sourceKind,
    assetKeyMap,
    existingMediaKeys: Array.from(existingMediaKeys),
    mediaMerges,
    personaName: source.personaName,
    sourceChatIds: Array.from(sourceChatIds),
  };
}

/** Fills only the cover fields the notebook does not have yet. */
export function fillEmptyNotebookMeta(current: DiaryNotebookMeta | undefined, incoming: DiaryNotebookMeta | undefined): DiaryNotebookMeta | undefined {
  if (!incoming) return current;
  const next: DiaryNotebookMeta = { ...(current || {}) };
  let changed = false;
  const keys: Array<keyof DiaryNotebookMeta> = ['coverTitle', 'coverSubtitle', 'dedication', 'coverTheme', 'coverMediaId', 'defaultTheme', 'defaultFont', 'defaultSignOff'];
  for (const key of keys) {
    const own = next[key];
    if ((own === undefined || own === '') && incoming[key] !== undefined) {
      (next as Record<string, unknown>)[key] = incoming[key];
      changed = true;
    }
  }
  return changed ? next : current;
}

/** Appends the planned entries, merges missing media metadata onto existing entries, and fills empty cover fields. */
export function applyDiaryImport(chat: Chat, plan: DiaryImportPlan, allowedAssetKeys?: Set<string>): Chat {
  const existing = chat.memoryBubbles || [];
  const ids = new Set(existing.map(entry => entry.id));
  const keys = new Set(existing.map(duplicateKey));
  const additions = plan.entries
    .filter(entry => !ids.has(entry.id) && !keys.has(duplicateKey(entry)))
    .map(entry => ({ ...entry, chatId: chat.id }));

  const mergeById = new Map((plan.mediaMerges || []).map(merge => [merge.entryId, merge]));
  let mergedAny = false;
  const allowKey = (mediaId: string) => !allowedAssetKeys || allowedAssetKeys.has(mediaId);
  const updatedExisting = mergeById.size
    ? existing.map(entry => {
        const merge = mergeById.get(entry.id);
        if (!merge) return entry;
        let next = entry;
        if (merge.photoMoments?.length) {
          const ownPhotoIds = new Set((entry.photoMoments || []).map(m => m.id));
          const add = merge.photoMoments.filter(m => !ownPhotoIds.has(m.id) && allowKey(m.mediaId));
          if (add.length) {
            next = { ...next, photoMoments: [...(next.photoMoments || []), ...add] };
            mergedAny = true;
          }
        }
        if (merge.audioPins?.length) {
          const ownPinIds = new Set((entry.audioPins || []).map(p => p.id));
          const add = merge.audioPins.filter(p => !ownPinIds.has(p.id) && allowKey(p.mediaId));
          if (add.length) {
            next = { ...next, audioPins: [...(next.audioPins || []), ...add] };
            mergedAny = true;
          }
        }
        if (merge.narration && !entry.narration && allowKey(merge.narration.mediaId)) {
          next = { ...next, narration: merge.narration };
          mergedAny = true;
        }
        return next;
      })
    : existing;

  const meta = fillEmptyNotebookMeta(chat.diaryNotebookMeta, plan.notebookMeta);
  if (!additions.length && !mergedAny && meta === chat.diaryNotebookMeta) return chat;
  return {
    ...chat,
    memoryBubbles: [...updatedExisting, ...additions],
    ...(meta !== chat.diaryNotebookMeta ? { diaryNotebookMeta: meta } : {}),
  };
}

/** Which notebook an import should default to (D13): the opener, a matching chat id, a matching name, else the first. */
export function pickDiaryImportTarget(notebooks: Chat[], plan: Pick<DiaryImportPlan, 'sourceChatIds' | 'personaName'>, preferredChatId?: string): Chat | undefined {
  return notebooks.find(chat => chat.id === preferredChatId)
    || notebooks.find(chat => plan.sourceChatIds.includes(chat.id))
    || (plan.personaName ? notebooks.find(chat => chat.name === plan.personaName) : undefined)
    || notebooks[0];
}

// ---------------------------------------------------------------------------
// AI diary generation (composer)
// ---------------------------------------------------------------------------

/** Mirrors ChatWindow's DateMemoryModal mapping so the composer sends the same history shape. */
export function toDiaryGenerationHistory(messages: Message[]) {
  return messages.map(m => {
    let text = m.text || '';
    const hasVoice = Boolean(m.voiceAttachment || m.voiceMediaId || (m.attachment?.type === 'audio'));
    const hasVideo = Boolean(m.attachment?.type === 'video');
    const hasImage = Boolean(m.image || m.mediaId || (m.attachment?.type === 'image'));
    const isSticker = Boolean(m.isSticker);
    const isGif = Boolean(m.isGif || m.attachment?.isGif);

    if (m.call) {
      const outcomeLabel = m.call.outcome === 'failed'
        ? `failed${m.call.failureReason ? `: ${m.call.failureReason}` : ''}`
        : m.call.outcome === 'cancelled'
          ? 'cancelled'
          : `${Math.round(m.call.duration || 0)}s`;
      const callBody = m.call.summary
        ? m.call.summary
        : m.call.transcript?.length
          ? m.call.transcript.slice(0, 40).map(t => `${t.speaker === 'me' ? 'User' : (m.senderName || 'Persona')}: ${t.text}`).join(' / ')
          : '';
      text = `[VOICE CALL RECORD (${outcomeLabel})]: ${callBody || '(no transcript saved)'}`;
    } else if (hasVoice) {
      const durationStr = m.voiceDuration ? `${Math.floor(m.voiceDuration / 60)}:${String(Math.floor(m.voiceDuration % 60)).padStart(2, '0')}` : '';
      text = `[Voice Note${durationStr ? ` (${durationStr})` : ''}]: "${text || '(spoken audio message)'}"`;
    } else if (hasVideo) {
      text = `[Shared Video${m.attachment?.name ? `: "${m.attachment.name}"` : ''}${text ? ` - "${text}"` : ''}]`;
    } else if (hasImage) {
      text = text ? `[Shared Photo: "${text}"]` : `[Shared Photo${m.attachment?.name ? `: "${m.attachment.name}"` : ''}]`;
    } else if (isSticker) {
      text = `[Sent Sticker: "${m.attachment?.name || 'Sticker'}"]`;
    } else if (isGif) {
      text = `[Sent GIF animation: "${m.attachment?.name || 'GIF'}"]`;
    } else if (m.attachment?.type === 'document') {
      text = `[Shared Document: "${m.attachment.name}"]`;
    }

    return {
      text,
      sender: m.sender,
      senderName: m.senderName,
      date: m.date || getMessageDateKey(m),
      timestamp: m.timestamp,
      isEvent: m.isEvent,
      eventTitle: m.eventTitle,
    };
  });
}

export const getMessagesInDiaryRange = (chat: Pick<Chat, 'messages'>, startDate: string, endDate: string) =>
  (chat.messages || []).filter(message => isDateInRange(getMessageDateKey(message), startDate, endDate));

/** The local date of the persona's most recent dated message, if any. */
export function getLatestMessageDateKey(chat: Pick<Chat, 'messages'>): string | null {
  for (let i = (chat.messages || []).length - 1; i >= 0; i -= 1) {
    const key = chat.messages[i]?.date;
    if (isDiaryDateKey(key)) return key;
  }
  return null;
}

/** Same default titles as the chat's date-memory dialog, so classification keeps working. */
export function getDefaultDiaryTitle(name: string, startDate: string, endDate: string): string {
  if (startDate === endDate) return `${name}'s Diary - ${formatDateRangeLabel(startDate, endDate)}`;
  const span = Math.abs(getDaysBetween(startDate, endDate)) + 1;
  if (span >= 6 && span <= 8) return `${name}'s Weekly Chronicle - ${formatDateRangeLabel(startDate, endDate)}`;
  return `${name}'s Recollection of Events - ${formatDateRangeLabel(startDate, endDate)}`;
}

const DIARY_FAILURE_PREFIXES = [
  'Built-in Cloud (Vertex AI) is locked',
  'API Key not configured',
  'Unable to connect to the built-in Vertex AI server',
  'Unable to generate diary entry',
  'Diary generation was cancelled.',
  'Vertex AI server encountered an error',
  "I couldn't find the words for this journal reflection",
  'Vertex AI Diary generation failed',
  'Vertex AI diary request timed out',
  'Vertex AI diary server returned non-JSON',
  'Invalid origin',
  'Method Not Allowed',
  'Payload too large',
  'Invalid request body',
];

/** getGeminiDiaryEntry returns failures as plain strings; they must never be saved as diary prose. */
export function isDiaryGenerationFailure(text: string | null | undefined): boolean {
  const value = str(text).trim();
  if (!value) return true;
  return DIARY_FAILURE_PREFIXES.some(prefix => value.startsWith(prefix)) || isRawErrorMessage(value);
}

// ---------------------------------------------------------------------------
// Device reading preferences (localStorage `wassap_diary_prefs`) and theme resolution
// ---------------------------------------------------------------------------

export const DIARY_PREFS_KEY = 'wassap_diary_prefs';

export interface DiaryPrefs {
  defaultTheme?: DiaryStationeryThemeId;
  defaultFont?: DiaryFontPreset;
  textSize?: DiaryTextSize;
  readTitleAndDate?: boolean;
  autoTurnPages?: boolean;
  playbackRate?: number;
  brokenSeals?: string[];
}

export function readDiaryPrefs(): DiaryPrefs {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = JSON.parse(localStorage.getItem(DIARY_PREFS_KEY) || '{}');
    if (!isObject(raw)) return {};
    const prefs: DiaryPrefs = {};
    if (isDiaryThemeId(raw.defaultTheme)) prefs.defaultTheme = raw.defaultTheme;
    if (isDiaryFontPreset(raw.defaultFont)) prefs.defaultFont = raw.defaultFont;
    if (raw.textSize === 'S' || raw.textSize === 'M' || raw.textSize === 'L') prefs.textSize = raw.textSize;
    if (typeof raw.readTitleAndDate === 'boolean') prefs.readTitleAndDate = raw.readTitleAndDate;
    if (typeof raw.autoTurnPages === 'boolean') prefs.autoTurnPages = raw.autoTurnPages;
    if (Number.isFinite(raw.playbackRate)) prefs.playbackRate = raw.playbackRate;
    if (Array.isArray(raw.brokenSeals)) prefs.brokenSeals = raw.brokenSeals.filter((id: unknown) => typeof id === 'string');
    return prefs;
  } catch {
    return {};
  }
}

export function writeDiaryPrefs(patch: Partial<DiaryPrefs>): DiaryPrefs {
  const next = { ...readDiaryPrefs(), ...patch };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DIARY_PREFS_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: preferences simply stay in memory for this session.
  }
  return next;
}

/** Entry override -> notebook default -> device default (Shelf settings) -> Warm Cream Parchment. */
export function resolveEntryTheme(entry: Pick<MemoryBubble, 'themeId'> | null | undefined, meta: DiaryNotebookMeta | undefined, prefs: DiaryPrefs): DiaryStationeryThemeId {
  if (isDiaryThemeId(entry?.themeId)) return entry!.themeId!;
  if (isDiaryThemeId(meta?.defaultTheme)) return meta!.defaultTheme!;
  if (isDiaryThemeId(prefs.defaultTheme)) return prefs.defaultTheme!;
  return DIARY_DEFAULT_THEME;
}

export function resolveEntryFont(entry: Pick<MemoryBubble, 'fontPreset'> | null | undefined, meta: DiaryNotebookMeta | undefined, prefs: DiaryPrefs): DiaryFontPreset {
  if (isDiaryFontPreset(entry?.fontPreset)) return entry!.fontPreset!;
  if (isDiaryFontPreset(meta?.defaultFont)) return meta!.defaultFont!;
  if (isDiaryFontPreset(prefs.defaultFont)) return prefs.defaultFont!;
  return DIARY_DEFAULT_FONT;
}

const COVER_CLOTHS: DiaryStationeryThemeId[] = ['cream-parchment', 'rainy-dusk', 'ruled-ledger', 'pressed-floral', 'kraft-scrapbook', 'midnight-gold'];

/** The cover cloth: the chosen cover theme, else a stable per-persona pick so a shelf of new notebooks is not one colour. */
export function resolveCoverTheme(chat: Pick<Chat, 'id' | 'diaryNotebookMeta'>): DiaryStationeryThemeId {
  if (isDiaryThemeId(chat.diaryNotebookMeta?.coverTheme)) return chat.diaryNotebookMeta!.coverTheme!;
  let hash = 0;
  for (const ch of str(chat.id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return COVER_CLOTHS[hash % COVER_CLOTHS.length];
}

// ---------------------------------------------------------------------------
// Slice 4B: time capsules, session state, On This Day, the notebook lock and moment helpers
// ---------------------------------------------------------------------------

/** `YYYY-MM-DD` shifted by whole local days. */
export function shiftDiaryDateKey(dateKey: string, days: number): string {
  const { year, month, day } = dateParts(dateKey);
  const date = new Date(year, month, day + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** "Dec 31, 2026" (the envelope's postmark style). */
export function formatCapsuleDate(dateKey: string | undefined): string {
  if (!isDiaryDateKey(dateKey)) return '';
  const { year, month, day } = dateParts(dateKey);
  return `${MONTHS_SHORT[month]} ${day}, ${year}`;
}

export interface DiaryCapsuleState {
  isCapsule: boolean;
  /** Before the unlock day and not opened early in this tab. */
  sealed: boolean;
  /** On or after the unlock day, waiting for its seal to be broken. */
  ready: boolean;
  open: boolean;
  /** While true the letter stays out of the page, search, snippets and On This Day. */
  bodyHidden: boolean;
  daysLeft: number;
  unlockLabel: string;
  countdownLabel: string;
}

/** D15. `peeked` = opened early for this tab session; `broken` = the seal was broken on this device. */
export function getCapsuleState(
  entry: Pick<MemoryBubble, 'unlockAt'>,
  todayKey: string,
  flags: { peeked?: boolean; broken?: boolean } = {},
): DiaryCapsuleState {
  const unlockAt = entry.unlockAt;
  if (!isDiaryDateKey(unlockAt)) {
    return { isCapsule: false, sealed: false, ready: false, open: true, bodyHidden: false, daysLeft: 0, unlockLabel: '', countdownLabel: '' };
  }
  const before = todayKey < unlockAt;
  const unlockLabel = formatCapsuleDate(unlockAt);
  const daysLeft = before ? Math.max(1, getDaysBetween(todayKey, unlockAt)) : 0;
  // A seal broken earlier only counts once the day has come (a capsule re-dated into the future seals again).
  const open = before ? Boolean(flags.peeked) : Boolean(flags.broken || flags.peeked);
  return {
    isCapsule: true,
    sealed: before && !open,
    ready: !before && !open,
    open,
    bodyHidden: !open,
    daysLeft,
    unlockLabel,
    countdownLabel: before ? `Unlocks in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} — ${unlockLabel}` : `Ready to open — ${unlockLabel}`,
  };
}

// Per-tab session state: notebooks unlocked with their PIN (D14) and capsules opened early (D15). Never stored.
const unlockedNotebooks = new Set<string>();
const peekedCapsules = new Set<string>();
const sessionListeners = new Set<() => void>();
let sessionVersion = 0;
let hiddenSince: number | null = null;
let watchingVisibility = false;
export const DIARY_RELOCK_AFTER_HIDDEN_MS = 10 * 60 * 1000;

const emitSession = () => {
  sessionVersion += 1;
  for (const listener of Array.from(sessionListeners)) listener();
};

function watchVisibility() {
  if (watchingVisibility || typeof document === 'undefined') return;
  watchingVisibility = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenSince = Date.now(); return; }
    const away = hiddenSince === null ? 0 : Date.now() - hiddenSince;
    hiddenSince = null;
    if (away > DIARY_RELOCK_AFTER_HIDDEN_MS && unlockedNotebooks.size) {
      unlockedNotebooks.clear();
      emitSession();
    }
  });
}

export const hasNotebookLock = (chat: Pick<Chat, 'diaryNotebookMeta'> | null | undefined): boolean => {
  const lock = chat?.diaryNotebookMeta?.lock;
  return Boolean(lock?.enabled && lock.saltHex && lock.hashHex);
};
export const isNotebookLocked = (chat: Pick<Chat, 'id' | 'diaryNotebookMeta'> | null | undefined): boolean =>
  Boolean(chat && hasNotebookLock(chat) && !unlockedNotebooks.has(chat.id));
export function unlockNotebookSession(chatId: string) {
  watchVisibility();
  if (unlockedNotebooks.has(chatId)) return;
  unlockedNotebooks.add(chatId);
  emitSession();
}
export function lockNotebookSession(chatId: string) {
  if (unlockedNotebooks.delete(chatId)) emitSession();
}
/** Also notifies about capsules opened early, so readers re-render on either change. */
export function subscribeNotebookLocks(listener: () => void): () => void {
  watchVisibility();
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}
export const getNotebookLockVersion = () => sessionVersion;
export const isCapsulePeeked = (entryId: string) => peekedCapsules.has(entryId);
export function peekCapsule(entryId: string) {
  if (peekedCapsules.has(entryId)) return;
  peekedCapsules.add(entryId);
  emitSession();
}

/** Capsule state with this tab's early openings and this device's broken seals applied. */
export const resolveCapsuleState = (entry: MemoryBubble, todayKey: string, prefs: Pick<DiaryPrefs, 'brokenSeals'>): DiaryCapsuleState =>
  getCapsuleState(entry, todayKey, { peeked: isCapsulePeeked(entry.id), broken: Boolean(prefs.brokenSeals?.includes(entry.id)) });
export const isDiaryBodyHidden = (entry: MemoryBubble, todayKey: string, prefs: Pick<DiaryPrefs, 'brokenSeals'>) =>
  resolveCapsuleState(entry, todayKey, prefs).bodyHidden;

export interface DiaryOnThisDayMemory {
  chatId: string;
  entry: MemoryBubble;
  dateKey: string;
  monthsAgo: number;
  label: string;
}

/**
 * D16: entries whose start or end date falls on today's day-of-month in an earlier month or year.
 * Skips today, future dates, hidden capsules and locked notebooks. Newest first, at most `limit`.
 */
export function findOnThisDayMemories(
  chats: Chat[],
  todayKey: string,
  isLocked: (chat: Chat) => boolean = isNotebookLocked,
  options: { isBodyHidden?: (entry: MemoryBubble) => boolean; limit?: number } = {},
): DiaryOnThisDayMemory[] {
  if (!isDiaryDateKey(todayKey)) return [];
  const today = dateParts(todayKey);
  const found: DiaryOnThisDayMemory[] = [];
  for (const chat of getPersonaNotebooks(chats)) {
    if (isLocked(chat)) continue;
    for (const entry of chat.memoryBubbles || []) {
      if (!entry) continue;
      const hidden = options.isBodyHidden ? options.isBodyHidden(entry) : isDiaryCapsuleSealed(entry, todayKey);
      if (hidden) continue;
      const dateKey = [entry.endDate, entry.startDate].find(key => isDiaryDateKey(key) && key < todayKey && dateParts(key).day === today.day);
      if (!dateKey) continue;
      const parts = dateParts(dateKey);
      const monthsAgo = (today.year - parts.year) * 12 + (today.month - parts.month);
      if (monthsAgo < 1) continue;
      const years = monthsAgo / 12;
      const label = monthsAgo % 12 === 0
        ? `${years} ${years === 1 ? 'year' : 'years'} ago today`
        : `${monthsAgo} ${monthsAgo === 1 ? 'month' : 'months'} ago today`;
      found.push({ chatId: chat.id, entry, dateKey, monthsAgo, label });
    }
  }
  return found
    .sort((a, b) => a.monthsAgo - b.monthsAgo || compareDiaryEntries(b.entry, a.entry))
    .slice(0, options.limit ?? 3);
}

// D14: a PIN is a privacy curtain inside this app, not encryption. Only a salted PBKDF2 hash is stored.
export const DIARY_LOCK_PBKDF2_ITERATIONS = 150000;
export type DiaryNotebookLock = NonNullable<DiaryNotebookMeta['lock']>;

export const isValidDiaryPin = (pin: string) => /^\d{4,8}$/.test(pin);

const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const hexToBytes = (hex: string) => new Uint8Array((hex.match(/[0-9a-f]{2}/gi) || []).map(pair => parseInt(pair, 16)));

async function derivePinHash(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Secure PIN hashing is not available in this browser.');
  const key = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: DIARY_LOCK_PBKDF2_ITERATIONS }, key, 256);
  return new Uint8Array(bits);
}

export async function createDiaryLock(pin: string, hint?: string): Promise<DiaryNotebookLock> {
  if (!isValidDiaryPin(pin)) throw new Error('A notebook PIN is 4 to 8 digits.');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt);
  const cleanHint = hint?.trim().slice(0, 80);
  return { enabled: true, saltHex: bytesToHex(salt), hashHex: bytesToHex(hash), ...(cleanHint ? { hint: cleanHint } : {}), updatedAt: new Date().toISOString() };
}

/** Constant-time comparison of the derived hash. */
export async function verifyDiaryPin(pin: string, lock: DiaryNotebookMeta['lock'] | undefined): Promise<boolean> {
  if (!lock?.saltHex || !lock.hashHex || !isValidDiaryPin(pin)) return false;
  const expected = hexToBytes(lock.hashHex);
  const actual = await derivePinHash(pin, hexToBytes(lock.saltHex));
  if (!expected.length || expected.length !== actual.length) return false;
  let difference = 0;
  for (let i = 0; i < actual.length; i += 1) difference |= actual[i] ^ expected[i];
  return difference === 0;
}

export interface DiaryVoiceClipSource {
  messageId: string;
  mediaId?: string;
  inlineSrc?: string;
  senderName: string;
  timestamp: string;
  date?: string;
  durationSec?: number;
  text?: string;
}

const AUDIO_DATA_URL = /^data:audio\//i;

/** D12: the persona chat's voice notes and audio files (chatMedia excludes audio on purpose), newest first. */
export function collectChatVoiceClips(chat: Pick<Chat, 'name' | 'messages'>): DiaryVoiceClipSource[] {
  const clips: DiaryVoiceClipSource[] = [];
  for (const message of chat.messages || []) {
    if (!message || message.isDeleted) continue;
    const audioAttachment = message.attachment?.type === 'audio' ? message.attachment : undefined;
    const inlineSrc = [message.voiceAttachment?.data, audioAttachment?.data, message.attachment?.data, message.image]
      .find((value): value is string => typeof value === 'string' && AUDIO_DATA_URL.test(value));
    const mediaId = message.voiceMediaId || message.voiceAttachment?.mediaId || audioAttachment?.mediaId || (audioAttachment ? message.mediaId : undefined);
    if (!mediaId && !inlineSrc) continue;
    clips.push({
      messageId: message.id,
      mediaId,
      inlineSrc,
      senderName: message.sender === 'me' ? 'You' : (message.senderName || chat.name),
      timestamp: message.timestamp,
      date: message.date || getMessageDateKey(message),
      durationSec: message.voiceDuration || message.voiceAttachment?.duration || audioAttachment?.duration,
      text: message.text,
    });
  }
  return clips.reverse();
}

/** D8: a moment's paragraph anchor, clamped when the prose shrinks (undefined = gallery / end of entry). */
export function clampPlacement(afterParagraph: number | undefined, paragraphCount: number): number | undefined {
  if (typeof afterParagraph !== 'number' || !Number.isFinite(afterParagraph)) return undefined;
  return Math.min(Math.max(0, Math.round(afterParagraph)), Math.max(0, paragraphCount));
}

/** Short ASCII ids for moments, pins and highlights (they also become zip file names). */
export const createDiaryAssetId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// ---------------------------------------------------------------------------
// Voice Book narration hash (slice 4C, D30)
// ---------------------------------------------------------------------------

/** FNV-1a 32-bit hex of a string (UTF-16 code units). */
export function hashDiaryText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The prose a narration speaks: paragraphs without markdown markers or emoji, whitespace collapsed. */
export function normalizeDiaryProseForHash(summary: string | undefined): string {
  return splitDiaryParagraphs(summary)
    .map(paragraph => collapseWhitespace(stripEmojis(stripDiaryMarkdown(paragraph).replace(/\*+/g, ''))))
    .filter(Boolean)
    .join('\n\n');
}

/** Edits that change no spoken words (an emoji, an asterisk, spacing) keep the same hash. */
export const computeDiaryTextHash = (summary: string | undefined) => hashDiaryText(normalizeDiaryProseForHash(summary));

/** True when the prose was edited after its Voice Book was recorded (the old audio stays playable). */
export const isNarrationOutOfSync = (entry: Pick<MemoryBubble, 'narration' | 'summary'>): boolean =>
  Boolean(entry.narration) && entry.narration!.sourceTextHash !== computeDiaryTextHash(entry.summary);
