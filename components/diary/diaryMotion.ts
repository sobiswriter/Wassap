import { useLayoutEffect, type DependencyList, type RefObject } from 'react';
import { gsap } from 'gsap';

/*
 * Shared motion for the Diary Studio (v2.0.0 Phase 4 polish).
 *
 * - GSAP is bundled locally (the studio works offline) and Vite puts it in its own `vendor-gsap` chunk
 *   (vite.config.ts). Import this module only from code that already sits in a lazy chunk: the
 *   DiaryStudioModal tree and DiarySaveFromChatModal. Code that chat loads at startup must use
 *   `import('./diaryMotion')` instead, so chat never downloads GSAP.
 * - Movement uses transforms and opacity only, which stays smooth on mid-range phones.
 * - Entrances clear the inline styles they set when they finish, so CSS :hover and :active states work again.
 *   CSS transitions on the animated elements are paused while GSAP runs (the two would fight every frame).
 * - prefers-reduced-motion is read when each animation starts: movement becomes a short fade, or nothing.
 */

gsap.config({ nullTargetWarn: false });

export { gsap };

export const DIARY_EASE = {
  /** Entrances. */
  out: 'power3.out',
  /** Small moves: rows, presses, toasts. */
  soft: 'power2.out',
  /** Exits. */
  in: 'power2.in',
  /** Long, calm travel, such as a notebook leaving its shelf. */
  glide: 'power4.out',
  /** Objects landing with a little give: the clasp, ribbons, PIN dots. */
  settle: 'back.out(1.7)',
} as const;

export const DIARY_DURATION = { fast: 0.2, base: 0.36, slow: 0.62, fade: 0.16 } as const;

/** Inline properties the helpers set. Entrances remove them once finished. */
export const DIARY_CLEAR_PROPS = 'opacity,visibility,transform,transformOrigin,transition';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

type Targets = Element | null | undefined | ArrayLike<Element | null | undefined>;

const toList = (targets: Targets): Element[] => {
  if (!targets) return [];
  if (targets instanceof Element) return [targets];
  return Array.from(targets).filter((item): item is Element => item instanceof Element);
};

/**
 * `gsap.from` with the studio's rules: CSS transitions paused, inline styles cleared afterwards, and under
 * reduced motion a short fade without movement. A `transformOrigin` is applied up front (not tweened).
 */
export function diaryFrom(targets: Targets, vars: gsap.TweenVars): gsap.core.Tween | null {
  const list = toList(targets);
  if (!list.length) return null;
  const { transformOrigin, ...rest } = vars;
  gsap.set(list, transformOrigin ? { transition: 'none', transformOrigin } : { transition: 'none' });
  if (prefersReducedMotion()) {
    return gsap.from(list, { opacity: 0, duration: DIARY_DURATION.fade, ease: 'none', clearProps: DIARY_CLEAR_PROPS });
  }
  return gsap.from(list, { duration: DIARY_DURATION.base, ease: DIARY_EASE.out, clearProps: DIARY_CLEAR_PROPS, ...rest });
}

export interface DiaryRevealOptions {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  duration?: number;
  delay?: number;
  /** Seconds between items; a long list is compressed so the whole entrance still ends within ~0.45 s. */
  stagger?: number;
  ease?: string;
}

/** Entrance: the targets fade in while moving into place (default: rising 14 px), one after another. */
export function diaryReveal(targets: Targets, options: DiaryRevealOptions = {}): gsap.core.Tween | null {
  const list = toList(targets);
  const { x = 0, y = 14, scale = 1, rotation = 0, duration = DIARY_DURATION.base, delay = 0, stagger = 0.05, ease = DIARY_EASE.out } = options;
  return diaryFrom(list, {
    opacity: 0,
    x,
    y,
    scale,
    rotation,
    duration,
    delay,
    ease,
    stagger: list.length > 1 ? Math.min(stagger, 0.45 / (list.length - 1)) : 0,
  });
}

/** Exit: fades the target out while it sinks and shrinks a little. Resolves when finished (at once under reduced motion). */
export function diaryLeave(target: Element | null | undefined, options: { y?: number; scale?: number; duration?: number } = {}): Promise<void> {
  if (!target || prefersReducedMotion()) return Promise.resolve();
  const { y = 8, scale = 0.985, duration = 0.22 } = options;
  gsap.set(target, { transition: 'none', pointerEvents: 'none' });
  return new Promise(resolve => {
    gsap.to(target, { opacity: 0, y, scale, duration, ease: DIARY_EASE.in, onComplete: () => resolve() });
  });
}

