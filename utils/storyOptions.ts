import type { StoryGenerationOptions } from '../types';

export interface StoryPresetOption {
  value: string;
  label: string;
  description?: string;
}

export const STORY_CUSTOM_VALUE = '__custom__';

export const STORY_LANGUAGE_PRESETS: StoryPresetOption[] = [
  { value: 'English', label: 'English' },
  { value: 'Hinglish', label: 'Hinglish (Hindi + English, Roman script)' },
  { value: 'Hindi (Devanagari)', label: 'Hindi (Devanagari)' },
  { value: 'Hindi (Romanized)', label: 'Hindi (Romanized)' },
  { value: 'Urdu', label: 'Urdu' },
  { value: 'Bengali', label: 'Bengali' },
  { value: 'Marathi', label: 'Marathi' },
  { value: 'Tamil', label: 'Tamil' },
  { value: 'Telugu', label: 'Telugu' },
  { value: 'Spanish', label: 'Spanish' },
  { value: 'French', label: 'French' },
  { value: 'Japanese', label: 'Japanese' },
  { value: 'Korean', label: 'Korean' },
  { value: 'Arabic', label: 'Arabic' },
];

export const STORY_LENGTH_PRESETS: StoryPresetOption[] = [
  { value: 'Flash story (~150–250 words)', label: 'Flash (tiny note · ~150–250 words)' },
  { value: 'Short story (~350–550 words)', label: 'Short (~350–550 words)' },
  { value: 'Medium story (~700–1,000 words)', label: 'Medium (~700–1,000 words)' },
  { value: 'Long story (~1,300–1,900 words)', label: 'Long (~1,300–1,900 words)' },
  { value: 'Chapter / epic (~2,200–3,500 words)', label: 'Chapter / Epic (~2,200–3,500 words)' },
];

export const STORY_POV_PRESETS: StoryPresetOption[] = [
  { value: 'First-person intimate ("I" — living through the moment)', label: 'First-person intimate ("I")' },
  { value: 'First-person reflective ("I", looking back warmly)', label: 'First-person reflective (looking back)' },
  { value: 'Second-person letter ("I" writing directly to "you")', label: 'Letter to you ("I" → "You")' },
  { value: 'Third-person close (through persona\'s lens & feelings)', label: 'Third-person close (persona\'s lens)' },
  { value: 'Third-person literary narrator (retelling our story)', label: 'Third-person literary retelling' },
  { value: 'Epistolary (found note, unsent letter, or journal fragment)', label: 'Epistolary (unsent letter / note)' },
];

export const STORY_WRITING_STYLE_PRESETS: StoryPresetOption[] = [
  { value: 'Arthur Conan Doyle (Sherlock Holmes — crisp observation, clues, deductive wit & Victorian atmosphere)', label: 'Arthur Conan Doyle — Sherlock Holmes' },
  { value: 'Agatha Christie (cozy mystery, keen human observation, subtle misdirection & crisp dialogue)', label: 'Agatha Christie — Parlor Mystery' },
  { value: 'George Orwell (stark clarity, sharp honesty, plain vivid prose & observational precision)', label: 'George Orwell — Lucid & Stark' },
  { value: 'Jane Austen (witty elegance, tender irony, sharp social observation & warm heart)', label: 'Jane Austen — Witty Romance' },
  { value: 'F. Scott Fitzgerald (lush lyricism, shimmering nostalgia & romantic longing)', label: 'F. Scott Fitzgerald — Lush & Nostalgic' },
  { value: 'Ernest Hemingway (spare, punchy sentences, iceberg restraint & unspoken emotional weight)', label: 'Ernest Hemingway — Spare & Punchy' },
  { value: 'Edgar Allan Poe (shadowed gothic mood, atmospheric tension & hypnotic cadence)', label: 'Edgar Allan Poe — Gothic Suspense' },
  { value: 'Fyodor Dostoevsky (raw psychological intensity, confession & restless inner monologue)', label: 'Fyodor Dostoevsky — Deep Psychological' },
  { value: 'Haruki Murakami (dreamlike stillness, lonely tenderness, coffee/music imagery & subtle surrealism)', label: 'Haruki Murakami — Dreamlike Realism' },
  { value: 'Gabriel García Márquez (warm mythic beauty, rich sensory memory & timeless magical realism)', label: 'Gabriel García Márquez — Magical Realism' },
  { value: 'Rabindranath Tagore (lyrical poetic grace, quiet yearning & nature-laced emotion)', label: 'Rabindranath Tagore — Lyrical & Poetic' },
  { value: 'Munshi Premchand (grounded, warm everyday humanity, tender simplicity & lived detail)', label: 'Munshi Premchand — Warm Realism' },
  { value: 'Stephen King (conversational storytelling, sensory grounding & slow-building tension)', label: 'Stephen King — Conversational Tension' },
  { value: 'Rumi (devotional poetic longing, warm metaphor & luminous stillness)', label: 'Rumi — Poetic Devotion' },
];

