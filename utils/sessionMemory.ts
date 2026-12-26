import type { Chat, Message, PendingLocationTransition, PermaMemoryItem, SessionMemoryState } from '../types';
import { getDaysBetween, getLocalDateKey, normalizeDateKey, parseDateKey } from './dates';
import {
  sanitizePermaCategory,
  sanitizePermaRecurrence,
  type PermaMemoryCandidate,
} from './permaMemory';

export const ACTIVE_MAX_EVENT_TILES = 25;
const MAX_TIMELINE_STEPS = ACTIVE_MAX_EVENT_TILES;
export const ACTIVE_SYNC_MIN_MESSAGES = 20;
export const ACTIVE_SYNC_COOLDOWN_MS = 3 * 60 * 1000;
const MAX_ACTIVE_DOC_CHARS = 4800;
const TRANSITION_VERDICT_TURNS = 3;
const SCENE_SHIFT_CUE_PATTERN = /\b(went|going|go to|headed|heading|arrived|reached|came|coming|left|leaving|staying|stay|meet|met|meeting|sitting|walked|walking|drove|driving|cafe|coffee|college|university|school|class|campus|library|gym|apartment|flat|house|home|room|kitchen|bedroom|living\s+room|balcony|rooftop|hostel|dorm|office|mall|park|restaurant|market|store|supermarket|shop|theater|cinema|movie|hospital|clinic|beach|station|airport|club|bar|party|studio|dinner|lunch|breakfast|bed|sleep|sleeping|wake|woke|study|studying|cook|cooking|eat|eating|watch|watching|play|playing|work|working|chill|chilling|hang\s+out|hanging\s+out|stopped\s+by|picked\s+up|alone|with you|with me|beside|next to|together|outside|indoors|train|bus|car|uber|cab)\b/i;
const PERMA_CUE_PATTERN = /\b(birthday|bday|anniversary|exam|test|interview|flight|appointment|wedding|concert|deadline|promise|swear|remember\s+this|don'?t\s+forget|always\s+remember|favorite|favourite|allergic|allergy|born\s+on|tomorrow|next\s+(?:week|month|year|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|on\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|202\d-\d{2}-\d{2})\b/i;
const TRIVIAL_GREETING_PATTERN = /^(?:h+e+y+|h+i+|h+e+l+o+|y+o+|o+k+a*y*|l+o+l+|h+a+h+a+|h+m+|n+i+c+e+|c+o+o+l+|y+e+a+h*|y+e+p+|n+o+p+e*|n+a+h+|g+[mn]+|bye+|gn|gm|kk+|w+d+y+d+)[!.?\s]*$/i;

const PLACE_BOUNDARY = String.raw`(?=\s+(?:now|right\s+now|today|tonight|already|earlier|tomorrow|to\s+\w|for\s+\w|with\s+\w|because|since|while|before|after|until|and\s|but\s|so\s|waiting|studying|working|having|grabbing|eating|drinking)\b|[.,!?\n;:]|$)`;
const PROPOSAL_PLACE_PATTERN = new RegExp(
  String.raw`\b(?:let(?:'?s|\s+us)\s+(?:go|head|drive|walk|move)\s+(?:back\s+)?(?:to|over\s+to)|wanna\s+(?:go|head)\s+(?:back\s+)?(?:to|over\s+to)|we\s+should\s+(?:go|head)\s+(?:back\s+)?(?:to|over\s+to)|going\s+(?:back\s+)?to|heading\s+(?:back\s+)?(?:to|over\s+to)|on\s+(?:my|our)\s+way\s+(?:back\s+)?to)\s+(?:the\s+|my\s+|his\s+|her\s+|our\s+|your\s+)?([a-zA-Z0-9][a-zA-Z0-9\s'&-]{1,32}?)${PLACE_BOUNDARY}`,
  'i'
);
const CONFIRMED_PLACE_PATTERN = new RegExp(
  String.raw`\b(?:at|inside|arrived\s+at|reached|just\s+got\s+to|got\s+to|here\s+at|back\s+at|back\s+in|walked\s+into|came\s+to|sitting\s+in|sitting\s+at|went\s+to)\s+(?:the\s+|my\s+|his\s+|her\s+|our\s+|your\s+)?([a-zA-Z0-9][a-zA-Z0-9\s'&-]{1,32}?)${PLACE_BOUNDARY}`,
  'i'
);
const REJECT_MOVE_PATTERN = /\b(stay\s+here|not\s+yet|can'?t\s+go|don'?t\s+want\s+to\s+go|let'?s\s+stay|maybe\s+later|nah\s+let'?s\s+not|staying\s+here|not\s+going)\b/i;
const CONFIRM_MOVE_PATTERN = /\b(arrived|reached|we'?re\s+here|here\s+now|made\s+it|got\s+here|stepped\s+inside|walked\s+in|unlocked\s+the\s+door)\b/i;

const IMPLICIT_PLACE_HINTS: Array<{ pattern: RegExp; place: string; weight: number }> = [
  { pattern: /\b(professor|lecturer|whiteboard|lecture\s+hall|campus|canteen|semester|classmates?)\b/i, place: 'College / Campus', weight: 2 },
  { pattern: /\b(barista|latte|espresso|cappuccino|menu|waiter|window\s+table|coffee\s+shop|cafe)\b/i, place: 'Cafe', weight: 2 },
  { pattern: /\b(librarian|bookshelves|quiet\s+section|reading\s+room|study\s+room|library)\b/i, place: 'Library', weight: 2 },
  { pattern: /\b(treadmill|dumbbells?|weights|locker\s+room|workout|gym)\b/i, place: 'Gym', weight: 2 },
  { pattern: /\b(uber|cab|taxi|traffic\s+jam|red\s+light|bus\s+stop|metro|subway|train\s+station)\b/i, place: 'In transit', weight: 1.8 },
  { pattern: /\b(kitchen|fridge|stove|couch|sofa|blanket|pillow|pajamas|stay\s+in|staying\s+in|don'?t\s+go\s+out|indoors)\b/i, place: 'Home / Indoors', weight: 1.8 },
  { pattern: /\b(office|cubicle|boss|colleagues?|desk|conference\s+room)\b/i, place: 'Office', weight: 1.8 },
  { pattern: /\b(mall|food\s+court|escalator|cinema|popcorn|movie\s+theater)\b/i, place: 'Mall / Cinema', weight: 1.8 },
];

export function createEmptySessionMemory(todayDate: string): SessionMemoryState {
  return {
    todayDate,
    currentLocation: '',
    currentCompany: '',
    todayTimeline: [],
    messagesSinceAiSync: 0,
  };
}

function compactTimelineText(text: string, maxLen = 70): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trim()}...`;
}

export function appendTimelineStep(timeline: string[], step: string): string[] {
  const clean = compactTimelineText(step);
  if (!clean) return timeline;
  const last = timeline[timeline.length - 1];
  if (last && last.toLowerCase() === clean.toLowerCase()) return timeline;
  const next = [...timeline, clean];
  return next.length > MAX_TIMELINE_STEPS ? next.slice(-MAX_TIMELINE_STEPS) : next;
}

export function buildLocalYesterdaySummary(
  timeline: string[],
  location: string,
  company: string
): string {
  const parts: string[] = [];
  if (timeline.length > 0) {
    parts.push(`Activities: ${timeline.slice(-8).join(' -> ')}.`);
  }
  const sceneBits = [
    location ? `location: ${location}` : '',
    company ? `company: ${company}` : '',
  ].filter(Boolean);
  if (sceneBits.length > 0) {
    parts.push(`Ended the day at ${sceneBits.join(', ')}.`);
  }
  return parts.join(' ').trim();
}

export interface RolloverResult {
  memory: SessionMemoryState;
  rolledOver: boolean;
  rolledOverFrom?: {
    date: string;
    timeline: string[];
    location: string;
    company: string;
    activeMemoryDoc?: string;
  };
}

const DAY_TAG_REGEX = /^\s*\[(Yesterday|Today|Day Before(?:\s+Yesterday)?)\]\s*/i;

export function stripDayTag(tile: string): string {
  return tile.replace(DAY_TAG_REGEX, '').trim();
}

export function tagTimelineTile(tile: string, tag: 'Yesterday' | 'Today'): string {
  const clean = stripDayTag(tile);
  if (!clean) return '';
  return `[${tag}] ${clean}`;
}

export function splitTimelineByDayTag(timeline: string[]): {
  yesterdayTiles: string[];
  todayTiles: string[];
  untaggedTiles: string[];
} {
  const yesterdayTiles: string[] = [];
  const todayTiles: string[] = [];
  const untaggedTiles: string[] = [];
  for (const raw of timeline || []) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const match = trimmed.match(DAY_TAG_REGEX);
    if (match && match[1].toLowerCase() === 'yesterday') yesterdayTiles.push(stripDayTag(trimmed));
    else if (match && match[1].toLowerCase() === 'today') todayTiles.push(stripDayTag(trimmed));
    else untaggedTiles.push(stripDayTag(trimmed));
  }
  return { yesterdayTiles, todayTiles, untaggedTiles };
}

function addDaysToKey(dateKey: string, deltaDays: number): string {
  const parsed = parseDateKey(dateKey);
  parsed.setDate(parsed.getDate() + deltaDays);
  return getLocalDateKey(parsed);
}

/**
 * Enforces the 3-day rolling window:
 * - Active Memory (25-tile `todayTimeline` / `activeMemoryDoc`) preserves BOTH Today and Yesterday (`activeWindowStartDate`).
 * - Frozen recap slot (`yesterday*` fields kept for backup compatibility) preserves Day Before Yesterday (Day N-2).
 * - On diff === 1: existing `[Yesterday]` tiles (now N-2) roll out into Day-Before Recap; `[Today]`/untagged tiles stay in Active as `[Yesterday]`.
 * - On diff === 2: previous day (now N-2) rolls directly into Day-Before Recap; older N-3 tiles archive to Passive backlog.
 * - On diff >= 3: un-consolidated content archives to Passive backlog; Active & Day-Before Recap clear cleanly.
 */
export function rolloverSessionMemory(
  existing: SessionMemoryState | undefined,
  todayDate: string
): RolloverResult {
  const normalizedToday = normalizeDateKey(todayDate, getLocalDateKey());
  if (!existing || !existing.todayDate) {
    return {
      memory: createEmptySessionMemory(normalizedToday),
      rolledOver: false,
    };
  }

  const normalizedPrev = normalizeDateKey(existing.todayDate, normalizedToday);
  if (normalizedPrev === normalizedToday) {
    return {
      memory: {
        ...existing,
        todayDate: normalizedToday,
        todayTimeline: Array.isArray(existing.todayTimeline) ? existing.todayTimeline : [],
      },
      rolledOver: false,
    };
  }

  const diffDays = getDaysBetween(normalizedPrev, normalizedToday);
  const prevTimeline = Array.isArray(existing.todayTimeline) && existing.todayTimeline.length > 0
    ? existing.todayTimeline
    : parseStructuredMemoryDoc(existing.activeMemoryDoc).events;
  const prevLocation = existing.currentLocation || '';
  const prevCompany = existing.currentCompany || '';
  const parsedPrevDoc = parseStructuredMemoryDoc(existing.activeMemoryDoc);
  const dayBeforeDateKey = addDaysToKey(normalizedToday, -2);
  const { yesterdayTiles: prevYesterdayTiles, todayTiles: prevTodayTiles, untaggedTiles: prevUntaggedTiles } = splitTimelineByDayTag(prevTimeline);

  if (diffDays === 1) {
    // Tiles from normalizedPrev (now Yesterday!) remain inside the 25-tile Active Memory list.
    const carriedFromPrevDay = [...prevTodayTiles, ...prevUntaggedTiles]
      .map(tile => tagTimelineTile(tile, 'Yesterday'))
      .filter(Boolean)
      .slice(-MAX_TIMELINE_STEPS);
    const carriedActiveDoc = (carriedFromPrevDay.length > 0 || prevLocation || prevCompany || parsedPrevDoc.plans.length > 0 || parsedPrevDoc.notedInfo.length > 0)
      ? formatStructuredMemoryDoc({
          location: prevLocation,
          company: prevCompany,
          vibe: '',
          events: carriedFromPrevDay,
          plans: parsedPrevDoc.plans,
          notedInfo: parsedPrevDoc.notedInfo,
        })
      : '';

    // Tiles that were already `[Yesterday]` on normalizedPrev belong to Day Before Yesterday (N-2)!
    const hasDayBeforeTiles = prevYesterdayTiles.length > 0;
    const legacyDayBeforeMatches = existing.yesterdayDate && normalizeDateKey(existing.yesterdayDate, '') === dayBeforeDateKey;
    const dayBeforeSummary = hasDayBeforeTiles
      ? buildLocalYesterdaySummary(prevYesterdayTiles, prevLocation, prevCompany)
      : legacyDayBeforeMatches
        ? existing.yesterdaySummary
        : undefined;
    const dayBeforeDoc = hasDayBeforeTiles
      ? formatStructuredMemoryDoc({
          location: prevLocation,
          company: prevCompany,
          events: prevYesterdayTiles,
          plans: parsedPrevDoc.plans,
          notedInfo: parsedPrevDoc.notedInfo,
        })
      : legacyDayBeforeMatches
        ? existing.yesterdayActiveDoc
        : undefined;
    const carryExistingDayBeforeMeta = !hasDayBeforeTiles && legacyDayBeforeMatches;
    const hasRolloverSubstance = Boolean(dayBeforeDoc?.trim() || dayBeforeSummary?.trim());

    // Preserve any un-consolidated older doc if we had an older legacy recap slot (`< dayBeforeDateKey`).
    const legacyStale = existing.yesterdayDate && normalizeDateKey(existing.yesterdayDate, '') < dayBeforeDateKey
      ? (existing.yesterdayActiveDoc?.trim() || existing.yesterdaySummary?.trim() || '')
      : '';
    const pendingPassiveActiveDoc = [existing.pendingPassiveActiveDoc?.trim(), legacyStale]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, MAX_ACTIVE_DOC_CHARS)
      .trim() || undefined;

    return {
      memory: {
        todayDate: normalizedToday,
        activeWindowStartDate: carriedFromPrevDay.length > 0 ? normalizedPrev : undefined,
        currentLocation: prevLocation,
        currentCompany: prevCompany,
        todayTimeline: carriedFromPrevDay,
        activeMemoryDoc: carriedActiveDoc,
        pendingTransition: undefined,
        yesterdayDate: (hasDayBeforeTiles || legacyDayBeforeMatches) ? dayBeforeDateKey : undefined,
        yesterdaySummary: dayBeforeSummary,
        yesterdayActiveDoc: dayBeforeDoc,
        yesterdayReviewDate: carryExistingDayBeforeMeta ? existing.yesterdayReviewDate : undefined,
        yesterdayReviewSource: carryExistingDayBeforeMeta ? existing.yesterdayReviewSource : undefined,
        yesterdayPendingPlans: carryExistingDayBeforeMeta ? existing.yesterdayPendingPlans : undefined,
        pendingPassiveActiveDoc,
        pendingPassiveSourceDate: hasRolloverSubstance
          ? dayBeforeDateKey
          : (legacyStale ? existing.yesterdayDate : existing.pendingPassiveSourceDate),
        lastProcessedMessageId: existing.lastProcessedMessageId,
        lastAiSyncedMessageId: existing.lastAiSyncedMessageId,
        messagesSinceAiSync: 0,
        lastSyncedAt: existing.lastSyncedAt,
        lastSyncSource: existing.lastSyncSource,
        userEditedAt: existing.userEditedAt,
        userEditedAfterMessageId: existing.userEditedAfterMessageId,
        userCorrectionNote: existing.userCorrectionNote,
        updatedAt: new Date().toISOString(),
      },
      rolledOver: true,
      rolledOverFrom: hasDayBeforeTiles
        ? {
            date: dayBeforeDateKey,
            timeline: prevYesterdayTiles,
            location: prevLocation,
            company: prevCompany,
            activeMemoryDoc: dayBeforeDoc,
          }
        : (legacyDayBeforeMatches && existing.yesterdayActiveDoc
            ? {
                date: dayBeforeDateKey,
                timeline: parseStructuredMemoryDoc(existing.yesterdayActiveDoc).events,
                location: prevLocation,
                company: prevCompany,
                activeMemoryDoc: existing.yesterdayActiveDoc,
              }
            : undefined),
    };
  }

  if (diffDays === 2) {
    // normalizedPrev IS Day Before Yesterday (N-2)! Roll it straight into the frozen recap slot.
    const prevOwnTiles = [...prevTodayTiles, ...prevUntaggedTiles];
    const dayBeforeSummary = buildLocalYesterdaySummary(prevOwnTiles, prevLocation, prevCompany);
    const dayBeforeDoc = existing.activeMemoryDoc?.trim() || (
      prevOwnTiles.length > 0
        ? formatStructuredMemoryDoc({
            location: prevLocation,
            company: prevCompany,
            events: prevOwnTiles,
            plans: parsedPrevDoc.plans,
            notedInfo: parsedPrevDoc.notedInfo,
          })
        : undefined
    );
    const olderMissed: string[] = [];
    if (existing.pendingPassiveActiveDoc?.trim()) olderMissed.push(existing.pendingPassiveActiveDoc.trim());
    if (existing.yesterdayActiveDoc?.trim() && existing.yesterdayReviewDate !== existing.yesterdayDate) {
      olderMissed.push(existing.yesterdayActiveDoc.trim());
    }
    if (prevYesterdayTiles.length > 0) {
      olderMissed.push(`Earlier events: ${prevYesterdayTiles.join(' -> ')}`);
    }
    const combinedPendingArchive = olderMissed.join('\n\n').slice(0, MAX_ACTIVE_DOC_CHARS).trim();
    const hasSubstance = Boolean(dayBeforeDoc?.trim() || dayBeforeSummary);

    return {
      memory: {
        todayDate: normalizedToday,
        activeWindowStartDate: undefined,
        currentLocation: prevLocation,
        currentCompany: prevCompany,
        todayTimeline: [],
        activeMemoryDoc: '',
        pendingTransition: undefined,
        yesterdayDate: normalizedPrev,
        yesterdaySummary: dayBeforeSummary || existing.yesterdaySummary,
        yesterdayActiveDoc: dayBeforeDoc,
        yesterdayReviewDate: undefined,
        yesterdayReviewSource: undefined,
        yesterdayPendingPlans: undefined,
        pendingPassiveActiveDoc: combinedPendingArchive || undefined,
        pendingPassiveSourceDate: hasSubstance ? normalizedPrev : (combinedPendingArchive ? existing.yesterdayDate : existing.pendingPassiveSourceDate),
        lastProcessedMessageId: existing.lastProcessedMessageId,
        lastAiSyncedMessageId: existing.lastAiSyncedMessageId,
        messagesSinceAiSync: 0,
        lastSyncedAt: existing.lastSyncedAt,
        lastSyncSource: existing.lastSyncSource,
        userEditedAt: existing.userEditedAt,
        userEditedAfterMessageId: existing.userEditedAfterMessageId,
        userCorrectionNote: existing.userCorrectionNote,
        updatedAt: new Date().toISOString(),
      },
      rolledOver: true,
      rolledOverFrom: {
        date: normalizedPrev,
        timeline: prevOwnTiles,
        location: prevLocation,
        company: prevCompany,
        activeMemoryDoc: dayBeforeDoc,
      },
    };
  }

  // Skipped 3+ days (diffDays > 2): archive any un-consolidated Active/Day-Before Memory so Passive Memory never skips a day.
  const missedParts: string[] = [];
  if (diffDays > 2) {
    if (existing.pendingPassiveActiveDoc?.trim()) {
      missedParts.push(existing.pendingPassiveActiveDoc.trim());
    }
    if (existing.yesterdayActiveDoc?.trim() && existing.yesterdayReviewDate !== existing.yesterdayDate) {
      missedParts.push(existing.yesterdayActiveDoc.trim());
    }
    const prevActiveSnapshot =
      existing.activeMemoryDoc?.trim() ||
      buildLocalYesterdaySummary(prevTimeline, prevLocation, prevCompany);
    if (prevActiveSnapshot) {
      missedParts.push(prevActiveSnapshot);
    }
  }
  const combinedPendingArchive = missedParts.join('\n\n').slice(0, MAX_ACTIVE_DOC_CHARS).trim();

  return {
    memory: {
      todayDate: normalizedToday,
      activeWindowStartDate: diffDays < 0 ? existing.activeWindowStartDate : undefined,
      currentLocation: diffDays < 0 ? prevLocation : '',
      currentCompany: diffDays < 0 ? prevCompany : '',
      todayTimeline: diffDays < 0 ? prevTimeline : [],
      activeMemoryDoc: diffDays < 0 ? existing.activeMemoryDoc : '',
      pendingTransition: undefined,
      yesterdayDate: diffDays < 0 ? existing.yesterdayDate : undefined,
      yesterdaySummary: diffDays < 0 ? existing.yesterdaySummary : undefined,
      yesterdayActiveDoc: diffDays < 0 ? existing.yesterdayActiveDoc : undefined,
      yesterdayReviewDate: diffDays < 0 ? existing.yesterdayReviewDate : undefined,
      yesterdayReviewSource: diffDays < 0 ? existing.yesterdayReviewSource : undefined,
      yesterdayPendingPlans: diffDays < 0 ? existing.yesterdayPendingPlans : undefined,
      pendingPassiveActiveDoc: diffDays < 0 ? existing.pendingPassiveActiveDoc : (combinedPendingArchive || undefined),
      pendingPassiveSourceDate: diffDays < 0 ? existing.pendingPassiveSourceDate : (combinedPendingArchive ? normalizedPrev : undefined),
      lastProcessedMessageId: existing.lastProcessedMessageId,
      lastAiSyncedMessageId: existing.lastAiSyncedMessageId,
      messagesSinceAiSync: 0,
      lastSyncedAt: existing.lastSyncedAt,
      lastSyncSource: existing.lastSyncSource,
      userEditedAt: existing.userEditedAt,
      userEditedAfterMessageId: existing.userEditedAfterMessageId,
      userCorrectionNote: existing.userCorrectionNote,
      updatedAt: new Date().toISOString(),
    },
    rolledOver: true,
  };
}

function normalizePlaceCandidate(rawPlace: string, rawFullText: string, companionName: string, sender: 'me' | 'other'): string | undefined {
  const candidate = rawPlace
    .trim()
    .replace(/\s+(?:right\s+now|now|today|already|for\s+a\s+(?:bit|while)|with\s+(?:you|me|him|her|them))$/i, '')
    .trim();
  if (!candidate || /^(moment|time|morning|night|evening|afternoon|all|least|first|last|bed|sleep|class|once|random|best|worst|ease|it|this|that|what|you|me|same|same\s+time)$/i.test(candidate)) {
    return undefined;
  }
  const lowerFull = rawFullText.toLowerCase();
  if (/\bmy\s+(apartment|flat)\b/i.test(lowerFull)) {
    return sender === 'me' ? `${companionName}'s apartment` : 'My apartment';
  }
  if (/\bmy\s+(?:place|room|house|home|dorm|hostel)\b/i.test(lowerFull)) {
    return sender === 'me' ? `${companionName}'s place` : 'My place';
  }
  if (/\byour\s+(apartment|flat)\b/i.test(lowerFull)) {
    return sender === 'me' ? 'My apartment' : `${companionName}'s apartment`;
  }
  if (/\byour\s+(?:place|room|house|home|dorm|hostel)\b/i.test(lowerFull)) {
    return sender === 'me' ? 'My place' : `${companionName}'s place`;
  }
  if (/\b(?:his|her)\s+(apartment|flat)\b/i.test(lowerFull)) {
    return sender === 'me' ? 'My apartment' : `${companionName}'s apartment`;
  }
  return compactTimelineText(candidate, 40);
}

function extractPlaceFromMessage(
  msg: Message,
  companionName: string
): { confirmedPlace?: string; proposedPlace?: string; rejectedMove?: boolean; confirmedPending?: boolean } {
  const raw = (msg.text || '').trim();
  if (!raw) return {};
  const lower = raw.toLowerCase();
  const sender = msg.sender === 'me' ? 'me' : 'other';

  if (REJECT_MOVE_PATTERN.test(lower)) {
    return { rejectedMove: true };
  }

  const proposalMatch = raw.match(PROPOSAL_PLACE_PATTERN);
  if (proposalMatch) {
    const dest = normalizePlaceCandidate(proposalMatch[1], raw, companionName, sender);
    if (dest) return { proposedPlace: dest };
  }

  const confirmedMatch = raw.match(CONFIRMED_PLACE_PATTERN);
  if (confirmedMatch) {
    const place = normalizePlaceCandidate(confirmedMatch[1], raw, companionName, sender);
    if (place) return { confirmedPlace: place };
  } else if (/\b(at home|back home)\b/i.test(lower)) {
    return { confirmedPlace: 'Home' };
  } else if (/\b(stay\s+in|staying\s+in|stay\s+home|staying\s+home|don'?t\s+go\s+out|indoors|inside\s+the\s+house)\b/i.test(lower)) {
    return { confirmedPlace: 'Home / Indoors' };
  } else if (/\bmy\s+(apartment|flat)\b/i.test(lower) && !/\b(?:go|going|head|heading|walk|walking|drive|driving|move|moving)\b/i.test(lower)) {
    return { confirmedPlace: sender === 'me' ? `${companionName}'s apartment` : 'My apartment' };
  } else if (/\bmy\s+(?:place|room|house|home|dorm|hostel)\b/i.test(lower) && !/\b(?:go|going|head|heading|walk|walking|drive|driving|move|moving)\b/i.test(lower)) {
    return { confirmedPlace: sender === 'me' ? `${companionName}'s place` : 'My place' };
  }

  if (CONFIRM_MOVE_PATTERN.test(lower)) {
    return { confirmedPending: true };
  }

  return {};
}

function extractCompanyFromMessage(msg: Message, companionName: string): string | undefined {
  const raw = (msg.text || '').trim().toLowerCase();
  if (!raw) return undefined;
  if (/\b(sitting next to|beside you|beside me|here with you|with me now|came over|hanging out together|in person|cuddling|holding you|next to you|next to me|with you at|both of us|walked in together|picked you up|dropped you off|sitting across|right here with you|pass me|look at me)\b/i.test(raw)) {
    return `With ${companionName} (together)`;
  }
  if (/\b(alone|by myself|on my own|left alone)\b/i.test(raw)) {
    return 'Alone';
  }
  if (/\b(checking\s+in|checkin\s+in|on\s+the\s+phone|texting|miss\s+you|get\s+home\s+safe|reach\s+safely|talk\s+later|good\s*night|going\s+to\s+sleep|text\s+me\s+when)\b/i.test(raw)) {
    return 'Alone (texting)';
  }
  return undefined;
}

function formatLocalActivityChip(msg: Message, companionName: string): string | undefined {
  const raw = (msg.text || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.length < 8) return undefined;
  const lower = raw.toLowerCase();
  const place = extractPlaceFromMessage(msg, companionName);
  if (place.confirmedPlace) return `At ${place.confirmedPlace}`;
  if (place.proposedPlace) return `Headed to ${place.proposedPlace}`;
  if (/\b(good\s*morning|woke\s+up|just\s+woke|morning\s+text)\b/i.test(lower)) return 'Morning check-in';
  if (/\b(checking\s+in|checkin\s+in)\b/i.test(lower)) return 'Checked in via text';
  if (/\b(stay\s+in|staying\s+in|don'?t\s+go\s+out)\b/i.test(lower)) return 'Staying in indoors';
  if (/\b(breakfast|lunch|dinner|coffee|eating|cooking|pizza|tea)\b/i.test(lower)) {
    const meal = lower.match(/\b(breakfast|lunch|dinner|coffee|tea|pizza)\b/i)?.[1];
    return meal ? `Talked about ${meal.toLowerCase()}` : 'Food / meal update';
  }
  if (/\b(sleep|sleeping|good\s*night|in\s+bed)\b/i.test(lower)) return 'Winding down for sleep';
  if (/\b(study|studying|class|lecture|exam|finals|homework)\b/i.test(lower)) return 'Studying / classes';
  if (/\b(office|work|working|meeting|project)\b/i.test(lower)) return 'Work / project talk';
  if (/\b(movie|netflix|watch|watching|chill|chilling|gaming)\b/i.test(lower)) return 'Relaxing / watching something';
  if (/\b(miss\s+you|love\s+you|sorry|worried|hug)\b/i.test(lower)) return 'Personal check-in';
  return compactTimelineText(raw, 48);
}

/**
 * Applies zero-cost scene cues respecting priority:
 * 1st User messages / [EVENT]s, 2nd Persona messages (if undetermined), 3rd Prior state/history.
 * Location changes proposed in conversation ("let's go to my place") wait 2-3 unopposed turns
 * or until confirmed arrival before finalizing the location verdict.
 */
function extractLocalSceneCues(
  messages: Message[],
  memory: SessionMemoryState,
  companionName: string
): SessionMemoryState {
  let nextLocation = memory.currentLocation;
  let nextCompany = memory.currentCompany;
  let nextTimeline = [...memory.todayTimeline];
  let nextPending: PendingLocationTransition | undefined = memory.pendingTransition
    ? { ...memory.pendingTransition }
    : undefined;

  const active = messages.filter(m => !m.isDeleted);
  if (!active.length) return memory;

  // Timeline & explicit events/calls preserve chronological order
  let capturedTimelineThisBatch = false;
  for (const msg of active) {
    if (msg.call) {
      const outcomeLabel = msg.call.outcome === 'ended' ? `Voice call (${Math.max(1, Math.round((msg.call.duration || 0) / 60))}m)` : '';
      if (outcomeLabel) {
        nextTimeline = appendTimelineStep(nextTimeline, outcomeLabel);
        capturedTimelineThisBatch = true;
      }
      continue;
    }
    if (msg.isEvent) {
      const eventStep = msg.eventTitle ? `Event: ${msg.eventTitle}` : compactTimelineText(msg.text || 'Shared event');
      nextTimeline = appendTimelineStep(nextTimeline, eventStep);
      capturedTimelineThisBatch = true;
      continue;
    }
    const raw = (msg.text || '').trim();
    if (raw && SCENE_SHIFT_CUE_PATTERN.test(raw.toLowerCase()) && raw.length >= 8) {
      const chip = formatLocalActivityChip(msg, companionName);
      if (chip) {
        nextTimeline = appendTimelineStep(nextTimeline, chip);
        capturedTimelineThisBatch = true;
      }
    }
  }

  // Fallback for regular substantive conversation turns when no keyword cue fired
  if (!capturedTimelineThisBatch) {
    const substantive = [...active]
      .reverse()
      .find(m => !m.call && !m.isEvent && (m.text || '').trim().length >= 10 && !TRIVIAL_GREETING_PATTERN.test((m.text || '').trim()));
    if (substantive) {
      const chip = formatLocalActivityChip(substantive, companionName);
      if (chip) nextTimeline = appendTimelineStep(nextTimeline, chip);
    }
  }

  // Scene state priority: 1) User messages (including [EVENT]), 2) Persona messages if undetermined
  const userMsgs = active.filter(m => m.sender === 'me' && !m.call);
  const personaMsgs = active.filter(m => m.sender === 'other' && !m.call);

  const applySceneFromBatch = (batch: Message[], allowOverwriteConfirmed: boolean): { decidedLocation: boolean; decidedCompany: boolean } => {
    let decidedLocation = false;
    let decidedCompany = false;
    for (const msg of batch) {
      const placeSignal = extractPlaceFromMessage(msg, companionName);
      if (msg.isEvent && placeSignal.proposedPlace) {
        // Explicit user-inserted [EVENT] transitions immediately
        nextLocation = placeSignal.proposedPlace;
        nextPending = undefined;
        decidedLocation = true;
      } else if (placeSignal.rejectedMove) {
        nextPending = undefined;
        decidedLocation = true;
      } else if (placeSignal.confirmedPlace) {
        if (allowOverwriteConfirmed || !decidedLocation) {
          nextLocation = placeSignal.confirmedPlace;
          nextPending = undefined;
          decidedLocation = true;
        }
      } else if (placeSignal.confirmedPending && nextPending) {
        nextLocation = nextPending.destination;
        nextTimeline = appendTimelineStep(nextTimeline, `Moved to ${nextPending.destination}`);
        nextPending = undefined;
        decidedLocation = true;
      } else if (placeSignal.proposedPlace) {
        if (!nextLocation) {
          // If no location was set yet, keep proposal as pending unless confirmed, or stage it
          nextPending = {
            destination: placeSignal.proposedPlace,
            proposedBy: msg.sender === 'me' ? 'me' : 'other',
            turnsObserved: 1,
          };
        } else if (nextLocation.toLowerCase() !== placeSignal.proposedPlace.toLowerCase()) {
          nextPending = {
            destination: placeSignal.proposedPlace,
            proposedBy: msg.sender === 'me' ? 'me' : 'other',
            turnsObserved: 1,
          };
        }
      }

      const comp = extractCompanyFromMessage(msg, companionName);
      if (comp && (allowOverwriteConfirmed || !decidedCompany)) {
        nextCompany = comp;
        decidedCompany = true;
      }
    }
    return { decidedLocation, decidedCompany };
  };

  // Tier 1: User messages first
  const userOutcome = applySceneFromBatch(userMsgs, true);

  // Tier 2: Persona messages only fill undetermined fields OR confirm/reject an active pending move
  if (personaMsgs.length > 0) {
    for (const msg of personaMsgs) {
      const placeSignal = extractPlaceFromMessage(msg, companionName);
      if (placeSignal.rejectedMove) {
        nextPending = undefined;
        continue;
      }
      if (placeSignal.confirmedPending && nextPending) {
        nextLocation = nextPending.destination;
        nextTimeline = appendTimelineStep(nextTimeline, `Moved to ${nextPending.destination}`);
        nextPending = undefined;
        continue;
      }
      if (!userOutcome.decidedLocation) {
        if (placeSignal.confirmedPlace) {
          nextLocation = placeSignal.confirmedPlace;
          nextPending = undefined;
        } else if (placeSignal.proposedPlace && nextLocation.toLowerCase() !== placeSignal.proposedPlace.toLowerCase()) {
          nextPending = {
            destination: placeSignal.proposedPlace,
            proposedBy: 'other',
            turnsObserved: 1,
          };
        }
      }
      if (!userOutcome.decidedCompany) {
        const comp = extractCompanyFromMessage(msg, companionName);
        if (comp) nextCompany = comp;
      }
    }
  }

  // Advance pending location transition verdict if an already-pending move received new unopposed turns
  if (nextPending && !userMsgs.some(m => extractPlaceFromMessage(m, companionName).proposedPlace)) {
    const newTurns = active.filter(m => !m.call).length > 0 ? 1 : 0;
    nextPending.turnsObserved += newTurns;
    if (nextPending.turnsObserved >= TRANSITION_VERDICT_TURNS) {
      nextLocation = nextPending.destination;
      nextTimeline = appendTimelineStep(nextTimeline, `Moved to ${nextPending.destination}`);
      nextPending = undefined;
    }
  }

  // Multi-hit consensus fallback: if explicit location or company is still empty, score contextual hints across the whole window
  if (!nextLocation) {
    const placeScores = new Map<string, number>();
    for (let i = 0; i < active.length; i++) {
      const m = active[i];
      const text = (m.text || '').trim();
      if (!text) continue;
      const recencyFactor = 0.6 + (i / Math.max(1, active.length)) * 0.8;
      const speakerWeight = m.isEvent ? 2.5 : (m.sender === 'me' ? 1.5 : 1.0);
      for (const hint of IMPLICIT_PLACE_HINTS) {
        if (hint.pattern.test(text)) {
          placeScores.set(hint.place, (placeScores.get(hint.place) || 0) + hint.weight * speakerWeight * recencyFactor);
        }
      }
    }
    const topPlace = [...placeScores.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topPlace && topPlace[1] >= 1.8) {
      nextLocation = topPlace[0];
    }
  }

  if (!nextCompany) {
    let togetherScore = 0;
    let apartScore = 0;
    for (const m of active) {
      const comp = extractCompanyFromMessage(m, companionName);
      if (!comp) continue;
      const w = m.sender === 'me' ? 2 : 1;
      if (comp.startsWith('With ')) togetherScore += w;
      else apartScore += w;
    }
    if (togetherScore > apartScore && togetherScore > 0) {
      nextCompany = `With ${companionName} (together)`;
    } else if (apartScore > 0) {
      nextCompany = 'Alone (texting)';
    }
  }

  return {
    ...memory,
    currentLocation: nextLocation,
    currentCompany: nextCompany,
    todayTimeline: nextTimeline,
    pendingTransition: nextPending,
  };
}

export interface LocalSessionUpdateResult {
  memory: SessionMemoryState;
  unprocessedMessages: Message[];
  pendingActiveDelta: Message[];
  yesterdayMessages: Message[];
  unsyncedYesterdayMessages: Message[];
  shouldArmCooldown: boolean;
  needsYesterdayFreeze: boolean;
  needsPassiveRolloverCheck: boolean;
  /** @deprecated Legacy alias kept for compatibility; reflects cooldown eligibility (>= 20 unsynced messages) */
  shouldAiSync: boolean;
  /** @deprecated Legacy alias kept for compatibility */
  acuteMessages: Message[];
  /** @deprecated Legacy alias kept for compatibility */
  needsYesterdayAiReview: boolean;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
}

export function getPendingActiveDelta(
  messages: Message[],
  memory?: SessionMemoryState,
  todayDate?: string
): Message[] {
  const active = (messages || []).filter(m => !m.isDeleted);
  const editIdx = memory?.userEditedAfterMessageId
    ? active.findIndex(m => m.id === memory.userEditedAfterMessageId)
    : -1;
  const aiIdx = memory?.lastAiSyncedMessageId
    ? active.findIndex(m => m.id === memory.lastAiSyncedMessageId)
    : -1;
  const maxIdx = Math.max(editIdx, aiIdx);
  const delta = maxIdx >= 0 ? active.slice(maxIdx + 1) : active;
  if (!todayDate) return delta.slice(-150);
  const normToday = normalizeDateKey(todayDate, '');
  const filtered = delta.filter(m => !m.date || normalizeDateKey(m.date, normToday) === normToday);
  return filtered.slice(-150);
}

/** @deprecated Alias kept for callers migrating to incremental memory.md deltas */
export const getAcuteWindowMessages = getPendingActiveDelta;

export function getYesterdayMessagesForReview(
  messages: Message[],
  yesterdayDate?: string,
  afterMessageId?: string
): Message[] {
  if (!yesterdayDate) return [];
  const normY = normalizeDateKey(yesterdayDate, '');
  if (!normY) return [];
  const active = (messages || []).filter(m => !m.isDeleted);
  const anchorIdx = afterMessageId ? active.findIndex(m => m.id === afterMessageId) : -1;
  const scoped = anchorIdx >= 0 ? active.slice(anchorIdx + 1) : active;
  return scoped.filter(m => Boolean(m.date) && normalizeDateKey(m.date!, '') === normY);
}

export function getUnprocessedSessionMessages(
  messages: Message[],
  memory: SessionMemoryState,
  anchorKind: 'local' | 'ai' = 'local'
): Message[] {
  const active = (messages || []).filter(m => !m.isDeleted);
  const editIdx = memory.userEditedAfterMessageId ? active.findIndex(m => m.id === memory.userEditedAfterMessageId) : -1;
  const targetAnchorId = anchorKind === 'ai'
    ? (memory.lastAiSyncedMessageId || memory.lastProcessedMessageId)
    : memory.lastProcessedMessageId;
  const processedIdx = targetAnchorId ? active.findIndex(m => m.id === targetAnchorId) : -1;

  const maxIdx = Math.max(editIdx, processedIdx);
  if (maxIdx === -1) return active.slice(-80);
  return active.slice(maxIdx + 1);
}

/**
 * Applies zero-cost rollover, immediate user-first local event tracking (in BOTH auto & local modes),
 * automatic 2-day Yesterday backfill, and gates Active Memory AI syncs at >= 20 unsynced messages
 * plus Yesterday Freeze after the first chat turn of the new day completes.
 */
export function applyLocalSessionUpdate(
  existing: SessionMemoryState | undefined,
  messages: Message[],
  todayDate: string,
  options: {
    mode?: 'auto' | 'local';
    companionName?: string;
    personaName?: string;
    completedTurnToday?: boolean;
  } = {}
): LocalSessionUpdateResult {
  const normalizedToday = normalizeDateKey(todayDate, getLocalDateKey());
  const rollover = rolloverSessionMemory(existing, normalizedToday);
  let memory = rollover.memory;
  const companionName = options.companionName || 'User';
  const mode = options.mode || 'auto';
  const localUnprocessed = getUnprocessedSessionMessages(messages, memory, 'local');
  const pendingActiveDelta = getPendingActiveDelta(messages, memory, normalizedToday);
  const yesterdayMessages = memory.yesterdayDate ? getYesterdayMessagesForReview(messages, memory.yesterdayDate) : [];
  const unsyncedYesterdayMessages = memory.yesterdayDate
    ? getYesterdayMessagesForReview(messages, memory.yesterdayDate, existing?.lastAiSyncedMessageId)
    : [];
  const todayTurnCount = (messages || []).filter(
    m => !m.isDeleted && (!m.date || normalizeDateKey(m.date, normalizedToday) === normalizedToday)
  ).length;
  const firstTurnCompletedToday = options.completedTurnToday ?? todayTurnCount >= 1;
  const isYesterdayFrozen = Boolean(
    memory.yesterdayDate &&
    (memory.yesterdayReviewDate === memory.yesterdayDate || memory.yesterdayReviewSource === 'user')
  );
  const needsYesterdayFreeze = Boolean(
    mode === 'auto' &&
    memory.yesterdayDate &&
    !isYesterdayFrozen &&
    firstTurnCompletedToday &&
    (yesterdayMessages.length >= 2 || Boolean(memory.yesterdayActiveDoc || memory.yesterdaySummary))
  );
  const hasPendingPassiveBacklog = Boolean(
    mode === 'auto' &&
    firstTurnCompletedToday &&
    (memory.pendingPassiveActiveDoc?.trim() || memory.pendingPassiveSourceDate)
  );

  if (localUnprocessed.length === 0 && pendingActiveDelta.length === 0 && !rollover.rolledOver && !needsYesterdayFreeze && !hasPendingPassiveBacklog) {
    return {
      memory,
      unprocessedMessages: [],
      pendingActiveDelta: [],
      acuteMessages: [],
      yesterdayMessages,
      unsyncedYesterdayMessages,
      shouldArmCooldown: false,
      shouldAiSync: false,
      needsYesterdayFreeze: false,
      needsPassiveRolloverCheck: false,
      needsYesterdayAiReview: false,
      rolledOverFrom: rollover.rolledOverFrom,
    };
  }

  const nowIso = new Date().toISOString();
  // Auto mode strictly waits for 20+ new messages + quiet rest period for AI updates,
  // avoiding noisy regex overwrites of user-edited scenes or timelines on every turn.
  if (mode === 'local' && localUnprocessed.length > 0) {
    const datedYesterdayMsgs: Message[] = [];
    const todayOrUndatedMsgs: Message[] = [];
    let yesterdayDateKey: string | undefined;

    for (const m of localUnprocessed) {
      if (m.date) {
        const normMsgDate = normalizeDateKey(m.date, normalizedToday);
        const diff = getDaysBetween(normMsgDate, normalizedToday);
        if (diff === 1) {
          yesterdayDateKey = normMsgDate;
          datedYesterdayMsgs.push(m);
          continue;
        }
        if (diff > 1) continue; // Older than 2-day window
      }
      todayOrUndatedMsgs.push(m);
    }

    if (!memory.yesterdaySummary && datedYesterdayMsgs.length > 0 && todayOrUndatedMsgs.length > 0 && yesterdayDateKey) {
      const yExtracted = extractLocalSceneCues(datedYesterdayMsgs, createEmptySessionMemory(yesterdayDateKey), companionName);
      const ySummary = buildLocalYesterdaySummary(yExtracted.todayTimeline, yExtracted.currentLocation, yExtracted.currentCompany);
      if (ySummary) {
        memory = {
          ...memory,
          yesterdayDate: yesterdayDateKey,
          yesterdaySummary: ySummary,
          currentLocation: memory.currentLocation || yExtracted.currentLocation,
          currentCompany: memory.currentCompany || yExtracted.currentCompany,
        };
      }
      memory = extractLocalSceneCues(todayOrUndatedMsgs, memory, companionName);
    } else {
      memory = extractLocalSceneCues(localUnprocessed, memory, companionName);
    }

    const lastLocalId = localUnprocessed[localUnprocessed.length - 1]?.id || memory.lastProcessedMessageId;
    memory = {
      ...memory,
      lastProcessedMessageId: lastLocalId,
      lastSyncedAt: nowIso,
      lastSyncSource: 'local',
      updatedAt: nowIso,
    };
  }

  const finalTodayTurnCount = (messages || []).filter(
    m => !m.isDeleted && (!m.date || normalizeDateKey(m.date, normalizedToday) === normalizedToday)
  ).length;
  const finalFirstTurnCompletedToday = options.completedTurnToday ?? finalTodayTurnCount >= 1;
  const refreshedYesterdayMsgs = memory.yesterdayDate ? getYesterdayMessagesForReview(messages, memory.yesterdayDate) : [];
  const refreshedUnsyncedYesterdayMsgs = memory.yesterdayDate
    ? getYesterdayMessagesForReview(messages, memory.yesterdayDate, existing?.lastAiSyncedMessageId)
    : [];
  const finalIsYesterdayFrozen = Boolean(
    memory.yesterdayDate &&
    (memory.yesterdayReviewDate === memory.yesterdayDate || memory.yesterdayReviewSource === 'user')
  );
  const finalNeedsYesterdayFreeze = Boolean(
    mode === 'auto' &&
    memory.yesterdayDate &&
    !finalIsYesterdayFrozen &&
    finalFirstTurnCompletedToday &&
    (refreshedYesterdayMsgs.length >= 2 || Boolean(memory.yesterdayActiveDoc || memory.yesterdaySummary))
  );

  if (mode === 'local') {
    return {
      memory: {
        ...memory,
        messagesSinceAiSync: 0,
      },
      unprocessedMessages: localUnprocessed,
      pendingActiveDelta,
      acuteMessages: pendingActiveDelta,
      yesterdayMessages: refreshedYesterdayMsgs,
      unsyncedYesterdayMessages: refreshedUnsyncedYesterdayMsgs,
      shouldArmCooldown: false,
      shouldAiSync: false,
      needsYesterdayFreeze: false,
      needsPassiveRolloverCheck: false,
      needsYesterdayAiReview: false,
      rolledOverFrom: rollover.rolledOverFrom,
    };
  }

  const finalNeedsPassiveRollover = Boolean(
    finalNeedsYesterdayFreeze ||
    (finalFirstTurnCompletedToday && (memory.pendingPassiveActiveDoc?.trim() || memory.pendingPassiveSourceDate))
  );

  const nonCallPendingCount = pendingActiveDelta.filter(m => !m.call).length;
  const shouldArmCooldown = nonCallPendingCount >= ACTIVE_SYNC_MIN_MESSAGES;

  return {
    memory: {
      ...memory,
      messagesSinceAiSync: nonCallPendingCount,
      updatedAt: nowIso,
    },
    unprocessedMessages: pendingActiveDelta,
    pendingActiveDelta,
    acuteMessages: pendingActiveDelta,
    yesterdayMessages: refreshedYesterdayMsgs,
    unsyncedYesterdayMessages: refreshedUnsyncedYesterdayMsgs,
    shouldArmCooldown,
    shouldAiSync: shouldArmCooldown,
    needsYesterdayFreeze: finalNeedsYesterdayFreeze,
    needsPassiveRolloverCheck: finalNeedsPassiveRollover,
    needsYesterdayAiReview: finalNeedsYesterdayFreeze,
    rolledOverFrom: rollover.rolledOverFrom,
  };
}

export function buildSessionMemoryExtractorPrompt(args: {
  personaName: string;
  companionName: string;
  memory: SessionMemoryState;
  deltaMessages: Array<{ sender: string; senderName?: string; text: string; timestamp?: string; date?: string; isEvent?: boolean; eventTitle?: string }>;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
  existingPermaMemories?: Array<{ text: string; category?: string; eventDate?: string }>;
}): string {
  const { personaName, companionName, memory, deltaMessages } = args;

  const userCorrectionBlock = memory.userEditedAt
    ? `
USER AUTHORITATIVE CORRECTION (HIGHEST PRIORITY — DO NOT OVERRIDE):
The user manually inspected and corrected your session memory at ${memory.userEditedAt}${memory.userCorrectionNote ? ` (${memory.userCorrectionNote})` : ''}.
Confirmed state from user:
- currentLocation: ${JSON.stringify(memory.currentLocation)}
- currentCompany: ${JSON.stringify(memory.currentCompany)}
- todayTimeline: ${JSON.stringify(memory.todayTimeline)}
- pendingTransition: ${JSON.stringify(memory.pendingTransition || null)}
- activeMemoryDoc: ${JSON.stringify(memory.activeMemoryDoc || '')}
CRITICAL GUARDRAIL: Accept the user's edited state as ground truth. Only incorporate NEW events/movements that occur inside NEW MESSAGES SINCE LAST CHECKPOINT below.`
    : '';

  const previousDoc = (memory.activeMemoryDoc || '').trim();
  const formattedDelta = deltaMessages.map(m => {
    const who = m.isEvent ? `[EVENT${m.eventTitle ? `: ${m.eventTitle}` : ''}]` : (m.sender === 'me' ? `${companionName} (USER)` : `${m.senderName || personaName} (PERSONA)`);
    const time = m.timestamp ? ` (${m.timestamp})` : '';
    return `${who}${time}: ${(m.text || '').slice(0, 280)}`;
  }).join('\n');

  const existingTiles = memory.todayTimeline.length > 0
    ? memory.todayTimeline
    : parseStructuredMemoryDoc(previousDoc).events;
  const tileCount = existingTiles.length;
  const compressionHint = tileCount >= ACTIVE_MAX_EVENT_TILES
    ? `CAPACITY FULL (${tileCount}/${ACTIVE_MAX_EVENT_TILES} tiles): You MUST recompose and condense related earlier tiles cleanly so ALL earlier major beats PLUS the new events fit within <= ${ACTIVE_MAX_EVENT_TILES} tiles.`
    : `CURRENT CAPACITY (${tileCount}/${ACTIVE_MAX_EVENT_TILES} tiles): Keep ALL existing tiles intact and append only genuinely new event tiles (~3–6 tiles for a 20+ message batch, fewer if chatter stayed on one topic). Only compress/recompose older tiles if total would exceed ${ACTIVE_MAX_EVENT_TILES}.`;

  const windowLabel = memory.activeWindowStartDate
    ? `Yesterday (${memory.activeWindowStartDate}) + Today (${memory.todayDate})`
    : `Today (${memory.todayDate})`;

  return `You are updating the structured incremental Active Memory file (memory.md) for "${personaName}" & "${companionName}" covering ${windowLabel}${memory.yesterdayDate ? ` (Day Before Yesterday ${memory.yesterdayDate} is stored separately in the frozen recap slot)` : ''}.
NEVER assume full chat history is shown — you ONLY receive the prior Active Memory snapshot up to the last checkpoint PLUS the new unsynced messages since that checkpoint.
${userCorrectionBlock}

EXISTING ACTIVE MEMORY FILE (up to last checkpoint):
${previousDoc || '(Fresh window — build initial structured memory.md from scene & new messages below)'}
State: Location=${JSON.stringify(memory.currentLocation)} | Company=${JSON.stringify(memory.currentCompany)} | Pending=${JSON.stringify(memory.pendingTransition || null)} | Timeline=${JSON.stringify(existingTiles)}

NEW MESSAGES SINCE LAST CHECKPOINT (${deltaMessages.length} msgs, chronological):
${formattedDelta || '(No new text)'}

RULES FOR STRUCTURED ACTIVE MEMORY (CRISP, SCANNABLE BY AI, NON-BLOATED):
1. STRICT EVIDENCE PRIORITY: Determine updates first from (1) ${companionName} (USER) & [EVENT] entries; if undetermined, check (2) ${personaName} (PERSONA); otherwise keep existing Active Memory.
2. TWO-STAGE LOCATION VERDICT (DO NOT TELEPORT ON MERE PROPOSALS):
   - Proposal ("let's go to X") -> keep currentLocation, set "pendingTransition": {"destination":"...","proposedBy":"me","turnsObserved":1}.
   - Existing pendingTransition -> clear if declined, promote ONLY on confirmed arrival or 2-3 unopposed turns.
   - Explicit arrival ("we're at X") -> update currentLocation & set pendingTransition: null.
3. 25-TILE 2-DAY ACTIVE WINDOW (YESTERDAY + TODAY — DO NOT FORCE-FILL; DO NOT DROP KEY EVENTS):
   - ${compressionHint}
   - Keep existing "[Yesterday] ..." tiles intact (condense only if combined tiles would exceed ${ACTIVE_MAX_EVENT_TILES}).
   - Prefix newly added event tiles from Today with "[Today] " so the next midnight rollover cleanly shifts Yesterday to the frozen Day-Before Recap and Today to Yesterday!
   - Each tile is a concise 3–10 word chronological activity title (e.g. "[Today] Woke up and had breakfast", "[Today] Grabbed iced coffee at cafe").
   - "todayTimeline" and "## EVENTS" bullets MUST match identically (maximum ${ACTIVE_MAX_EVENT_TILES} tiles total).
   - Do NOT invent filler tiles just to reach ${ACTIVE_MAX_EVENT_TILES}.
4. "activeMemoryDoc": ALWAYS output clean structured Markdown (under 4200 chars total) preserving earlier retained sections + newly added beats using these exact section headings so both live conversation AI and long-term Passive Memory can retrieve context instantly:
   ## SCENE
   - Location: <updated currentLocation>
   - Company: <updated currentCompany>
   - Vibe: <short present mood/activity phrase>

   ## EVENTS
   - <chronological 3–10 word event tiles matching todayTimeline exactly; up to ${ACTIVE_MAX_EVENT_TILES} tiles total>

   ## PLANS & OPEN THREADS
   - <unresolved plans, promises, or topics mentioned; update naturally as context evolves and drop completed/cancelled ones (write "- None" only if none)>

   ## NOTED INFO
   - [<Category: Preference|Habit|Fact|Date|Promise|Milestone>] <concise worthwhile detail to feed long-term Passive Memory, retained or newly discovered; write "- None" only if nothing notable>
5. Do NOT overwrite "yesterdaySummary" (the frozen Day-Before Recap). Return STRICT valid JSON only, no markdown fences:
{"currentLocation":"...","currentCompany":"...","pendingTransition":null,"todayTimeline":["..."],"activeMemoryDoc":"..."}`;
}

export function buildYesterdayReviewPrompt(args: {
  personaName: string;
  companionName: string;
  yesterdayDate: string;
  todayDate: string;
  yesterdayMessages: Array<{ sender: string; senderName?: string; text: string; timestamp?: string; isEvent?: boolean; eventTitle?: string }>;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
  existingPermaMemories?: Array<{ text: string; category?: string; eventDate?: string }>;
}): string {
  const { personaName, companionName, yesterdayDate, todayDate, yesterdayMessages, rolledOverFrom } = args;
  const maxTotalChars = 14000;
  const formattedLines = (yesterdayMessages || []).map(m => {
    const who = m.isEvent ? `[EVENT${m.eventTitle ? `: ${m.eventTitle}` : ''}]` : (m.sender === 'me' ? `${companionName} (USER)` : `${m.senderName || personaName} (PERSONA)`);
    const time = m.timestamp ? ` [${m.timestamp}]` : '';
    return `${who}${time}: ${(m.text || '').slice(0, 320)}`;
  });

  let transcriptText = formattedLines.join('\n');
  if (transcriptText.length > maxTotalChars && formattedLines.length > 24) {
    const head = formattedLines.slice(0, Math.floor(formattedLines.length * 0.35));
    const tail = formattedLines.slice(-Math.floor(formattedLines.length * 0.55));
    transcriptText = [...head, '... (earlier portion already reflected in Active Note above) ...', ...tail].join('\n').slice(0, maxTotalChars);
  }

  const activeDocHint = rolledOverFrom?.activeMemoryDoc
    ? `ACTIVE MEMORY FILE FOR ${yesterdayDate} (already maintained while that day was active):\n${rolledOverFrom.activeMemoryDoc}`
    : rolledOverFrom
      ? `Tracked timeline for ${yesterdayDate}: ${JSON.stringify(rolledOverFrom.timeline)} (Ending location=${JSON.stringify(rolledOverFrom.location)}, company=${JSON.stringify(rolledOverFrom.company)})`
      : `(No prior Active Memory file saved for ${yesterdayDate})`;

  return `You are finalizing and FREEZING the Day-Before Recap (${yesterdayDate}) inside the 3-Day Memory window ending Today (${todayDate}) for "${personaName}" & "${companionName}".
Build directly from that day's Active Memory Note plus any remaining unsynced tail messages from ${yesterdayDate} (rather than re-reading an entire chat archive).

${activeDocHint}

REMAINING / ARCHIVED MESSAGES (${yesterdayDate}):
${transcriptText || '(All activity for this day was already captured in the Active Memory File above)'}

INSTRUCTIONS:
1. "yesterdaySummary": Write 2 crisp, natural plain sentences capturing ONLY the key things that happened on ${yesterdayDate}, how things felt, unresolved plans, and where/with whom that day ended.
2. "endingLocation": Short label where ${yesterdayDate} ended (User's cues first).
3. "endingCompany": Short label ("With ${companionName} (together)" / "Alone (texting)").
4. "pendingPlans": 0-4 ultra-brief unresolved plans carried forward (e.g. "Call at 8 PM", "Biology exam today").
5. "yesterdayActiveDoc": Produce clean structured Markdown for ${yesterdayDate} (under 3600 chars) preserving that day's complete activity sequence and details using sections ## SCENE, ## EVENTS (up to ${ACTIVE_MAX_EVENT_TILES} chronological tiles), ## PLANS & OPEN THREADS, and ## NOTED INFO (with [Preference|Habit|Fact|Date|Promise|Milestone] bullets) so live chat & Passive Relationship Memory can retrieve those key details immediately.

Return STRICT valid JSON only, no markdown fences:
{"yesterdaySummary":"...","endingLocation":"...","endingCompany":"...","pendingPlans":["..."],"yesterdayActiveDoc":"..."}`;
}

export function extractPermaCandidatesFromAiJson(
  rawJsonText: string,
  defaultSource: PermaMemoryItem['source'] = 'auto-acute'
): PermaMemoryCandidate[] {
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
  if (!parsed || !Array.isArray(parsed.permaMemories)) return [];
  const results: PermaMemoryCandidate[] = [];
  for (const raw of parsed.permaMemories) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') continue;
    const text = compactTimelineText(raw.text, 180);
    if (text.length < 4) continue;
    const rawDate = typeof raw.eventDate === 'string' ? raw.eventDate.trim() : '';
    const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
    results.push({
      text,
      category: sanitizePermaCategory(typeof raw.category === 'string' ? raw.category : undefined),
      eventDate,
      recurrence: sanitizePermaRecurrence(typeof raw.recurrence === 'string' ? raw.recurrence : undefined),
      source: defaultSource,
    });
  }
  return results;
}

export function mergeYesterdayReviewResult(
  current: SessionMemoryState,
  rawJsonText: string,
  reviewedDate: string,
  reviewSource: 'ai-helium' | 'ai-hydrogen' | 'local' | 'user' = 'ai-hydrogen'
): SessionMemoryState {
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
  const nowIso = new Date().toISOString();
  if (!parsed || typeof parsed !== 'object') {
    return {
      ...current,
      yesterdayReviewDate: reviewedDate,
      yesterdayReviewSource: reviewSource,
      updatedAt: nowIso,
    };
  }
  const summary = typeof parsed.yesterdaySummary === 'string' && parsed.yesterdaySummary.trim()
    ? compactTimelineText(parsed.yesterdaySummary, 380)
    : current.yesterdaySummary;
  const endingLoc = typeof parsed.endingLocation === 'string' && parsed.endingLocation.trim()
    ? compactTimelineText(parsed.endingLocation, 60)
    : '';
  const endingComp = typeof parsed.endingCompany === 'string' && parsed.endingCompany.trim()
    ? compactTimelineText(parsed.endingCompany, 60)
    : '';
  const pendingPlans = Array.isArray(parsed.pendingPlans)
    ? parsed.pendingPlans
        .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
        .map(s => compactTimelineText(s, 80))
        .slice(0, 5)
    : current.yesterdayPendingPlans;
  const consolidatedActiveDoc = typeof parsed.yesterdayActiveDoc === 'string' && parsed.yesterdayActiveDoc.trim()
    ? parsed.yesterdayActiveDoc.trim().slice(0, MAX_ACTIVE_DOC_CHARS)
    : current.yesterdayActiveDoc;

  return {
    ...current,
    yesterdayDate: reviewedDate,
    yesterdaySummary: summary,
    yesterdayActiveDoc: consolidatedActiveDoc,
    yesterdayReviewDate: reviewedDate,
    yesterdayReviewSource: reviewSource,
    yesterdayPendingPlans: pendingPlans,
    currentLocation: current.currentLocation || endingLoc,
    currentCompany: current.currentCompany || endingComp,
    lastSyncedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function mergeAiSessionMemoryResult(
  current: SessionMemoryState,
  rawJsonText: string,
  lastProcessedMessageId?: string,
  preserveUserEditsBefore?: string
): SessionMemoryState {
  // If user manually edited while the background request was in flight, never clobber their edit!
  if (preserveUserEditsBefore && current.userEditedAt && current.userEditedAt !== preserveUserEditsBefore) {
    return current;
  }

  let parsed: any = null;
  const trimmed = (rawJsonText || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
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
    return {
      ...current,
      lastProcessedMessageId: lastProcessedMessageId || current.lastProcessedMessageId,
      messagesSinceAiSync: 0,
      updatedAt: new Date().toISOString(),
    };
  }

  const nextLocation = typeof parsed.currentLocation === 'string'
    ? compactTimelineText(parsed.currentLocation, 60)
    : current.currentLocation;
  const nextCompany = typeof parsed.currentCompany === 'string'
    ? compactTimelineText(parsed.currentCompany, 60)
    : current.currentCompany;
  const rawActiveDoc = typeof parsed.activeMemoryDoc === 'string' && parsed.activeMemoryDoc.trim()
    ? parsed.activeMemoryDoc.trim().slice(0, MAX_ACTIVE_DOC_CHARS)
    : '';
  const parsedDoc = rawActiveDoc ? parseStructuredMemoryDoc(rawActiveDoc) : undefined;
  const rawTimeline = Array.isArray(parsed.todayTimeline)
    ? parsed.todayTimeline
        .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        .map(item => compactTimelineText(item, 80))
        .slice(-ACTIVE_MAX_EVENT_TILES)
    : [];
  const docEvents = (parsedDoc?.events || [])
    .map(item => compactTimelineText(item, 80))
    .filter(Boolean)
    .slice(-ACTIVE_MAX_EVENT_TILES);
  const nextTimeline = rawTimeline.length > 0
    ? (docEvents.length > rawTimeline.length ? docEvents : rawTimeline)
    : (docEvents.length > 0 ? docEvents : current.todayTimeline);
  const nextActiveDoc = rawActiveDoc
    ? (
        // Preserve raw legacy format verbatim (e.g. "Scene: ...\nNoted Clues: ...") while keeping modern Markdown sections unified with nextTimeline.
        !/^#{1,4}\s*(SCENE|EVENTS?|PLANS|NOTED)\b/im.test(rawActiveDoc)
          ? rawActiveDoc
          : formatStructuredMemoryDoc({
              location: nextLocation || parsedDoc?.location || '',
              company: nextCompany || parsedDoc?.company || '',
              vibe: parsedDoc?.vibe || '',
              events: nextTimeline,
              plans: parsedDoc?.plans || [],
              notedInfo: parsedDoc?.notedInfo || [],
            })
      )
    : (nextTimeline.length > 0 || nextLocation || nextCompany
        ? formatStructuredMemoryDoc({
            location: nextLocation,
            company: nextCompany,
            vibe: parseStructuredMemoryDoc(current.activeMemoryDoc).vibe,
            events: nextTimeline,
            plans: parseStructuredMemoryDoc(current.activeMemoryDoc).plans,
            notedInfo: parseStructuredMemoryDoc(current.activeMemoryDoc).notedInfo,
          })
        : current.activeMemoryDoc);

  const nextYesterdaySummary = typeof parsed.yesterdaySummary === 'string' && parsed.yesterdaySummary.trim()
    ? compactTimelineText(parsed.yesterdaySummary, 280)
    : current.yesterdaySummary;

  let nextPending: PendingLocationTransition | undefined = undefined;
  if (parsed.pendingTransition && typeof parsed.pendingTransition === 'object' && typeof parsed.pendingTransition.destination === 'string' && parsed.pendingTransition.destination.trim()) {
    nextPending = {
      destination: compactTimelineText(parsed.pendingTransition.destination, 60),
      proposedBy: parsed.pendingTransition.proposedBy === 'other' ? 'other' : 'me',
      turnsObserved: Number.isFinite(parsed.pendingTransition.turnsObserved) ? Math.max(1, Math.min(3, Math.round(parsed.pendingTransition.turnsObserved))) : 1,
    };
  }

  const nowIso = new Date().toISOString();
  return {
    ...current,
    currentLocation: nextLocation,
    currentCompany: nextCompany,
    pendingTransition: nextPending,
    todayTimeline: nextTimeline,
    activeMemoryDoc: nextActiveDoc,
    yesterdaySummary: current.yesterdayDate ? nextYesterdaySummary : undefined,
    lastProcessedMessageId: lastProcessedMessageId || current.lastProcessedMessageId,
    lastAiSyncedMessageId: lastProcessedMessageId || current.lastAiSyncedMessageId,
    messagesSinceAiSync: 0,
    lastSyncedAt: nowIso,
    lastSyncSource: 'auto-ai',
    updatedAt: nowIso,
  };
}

export interface StructuredActiveMemoryDoc {
  location: string;
  company: string;
  vibe: string;
  events: string[];
  plans: string[];
  notedInfo: string[];
}

const NONE_BULLET_PATTERN = /^(?:none|n\/a|nothing(?:\s+notable)?|no\s+events?(?:\s+logged\s+yet)?|\(none\))\.?$/i;

function stripListMarker(line: string): string {
  return line.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').trim();
}

/**
 * Parses either structured Markdown memory.md (## SCENE / ## EVENTS / ## PLANS & OPEN THREADS / ## NOTED INFO)
 * or legacy 3-line "Scene: / Events: / Noted Clues:" text into normalized lists for UI & AI prompts.
 */
export function parseStructuredMemoryDoc(rawDoc?: string): StructuredActiveMemoryDoc {
  const result: StructuredActiveMemoryDoc = {
    location: '',
    company: '',
    vibe: '',
    events: [],
    plans: [],
    notedInfo: [],
  };
  if (!rawDoc || !rawDoc.trim()) return result;

  type SectionKey = 'none' | 'scene' | 'events' | 'plans' | 'noted';
  let section: SectionKey = 'none';

  const lines = rawDoc.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Markdown section headings
    if (/^#{1,4}\s*SCENE\b/i.test(line)) {
      section = 'scene';
      continue;
    }
    if (/^#{1,4}\s*EVENTS?\b/i.test(line)) {
      section = 'events';
      continue;
    }
    if (/^#{1,4}\s*PLANS(?:\s*(?:&|AND)\s*OPEN\s*THREADS)?\b|^#{1,4}\s*OPEN\s*THREADS?\b/i.test(line)) {
      section = 'plans';
      continue;
    }
    if (/^#{1,4}\s*NOTED\s*(?:INFO|CLUES|DETAILS)?\b/i.test(line)) {
      section = 'noted';
      continue;
    }

    // Legacy single-line section headers ("Scene: Loc | Company", "Events: a -> b", "Noted Clues: x; y")
    const legacyScene = line.match(/^Scene:\s*(.+)$/i);
    if (legacyScene) {
      section = 'scene';
      const bits = legacyScene[1].split('|').map((s) => s.trim()).filter(Boolean);
      if (bits[0] && !/^not specified$/i.test(bits[0])) result.location = bits[0];
      if (bits[1] && !/^not specified$/i.test(bits[1])) result.company = bits[1];
      if (bits[2]) result.vibe = bits[2];
      continue;
    }
    const legacyEvents = line.match(/^Events:\s*(.+)$/i);
    if (legacyEvents) {
      section = 'events';
      const body = legacyEvents[1].trim();
      if (!NONE_BULLET_PATTERN.test(body)) {
        const items = body.includes('->')
          ? body.split(/\s*->\s*/)
          : [body];
        for (const item of items) {
          const clean = stripListMarker(item);
          if (clean && !NONE_BULLET_PATTERN.test(clean)) result.events.push(clean);
        }
      }
      continue;
    }
    const legacyPlans = line.match(/^Plans(?:\s*(?:&|and)\s*Open\s*Threads)?:\s*(.+)$/i);
    if (legacyPlans) {
      section = 'plans';
      const body = legacyPlans[1].trim();
      if (!NONE_BULLET_PATTERN.test(body)) {
        for (const item of body.split(/\s*;\s*/)) {
          const clean = stripListMarker(item);
          if (clean && !NONE_BULLET_PATTERN.test(clean)) result.plans.push(clean);
        }
      }
      continue;
    }
    const legacyNoted = line.match(/^Noted\s*(?:Clues|Info|Details)?:\s*(.+)$/i);
    if (legacyNoted) {
      section = 'noted';
      const body = legacyNoted[1].trim();
      if (!NONE_BULLET_PATTERN.test(body)) {
        const items = body.includes(';') ? body.split(/\s*;\s*/) : [body];
        for (const item of items) {
          const clean = stripListMarker(item);
          if (clean && !NONE_BULLET_PATTERN.test(clean)) result.notedInfo.push(clean);
        }
      }
      continue;
    }

    const stripped = stripListMarker(line);
    if (!stripped || NONE_BULLET_PATTERN.test(stripped)) continue;

    if (section === 'scene') {
      const locMatch = stripped.match(/^Location:\s*(.+)$/i);
      if (locMatch) {
        if (!/^not specified$/i.test(locMatch[1].trim())) result.location = locMatch[1].trim();
        continue;
      }
      const compMatch = stripped.match(/^Company:\s*(.+)$/i);
      if (compMatch) {
        if (!/^not specified$/i.test(compMatch[1].trim())) result.company = compMatch[1].trim();
        continue;
      }
      const vibeMatch = stripped.match(/^Vibe:\s*(.+)$/i);
      if (vibeMatch) {
        if (!NONE_BULLET_PATTERN.test(vibeMatch[1].trim())) result.vibe = vibeMatch[1].trim();
        continue;
      }
    } else if (section === 'events') {
      result.events.push(stripped);
    } else if (section === 'plans') {
      result.plans.push(stripped);
    } else if (section === 'noted') {
      result.notedInfo.push(stripped);
    }
  }

  return result;
}

/**
 * Serializes scene, events, open plans, and tagged noted details into clean sectioned
 * memory.md Markdown optimized for AI scanning and editor readability.
 */
export function formatStructuredMemoryDoc(doc: Partial<StructuredActiveMemoryDoc>): string {
  const sections: string[] = [];
  const loc = (doc.location || '').trim();
  const comp = (doc.company || '').trim();
  const vibe = (doc.vibe || '').trim();

  if (loc || comp || vibe) {
    const sceneLines = ['## SCENE'];
    if (loc) sceneLines.push(`- Location: ${compactTimelineText(loc, 70)}`);
    if (comp) sceneLines.push(`- Company: ${compactTimelineText(comp, 70)}`);
    if (vibe) sceneLines.push(`- Vibe: ${compactTimelineText(vibe, 90)}`);
    sections.push(sceneLines.join('\n'));
  }

  const cleanEvents = (doc.events || [])
    .map((e) => stripListMarker(e))
    .filter((e) => e && !NONE_BULLET_PATTERN.test(e))
    .slice(-ACTIVE_MAX_EVENT_TILES);
  if (cleanEvents.length > 0) {
    sections.push(`## EVENTS\n${cleanEvents.map((e) => `- ${compactTimelineText(e, 95)}`).join('\n')}`);
  }

  const cleanPlans = (doc.plans || [])
    .map((p) => stripListMarker(p))
    .filter((p) => p && !NONE_BULLET_PATTERN.test(p))
    .slice(0, 10);
  if (cleanPlans.length > 0) {
    sections.push(`## PLANS & OPEN THREADS\n${cleanPlans.map((p) => `- ${compactTimelineText(p, 110)}`).join('\n')}`);
  }

  const cleanNoted = (doc.notedInfo || [])
    .map((n) => stripListMarker(n))
    .filter((n) => n && !NONE_BULLET_PATTERN.test(n))
    .slice(0, 14);
  if (cleanNoted.length > 0) {
    sections.push(`## NOTED INFO\n${cleanNoted.map((n) => `- ${compactTimelineText(n, 130)}`).join('\n')}`);
  }

  let output = sections.join('\n\n').trim();
  if (output.length > MAX_ACTIVE_DOC_CHARS) {
    // Never chop PLANS or NOTED INFO off the bottom — compact event text slightly if needed.
    const compactSections: string[] = [];
    if (loc || comp || vibe) {
      const sceneLines = ['## SCENE'];
      if (loc) sceneLines.push(`- Location: ${compactTimelineText(loc, 60)}`);
      if (comp) sceneLines.push(`- Company: ${compactTimelineText(comp, 60)}`);
      if (vibe) sceneLines.push(`- Vibe: ${compactTimelineText(vibe, 70)}`);
      compactSections.push(sceneLines.join('\n'));
    }
    if (cleanEvents.length > 0) {
      compactSections.push(`## EVENTS\n${cleanEvents.map((e) => `- ${compactTimelineText(e, 68)}`).join('\n')}`);
    }
    if (cleanPlans.length > 0) {
      compactSections.push(`## PLANS & OPEN THREADS\n${cleanPlans.map((p) => `- ${compactTimelineText(p, 85)}`).join('\n')}`);
    }
    if (cleanNoted.length > 0) {
      compactSections.push(`## NOTED INFO\n${cleanNoted.map((n) => `- ${compactTimelineText(n, 95)}`).join('\n')}`);
    }
    output = compactSections.join('\n\n').trim();
  }
  return output.slice(0, MAX_ACTIVE_DOC_CHARS).trim();
}

/**
 * Formats the compact 2-day Active Memory block injected into persona prompts.
 * Parses structured memory.md headings so live AI can effortlessly retrieve Scene, Events, Plans, and Noted Info.
 * Returns undefined when no scene/activity state exists yet (zero extra tokens on fresh chats).
 */
export function buildSessionMemoryContextBlock(
  memory: SessionMemoryState | undefined,
  todayDate: string,
  enabled = true
): string | undefined {
  if (!enabled || !memory) return undefined;
  const rolled = rolloverSessionMemory(memory, todayDate).memory;
  const parsedToday = parseStructuredMemoryDoc(rolled.activeMemoryDoc);
  const parsedYesterday = parseStructuredMemoryDoc(rolled.yesterdayActiveDoc);

  const effectiveLocation = (rolled.currentLocation || parsedToday.location || '').trim();
  const effectiveCompany = (rolled.currentCompany || parsedToday.company || '').trim();
  const effectiveVibe = parsedToday.vibe.trim();
  const hasLocation = Boolean(effectiveLocation);
  const hasCompany = Boolean(effectiveCompany);
  const hasVibe = Boolean(effectiveVibe);
  const hasPending = Boolean(rolled.pendingTransition?.destination?.trim());
  const timelineEvents = rolled.todayTimeline.length > 0 ? rolled.todayTimeline : parsedToday.events;
  const hasToday = timelineEvents.length > 0;
  const hasPlans = parsedToday.plans.length > 0 || (Array.isArray(rolled.yesterdayPendingPlans) && rolled.yesterdayPendingPlans.length > 0);
  const hasNoted = parsedToday.notedInfo.length > 0 || parsedYesterday.notedInfo.length > 0;
  const hasYesterday = Boolean(rolled.yesterdayDate && rolled.yesterdaySummary?.trim());

  if (!hasLocation && !hasCompany && !hasVibe && !hasPending && !hasToday && !hasPlans && !hasNoted && !hasYesterday) {
    return undefined;
  }

  const lines: string[] = [`[SESSION WORKING MEMORY — LAST 3 DAYS]`];
  if (hasLocation || hasCompany || hasPending || hasVibe) {
    const sceneBits: string[] = [];
    if (hasLocation || hasPending) {
      const pendingNote = hasPending
        ? ` (Pending move discussed -> "${rolled.pendingTransition!.destination}", not arrived yet)`
        : '';
      sceneBits.push(`Location=${JSON.stringify(effectiveLocation || 'Not specified')}${pendingNote}`);
    }
    if (hasCompany) {
      sceneBits.push(`Company=${JSON.stringify(effectiveCompany)}`);
    }
    if (hasVibe) {
      sceneBits.push(`Vibe=${JSON.stringify(effectiveVibe)}`);
    }
    lines.push(`Current Scene: ${sceneBits.join(' | ')}`);
  }
  if (hasToday) {
    const activeHeading = rolled.activeWindowStartDate
      ? `Active Events (${rolled.activeWindowStartDate} -> ${rolled.todayDate})`
      : `Today (${rolled.todayDate})`;
    lines.push(`${activeHeading}: ${timelineEvents.join(' -> ')}`);
  }
  if (parsedToday.notedInfo.length > 0) {
    lines.push(`Active Noted Details:\n${parsedToday.notedInfo.slice(0, 6).map((item) => `- ${compactTimelineText(item, 140)}`).join('\n')}`);
  }
  const combinedPlans = Array.from(
    new Set([
      ...parsedToday.plans,
      ...(Array.isArray(rolled.yesterdayPendingPlans) ? rolled.yesterdayPendingPlans : []),
    ].map((p) => p.trim()).filter(Boolean))
  ).slice(0, 6);
  if (combinedPlans.length > 0) {
    lines.push(`Open Plans & Carried-Over Threads:\n${combinedPlans.map((plan) => `- ${compactTimelineText(plan, 120)}`).join('\n')}`);
  }
  if (hasYesterday) {
    const isDayBefore = getDaysBetween(rolled.yesterdayDate!, rolled.todayDate) >= 2;
    lines.push(`${isDayBefore ? 'Day Before Yesterday' : 'Earlier Day'} (${rolled.yesterdayDate}): ${rolled.yesterdaySummary}`);
  }
  if (parsedYesterday.notedInfo.length > 0) {
    lines.push(`Earlier Recap Noted Details:\n${parsedYesterday.notedInfo.slice(0, 4).map((item) => `- ${compactTimelineText(item, 140)}`).join('\n')}`);
  }
  if (rolled.userEditedAt) {
    lines.push(`(User verified/edited scene state at ${rolled.userEditedAt} — treat these facts as authoritative.)`);
  }
  lines.push(`RULE: Stay strictly consistent with your current location, pending move state, company, open plans, and recent 3-day events above so you never forget where you are or what happened over the last 3 days. Let it ground your replies naturally without mechanically reciting it.`);
  return lines.join('\n');
}

export function getChatSessionMemoryAnchorId(chat: Pick<Chat, 'messages'>): string | undefined {
  const active = (chat.messages || []).filter(m => !m.isDeleted);
  return active[active.length - 1]?.id;
}
