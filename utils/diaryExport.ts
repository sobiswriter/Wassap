import type {
  Chat,
  DiaryAudioPin,
  DiaryBundleAsset,
  DiaryBundleEnvelope,
  DiaryFontPreset,
  DiaryHighlight,
  DiaryNotebookMeta,
  DiaryPhotoMoment,
  DiaryStationeryThemeId,
  MemoryBubble,
} from '../types';
import { getLocalDateKey } from './dates';
import { triggerDownload } from './exportChat';
import { createZipArchive, createZipBlobParts, dataUrlToUint8Array, parseZipArchive, type ZipEntry } from './zip';
import {
  DIARY_ENTRY_TYPE_LABELS,
  DiaryImportError,
  classifyDiaryEntry,
  formatCapsuleDate,
  formatDiaryEntryDate,
  sortDiaryEntries,
  type DiaryImportPlan,
} from './diary';
import { parseDiaryBlocks, type DiaryBlock, type DiaryInline } from './diaryMarkdown';
import { diaryBlockKey, locateDiaryHighlights, type DiaryHighlightRange } from './diaryPagination';
import { DIARY_FONTS, DIARY_INK_SAVER, DIARY_MOODS, DIARY_THEMES } from './diaryThemeTokens';

// Client-side diary exports. Every download name is sanitized (emoji and OS-illegal characters removed),
// while the content itself keeps names and emoji exactly as written.