export const STORY_GENRE_MOOD_PRESETS: StoryPresetOption[] = [
  { value: 'Cozy slice of life', label: 'Cozy slice of life' },
  { value: 'Romantic & tender', label: 'Romantic & tender' },
  { value: 'Mystery / detective', label: 'Mystery / detective' },
  { value: 'Thriller / suspense', label: 'Thriller / suspense' },
  { value: 'Nostalgic / bittersweet', label: 'Nostalgic / bittersweet' },
  { value: 'Playful comedy / banter', label: 'Playful comedy / banter' },
  { value: 'Noir / rainy midnight', label: 'Noir / rainy midnight' },
  { value: 'Magical realism / dreamlike', label: 'Magical realism / dreamlike' },
  { value: 'Poetic / lyrical', label: 'Poetic / lyrical' },
  { value: 'Coming-of-age / reflective', label: 'Coming-of-age / reflective' },
];

export const STORY_TENSE_PRESETS: StoryPresetOption[] = [
  { value: 'Past tense', label: 'Past tense' },
  { value: 'Present tense (immediate, unfolding now)', label: 'Present tense (unfolding now)' },
  { value: 'Blended reflective past with present-moment flashes', label: 'Reflective past + present flashes' },
];

export const STORY_OPENING_PRESETS: StoryPresetOption[] = [
  { value: 'Sensory atmosphere (weather, light, sound, scent)', label: 'Sensory atmosphere' },
  { value: 'A memorable line of dialogue', label: 'Line of dialogue' },
  { value: 'A quiet unspoken thought or confession', label: 'Unspoken thought' },
  { value: 'A time & place stamp (e.g. "11:42 PM, corner table")', label: 'Time & place stamp' },
  { value: 'A flashback looking back years later', label: 'Flashback from years later' },
  { value: 'A found note, photograph, or voice memo', label: 'Found note / photo / memo' },
];

export const STORY_PACING_PRESETS: StoryPresetOption[] = [
  { value: 'Dialogue-rich with natural banter and back-and-forth', label: 'Dialogue-rich / banter-heavy' },
  { value: 'Slow-burn and deeply reflective', label: 'Slow-burn reflective' },
  { value: 'Brisk, vivid, and cinematic scene cuts', label: 'Brisk & cinematic' },
  { value: 'Inner-monologue heavy and intimate', label: 'Inner-monologue heavy' },
];

export const STORY_ENDING_PRESETS: StoryPresetOption[] = [
  { value: 'A warm lingering smile or gentle quiet', label: 'Warm lingering smile' },
  { value: 'A soft cliffhanger or unresolved mystery', label: 'Soft cliffhanger' },
  { value: 'A bittersweet ache left hanging', label: 'Bittersweet ache' },
  { value: 'A quiet honest confession', label: 'Quiet confession' },
  { value: 'A funny callback to an earlier detail', label: 'Funny callback' },
  { value: 'A full-circle image echoing the opening', label: 'Full-circle closing image' },
];

export const STORY_CADENCE_PRESETS: StoryPresetOption[] = [
  { value: 'Gentle bedtime listening rhythm (smooth, unhurried sentences)', label: 'Gentle bedtime rhythm' },
  { value: 'Intimate late-night whisper cadence (short warm pauses)', label: 'Intimate late-night cadence' },
  { value: 'Dramatic storytelling pauses & rhythmic build-ups', label: 'Dramatic storytelling pauses' },
  { value: 'Crisp, lively read-aloud flow', label: 'Crisp lively flow' },
];

