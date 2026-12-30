import type {
  HomeBoardItem,
  HomeCommStyle,
  HomeIndicatorStyle,
  HomeLifeConfig,
  HomeProximity,
  HomeRoomConfig,
  HomeTypeId,
} from '../types';

export const HOME_ROOM_PHOTO_KEY_PREFIX = 'home_room_';
export const HOME_BOARD_MAX_ITEMS = 6;
export const HOME_CHECKIN_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours default
export const DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS = 4;
export const MIN_HOME_CHECKIN_COOLDOWN_HOURS = 0.25; // 15 minutes minimum
export const MAX_HOME_CHECKIN_COOLDOWN_HOURS = 48;
export const HOME_CHECKIN_COOLDOWN_PRESETS = [0.5, 1, 2, 4, 6, 12, 24] as const;
export const HOME_CHECKIN_USER_IDLE_MS = 90 * 60 * 1000; // 90 minutes quiet before nudge

export function resolveHomeCheckInCooldownHours(homeLife?: Pick<HomeLifeConfig, 'autoCheckInCooldownHours'> | null): number {
  const raw = homeLife?.autoCheckInCooldownHours;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS;
  }
  return Math.min(MAX_HOME_CHECKIN_COOLDOWN_HOURS, Math.max(MIN_HOME_CHECKIN_COOLDOWN_HOURS, Math.round(raw * 100) / 100));
}

export function getHomeCheckInCooldownMs(homeLife?: Pick<HomeLifeConfig, 'autoCheckInCooldownHours'> | null): number {
  return Math.round(resolveHomeCheckInCooldownHours(homeLife) * 60 * 60 * 1000);
}

export function formatHomeCheckInCooldown(hours: number): string {
  const safe = resolveHomeCheckInCooldownHours({ autoCheckInCooldownHours: hours });
  if (safe < 1) return `${Math.round(safe * 60)}m`;
  return Number.isInteger(safe) ? `${safe}h` : `${safe}h`;
}

export const getHomeRoomPhotoMediaId = (chatId: string, roomId: string): string =>
  `${HOME_ROOM_PHOTO_KEY_PREFIX}${chatId}_${roomId}`;

export const HOME_TYPES: Array<{ id: HomeTypeId; label: string; emoji: string; rooms: Array<{ id: string; name: string }> }> = [
  {
    id: 'studio',
    label: 'Studio',
    emoji: '🛋️',
    rooms: [
      { id: 'studio-main', name: 'Studio Room' },
      { id: 'kitchen', name: 'Kitchenette' },
      { id: 'balcony', name: 'Balcony' },
      { id: 'bathroom', name: 'Bathroom' },
    ],
  },
  {
    id: '1bhk',
    label: '1BHK',
    emoji: '🏠',
    rooms: [
      { id: 'bedroom', name: 'Bedroom' },
      { id: 'hall', name: 'Hall / Living' },
      { id: 'kitchen', name: 'Kitchen' },
      { id: 'balcony', name: 'Balcony' },
      { id: 'study', name: 'Study Corner' },
    ],
  },
  {
    id: '2bhk',
    label: '2BHK',
    emoji: '🏡',
    rooms: [
      { id: 'bedroom', name: 'Bedroom' },
      { id: 'hall', name: 'Hall / Living' },
      { id: 'kitchen', name: 'Kitchen' },
      { id: 'guest-room', name: 'Second Room' },
      { id: 'balcony', name: 'Balcony' },
      { id: 'study', name: 'Study / Desk' },
    ],
  },
  {
    id: 'house',
    label: 'House',
    emoji: '🏘️',
    rooms: [
      { id: 'bedroom', name: 'Bedroom' },
      { id: 'hall', name: 'Living Room' },
      { id: 'kitchen', name: 'Kitchen' },
      { id: 'study', name: 'Study' },
      { id: 'balcony', name: 'Terrace / Yard' },
      { id: 'dining', name: 'Dining Area' },
    ],
  },
  {
    id: 'hostel',
    label: 'Shared Room',
    emoji: '🛏️',
    rooms: [
      { id: 'bedroom', name: 'Main Room' },
      { id: 'study', name: 'Desk Corner' },
      { id: 'balcony', name: 'Balcony / Window' },
      { id: 'kitchen', name: 'Pantry / Kettle Spot' },
    ],
  },
];

export const HOME_PROXIMITY_OPTIONS: Array<{ id: HomeProximity; label: string; shortLabel: string; desc: string }> = [
  { id: 'both-home', label: 'Both Home', shortLabel: 'Both home', desc: 'Same roof right now — cozy mode active' },
  { id: 'user-out', label: "You're Out", shortLabel: 'You out', desc: "You stepped out; she's still at home" },
  { id: 'persona-out', label: "She's Out", shortLabel: 'She out', desc: "You're home; she stepped out for a bit" },
  { id: 'both-out', label: 'Both Out', shortLabel: 'Both out', desc: 'Both outside, still living together' },
];

