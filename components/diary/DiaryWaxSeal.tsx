import React, { useId } from 'react';
import type { DiaryMoodId } from '../../types';

// Inline SVG wax seals (D19: decorative art never uses icon fonts or images). Each mood has an embossed glyph.
export type DiarySealGlyph = DiaryMoodId | 'letter';

const GLYPHS: Record<DiarySealGlyph, React.ReactNode> = {
  warm: <><circle cx="12" cy="12" r="3.4" /><path d="M12 4.2v2.2M12 17.6v2.2M4.2 12h2.2M17.6 12h2.2M6.5 6.5 8 8M16 16l1.5 1.5M6.5 17.5 8 16M16 8l1.5-1.5" /></>,
  nostalgic: <><circle cx="12" cy="12" r="6.6" /><path d="M12 8.2V12l2.8 1.8" /></>,
  'late-night': <path d="M15.6 5.4a6.8 6.8 0 1 0 3.3 11.3 5.4 5.4 0 0 1-3.3-11.3Z" />,
  playful: <path d="M12 4.5c.5 3.6 2.4 5.5 6 6-3.6.5-5.5 2.4-6 6-.5-3.6-2.4-5.5-6-6 3.6-.5 5.5-2.4 6-6Z" />,
  heartfelt: <path d="M12 18.6s-6.4-3.9-6.4-8.4a3.5 3.5 0 0 1 6.4-1.9 3.5 3.5 0 0 1 6.4 1.9c0 4.5-6.4 8.4-6.4 8.4Z" />,
  milestone: <path d="m12 4.8 2.2 4.5 5 .7-3.6 3.5.9 4.9-4.5-2.4-4.5 2.4.9-4.9L4.8 10l5-.7Z" />,
  quiet: <><path d="M6 18c0-6.8 4.4-11.2 12-12-.8 7.6-5.2 12-12 12Z" /><path d="m6 18 6.6-6.6" /></>,
  bittersweet: <path d="M12 4.6s5.2 5.6 5.2 9a5.2 5.2 0 0 1-10.4 0c0-3.4 5.2-9 5.2-9Z" />,
  letter: <><path d="M5.5 8h13v8.5h-13z" /><path d="m5.5 8 6.5 5 6.5-5" /></>,
};

interface DiaryWaxSealProps {
  color: string;
  glyph: DiarySealGlyph;
  size?: number;
  className?: string;
  /** Accessible name; decorative (hidden) when omitted. */
  label?: string;
}

export const DiaryWaxSeal: React.FC<DiaryWaxSealProps> = ({ color, glyph, size = 28, className, label }) => {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg
      className={['diary-wax-seal', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={{ color }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <defs>
        <radialGradient id={`${id}-shade`} cx="36%" cy="30%" r="78%">
          <stop offset="0" stopColor="#fff" stopOpacity=".42" />
          <stop offset=".42" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".38" />
        </radialGradient>
      </defs>
      <g fill="currentColor">
        <circle cx="12" cy="12" r="10.1" />
        <circle cx="4.3" cy="7.4" r="1.9" />
        <circle cx="19.5" cy="6.3" r="1.6" />
        <circle cx="20.5" cy="15.9" r="1.8" />
        <circle cx="6.1" cy="19.7" r="1.7" />
        <circle cx="13.6" cy="21.7" r="1.2" />
      </g>
      <circle cx="12" cy="12" r="10.1" fill={`url(#${id}-shade)`} />
      <circle cx="12" cy="12" r="7.2" fill="none" stroke="rgba(0,0,0,.3)" strokeWidth=".9" />
      <circle cx="11.7" cy="11.7" r="7.2" fill="none" stroke="rgba(255,255,255,.2)" strokeWidth=".5" />
      <g fill="none" stroke="rgba(0,0,0,.38)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" transform="translate(4.96 5.06) scale(.62)">{GLYPHS[glyph]}</g>
      <g fill="none" stroke="rgba(255,247,232,.85)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" transform="translate(4.56 4.56) scale(.62)">{GLYPHS[glyph]}</g>
    </svg>
  );
};
