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
  'matcha-linen': {
    id: 'matcha-linen',
    label: 'Matcha Linen',
    tagline: 'Soft sage-cream weave with deep moss ink',
    backdrop: '#18211b',
    paper: '#f2f5ed',
    paperEdge: '#e5ecdc',
    ink: '#253127',
    muted: '#5f7061',
    accent: '#4f6d52',
    gutter: 'rgba(37,49,39,0.14)',
    dark: false,
    cover: { cloth: '#4f6d52', clothDeep: '#324835', foil: '#eef2e2' },
    extras: { ornamentOpacity: 0.06 },
  },
  'blush-vellum': {
    id: 'blush-vellum',
    label: 'Blush Vellum',
    tagline: 'Tender rosewater vellum and plum ink',
    backdrop: '#261b1f',
    paper: '#fdf2f3',
    paperEdge: '#f6e4e6',
    ink: '#3b232a',
    muted: '#87646f',
    accent: '#c06c84',
    gutter: 'rgba(59,35,42,0.14)',
    dark: false,
    cover: { cloth: '#a65b70', clothDeep: '#6e3848', foil: '#fff0f2' },
    extras: { ornamentOpacity: 0.07 },
  },
  'starry-plum': {
    id: 'starry-plum',
    label: 'Starry Plum',
    tagline: 'Velvet twilight paper with lilac-gold foil',
    backdrop: '#0f0b15',
    paper: '#191322',
    paperEdge: '#140f1c',
    ink: '#ede4f5',
    muted: '#a495b5',
    accent: '#d8b4e2',
    gutter: 'rgba(0,0,0,0.48)',
    dark: true,
    cover: { cloth: '#2c1f3d', clothDeep: '#181024', foil: '#e6c9f0' },
    extras: { hairline: 'rgba(216,180,226,0.22)' },
  },
  'vintage-postcard': {
    id: 'vintage-postcard',
    label: 'Vintage Postcard',
    tagline: 'Sunlit ivory card with terracotta airmail lines',
    backdrop: '#261d17',
    paper: '#f6ecd7',
    paperEdge: '#ebd9b9',
    ink: '#3b2c1e',
    muted: '#7c6550',
    accent: '#b3543b',
    gutter: 'rgba(59,44,30,0.18)',
    dark: false,
    cover: { cloth: '#9d4a35', clothDeep: '#6a2e20', foil: '#f6e3c1' },
    extras: { ruleLine: '#e4d4b9', marginRule: 'rgba(179,84,59,0.24)' },
  },
  'ocean-mist': {
    id: 'ocean-mist',
    label: 'Ocean Mist',
    tagline: 'Breezy sea-glass paper with harbor ink',
    backdrop: '#101d22',
    paper: '#edf5f7',
    paperEdge: '#dfecf0',
    ink: '#1a313a',
    muted: '#52707a',
    accent: '#2a7f86',
    gutter: 'rgba(26,49,58,0.14)',
    dark: false,
    cover: { cloth: '#256c73', clothDeep: '#16454a', foil: '#e2f2f3' },
  },
  'espresso-journal': {
    id: 'espresso-journal',
    label: 'Espresso Journal',
    tagline: 'Dark roast paper with warm amber-copper foil',
    backdrop: '#110c09',
    paper: '#1d1713',
    paperEdge: '#17110e',
    ink: '#efe4d2',
    muted: '#a49481',
    accent: '#d89a56',
    gutter: 'rgba(0,0,0,0.5)',
    dark: true,
    cover: { cloth: '#3a281d', clothDeep: '#21160f', foil: '#e4b375' },
    extras: { hairline: 'rgba(216,154,86,0.22)' },
  },
};

export const DIARY_THEME_ORDER: DiaryStationeryThemeId[] = [
  'cream-parchment',
  'midnight-gold',
  'kraft-scrapbook',
  'pressed-floral',
  'ruled-ledger',
  'rainy-dusk',
  'matcha-linen',
  'blush-vellum',
  'starry-plum',
  'vintage-postcard',
  'ocean-mist',
  'espresso-journal',
];

// Devanagari and colour-emoji fallbacks appended to every stack (no web fonts, so nothing loads over the network).
export const DIARY_FONT_FALLBACKS = '"Nirmala UI", "Noto Sans Devanagari", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';

export const DIARY_FONTS: Record<DiaryFontPreset, { label: string; stack: string }> = {
  'literary-serif': { label: 'Literary Serif', stack: `"Georgia", "Iowan Old Style", "Palatino Linotype", serif, ${DIARY_FONT_FALLBACKS}` },
  handwritten: { label: 'Handwritten', stack: `"Segoe Print", "Bradley Hand", "Caveat", cursive, ${DIARY_FONT_FALLBACKS}` },
  typewriter: { label: 'Typewriter', stack: `"Courier New", "American Typewriter", ui-monospace, monospace, ${DIARY_FONT_FALLBACKS}` },
  'clean-sans': { label: 'Clean Sans', stack: `"Inter", system-ui, -apple-system, sans-serif, ${DIARY_FONT_FALLBACKS}` },
  'storybook-script': { label: 'Storybook Script', stack: `"Palatino Linotype", "Book Antiqua", "Apple Chancery", "URW Chancery L", cursive, ${DIARY_FONT_FALLBACKS}` },
  'modern-editorial': { label: 'Modern Editorial', stack: `"Didot", "Bodoni MT", "Cambria", "Times New Roman", serif, ${DIARY_FONT_FALLBACKS}` },
  'fountain-pen': { label: 'Fountain Pen', stack: `"Lucida Handwriting", "Segoe Script", "Snell Roundhand", "Brush Script MT", cursive, ${DIARY_FONT_FALLBACKS}` },
  'soft-rounded': { label: 'Soft Rounded', stack: `"Trebuchet MS", "Avenir Next Rounded", "Nunito", ui-rounded, sans-serif, ${DIARY_FONT_FALLBACKS}` },
};

export const DIARY_FONT_ORDER: DiaryFontPreset[] = [
  'literary-serif',
  'handwritten',
  'typewriter',
  'clean-sans',
  'storybook-script',
  'modern-editorial',
  'fountain-pen',
  'soft-rounded',
];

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
