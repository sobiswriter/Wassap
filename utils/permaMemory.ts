import type {
  MemoryBubble,
  Message,
  PermaMemoryCategory,
  PermaMemoryItem,
  PermaMemoryRecurrence,
  SessionMemoryState
} from '../types';
import {
  formatDateRangeLabel,
  getDaysBetween,
  getLocalDateKey,
  normalizeDateKey,
  parseDateKey
} from './dates';

const MAX_PERMA_MEMORIES = 28;
export const PASSIVE_SYNC_COOLDOWN_MS = 18 * 60 * 60 * 1000;
const DATE_ISO_PATTERN = /\b(\d{4}-\d{2}-\d{2})\b/;
const MONTH_DAY_PATTERN =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i;

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export const PERMA_CATEGORIES: Array<{
  id: PermaMemoryCategory;
  label: string;
  shortLabel: string;
}> = [
  { id: 'date', label: 'Dates & Events', shortLabel: 'Date' },
  { id: 'promise', label: 'Promises & Plans', shortLabel: 'Promise' },
  { id: 'fact', label: 'Facts & Habits', shortLabel: 'Fact' },
  { id: 'preference', label: 'Preferences', shortLabel: 'Preference' },
  { id: 'milestone', label: 'Milestones', shortLabel: 'Milestone' },
];

export interface ResolvedPermaCountdown {
  targetDate: string;
  diffDays: number;
  badgeLabel: string;
  promptPhrase: string;
  isUrgent: boolean;
  isRecentPast: boolean;
}

export function normalizePermaMemoryText(text: string): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

export function normalizePermaMemoryKey(text: string, eventDate?: string): string {
  const normText = normalizePermaMemoryText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const cleanDate = eventDate ? normalizeDateKey(eventDate, '') : '';
  return cleanDate ? `${normText}::${cleanDate}` : normText;
}

function getDaysInMonth(year: number, monthZeroIdx: number): number {
  return new Date(year, monthZeroIdx + 1, 0).getDate();
}

/**
 * Resolves a human-readable countdown relative to `todayDate` (`YYYY-MM-DD`),
 * rolling yearly and monthly recurring dates naturally across calendar boundaries
 * while preserving a brief -1..0 day follow-up window right after an occasion passes.
 */
