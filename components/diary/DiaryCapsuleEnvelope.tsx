import React, { useLayoutEffect, useRef, useState } from 'react';
import type { MemoryBubble } from '../../types';
import type { DiaryCapsuleState } from '../../utils/diary';
import { DiaryText } from '../../utils/diaryMarkdown';
import { DiaryWaxSeal } from './DiaryWaxSeal';
import { diaryReveal, gsap, prefersReducedMotion } from './diaryMotion';

interface DiaryCapsuleEnvelopeProps {
  entry: MemoryBubble;
  state: DiaryCapsuleState;
  /** The entry's accent colour, used for the wax. */
  accent: string;
  onOpenEarly: () => void;
  onBreakSeal: () => void;
}

type Opening = 'break' | 'early';

/**
 * D15: a sealed letter. While sealed (or ready but unbroken) the letter's words are never rendered:
 * only the title, the envelope label and the countdown are on the page.
 *
 * Opening it (GSAP): the wax trembles and cracks in two (opened early, it lifts off whole instead), the flap
 * swings up behind the letter, the letter rises out of its pocket and the envelope fades, and then the page
 * becomes the letter itself (the reader sets its lines in). Under reduced motion it opens at once.
 */
export const DiaryCapsuleEnvelope: React.FC<DiaryCapsuleEnvelopeProps> = ({ entry, state, accent, onOpenEarly, onBreakSeal }) => {
  const [confirming, setConfirming] = useState(false);
  const [opening, setOpening] = useState<Opening | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const done = useRef({ onOpenEarly, onBreakSeal });
  done.current = { onOpenEarly, onBreakSeal };

  const open = (kind: Opening) => {
    if (opening) return;
    if (prefersReducedMotion()) { (kind === 'break' ? onBreakSeal : onOpenEarly)(); return; }
    setOpening(kind);
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!opening || !root) return;
    const q = gsap.utils.selector(root);
    const seal = q('.diary-envelope-seal');
    const timeline = gsap.timeline({ onComplete: () => (opening === 'break' ? done.current.onBreakSeal() : done.current.onOpenEarly()) });
    if (opening === 'break') {
      timeline
        .to(seal, { keyframes: { rotation: [0, -8, 7, -4, 2, 0], scale: [1, 1.06, 1.08, 1.06, 1.04, 1.02] }, duration: 0.42, ease: 'none' })
        .set(seal, { opacity: 0 })
        .set(q('.diary-seal-half'), { opacity: 1 })
        .to(q('.diary-seal-half-a'), { x: -18, y: 30, rotation: -26, opacity: 0, duration: 0.66, ease: 'power2.in' }, '>')
        .to(q('.diary-seal-half-b'), { x: 20, y: 36, rotation: 30, opacity: 0, duration: 0.7, ease: 'power2.in' }, '<');
    } else {
      timeline.to(seal, { y: -14, scale: 1.1, opacity: 0, duration: 0.5, ease: 'power2.in' });
    }
    const flapAt = opening === 'break' ? 0.6 : 0.3;
    timeline
      .to(q('.diary-envelope-flap'), { rotationX: 180, transformPerspective: 640, duration: 0.62, ease: 'power2.inOut' }, flapAt)
      // Past upright, the open flap tucks behind the letter.
      .set(q('.diary-envelope-flap'), { zIndex: 0 }, flapAt + 0.31)
      .to(q('.diary-envelope-letter'), { yPercent: -40, duration: 0.62, ease: 'power3.out' }, flapAt + 0.4)
      .to(q('.diary-envelope'), { scale: 0.96, opacity: 0, duration: 0.36, ease: 'power1.in' }, flapAt + 0.94)
      .to(q('.diary-capsule-kicker, .diary-capsule-title, .diary-capsule-label, .diary-capsule-countdown, .diary-capsule > .diary-btn, .diary-capsule-confirm'), { opacity: 0, y: -6, duration: 0.3, stagger: 0.03, ease: 'power1.in' }, flapAt + 0.9);
    // Unmounted mid-way (the page turned), it stays sealed, as before.
    return () => { timeline.kill(); };
  }, [opening]);

  // The question appears beneath the envelope instead of replacing the link in one frame.
  const confirmRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!confirming) return;
    const tween = diaryReveal(confirmRef.current, { y: -6, duration: 0.3 });
    return () => { tween?.progress(1).kill(); };
  }, [confirming]);

  const glyph = entry.mood || 'letter';
  return (
    <div ref={rootRef} className="diary-capsule" data-diary-capsule={state.ready ? 'ready' : 'sealed'} data-breaking={opening ? 'true' : undefined}>
      <div className="diary-envelope" aria-hidden="true">
        <span className="diary-envelope-back" />
        <span className="diary-envelope-letter" />
        <span className="diary-envelope-pocket" />
        <span className="diary-envelope-flap" />
        <span className="diary-envelope-seal"><DiaryWaxSeal color={accent} glyph={glyph} size={66} /></span>
        {opening === 'break' && (
          <>
            <span className="diary-envelope-seal diary-seal-half diary-seal-half-a"><DiaryWaxSeal color={accent} glyph={glyph} size={66} /></span>
            <span className="diary-envelope-seal diary-seal-half diary-seal-half-b"><DiaryWaxSeal color={accent} glyph={glyph} size={66} /></span>
          </>
        )}
      </div>
      <p className="diary-capsule-kicker">{state.ready ? 'Ready to open' : 'Sealed letter'}</p>
      <h2 className="diary-capsule-title"><DiaryText text={entry.title || 'A letter for later'} /></h2>
      {entry.sealedPrompt?.trim() && <p className="diary-capsule-label">“<DiaryText text={entry.sealedPrompt.trim()} />”</p>}
      <p className="diary-capsule-countdown">{state.countdownLabel}</p>
      {state.ready ? (
        <button type="button" className="diary-btn diary-btn-primary" onClick={() => open('break')} disabled={Boolean(opening)}>Break the seal</button>
      ) : confirming ? (
        <div ref={confirmRef} className="diary-capsule-confirm" role="group" aria-label="Open this letter early?">
          <p>Open it before its day? It reseals the next time the app loads.</p>
          <div className="diary-capsule-confirm-actions">
            <button type="button" className="diary-btn" onClick={() => setConfirming(false)} disabled={Boolean(opening)}>Keep it sealed</button>
            <button type="button" className="diary-btn diary-btn-primary" onClick={() => open('early')} disabled={Boolean(opening)}>Open early</button>
          </div>
        </div>
      ) : (
        <button type="button" className="diary-link-btn diary-capsule-early" onClick={() => setConfirming(true)}>Open Early</button>
      )}
    </div>
  );
};
