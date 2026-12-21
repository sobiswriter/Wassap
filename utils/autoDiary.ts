import type { AppSettings, Chat, MemoryBubble, Message } from '../types';
import { formatDateRangeLabel, getLocalDateKey, normalizeDateKey, parseDateKey } from './dates';
import { classifyDiaryEntry, isDiaryDateKey } from './diary';

export const DEFAULT_AUTO_DIARY_MIN_MESSAGES = 80;
export const DEFAULT_AUTO_RECOLLECTION_MIN_MESSAGES = 300;
export const MAX_AUTO_DIARY_ATTEMPTS = 2;

export interface AutoDiaryTask {
  key: string;
  kind: 'diary' | 'recollection';
  startDate: string;
  endDate: string;
  messageCount: number;
  messages: Message[];
}

export function resolveAutoDiaryThresholds(settings?: AppSettings): {
  enabled: boolean;
  dailyMin: number;
  recollectionMin: number;
} {
  const enabled = settings?.autoDiaryEnabled !== false;
  const rawDaily = Number(settings?.autoDiaryMinMessages);
  const rawRecollection = Number(settings?.autoRecollectionMinMessages);
  const dailyMin = Number.isFinite(rawDaily)
    ? Math.max(20, Math.min(500, Math.round(rawDaily)))
    : DEFAULT_AUTO_DIARY_MIN_MESSAGES;
  const recollectionMin = Number.isFinite(rawRecollection)
    ? Math.max(60, Math.min(2000, Math.round(rawRecollection)))
    : DEFAULT_AUTO_RECOLLECTION_MIN_MESSAGES;
  return { enabled, dailyMin, recollectionMin };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const base = parseDateKey(dateKey);
  base.setDate(base.getDate() + deltaDays);
  return getLocalDateKey(base);
}

/**
 * Returns real, non-deleted, non-event chat messages whose local date key falls inside [startDate, endDate].
 */
export function filterRealMessagesInDateRange(
  messages: Message[] | undefined,
  startDate: string,
  endDate: string,
): Message[] {
  if (!Array.isArray(messages) || !isDiaryDateKey(startDate) || !isDiaryDateKey(endDate)) return [];
  const from = startDate <= endDate ? startDate : endDate;
  const to = startDate <= endDate ? endDate : startDate;
  return messages.filter(msg => {
    if (!msg || msg.isDeleted || msg.isEvent) return false;
    if (msg.sender !== 'me' && msg.sender !== 'other') return false;
    if (!msg.date) return false;
    const key = normalizeDateKey(msg.date, '');
    return isDiaryDateKey(key) && key >= from && key <= to;
  });
}

export function hasDiaryEntryForDate(bubbles: MemoryBubble[] | undefined, dateKey: string): boolean {
  if (!Array.isArray(bubbles) || !isDiaryDateKey(dateKey)) return false;
  return bubbles.some(bubble => {
    if (!bubble) return false;
    const type = classifyDiaryEntry(bubble);
    if (type !== 'diary' && type !== 'chronicle') return false;
    return isDiaryDateKey(bubble.startDate) && isDiaryDateKey(bubble.endDate)
      && bubble.startDate <= dateKey && bubble.endDate >= dateKey;
  });
}

export function hasRecollectionForRange(
  bubbles: MemoryBubble[] | undefined,
  startDate: string,
  endDate: string,
): boolean {
  if (!Array.isArray(bubbles) || !isDiaryDateKey(startDate) || !isDiaryDateKey(endDate)) return false;
  const from = startDate <= endDate ? startDate : endDate;
  const to = startDate <= endDate ? endDate : startDate;
  return bubbles.some(bubble => {
    if (!bubble || classifyDiaryEntry(bubble) !== 'recollection') return false;
    return isDiaryDateKey(bubble.startDate) && isDiaryDateKey(bubble.endDate)
      && bubble.startDate <= from && bubble.endDate >= to;
  });
}

/**
 * Computes pending automatic diaries (for each of the last 2 completed days with >= dailyMin messages)
 * and an automatic 2-day recollection (when combined messages >= recollectionMin).
 * Never replaces existing manual diaries: both can coexist, while matching dates/ranges are skipped to avoid duplicates.
 */