export const HOME_VIBE_OPTIONS: string[] = [
  'Warm lamps',
  'Cozy clutter',
  'Minimal',
  'Plant-filled',
  'Night-owl',
  'Sunny',
  'Books everywhere',
  'Quiet',
];

export const HOME_QUIRK_PRESETS: string[] = [
  'Morning chai first',
  'Shoes by the door',
  'Warm lamps after 7pm',
  'Keys in the bowl',
  'AC at 24°C',
  'Music while cooking',
];

export const HOME_INDICATOR_OPTIONS: Array<{ id: HomeIndicatorStyle; label: string; desc: string }> = [
  { id: 'both', label: 'Warm font + soft tint', desc: 'Subtle cozy cue when both are home' },
  { id: 'font', label: 'Warm font only', desc: 'Gently warmer text feel when home' },
  { id: 'tint', label: 'Soft tint only', desc: 'Subtle amber warmth on chat chrome' },
  { id: 'off', label: 'Off', desc: 'Keep standard WhatsApp styling always' },
];

export const HOME_COMM_STYLE_OPTIONS: Array<{ id: HomeCommStyle; label: string; desc: string }> = [
  { id: 'cozy-texting', label: 'Cozy texting', desc: 'Natural lived-in texts, minimal stage directions' },
  { id: 'light-rp', label: 'Light in-room RP', desc: 'Occasional gentle physical/room cues when together' },
];

export function getDefaultRoomsForHomeType(homeType: HomeTypeId): HomeRoomConfig[] {
  const def = HOME_TYPES.find((t) => t.id === homeType) || HOME_TYPES[1];
  return def.rooms.map((r) => ({ id: r.id, name: r.name, enabled: true }));
}

export function createDefaultHomeLife(homeType: HomeTypeId = '1bhk'): HomeLifeConfig {
  const rooms = getDefaultRoomsForHomeType(homeType);
  const firstRoom = rooms[0]?.id;
  const secondRoom = rooms[1]?.id || firstRoom;
  return {
    enabled: false,
    homeType,
    homeLabel: '',
    vibes: ['Warm lamps'],
    rooms,
    proximity: 'both-home',
    userRoomId: firstRoom,
    personaRoomId: secondRoom,
    household: '',
    quirks: [],
    rules: '',
    board: [],
    commStyle: 'cozy-texting',
    indicatorStyle: 'both',
    autoCheckInsEnabled: false,
    autoCheckInCooldownHours: DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS,
    updatedAt: new Date().toISOString(),
  };
}

export function getHomeVisualMode(homeLife?: HomeLifeConfig | null): {
  active: boolean;
  warmFont: boolean;
  softTint: boolean;
} {
  if (!homeLife?.enabled || homeLife.proximity !== 'both-home' || homeLife.indicatorStyle === 'off') {
    return { active: false, warmFont: false, softTint: false };
  }
  return {
    active: true,
    warmFont: homeLife.indicatorStyle === 'both' || homeLife.indicatorStyle === 'font',
    softTint: homeLife.indicatorStyle === 'both' || homeLife.indicatorStyle === 'tint',
  };
}

export function getEnabledRooms(homeLife?: HomeLifeConfig | null): HomeRoomConfig[] {
  if (!homeLife?.rooms?.length) return [];
  return homeLife.rooms.filter((r) => r.enabled && r.name.trim());
}

