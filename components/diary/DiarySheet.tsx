import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useDiaryLayer, useRestoreFocus } from './diaryLayers';
type DiaryMotionModule = typeof import('./diaryMotion');
interface DiarySheetProps {
  /** Accessible dialog name (also the visible heading unless `heading` is given). */
  label: string;
  heading?: React.ReactNode;
  /** Close requests: Escape, hardware Back, the scrim and the X button. */
  onClose: () => void;
  closeLabel?: string;
  wide?: boolean;
  /** Full screen on phones, a centred sheet from 768 px. */
  full?: boolean;
  footer?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /**
   * GSAP motion (diaryMotion.ts): the sheet rises in and its contents follow one after another, it sinks
   * out before `onClose` runs, and on phones the grabber and heading can be dragged down to close it.
   */
  animated?: boolean;
  /** With `animated`: whether a close request will really close (false: `onClose` runs at once, no exit). */
  canLeave?: () => boolean;
  children: React.ReactNode;
}
const isPhone = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;
/** Bottom sheet on phones, centred card on larger screens. Registers as the top layer while open. */
export const DiarySheet: React.FC<DiarySheetProps> = ({ label, heading, onClose, closeLabel, wide, full, footer, className, bodyClassName, animated, canLeave, children }) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  // The motion module is loaded on demand: the chat's "To Diary" bridge reaches this file through
  // DiaryHighlightSheet, and should not download GSAP for it (inside the studio it is already loaded).
  const motionRef = useRef<DiaryMotionModule | null>(null);
  const leavingRef = useRef(false);
  const latest = useRef({ onClose, canLeave });
  latest.current = { onClose, canLeave };

  const requestClose = () => {
    const { onClose: close, canLeave: allowed } = latest.current;
    if (leavingRef.current) return;
    const m = motionRef.current;
    const card = cardRef.current;
    const scrim = scrimRef.current;
    if (!animated || !m || !card || !scrim || m.prefersReducedMotion() || (allowed && !allowed())) { close(); return; }
    leavingRef.current = true;
    m.gsap.killTweensOf([card, scrim]);
    m.gsap.set([card, scrim], { pointerEvents: 'none', animation: 'none', transition: 'none' });
    m.gsap.to(scrim, { opacity: 0, duration: 0.26, ease: 'none' });
    const finish = () => { leavingRef.current = false; latest.current.onClose(); };
    if (isPhone()) m.gsap.to(card, { y: card.offsetHeight + 24, duration: 0.3, ease: m.DIARY_EASE.in, onComplete: finish });
    else m.gsap.to(card, { opacity: 0, y: 12, scale: 0.97, duration: 0.22, ease: m.DIARY_EASE.in, onComplete: finish });
  };

  useDiaryLayer(true, requestClose);
  useRestoreFocus(true);
  useEffect(() => {
    // After App's panel focus logic has run, move focus into the sheet itself.
    const frame = requestAnimationFrame(() => {
      const card = cardRef.current;
      if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Entrance: the scrim fades in, the sheet rises (phones) or settles (desktop), its rows follow.
  useLayoutEffect(() => {
    if (!animated) return;
    let cancelled = false;
    let ctx: { revert: () => void } | undefined;
    void import('./diaryMotion').then(m => {
      motionRef.current = m;
      const card = cardRef.current;
      const scrim = scrimRef.current;
      if (cancelled || !card || !scrim || m.prefersReducedMotion()) return;
      ctx = m.gsap.context(() => {
        const { gsap, DIARY_EASE } = m;
        gsap.set([scrim, card], { animation: 'none' });
        const tl = gsap.timeline();
        tl.from(scrim, { opacity: 0, duration: 0.24, ease: 'none', clearProps: 'opacity' }, 0);
        if (isPhone()) tl.from(card, { yPercent: 100, duration: 0.5, ease: DIARY_EASE.glide, clearProps: 'transform' }, 0);
        else tl.from(card, { opacity: 0, y: 16, scale: 0.97, duration: 0.38, ease: DIARY_EASE.out, clearProps: 'opacity,transform' }, 0);
        const rows: Element[] = Array.prototype.slice.call(card.querySelectorAll(':scope > .diary-sheet-body > *, :scope > .diary-sheet-foot'), 0, 10);
        const reveal = m.diaryReveal(rows, { y: 12, stagger: 0.045, duration: 0.34 });
        if (reveal) tl.add(reveal, 0.14);
      }, card);
    });
    return () => { cancelled = true; ctx?.revert(); };
  }, [animated]);

  // Phones: drag the grabber or heading down to close; a short drag springs back.
  const drag = useRef<{ id: number; y0: number; t0: number; dy: number } | null>(null);
  const onDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!animated || !motionRef.current || leavingRef.current || !isPhone() || motionRef.current.prefersReducedMotion()) return;
    if ((event.target as Element).closest('button, a, input, select, textarea')) return;
    drag.current = { id: event.pointerId, y0: event.clientY, t0: performance.now(), dy: 0 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const m = motionRef.current;
    if (!state || state.id !== event.pointerId || !m || !cardRef.current) return;
    state.dy = Math.max(0, event.clientY - state.y0);
    m.gsap.set(cardRef.current, { y: state.dy, animation: 'none', transition: 'none' });
  };
  const onDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const m = motionRef.current;
    if (!state || state.id !== event.pointerId) return;
    drag.current = null;
    if (!m || !cardRef.current) return;
    const speed = state.dy / Math.max(1, performance.now() - state.t0);
    if (state.dy > 110 || (state.dy > 36 && speed > 0.6)) requestClose();
    if (!leavingRef.current) m.gsap.to(cardRef.current, { y: 0, duration: 0.42, ease: m.DIARY_EASE.settle, clearProps: 'transform' });
  };
  const dragProps = animated ? { onPointerDown: onDragStart, onPointerMove: onDragMove, onPointerUp: onDragEnd, onPointerCancel: onDragEnd } : {};

  const classes = ['diary-sheet-card', 'diary-paper', wide && 'diary-sheet-wide', full && 'diary-sheet-full', animated && 'diary-sheet-animated', className].filter(Boolean).join(' ');
  return (
    <div ref={scrimRef} className="diary-scrim" onPointerDown={event => { if (event.target === event.currentTarget) requestClose(); }}>
      <div ref={cardRef} className={classes} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} data-diary-modal="">
        <div className="diary-sheet-grip" {...dragProps}>
          <span className="diary-grabber" aria-hidden="true" />
          <div className="diary-sheet-head">
            <h2>{heading ?? label}</h2>
            <button type="button" className="diary-icon-btn" aria-label={closeLabel || `Close ${label.toLowerCase()}`} onClick={requestClose}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className={['diary-sheet-body', bodyClassName].filter(Boolean).join(' ')}>{children}</div>
        {footer && <div className="diary-sheet-foot">{footer}</div>}
      </div>
    </div>
  );
};
