import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS,
  HOME_CHECKIN_COOLDOWN_MS,
  HOME_CHECKIN_USER_IDLE_MS,
  buildHomeCheckInPrompt,
  buildHomeLifeContextPrompt,
  createDefaultHomeLife,
  evaluateHomeCheckInEligibility,
  formatHomeCheckInCooldown,
  getHomeCheckInCooldownMs,
  getHomeVisualMode,
  resolveHomeCheckInCooldownHours,
  resolveHomeRoomPhoto,
} from '../utils/homeLife';
import { assemblePersonaImageParts } from '../utils/imageContinuity';
import { parsePersonaBackup } from '../utils/personaBackup';
import { buildPersonaBackupZip, parsePersonaBackupZip } from '../utils/personaBackupZip';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('createDefaultHomeLife defaults safely with auto check-ins OFF', () => {
  const hl = createDefaultHomeLife('1bhk');
  assert.equal(hl.enabled, false);
  assert.equal(hl.proximity, 'both-home');
  assert.equal(hl.commStyle, 'cozy-texting');
  assert.equal(hl.indicatorStyle, 'both');
  assert.equal(hl.autoCheckInsEnabled, false);
  assert.ok(hl.rooms.length >= 4);
});

test('getHomeVisualMode activates only when enabled and both-home', () => {
  const hl = createDefaultHomeLife('1bhk');
  assert.deepEqual(getHomeVisualMode(hl), { active: false, warmFont: false, softTint: false });
  hl.enabled = true;
  assert.deepEqual(getHomeVisualMode(hl), { active: true, warmFont: true, softTint: true });
  hl.indicatorStyle = 'font';
  assert.deepEqual(getHomeVisualMode(hl), { active: true, warmFont: true, softTint: false });
  hl.indicatorStyle = 'tint';
  assert.deepEqual(getHomeVisualMode(hl), { active: true, warmFont: false, softTint: true });
  hl.indicatorStyle = 'off';
  assert.deepEqual(getHomeVisualMode(hl), { active: false, warmFont: false, softTint: false });
  hl.indicatorStyle = 'both';
  hl.proximity = 'user-out';
  assert.deepEqual(getHomeVisualMode(hl), { active: false, warmFont: false, softTint: false });
  hl.proximity = 'persona-out';
  assert.deepEqual(getHomeVisualMode(hl), { active: false, warmFont: false, softTint: false });
  hl.proximity = 'both-out';
  assert.deepEqual(getHomeVisualMode(hl), { active: false, warmFont: false, softTint: false });
});

test('buildHomeLifeContextPrompt handles all 4 proximity states concisely', () => {
  const hl = createDefaultHomeLife('1bhk');
  assert.equal(buildHomeLifeContextPrompt(hl, 'Maya'), undefined);

  hl.enabled = true;
  hl.homeLabel = 'Corner 1BHK';
  hl.userRoomId = 'hall';
  hl.personaRoomId = 'kitchen';
  hl.rooms = hl.rooms.map((r) => (r.id === 'kitchen' ? { ...r, note: 'steel kettle, warm light' } : r));
  hl.rooms = hl.rooms.map((r) => (r.id === 'balcony' ? { ...r, enabled: false } : r));
  hl.board = [
    { id: 'b1', text: 'Pick up milk', done: false },
    { id: 'b2', text: 'Pay wifi bill', done: true },
  ];
  hl.quirks = ['Morning chai first'];

  const bothHome = buildHomeLifeContextPrompt(hl, 'Maya')!;
  assert.match(bothHome, /BOTH OF YOU ARE HOME/i);
  assert.match(bothHome, /Corner 1BHK/);
  assert.match(bothHome, /steel kettle/);
  assert.doesNotMatch(bothHome, /Balcony/);
  assert.match(bothHome, /Pick up milk/);
  assert.doesNotMatch(bothHome, /Pay wifi bill/);
  assert.match(bothHome, /cozy texting/i);

  hl.proximity = 'user-out';
  assert.match(buildHomeLifeContextPrompt(hl, 'Maya')!, /user stepped out/i);

  hl.proximity = 'persona-out';
  hl.commStyle = 'light-rp';
  const personaOut = buildHomeLifeContextPrompt(hl, 'Maya')!;
  assert.match(personaOut, /currently out/i);
  assert.match(personaOut, /in-room cues/i);

  hl.proximity = 'both-out';
  assert.match(buildHomeLifeContextPrompt(hl, 'Maya')!, /Both of you are currently outside/i);
});