export function buildHomeLifeContextPrompt(
  homeLife?: HomeLifeConfig | null,
  personaName = 'you'
): string | undefined {
  if (!homeLife?.enabled) return undefined;

  const homeTypeObj = HOME_TYPES.find((t) => t.id === homeLife.homeType) || HOME_TYPES[1];
  const label = homeLife.homeLabel?.trim() || homeTypeObj.label;
  const enabledRooms = getEnabledRooms(homeLife);
  const userRoom = enabledRooms.find((r) => r.id === homeLife.userRoomId);
  const personaRoom = enabledRooms.find((r) => r.id === homeLife.personaRoomId);
  const vibes = (homeLife.vibes || []).filter(Boolean).slice(0, 5);
  const quirks = (homeLife.quirks || []).filter(Boolean).slice(0, 6);
  const openBoard = (homeLife.board || []).filter((item: HomeBoardItem) => !item.done && item.text.trim()).slice(0, 6);

  const proximityLine = (() => {
    switch (homeLife.proximity) {
      case 'both-home':
        return 'PROXIMITY RIGHT NOW: BOTH OF YOU ARE HOME under the same roof. Never ask "are you free to meet?", "on my way to your place", or treat each other like long-distance visitors.';
      case 'user-out':
        return `PROXIMITY RIGHT NOW: You (${personaName}) are at your shared home, while the user stepped out for a bit. Talk naturally like a partner/roommate holding down the place.`;
      case 'persona-out':
        return `PROXIMITY RIGHT NOW: The user is at your shared home, while you (${personaName}) are currently out for a bit. Still speak as someone who lives there together (e.g. heading back later, checking in on home stuff).`;
      case 'both-out':
        return 'PROXIMITY RIGHT NOW: Both of you are currently outside, though you share the same home together.';
    }
  })();

  const spotParts: string[] = [];
  if (homeLife.proximity === 'both-home' || homeLife.proximity === 'persona-out') {
    if (userRoom) spotParts.push(`User is in: ${userRoom.name}`);
  }
  if (homeLife.proximity === 'both-home' || homeLife.proximity === 'user-out') {
    if (personaRoom) spotParts.push(`You are in: ${personaRoom.name}`);
  }

  const roomList = enabledRooms
    .slice(0, 10)
    .map((r) => (r.note?.trim() ? `${r.name} (${r.note.trim()})` : r.name))
    .join('; ');

  const lines: string[] = [
    `[LIVING TOGETHER — OUR HOME BASELINE]`,
    `Shared home: ${label}${vibes.length ? ` · vibe: ${vibes.join(', ')}` : ''}.`,
    proximityLine,
  ];
  if (spotParts.length) lines.push(spotParts.join(' | '));
  if (roomList) lines.push(`Known rooms ONLY (never invent rooms outside this list): ${roomList}.`);
  if (homeLife.household?.trim()) lines.push(`Household / pets: ${homeLife.household.trim()}`);
  if (quirks.length) lines.push(`Daily rituals: ${quirks.join('; ')}.`);
  if (homeLife.rules?.trim()) lines.push(`House note: ${homeLife.rules.trim()}`);
  if (openBoard.length) lines.push(`Home board: ${openBoard.map((b) => b.text.trim()).join('; ')}.`);

  lines.push(
    homeLife.commStyle === 'light-rp'
      ? 'Style: warm lived-in closeness; occasional subtle in-room cues are welcome when sharing the same space.'
      : 'Style: natural cozy texting — lived-in awareness without theatrical stage directions unless invited.'
  );

  return lines.join('\n');
}