/** A short, damped side-to-side shake for a rejected input. Nothing under reduced motion. */
export function diaryShake(target: Element | null | undefined): void {
  if (!target || prefersReducedMotion()) return;
  gsap.killTweensOf(target, 'x');
  gsap.set(target, { transition: 'none' });
  gsap.to(target, { keyframes: { x: [0, -11, 9, -6, 4, -2, 0], easeEach: 'sine.inOut' }, duration: 0.48, ease: 'none', clearProps: 'transform,transition' });
}

/** A quick pop for something that has just filled in (PIN dots, counters). Nothing under reduced motion. */
export function diaryPop(target: Element | null | undefined, fromScale = 0.4): void {
  if (!target || prefersReducedMotion()) return;
  gsap.fromTo(target, { scale: fromScale }, { scale: 1, duration: 0.34, ease: 'back.out(3)', clearProps: 'transform' });
}

/**
 * Counts a whole number shown in `element` up from zero, keeping thousands separators. Anything that is not
 * a plain number (a date span, "< 1") is left alone. If React re-renders the real value meanwhile, it wins.
 */
export function diaryCountUp(element: Element | null | undefined, options: { duration?: number; delay?: number } = {}): gsap.core.Tween | null {
  if (!element || prefersReducedMotion()) return null;
  const original = element.textContent || '';
  if (!/^\d[\d.,\u00a0\u202f ]*$/.test(original.trim())) return null;
  const target = Number(original.replace(/\D/g, ''));
  if (!Number.isFinite(target) || target < 2) return null;
  const counter = { value: 0 };
  let shown = '';
  const restore = () => { if (shown && element.textContent === shown) element.textContent = original; };
  const tween = gsap.to(counter, {
    value: target,
    duration: options.duration ?? 0.9,
    delay: options.delay ?? 0,
    ease: 'power2.out',
    onUpdate: () => {
      if (shown && element.textContent !== shown) { tween.kill(); return; }
      shown = Math.round(counter.value).toLocaleString();
      element.textContent = shown;
    },
    onComplete: restore,
    onInterrupt: restore,
  });
  return tween;
}

// ---- Shared-element hand-off --------------------------------------------------------------------------
// A view about to be replaced remembers where an element sat (the notebook tapped on the Shelf, the cover
// being closed). The next view takes that rect and grows its own element out of it with `diaryFlyFrom`.

const ORIGIN_TTL_MS = 2000;
const origins = new Map<string, { rect: DOMRect; at: number }>();

export function rememberDiaryOrigin(key: string, element: Element | null | undefined): void {
  origins.delete(key);
  if (!element || typeof window === 'undefined') return;
  const rect = element.getBoundingClientRect();
  const onScreen = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
  if (onScreen) origins.set(key, { rect, at: Date.now() });
}

/** A fresh remembered rect for `key`, or null. It is dropped right after, so each hand-off plays once. */
export function takeDiaryOrigin(key: string): DOMRect | null {
  const entry = origins.get(key);
  if (!entry) return null;
  // Dropped on the next task rather than now: React StrictMode re-runs layout effects within this task in development.
  window.setTimeout(() => { if (origins.get(key) === entry) origins.delete(key); }, 0);
  return Date.now() - entry.at <= ORIGIN_TTL_MS ? entry.rect : null;
}

/** FLIP: `element` starts over `from` (scaled to that size) and glides into its own layout box. */
export function diaryFlyFrom(element: Element | null | undefined, from: DOMRect | null, options: { duration?: number; delay?: number; ease?: string } = {}): gsap.core.Tween | null {
  if (!element || !from || prefersReducedMotion()) return null;
  const to = element.getBoundingClientRect();
  if (!to.width || !to.height) return null;
  gsap.set(element, { transition: 'none', transformOrigin: '50% 50%' });
  return gsap.from(element, {
    x: from.left + from.width / 2 - (to.left + to.width / 2),
    y: from.top + from.height / 2 - (to.top + to.height / 2),
    scale: from.width / to.width,
    duration: options.duration ?? DIARY_DURATION.slow,
    delay: options.delay ?? 0,
    ease: options.ease ?? DIARY_EASE.glide,
    clearProps: DIARY_CLEAR_PROPS,
  });
}

/**
 * Runs `setup` inside a gsap.context scoped to `scope`. Every tween and timeline it creates is reverted on
 * unmount or when `deps` change, and a function it returns runs then too. It runs as a layout effect, so an
 * entrance starts before the first paint (no flash of the finished state). `reduced` is the current
 * prefers-reduced-motion answer.
 */
export function useDiaryMotion<T extends Element>(
  scope: RefObject<T | null>,
  setup: (reduced: boolean, root: T) => void | (() => void),
  deps: DependencyList = [],
): void {
  useLayoutEffect(() => {
    const root = scope.current;
    if (!root) return;
    const ctx = gsap.context(() => setup(prefersReducedMotion(), root), root);
    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
