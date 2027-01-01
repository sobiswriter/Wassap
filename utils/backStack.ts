import { useEffect, useRef } from 'react';

export interface BackHandlerEntry {
  id: string;
  onBack: () => boolean | void;
  poppedByBrowser: boolean;
}

const BACK_MARKER_KEY = '__wassapBackId';

let stack: BackHandlerEntry[] = [];
let pendingProgrammaticBacks = 0;
let pendingReclaimTimer: number | null = null;
let pendingReclaimId: string | null = null;
let listenerAttached = false;
let nextEntryId = 1;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.history !== 'undefined';
}

function getTopMarkerId(): string | undefined {
  if (!isBrowser()) return undefined;
  const st = window.history.state;
  return st && typeof st === 'object' ? st[BACK_MARKER_KEY] : undefined;
}

function cancelPendingReclaim(): boolean {
  if (pendingReclaimTimer !== null) {
    if (typeof window !== 'undefined') window.clearTimeout(pendingReclaimTimer);
    pendingReclaimTimer = null;
  }
  const had = pendingReclaimId !== null;
  pendingReclaimId = null;
  return had;
}

function scheduleReclaim(entryId: string): void {
  if (!isBrowser()) return;
  if (getTopMarkerId() !== entryId) return;
  // Cancel any earlier reclaim so we only ever pop the actual top marker once.
  cancelPendingReclaim();
  pendingReclaimId = entryId;
  pendingReclaimTimer = window.setTimeout(() => {
    const idToReclaim = pendingReclaimId;
    pendingReclaimTimer = null;
    pendingReclaimId = null;
    if (!idToReclaim) return;
    // Do not pop if the entry is somehow still active on top or replaced already.
    if (getTopMarkerId() !== idToReclaim) return;
    if (stack.some((e) => e.id === idToReclaim)) return;
    pendingProgrammaticBacks++;
    window.history.back();
  }, 0);
}

function handlePopStateCapture(event: PopStateEvent): void {
  if (pendingProgrammaticBacks > 0) {
    pendingProgrammaticBacks--;
    event.stopImmediatePropagation();
    return;
  }

  // If a UI close just ran and queued a reclaim, cancel it because the browser moved history.
  cancelPendingReclaim();

  if (stack.length === 0) {
    return;
  }

  event.stopImmediatePropagation();
  const top = stack[stack.length - 1];
  const result = top.onBack();

  if (result === false) {
    // Handler handled a nested sub-step internally and wants to remain open on the stack.
    if (isBrowser()) {
      window.history.pushState(
        { ...(window.history.state || {}), [BACK_MARKER_KEY]: top.id },
        ''
      );
    }
    return;
  }

  top.poppedByBrowser = true;
  stack = stack.filter((e) => e.id !== top.id);
}

function ensureListener(): void {
  if (!isBrowser() || listenerAttached) return;
  window.addEventListener('popstate', handlePopStateCapture, true);
  listenerAttached = true;
}

export function registerBackHandler(onBack: () => boolean | void): () => void {
  ensureListener();
  const id = `wb_${nextEntryId++}`;
  const entry: BackHandlerEntry = {
    id,
    onBack,
    poppedByBrowser: false,
  };
  stack.push(entry);

  if (isBrowser()) {
    // If another overlay closed in the same tick and queued a history.back(), reuse its slot
    // via replaceState instead of letting an async pop collide with this new pushState.
    if (cancelPendingReclaim()) {
      window.history.replaceState(
        { ...(window.history.state || {}), [BACK_MARKER_KEY]: id },
        ''
      );
    } else {
      window.history.pushState(
        { ...(window.history.state || {}), [BACK_MARKER_KEY]: id },
        ''
      );
    }
  }

  return () => {
    const existed = stack.some((e) => e.id === id);
    if (!existed) return;
    stack = stack.filter((e) => e.id !== id);
    if (!entry.poppedByBrowser) {
      scheduleReclaim(id);
    }
  };
}

export function hasActiveBackHandlers(): boolean {
  return stack.length > 0;
}

export function getBackStackDepth(): number {
  return stack.length;
}

/** Test-only reset helper so unit tests start with a clean stack. */
export function __resetBackStackForTests(): void {
  cancelPendingReclaim();
  if (isBrowser() && listenerAttached) {
    window.removeEventListener('popstate', handlePopStateCapture, true);
  }
  stack = [];
  pendingProgrammaticBacks = 0;
  listenerAttached = false;
  nextEntryId = 1;
}

/**
 * Registers an overlay/modal/panel on the app-wide LIFO Back stack.
 * Return `false` from `onBack` when you handled an internal sub-step and want the layer to stay open.
 */
export function useBackHandler(active: boolean, onBack: () => boolean | void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return registerBackHandler(() => onBackRef.current());
  }, [active]);
}
