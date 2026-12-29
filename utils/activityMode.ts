import type {
  ActiveActivitySession,
  ActiveGameState,
  ActivityChecklistItem,
  ActivityPresetId,
  ActivitySpatialBlueprint,
  ActivityVibeId,
  GameType,
} from '../types';

export interface ActivityPresetDef {
  id: ActivityPresetId;
  label: string;
  emoji: string;
  shortDesc: string;
  defaultVibe: ActivityVibeId;
  defaultStages: string[];
  defaultChecklist: string[];
  defaultSummary: string;
}

export const ACTIVITY_PRESETS: ActivityPresetDef[] = [
  {
    id: 'cafe',
    label: 'Cafe / Food',
    emoji: '☕',
    shortDesc: 'Coffee run, brunch, or street food spot',
    defaultVibe: 'cozy',
    defaultStages: ['Heading there', 'Ordering', 'Table hangout', 'Dessert / seconds', 'Wrapping up'],
    defaultChecklist: ['Pick a good corner seat', 'Order something to share', 'Try one new item'],
    defaultSummary: 'Out grabbing food or coffee together — relaxed table banter, smells, menu picks, and ambient chatter.',
  },
  {
    id: 'walk',
    label: 'Walk / Drive',
    emoji: '🚗',
    shortDesc: 'Evening stroll, sunset loop, or late-night drive',
    defaultVibe: 'chill',
    defaultStages: ['Setting off', 'Cruising / strolling', 'Scenic stop', 'Heading back'],
    defaultChecklist: ['Queue a good playlist', 'Pause at a scenic spot', 'Grab water or a snack'],
    defaultSummary: 'Moving together along the route — unhurried conversations, passing sights, breeze, and music vibes.',
  },
  {
    id: 'errands',
    label: 'Errands & Shop',
    emoji: '🛍️',
    shortDesc: 'Market run, mall browse, or quick chores',
    defaultVibe: 'playful',
    defaultStages: ['On the way', 'Browsing', 'Checkout line', 'Heading home'],
    defaultChecklist: ['Stick to the main list', 'Rate one impulse find', 'Grab a quick treat'],
    defaultSummary: 'Running everyday errands side by side — light teasing, picking options, and keeping boring waits fun.',
  },
  {
    id: 'trek',
    label: 'Day Out / Trek',
    emoji: '🥾',
    shortDesc: 'Trail hike, park day, museum, or city explore',
    defaultVibe: 'curious',
    defaultStages: ['Trailhead / start', 'Exploring', 'Viewpoint break', 'Golden hour', 'Back down'],
    defaultChecklist: ['Water & light snack', 'Reach the best viewpoint', 'Take one candid memory shot'],
    defaultSummary: 'An active day out exploring together — terrain, weather, viewpoints, little discoveries, and pacing breaks.',
  },
  {
    id: 'trip',
    label: 'Trip / Vacation',
    emoji: '🧳',
    shortDesc: 'Weekend getaway, road trip, or multi-stop adventure',
    defaultVibe: 'hype',
    defaultStages: ['Packing / transit', 'Arrived', 'Exploring spots', 'Local food', 'Wind down'],
    defaultChecklist: ['Check in & settle bags', 'Hit one signature spot', 'Try a local specialty', 'Catch the evening vibe'],
    defaultSummary: 'Traveling somewhere together — excited arrivals, unfamiliar streets, food discoveries, and shared keepsakes.',
  },
  {
    id: 'home',
    label: 'Home Hangout',
    emoji: '🛋️',
    shortDesc: 'Chilling in, cooking, music, or lazy afternoon',
    defaultVibe: 'cozy',
    defaultStages: ['Settling in', 'Main hangout', 'Snack break', 'Late wind down'],
    defaultChecklist: ['Make drinks or snacks', 'Put on background music', 'Get comfy'],
    defaultSummary: 'Hanging out at home in the same room — close, low-key comfort, small rituals, and easy conversation.',
  },
  {
    id: 'study',
    label: 'Study / Work',
    emoji: '📚',
    shortDesc: 'Focus sprint, cafe desk session, or late deadline',
    defaultVibe: 'chill',
    defaultStages: ['Setting up', 'Focus sprint', 'Short break', 'Final push'],
    defaultChecklist: ['Pick the top task', 'Finish one focused block', 'Stretch & hydrate'],
    defaultSummary: 'Working or studying side by side — gentle accountability, quiet companionship, and celebratory breaks.',
  },
  {
    id: 'custom',
    label: 'Custom',
    emoji: '✨',
    shortDesc: 'Name any outing, moment, or plan together',
    defaultVibe: 'chill',
    defaultStages: ['Getting started', 'In the moment', 'Break / pause', 'Wrapping up'],
    defaultChecklist: ['Set the mood', 'Enjoy the moment', 'Note a highlight'],
    defaultSummary: 'Spending time together doing whatever the user planned — grounded in natural presence and shared pacing.',
  },
];

