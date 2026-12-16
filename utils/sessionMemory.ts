import type { Chat, Message, PendingLocationTransition, PermaMemoryItem, SessionMemoryState } from '../types';
import { getDaysBetween, getLocalDateKey, normalizeDateKey } from './dates';
import {
  sanitizePermaCategory,
  sanitizePermaRecurrence,
  type PermaMemoryCandidate,
} from './permaMemory';

const MAX_TIMELINE_STEPS = 12;
const ACUTE_WINDOW_MESSAGES = 20;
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
  };
}

/**
 * Enforces the strict 2-day rolling window (Today + Yesterday max).
 * When the calendar date advances by 1 day, Today's timeline rolls into Yesterday's compact summary.
 * When >1 day has elapsed, stale yesterday data older than 1 day is automatically pruned.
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
  const prevTimeline = Array.isArray(existing.todayTimeline) ? existing.todayTimeline : [];
  const prevLocation = existing.currentLocation || '';
  const prevCompany = existing.currentCompany || '';

  if (diffDays === 1) {
    const localYesterday = buildLocalYesterdaySummary(prevTimeline, prevLocation, prevCompany);
    return {
      memory: {
        todayDate: normalizedToday,
        currentLocation: prevLocation,
        currentCompany: prevCompany,
        todayTimeline: [],
        pendingTransition: undefined,
        yesterdayDate: normalizedPrev,
        yesterdaySummary: localYesterday || existing.yesterdaySummary,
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
        timeline: prevTimeline,
        location: prevLocation,
        company: prevCompany,
      },
    };
  }

  return {
    memory: {
      todayDate: normalizedToday,
      currentLocation: diffDays < 0 ? prevLocation : '',
      currentCompany: diffDays < 0 ? prevCompany : '',
      todayTimeline: [],
      pendingTransition: undefined,
      yesterdayDate: undefined,
      yesterdaySummary: undefined,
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
  acuteMessages: Message[];
  yesterdayMessages: Message[];
  shouldAiSync: boolean;
  needsYesterdayAiReview: boolean;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
}

export function getAcuteWindowMessages(
  messages: Message[],
  memory?: SessionMemoryState
): Message[] {
  const active = (messages || []).filter(m => !m.isDeleted);
  const editIdx = memory?.userEditedAfterMessageId
    ? active.findIndex(m => m.id === memory.userEditedAfterMessageId)
    : -1;
  const scoped = editIdx >= 0 ? active.slice(editIdx + 1) : active;
  return scoped.slice(-ACUTE_WINDOW_MESSAGES);
}

export function getYesterdayMessagesForReview(
  messages: Message[],
  yesterdayDate?: string
): Message[] {
  if (!yesterdayDate) return [];
  const normY = normalizeDateKey(yesterdayDate, '');
  if (!normY) return [];
  return (messages || []).filter(m => {
    if (!m || m.isDeleted || !m.date) return false;
    return normalizeDateKey(m.date, '') === normY;
  });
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

  if (anchorKind === 'ai' && !memory.lastAiSyncedMessageId && editIdx === -1) {
    // First AI sync starts from up to last 30 messages (or everything since user edit if edited)
    return active.slice(-30);
  }

  const maxIdx = Math.max(editIdx, processedIdx);
  if (maxIdx === -1) return active.slice(-120);
  return active.slice(maxIdx + 1);
}

/**
 * Applies zero-cost rollover, immediate user-first local event tracking (in BOTH auto & local modes),
 * automatic 2-day Yesterday backfill when initializing on multi-day chats, and cost-gating for Smart Auto AI.
 */
