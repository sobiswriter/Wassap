import type { Chat, Message, SessionMemoryState } from '../types';
import { getDaysBetween, getLocalDateKey, normalizeDateKey } from './dates';

const MAX_TIMELINE_STEPS = 12;
const SCENE_SHIFT_CUE_PATTERN = /\b(went|going|go to|headed|heading|arrived|reached|came|coming|left|leaving|staying|stay|meet|met|meeting|sitting|walked|walking|drove|driving|cafe|coffee|college|university|school|class|apartment|flat|house|home|room|hostel|dorm|office|mall|park|restaurant|dinner|lunch|breakfast|bed|sleep|sleeping|wake|woke|alone|with you|with me|beside|next to|together|outside|indoors|train|bus|car|uber|cab)\b/i;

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
        yesterdayDate: normalizedPrev,
        yesterdaySummary: localYesterday || existing.yesterdaySummary,
        lastProcessedMessageId: existing.lastProcessedMessageId,
        messagesSinceAiSync: 0,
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

  // Gap > 1 day (or clock moved backwards): keep only Today fresh, discard older than Yesterday
  return {
    memory: {
      todayDate: normalizedToday,
      currentLocation: diffDays < 0 ? prevLocation : '',
      currentCompany: diffDays < 0 ? prevCompany : '',
      todayTimeline: [],
      yesterdayDate: undefined,
      yesterdaySummary: undefined,
      lastProcessedMessageId: existing.lastProcessedMessageId,
      messagesSinceAiSync: 0,
      userEditedAt: existing.userEditedAt,
      userEditedAfterMessageId: existing.userEditedAfterMessageId,
      userCorrectionNote: existing.userCorrectionNote,
      updatedAt: new Date().toISOString(),
    },
    rolledOver: true,
  };
}