export function planAutoDiaryTasks(
  chat: Pick<Chat, 'isGroup' | 'memoryEnabled' | 'messages' | 'memoryBubbles' | 'autoDiaryAttemptedKeys'>,
  todayDate: string,
  settings?: AppSettings,
): AutoDiaryTask[] {
  const { enabled, dailyMin, recollectionMin } = resolveAutoDiaryThresholds(settings);
  if (!enabled || chat.isGroup || chat.memoryEnabled === false || !isDiaryDateKey(todayDate)) return [];

  const attempts = chat.autoDiaryAttemptedKeys || {};
  const bubbles = chat.memoryBubbles || [];
  const yesterday = addDaysToDateKey(todayDate, -1);
  const dayBefore = addDaysToDateKey(todayDate, -2);
  const tasks: AutoDiaryTask[] = [];

  for (const dayKey of [dayBefore, yesterday]) {
    const taskKey = `diary:${dayKey}`;
    if ((attempts[taskKey] || 0) >= MAX_AUTO_DIARY_ATTEMPTS) continue;
    if (hasDiaryEntryForDate(bubbles, dayKey)) continue;
    const msgs = filterRealMessagesInDateRange(chat.messages, dayKey, dayKey);
    if (msgs.length >= dailyMin) {
      tasks.push({
        key: taskKey,
        kind: 'diary',
        startDate: dayKey,
        endDate: dayKey,
        messageCount: msgs.length,
        messages: msgs,
      });
    }
  }

  const recollectionKey = `recollection:${dayBefore}..${yesterday}`;
  if ((attempts[recollectionKey] || 0) < MAX_AUTO_DIARY_ATTEMPTS && !hasRecollectionForRange(bubbles, dayBefore, yesterday)) {
    const twoDayMsgs = filterRealMessagesInDateRange(chat.messages, dayBefore, yesterday);
    if (twoDayMsgs.length >= recollectionMin) {
      tasks.push({
        key: recollectionKey,
        kind: 'recollection',
        startDate: dayBefore,
        endDate: yesterday,
        messageCount: twoDayMsgs.length,
        messages: twoDayMsgs,
      });
    }
  }

  return tasks;
}

export function recordAutoDiaryAttempt(
  existing: Record<string, number> | undefined,
  taskKey: string,
  todayDate: string,
): Record<string, number> {
  const cutoff = addDaysToDateKey(todayDate, -7);
  const next: Record<string, number> = {};
  for (const [k, count] of Object.entries(existing || {})) {
    const dateMatch = k.match(/(\d{4}-\d{2}-\d{2})$/);
    if (dateMatch && dateMatch[1] < cutoff) continue;
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
      next[k] = count;
    }
  }
  next[taskKey] = (next[taskKey] || 0) + 1;
  return next;
}

export function buildAutoDiaryEntryTitle(
  personaName: string,
  kind: 'diary' | 'recollection',
  startDate: string,
  endDate: string,
): string {
  const rangeLabel = formatDateRangeLabel(startDate, endDate);
  if (kind === 'recollection') {
    return `${personaName} - Recollection of Events (${rangeLabel})`;
  }
  return `${personaName} - ${rangeLabel}`;
}

export function formatAutoDiaryToast(personaName: string, created: Array<Pick<MemoryBubble, 'entryType'>>): string {
  const diaries = created.filter(item => item.entryType !== 'recollection').length;
  const recollections = created.filter(item => item.entryType === 'recollection').length;
  if (diaries && recollections) {
    return `${personaName} wrote ${diaries} ${diaries === 1 ? 'diary' : 'diaries'} & a 2-day recollection`;
  }
  if (recollections) {
    return `${personaName} wrote a 2-day recollection`;
  }
  return diaries === 1
    ? `${personaName} wrote an automatic diary entry`
    : `${personaName} wrote ${diaries} automatic diary entries`;
}

export function getAutoDiaryDuplicateNotice(
  bubbles: MemoryBubble[] | undefined,
  startDate: string,
  endDate: string,
): string | null {
  if (!isDiaryDateKey(startDate) || !isDiaryDateKey(endDate)) return null;
  const from = startDate <= endDate ? startDate : endDate;
  const to = startDate <= endDate ? endDate : startDate;
  if (from === to) {
    return hasDiaryEntryForDate(bubbles, from)
      ? 'A diary entry already exists for this day — saving will add another entry.'
      : null;
  }
  if (hasRecollectionForRange(bubbles, from, to)) {
    return 'A recollection already covers these dates — saving will add another entry.';
  }
  return null;
}