export function resolvePermaDateCountdown(
  eventDate?: string,
  recurrence: PermaMemoryRecurrence = 'none',
  todayDate = getLocalDateKey()
): ResolvedPermaCountdown | null {
  if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate.trim())) {
    return null;
  }
  const cleanToday = normalizeDateKey(todayDate, getLocalDateKey());
  const todayObj = parseDateKey(cleanToday);
  const srcObj = parseDateKey(eventDate.trim());
  if (Number.isNaN(todayObj.getTime()) || Number.isNaN(srcObj.getTime())) {
    return null;
  }

  let effectiveDate = eventDate.trim();
  const baseMonth = srcObj.getMonth();
  const baseDay = srcObj.getDate();

  if (recurrence === 'yearly') {
    const ty = todayObj.getFullYear();
    const candidates = [ty - 1, ty, ty + 1].map((yr) => {
      const clampedDay = Math.min(baseDay, getDaysInMonth(yr, baseMonth));
      return getLocalDateKey(new Date(yr, baseMonth, clampedDay));
    });
    // Prefer a recent occurrence within the last 3 days (yesterday follow-up!), else earliest upcoming
    let chosen = candidates.find((d) => getDaysBetween(cleanToday, d) >= -2) || candidates[candidates.length - 1];
    // If today already passed >2 days past this year's date, pick next year
    if (getDaysBetween(cleanToday, chosen) < -2) {
      chosen = candidates[candidates.length - 1];
    }
    effectiveDate = chosen;
  } else if (recurrence === 'monthly') {
    const ty = todayObj.getFullYear();
    const tm = todayObj.getMonth();
    const candidates = [tm - 1, tm, tm + 1].map((offsetMonth) => {
      const d = new Date(ty, offsetMonth, 1);
      const clampedDay = Math.min(baseDay, getDaysInMonth(d.getFullYear(), d.getMonth()));
      return getLocalDateKey(new Date(d.getFullYear(), d.getMonth(), clampedDay));
    });
    effectiveDate = candidates.find((d) => getDaysBetween(cleanToday, d) >= -1) || candidates[candidates.length - 1];
  }

  const diffDays = getDaysBetween(cleanToday, effectiveDate);
  const dateObj = parseDateKey(effectiveDate);
  const prettyMonthDay = dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const weekdayShort = dateObj.toLocaleDateString('en-US', { weekday: 'short' });

  let badgeLabel = prettyMonthDay;
  let promptPhrase = `on ${prettyMonthDay}`;
  let isUrgent = false;
  let isRecentPast = false;

  if (diffDays === 0) {
    badgeLabel = 'Today';
    promptPhrase = `TODAY (${prettyMonthDay})`;
    isUrgent = true;
  } else if (diffDays === 1) {
    badgeLabel = 'Tomorrow';
    promptPhrase = `TOMORROW (${prettyMonthDay}, ${weekdayShort})`;
    isUrgent = true;
  } else if (diffDays >= 2 && diffDays <= 7) {
    badgeLabel = `In ${diffDays}d`;
    promptPhrase = `in ${diffDays} days (${weekdayShort}, ${prettyMonthDay})`;
    isUrgent = true;
  } else if (diffDays > 7 && diffDays <= 30) {
    badgeLabel = `In ${diffDays}d`;
    promptPhrase = `in ${diffDays} days (${prettyMonthDay})`;
  } else if (diffDays > 30) {
    badgeLabel = recurrence === 'yearly' ? `Yearly · ${prettyMonthDay}` : prettyMonthDay;
    promptPhrase = recurrence === 'yearly' ? `every year on ${prettyMonthDay}` : `on ${prettyMonthDay}`;
  } else if (diffDays === -1) {
    badgeLabel = 'Yesterday';
    promptPhrase = `YESTERDAY (${prettyMonthDay} — ask warmly how it went)`;
    isUrgent = true;
    isRecentPast = true;
  } else if (diffDays >= -7 && diffDays < -1) {
    badgeLabel = `${Math.abs(diffDays)}d ago`;
    promptPhrase = `${Math.abs(diffDays)} days ago (${prettyMonthDay})`;
    isRecentPast = true;
  } else {
    badgeLabel = effectiveDate.slice(0, 4) === cleanToday.slice(0, 4) ? prettyMonthDay : effectiveDate;
    promptPhrase = `from ${prettyMonthDay}`;
  }

  return {
    targetDate: effectiveDate,
    diffDays,
    badgeLabel,
    promptPhrase,
    isUrgent,
    isRecentPast,
  };
}

export interface PermaMemoryCandidate {
  text: string;
  category?: PermaMemoryCategory | string;
  eventDate?: string | null;
  recurrence?: PermaMemoryRecurrence | string;
  source?: PermaMemoryItem['source'];
  sourceMessageId?: string;
  pinned?: boolean;
}

const VALID_CATEGORIES = new Set<PermaMemoryCategory>([
  'date', 'promise', 'fact', 'preference', 'milestone'
]);

const VALID_RECURRENCES = new Set<PermaMemoryRecurrence>([
  'none', 'yearly', 'monthly'
]);

export function sanitizePermaCategory(value?: string): PermaMemoryCategory {
  if (value && VALID_CATEGORIES.has(value as PermaMemoryCategory)) {
    return value as PermaMemoryCategory;
  }
  return 'fact';
}

export function sanitizePermaRecurrence(value?: string): PermaMemoryRecurrence {
  if (value && VALID_RECURRENCES.has(value as PermaMemoryRecurrence)) {
    return value as PermaMemoryRecurrence;
  }
  return 'none';
}

function isTokenOverlapDuplicate(a: string, b: string): boolean {
  const tokA = new Set(a.split(/\s+/).filter(w => w.length > 2));
  const tokB = new Set(b.split(/\s+/).filter(w => w.length > 2));
  if (tokA.size < 3 || tokB.size < 3) return false;
  let overlap = 0;
  for (const w of tokA) {
    if (tokB.has(w)) overlap++;
  }
  const ratio = overlap / Math.min(tokA.size, tokB.size);
  return ratio >= 0.8;
}