/** Removes emoji, Windows-illegal and control characters; keeps letters and digits of any script. */
export function sanitizeDiaryFileName(name: string | undefined, fallback = 'Persona'): string {
  const cleaned = (name || '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/[<>:"/\\|?*\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '');
  return cleaned || fallback;
}

/** Local YYYY-MM-DD for file names. */
export const diaryDateStamp = (date: Date = new Date()) => getLocalDateKey(date);

export type DiaryExportFileKind = 'legacy-json' | 'bundle-json' | 'pdf' | 'docx' | 'html' | 'zip';

export function buildDiaryFileName(kind: DiaryExportFileKind, personaName: string, date: Date = new Date()): string {
  const safe = sanitizeDiaryFileName(personaName);
  switch (kind) {
    case 'legacy-json': return `${safe}_Memories.json`;
    case 'pdf': return `${safe}_Journal_${diaryDateStamp(date)}`;
    case 'docx': return `${safe}_Diary_Album.docx`;
    case 'html': return `${safe}_Diary_Keepsake.html`;
    case 'zip': return `${safe}_Diary_Bundle_${diaryDateStamp(date)}.zip`;
    default: return `${safe}_Diary_Bundle_${diaryDateStamp(date)}.json`;
  }
}

const LEGACY_KEYS = ['id', 'chatId', 'title', 'startDate', 'endDate', 'summary', 'createdAt'] as const;

/** The plain legacy shape older Wassap versions import: the 7 core keys plus `updatedAt` / `callId` when present. */
export function toLegacyDiaryEntries(entries: MemoryBubble[]): MemoryBubble[] {
  return entries.map(entry => {
    const legacy: Record<string, string> = {};
    for (const key of LEGACY_KEYS) legacy[key] = entry[key];
    if (typeof entry.updatedAt === 'string') legacy.updatedAt = entry.updatedAt;
    if (typeof entry.callId === 'string') legacy.callId = entry.callId;
    return legacy as unknown as MemoryBubble;
  });
}

export const buildLegacyDiaryJson = (entries: MemoryBubble[]) => JSON.stringify(toLegacyDiaryEntries(entries), null, 2);

/** Notebook settings that travel with a bundle: never the lock or the reading position. */
export function toPortableNotebookMeta(meta: DiaryNotebookMeta | undefined): DiaryNotebookMeta | undefined {
  if (!meta) return undefined;
  const { lock: _lock, lastOpenedBubbleId: _bubble, lastOpenedPageIndex: _page, ...portable } = meta;
  return Object.keys(portable).length ? portable : undefined;
}

export function buildDiaryBundleEnvelope(chat: Pick<Chat, 'name' | 'avatar' | 'diaryNotebookMeta'>, entries: MemoryBubble[], assets?: DiaryBundleAsset[]): DiaryBundleEnvelope {
  const notebookMeta = toPortableNotebookMeta(chat.diaryNotebookMeta);
  return {
    version: 2,
    type: 'wassap-diary-bundle',
    exportedAt: new Date().toISOString(),
    persona: {
      name: chat.name,
      ...(chat.avatar ? { avatar: chat.avatar } : {}),
      ...(notebookMeta ? { notebookMeta } : {}),
    },
    entries,
    ...(assets && assets.length ? { assets } : {}),
  };
}

export const downloadDiaryBlob = (blob: Blob, filename: string) => triggerDownload(blob, filename);

// ---------------------------------------------------------------------------
// Escaping and small binary helpers
// ---------------------------------------------------------------------------

const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Escapes `& < > " '` and drops characters XML cannot hold (control characters, lone surrogates). */
export function xmlEscape(value: string | undefined | null): string {
  return String(value ?? '')
    .replace(XML_INVALID, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function htmlEscape(value: string | undefined | null): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_DATA_URL = /^data:(image|audio)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/;
/** Only plain base64 image/audio data URLs are ever embedded in an exported file. */
export const isSafeDiaryDataUrl = (value: unknown): value is string => typeof value === 'string' && SAFE_DATA_URL.test(value);

const dataUrlMime = (dataUrl: string) => /^data:([^;,]+)/.exec(dataUrl)?.[1]?.toLowerCase() || 'application/octet-stream';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
};

export function bytesToBase64Url(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** Pixel size from a JPEG SOF marker or a PNG IHDR chunk; null for anything else. */
export function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width && height ? { width, height } : null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
  let pos = 2;
  while (pos + 9 < bytes.length) {
    if (bytes[pos] !== 0xFF) { pos += 1; continue; }
    const marker = bytes[pos + 1];
    if (marker === 0xFF) { pos += 1; continue; }
    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { pos += 2; continue; }
    if (marker === 0xD9 || marker === 0xDA) return null;
    const length = (bytes[pos + 2] << 8) | bytes[pos + 3];
    if (length < 2) return null;
    const isSof = marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
    if (isSof) {
      const height = (bytes[pos + 5] << 8) | bytes[pos + 6];
      const width = (bytes[pos + 7] << 8) | bytes[pos + 8];
      return width && height ? { width, height } : null;
    }
    pos += 2 + length;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Export input (shared by print, docx, HTML and the zip bundle)
// ---------------------------------------------------------------------------

export interface DiaryExportOptions {
  inkSaver: boolean;
  cover: boolean;
  dedication: boolean;
  toc: boolean;
  photos: boolean;
  highlights: boolean;
  /** Leave still-sealed time capsules out of printed, Word and HTML copies. */
  skipSealed: boolean;
  /** Embed Voice Book narrations and voice clips (HTML and zip). */
  includeAudio: boolean;
  /** Put an offline HTML keepsake inside the zip bundle. */
  keepsake: boolean;
}

export const DEFAULT_DIARY_EXPORT_OPTIONS: DiaryExportOptions = {
  inkSaver: false,
  cover: true,
  dedication: true,
  toc: true,
  photos: true,
  highlights: true,
  skipSealed: true,
  includeAudio: false,
  keepsake: true,
};

export interface DiaryExportInput {
  chat: Pick<Chat, 'id' | 'name' | 'avatar' | 'diaryNotebookMeta'>;
  /** Every entry in scope, in stored order (JSON and the zip manifest keep them all). */
  entries: MemoryBubble[];
  /** Entries for the reading copies (print, docx, HTML): date order, sealed capsules removed when skipped. */
  pages: MemoryBubble[];
  /** Capsules whose seal is still unbroken: their words never reach a reading copy. */
  sealedIds: string[];
  title: string;
  subtitle?: string;
  dedication?: string;
  /** "Kept by Mira · with Arjun" style line on the dedication page. */
  keptByLine?: string;
  theme: DiaryStationeryThemeId;
  font: DiaryFontPreset;
  /** IndexedDB key → stored data URL, for the media that is on this device. */
  media: Record<string, string>;
  options: DiaryExportOptions;
}

export const diaryExportSignature = (input: Pick<DiaryExportInput, 'chat'>, entry: MemoryBubble) =>
  entry.signOff?.trim() || input.chat.diaryNotebookMeta?.defaultSignOff?.trim() || input.chat.name;

export function formatDiaryExportMeta(entry: MemoryBubble): string {
  const mood = entry.mood ? DIARY_MOODS[entry.mood]?.label : undefined;
  return [
    formatDiaryEntryDate(entry, 'header'),
    DIARY_ENTRY_TYPE_LABELS[classifyDiaryEntry(entry)],
    mood,
    entry.location?.trim(),
    entry.weather?.trim(),
  ].filter(Boolean).join(' · ');
}

export interface DiaryTextSegment { text: string; kind: DiaryInline['kind']; mark?: DiaryHighlightRange }

/** Splits inline runs at highlight edges so each piece has one style and at most one highlight. */
export function segmentDiaryInlines(inlines: DiaryInline[], marks: DiaryHighlightRange[] = []): DiaryTextSegment[] {
  const out: DiaryTextSegment[] = [];
  let offset = 0;
  for (const inline of inlines) {
    const from = offset;
    const to = offset + inline.text.length;
    offset = to;
    const cuts = new Set<number>([from, to]);
    for (const mark of marks) {
      if (mark.start > from && mark.start < to) cuts.add(mark.start);
      if (mark.end > from && mark.end < to) cuts.add(mark.end);
    }
    const points = Array.from(cuts).sort((a, b) => a - b);
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const text = inline.text.slice(a - from, b - from);
      if (!text) continue;
      out.push({ text, kind: inline.kind, mark: marks.find(mark => mark.start <= a && mark.end >= b) });
    }
  }
  return out;
}

export type DiaryExportItem =
  | { kind: 'block'; block: DiaryBlock; segments: DiaryTextSegment[]; marks: DiaryHighlightRange[]; notes: DiaryHighlight[] }
  | { kind: 'photo'; moment: DiaryPhotoMoment }
  | { kind: 'pin'; pin: DiaryAudioPin }
  | { kind: 'gallery'; moments: DiaryPhotoMoment[] }
  | { kind: 'cards'; highlights: DiaryHighlight[] };

const HIGHLIGHT_COLORS = ['amber', 'rose', 'sage', 'ink'] as const;
export const safeHighlightColor = (color: string | undefined) => (HIGHLIGHT_COLORS as readonly string[]).includes(color || '') ? color as typeof HIGHLIGHT_COLORS[number] : 'amber';

/** The reading order of one entry: prose blocks with their highlights, photos and clips at their anchors. */
export function layoutDiaryExportEntry(entry: MemoryBubble, options: Pick<DiaryExportOptions, 'photos' | 'highlights'>): DiaryExportItem[] {
  const blocks = parseDiaryBlocks(entry.summary, { closing: true });
  const paragraphCount = blocks.length ? blocks[blocks.length - 1].paragraphIndex + 1 : 0;
  const clamp = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(0, Math.round(value)), paragraphCount) : null);
  const anchored = new Map<number, DiaryExportItem[]>();
  const add = (position: number, item: DiaryExportItem) => {
    if (!anchored.has(position)) anchored.set(position, []);
    anchored.get(position)!.push(item);
  };
  const gallery: DiaryPhotoMoment[] = [];
  if (options.photos) {
    for (const moment of entry.photoMoments || []) {
      const position = clamp(moment.afterParagraph);
      if (position === null) gallery.push(moment);
      else add(position, { kind: 'photo', moment });
    }
  }
  for (const pin of entry.audioPins || []) add(clamp(pin.afterParagraph) ?? paragraphCount, { kind: 'pin', pin });

  const layout = options.highlights ? locateDiaryHighlights(entry.highlights, blocks) : { ranges: {}, notesAfter: {}, loose: [] as string[] };
  const byId = new Map((entry.highlights || []).filter(Boolean).map(item => [item.id, item]));
  const items: DiaryExportItem[] = [...(anchored.get(0) || [])];
  blocks.forEach((block, index) => {
    const key = diaryBlockKey(block);
    const notes = (layout.notesAfter[key] || []).map(id => byId.get(id)).filter((item): item is DiaryHighlight => Boolean(item?.note?.trim()));
    const marks = layout.ranges[key] || [];
    items.push({ kind: 'block', block, segments: segmentDiaryInlines(block.inlines, marks), marks, notes });
    const next = blocks[index + 1];
    if (!next || next.paragraphIndex !== block.paragraphIndex) items.push(...(anchored.get(block.paragraphIndex + 1) || []));
  });
  if (!blocks.length) for (const [position, list] of anchored) if (position !== 0) items.push(...list);
  if (gallery.length) items.push({ kind: 'gallery', moments: gallery });
  const loose = layout.loose.map(id => byId.get(id)).filter((item): item is DiaryHighlight => Boolean(item));
  if (loose.length) items.push({ kind: 'cards', highlights: loose });
  return items;
}

const isSealed = (input: Pick<DiaryExportInput, 'sealedIds'>, entry: MemoryBubble) => input.sealedIds.includes(entry.id);

export const sealedCapsuleLine = (entry: MemoryBubble) => {
  const date = formatCapsuleDate(entry.unlockAt);
  return `A sealed time capsule${date ? `, to be opened on ${date}` : ''}. Its words stay inside the envelope.`;
};

// ---------------------------------------------------------------------------
// Word .docx (D24): a Store-mode OOXML package built with createZipArchive
// ---------------------------------------------------------------------------

const EMU_PER_INCH = 914400;
const DOCX_MAX_WIDTH = 4.5 * EMU_PER_INCH;
const DOCX_MAX_HEIGHT = 5.6 * EMU_PER_INCH;
const DOCX_SHADING: Record<string, string> = { amber: 'F7E2A8', rose: 'F5CFD3', sage: 'D5E4CF', ink: 'D6DCE8' };

interface DocxRunStyle { italic?: boolean; bold?: boolean; color?: string; size?: number; shade?: string }

function docxRun(text: string, style: DocxRunStyle = {}): string {
  const props = [
    style.bold ? '<w:b/>' : '',
    style.italic ? '<w:i/>' : '',
    style.color ? `<w:color w:val="${style.color}"/>` : '',
    style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : '',
    style.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${style.shade}"/>` : '',
  ].join('');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  return text.split('\n').map((line, index) => `<w:r>${rPr}${index ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r>`).join('');
}

function docxParagraph(runs: string, options: { style?: string; align?: 'center' | 'right' | 'both'; indent?: number; spaceAfter?: number } = {}): string {
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : '',
    typeof options.spaceAfter === 'number' ? `<w:spacing w:after="${options.spaceAfter}"/>` : '',
    options.indent ? `<w:ind w:left="${options.indent}"/>` : '',
    options.align ? `<w:jc w:val="${options.align}"/>` : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`;
}

const DOCX_PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function docxSegments(segments: DiaryTextSegment[], base: DocxRunStyle = {}): string {
  return segments.map(segment => docxRun(segment.text, {
    ...base,
    italic: base.italic || segment.kind === 'em',
    bold: base.bold || segment.kind === 'strong',
    shade: segment.mark ? DOCX_SHADING[safeHighlightColor(segment.mark.color)] : undefined,
  })).join('');
}

function docxDrawing(relId: string, docPrId: number, cx: number, cy: number, name: string): string {
  return '<w:r><w:drawing>'
    + `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:docPr id="${docPrId}" name="${xmlEscape(name)}"/>`
    + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
    + `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${xmlEscape(name)}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

const DOCX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Nirmala UI"/><w:sz w:val="23"/><w:szCs w:val="23"/><w:color w:val="2E241B"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:before="2400" w:after="240"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="56"/><w:szCs w:val="56"/><w:color w:val="9A342A"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="7A6856"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Calibri"/><w:sz w:val="36"/><w:szCs w:val="36"/><w:color w:val="2E241B"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="9A342A"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Entry Meta"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="280"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:color w:val="7A6856"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720" w:right="720"/><w:jc w:val="center"/><w:spacing w:before="160" w:after="200"/></w:pPr><w:rPr><w:i/><w:sz w:val="27"/><w:szCs w:val="27"/><w:color w:val="9A342A"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="center"/><w:spacing w:after="240"/></w:pPr><w:rPr><w:i/><w:sz w:val="19"/><w:szCs w:val="19"/><w:color w:val="7A6856"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="MarginNote"><w:name w:val="Margin Note"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:sz w:val="20"/><w:szCs w:val="20"/><w:color w:val="6B5A48"/></w:rPr></w:style>
</w:styles>`;

/** The Word album as a Store-mode zip: [Content_Types].xml, rels, document, styles and word/media images. */
export function buildDiaryDocx(input: DiaryExportInput): Uint8Array {
  const { options } = input;
  const body: string[] = [];
  const rels: string[] = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'];
  const media: ZipEntry[] = [];
  let imageCount = 0;

  const embedImage = (mediaId: string, name: string): string | null => {
    const dataUrl = input.media[mediaId];
    if (!isSafeDiaryDataUrl(dataUrl)) return null;
    const mime = dataUrlMime(dataUrl);
    const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' || mime === 'image/jpg' ? 'jpg' : null;
    if (!ext) return null;
    let bytes: Uint8Array;
    try { bytes = dataUrlToUint8Array(dataUrl); } catch { return null; }
    imageCount += 1;
    const relId = `rId${imageCount + 1}`;
    const file = `image${imageCount}.${ext}`;
    media.push({ name: `word/media/${file}`, data: bytes });
    rels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${file}"/>`);
    const size = readImageDimensions(bytes) || { width: 4, height: 3 };
    let cx = Math.min(DOCX_MAX_WIDTH, size.width * 9525);
    let cy = Math.round(cx * size.height / size.width);
    if (cy > DOCX_MAX_HEIGHT) { cx = Math.round(cx * DOCX_MAX_HEIGHT / cy); cy = DOCX_MAX_HEIGHT; }
    return docxParagraph(docxDrawing(relId, imageCount, Math.round(cx), Math.round(cy), name), { align: 'center', spaceAfter: 60 });
  };

  const photo = (moment: DiaryPhotoMoment) => {
    const drawing = embedImage(moment.mediaId, moment.caption?.trim() || 'Photo moment');
    if (!drawing) return;
    body.push(drawing);
    const caption = [moment.caption?.trim(), moment.takenLabel?.trim()].filter(Boolean).join(' · ');
    if (caption) body.push(docxParagraph(docxRun(caption), { style: 'Caption' }));
  };

  if (options.cover) {
    body.push(docxParagraph(docxRun(input.title), { style: 'Title' }));
    if (input.subtitle) body.push(docxParagraph(docxRun(input.subtitle), { style: 'Subtitle' }));
    body.push(DOCX_PAGE_BREAK);
  }
  if (options.dedication && (input.dedication || input.keptByLine)) {
    if (input.keptByLine) body.push(docxParagraph(docxRun(input.keptByLine, { size: 20, color: '7A6856' }), { align: 'center' }));
    if (input.dedication) body.push(docxParagraph(docxRun(input.dedication, { italic: true, size: 28 }), { align: 'center' }));
    body.push(DOCX_PAGE_BREAK);
  }
  if (options.toc && input.pages.length > 1) {
    body.push(docxParagraph(docxRun('Contents'), { style: 'Heading1' }));
    input.pages.forEach(entry => {
      body.push(docxParagraph(docxRun(entry.title) + docxRun(`   ${formatDiaryEntryDate(entry, 'row')}`, { size: 19, color: '7A6856' }), { spaceAfter: 80 }));
    });
    body.push(DOCX_PAGE_BREAK);
  }

  input.pages.forEach((entry, entryIndex) => {
    if (entryIndex) body.push(DOCX_PAGE_BREAK);
    body.push(docxParagraph(docxRun(entry.title), { style: 'Heading1' }));
    body.push(docxParagraph(docxRun(formatDiaryExportMeta(entry)), { style: 'Meta' }));
    if (isSealed(input, entry)) {
      if (entry.sealedPrompt?.trim()) body.push(docxParagraph(docxRun(entry.sealedPrompt.trim()), { style: 'Quote' }));
      body.push(docxParagraph(docxRun(sealedCapsuleLine(entry), { italic: true, color: '7A6856' }), { align: 'center' }));
      return;
    }
    for (const item of layoutDiaryExportEntry(entry, options)) {
      if (item.kind === 'block') {
        const { block } = item;
        if (block.kind === 'pullQuote') body.push(docxParagraph(docxSegments(item.segments), { style: 'Quote' }));
        else if (block.kind === 'epigraph') body.push(docxParagraph(docxSegments(item.segments, { italic: true, color: '7A6856' }), { align: 'center' }));
        else if (block.kind === 'closing') body.push(docxParagraph(docxSegments(item.segments, { italic: true })));
        else body.push(docxParagraph(docxSegments(item.segments)));
        for (const note of item.notes) body.push(docxParagraph(docxRun(`✎ ${note.note!.trim()}`), { style: 'MarginNote' }));
      } else if (item.kind === 'photo') {
        photo(item.moment);
      } else if (item.kind === 'gallery') {
        item.moments.forEach(photo);
      } else if (item.kind === 'pin') {
        body.push(docxParagraph(docxRun(`🎧 ${item.pin.label}`, { italic: true, color: '7A6856' }), { indent: 567 }));
      } else if (item.kind === 'cards') {
        body.push(docxParagraph(docxRun('Kept words'), { style: 'Heading2' }));
        for (const highlight of item.highlights) {
          body.push(docxParagraph(docxRun(`“${highlight.quote.trim()}”`, { italic: true, shade: DOCX_SHADING[safeHighlightColor(highlight.color)] }), { indent: 567, spaceAfter: highlight.note?.trim() ? 40 : 160 }));
          if (highlight.note?.trim()) body.push(docxParagraph(docxRun(`✎ ${highlight.note.trim()}`), { style: 'MarginNote' }));
        }
      }
    }
    body.push(docxParagraph(docxRun(`— ${diaryExportSignature(input, entry)}`, { italic: true }), { align: 'right' }));
  });

  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<w:body>${body.join('')}`
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1020" w:right="907" w:bottom="1020" w:left="907" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>'
    + '</w:body></w:document>';

  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="jpg" ContentType="image/jpeg"/>'
    + '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '</Types>';
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>';
  const documentRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`;

  return createZipArchive([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: document },
    { name: 'word/_rels/document.xml.rels', data: documentRels },
    { name: 'word/styles.xml', data: DOCX_STYLES },
    ...media,
  ]);
}