test('resolveHomeRoomPhoto deterministically picks at most 1 room photo', () => {
  const hl = createDefaultHomeLife('1bhk');
  hl.enabled = true;
  hl.personaRoomId = 'bedroom';
  hl.rooms = hl.rooms.map((r) => {
    if (r.id === 'bedroom') return { ...r, photoMediaId: 'home_room_p1_bedroom' };
    if (r.id === 'kitchen') return { ...r, photoMediaId: 'home_room_p1_kitchen' };
    return r;
  });

  // Explicit room name match beats personaRoomId
  const explicit = resolveHomeRoomPhoto(hl, 'send a selfie in the kitchen making tea');
  assert.equal(explicit?.room.id, 'kitchen');
  assert.equal(explicit?.reason, 'explicit');

  // Synonym match (stove -> Kitchen)
  const synonym = resolveHomeRoomPhoto(hl, 'what is boiling on the stove right now?');
  assert.equal(synonym?.room.id, 'kitchen');
  assert.equal(synonym?.reason, 'explicit');

  // Explicit room WITHOUT photo returns undefined (never leaks bedroom!)
  const noPhotoRoom = resolveHomeRoomPhoto(hl, 'sitting out on the balcony watching rain');
  assert.equal(noPhotoRoom, undefined);

  // Neutral prompt falls back strictly to personaRoomId
  const fallback = resolveHomeRoomPhoto(hl, 'send a quick pic');
  assert.equal(fallback?.room.id, 'bedroom');
  assert.equal(fallback?.reason, 'persona-room');

  // Out of house -> never force a home room photo
  hl.proximity = 'persona-out';
  assert.equal(resolveHomeRoomPhoto(hl, 'send a quick pic in the kitchen'), undefined);
  hl.proximity = 'both-out';
  assert.equal(resolveHomeRoomPhoto(hl, 'send a quick pic'), undefined);
});

test('evaluateHomeCheckInEligibility enforces opt-in, quiet hours, cooldown, and idle gap', () => {
  const hl = createDefaultHomeLife('1bhk');
  hl.enabled = true;
  hl.board = [{ id: '1', text: 'Did you check the gas valve?', done: false }];
  const afternoon = new Date('2026-12-30T15:00:00');
  const nowMs = afternoon.getTime();
  const quiet = new Date('2026-12-30T03:00:00');

  // Strictly OFF by default
  assert.equal(
    evaluateHomeCheckInEligibility({
      homeLife: hl,
      lastUserMessageAtMs: nowMs - HOME_CHECKIN_USER_IDLE_MS - 10_000,
      nowDate: afternoon,
      nowMs,
    }),
    null
  );

  hl.autoCheckInsEnabled = true;

  // Quiet hours blocked (03:00)
  assert.equal(
    evaluateHomeCheckInEligibility({
      homeLife: hl,
      lastUserMessageAtMs: quiet.getTime() - HOME_CHECKIN_USER_IDLE_MS - 10_000,
      nowDate: quiet,
      nowMs: quiet.getTime(),
    }),
    null
  );

  // User active recently blocked
  assert.equal(
    evaluateHomeCheckInEligibility({
      homeLife: hl,
      lastUserMessageAtMs: nowMs - 10 * 60 * 1000,
      nowDate: afternoon,
      nowMs,
    }),
    null
  );

  // Cooldown blocked
  assert.equal(
    evaluateHomeCheckInEligibility({
      homeLife: { ...hl, lastHomeCheckInAtMs: nowMs - HOME_CHECKIN_COOLDOWN_MS + 60_000 },
      lastUserMessageAtMs: nowMs - HOME_CHECKIN_USER_IDLE_MS - 10_000,
      nowDate: afternoon,
      nowMs,
    }),
    null
  );

  // Eligible with open board item
  const eligible = evaluateHomeCheckInEligibility({
    homeLife: hl,
    lastUserMessageAtMs: nowMs - HOME_CHECKIN_USER_IDLE_MS - 10_000,
    nowDate: afternoon,
    nowMs,
  });
  assert.equal(eligible?.kind, 'board');
  assert.match(eligible?.promptContext || '', /gas valve/i);

  // Eligible routine when board empty
  const routine = evaluateHomeCheckInEligibility({
    homeLife: { ...hl, board: [] },
    lastUserMessageAtMs: nowMs - HOME_CHECKIN_USER_IDLE_MS - 10_000,
    nowDate: afternoon,
    nowMs,
  });
  assert.equal(routine?.kind, 'routine');
});