function extractLocalSceneCues(
  messages: Message[],
  memory: SessionMemoryState,
  companionName: string
): SessionMemoryState {
  let nextLocation = memory.currentLocation;
  let nextCompany = memory.currentCompany;
  let nextTimeline = [...memory.todayTimeline];

  for (const msg of messages) {
    if (msg.isDeleted) continue;

    if (msg.call) {
      const outcomeLabel = msg.call.outcome === 'ended' ? `Voice call (${Math.max(1, Math.round((msg.call.duration || 0) / 60))}m)` : '';
      if (outcomeLabel) nextTimeline = appendTimelineStep(nextTimeline, outcomeLabel);
      continue;
    }

    if (msg.isEvent) {
      const eventStep = msg.eventTitle ? `Event: ${msg.eventTitle}` : compactTimelineText(msg.text || 'Shared event');
      nextTimeline = appendTimelineStep(nextTimeline, eventStep);
      continue;
    }

    const raw = (msg.text || '').trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();

    // Explicit place cues
    const placeMatch = raw.match(/\b(?:at|in|inside|arrived at|reached|went to|going to|heading to)\s+(?:the\s+|my\s+|his\s+|her\s+|our\s+)?([a-z][a-z\s'-]{2,26})(?:[.,!?\n]|$)/i);
    if (placeMatch) {
      const candidate = placeMatch[1].trim();
      if (!/^(moment|time|morning|night|evening|afternoon|all|least|first|last|all)$/i.test(candidate)) {
        nextLocation = compactTimelineText(candidate, 40);
      }
    } else if (/\b(at home|back home)\b/i.test(lower)) {
      nextLocation = 'Home';
    } else if (/\bmy apartment\b/i.test(lower)) {
      nextLocation = 'My apartment';
    } else if (/\b(his|her|your) apartment\b/i.test(lower)) {
      nextLocation = `${companionName}'s apartment`;
    }

    // Explicit company cues
    if (/\b(sitting next to|beside you|beside me|here with you|with me now|came over|hanging out together|in person)\b/i.test(lower)) {
      nextCompany = `With ${companionName} (together)`;
    } else if (/\b(alone|by myself|on my own|left alone)\b/i.test(lower)) {
      nextCompany = 'Alone';
    }

    if (SCENE_SHIFT_CUE_PATTERN.test(lower) && raw.length >= 8) {
      const speakerPrefix = msg.sender === 'me' ? `${companionName}: ` : '';
      nextTimeline = appendTimelineStep(nextTimeline, `${speakerPrefix}${compactTimelineText(raw, 52)}`);
    }
  }

  return {
    ...memory,
    currentLocation: nextLocation,
    currentCompany: nextCompany,
    todayTimeline: nextTimeline,
  };
}

export interface LocalSessionUpdateResult {
  memory: SessionMemoryState;
  unprocessedMessages: Message[];
  shouldAiSync: boolean;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
}

export function getUnprocessedSessionMessages(messages: Message[], memory: SessionMemoryState): Message[] {
  const active = (messages || []).filter(m => !m.isDeleted);
  const anchorId = memory.userEditedAfterMessageId || memory.lastProcessedMessageId;
  if (!anchorId) return active.slice(-10);
  const anchorIdx = active.findIndex(m => m.id === anchorId);
  if (anchorIdx === -1) return active.slice(-10);
  return active.slice(anchorIdx + 1);
}

/**
 * Applies zero-cost rollover, local event tracking, and cost-gating to decide whether
 * a tiny background AI extraction should run.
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
  const unprocessed = getUnprocessedSessionMessages(messages, memory);

  if (unprocessed.length === 0 && !rollover.rolledOver) {
    return { memory, unprocessedMessages: [], shouldAiSync: false };
  }

  const mode = options.mode || 'auto';
  const nonEventCount = unprocessed.filter(m => !m.call).length;
  const hasCue = unprocessed.some(m => m.isEvent || SCENE_SHIFT_CUE_PATTERN.test(m.text || ''));
  const rolloverNeedsSummary = Boolean(rollover.rolledOver && rollover.rolledOverFrom && rollover.rolledOverFrom.timeline.length >= 2);

  if (mode === 'local') {
    memory = extractLocalSceneCues(unprocessed, memory, companionName);
    const lastId = unprocessed[unprocessed.length - 1]?.id || memory.lastProcessedMessageId;
    return {
      memory: {
        ...memory,
        lastProcessedMessageId: lastId,
        messagesSinceAiSync: 0,
        updatedAt: new Date().toISOString(),
      },
      unprocessedMessages: unprocessed,
      shouldAiSync: false,
      rolledOverFrom: rollover.rolledOverFrom,
    };
  }

  // In Smart Auto mode, immediately capture deterministic [EVENT] & call steps at 0 tokens,
  // and only trigger micro-AI when batch/cue/rollover justifies the tiny call.
  const eventAndCallMessages = unprocessed.filter(m => m.isEvent || m.call);
  if (eventAndCallMessages.length > 0) {
    memory = extractLocalSceneCues(eventAndCallMessages, memory, companionName);
  }

  const shouldAiSync =
    rolloverNeedsSummary ||
    nonEventCount >= 8 ||
    (hasCue && nonEventCount >= 2);

  return {
    memory: {
      ...memory,
      messagesSinceAiSync: nonEventCount,
      updatedAt: new Date().toISOString(),
    },
    unprocessedMessages: unprocessed,
    shouldAiSync,
    rolledOverFrom: rollover.rolledOverFrom,
  };
}

export function buildSessionMemoryExtractorPrompt(args: {
  personaName: string;
  companionName: string;
  memory: SessionMemoryState;
  deltaMessages: Array<{ sender: string; senderName?: string; text: string; timestamp?: string; isEvent?: boolean; eventTitle?: string }>;
  rolledOverFrom?: RolloverResult['rolledOverFrom'];
}): string {
  const { personaName, companionName, memory, deltaMessages, rolledOverFrom } = args;

  const userCorrectionBlock = memory.userEditedAt
    ? `
USER AUTHORITATIVE CORRECTION (HIGHEST PRIORITY — DO NOT OVERRIDE):
The user manually inspected and corrected your session memory at ${memory.userEditedAt}${memory.userCorrectionNote ? ` (${memory.userCorrectionNote})` : ''} because an earlier tracking note was inaccurate.
Confirmed state from user:
- currentLocation: ${JSON.stringify(memory.currentLocation)}
- currentCompany: ${JSON.stringify(memory.currentCompany)}
- todayTimeline: ${JSON.stringify(memory.todayTimeline)}
- yesterdaySummary: ${JSON.stringify(memory.yesterdaySummary || '')}
CRITICAL GUARDRAIL: Accept the user's edited state as ground truth. Only incorporate NEW events/movements that occur inside DELTA MESSAGES below, strictly consistent with the user's correction. NEVER revert or contradict the user's edited fields.`
    : '';

  const rolloverBlock = rolledOverFrom
    ? `
DAY ROLLOVER EVENT:
Yesterday (${rolledOverFrom.date}) just ended. Yesterday's timeline was: ${JSON.stringify(rolledOverFrom.timeline)}. Ending scene was location=${JSON.stringify(rolledOverFrom.location)}, company=${JSON.stringify(rolledOverFrom.company)}.
Write a concise 1-2 sentence "yesterdaySummary" capturing what happened yesterday and where/with whom the day ended.`
    : '';

  const formattedDelta = deltaMessages.slice(-10).map(m => {
    const who = m.isEvent ? `[EVENT${m.eventTitle ? `: ${m.eventTitle}` : ''}]` : (m.sender === 'me' ? companionName : (m.senderName || personaName));
    const time = m.timestamp ? ` (${m.timestamp})` : '';
    return `${who}${time}: ${(m.text || '').slice(0, 240)}`;
  }).join('\n');

  return `You are a tiny, ultra-concise session memory tracker for an ongoing roleplay/chat between "${personaName}" and "${companionName}".
Maintain ONLY the rolling 2-day state (Today: ${memory.todayDate}${memory.yesterdayDate ? `, Yesterday: ${memory.yesterdayDate}` : ''}).
${userCorrectionBlock}
${rolloverBlock}

CURRENT TRACKED STATE:
${JSON.stringify({
  currentLocation: memory.currentLocation,
  currentCompany: memory.currentCompany,
  todayTimeline: memory.todayTimeline,
  yesterdaySummary: memory.yesterdaySummary || '',
})}

NEW DELTA MESSAGES (chronological):
${formattedDelta || '(No new text)'}

RULES:
1. Keep "todayTimeline" as short chronological event chips (3-8 words each, max 10 items), e.g. ["Texted about breakfast", "Went to college", "Got late for class", "At cafe sitting together"]. Merge redundant small talk; never copy full messages.
2. Update "currentLocation" (short phrase like "Cafe", "My apartment", "At college") and "currentCompany" (e.g. "With ${companionName} (in person)", "Alone (texting)") ONLY if clearly implied or changed in the new messages.
3. Keep "yesterdaySummary" unchanged unless DAY ROLLOVER EVENT is shown above (or empty on day rollover).
4. Return STRICT valid JSON only, no markdown fences or extra prose:
{"currentLocation":"...","currentCompany":"...","todayTimeline":["..."],"yesterdaySummary":"..."}`;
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
  const nextTimeline = Array.isArray(parsed.todayTimeline)
    ? parsed.todayTimeline
        .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        .map(item => compactTimelineText(item, 70))
        .slice(-MAX_TIMELINE_STEPS)
    : current.todayTimeline;
  const nextYesterdaySummary = typeof parsed.yesterdaySummary === 'string' && parsed.yesterdaySummary.trim()
    ? compactTimelineText(parsed.yesterdaySummary, 280)
    : current.yesterdaySummary;

  return {
    ...current,
    currentLocation: nextLocation,
    currentCompany: nextCompany,
    todayTimeline: nextTimeline,
    yesterdaySummary: current.yesterdayDate ? nextYesterdaySummary : undefined,
    lastProcessedMessageId: lastProcessedMessageId || current.lastProcessedMessageId,
    messagesSinceAiSync: 0,
    updatedAt: new Date().toISOString(),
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
  const hasToday = rolled.todayTimeline.length > 0;
  const hasYesterday = Boolean(rolled.yesterdayDate && rolled.yesterdaySummary?.trim());

  if (!hasLocation && !hasCompany && !hasToday && !hasYesterday) return undefined;

  const lines: string[] = [`[SESSION WORKING MEMORY — LAST 2 DAYS]`];
  if (hasLocation || hasCompany) {
    lines.push(`Current Scene: Location=${JSON.stringify(rolled.currentLocation || 'Not specified')} | Company=${JSON.stringify(rolled.currentCompany || 'Not specified')}`);
  }
  if (hasToday) {
    lines.push(`Today (${rolled.todayDate}): ${rolled.todayTimeline.join(' -> ')}`);
  }
  if (hasYesterday) {
    lines.push(`Yesterday (${rolled.yesterdayDate}): ${rolled.yesterdaySummary}`);
  }
  if (rolled.userEditedAt) {
    lines.push(`(User verified/edited scene state at ${rolled.userEditedAt} — treat these facts as authoritative.)`);
  }
  lines.push(`RULE: Stay strictly consistent with your current location, company, and recent events above so you never forget where you are or what happened today/yesterday. Let it ground your replies naturally without mechanically reciting it.`);
  return lines.join('\n');
}

export function getChatSessionMemoryAnchorId(chat: Pick<Chat, 'messages'>): string | undefined {
  const active = (chat.messages || []).filter(m => !m.isDeleted);
  return active[active.length - 1]?.id;
}