export interface ActivityVibeDef {
  id: ActivityVibeId;
  label: string;
  cue: string;
}

export const ACTIVITY_VIBES: ActivityVibeDef[] = [
  { id: 'chill', label: 'Chill', cue: 'Unhurried, relaxed, easygoing presence.' },
  { id: 'playful', label: 'Playful', cue: 'Light teasing, spontaneous jokes, upbeat banter.' },
  { id: 'curious', label: 'Curious', cue: 'Notices small details, wonders aloud, asks fun observations.' },
  { id: 'cozy', label: 'Cozy', cue: 'Warm, grounded, comforting, close-in tone.' },
  { id: 'hype', label: 'Hype', cue: 'Excited, energetic, celebrates every highlight.' },
];

export interface GameDefinition {
  id: GameType;
  label: string;
  emoji: string;
  tagline: string;
  topicPlaceholder: string;
  rulesSummary: string;
}

export const GAME_DEFINITIONS: GameDefinition[] = [
  {
    id: '20-questions',
    label: '20 Questions',
    emoji: '❓',
    tagline: 'Yes/no guessing showdown',
    topicPlaceholder: 'Optional category (movies, food, objects...)',
    rulesSummary: 'Classic 20 Questions. Track the question number cleanly, give only fair yes/no/sometimes answers when holding the secret, and keep guesses playful and punchy.',
  },
  {
    id: 'truth-or-dare',
    label: 'Truth or Dare',
    emoji: '🔥',
    tagline: 'Playful truths & fun mini-dares',
    topicPlaceholder: 'Optional vibe (wholesome, chaotic, deep...)',
    rulesSummary: 'Keep truths engaging and personal-safe, and dares doable right where the user is (text, photo, quick action, or voice). Let players swap cleanly between Truth and Dare each round.',
  },
  {
    id: 'trivia',
    label: 'Trivia',
    emoji: '🧠',
    tagline: 'Quick-fire quiz battle',
    topicPlaceholder: 'Optional topic (cinema, music, cricket, sci-fi...)',
    rulesSummary: 'Ask one crisp question per turn (no wall of text), react naturally to right/wrong answers with playful banter, and keep an informal friendly score.',
  },
  {
    id: 'story-builder',
    label: 'Story Builder',
    emoji: '📖',
    tagline: 'Co-write a wild scene line by line',
    topicPlaceholder: 'Optional setting (rainy train, haunted mall...)',
    rulesSummary: 'Alternate short vivid story beats (1-3 sentences each) that build straight off the previous line with twists, humor, or mood. Keep the story moving naturally.',
  },
  {
    id: 'word-chain',
    label: 'Word Chain',
    emoji: '🔤',
    tagline: 'Last-letter rapid word link',
    topicPlaceholder: 'Optional theme (food, travel, anime, anything...)',
    rulesSummary: 'Respond with one fresh word starting with the LAST letter of the previous word (no repeats!). Add a tiny playful reaction alongside the word, then hand the turn back.',
  },
];

export const getActivityPreset = (id: ActivityPresetId): ActivityPresetDef =>
  ACTIVITY_PRESETS.find((p) => p.id === id) || ACTIVITY_PRESETS[ACTIVITY_PRESETS.length - 1];

export const getActivityVibe = (id: ActivityVibeId): ActivityVibeDef =>
  ACTIVITY_VIBES.find((v) => v.id === id) || ACTIVITY_VIBES[0];

export const getGameDefinition = (id: GameType): GameDefinition =>
  GAME_DEFINITIONS.find((g) => g.id === id) || GAME_DEFINITIONS[0];

const makeId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

const cleanLine = (value: unknown, maxLen: number): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);

