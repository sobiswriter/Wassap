import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function fixture(getFormattedTime = () => '12:00') {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const source = app.slice(app.indexOf('  const isBusyChatStatus ='), app.indexOf('  const markUserMessagesDelivered ='));
  const context: any = {
    settingsRef: { current: { enableDynamicOnlinePresence: true, enableTextStacking: true, textStackingDelay: 10 } },
    chatsRef: { current: [{ id: 'maya', status: 'online' }] },
    personaOnlineTimersRef: { current: {} }, personaOnlineExpiresAtRef: { current: {} },
    personaStatusWatchdogTimersRef: { current: {} },
    personaTurnTokensRef: { current: {} }, personaAbortControllersRef: { current: {} },
    aiResponseTimeoutsRef: { current: {} }, aiRespondingChatsRef: { current: new Set() }, callRef: { current: null },
    window: { setTimeout }, clearTimeout, Date, console, getFormattedTime,
  };
  context.setChats = (update: any) => { context.chatsRef.current = update(context.chatsRef.current); };
  runInNewContext(ts.transpileModule(source + '\nglobalThis.presence = { schedulePersonaOffline, cancelPersonaOfflineTimer, getPersonaOnlineDuration, setChatStatus, isPersonaPresent, settlePersonaPresenceAfterCall, reconcileExpiredOnlinePresences };', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context;
}

test('dynamic online duration matches the advertised setting and refreshes after each reply', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const f = fixture();
    assert.equal(f.presence.getPersonaOnlineDuration(), 7500);
    assert.equal(f.presence.getPersonaOnlineDuration(12000), 12000);
    f.presence.schedulePersonaOffline('maya');
    mock.timers.tick(7000);
    assert.equal(f.chatsRef.current[0].status, 'online');
    f.presence.schedulePersonaOffline('maya');
    mock.timers.tick(7499);
    assert.equal(f.chatsRef.current[0].status, 'online');
    mock.timers.tick(1);
    assert.equal(f.chatsRef.current[0].status, 'offline');
    assert.equal(f.chatsRef.current[0].lastSeenTime, '12:00');
    f.settingsRef.current.enableDynamicOnlinePresence = false;
    assert.equal(f.presence.getPersonaOnlineDuration(), 35000);
    f.settingsRef.current.enableDynamicOnlinePresence = true;
    f.settingsRef.current.enableTextStacking = false;
    assert.equal(f.presence.getPersonaOnlineDuration(), 35000);
  } finally { mock.timers.reset(); }
});

test('setChatStatus updates chatsRef synchronously and isPersonaPresent recognizes active states', () => {
  const f = fixture();
  f.presence.setChatStatus('maya', 'typing...');
  assert.equal(f.chatsRef.current[0].status, 'typing...');
  assert.equal(f.presence.isPersonaPresent(f.chatsRef.current[0].status), true);
  f.presence.setChatStatus('maya', 'recording audio...');
  assert.equal(f.presence.isPersonaPresent(f.chatsRef.current[0].status), true);
  f.presence.setChatStatus('maya', 'online');
  assert.equal(f.presence.isPersonaPresent(f.chatsRef.current[0].status), true);
  f.presence.setChatStatus('maya', 'offline');
  assert.equal(f.presence.isPersonaPresent(f.chatsRef.current[0].status), false);
});

test('a queued stack keeps the persona online and an occupied expiry checks again after work ends', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const f = fixture();
    f.aiResponseTimeoutsRef.current.maya = 123;
    f.presence.schedulePersonaOffline('maya');
    mock.timers.tick(7500);
    assert.equal(f.chatsRef.current[0].status, 'online', 'Do not go offline during a queued stack');
    delete f.aiResponseTimeoutsRef.current.maya;
    f.aiRespondingChatsRef.current.add('maya');
    mock.timers.tick(7500);
    assert.equal(f.chatsRef.current[0].status, 'online');
    f.aiRespondingChatsRef.current.delete('maya');
    mock.timers.tick(7500);
    assert.equal(f.chatsRef.current[0].status, 'offline', 'An occupied expiry must not lose the eventual offline transition');
  } finally { mock.timers.reset(); }
});

test('reconcileExpiredOnlinePresences clears stale online chats and preserves original expiration time on wake', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const f = fixture((epoch?: number) => (typeof epoch === 'number' ? `t:${epoch}` : '12:00'));
    const t0 = 1_700_000_000_000;
    mock.timers.setTime(t0);
    f.presence.schedulePersonaOffline('maya');
    const expectedExpiry = t0 + 7500;
    assert.equal(f.personaOnlineExpiresAtRef.current.maya, expectedExpiry);

    // Simulate mobile sleep/tab suspension beyond the expiry timestamp without timer firing
    mock.timers.setTime(expectedExpiry + 60_000);
    f.presence.reconcileExpiredOnlinePresences(true);
    assert.equal(f.chatsRef.current[0].status, 'offline');
    assert.equal(f.chatsRef.current[0].lastSeenTime, `t:${expectedExpiry}`);
  } finally { mock.timers.reset(); }
});

test('reconcileExpiredOnlinePresences re-arms only remaining time on wake and settlePersonaPresenceAfterCall cleans orphaned call online state', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const f = fixture();
    const t0 = 1_700_000_000_000;
    mock.timers.setTime(t0);
    f.presence.schedulePersonaOffline('maya');

    // Simulate wake partway through (5s elapsed of 7.5s -> only 2.5s left)
    mock.timers.setTime(t0 + 5000);
    f.presence.reconcileExpiredOnlinePresences(true);
    assert.equal(f.chatsRef.current[0].status, 'online');
    mock.timers.tick(2499);
    assert.equal(f.chatsRef.current[0].status, 'online');
    mock.timers.tick(1);
    assert.equal(f.chatsRef.current[0].status, 'offline');

    // Simulate active call during timer expiry, followed by call ending
    f.presence.setChatStatus('maya', 'online');
    f.callRef.current = { chat: { id: 'maya' }, snapshot: { status: 'connected' } };
    f.presence.schedulePersonaOffline('maya');
    mock.timers.tick(7500);
    assert.equal(f.chatsRef.current[0].status, 'online', 'Must stay online while call is active');

    f.callRef.current = { chat: { id: 'maya' }, snapshot: { status: 'ended' } };
    f.presence.settlePersonaPresenceAfterCall('maya');
    mock.timers.tick(4000);
    assert.equal(f.chatsRef.current[0].status, 'offline', 'Call end must restore scheduled offline transition');
  } finally { mock.timers.reset(); }
});
