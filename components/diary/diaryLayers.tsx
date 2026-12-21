import React, { createContext, useContext, useEffect, useRef } from 'react';

// Sheets, popovers and menus register here while open, so Escape and the hardware Back button
// always close the topmost one first (and the studio itself only when nothing is open).

export interface DiaryLayerRegistry {
  /** A passive layer (the Voice Book bar) closes first on Escape and Back but leaves page-turn keys active. */
  push: (close: () => void, passive?: boolean) => () => void;
  /** Number of open non-passive layers (page-turn keys stay inactive while any is open). */
  size: () => number;
}

export const DiaryLayerContext = createContext<DiaryLayerRegistry | null>(null);

export function createDiaryLayerRegistry(): DiaryLayerRegistry & { closeTop: () => boolean } {
  const stack: Array<() => void> = [];
  const passives = new Set<() => void>();
  return {
    push(close, passive) {
      stack.push(close);
      if (passive) passives.add(close);
      return () => {
        passives.delete(close);
        const index = stack.lastIndexOf(close);
        if (index !== -1) stack.splice(index, 1);
      };
    },
    size: () => stack.filter(close => !passives.has(close)).length,
    closeTop() {
      const top = stack[stack.length - 1];
      if (!top) return false;
      top();
      return true;
    },
  };
}

export function useDiaryLayer(active: boolean, close: () => void, passive = false) {
  const registry = useContext(DiaryLayerContext);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!active || !registry) return;
    return registry.push(() => closeRef.current(), passive);
  }, [active, registry, passive]);
}

export const useDiaryLayers = () => useContext(DiaryLayerContext);

/** Restores focus to whatever opened a sheet once it closes. */
export function useRestoreFocus(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [active]);
}

export const DiaryLayerProvider: React.FC<{ registry: DiaryLayerRegistry; children: React.ReactNode }> = ({ registry, children }) => (
  <DiaryLayerContext.Provider value={registry}>{children}</DiaryLayerContext.Provider>
);
