import test from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetBackStackForTests,
  getBackStackDepth,
  hasActiveBackHandlers,
  registerBackHandler,
} from '../utils/backStack';

function createMockWindow() {
  const historyEntries: any[] = [{ base: true }];
  let cursor = 0;
  const listeners = new Map<string, Array<{ fn: any; capture: boolean }>>();

  const emitPop = () => {
    const evt = {
      state: historyEntries[cursor],
      stopped: false,
      stopImmediatePropagation() {
        this.stopped = true;
      },
    };
    for (const entry of listeners.get('popstate') || []) {
      entry.fn(evt);
      if (evt.stopped) break;
    }
    return evt;
  };

  const mockWin: any = {
    history: {
      get state() {
        return historyEntries[cursor];
      },
      pushState(state: any) {
        historyEntries.splice(cursor + 1);
        historyEntries.push(state);
        cursor = historyEntries.length - 1;
      },
      replaceState(state: any) {
        historyEntries[cursor] = state;
      },
      back() {
        if (cursor > 0) {
          cursor--;
          emitPop();
        }
      },
    },
    addEventListener(type: string, fn: any, capture = false) {
      const list = listeners.get(type) || [];
      list.push({ fn, capture: Boolean(capture) });
      listeners.set(type, list);
    },
    removeEventListener(type: string, fn: any) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter((x) => x.fn !== fn));
    },
    setTimeout(fn: any) {
      // Run deterministically when flushed
      mockWin.__timers.push(fn);
      return mockWin.__timers.length;
    },
    clearTimeout(id: number) {
      if (id > 0 && id <= mockWin.__timers.length) mockWin.__timers[id - 1] = null;
    },
    __timers: [] as Array<(() => void) | null>,
    __flushTimers() {
      const pending = mockWin.__timers.splice(0);
      for (const fn of pending) if (fn) fn();
    },
    __emitHardwareBack() {
      if (cursor > 0) cursor--;
      return emitPop();
    },
    __cursor: () => cursor,
    __length: () => historyEntries.length,
  };
  return mockWin;
}

test('backStack peels nested overlays strictly in LIFO order and stops event propagation', () => {
  const prev = (globalThis as any).window;
  const mockWin = createMockWindow();
  (globalThis as any).window = mockWin;
  __resetBackStackForTests();
  try {
    const events: string[] = [];
    const u1 = registerBackHandler(() => { events.push('profile'); u1(); });
    const u2 = registerBackHandler(() => { events.push('gallery'); u2(); });
    const u3 = registerBackHandler(() => { events.push('photo'); u3(); });

    assert.equal(getBackStackDepth(), 3);

    const e1 = mockWin.__emitHardwareBack();
    assert.equal(e1.stopped, true);
    assert.deepEqual(events, ['photo']);
    assert.equal(getBackStackDepth(), 2);

    const e2 = mockWin.__emitHardwareBack();
    assert.equal(e2.stopped, true);
    assert.deepEqual(events, ['photo', 'gallery']);
    assert.equal(getBackStackDepth(), 1);

    const e3 = mockWin.__emitHardwareBack();
    assert.equal(e3.stopped, true);
    assert.deepEqual(events, ['photo', 'gallery', 'profile']);
    assert.equal(hasActiveBackHandlers(), false);
  } finally {
    __resetBackStackForTests();
    (globalThis as any).window = prev;
  }
});

test('backStack keeps entry mounted and re-pushes marker when handler returns false (internal sub-step)', () => {
  const prev = (globalThis as any).window;
  const mockWin = createMockWindow();
  (globalThis as any).window = mockWin;
  __resetBackStackForTests();
  try {
    let subOpen = true;
    const closed: string[] = [];
    const unreg = registerBackHandler(() => {
      if (subOpen) {
        subOpen = false;
        closed.push('sheet');
        return false;
      }
      closed.push('studio');
      unreg();
    });

    mockWin.__emitHardwareBack();
    assert.deepEqual(closed, ['sheet']);
    assert.equal(getBackStackDepth(), 1);

    mockWin.__emitHardwareBack();
    assert.deepEqual(closed, ['sheet', 'studio']);
    assert.equal(getBackStackDepth(), 0);
  } finally {
    __resetBackStackForTests();
    (globalThis as any).window = prev;
  }
});

test('backStack cancels pending reclaim and reuses history slot when closing A and opening B in same tick', () => {
  const prev = (globalThis as any).window;
  const mockWin = createMockWindow();
  (globalThis as any).window = mockWin;
  __resetBackStackForTests();
  try {
    const events: string[] = [];
    const uA = registerBackHandler(() => { events.push('A'); });
    const cursorAfterA = mockWin.__cursor();
    uA(); // UI button closes A -> queues reclaim
    const uB = registerBackHandler(() => { events.push('B'); uB(); }); // B opens same tick -> reuses A's slot
    mockWin.__flushTimers(); // must NOT fire a stray history.back()!

    assert.equal(mockWin.__cursor(), cursorAfterA);
    assert.equal(getBackStackDepth(), 1);

    mockWin.__emitHardwareBack();
    assert.deepEqual(events, ['B']);
    assert.equal(getBackStackDepth(), 0);
  } finally {
    __resetBackStackForTests();
    (globalThis as any).window = prev;
  }
});

test('backStack preserves underlying history.state fields (e.g. view: chat)', () => {
  const prev = (globalThis as any).window;
  const mockWin = createMockWindow();
  (globalThis as any).window = mockWin;
  __resetBackStackForTests();
  try {
    mockWin.history.pushState({ view: 'chat' });
    const u = registerBackHandler(() => { u(); });
    assert.equal(mockWin.history.state.view, 'chat');
    assert.ok(mockWin.history.state.__wassapBackId);
    mockWin.__emitHardwareBack();
    assert.equal(mockWin.history.state.view, 'chat');
  } finally {
    __resetBackStackForTests();
    (globalThis as any).window = prev;
  }
});