const makeChecklistItems = (items: string[]): ActivityChecklistItem[] =>
  items
    .map((text) => cleanLine(text, 90))
    .filter(Boolean)
    .slice(0, 8)
    .map((text, idx) => ({
      id: `chk_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      text,
      done: false,
    }));

export function buildFallbackActivityBlueprint(
  presetId: ActivityPresetId,
  location?: string,
  customTitle?: string
): ActivitySpatialBlueprint {
  const preset = getActivityPreset(presetId);
  const place = cleanLine(location, 80);
  const title = cleanLine(customTitle, 80) || preset.label;
  return {
    settingSummary: place
      ? `${title} at ${place}. ${preset.defaultSummary}`
      : `${title}. ${preset.defaultSummary}`,
    localFlavor: place
      ? [`${place} atmosphere`, 'Natural lighting & crowd vibe', 'Little spots worth pausing at']
      : ['Ambient sounds & mood', 'Shared pacing & small details'],
    stages: [...preset.defaultStages],
    checklist: makeChecklistItems(preset.defaultChecklist),
    grounded: false,
    source: 'preset',
    updatedAt: new Date().toISOString(),
  };
}

export function parseActivityBlueprintJson(
  rawText: string,
  fallback: ActivitySpatialBlueprint,
  source: 'ai-grounded' | 'ai' = 'ai',
  grounded = false
): ActivitySpatialBlueprint {
  const text = String(rawText || '').trim();
  if (!text) return fallback;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return fallback;

  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    if (!parsed || typeof parsed !== 'object') return fallback;

    const settingSummary = cleanLine((parsed as any).settingSummary, 320) || fallback.settingSummary;
    const rawFlavor = Array.isArray((parsed as any).localFlavor) ? (parsed as any).localFlavor : [];
    const localFlavor = rawFlavor
      .map((s: unknown) => cleanLine(s, 100))
      .filter(Boolean)
      .slice(0, 6);

    const rawStages = Array.isArray((parsed as any).stages) ? (parsed as any).stages : [];
    const stages = rawStages
      .map((s: unknown) => cleanLine(s, 48))
      .filter(Boolean)
      .slice(0, 6);

    const rawChecklist = Array.isArray((parsed as any).checklist) ? (parsed as any).checklist : [];
    const checklistTexts = rawChecklist
      .map((item: unknown) => {
        if (typeof item === 'string') return cleanLine(item, 90);
        if (item && typeof item === 'object') return cleanLine((item as any).text, 90);
        return '';
      })
      .filter(Boolean)
      .slice(0, 6);

    return {
      settingSummary,
      localFlavor: localFlavor.length > 0 ? localFlavor : fallback.localFlavor,
      stages: stages.length >= 2 ? stages : fallback.stages,
      checklist: checklistTexts.length > 0 ? makeChecklistItems(checklistTexts) : fallback.checklist,
      grounded,
      source,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

export function createActivitySession(input: {
  presetId: ActivityPresetId;
  title?: string;
  location?: string;
  coordinates?: { lat: number; lng: number };
  vibe?: ActivityVibeId;
  notes?: string;
  blueprint?: ActivitySpatialBlueprint;
}): ActiveActivitySession {
  const preset = getActivityPreset(input.presetId);
  const title = cleanLine(input.title, 80) || preset.label;
  const location = cleanLine(input.location, 100) || undefined;
  const bp = input.blueprint || buildFallbackActivityBlueprint(input.presetId, location, title);
  const nowIso = new Date().toISOString();

  return {
    id: makeId('act'),
    presetId: input.presetId,
    title,
    location,
    coordinates: input.coordinates,
    vibe: input.vibe || preset.defaultVibe,
    startedAt: nowIso,
    stageIndex: 0,
    stages: bp.stages.length > 0 ? [...bp.stages] : [...preset.defaultStages],
    checklist: bp.checklist.map((item) => ({ ...item })),
    spatialSummary: cleanLine(bp.settingSummary, 340) || preset.defaultSummary,
    localFlavor: bp.localFlavor.slice(0, 6),
    grounded: Boolean(bp.grounded),
    notes: cleanLine(input.notes, 200) || undefined,
    updatedAt: nowIso,
  };
}

export function setActivityStage(session: ActiveActivitySession, nextIndex: number): ActiveActivitySession {
  const max = Math.max(0, session.stages.length - 1);
  const clamped = Math.max(0, Math.min(max, Math.floor(nextIndex)));
  return {
    ...session,
    stageIndex: clamped,
    updatedAt: new Date().toISOString(),
  };
}

export function toggleActivityChecklistItem(session: ActiveActivitySession, itemId: string): ActiveActivitySession {
  return {
    ...session,
    checklist: session.checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    ),
    updatedAt: new Date().toISOString(),
  };
}

export function addActivityChecklistItem(session: ActiveActivitySession, text: string): ActiveActivitySession {
  const cleaned = cleanLine(text, 90);
  if (!cleaned || session.checklist.length >= 12) return session;
  return {
    ...session,
    checklist: [...session.checklist, { id: makeId('chk'), text: cleaned, done: false }],
    updatedAt: new Date().toISOString(),
  };
}

export function removeActivityChecklistItem(session: ActiveActivitySession, itemId: string): ActiveActivitySession {
  return {
    ...session,
    checklist: session.checklist.filter((item) => item.id !== itemId),
    updatedAt: new Date().toISOString(),
  };
}

export function formatElapsedDuration(startedAtIso: string, nowMs = Date.now()): string {
  const startMs = Date.parse(startedAtIso);
  if (!Number.isFinite(startMs)) return '0m';
  const totalMinutes = Math.max(0, Math.floor((nowMs - startMs) / 60000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

/**
 * Compact ~120-200 token context block injected on every turn while "With Me" mode is active.
 */
export function buildActivityContextPrompt(
  session?: ActiveActivitySession | null,
  nowMs = Date.now()
): string | undefined {
  if (!session) return undefined;
  const preset = getActivityPreset(session.presetId);
  const vibe = getActivityVibe(session.vibe);
  const stage = session.stages[session.stageIndex] || session.stages[0] || 'In the moment';
  const elapsed = formatElapsedDuration(session.startedAt, nowMs);
  const doneItems = session.checklist.filter((i) => i.done).map((i) => i.text);
  const pendingItems = session.checklist.filter((i) => !i.done).map((i) => i.text);

  const lines: string[] = [
    `[WITH ME MODE — ACTIVE SHARED ACTIVITY]`,
    `Activity: ${session.title} (${preset.label})${session.location ? ` @ ${session.location}` : ''}`,
    `Elapsed: ${elapsed} together | Stage: "${stage}" (${session.stageIndex + 1}/${Math.max(1, session.stages.length)}) | Vibe: ${vibe.label} (${vibe.cue})`,
    `Setting: ${session.spatialSummary}`,
  ];
  if (session.localFlavor.length > 0) {
    lines.push(`Local cues: ${session.localFlavor.slice(0, 5).join('; ')}`);
  }
  if (doneItems.length > 0) {
    lines.push(`Done so far: ${doneItems.join('; ')}`);
  }
  if (pendingItems.length > 0) {
    lines.push(`Still ahead: ${pendingItems.join('; ')}`);
  }
  if (session.notes) {
    lines.push(`User note: ${session.notes}`);
  }
  lines.push(
    `Be present RIGHT beside the user using natural spatial common sense and elapsed time pacing — never robotically announce timers, checklists, or mode labels. React like you are genuinely sharing this moment together.`
  );
  return lines.join('\n');
}

export function buildActivityEndMemoryTile(
  session: ActiveActivitySession,
  nowMs = Date.now()
): string {
  const elapsed = formatElapsedDuration(session.startedAt, nowMs);
  const where = session.location ? `${session.title} at ${session.location}` : session.title;
  const done = session.checklist.filter((i) => i.done).map((i) => i.text).slice(0, 3);
  const suffix = done.length > 0 ? ` — ${done.join(', ')}` : '';
  return `[Today] Spent ${elapsed} together: ${where}${suffix}`.slice(0, 180);
}

export function createGameState(input: {
  gameType: GameType;
  topic?: string;
  starterRole?: 'persona' | 'user';
}): ActiveGameState {
  const nowIso = new Date().toISOString();
  return {
    id: makeId('game'),
    gameType: input.gameType,
    topic: cleanLine(input.topic, 80) || undefined,
    starterRole: input.starterRole || 'persona',
    round: 1,
    startedAt: nowIso,
    updatedAt: nowIso,
  };
}

export function bumpGameRound(game: ActiveGameState, delta = 1): ActiveGameState {
  return {
    ...game,
    round: Math.max(1, game.round + delta),
    updatedAt: new Date().toISOString(),
  };
}

export function buildGameOpeningMessage(game: ActiveGameState): string {
  const def = getGameDefinition(game.gameType);
  const topicSuffix = game.topic ? ` (${game.topic})` : '';
  if (game.starterRole === 'user') {
    return `${def.emoji} Let's play ${def.label}${topicSuffix}! I'll go first — ready?`;
  }
  return `${def.emoji} Let's play ${def.label}${topicSuffix}! You kick it off!`;
}

export function buildGameContextPrompt(game?: ActiveGameState | null): string | undefined {
  if (!game) return undefined;
  const def = getGameDefinition(game.gameType);
  const lines = [
    `[ACTIVE IN-CHAT GAME]`,
    `Game: ${def.label} | Round: ${game.round}${game.topic ? ` | Theme/Topic: ${game.topic}` : ''}`,
    `Who starts: ${game.starterRole === 'user' ? 'User goes first' : 'Persona kicks off the first question/prompt/word'}`,
    `Rules: ${def.rulesSummary}`,
    `Stay in-character, keep each turn concise and fun like real WhatsApp texting, and do not break the fourth wall with JSON or rulebooks.`,
  ];
  return lines.join('\n');
}
