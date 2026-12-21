import type { DiaryFontPreset, DiaryMoodId, DiaryStationeryThemeId } from '../types';

// One palette source for Diary Studio. components/diary/diaryThemes.css declares the same values as
// `--diary-*` custom properties under `.diary-theme-<id>`; tests/diary-studio.test.ts checks the two stay equal.
export interface DiaryThemeTokens {
  id: DiaryStationeryThemeId;
  label: string;
  tagline: string;
  backdrop: string;
  paper: string;
  paperEdge: string;
  ink: string;
  muted: string;
  accent: string;
  gutter: string;
  dark: boolean;
  /** Cloth binding used by notebook covers that pick this theme as their cover. */
  cover: { cloth: string; clothDeep: string; foil: string };
  extras?: {
    ruleLine?: string;
    marginRule?: string;
    ornamentOpacity?: number;
    washi?: [string, string];
    hairline?: string;
  };
}

export const DIARY_THEMES: Record<DiaryStationeryThemeId, DiaryThemeTokens> = {
  'cream-parchment': {
    id: 'cream-parchment',
    label: 'Warm Cream Parchment',
    tagline: 'Dark ink on cream, a walnut desk underneath',
    backdrop: '#1f1b17',
    paper: '#faf4e8',
    paperEdge: '#f3ead6',
    ink: '#2e241b',
    muted: '#7a6856',
    accent: '#9a342a',
    gutter: 'rgba(62,40,20,0.16)',
    dark: false,
    cover: { cloth: '#8c3a2e', clothDeep: '#5e231b', foil: '#e9c98f' },
  },
  'midnight-gold': {
    id: 'midnight-gold',
    label: 'Midnight Ink & Gold',
    tagline: 'Gold foil on midnight paper, for late nights',
    backdrop: '#090b10',
    paper: '#121621',
    paperEdge: '#0f131d',
    ink: '#ece3cf',
    muted: '#9a9382',
    accent: '#d4a94d',
    gutter: 'rgba(0,0,0,0.45)',
    dark: true,
    cover: { cloth: '#1b2233', clothDeep: '#0d111b', foil: '#d4a94d' },
    extras: { hairline: 'rgba(212,169,77,0.22)' },
  },
  'kraft-scrapbook': {
    id: 'kraft-scrapbook',
    label: 'Kraft Scrapbook',
    tagline: 'Fibrous kraft paper and soft washi tape',
    backdrop: '#2b2119',
    paper: '#e6d2b5',
    paperEdge: '#d8c09c',
    ink: '#2d2219',
    muted: '#6a543f',
    accent: '#556b4d',
    gutter: 'rgba(45,34,25,0.22)',
    dark: false,
    cover: { cloth: '#7a5a38', clothDeep: '#4f3a23', foil: '#f3e6cc' },
    extras: { washi: ['rgba(246,236,214,0.78)', 'rgba(171,191,150,0.62)'] },
  },
  'pressed-floral': {
    id: 'pressed-floral',
    label: 'Pressed Floral Linen',
    tagline: 'Cotton rag paper with a pressed sprig',
    backdrop: '#221d20',
    paper: '#fcf8f5',
    paperEdge: '#f5ece9',
    ink: '#35282c',
    muted: '#846e74',
    accent: '#b56576',
    gutter: 'rgba(53,40,44,0.14)',
    dark: false,
    cover: { cloth: '#8d5160', clothDeep: '#5f3440', foil: '#fff1ec' },
    extras: { ornamentOpacity: 0.08 },
  },
  'ruled-ledger': {
    id: 'ruled-ledger',
    label: 'Classic Ruled Ledger',
    tagline: 'Ruled lines and a faint red margin',
    backdrop: '#182026',
    paper: '#f8f9f4',
    paperEdge: '#eff1ea',
    ink: '#1e293b',
    muted: '#64748b',
    accent: '#1f6f5b',
    gutter: 'rgba(30,41,59,0.12)',
    dark: false,
    cover: { cloth: '#1f5a4b', clothDeep: '#123a30', foil: '#e8dcb5' },
    extras: { ruleLine: '#d8e1e8', marginRule: 'rgba(196,90,90,0.22)' },
  },
  'rainy-dusk': {
    id: 'rainy-dusk',
    label: 'Rainy Dusk Paper',
    tagline: 'Cool misty stationery in slate blue',
    backdrop: '#0e141a',
    paper: '#e8eef2',
    paperEdge: '#dce5eb',
    ink: '#1f2c36',
    muted: '#556775',
    accent: '#3d5a80',
    gutter: 'rgba(31,44,54,0.16)',
    dark: false,
    cover: { cloth: '#3d5a80', clothDeep: '#243a57', foil: '#e3ecf3' },
  },
};