test('assemblePersonaImageParts adds room anchor slot and enforces max 4 images', () => {
  const withRoom = assemblePersonaImageParts({
    mode: 'selfie',
    action_and_setting: 'smiling near the stove holding tea',
    personaName: 'Maya',
    avatarBase64: 'data:image/jpeg;base64,AAA=',
    roomImageBase64: 'data:image/jpeg;base64,BBB=',
    roomLabel: 'Kitchen',
  });
  assert.equal(withRoom.slots.length, 2);
  assert.equal(withRoom.slots[1].role, 'room');
  assert.match(withRoom.promptText, /Real Home Room Reference \(Kitchen\)/);

  // With 4 higher-priority refs already present, room is capped out so parts stay <= 4 inlineData + 1 text
  const capped = assemblePersonaImageParts({
    mode: 'selfie',
    action_and_setting: 'posing together',
    personaName: 'Maya',
    avatarBase64: 'data:image/jpeg;base64,AAA=',
    lastGeneratedImageBase64: 'data:image/jpeg;base64,BBB=',
    atcImageBase64: 'data:image/jpeg;base64,CCC=',
    userAvatarBase64: 'data:image/jpeg;base64,DDD=',
    roomImageBase64: 'data:image/jpeg;base64,EEE=',
    roomLabel: 'Kitchen',
  });
  const imageParts = capped.parts.filter((p) => p.inlineData);
  assert.equal(imageParts.length, 4);
  assert.equal(capped.slots.some((s) => s.role === 'room'), false);
});

test('parsePersonaBackup validates homeLife and story/trip diary entry types', () => {
  const hl = createDefaultHomeLife('2bhk');
  hl.enabled = true;
  const parsed = parsePersonaBackup({
    name: 'Test Persona',
    homeLife: hl,
    memoryBubbles: [
      {
        id: 'm1',
        chatId: 'c1',
        title: 'Rainy story',
        startDate: '2026-12-20',
        endDate: '2026-12-20',
        summary: 'Story text',
        entryType: 'story',
        createdAt: '2026-12-20T12:00:00Z',
      },
      {
        id: 'm2',
        chatId: 'c1',
        title: 'Weekend trip',
        startDate: '2026-12-21',
        endDate: '2026-12-22',
        summary: 'Trip text',
        entryType: 'trip',
        createdAt: '2026-12-22T12:00:00Z',
      },
    ],
  });
  assert.equal(parsed.homeLife?.homeType, '2bhk');
  assert.equal(parsed.memoryBubbles?.length, 2);

  assert.throws(() =>
    parsePersonaBackup({
      name: 'Test Persona',
      homeLife: { ...hl, proximity: 'mars' },
    })
  );
});

test('structural invariants: 12/12 API cap, image-generate parity, legacy DateMemoryModal retired', () => {
  const walkTs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = `${dir}/${entry.name}`;
      return entry.isDirectory() ? walkTs(full) : entry.name.endsWith('.ts') ? [full] : [];
    });
  const apiFiles = walkTs('api');
  assert.equal(apiFiles.length, 12, `Expected 12 Vercel API routes, found ${apiFiles.length}: ${apiFiles.join(', ')}`);

  const imgApi = fs.readFileSync('api/gemini/image-generate.ts', 'utf8');
  assert.match(imgApi, /roomImageBase64/);
  assert.match(imgApi, /Real Home Room Reference/);

  const chatWin = fs.readFileSync('components/ChatWindow.tsx', 'utf8');
  assert.equal(chatWin.includes('DateMemoryModal'), false, 'Legacy DateMemoryModal should be retired');
  assert.equal(chatWin.includes('setMemoryCaptureDate'), false, 'Legacy memoryCaptureDate state should be retired');
  assert.match(chatWin, /onOpenDiaryForDate/);
  assert.match(chatWin, /Our Home/);

  const appSrc = fs.readFileSync('App.tsx', 'utf8');
  assert.match(appSrc, /onOpenDiaryForDate=/);
  assert.match(appSrc, /home-cozy-tint/);
  assert.match(appSrc, /home-cozy-font/);
});