const ROOM_SYNONYMS: Array<{ canonical: string; pattern: RegExp }> = [
  { canonical: 'kitchen', pattern: /\b(kitchen|kitchenette|pantry|stove|fridge|kettle|countertop|cooking|chai\s*pot)\b/i },
  { canonical: 'bedroom', pattern: /\b(bedroom|bed\b|pillows?|blanket|quilt|headboard|wardrobe|dressing)\b/i },
  { canonical: 'hall', pattern: /\b(hall|living\s*room|lounge|drawing\s*room|sofa|couch|tv\s*area|studio\s*room|main\s*room)\b/i },
  { canonical: 'balcony', pattern: /\b(balcony|terrace|veranda|patio|yard|railing|window\s*corner)\b/i },
  { canonical: 'study', pattern: /\b(study|desk\s*corner|workspace|computer\s*desk|office\s*desk|study\s*corner)\b/i },
  { canonical: 'bathroom', pattern: /\b(bathroom|washroom|shower|sink\s*mirror)\b/i },
  { canonical: 'dining', pattern: /\b(dining\s*(?:room|area|table))\b/i },
  { canonical: 'guest-room', pattern: /\b(second\s*room|guest\s*room|spare\s*room)\b/i },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectMentionedCanonicalBuckets(text: string): string[] {
  const found: string[] = [];
  for (const entry of ROOM_SYNONYMS) {
    if (entry.pattern.test(text)) found.push(entry.canonical);
  }
  return found;
}

function roomCanonicalBucket(room: HomeRoomConfig): string | undefined {
  const combined = `${room.id} ${room.name}`;
  for (const entry of ROOM_SYNONYMS) {
    if (entry.pattern.test(combined)) return entry.canonical;
  }
  return undefined;
}

export interface ResolvedHomeRoomPhoto {
  room: HomeRoomConfig;
  reason: 'explicit' | 'persona-room';
  matchedLabel: string;
}

/**
 * Deterministic 1-room-photo router. Never dumps multiple home photos into context.
 * Priority:
 *  1) If prompt explicitly names a room: return THAT room ONLY if it has a photo (otherwise undefined so we never leak the wrong room!).
 *  2) Otherwise fall back to the persona's active `personaRoomId` if it has a photo.
 * Only active when `homeLife.enabled` and the persona is currently at home (`both-home` or `user-out`).
 */
export function resolveHomeRoomPhoto(
  homeLife?: HomeLifeConfig | null,
  promptText = ''
): ResolvedHomeRoomPhoto | undefined {
  if (!homeLife?.enabled) return undefined;
  if (homeLife.proximity === 'persona-out' || homeLife.proximity === 'both-out') {
    return undefined;
  }
  const enabledRooms = getEnabledRooms(homeLife);
  if (!enabledRooms.length) return undefined;

  const text = String(promptText || '').trim();
  if (text) {
    // 1a. Direct room name match (exact word boundary)
    for (const room of enabledRooms) {
      const cleaned = room.name.trim();
      if (!cleaned) continue;
      const directTokens = cleaned
        .split(/[/,&]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3);
      if (directTokens.some((tok) => new RegExp(`\\b${escapeRegex(tok)}\\b`, 'i').test(text))) {
        return room.photoMediaId
          ? { room, reason: 'explicit', matchedLabel: room.name }
          : undefined;
      }
    }

    // 1b. Synonym bucket match (e.g. "stove" -> Kitchen)
    const buckets = detectMentionedCanonicalBuckets(text);
    if (buckets.length > 0) {
      const matchedEnabled = enabledRooms.find((r) => {
        const b = roomCanonicalBucket(r);
        return b && buckets.includes(b);
      });
      if (matchedEnabled) {
        return matchedEnabled.photoMediaId
          ? { room: matchedEnabled, reason: 'explicit', matchedLabel: matchedEnabled.name }
          : undefined;
      }
    }
  }

  // 2. Fallback strictly to persona's currently selected room
  if (homeLife.personaRoomId) {
    const active = enabledRooms.find((r) => r.id === homeLife.personaRoomId && r.photoMediaId);
    if (active) {
      return { room: active, reason: 'persona-room', matchedLabel: active.name };
    }
  }
  return undefined;
}

export function isHomeQuietHours(nowDate: Date): boolean {
  const mins = nowDate.getHours() * 60 + nowDate.getMinutes();
  // Quiet between 00:30 and 08:00 local time
  return mins >= 30 && mins < 480;
}

export function buildHomeCheckInPrompt(
  homeLife?: HomeLifeConfig | null
): { promptContext: string; kind: 'board' | 'routine' } {
  const openBoard = (homeLife?.board || []).filter((item) => !item.done && item.text.trim());
  const situation = homeLife?.proximity === 'user-out'
    ? 'The user stepped out and you are at your shared home.'
    : 'You are both relaxing at home in different rooms or doing your own thing.';

  if (openBoard.length > 0) {
    const pick = openBoard[0].text.trim();
    return {
      kind: 'board',
      promptContext: `[COZY HOME CHECK-IN — OPT-IN]
${situation}
Send ONE short, casual, ordinary roommate/partner text checking on this item from your shared home board: "${pick}".
Keep it 1–2 casual lines, zero robotic phrasing, zero dramatic event announcing.`,
    };
  }

  const quirks = (homeLife?.quirks || []).filter(Boolean);
  const quirkHint = quirks.length > 0
    ? `Optionally weave in a tiny natural detail from home (${quirks[0]}).`
    : 'Pick something mundane and warm (water, kettle/chai, lights, gas/geyser, stretching, dinner thoughts).';
  return {
    kind: 'routine',
    promptContext: `[COZY HOME CHECK-IN — OPT-IN]
${situation}
Send ONE brief, low-key everyday check-in text. ${quirkHint}
Keep it 1 short natural message, zero spammy questions.`,
  };
}

export function evaluateHomeCheckInEligibility(params: {
  homeLife?: HomeLifeConfig | null;
  lastUserMessageAtMs: number;
  nowDate: Date;
  nowMs: number;
  scheduleBusy?: boolean;
}): { promptContext: string; kind: 'board' | 'routine' } | null {
  const { homeLife, lastUserMessageAtMs, nowDate, nowMs, scheduleBusy = false } = params;
  if (!homeLife?.enabled || !homeLife.autoCheckInsEnabled) return null;
  if (homeLife.proximity !== 'both-home' && homeLife.proximity !== 'user-out') return null;
  if (scheduleBusy) return null;
  if (isHomeQuietHours(nowDate)) return null;

  const cooldownMs = getHomeCheckInCooldownMs(homeLife);
  const lastCheck = homeLife.lastHomeCheckInAtMs || 0;
  if (lastCheck > 0 && nowMs - lastCheck < cooldownMs) return null;
  if (lastUserMessageAtMs > 0 && nowMs - lastUserMessageAtMs < HOME_CHECKIN_USER_IDLE_MS) return null;

  return buildHomeCheckInPrompt(homeLife);
}