export const DIARY_THEME_ORDER: DiaryStationeryThemeId[] = [
  'cream-parchment',
  'midnight-gold',
  'kraft-scrapbook',
  'pressed-floral',
  'ruled-ledger',
  'rainy-dusk',
];

// Devanagari and colour-emoji fallbacks appended to every stack (no web fonts, so nothing loads over the network).
export const DIARY_FONT_FALLBACKS = '"Nirmala UI", "Noto Sans Devanagari", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';

export const DIARY_FONTS: Record<DiaryFontPreset, { label: string; stack: string }> = {
  'literary-serif': { label: 'Literary Serif', stack: `"Georgia", "Iowan Old Style", "Palatino Linotype", serif, ${DIARY_FONT_FALLBACKS}` },
  handwritten: { label: 'Handwritten', stack: `"Segoe Print", "Bradley Hand", "Caveat", cursive, ${DIARY_FONT_FALLBACKS}` },
  typewriter: { label: 'Typewriter', stack: `"Courier New", "American Typewriter", ui-monospace, monospace, ${DIARY_FONT_FALLBACKS}` },
  'clean-sans': { label: 'Clean Sans', stack: `"Inter", system-ui, -apple-system, sans-serif, ${DIARY_FONT_FALLBACKS}` },
};

export const DIARY_FONT_ORDER: DiaryFontPreset[] = ['literary-serif', 'handwritten', 'typewriter', 'clean-sans'];

export const DIARY_DEFAULT_THEME: DiaryStationeryThemeId = 'cream-parchment';
export const DIARY_DEFAULT_FONT: DiaryFontPreset = 'literary-serif';

export type DiaryTextSize = 'S' | 'M' | 'L';
/** Body font size in px: phones (< 1024 px) and the desktop spread. */
export const DIARY_TEXT_SIZES: Record<DiaryTextSize, { phone: number; desktop: number }> = {
  S: { phone: 15.5, desktop: 16.5 },
  M: { phone: 17, desktop: 18 },
  L: { phone: 18.5, desktop: 19.5 },
};
export const DIARY_LINE_HEIGHT = 1.72;
/** Ink-Saver print paper: dark themes print as a cream sheet (gold accents for Midnight Gold), never a black page. */
export const DIARY_INK_SAVER = {
  paper: '#fffdf8',
  paperEdge: '#f6f0e4',
  ink: '#2a2118',
  muted: '#6b5a48',
  gold: '#b08a3a',
  accentFor: (theme: DiaryStationeryThemeId) => (theme === 'midnight-gold' ? '#b08a3a' : DIARY_THEMES[theme].dark ? '#7a5a2e' : DIARY_THEMES[theme].accent),
};

/** Wax-seal colours for entry moods. */
export const DIARY_MOODS: Record<DiaryMoodId, { label: string; seal: string }> = {
  warm: { label: 'Warm', seal: '#c8742f' },
  nostalgic: { label: 'Nostalgic', seal: '#8a6f9e' },
  'late-night': { label: 'Late night', seal: '#2f3a6b' },
  playful: { label: 'Playful', seal: '#e0795b' },
  heartfelt: { label: 'Heartfelt', seal: '#a8323e' },
  milestone: { label: 'Milestone', seal: '#b8912f' },
  quiet: { label: 'Quiet', seal: '#6f8a7a' },
  bittersweet: { label: 'Bittersweet', seal: '#7d4b5b' },
};

export const isDiaryThemeId = (value: unknown): value is DiaryStationeryThemeId =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DIARY_THEMES, value);

export const isDiaryFontPreset = (value: unknown): value is DiaryFontPreset =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DIARY_FONTS, value);