export function applyLocalSessionUpdate(
  existing: SessionMemoryState | undefined,
  messages: Message[],
  todayDate: string,
  options: {
    mode?: 'auto' | 'local';
    companionName?: string;
    personaName?: string;
  } = {}
): LocalSessionUpdateResult {
  const rollover = rolloverSessionMemory(existing, todayDate);
  let memory = rollover.memory;
  const companionName = options.companionName || 'User';
  const mode = options.mode || 'auto';
  const localUnprocessed = getUnprocessedSessionMessages(messages, memory, 'local');
  const aiUnprocessed = mode === 'auto' ? getUnprocessedSessionMessages(messages, memory, 'ai') : localUnprocessed;
  const acuteMessages = getAcuteWindowMessages(messages, memory);
  const yesterdayMessages = memory.yesterdayDate ? getYesterdayMessagesForReview(messages, memory.yesterdayDate) : [];
  const needsYesterdayAiReview = Boolean(
    mode === 'auto' &&
    memory.yesterdayDate &&
    memory.yesterdayReviewDate !== memory.yesterdayDate &&
    yesterdayMessages.length >= 2
  );

  if (localUnprocessed.length === 0 && aiUnprocessed.length === 0 && !rollover.rolledOver && !needsYesterdayAiReview) {
    return {
      memory,
      unprocessedMessages: [],
      acuteMessages,
      yesterdayMessages,
      shouldAiSync: false,
      needsYesterdayAiReview: false,
    };
  }

  const nowIso = new Date().toISOString();
  if (localUnprocessed.length > 0) {
    // If bootstrapping without a yesterday summary on a multi-day chat containing both Yesterday and Today messages,
    // backfill Yesterday Recap automatically before processing Today's messages.
    const normalizedToday = normalizeDateKey(todayDate, getLocalDateKey());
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

  if (mode === 'local') {
    return {
      memory: {
        ...memory,
        messagesSinceAiSync: 0,
      },
      unprocessedMessages: localUnprocessed,
      acuteMessages,
      yesterdayMessages,
      shouldAiSync: false,
      needsYesterdayAiReview: false,
      rolledOverFrom: rollover.rolledOverFrom,
    };
  }

  const aiDelta = aiUnprocessed.length > 0 ? aiUnprocessed : localUnprocessed;
  const aiNonEventCount = aiDelta.filter(m => !m.call).length;
  const hasCue = aiDelta.some(
    m =>
      m.isEvent ||
      SCENE_SHIFT_CUE_PATTERN.test(m.text || '') ||
      PERMA_CUE_PATTERN.test(m.text || '')
  );
  const rolloverNeedsSummary = Boolean(rollover.rolledOver && rollover.rolledOverFrom && rollover.rolledOverFrom.timeline.length >= 2);

  // Hybrid Acute Trigger: every 2–4 messages (or >=2 whenever scene, plan, promise or date cues occur),
  // while reading the full last-20 conversation window cleanly on every sync.
  const shouldAiSync =
    rolloverNeedsSummary ||
    aiNonEventCount >= 4 ||
    (Boolean(memory.pendingTransition) && aiNonEventCount >= 2) ||
    (hasCue && aiNonEventCount >= 2);

  return {
    memory: {
      ...memory,
      messagesSinceAiSync: aiNonEventCount,
      updatedAt: nowIso,
    },
    unprocessedMessages: aiDelta,
    acuteMessages,
    yesterdayMessages,
    shouldAiSync,
    needsYesterdayAiReview,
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
  const { personaName, companionName, memory, deltaMessages, rolledOverFrom, existingPermaMemories } = args;

  const userCorrectionBlock = memory.userEditedAt
    ? `
USER AUTHORITATIVE CORRECTION (HIGHEST PRIORITY — DO NOT OVERRIDE):
The user manually inspected and corrected your session memory at ${memory.userEditedAt}${memory.userCorrectionNote ? ` (${memory.userCorrectionNote})` : ''} because an earlier tracking note was inaccurate.
Confirmed state from user:
- currentLocation: ${JSON.stringify(memory.currentLocation)}
- currentCompany: ${JSON.stringify(memory.currentCompany)}
- todayTimeline: ${JSON.stringify(memory.todayTimeline)}
- pendingTransition: ${JSON.stringify(memory.pendingTransition || null)}
- yesterdaySummary: ${JSON.stringify(memory.yesterdaySummary || '')}
CRITICAL GUARDRAIL: Accept the user's edited state as ground truth. Only incorporate NEW events/movements that occur inside RECENT MESSAGES below, strictly consistent with the user's correction. NEVER revert or contradict the user's edited fields.`
    : '';

  const rolloverBlock = rolledOverFrom
    ? `
DAY ROLLOVER EVENT:
Yesterday (${rolledOverFrom.date}) just ended. Yesterday's timeline was: ${JSON.stringify(rolledOverFrom.timeline)}. Ending scene was location=${JSON.stringify(rolledOverFrom.location)}, company=${JSON.stringify(rolledOverFrom.company)}.
Write a concise 1-2 sentence "yesterdaySummary" capturing what happened yesterday and where/with whom the day ended.`
    : '';

  const existingPermaBlock = (existingPermaMemories && existingPermaMemories.length > 0)
    ? `
ALREADY KNOWN PERMANENT FACTS & DATES (do NOT repeat these unless adding a missing concrete date):
${existingPermaMemories.slice(0, 20).map(p => `- ${p.text}${p.eventDate ? ` (${p.eventDate})` : ''}`).join('\n')}`
    : '';

  const formattedDelta = deltaMessages.slice(-20).map(m => {
    const who = m.isEvent ? `[EVENT${m.eventTitle ? `: ${m.eventTitle}` : ''}]` : (m.sender === 'me' ? `${companionName} (USER)` : `${m.senderName || personaName} (PERSONA)`);
    const time = m.timestamp ? ` (${m.timestamp})` : '';
    return `${who}${time}: ${(m.text || '').slice(0, 260)}`;
  }).join('\n');

  return `You are an acute human-memory tracker maintaining realistic working continuity AND long-term remembrance for "${personaName}" & "${companionName}".
Maintain the rolling 2-day state (Today: ${memory.todayDate}${memory.yesterdayDate ? `, Yesterday: ${memory.yesterdayDate}` : ''}).
${userCorrectionBlock}
${rolloverBlock}
${existingPermaBlock}

CURRENT TRACKED STATE:
${JSON.stringify({
  currentLocation: memory.currentLocation,
  currentCompany: memory.currentCompany,
  pendingTransition: memory.pendingTransition || null,
  todayTimeline: memory.todayTimeline,
  yesterdaySummary: memory.yesterdaySummary || '',
})}

RECENT CONVERSATION WINDOW (UP TO LAST 20 MESSAGES — chronological):
${formattedDelta || '(No new text)'}

EVIDENCE PRIORITY, SCENE & PASSIVE PERMANENT MEMORY RULES:
1. STRICT EVIDENCE PRIORITY: Determine scene updates first from (1) ${companionName} (USER) messages and [EVENT] entries; if still undetermined, check (2) ${personaName} (PERSONA) messages; otherwise rely on (3) existing tracked state/history.
2. TWO-STAGE LOCATION VERDICT (DO NOT TELEPORT ON MERE PROPOSALS):
   - If someone only PROPOSES or mentions heading to a place (e.g. "let's go to my place", "wanna go to X?") and has NOT arrived yet, keep "currentLocation" as the CURRENT place and set "pendingTransition": {"destination":"...","proposedBy":"me","turnsObserved":1}.
   - If "pendingTransition" was already set: clear it (null) if rejected/postponed; promote it to "currentLocation" (and set pendingTransition: null) ONLY if arrival is confirmed ("we're here", "walked in", [EVENT]) OR 2-3 turns have passed smoothly with no objection (otherwise increment turnsObserved).
   - If arrival/presence at a new place is explicitly stated right now ("we're at X", "just got to X"), update "currentLocation" immediately and set "pendingTransition": null.
   - Infer "currentLocation" (e.g. "Home / Indoors", "Cafe", "College") and "currentCompany" (e.g. "With ${companionName} (together)", "Alone (texting)") from natural conversational cues whenever present rather than leaving them blank.
3. Keep "todayTimeline" as short chronological event title chips (3-7 words each, e.g. "Checked in via text", "Studying at cafe together", max 10 items). Never copy raw chat prefixes or truncated quotes.
4. Keep "yesterdaySummary" unchanged unless DAY ROLLOVER EVENT is shown above.
5. PASSIVE PERMA-MEMORY CAPTURE ("permaMemories"): ONLY extract genuinely lasting facts worth remembering weeks/months later — birthdays, anniversaries, upcoming exams/trips/appointments (resolve relative dates like "tomorrow" relative to Today ${memory.todayDate} into YYYY-MM-DD when possible!), explicit promises/commitments, allergies, core likes/dislikes, or life milestones. Return [] when none appear (ignore temporary moods, outfits, or casual meals).
6. Return STRICT valid JSON only, no markdown fences:
{"currentLocation":"...","currentCompany":"...","pendingTransition":null,"todayTimeline":["..."],"yesterdaySummary":"...","permaMemories":[{"text":"...","category":"date|promise|fact|preference|milestone","eventDate":"YYYY-MM-DD|null","recurrence":"none|yearly|monthly"}]}`;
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
  const { personaName, companionName, yesterdayDate, todayDate, yesterdayMessages, rolledOverFrom, existingPermaMemories } = args;
  const maxTotalChars = 26000;
  const formattedLines = (yesterdayMessages || []).map(m => {
    const who = m.isEvent ? `[EVENT${m.eventTitle ? `: ${m.eventTitle}` : ''}]` : (m.sender === 'me' ? `${companionName} (USER)` : `${m.senderName || personaName} (PERSONA)`);
    const time = m.timestamp ? ` [${m.timestamp}]` : '';
    return `${who}${time}: ${(m.text || '').slice(0, 420)}`;
  });

  // Preserve beginning, middle highlight, and late evening within Vercel payload budget
  let transcriptText = formattedLines.join('\n');
  if (transcriptText.length > maxTotalChars && formattedLines.length > 30) {
    const head = formattedLines.slice(0, Math.floor(formattedLines.length * 0.28));
    const tail = formattedLines.slice(-Math.floor(formattedLines.length * 0.52));
    transcriptText = [...head, '... (earlier afternoon trimmed for compactness) ...', ...tail].join('\n').slice(0, maxTotalChars);
  }

  const timelineHint = rolledOverFrom
    ? `\nQuick timeline tracked yesterday: ${JSON.stringify(rolledOverFrom.timeline)} (Ending location=${JSON.stringify(rolledOverFrom.location)}, company=${JSON.stringify(rolledOverFrom.company)})`
    : '';
  const knownPerma = (existingPermaMemories && existingPermaMemories.length > 0)
    ? `\nALREADY STORED PERMANENT MEMORIES (do NOT duplicate):\n${existingPermaMemories.slice(0, 25).map(p => `- ${p.text}${p.eventDate ? ` (${p.eventDate})` : ''}`).join('\n')}`
    : '';

  return `You are conducting a morning Start-of-Day Memory Consolidation for "${personaName}" reflecting on ALL of Yesterday (${yesterdayDate}, before Today ${todayDate}).
Read Yesterday's full conversation cleanly and distill human-like long-term continuity.${timelineHint}${knownPerma}

YESTERDAY'S CONVERSATION (${yesterdayDate}):
${transcriptText || '(Quiet day with minimal text)'}

INSTRUCTIONS:
1. "yesterdaySummary": Write 2-3 clear, natural, plain sentences summarizing ONLY the key things that happened yesterday, how it felt, any promises/plans or upcoming dates agreed for later, and specifically where & with whom the day ended.
2. "endingLocation": Short label of the physical location where Yesterday ended (e.g. "${companionName}'s apartment", "Home / Indoors", "Cafe") — prioritize User's explicit cues first.
3. "endingCompany": Short label (e.g. "With ${companionName} (together)", "Alone (texting)").
4. "pendingPlans": 0-4 ultra-brief reminders/unresolved plans carried from Yesterday into Today (e.g. "Math exam today morning", "Promised to watch movie tonight").
5. "permaMemories": Extract genuinely permanent facts, recurring dates/birthdays/anniversaries, scheduled upcoming events (resolve into YYYY-MM-DD from Yesterday ${yesterdayDate}), core preferences, or serious promises mentioned yesterday. Omit trivial everyday fluff.

Return STRICT valid JSON only, no markdown fences:
{"yesterdaySummary":"...","endingLocation":"...","endingCompany":"...","pendingPlans":["..."],"permaMemories":[{"text":"...","category":"date|promise|fact|preference|milestone","eventDate":"YYYY-MM-DD|null","recurrence":"none|yearly|monthly"}]}`;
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
  reviewSource: 'ai-hydrogen' | 'local' = 'ai-hydrogen'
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

  return {
    ...current,
    yesterdayDate: reviewedDate,
    yesterdaySummary: summary,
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
  const parsedTimeline = Array.isArray(parsed.todayTimeline)
    ? parsed.todayTimeline
        .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        .map(item => compactTimelineText(item, 70))
        .slice(-MAX_TIMELINE_STEPS)
    : current.todayTimeline;
  const nextTimeline = parsedTimeline.length > 0 || current.todayTimeline.length === 0 ? parsedTimeline : current.todayTimeline;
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
    yesterdaySummary: current.yesterdayDate ? nextYesterdaySummary : undefined,
    lastProcessedMessageId: lastProcessedMessageId || current.lastProcessedMessageId,
    lastAiSyncedMessageId: lastProcessedMessageId || current.lastAiSyncedMessageId,
    messagesSinceAiSync: 0,
    lastSyncedAt: nowIso,
    lastSyncSource: 'auto-ai',
    updatedAt: nowIso,
  };
}

/**
 * Formats the compact 2-day rolling working memory block injected into persona prompts.
 * Returns undefined when no scene/activity state exists yet (zero extra tokens on fresh chats).
 */
export function buildSessionMemoryContextBlock(
  memory: SessionMemoryState | undefined,
  todayDate: string,
  enabled = true
): string | undefined {
  if (!enabled || !memory) return undefined;
  const rolled = rolloverSessionMemory(memory, todayDate).memory;
  const hasLocation = Boolean(rolled.currentLocation?.trim());
  const hasCompany = Boolean(rolled.currentCompany?.trim());
  const hasPending = Boolean(rolled.pendingTransition?.destination?.trim());
  const hasToday = rolled.todayTimeline.length > 0;
  const hasYesterday = Boolean(rolled.yesterdayDate && rolled.yesterdaySummary?.trim());
  const hasYesterdayPlans = Array.isArray(rolled.yesterdayPendingPlans) && rolled.yesterdayPendingPlans.length > 0;

  if (!hasLocation && !hasCompany && !hasPending && !hasToday && !hasYesterday && !hasYesterdayPlans) return undefined;

  const lines: string[] = [`[SESSION WORKING MEMORY — LAST 2 DAYS]`];
  if (hasLocation || hasCompany || hasPending) {
    const pendingNote = hasPending
      ? ` (Pending move discussed -> "${rolled.pendingTransition!.destination}", not arrived yet)`
      : '';
    lines.push(`Current Scene: Location=${JSON.stringify(rolled.currentLocation || 'Not specified')}${pendingNote} | Company=${JSON.stringify(rolled.currentCompany || 'Not specified')}`);
  }
  if (hasToday) {
    lines.push(`Today (${rolled.todayDate}): ${rolled.todayTimeline.join(' -> ')}`);
  }
  if (hasYesterday) {
    lines.push(`Yesterday (${rolled.yesterdayDate}): ${rolled.yesterdaySummary}`);
  }
  if (hasYesterdayPlans) {
    lines.push(`Carried over from Yesterday: ${rolled.yesterdayPendingPlans!.join(' | ')}`);
  }
  if (rolled.userEditedAt) {
    lines.push(`(User verified/edited scene state at ${rolled.userEditedAt} — treat these facts as authoritative.)`);
  }
  lines.push(`RULE: Stay strictly consistent with your current location, pending move state, company, and recent events above so you never forget where you are or what happened today/yesterday. Let it ground your replies naturally without mechanically reciting it.`);
  return lines.join('\n');
}

export function getChatSessionMemoryAnchorId(chat: Pick<Chat, 'messages'>): string | undefined {
  const active = (chat.messages || []).filter(m => !m.isDeleted);
  return active[active.length - 1]?.id;
}
