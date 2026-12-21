import type { DiaryNarrationChunkMeta } from '../types';
import { splitDiaryParagraphs, stripDiaryMarkdown } from './diary';
import { stripEmojis } from './audio';

// Persona Voice Book audio (v2.0.0 Phase 4, slice 4C): the spoken-text sanitizer, the pause-aware chunker
// and the 24 kHz mono PCM16 WAV stitcher. Stored diary text is never changed; everything here works on copies.

export const DIARY_SAMPLE_RATE = 24000;
/** Silence between parts that end on a paragraph: a calm breath before the next one. */
export const DIARY_PARAGRAPH_GAP_MS = 480;
/** Silence where one long paragraph was split across two parts. */
export const DIARY_SPLIT_GAP_MS = 200;

// ---------------------------------------------------------------------------
// Spoken text
// ---------------------------------------------------------------------------

export interface DiarySpokenParagraph { paragraphIndex: number; displayText: string; spokenText: string }
export interface DiaryPreparedSpeech { paragraphs: DiarySpokenParagraph[]; intro?: string }
export interface DiaryTtsPrepareOptions { readTitleAndDate?: boolean; title?: string; dateLabel?: string }

// `*sighs*` and friends become bracket cues, which the TTS service turns into real vocal sounds.
const VOCAL_CUE = /\*\s*((?:laugh|chuckl|giggl|sigh|gasp|whisper|sob|cough|yawn|groan|pause)[a-z]*(?:\s+[a-z]+){0,2})\s*\*/gi;
const RUPEES = /(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d+)?)/g;
const DOLLARS = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
const PERCENT = /(\d+(?:\.\d+)?)\s?%/g;
// Arrows, box drawing, shapes, bullets, tildes, text-style selectors, skin tones and flag tags are decoration.
const DECORATION = /[\u2190-\u21FF\u2500-\u25FF\u2B00-\u2BFF\u2022\u2023\u2043\u2219~\uFE0E\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu;
const STRAY_UNDERSCORE = /(^|[\s([{"'“‘])_+|_+(?=$|[\s)\]}"'”’.,!?;:…])/g;

const plainAmount = (digits: string) => digits.replace(/,/g, '');
const amountWords = (digits: string, one: string, many: string) => {
  const value = plainAmount(digits);
  return `${value} ${value === '1' ? one : many}`;
};

/** One line as it should be spoken: markers, emoji and decoration gone; money and percentages in words. */
function speakLine(line: string): string {
  const text = stripDiaryMarkdown(line.replace(VOCAL_CUE, (_match, cue: string) => `[${cue.trim()}]`))
    .replace(/\*+/g, '')
    .replace(STRAY_UNDERSCORE, '$1')
    .replace(RUPEES, (_match, digits: string) => amountWords(digits, 'rupee', 'rupees'))
    .replace(DOLLARS, (_match, digits: string) => amountWords(digits, 'dollar', 'dollars'))
    .replace(PERCENT, '$1 percent')
    .replace(DECORATION, ' ');
  return stripEmojis(text).replace(/\s+/g, ' ').trim();
}

/** Line breaks inside a paragraph (poems, a salutation line) become a soft comma pause. */
function speakParagraph(paragraph: string): string {
  return paragraph.split('\n').map(speakLine).filter(Boolean)
    .reduce((spoken, line) => (spoken ? `${spoken}${/[\p{L}\p{N}]$/u.test(spoken) ? ',' : ''} ${line}` : line), '');
}

const withFullStop = (text: string) => (/[.!?…]["'”’)\]]*$/.test(text) ? text : `${text}.`);

/**
 * Splits an entry into spoken paragraphs (keeping each paragraph's original index) and, when
 * `readTitleAndDate` is on (the default), an intro with the title and date for the first part.
 */
export function prepareDiaryTextForTts(summary: string | undefined, options: DiaryTtsPrepareOptions = {}): DiaryPreparedSpeech {
  const paragraphs: DiarySpokenParagraph[] = [];
  splitDiaryParagraphs(summary).forEach((displayText, paragraphIndex) => {
    const spokenText = speakParagraph(displayText);
    if (spokenText) paragraphs.push({ paragraphIndex, displayText, spokenText });
  });
  if (options.readTitleAndDate === false) return { paragraphs };
  const title = speakLine(options.title || '');
  const date = speakLine((options.dateLabel || '').replace(/\s*[–—]\s*/g, ' to '));
  const intro = [title, date].filter(Boolean).map(withFullStop).join(' ');
  return intro ? { paragraphs, intro } : { paragraphs };
}

// ---------------------------------------------------------------------------
// Pause-aware chunking
// ---------------------------------------------------------------------------

/** A run of one paragraph's spoken text inside a part (`paragraphIndex` -1 is the title and date). */
export interface DiaryTtsSegment { paragraphIndex: number; start: number; chars: number }
export interface DiaryTtsChunk {
  index: number;
  text: string;
  paragraphIndices: number[];
  /** The part stops inside a paragraph, so the next one follows after a shorter pause. */
  endsMidParagraph: boolean;
  segments: DiaryTtsSegment[];
}
export interface DiaryChunkOptions { targetMin?: number; targetMax?: number; hardMax?: number }

interface SpeechUnit { text: string; paragraphIndex: number; start: number; endsParagraph: boolean }

const INTRO_INDEX = -1;
const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+/g;
const CLAUSE_END = /[,;]\s+/g;

function splitAfter(text: string, boundary: RegExp): string[] {
  const pieces: string[] = [];
  const pattern = new RegExp(boundary.source, 'g');
  let from = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const end = match.index + match[0].length;
    const piece = text.slice(from, end).trim();
    if (piece) pieces.push(piece);
    from = end;
  }
  const rest = text.slice(from).trim();
  if (rest) pieces.push(rest);
  return pieces;
}

function splitAtWords(text: string, max: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    if (!word) continue;
    if (current && current.length + 1 + word.length > max) { pieces.push(current); current = ''; }
    if (word.length > max) {
      // One unbroken run longer than a part (a pasted link): cut it plainly.
      for (let i = 0; i < word.length; i += max) pieces.push(word.slice(i, i + max));
      continue;
    }
    current = current ? `${current} ${word}` : word;
  }
  if (current) pieces.push(current);
  return pieces;
}

function paragraphUnits(paragraphIndex: number, text: string, targetMax: number, hardMax: number): SpeechUnit[] {
  const pieces = text.length <= targetMax
    ? [text]
    : splitAfter(text, SENTENCE_END).flatMap(sentence => (sentence.length <= hardMax
      ? [sentence]
      : splitAfter(sentence, CLAUSE_END).flatMap(clause => (clause.length <= hardMax ? [clause] : splitAtWords(clause, targetMax)))));
  let start = 0;
  return pieces.map((piece, index) => {
    const unit = { text: piece, paragraphIndex, start, endsParagraph: index === pieces.length - 1 };
    start += piece.length + 1;
    return unit;
  });
}

const separatorLength = (previous: SpeechUnit, next: SpeechUnit) => (previous.paragraphIndex === next.paragraphIndex ? 1 : 2);
const joinedLength = (units: SpeechUnit[]) => units.reduce((sum, unit, index) => sum + unit.text.length + (index ? separatorLength(units[index - 1], unit) : 0), 0);

function toChunk(units: SpeechUnit[], index: number): DiaryTtsChunk {
  let text = '';
  const segments: DiaryTtsSegment[] = [];
  units.forEach((unit, position) => {
    if (position) text += units[position - 1].paragraphIndex === unit.paragraphIndex ? ' ' : '\n\n';
    text += unit.text;
    const last = segments[segments.length - 1];
    if (last && last.paragraphIndex === unit.paragraphIndex) last.chars += 1 + unit.text.length;
    else segments.push({ paragraphIndex: unit.paragraphIndex, start: unit.start, chars: unit.text.length });
  });
  return {
    index,
    text,
    paragraphIndices: segments.map(segment => segment.paragraphIndex).filter(paragraphIndex => paragraphIndex !== INTRO_INDEX),
    endsMidParagraph: !units[units.length - 1].endsParagraph,
    segments,
  };
}

/**
 * Packs whole paragraphs into parts of up to `targetMax` characters. A longer paragraph splits at sentence
 * ends, a sentence over `hardMax` at commas or semicolons and then between words. A short last part joins
 * the one before it while that stays within `hardMax`, so no request ever passes `hardMax` characters.
 */
export function chunkDiaryParagraphsForTts(prepared: DiaryPreparedSpeech, options: DiaryChunkOptions = {}): DiaryTtsChunk[] {
  const { targetMin = 450, targetMax = 700, hardMax = 850 } = options;
  const units: SpeechUnit[] = [];
  if (prepared.intro) units.push(...paragraphUnits(INTRO_INDEX, prepared.intro, targetMax, hardMax));
  for (const paragraph of prepared.paragraphs) units.push(...paragraphUnits(paragraph.paragraphIndex, paragraph.spokenText, targetMax, hardMax));

  const groups: SpeechUnit[][] = [];
  let group: SpeechUnit[] = [];
  let length = 0;
  for (const unit of units) {
    if (group.length) {
      const joined = length + separatorLength(group[group.length - 1], unit) + unit.text.length;
      // The title and date never stand alone when the opening paragraph still fits under the hard limit.
      const onlyIntro = group.every(item => item.paragraphIndex === INTRO_INDEX);
      if (joined > targetMax && !(onlyIntro && joined <= hardMax)) {
        groups.push(group);
        group = [];
        length = 0;
      }
    }
    length += (group.length ? separatorLength(group[group.length - 1], unit) : 0) + unit.text.length;
    group.push(unit);
  }
  if (group.length) groups.push(group);

  if (groups.length > 1) {
    const last = groups[groups.length - 1];
    const previous = groups[groups.length - 2];
    const merged = joinedLength(previous) + separatorLength(previous[previous.length - 1], last[0]) + joinedLength(last);
    if (joinedLength(last) < targetMin && merged <= hardMax) groups.splice(groups.length - 2, 2, [...previous, ...last]);
  }
  return groups.map(toChunk);
}

/** The pause after each part but the last: shorter where a paragraph continues into the next part. */
export const diaryChunkGapsMs = (chunks: Array<Pick<DiaryTtsChunk, 'endsMidParagraph'>>) =>
  chunks.slice(0, -1).map(chunk => (chunk.endsMidParagraph ? DIARY_SPLIT_GAP_MS : DIARY_PARAGRAPH_GAP_MS));

// ---------------------------------------------------------------------------
// WAV parsing and stitching
// ---------------------------------------------------------------------------

export interface DiaryWavInfo { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number; data: Uint8Array }

const fourCC = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

/** Reads a RIFF/WAVE buffer (null when it isn't one). Unknown chunks such as `LIST` are skipped. */
export function parseWavBytes(bytes: Uint8Array): DiaryWavInfo | null {
  if (bytes.length < 12 || fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WAVE') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format: Omit<DiaryWavInfo, 'data'> | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = fourCC(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      let audioFormat = view.getUint16(body, true);
      // WAVE_FORMAT_EXTENSIBLE keeps the real format code at the start of its SubFormat GUID.
      if (audioFormat === 0xfffe && size >= 40 && body + 26 <= bytes.length) audioFormat = view.getUint16(body + 24, true);
      format = {
        audioFormat,
        channels: Math.max(1, view.getUint16(body + 2, true)),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      // Streamed WAVs leave the size at 0 or 0xFFFFFFFF: the samples then run to the end of the buffer.
      const end = size === 0 || size === 0xffffffff || body + size > bytes.length ? bytes.length : body + size;
      return { ...(format || { audioFormat: 1, channels: 1, sampleRate: DIARY_SAMPLE_RATE, bitsPerSample: 16 }), data: bytes.subarray(body, end) };
    }
    if (size === 0xffffffff) break;
    offset = body + size + (size & 1);
  }
  throw new Error('This audio has no sound data.');
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64 in 32 KB slices, so long narrations never overflow the argument stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
  }
  return btoa(binary);
}

function readPcm16(data: Uint8Array): Int16Array {
  const count = data.length >> 1;
  const samples = new Int16Array(count);
  const view = new DataView(data.buffer, data.byteOffset, count * 2);
  for (let i = 0; i < count; i += 1) samples[i] = view.getInt16(i * 2, true);
  return samples;
}

function downmix(samples: Int16Array, channels: number): Int16Array {
  if (channels <= 1) return samples;
  const frames = Math.floor(samples.length / channels);
  const mono = new Int16Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) sum += samples[frame * channels + channel];
    mono[frame] = Math.round(sum / channels);
  }
  return mono;
}

/** Linear resampling, used only when a part's rate differs from 24 kHz. */
export function resamplePcm16(samples: Int16Array, fromRate: number, toRate = DIARY_SAMPLE_RATE): Int16Array {
  if (!fromRate || fromRate === toRate || !samples.length) return samples;
  const length = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const resampled = new Int16Array(length);
  const ratio = fromRate / toRate;
  const last = samples.length - 1;
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const a = samples[Math.min(index, last)];
    const b = samples[Math.min(index + 1, last)];
    resampled[i] = Math.round(a + (b - a) * (position - index));
  }
  return resampled;
}

/** A TTS part (WAV or headerless PCM16, data URL or bare base64) as mono 16-bit samples at 24 kHz. */
export function decodeTtsAudio(dataUrlOrBase64: string): Int16Array {
  const input = dataUrlOrBase64.trim();
  const comma = input.startsWith('data:') ? input.indexOf(',') : -1;
  const header = comma > 0 ? input.slice(0, comma) : '';
  if (header && !/^data:audio\/(?:wav|wave|x-wav|vnd\.wave|pcm|l16)\b/i.test(header)) {
    throw new Error('The voice returned audio in a format the Voice Book cannot join.');
  }
  const bytes = base64ToBytes(comma > 0 ? input.slice(comma + 1) : input);
  const wav = parseWavBytes(bytes);
  if (!wav) return resamplePcm16(readPcm16(bytes), Number(/rate=(\d+)/i.exec(header)?.[1]) || DIARY_SAMPLE_RATE);
  if (wav.audioFormat !== 1 || wav.bitsPerSample !== 16) {
    throw new Error(`Voice Book parts must be 16-bit PCM WAV (this one is format ${wav.audioFormat}, ${wav.bitsPerSample}-bit).`);
  }
  return resamplePcm16(downmix(readPcm16(wav.data), wav.channels), wav.sampleRate);
}

function writeWavHeader(view: DataView, dataBytes: number) {
  const tag = (at: number, text: string) => { for (let i = 0; i < 4; i += 1) view.setUint8(at + i, text.charCodeAt(i)); };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, DIARY_SAMPLE_RATE, true);
  view.setUint32(28, DIARY_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, dataBytes, true);
}

export interface DiaryStitchResult {
  dataUrl: string;
  /** The same WAV as bytes, for an immediate Blob without decoding the data URL again. */
  bytes: Uint8Array;
  durationSec: number;
  byteLength: number;
  chunkOffsets: Array<{ startSec: number; endSec: number }>;
}

// 4 ms ramps at each part's edges keep the joins free of clicks.
const EDGE_RAMP_SAMPLES = 96;

/**
 * Joins the parts into one 44-byte-header WAV (24 kHz, mono, 16-bit) with exactly
 * `round(24000 * gap / 1000)` silent samples between parts, and reports where each part sits.
 */
export function stitchWavDataUrls(parts: Array<string | Int16Array>, gapsMs: number[] = []): DiaryStitchResult {
  const decoded = parts.map(part => (typeof part === 'string' ? decodeTtsAudio(part) : part));
  const gaps = decoded.map((_pcm, index) => (index === 0 ? 0 : Math.max(0, Math.round((DIARY_SAMPLE_RATE * (gapsMs[index - 1] ?? DIARY_PARAGRAPH_GAP_MS)) / 1000))));
  const total = decoded.reduce((sum, pcm, index) => sum + gaps[index] + pcm.length, 0);
  const bytes = new Uint8Array(44 + total * 2);
  const view = new DataView(bytes.buffer);
  writeWavHeader(view, total * 2);
  const chunkOffsets: DiaryStitchResult['chunkOffsets'] = [];
  let cursor = 0;
  decoded.forEach((pcm, index) => {
    cursor += gaps[index];
    chunkOffsets.push({ startSec: cursor / DIARY_SAMPLE_RATE, endSec: (cursor + pcm.length) / DIARY_SAMPLE_RATE });
    const ramp = Math.min(EDGE_RAMP_SAMPLES, pcm.length >> 1);
    for (let s = 0; s < pcm.length; s += 1) {
      let value = pcm[s];
      if (s < ramp) value = Math.round((value * s) / ramp);
      else if (s >= pcm.length - ramp) value = Math.round((value * (pcm.length - 1 - s)) / ramp);
      view.setInt16(44 + (cursor + s) * 2, value, true);
    }
    cursor += pcm.length;
  });
  return { dataUrl: `data:audio/wav;base64,${bytesToBase64(bytes)}`, bytes, durationSec: total / DIARY_SAMPLE_RATE, byteLength: bytes.length, chunkOffsets };
}

// ---------------------------------------------------------------------------
// Read-along
// ---------------------------------------------------------------------------

export interface DiaryReadingPosition { paragraphIndex: number; fraction: number }
export interface DiaryReadAlongGuide { segments: DiaryTtsSegment[][]; lengths: Map<number, number> }

const sameIndices = (a: number[], b: number[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Re-plans the parts from the current text; when they match the recording's parts (the text is in sync),
 * time inside a part can be shared across its paragraphs by their spoken length.
 */
export function buildReadAlongGuide(summary: string | undefined, chunks: DiaryNarrationChunkMeta[] | undefined, options: DiaryTtsPrepareOptions): DiaryReadAlongGuide | null {
  if (!chunks?.length) return null;
  const attempt = (readTitleAndDate: boolean): DiaryReadAlongGuide | null => {
    const prepared = prepareDiaryTextForTts(summary, { ...options, readTitleAndDate });
    const planned = chunkDiaryParagraphsForTts(prepared);
    if (planned.length !== chunks.length || !planned.every((chunk, index) => sameIndices(chunk.paragraphIndices, chunks[index].paragraphIndices || []))) return null;
    return { segments: planned.map(chunk => chunk.segments), lengths: new Map(prepared.paragraphs.map(paragraph => [paragraph.paragraphIndex, paragraph.spokenText.length])) };
  };
  const preferred = options.readTitleAndDate !== false;
  return attempt(preferred) || attempt(!preferred);
}

/**
 * The paragraph being spoken at `time` and how far into it (0–1). During the pause after a part the
 * part's last paragraph stays lit; without a guide (text out of sync) the part's first paragraph is used.
 */
export function findReadingPosition(chunks: DiaryNarrationChunkMeta[] | undefined, time: number, guide?: DiaryReadAlongGuide | null): DiaryReadingPosition | null {
  if (!chunks?.length || !Number.isFinite(time)) return null;
  let index = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    if (time >= chunks[i].startSec) index = i;
    else break;
  }
  const chunk = chunks[index];
  const indices = chunk.paragraphIndices || [];
  if (time >= chunk.endSec) {
    const last = indices[indices.length - 1];
    return last === undefined ? null : { paragraphIndex: last, fraction: 1 };
  }
  const segments = guide?.segments[index];
  if (!segments?.length) return indices.length ? { paragraphIndex: indices[0], fraction: 0 } : null;
  const total = segments.reduce((sum, segment) => sum + segment.chars, 0);
  const span = Math.max(0.001, chunk.endSec - chunk.startSec);
  const spoken = Math.max(0, Math.min(1, (time - chunk.startSec) / span)) * total;
  let walked = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (spoken <= walked + segment.chars || i === segments.length - 1) {
      if (segment.paragraphIndex < 0) return null;
      const length = guide?.lengths.get(segment.paragraphIndex) || segment.start + segment.chars;
      const within = Math.max(0, Math.min(segment.chars, spoken - walked));
      return { paragraphIndex: segment.paragraphIndex, fraction: Math.max(0, Math.min(1, (segment.start + within) / Math.max(1, length))) };
    }
    walked += segment.chars;
  }
  return null;
}