/**
 * Merges incoming AI-extracted or user-saved PermaMemory candidates into the persona's permanent
 * archive cleanly without duplicates and without resurrecting explicitly dismissed items.
 */
export function mergePermaMemories(
  existing: PermaMemoryItem[] | undefined,
  candidates: PermaMemoryCandidate[],
  options: {
    dismissedKeys?: string[];
    defaultSource?: PermaMemoryItem['source'];
  } = {}
): PermaMemoryItem[] {
  const list = Array.isArray(existing) ? existing.map(item => ({ ...item })) : [];
  const dismissed = new Set((options.dismissedKeys || []).map(k => k.trim()).filter(Boolean));
  const nowIso = new Date().toISOString();

  for (const cand of candidates) {
    const cleanText = normalizePermaMemoryText(cand?.text || '').slice(0, 180);
    if (cleanText.length < 4) continue;

    const cleanDate =
      typeof cand.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cand.eventDate.trim())
        ? cand.eventDate.trim()
        : undefined;
    const category = sanitizePermaCategory(cand.category);
    const recurrence = sanitizePermaRecurrence(cand.recurrence);
    const key = normalizePermaMemoryKey(cleanText, cleanDate);
    const textOnlyKey = normalizePermaMemoryKey(cleanText);

    if (dismissed.has(key) || dismissed.has(textOnlyKey)) {
      continue;
    }

    const matchIdx = list.findIndex((item) => {
      const itemKey = normalizePermaMemoryKey(item.text, item.eventDate);
      const itemTextOnlyKey = normalizePermaMemoryKey(item.text);
      if (itemKey === key || itemTextOnlyKey === textOnlyKey) return true;
      if (cleanDate && item.eventDate === cleanDate && isTokenOverlapDuplicate(itemTextOnlyKey, textOnlyKey)) {
        return true;
      }
      return isTokenOverlapDuplicate(itemTextOnlyKey, textOnlyKey);
    });

    if (matchIdx >= 0) {
      const cur = list[matchIdx];
      // Do not degrade manual/pinned memories with looser auto wording
      if (cur.source === 'manual' || cur.source === 'pin') {
        if (cleanDate && !cur.eventDate) {
          list[matchIdx] = { ...cur, eventDate: cleanDate, updatedAt: nowIso };
        }
        continue;
      }
      const nextSource =
        cand.source === 'pin' || cand.source === 'manual'
          ? cand.source
          : cur.source;
      list[matchIdx] = {
        ...cur,
        source: nextSource,
        sourceMessageId: cand.sourceMessageId || cur.sourceMessageId,
        text: cleanText.length >= cur.text.length ? cleanText : cur.text,
        category: cleanDate && cur.category === 'fact' ? 'date' : cur.category,
        eventDate: cleanDate || cur.eventDate,
        recurrence: recurrence !== 'none' ? recurrence : cur.recurrence,
        pinned: cur.pinned || cand.pinned,
        updatedAt: nowIso,
      };
    } else {
      list.unshift({
        id: `perma-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: cleanText,
        category: cleanDate && category === 'fact' ? 'date' : category,
        eventDate: cleanDate,
        recurrence: recurrence !== 'none' ? recurrence : undefined,
        source: cand.source || options.defaultSource || 'auto-acute',
        sourceMessageId: cand.sourceMessageId,
        pinned: Boolean(cand.pinned),
        createdAt: nowIso,
      });
    }
  }

  return list.slice(0, MAX_PERMA_MEMORIES);
}

/**
 * Formats always-active permanent facts, preferences, promises, and human date countdowns
 * for injection into regular persona prompts. Returns undefined when empty.
 */
export function buildPermaMemoryContextBlock(
  items: PermaMemoryItem[] | undefined,
  todayDate: string,
  enabled = true
): string | undefined {
  if (!enabled || !Array.isArray(items) || items.length === 0) return undefined;
  const cleanToday = normalizeDateKey(todayDate, getLocalDateKey());

  const scored = items.map((item) => {
    const countdown = resolvePermaDateCountdown(item.eventDate, item.recurrence || 'none', cleanToday);
    let score = item.pinned ? 60 : 20;
    if (item.category === 'promise') score += 12;
    if (countdown) {
      if (countdown.diffDays === 0 || countdown.diffDays === 1 || countdown.diffDays === -1) {
        score += 120;
      } else if (countdown.diffDays > 1 && countdown.diffDays <= 14) {
        score += 90 - countdown.diffDays * 2;
      } else if (countdown.diffDays >= -7 && countdown.diffDays < -1) {
        score += 35;
      } else if (item.recurrence === 'yearly') {
        score += 25;
      }
    }
    return { item, countdown, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const chosen = scored.slice(0, 18);
  if (chosen.length === 0) return undefined;

  const urgentLines: string[] = [];
  const coreLines: string[] = [];

  for (const { item, countdown } of chosen) {
    if (countdown && countdown.isUrgent) {
      urgentLines.push(`- ${item.text} [${countdown.promptPhrase}]`);
    } else if (countdown) {
      coreLines.push(`- [${item.category.toUpperCase()} · ${countdown.promptPhrase}] ${item.text}`);
    } else {
      coreLines.push(`- [${item.category.toUpperCase()}] ${item.text}`);
    }
  }

  const lines: string[] = [`[PERMANENT HUMAN MEMORY & LIFE AWARENESS]`];
  if (urgentLines.length > 0) {
    lines.push(`UPCOMING / RIGHT-NOW OCCASIONS (Notice naturally like someone who truly cares):`);
    lines.push(...urgentLines);
  }
  if (coreLines.length > 0) {
    lines.push(`LONG-TERM REMEMBERED FACTS, PREFERENCES & PROMISES:`);
    lines.push(...coreLines);
  }
  lines.push(
    `HUMAN RECALL RULE: These are real long-term things you personally remember about your bond. Weave them naturally into conversation when timely or relevant (especially urgent dates like today/tomorrow or yesterday's follow-up), WITHOUT ever sounding like a robotic calendar notification ("Reminder: ...") or revealing memory storage.`
  );
  return lines.join('\n');
}

/**
 * Searches both Diary Memory Bubbles AND Perma-Memory items when @rem is explicitly invoked.
 */
export function buildCombinedRemRecallBlock(
  queryText: string,
  memories: MemoryBubble[] | undefined,
  permaMemories: PermaMemoryItem[] | undefined,
  todayDate: string
): string {
  const diaryList = memories || [];
  const permaList = permaMemories || [];

  if (diaryList.length === 0 && permaList.length === 0) {
    return `[MEMORY RECALL]
The user specifically invoked memory recall (@rem) asking to remember past shared moments, but this chat has no saved diary or permanent memories yet.
Acknowledge this naturally and warmly in-character (e.g. "Wait, I don't think we have that written down in our memories yet! Tell me about it" or similar warm response). Do not sound robotic, and do not mention "database" or "@rem".`;
  }

  const rawQuery = queryText.replace(/[@\\\/]rem\b/gi, '').trim().toLowerCase();
  const STOP_WORDS = new Set([
    'do', 'you', 'remember', 'rem', 'what', 'we', 'when', 'did', 'the', 'a', 'an',
    'in', 'on', 'at', 'about', 'our', 'my', 'your', 'me', 'us', 'that', 'this', 'day',
    'time', 'incident', 'incidents', 'happen', 'happened', 'talked', 'tell', 'talk', 'of'
  ]);
  const queryTokens = rawQuery
    .split(/[^a-z0-9_-]+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scoreItem = (title: string, body: string, dateHint = '') => {
    if (queryTokens.length === 0) return 0;
    const tLow = title.toLowerCase();
    const bLow = body.toLowerCase();
    const dLow = dateHint.toLowerCase();
    let score = 0;
    for (const tok of queryTokens) {
      if (tLow.includes(tok)) score += 5;
      if (dLow.includes(tok)) score += 4;
      if (bLow.includes(tok)) score += 2;
    }
    if (rawQuery.length > 3 && (tLow.includes(rawQuery) || bLow.includes(rawQuery))) {
      score += 10;
    }
    return score;
  };

  const rankedDiary = queryTokens.length > 0
    ? diaryList
        .map(m => ({ m, score: scoreItem(m.title || '', m.summary || '', `${m.startDate} ${m.endDate}`) }))
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(x => x.m)
    : [];
  const selectedDiary = (rankedDiary.length > 0 ? rankedDiary : diaryList).slice(-4);

  const rankedPerma = queryTokens.length > 0
    ? permaList
        .map(p => ({ p, score: scoreItem(p.category, p.text, p.eventDate || '') }))
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(x => x.p)
    : [];
  const selectedPerma = (rankedPerma.length > 0 ? rankedPerma : permaList).slice(0, 8);

  const diaryText = selectedDiary.map((memory, idx) => [
    `[DIARY ENTRY #${idx + 1}: "${memory.title}"]`,
    `Date(s): ${formatDateRangeLabel(memory.startDate, memory.endDate)}`,
    `Persona's Diary Reflection: ${memory.summary}`
  ].join('\n')).join('\n\n');

  const permaText = selectedPerma.map((item) => {
    const cd = resolvePermaDateCountdown(item.eventDate, item.recurrence || 'none', todayDate);
    return `- [${item.category.toUpperCase()}${cd ? ` · ${cd.promptPhrase}` : ''}] ${item.text}`;
  }).join('\n');

  const sections: string[] = [
    `[MEMORY RECALL]`,
    `The user specifically invoked memory recall (@rem) asking to remember past shared incidents, promises, or moments.`,
    `You MUST actively remember and reflect naturally upon the matching memories below without mentioning "database", "@rem", or "system".`,
  ];
  if (permaText) {
    sections.push(`SAVED PERMANENT MEMORIES & DATES:\n${permaText}`);
  }
  if (diaryText) {
    sections.push(`SAVED RELEVANT DIARY ENTRIES:\n${diaryText}`);
  }
  return sections.join('\n\n');
}

/**
 * Generates a prefilled PermaMemory draft when the user long-presses "Remember forever" on a message.
 */
export function inferPermaDraftFromMessage(
  message: Pick<Message, 'text' | 'sender' | 'date'>,
  todayDate = getLocalDateKey()
): {
  text: string;
  category: PermaMemoryCategory;
  eventDate: string;
  recurrence: PermaMemoryRecurrence;
} {
  const clean = normalizePermaMemoryText(message.text || '');
  const lower = clean.toLowerCase();

  let eventDate = '';
  const isoMatch = clean.match(DATE_ISO_PATTERN);
  if (isoMatch) {
    eventDate = isoMatch[1];
  } else {
    const mdMatch = clean.match(MONTH_DAY_PATTERN);
    if (mdMatch) {
      const mIdx = MONTH_MAP[mdMatch[1].toLowerCase()];
      const dayNum = Number(mdMatch[2]);
      const baseYear = mdMatch[3] ? Number(mdMatch[3]) : parseDateKey(todayDate).getFullYear();
      if (mIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
        const clamped = Math.min(dayNum, getDaysInMonth(baseYear, mIdx));
        eventDate = getLocalDateKey(new Date(baseYear, mIdx, clamped));
      }
    } else if (/\btomorrow\b/i.test(lower)) {
      const d = parseDateKey(todayDate);
      d.setDate(d.getDate() + 1);
      eventDate = getLocalDateKey(d);
    }
  }

  let recurrence: PermaMemoryRecurrence = 'none';
  if (/\b(birthday|anniversary|bday|born on|every year|yearly)\b/i.test(lower)) {
    recurrence = 'yearly';
  } else if (/\b(every month|monthly)\b/i.test(lower)) {
    recurrence = 'monthly';
  }

  let category: PermaMemoryCategory = 'fact';
  if (/\b(birthday|bday|anniversary|wedding)\b/i.test(lower)) {
    category = /\b(anniversary|wedding)\b/i.test(lower) ? 'milestone' : 'date';
  } else if (/\b(promise|swear|don'?t forget|remember to|we'?ll|we will|next time|plan to|deal)\b/i.test(lower)) {
    category = 'promise';
  } else if (/\b(exam|interview|flight|appointment|concert|deadline|tomorrow|every year|graduat|engaged|promoted)\b/i.test(lower) || Boolean(eventDate)) {
    category = /\b(graduat|first time|engaged|promoted|moved)\b/i.test(lower) ? 'milestone' : 'date';
  } else if (/\b(favorite|favourite|love|hate|allergic|allergy|prefer|can'?t eat|obsessed with)\b/i.test(lower)) {
    category = 'preference';
  }

  return {
    text: clean.slice(0, 180),
    category,
    eventDate,
    recurrence,
  };
}

/**
 * Formats ONLY Active Memory snapshots (Today + Frozen Yesterday, NEVER raw chat logs)
 * so the Passive Relationship Engine extracts habits, personal info, life info, preferences,
 * dates, and promises strictly from structured Active Memory.
 */
export function buildPassiveSourceDigest(
  memory: SessionMemoryState | undefined,
  todayDate: string
): string {
  if (!memory) return '';
  const parts: string[] = [];
  if (memory.pendingPassiveActiveDoc?.trim()) {
    parts.push(`=== ARCHIVED ACTIVE MEMORY (${memory.pendingPassiveSourceDate || 'recent'}) ===`);
    parts.push(memory.pendingPassiveActiveDoc.trim());
  }
  if (memory.yesterdayDate || memory.yesterdayActiveDoc || memory.yesterdaySummary) {
    parts.push(`=== YESTERDAY ACTIVE RECAP (${memory.yesterdayDate || 'recent'}) ===`);
    if (memory.yesterdayActiveDoc?.trim()) {
      parts.push(memory.yesterdayActiveDoc.trim());
    } else if (memory.yesterdaySummary?.trim()) {
      parts.push(memory.yesterdaySummary.trim());
    }
    if (memory.yesterdayPendingPlans && memory.yesterdayPendingPlans.length > 0) {
      parts.push(`Pending Plans: ${memory.yesterdayPendingPlans.join(' | ')}`);
    }
  }
  const hasTodayContent = Boolean(
    memory.activeMemoryDoc?.trim() ||
    memory.todayTimeline.length > 0 ||
    memory.currentLocation?.trim()
  );
  if (hasTodayContent) {
    parts.push(`=== TODAY ACTIVE MEMORY (${memory.todayDate || todayDate}) ===`);
    if (memory.activeMemoryDoc?.trim()) {
      parts.push(memory.activeMemoryDoc.trim());
    } else {
      if (memory.currentLocation || memory.currentCompany) {
        parts.push(`Scene: ${memory.currentLocation || 'Unknown'} | ${memory.currentCompany || 'Unknown'}`);
      }
      if (memory.todayTimeline.length > 0) {
        parts.push(`Events: ${memory.todayTimeline.join(' -> ')}`);
      }
    }
  }
  return parts.join('\n').trim();
}

export function shouldRunPassiveConsolidation(args: {
  mode?: 'auto' | 'local';
  memory?: SessionMemoryState;
  todayDate: string;
  lastPassiveSyncAt?: string;
  forceFromYesterdayFreeze?: boolean;
  nowMs?: number;
}): boolean {
  const { mode = 'auto', memory, todayDate, forceFromYesterdayFreeze = false } = args;
  if (mode !== 'auto' || !memory) return false;
  const digest = buildPassiveSourceDigest(memory, todayDate);
  if (digest.length < 36) return false;

  // Run automatically ONLY once per rollover / Yesterday Freeze (or pending skipped-day archive),
  // rather than on mid-day timed cycles.
  if (forceFromYesterdayFreeze) {
    return true;
  }

  return Boolean(memory.pendingPassiveActiveDoc?.trim() || memory.pendingPassiveSourceDate);
}

export function buildPassiveConsolidationPrompt(args: {
  personaName: string;
  companionName: string;
  todayDate: string;
  activeDigest: string;
  existingPermaMemories?: PermaMemoryItem[];
  dismissedPermaKeys?: string[];
}): string {
  const { personaName, companionName, todayDate, activeDigest, existingPermaMemories = [], dismissedPermaKeys = [] } = args;
  const existingLines = existingPermaMemories.slice(0, MAX_PERMA_MEMORIES).map(item =>
    `- id=${item.id} [${item.category}${item.eventDate ? ` · ${item.eventDate}` : ''}${item.pinned ? ' · PINNED' : ''}]: ${item.text}`
  ).join('\n');
  const dismissedBlock = dismissedPermaKeys.length > 0
    ? `\nDO NOT RE-ADD USER-DELETED TOPICS: ${dismissedPermaKeys.slice(0, 15).join(', ')}`
    : '';

  return `You are the Passive Relationship Memory Curator for "${personaName}" & "${companionName}" (Today: ${todayDate}).
Read ONLY the structured Active Memory Notes below (never raw chat transcripts) and maintain a lean, crisp, deeply human long-term relationship archive (max ${MAX_PERMA_MEMORIES} facts total — NEVER bloat!).

STRUCTURED ACTIVE MEMORY INPUT:
${activeDigest}

EXISTING PASSIVE RELATIONSHIP PROFILE (${existingPermaMemories.length}/${MAX_PERMA_MEMORIES}):
${existingLines || '(Empty profile yet)'}
${dismissedBlock}

WHAT TO CAPTURE OR UPDATE (PERMANENT, TIME-INDEPENDENT FACTS ONLY):
- Identity traits & core personality (values, insecurities, coping style, introversion/extroversion, love languages, deep quirks)
- Origins & life background (hometown, roots, family members/pets, education/career field, languages spoken, lasting life direction)
- Enduring interests, tastes & sensitivities (long-term hobbies, favorite music/artists/films/books/foods, lifelong dislikes, health/allergies)
- Permanent recurring annual dates & major life milestones ONLY (birthdays, anniversaries, graduation, moving cities — use "recurrence": "yearly" for birthdays/anniversaries resolved cleanly from ${todayDate})

STRICT DURABILITY & ANTI-BLOAT GATE:
1. SIX-MONTH TEST: Before adding ANY item, ask: "Will this still genuinely define ${companionName} or this bond 6+ months from now?" If NO — or if you are uncertain whether it was just a casual one-off remark — DO NOT add it.
2. NEVER STORE TIME-GATED OR SHORT-TERM CHATTER: Reject classes, upcoming exams/tests/interviews/flights/appointments, daily routines/errands ("call mom at 8 PM", "lab report at 11 AM"), single hangouts/trips, dinner plans, or passing moods — short-term plans belong strictly inside 2-day Active Memory, never here.
3. Keep every accepted note ultra-short (under 115 chars) and crisp.
4. When an existing entry evolves or gains a permanent date/specificity, put it in "updates" referencing its exact "id" instead of duplicating in "additions".
5. When an unpinned, non-manual temporary item from the past has clearly expired or is time-gated clutter, list its "id" in "removals" to keep the archive lean.
6. Category guide: "fact" = origins, background, identity traits & health; "preference" = enduring interests, tastes, dislikes & allergies; "date" = birthdays & recurring annual dates; "promise" = lasting relationship vows/long-term commitments only; "milestone" = major permanent life events.

Return STRICT valid JSON only, no markdown fences:
{"additions":[{"text":"...","category":"fact|preference|date|promise|milestone","eventDate":"YYYY-MM-DD|null","recurrence":"none|yearly|monthly"}],"updates":[{"id":"...","text":"...","eventDate":"YYYY-MM-DD|null","recurrence":"none|yearly|monthly"}],"removals":["..."]}`;
}

export function curatePassiveMemoryResult(
  existing: PermaMemoryItem[] | undefined,
  rawJsonText: string,
  options: {
    dismissedKeys?: string[];
    defaultSource?: PermaMemoryItem['source'];
    todayDate?: string;
  } = {}
): PermaMemoryItem[] {
  const trimmed = (rawJsonText || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        parsed = JSON.parse(match[0]);
      } catch {}
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return Array.isArray(existing) ? existing.slice(0, MAX_PERMA_MEMORIES) : [];
  }

  let list: PermaMemoryItem[] = Array.isArray(existing) ? existing.map(item => ({ ...item })) : [];
  const nowIso = new Date().toISOString();

  // 1. Removals (only remove auto/unpinned items — never auto-delete user-pinned or manual/pin entries)
  if (Array.isArray(parsed.removals) && parsed.removals.length > 0) {
    const removeSet = new Set(parsed.removals.filter((x: unknown): x is string => typeof x === 'string'));
    list = list.filter(item => {
      if (!removeSet.has(item.id)) return true;
      if (item.pinned || item.source === 'manual' || item.source === 'pin') return true;
      return false;
    });
  }

  // 2. Targeted updates by ID (upgrade wording or add date without duplication)
  if (Array.isArray(parsed.updates)) {
    for (const upd of parsed.updates) {
      if (!upd || typeof upd !== 'object' || typeof upd.id !== 'string' || typeof upd.text !== 'string') continue;
      const idx = list.findIndex(item => item.id === upd.id);
      if (idx === -1) continue;
      const cur = list[idx];
      const cleanText = normalizePermaMemoryText(upd.text).slice(0, 140);
      if (cleanText.length < 4) continue;
      const cleanDate =
        typeof upd.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(upd.eventDate.trim())
          ? upd.eventDate.trim()
          : cur.eventDate;
      const nextRecurrence = typeof upd.recurrence === 'string' ? sanitizePermaRecurrence(upd.recurrence) : cur.recurrence;
      if (cur.source === 'manual' || cur.source === 'pin') {
        if (cleanDate && !cur.eventDate) {
          list[idx] = { ...cur, eventDate: cleanDate, updatedAt: nowIso };
        }
        continue;
      }
      list[idx] = {
        ...cur,
        text: cleanText,
        eventDate: cleanDate,
        recurrence: nextRecurrence !== 'none' ? nextRecurrence : cur.recurrence,
        updatedAt: nowIso,
      };
    }
  }

  // 3. Additions (supports both curated "additions" and fallback "permaMemories")
  const rawAdditions = Array.isArray(parsed.additions)
    ? parsed.additions
    : Array.isArray(parsed.permaMemories)
      ? parsed.permaMemories
      : [];
  const candidates: PermaMemoryCandidate[] = [];
  for (const raw of rawAdditions) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') continue;
    const text = normalizePermaMemoryText(raw.text).slice(0, 140);
    if (text.length < 4) continue;
    const rawDate = typeof raw.eventDate === 'string' ? raw.eventDate.trim() : '';
    const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
    candidates.push({
      text,
      category: sanitizePermaCategory(typeof raw.category === 'string' ? raw.category : undefined),
      eventDate,
      recurrence: sanitizePermaRecurrence(typeof raw.recurrence === 'string' ? raw.recurrence : undefined),
      source: options.defaultSource || 'auto-rollover',
    });
  }

  const merged = mergePermaMemories(list, candidates, {
    dismissedKeys: options.dismissedKeys,
    defaultSource: options.defaultSource || 'auto-rollover',
  });

  if (merged.length <= MAX_PERMA_MEMORIES) {
    return merged;
  }

  // Anti-bloat trim: preserve pinned & user-created entries first, then urgent dated items, then newest
  const today = options.todayDate || getLocalDateKey();
  const ranked = [...merged].sort((a, b) => {
    const aPin = a.pinned || a.source === 'manual' || a.source === 'pin' ? 1 : 0;
    const bPin = b.pinned || b.source === 'manual' || b.source === 'pin' ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    const aUrg = resolvePermaDateCountdown(a.eventDate, a.recurrence || 'none', today)?.isUrgent ? 1 : 0;
    const bUrg = resolvePermaDateCountdown(b.eventDate, b.recurrence || 'none', today)?.isUrgent ? 1 : 0;
    if (aUrg !== bUrg) return bUrg - aUrg;
    return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
  });
  return ranked.slice(0, MAX_PERMA_MEMORIES);
}