// ---------------------------------------------------------------------------
// Standalone offline HTML keepsake (D25)
// ---------------------------------------------------------------------------

const KEEPSAKE_CSP = "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

interface KeepsakePalette { id: string; label: string; backdrop: string; paper: string; ink: string; muted: string; accent: string; dark: boolean }

function keepsakePalettes(theme: DiaryStationeryThemeId): KeepsakePalette[] {
  const fromTheme = (id: DiaryStationeryThemeId, label?: string): KeepsakePalette => {
    const t = DIARY_THEMES[id];
    return { id, label: label || t.label, backdrop: t.backdrop, paper: t.paper, ink: t.ink, muted: t.muted, accent: t.accent, dark: t.dark };
  };
  const list: KeepsakePalette[] = [fromTheme(theme)];
  if (theme !== 'cream-parchment') list.push(fromTheme('cream-parchment', 'Warm Cream'));
  if (theme !== 'midnight-gold') list.push(fromTheme('midnight-gold', 'Midnight Gold'));
  list.push({ id: 'ink-saver', label: 'Ink-Saver Print', backdrop: '#e9e4da', paper: DIARY_INK_SAVER.paper, ink: DIARY_INK_SAVER.ink, muted: DIARY_INK_SAVER.muted, accent: DIARY_INK_SAVER.accentFor(theme), dark: false });
  return list;
}