test('buildPersonaBackupZip and parsePersonaBackupZip round-trip homeLife and room photos', async () => {
  const hl = createDefaultHomeLife('1bhk');
  hl.enabled = true;
  hl.homeLabel = 'Our flat';
  hl.rooms = hl.rooms.map((r) => (r.id === 'kitchen' ? { ...r, photoMediaId: 'home_room_c1_kitchen' } : r));
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const zipBytes = buildPersonaBackupZip(
    {
      version: 1,
      type: 'wassap-persona-backup',
      exportedAt: '2026-12-30T10:00:00Z',
      persona: { name: 'Maya', avatar: '', homeLife: hl },
    },
    [{ roomId: 'kitchen', mimeType: 'image/png', dataUrl: samplePng }]
  );

  const restored = await parsePersonaBackupZip(zipBytes);
  assert.equal(restored.persona.name, 'Maya');
  assert.equal(restored.persona.homeLife?.homeLabel, 'Our flat');
  assert.equal(restored.roomPhotos.kitchen, samplePng);
});

test('configurable home check-in cooldown clamps safely and controls eligibility', () => {
  const hl = createDefaultHomeLife('1bhk');
  hl.enabled = true;
  hl.autoCheckInsEnabled = true;
  assert.equal(hl.autoCheckInCooldownHours, DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS);
  assert.equal(resolveHomeCheckInCooldownHours({}), 4);
  assert.equal(resolveHomeCheckInCooldownHours({ autoCheckInCooldownHours: 0.01 }), 0.25);
  assert.equal(resolveHomeCheckInCooldownHours({ autoCheckInCooldownHours: 999 }), 48);
  assert.equal(formatHomeCheckInCooldown(0.5), '30m');
  assert.equal(formatHomeCheckInCooldown(1), '1h');
  assert.equal(formatHomeCheckInCooldown(4), '4h');
  assert.equal(getHomeCheckInCooldownMs({ autoCheckInCooldownHours: 0.5 }), 30 * 60 * 1000);

  const afternoon = new Date('2026-12-30T15:00:00');
  const nowMs = afternoon.getTime();
  const idleUserMs = nowMs - HOME_CHECKIN_USER_IDLE_MS - 10_000;

  // Custom 1h cooldown allows a nudge 90m after last check-in (whereas 4h default would block it)
  assert.ok(
    evaluateHomeCheckInEligibility({
      homeLife: { ...hl, autoCheckInCooldownHours: 1, lastHomeCheckInAtMs: nowMs - 90 * 60 * 1000 },
      lastUserMessageAtMs: idleUserMs,
      nowDate: afternoon,
      nowMs,
    })
  );
  // Custom 12h cooldown blocks a nudge 6h after last check-in
  assert.equal(
    evaluateHomeCheckInEligibility({
      homeLife: { ...hl, autoCheckInCooldownHours: 12, lastHomeCheckInAtMs: nowMs - 6 * 60 * 60 * 1000 },
      lastUserMessageAtMs: idleUserMs,
      nowDate: afternoon,
      nowMs,
    }),
    null
  );

  // buildHomeCheckInPrompt matches board item for Test Nudge reuse
  const boardPrompt = buildHomeCheckInPrompt({
    ...hl,
    board: [{ id: 'b1', text: 'Turn off geyser', done: false }],
  });
  assert.equal(boardPrompt.kind, 'board');
  assert.match(boardPrompt.promptContext, /Turn off geyser/);

  // parsePersonaBackup validates autoCheckInCooldownHours
  const parsed = parsePersonaBackup({
    name: 'Test Persona',
    homeLife: { ...hl, autoCheckInCooldownHours: 2 },
  });
  assert.equal(parsed.homeLife?.autoCheckInCooldownHours, 2);
});

test('handleAutomationTrigger commits incoming nudges synchronously to prevent memory-sync wipe', () => {
  const appSrc = fs.readFileSync('App.tsx', 'utf8');
  const start = appSrc.indexOf('const handleAutomationTrigger = async');
  const end = appSrc.indexOf('handleAutomationTriggerRef.current = handleAutomationTrigger;');
  assert.ok(start > 0 && end > start);
  const fnBody = appSrc.slice(start, end);
  assert.equal(fnBody.includes('setChats('), false, 'handleAutomationTrigger must use commitChatUpdate, never raw setChats(');
  assert.match(fnBody, /commitChatUpdate\(/);
  assert.match(fnBody, /activeChatIdRef\.current/);
});

console.log(`\nALL ${passed} home-life tests passed.`);