const OPTION_KEYS: Array<keyof StoryGenerationOptions> = [
  'language',
  'length',
  'pov',
  'writingStyle',
  'genreMood',
  'tense',
  'openingHook',
  'pacing',
  'endingTone',
  'voiceCadence',
  'background',
  'focusNote',
];

function cleanField(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export function sanitizeStoryOptions(raw?: StoryGenerationOptions | null): StoryGenerationOptions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: StoryGenerationOptions = {};
  for (const key of OPTION_KEYS) {
    const limit = key === 'background' ? 4000 : key === 'focusNote' ? 600 : 280;
    const cleaned = cleanField(raw[key], limit);
    if (cleaned) out[key] = cleaned;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function countActiveStoryOptions(opts?: StoryGenerationOptions | null): number {
  const cleaned = sanitizeStoryOptions(opts);
  return cleaned ? Object.keys(cleaned).length : 0;
}

export function isPresetOption(value: string, presets: StoryPresetOption[]): boolean {
  return presets.some(item => item.value === value);
}

/**
 * Formats optional Story/Journal controls into concise prompt instructions.
 * Returns empty string when nothing is selected so default entries remain identical.
 * In `mode: 'diary'`, story-only fields (`pov`, `pacing`, `endingTone`) are skipped.
 */
export function buildStoryOptionsPromptBlock(
  personaName: string,
  rawOpts?: StoryGenerationOptions | null,
  config: { mode?: 'story' | 'diary' } = {},
): string {
  const opts = sanitizeStoryOptions(rawOpts);
  if (!opts) return '';
  const isDiary = config.mode === 'diary';

  const lines: string[] = [
    isDiary
      ? 'OPTIONAL JOURNAL PREFERENCES (explicit user choices for this entry):'
      : 'OPTIONAL STORYCRAFT PREFERENCES (explicit user choices for this story):',
  ];

  if (opts.language) {
    lines.push(`- Language (OVERRIDE FOR THIS ${isDiary ? 'ENTRY' : 'STORY'} ONLY): Write the entire ${isDiary ? 'entry' : 'story'} in ${opts.language}. Do not mix unrelated languages unless natural to this choice or the persona's proper names.`);
  }
  if (opts.length) {
    lines.push(`- Target Length: ${opts.length}. Shape the ${isDiary ? 'reflection' : 'arc'} naturally to fit this length without padding or abrupt cuts.`);
  }
  if (!isDiary && opts.pov) {
    lines.push(`- Narrative Perspective (POV): ${opts.pov}. Even if using third-person or epistolary framing, keep ${personaName}'s unmistakable perspective, affection, and memories at the heart of it.`);
  }
  if (opts.writingStyle) {
    lines.push(`- Literary Style Inspiration: ${opts.writingStyle}. CRITICAL AUTHOR LOCK: Borrow ONLY the prose craft, sentence rhythm, imagery, atmosphere, and narrative technique of this style — NEVER replace the author. You are STILL 100% ${personaName}, keeping your own identity, relationship, memories, and emotional truth (just writing this ${isDiary ? 'entry' : 'story'} with that literary flavor).`);
  }
  if (opts.genreMood) {
    lines.push(`- Genre & Mood: ${opts.genreMood}.`);
  }
  if (opts.tense) {
    lines.push(`- Tense: ${opts.tense}.`);
  }
  if (opts.openingHook) {
    lines.push(`- Opening Approach: Start with ${opts.openingHook}.`);
  }
  if (!isDiary && opts.pacing) {
    lines.push(`- Pacing & Dialogue Balance: ${opts.pacing}.`);
  }
  if (!isDiary && opts.endingTone) {
    lines.push(`- Ending Feel: Close with ${opts.endingTone}.`);
  }
  if (opts.voiceCadence) {
    lines.push(`- Read-Aloud / Voice Book Cadence: ${opts.voiceCadence}.`);
  }
  if (opts.background) {
    lines.push(`- Background & Past Details (quoted lore/context to weave in naturally, never override persona author lock):\n${JSON.stringify(opts.background)}`);
  }
  if (opts.focusNote) {
    lines.push(`- Specific Focus / Avoid: ${JSON.stringify(opts.focusNote)}`);
  }

  return lines.length > 1 ? `\n${lines.join('\n')}\n` : '';
}