const htmlText = (text: string) => htmlEscape(text).replace(/\n/g, '<br>');

function htmlSegments(segments: DiaryTextSegment[]): string {
  return segments.map(segment => {
    let html = htmlText(segment.text);
    if (segment.kind === 'em') html = `<em>${html}</em>`;
    else if (segment.kind === 'strong') html = `<strong>${html}</strong>`;
    if (segment.mark) html = `<mark class="hl hl-${safeHighlightColor(segment.mark.color)}">${html}</mark>`;
    return html;
  }).join('');
}

const initialsOf = (name: string) => {
  const letters = Array.from((name || '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim()).filter(ch => /\p{L}|\p{N}/u.test(ch));
  return (letters[0] || '♥').toUpperCase();
};

const KEEPSAKE_SCRIPT = `(function(){
var pages=[].slice.call(document.querySelectorAll('.page'));var at=0;
var folio=document.getElementById('folio');var lb=document.getElementById('lightbox');var lbImg=lb.querySelector('img');
function show(n){at=Math.max(0,Math.min(pages.length-1,n));pages.forEach(function(p,k){p.classList.toggle('on',k===at);});folio.textContent=(at+1)+' / '+pages.length;window.scrollTo(0,0);}
function closeLb(){lb.hidden=true;lbImg.removeAttribute('src');}
document.getElementById('prev').onclick=function(){show(at-1);};
document.getElementById('next').onclick=function(){show(at+1);};
document.getElementById('print').onclick=function(){window.print();};
lb.onclick=closeLb;
document.addEventListener('keydown',function(e){var tag=e.target&&e.target.tagName;if(e.key==='Escape'){closeLb();return;}if(tag==='INPUT'||tag==='SELECT'||tag==='TEXTAREA')return;if(e.key==='ArrowRight'||e.key==='PageDown')show(at+1);else if(e.key==='ArrowLeft'||e.key==='PageUp')show(at-1);});
document.addEventListener('click',function(e){var t=e.target;if(!t||!t.closest)return;var go=t.closest('[data-go]');if(go){e.preventDefault();show(+go.getAttribute('data-go'));return;}var img=t.closest('img.zoom');if(img){lbImg.src=img.src;lbImg.alt=img.alt;lb.hidden=false;}});
var theme=document.getElementById('theme');theme.onchange=function(){document.body.setAttribute('data-theme',theme.value);};
var q=document.getElementById('q');var res=document.getElementById('results');
q.oninput=function(){var v=q.value.trim().toLowerCase();res.textContent='';if(!v){res.hidden=true;return;}var n=0;pages.forEach(function(p,k){if(n<30&&p.textContent.toLowerCase().indexOf(v)!==-1){var b=document.createElement('button');b.type='button';b.setAttribute('data-go',String(k));b.textContent=p.getAttribute('data-title')||('Page '+(k+1));res.appendChild(b);n++;}});if(!n){var s=document.createElement('p');s.textContent='No pages match';res.appendChild(s);}res.hidden=false;};
q.onkeydown=function(e){if(e.key==='Enter'){var b=res.querySelector('button');if(b)b.click();}};
show(0);
})();`;

/** One self-contained, escaped HTML file: no network requests, no user data inside the script. */
export function buildStandaloneDiaryHtml(input: DiaryExportInput): string {
  const { options } = input;
  const palettes = keepsakePalettes(input.theme);
  const initial = options.inkSaver ? 'ink-saver' : input.theme;
  const font = DIARY_FONTS[input.font]?.stack || DIARY_FONTS['literary-serif'].stack;
  const sections: Array<{ title: string; className: string; html: string }> = [];
  const img = (mediaId: string, alt: string, className: string) => {
    const src = input.media[mediaId];
    return isSafeDiaryDataUrl(src) && src.startsWith('data:image/') ? `<img class="${className} zoom" src="${src}" alt="${htmlEscape(alt)}">` : '';
  };
  const audio = (mediaId: string | undefined, label: string) => {
    if (!options.includeAudio || !mediaId) return '';
    const src = input.media[mediaId];
    return isSafeDiaryDataUrl(src) && src.startsWith('data:audio/') ? `<audio controls preload="none" src="${src}" aria-label="${htmlEscape(label)}"></audio>` : '';
  };
  const figure = (moment: DiaryPhotoMoment) => {
    const image = img(moment.mediaId, moment.caption?.trim() || 'Photo moment', 'photo');
    if (!image) return '';
    const caption = [moment.caption?.trim(), moment.takenLabel?.trim()].filter(Boolean) as string[];
    const tilt = Math.max(-4, Math.min(4, Number(moment.rotation) || 0));
    const allowedFrames = [
      'polaroid', 'washi', 'minimal', 'stamp',
      'polaroid-black', 'polaroid-pastel', 'film-strip', 'photo-corners', 'notebook-clip',
    ];
    return `<figure class="polaroid frame-${allowedFrames.includes(moment.frameStyle || '') ? moment.frameStyle : 'polaroid'}" style="--tilt:${tilt}deg">${image}${caption.length ? `<figcaption>${caption.map(htmlText).join(' · ')}</figcaption>` : ''}</figure>`;
  };

  if (options.cover) {
    const avatar = isSafeDiaryDataUrl(input.chat.avatar) && input.chat.avatar.startsWith('data:image/')
      ? `<img class="avatar" src="${input.chat.avatar}" alt="">`
      : `<span class="avatar initials" aria-hidden="true">${htmlEscape(initialsOf(input.chat.name))}</span>`;
    const cover = input.chat.diaryNotebookMeta?.coverMediaId ? img(input.chat.diaryNotebookMeta.coverMediaId, 'Cover photo', 'cover-photo') : '';
    sections.push({
      title: 'Cover',
      className: 'cover',
      html: `<div class="cover-inner">${cover || avatar}<h1>${htmlText(input.title)}</h1>${input.subtitle ? `<p class="sub">${htmlText(input.subtitle)}</p>` : ''}<p class="kept">${htmlText(input.chat.name)}</p></div>`,
    });
  }
  if (options.dedication && (input.dedication || input.keptByLine)) {
    sections.push({
      title: 'Dedication',
      className: 'dedication',
      html: `<div class="dedication-inner">${input.keptByLine ? `<p class="kicker">${htmlText(input.keptByLine)}</p>` : ''}${input.dedication ? `<p class="dedication-text">${htmlText(input.dedication)}</p>` : ''}</div>`,
    });
  }
  const tocIndex = options.toc && input.pages.length > 1 ? sections.length : -1;
  if (tocIndex !== -1) sections.push({ title: 'Contents', className: 'toc', html: '' });
  const firstEntryPage = sections.length;

  input.pages.forEach(entry => {
    const parts: string[] = [];
    const mood = entry.mood ? DIARY_MOODS[entry.mood] : undefined;
    parts.push(`<header class="entry-head"><p class="badges"><span class="badge">${htmlEscape(DIARY_ENTRY_TYPE_LABELS[classifyDiaryEntry(entry)])}</span>${mood ? `<span class="seal" style="--seal:${mood.seal}" title="Mood: ${htmlEscape(mood.label)}">${htmlEscape(mood.label)}</span>` : ''}</p><h2>${htmlText(entry.title)}</h2><p class="meta">${htmlText(formatDiaryExportMeta(entry))}</p></header>`);
    if (isSealed(input, entry)) {
      parts.push(`<div class="envelope"><span class="wax" aria-hidden="true"></span>${entry.sealedPrompt?.trim() ? `<p class="envelope-label">${htmlText(entry.sealedPrompt.trim())}</p>` : ''}<p>${htmlText(sealedCapsuleLine(entry))}</p></div>`);
    } else {
      const narration = audio(entry.narration?.mediaId, `Voice Book: ${entry.title}`);
      if (narration) parts.push(`<div class="voicebook"><span>Voice Book</span>${narration}</div>`);
      for (const item of layoutDiaryExportEntry(entry, options)) {
        if (item.kind === 'block') {
          const { block } = item;
          const inner = htmlSegments(item.segments);
          if (block.kind === 'pullQuote') parts.push(`<blockquote class="pull">${inner}</blockquote>`);
          else parts.push(`<p class="${block.kind}">${block.kind === 'salutation' ? `<span>${inner}</span>` : inner}</p>`);
          for (const note of item.notes) parts.push(`<p class="note hl-note-${safeHighlightColor(note.color)}">✎ ${htmlText(note.note!.trim())}</p>`);
        } else if (item.kind === 'photo') {
          parts.push(figure(item.moment));
        } else if (item.kind === 'gallery') {
          const figures = item.moments.map(figure).filter(Boolean);
          if (figures.length) parts.push(`<div class="gallery">${figures.join('')}</div>`);
        } else if (item.kind === 'pin') {
          parts.push(`<div class="pin"><span class="cassette" aria-hidden="true"></span><span>${htmlText(item.pin.label)}</span>${audio(item.pin.mediaId, item.pin.label)}</div>`);
        } else if (item.kind === 'cards') {
          parts.push(`<div class="cards">${item.highlights.map(h => `<div class="card hl-card-${safeHighlightColor(h.color)}"><p>“${htmlText(h.quote.trim())}”</p>${h.note?.trim() ? `<p class="card-note">${htmlText(h.note.trim())}</p>` : ''}</div>`).join('')}</div>`);
        }
      }
      parts.push(`<p class="signature">— ${htmlText(diaryExportSignature(input, entry))}</p>`);
    }
    sections.push({ title: entry.title, className: 'entry', html: parts.join('') });
  });

  if (tocIndex !== -1) {
    sections[tocIndex].html = `<h2>Contents</h2><ol class="toc-list">${input.pages.map((entry, index) => `<li><a href="#" data-go="${firstEntryPage + index}"><span class="toc-title">${htmlText(entry.title)}</span><span class="toc-date">${htmlEscape(formatDiaryEntryDate(entry, 'row'))}</span></a></li>`).join('')}</ol>`;
  }
  if (!sections.length) sections.push({ title: input.title, className: 'cover', html: `<div class="cover-inner"><h1>${htmlText(input.title)}</h1></div>` });

  const themeCss = palettes.map(p => `body[data-theme="${p.id}"]{--backdrop:${p.backdrop};--paper:${p.paper};--ink:${p.ink};--muted:${p.muted};--accent:${p.accent};--line:${p.dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.1)'};color-scheme:${p.dark ? 'dark' : 'light'}}`).join('\n');
  const css = `${themeCss}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--backdrop);color:var(--ink);font-family:${font};line-height:1.72;font-size:18px;min-height:100vh}
.bar{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 14px;background:var(--backdrop);border-bottom:1px solid var(--line);font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--paper)}
body[data-theme="ink-saver"] .bar{color:var(--ink)}
.bar strong{flex:1 1 160px;min-width:0;overflow-wrap:anywhere;font-weight:600}
.bar input,.bar select,.bar button,.nav button{font:inherit;min-height:40px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);padding:6px 12px}
.bar input{flex:1 1 180px;min-width:0}
.bar button,.nav button{cursor:pointer}
#results{max-width:760px;margin:8px auto 0;padding:0 14px;display:flex;flex-wrap:wrap;gap:6px;font:14px/1.4 system-ui,sans-serif}
#results button{font:inherit;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:999px;padding:6px 12px;cursor:pointer;max-width:100%;overflow-wrap:anywhere}
#results p{color:var(--paper);margin:4px 0}
main{padding:18px 12px 90px}
.page{display:none;max-width:760px;min-height:70vh;margin:0 auto;background:var(--paper);border-radius:6px;padding:48px clamp(20px,6vw,64px);box-shadow:0 18px 40px rgba(0,0,0,.35);overflow-wrap:anywhere}
.page.on{display:block}
.cover,.dedication{display:none;text-align:center}
.cover.on,.dedication.on{display:flex;align-items:center;justify-content:center}
.cover h1{font-size:clamp(30px,6vw,46px);line-height:1.15;margin:18px 0 8px;color:var(--accent)}
.sub,.kept,.kicker,.meta,.toc-date,figcaption,.card-note{color:var(--muted)}
.avatar{width:120px;height:120px;border-radius:50%;object-fit:cover;display:inline-flex;align-items:center;justify-content:center;border:3px solid var(--accent)}
.initials{font-size:48px;color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent)}
.cover-photo{max-width:100%;max-height:320px;border-radius:6px;cursor:zoom-in}
.dedication-text{font-style:italic;font-size:22px;max-width:30em;margin:12px auto}
.toc-list{list-style:none;padding:0;margin:0}
.toc-list a{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px dotted var(--line);color:var(--ink);text-decoration:none}
.toc-list a:hover .toc-title{color:var(--accent)}
.toc-date{flex:none;font-size:14px}
.entry-head h2{font-size:clamp(24px,4.5vw,32px);line-height:1.2;margin:6px 0}
.badges{margin:0;display:flex;gap:8px;align-items:center;font:12px/1.4 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;color:var(--accent)}
.seal{display:inline-flex;align-items:center;gap:6px;text-transform:none;letter-spacing:0;color:var(--muted)}
.seal::before{content:"";width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 35%,rgba(255,255,255,.45),transparent 55%),var(--seal)}
.meta{font:14px/1.5 system-ui,sans-serif;margin:0 0 22px}
.epigraph{font-style:italic;text-align:center;color:var(--muted)}
.salutation span{font-style:italic}
.closing{font-style:italic}
.pull{margin:22px 6%;text-align:center;font-style:italic;font-size:1.2em;color:var(--accent)}
.note{margin:-6px 0 14px 18px;font-size:.85em;font-style:italic;color:var(--muted)}
mark.hl{color:inherit;border-radius:3px;padding:0 2px}
.hl-amber{background:rgba(240,196,92,.42)}.hl-rose{background:rgba(232,140,150,.38)}.hl-sage{background:rgba(150,190,140,.4)}.hl-ink{background:rgba(120,140,190,.34)}
.polaroid{position:relative;margin:22px auto;width:min(100%,360px);background:#fff;padding:12px 12px 16px;box-shadow:0 6px 18px rgba(0,0,0,.22);transform:rotate(var(--tilt,0deg));break-inside:avoid}
.polaroid img{display:block;width:100%;height:auto;cursor:zoom-in}
.polaroid figcaption{font-size:15px;text-align:center;margin-top:8px;color:#5a4a3a}
.frame-washi{background:#faf4e8;padding:10px 10px 14px;box-shadow:0 5px 14px rgba(0,0,0,.18)}
.frame-washi::before,.frame-washi::after{content:"";position:absolute;top:-8px;width:54px;height:16px;background:rgba(218,200,164,.75);border:1px solid rgba(110,92,68,.18)}
.frame-washi::before{left:14px;transform:rotate(-10deg)}
.frame-washi::after{right:14px;transform:rotate(9deg)}
.frame-minimal{padding:0;box-shadow:none;background:none}.frame-minimal figcaption{color:var(--muted)}
.frame-stamp{padding:10px;outline:2px dashed rgba(0,0,0,.25);outline-offset:-6px}
.frame-polaroid-black{background:#1c1a19;color:#efe7da}.frame-polaroid-black figcaption{color:#e8dfd0}
.frame-polaroid-pastel{background:#f8e5e8;border:1px solid rgba(192,108,132,.3)}
.frame-film-strip{background:#161412;padding:10px 20px;color:#e8c78b}.frame-film-strip figcaption{color:#e8c78b;font-family:monospace;font-size:13px}
.frame-photo-corners{background:#fdf9f0;border:1px solid rgba(110,88,60,.3)}
.frame-notebook-clip{background:#fffdf8;border:1px solid rgba(40,30,20,.2)}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.pin{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:16px 0;padding:10px 14px;border:1px solid var(--line);border-radius:12px;font:15px/1.4 system-ui,sans-serif}
.cassette{width:34px;height:22px;border-radius:4px;background:var(--accent);opacity:.8}
audio{max-width:100%}
.voicebook{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 18px;font:13px/1.4 system-ui,sans-serif;color:var(--muted)}
.cards{display:grid;gap:10px;margin-top:20px}
.card{padding:12px 16px;border-radius:10px;font-style:italic;break-inside:avoid}.card p{margin:0}
.hl-card-amber{background:rgba(240,196,92,.22)}.hl-card-rose{background:rgba(232,140,150,.2)}.hl-card-sage{background:rgba(150,190,140,.22)}.hl-card-ink{background:rgba(120,140,190,.2)}
.signature{text-align:right;font-style:italic;margin-top:28px}
.envelope{position:relative;margin:30px auto;max-width:420px;padding:56px 26px 26px;text-align:center;border-radius:8px;background:color-mix(in srgb,var(--accent) 10%,var(--paper));border:1px solid var(--line);font-style:italic}
.envelope-label{font-size:1.15em;color:var(--accent)}
.wax{position:absolute;top:-22px;left:50%;width:46px;height:46px;margin-left:-23px;border-radius:50%;background:radial-gradient(circle at 35% 35%,rgba(255,255,255,.35),transparent 55%),#a8323e}
.nav{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center;align-items:center;gap:14px;padding:10px;background:var(--backdrop);font:14px/1.4 system-ui,sans-serif;color:var(--paper)}
body[data-theme="ink-saver"] .nav{color:var(--ink)}
#lightbox{position:fixed;inset:0;z-index:10;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;padding:20px;cursor:zoom-out}
#lightbox[hidden]{display:none}
#lightbox img{max-width:100%;max-height:100%;object-fit:contain}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
@media print{@page{size:A4;margin:18mm 16mm}body{background:#fff}.bar,.nav,#results,#lightbox,audio,.voicebook{display:none!important}main{padding:0}.page,.cover,.dedication{display:block!important;box-shadow:none;border-radius:0;max-width:none;min-height:0;padding:0;break-after:page}.page:last-child{break-after:auto}.polaroid,.pull,.card,.envelope{break-inside:avoid}}`;

  const themeOptions = palettes.map(p => `<option value="${p.id}"${p.id === initial ? ' selected' : ''}>${htmlEscape(p.label)}</option>`).join('');
  const pagesHtml = sections.map(section => `<section class="page ${section.className}" data-title="${htmlEscape(section.title)}">${section.html}</section>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${KEEPSAKE_CSP}">
<meta name="generator" content="Wassap Diary Studio">
<title>${htmlEscape(input.title)}</title>
<style>${css}</style>
</head>
<body data-theme="${initial}">
<div class="bar"><strong>${htmlText(input.title)}</strong><input id="q" type="search" placeholder="Search this diary" aria-label="Search this diary"><select id="theme" aria-label="Paper">${themeOptions}</select><button id="print" type="button">Print</button></div>
<div id="results" hidden></div>
<main id="book">
${pagesHtml}
</main>
<nav class="nav" aria-label="Pages"><button id="prev" type="button" aria-label="Previous page">← Previous</button><span id="folio" aria-live="polite"></span><button id="next" type="button" aria-label="Next page">Next →</button></nav>
<div id="lightbox" hidden role="dialog" aria-label="Photo"><img alt=""></div>
<script>${KEEPSAKE_SCRIPT}</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// .zip keepsake bundle (export and import)
// ---------------------------------------------------------------------------

const safeZipId = (value: string) => (value || 'item').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 80) || 'item';

/** manifest.json (V2 envelope with assets[]), memories-legacy.json, the media files and an optional keepsake.html. */
export function buildDiaryBundleZipEntries(input: DiaryExportInput): ZipEntry[] {
  const files: ZipEntry[] = [];
  const assets: DiaryBundleAsset[] = [];
  const usedPaths = new Set<string>();
  const addAsset = (key: string | undefined, kind: DiaryBundleAsset['kind'], base: string) => {
    if (!key || assets.some(asset => asset.key === key)) return;
    const dataUrl = input.media[key];
    if (!isSafeDiaryDataUrl(dataUrl)) return;
    const mimeType = dataUrlMime(dataUrl);
    const ext = MIME_EXTENSIONS[mimeType] || 'bin';
    let path = `${base}.${ext}`;
    for (let n = 2; usedPaths.has(path); n += 1) path = `${base}-${n}.${ext}`;
    usedPaths.add(path);
    let data: Uint8Array;
    try { data = dataUrlToUint8Array(dataUrl); } catch { return; }
    files.push({ name: path, data });
    assets.push({ key, zipPath: path, mimeType, kind });
  };
  for (const entry of input.entries) {
    const bubble = safeZipId(entry.id);
    for (const moment of entry.photoMoments || []) addAsset(moment.mediaId, 'photo', `photos/${bubble}-${safeZipId(moment.id)}`);
    if (input.options.includeAudio) {
      for (const pin of entry.audioPins || []) addAsset(pin.mediaId, 'audio-pin', `audio-pins/${bubble}-${safeZipId(pin.id)}`);
      if (entry.narration) addAsset(entry.narration.mediaId, 'narration', `narrations/${bubble}`);
    }
  }
  addAsset(input.chat.diaryNotebookMeta?.coverMediaId, 'cover', 'cover/cover');
  const envelope = buildDiaryBundleEnvelope(input.chat, input.entries, assets);
  const head: ZipEntry[] = [
    { name: 'manifest.json', data: JSON.stringify(envelope, null, 2) },
    { name: 'memories-legacy.json', data: buildLegacyDiaryJson(input.entries) },
  ];
  if (input.options.keepsake) {
    // Avoid doubling the zip size and mobile RAM with base64 copies of WAV files that already sit in narrations/ and audio-pins/.
    const htmlInput = input.options.includeAudio
      ? { ...input, options: { ...input.options, includeAudio: false } }
      : input;
    head.push({ name: 'keepsake.html', data: buildStandaloneDiaryHtml(htmlInput) });
  }
  return [...head, ...files];
}

export function buildDiaryBundleZipParts(input: DiaryExportInput): BlobPart[] {
  return createZipBlobParts(buildDiaryBundleZipEntries(input));
}

export function buildDiaryBundleZip(input: DiaryExportInput): Uint8Array {
  return createZipArchive(buildDiaryBundleZipEntries(input));
}

export interface DiaryBundleContents {
  /** The V2 envelope from manifest.json, or the legacy array when only memories-legacy.json is present. */
  raw: unknown;
  assets: DiaryBundleAsset[];
  files: Map<string, Uint8Array>;
}

export async function readDiaryBundleZip(bytes: Uint8Array): Promise<DiaryBundleContents> {
  let entries;
  try {
    entries = await parseZipArchive(bytes);
  } catch (error) {
    throw new DiaryImportError(error instanceof Error ? `This zip couldn't be opened: ${error.message}` : "This zip couldn't be opened.");
  }
  // A bundle re-zipped by the OS may sit inside one folder: find the shallowest manifest.
  const pick = (fileName: string) => entries
    .filter(entry => entry.name === fileName || entry.name.endsWith(`/${fileName}`))
    .sort((a, b) => a.name.length - b.name.length)[0];
  const manifest = pick('manifest.json');
  const legacy = pick('memories-legacy.json');
  const source = manifest || legacy;
  if (!source) throw new DiaryImportError("This zip isn't a Wassap diary bundle (no manifest.json inside).");
  const prefix = source.name.slice(0, source.name.length - (manifest ? 'manifest.json' : 'memories-legacy.json').length);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8').decode(source.data).replace(/^\uFEFF/, ''));
  } catch {
    throw new DiaryImportError("This bundle's manifest couldn't be read.");
  }
  const files = new Map<string, Uint8Array>();
  for (const entry of entries) if (entry.name.startsWith(prefix)) files.set(entry.name.slice(prefix.length), entry.data);
  const list = manifest && raw && typeof raw === 'object' && Array.isArray((raw as DiaryBundleEnvelope).assets) ? (raw as DiaryBundleEnvelope).assets! : [];
  const assets = list.filter((asset): asset is DiaryBundleAsset => Boolean(asset)
    && typeof asset.key === 'string' && asset.key.startsWith('diary-')
    && typeof asset.zipPath === 'string' && typeof asset.mimeType === 'string'
    && /^(image|audio)\/[a-z0-9.+-]+$/i.test(asset.mimeType));
  return { raw, assets, files };
}

export interface DiaryBundleAssetSource {
  key: string;
  data: Uint8Array;
  mimeType: string;
  kind: DiaryBundleAsset['kind'];
  forExisting: boolean;
}

/**
 * Bundled media entries needed for an import, kept as raw Uint8Array bytes so large archives
 * can be converted and saved to IndexedDB one file at a time without spiking RAM.
 */
export function collectDiaryImportAssetSources(
  plan: DiaryImportPlan,
  bundle: DiaryBundleContents,
  target: Pick<Chat, 'diaryNotebookMeta'>,
  options: { includeExisting?: boolean } = {},
): DiaryBundleAssetSource[] {
  const newWanted = new Set<string>();
  for (const entry of plan.entries) {
    for (const moment of entry.photoMoments || []) newWanted.add(moment.mediaId);
    for (const pin of entry.audioPins || []) newWanted.add(pin.mediaId);
    if (entry.narration) newWanted.add(entry.narration.mediaId);
  }
  if (plan.notebookMeta?.coverMediaId && !target.diaryNotebookMeta?.coverMediaId) {
    newWanted.add(plan.notebookMeta.coverMediaId);
  }
  const existingWanted = new Set<string>(options.includeExisting ? (plan.existingMediaKeys || []) : []);
  const sources: DiaryBundleAssetSource[] = [];
  const seenKeys = new Set<string>();
  for (const asset of bundle.assets) {
    const key = plan.assetKeyMap[asset.key] || asset.key;
    const isNew = newWanted.has(key);
    const isExisting = !isNew && existingWanted.has(key);
    if ((!isNew && !isExisting) || seenKeys.has(key)) continue;
    const data = bundle.files.get(asset.zipPath);
    if (!data) continue;
    seenKeys.add(key);
    sources.push({ key, data, mimeType: asset.mimeType.toLowerCase(), kind: asset.kind, forExisting: isExisting });
  }
  return sources;
}

/**
 * The IndexedDB writes an import needs: each bundled asset that a planned entry (or the filled cover) uses,
 * under its new key. Assets of entries already in the notebook are left alone unless `includeExisting` is set.
 */
export function collectDiaryImportAssetWrites(
  plan: DiaryImportPlan,
  bundle: DiaryBundleContents,
  target: Pick<Chat, 'diaryNotebookMeta'>,
  options: { includeExisting?: boolean } = {},
): Array<{ key: string; dataUrl: string }> {
  return collectDiaryImportAssetSources(plan, bundle, target, options).map(source => ({
    key: source.key,
    dataUrl: bytesToBase64Url(source.data, source.mimeType),
  }));
}

export function countBundleAssetSources(sources: DiaryBundleAssetSource[]) {
  let photos = 0;
  let narrations = 0;
  let clips = 0;
  let covers = 0;
  for (const source of sources) {
    if (source.kind === 'photo') photos += 1;
    else if (source.kind === 'narration') narrations += 1;
    else if (source.kind === 'audio-pin') clips += 1;
    else if (source.kind === 'cover') covers += 1;
  }
  return { photos, narrations, clips, covers };
}

/** Media a bundle carries for the planned entries (for the preview line). */
export function countDiaryBundleMedia(plan: DiaryImportPlan, bundle: DiaryBundleContents, target: Pick<Chat, 'diaryNotebookMeta'>) {
  const { photos, narrations, clips } = countBundleAssetSources(collectDiaryImportAssetSources(plan, bundle, target));
  return { photos, narrations, clips };
}

// ---------------------------------------------------------------------------
// Scope and media gathering (browser only)
// ---------------------------------------------------------------------------

export type DiaryExportScope =
  | { kind: 'entry'; entryId: string }
  | { kind: 'notebook' }
  | { kind: 'chapter'; chapter: string }
  | { kind: 'range'; from: string; to: string };

/** Entries in scope, in stored order. */
export function selectDiaryExportEntries(entries: MemoryBubble[] | undefined, scope: DiaryExportScope): MemoryBubble[] {
  const all = entries || [];
  switch (scope.kind) {
    case 'entry': return all.filter(entry => entry.id === scope.entryId);
    case 'chapter': return all.filter(entry => (entry.chapter?.trim() || '') === scope.chapter);
    case 'range': {
      const from = scope.from <= scope.to ? scope.from : scope.to;
      const to = scope.from <= scope.to ? scope.to : scope.from;
      return all.filter(entry => entry.endDate >= from && entry.startDate <= to);
    }
    default: return all;
  }
}

/** Rough size of the audio an export would embed, from narration and clip durations (16-bit mono WAV at 24 kHz). */
export function estimateDiaryAudioBytes(entries: MemoryBubble[]): number {
  let seconds = 0;
  for (const entry of entries) {
    if (entry.narration) seconds += entry.narration.durationSec || 0;
    for (const pin of entry.audioPins || []) seconds += pin.durationSec || 20;
  }
  return Math.round(seconds * 48000 * 1.34);
}

export const formatDiaryBytes = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export interface ResolveDiaryExportContext {
  theme: DiaryStationeryThemeId;
  font: DiaryFontPreset;
  sealedIds: string[];
  keptByLine?: string;
  subtitle?: string;
  dedication?: string;
  title: string;
  /** Which media to load: photos for reading copies, audio for HTML / zip with audio on. */
  needPhotos: boolean;
  needAudio: boolean;
  onProgress?: (message: string) => void;
}

/** Builds the export input, loading the needed photos and recordings from IndexedDB. */
export async function resolveDiaryExportInput(
  chat: Pick<Chat, 'id' | 'name' | 'avatar' | 'diaryNotebookMeta'>,
  entries: MemoryBubble[],
  options: DiaryExportOptions,
  context: ResolveDiaryExportContext,
): Promise<DiaryExportInput> {
  const { getMedia } = await import('./storage');
  const sealed = new Set(context.sealedIds);
  const pages = sortDiaryEntries(entries).filter(entry => !(options.skipSealed && sealed.has(entry.id)));
  const photoKeys = new Set<string>();
  const audioKeys = new Set<string>();
  if (context.needPhotos) {
    for (const entry of entries) for (const moment of entry.photoMoments || []) photoKeys.add(moment.mediaId);
    const cover = chat.diaryNotebookMeta?.coverMediaId;
    if (cover) photoKeys.add(cover);
  }
  if (context.needAudio) {
    for (const entry of entries) {
      if (entry.narration) audioKeys.add(entry.narration.mediaId);
      for (const pin of entry.audioPins || []) audioKeys.add(pin.mediaId);
    }
  }
  const media: Record<string, string> = {};
  const load = async (keys: Set<string>, label: (n: number) => string) => {
    if (!keys.size) return;
    context.onProgress?.(label(keys.size));
    const list = Array.from(keys);
    for (let i = 0; i < list.length; i += 4) {
      await Promise.all(list.slice(i, i + 4).map(async key => {
        try {
          const value = await getMedia(key);
          if (typeof value === 'string' && value) media[key] = value;
        } catch { /* not on this device: left out of the export */ }
      }));
    }
  };
  await load(photoKeys, n => `Gathering ${n} ${n === 1 ? 'photo' : 'photos'}…`);
  await load(audioKeys, n => `Gathering ${n} ${n === 1 ? 'recording' : 'recordings'}…`);
  return {
    chat,
    entries,
    pages,
    sealedIds: context.sealedIds,
    title: context.title,
    subtitle: context.subtitle,
    dedication: chat.diaryNotebookMeta?.dedication?.trim() || context.dedication || undefined,
    keptByLine: context.keptByLine,
    theme: context.theme,
    font: context.font,
    media,
    options,
  };
}
