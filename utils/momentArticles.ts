import type { MomentArticle, MomentArticlePhoto, MomentArticleSection } from '../types';

export const MOMENT_ARTICLE_MAX_PHOTOS_PER_CALL = 10;
export const MOMENT_ARTICLE_THUMB_MAX_DIM = 640;
export const MOMENT_ARTICLE_THUMB_QUALITY = 0.72;

export interface MomentDraftPhoto {
  id: string;
  mediaId?: string;
  dataUrl: string;
  caption?: string;
  dateKey?: string;
  location?: string;
}

export function formatMomentDateRange(dateKeys: Array<string | undefined>): string | undefined {
  const valid = Array.from(
    new Set(
      dateKeys
        .map((k) => (k || '').trim())
        .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    )
  ).sort();
  if (valid.length === 0) return undefined;
  const fmt = (key: string, includeYear: boolean) => {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const mon = dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    return includeYear ? `${d} ${mon} ${y}` : `${d} ${mon}`;
  };
  if (valid.length === 1) return fmt(valid[0], true);
  const first = valid[0];
  const last = valid[valid.length - 1];
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  return `${fmt(first, !sameYear)} – ${fmt(last, true)}`;
}

export function buildMomentArticlePrompt(input: {
  personaName: string;
  companionName?: string;
  title?: string;
  description?: string;
  photoHints: Array<{ caption?: string; dateKey?: string; location?: string }>;
  segmentIndex?: number;
  totalSegments?: number;
  priorHeadings?: string[];
}): string {
  const total = input.totalSegments || 1;
  const idx = (input.segmentIndex || 0) + 1;
  const photoLines = input.photoHints
    .map((p, i) => {
      const bits: string[] = [];
      if (p.dateKey) bits.push(p.dateKey);
      if (p.location) bits.push(p.location);
      if (p.caption?.trim()) bits.push(`"${p.caption.trim().slice(0, 120)}"`);
      return `Photo ${i + 1}: ${bits.length > 0 ? bits.join(' · ') : '(inspect the image closely)'}`;
    })
    .join('\n');

  const lines: string[] = [
    `You are ${input.personaName}, curating a warm, magazine/diary-style visual Moment article from ${input.photoHints.length} photo(s) shared with ${input.companionName || 'the user'}.`,
    input.title?.trim() ? `User's chosen title: "${input.title.trim().slice(0, 90)}"` : `Create a short, poetic, natural title (3-6 words) fitting the photos.`,
    input.description?.trim() ? `User's optional note/context: "${input.description.trim().slice(0, 500)}"` : '',
    total > 1
      ? `This is batch ${idx} of ${total}. Organize ONLY the ${input.photoHints.length} photos attached right here into 1 to 3 cohesive sections${input.priorHeadings?.length ? ` (avoid repeating earlier headings: ${input.priorHeadings.join(', ')})` : ''}.`
      : `Organize ALL ${input.photoHints.length} attached photos into 2 to 4 delicate, thematic sections (or 1-2 sections if fewer than 4 photos).`,
    `Photos in this batch:\n${photoLines}`,
    `Rules:`,
    `- Look closely at every image (lighting, outfits, scenery, food, expressions, mood) and reflect real visual details.`,
    `- Write in FIRST PERSON as ${input.personaName} — warm, nostalgic, intimate, never robotic or mentioning "AI", "attached", "Photo 1", or "prompt".`,
    `- Include EVERY photo index from 1 to ${input.photoHints.length} EXACTLY ONCE across your sections.`,
    `- Give each photo a crisp, tender caption (8-18 words) tied directly to that specific image.`,
    `- Return ONLY strict JSON (no markdown fences):`,
    `{"title":"...","subtitle":"...","mood":"warm","sections":[{"heading":"...","body":"2-4 short sentences in ${input.personaName}'s voice","photos":[{"photoIndex":1,"caption":"..."}]}],"closingNote":"1 short warm sign-off line"}`,
  ];

  return lines.filter(Boolean).join('\n\n');
}

export interface ParsedMomentArticleBatch {
  title?: string;
  subtitle?: string;
  mood?: string;
  closingNote?: string;
  sections: Array<{
    heading: string;
    body: string;
    photos: Array<{ localIndex: number; caption: string }>;
  }>;
}

export function parseMomentArticleJson(
  rawText: string,
  photoCount: number,
  fallbackTitle: string
): ParsedMomentArticleBatch {
  const safeCount = Math.max(0, photoCount);
  const buildFallback = (proseBody?: string): ParsedMomentArticleBatch => {
    const cleanedBody = (proseBody || '').trim();
    const photos = Array.from({ length: safeCount }, (_, i) => ({
      localIndex: i,
      caption: 'A frame worth keeping close.',
    }));
    const sections: ParsedMomentArticleBatch['sections'] = [];
    if (photos.length <= 2) {
      sections.push({
        heading: 'Saved in Motion',
        body: cleanedBody || 'Every one of these shots still brings the whole mood right back.',
        photos,
      });
    } else {
      const mid = Math.ceil(photos.length / 2);
      sections.push({
        heading: 'The Start of It',
        body: cleanedBody || 'Little frames gathered from the same stretch of time — effortless and real.',
        photos: photos.slice(0, mid),
      });
      sections.push({
        heading: 'Moments That Stayed',
        body: 'Looking back through these together makes the whole memory feel alive all over again.',
        photos: photos.slice(mid),
      });
    }
    return {
      title: fallbackTitle,
      subtitle: 'Collected from our gallery',
      mood: 'warm',
      closingNote: 'Glad we kept these.',
      sections,
    };
  };

  const text = String(rawText || '').trim();
  if (!text) return buildFallback();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last <= first) {
    return buildFallback(text.slice(0, 800));
  }

  try {
    const parsed = JSON.parse(candidate.slice(first, last + 1));
    if (!parsed || typeof parsed !== 'object') return buildFallback();
    const used = new Set<number>();
    const rawSections = Array.isArray((parsed as any).sections) ? (parsed as any).sections : [];
    const sections: ParsedMomentArticleBatch['sections'] = [];

    for (const sec of rawSections) {
      if (!sec || typeof sec !== 'object') continue;
      const heading = String(sec.heading || '').replace(/\s+/g, ' ').trim().slice(0, 70) || 'A Little Chapter';
      const body = String(sec.body || '').trim().slice(0, 1200);
      const secPhotos: Array<{ localIndex: number; caption: string }> = [];
      const rawPhotos = Array.isArray(sec.photos) ? sec.photos : [];
      for (const ph of rawPhotos) {
        const idx1 = Number(ph?.photoIndex);
        const localIdx = Number.isFinite(idx1) ? Math.round(idx1) - 1 : -1;
        if (localIdx < 0 || localIdx >= safeCount || used.has(localIdx)) continue;
        used.add(localIdx);
        const caption = String(ph?.caption || '').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Kept from this moment.';
        secPhotos.push({ localIndex: localIdx, caption });
      }
      if (secPhotos.length > 0 || body) {
        sections.push({ heading, body, photos: secPhotos });
      }
    }

    // Guarantee NO selected photo is ever silently dropped
    const missing: Array<{ localIndex: number; caption: string }> = [];
    for (let i = 0; i < safeCount; i++) {
      if (!used.has(i)) {
        missing.push({ localIndex: i, caption: 'Another favorite frame from this memory.' });
      }
    }
    if (missing.length > 0) {
      if (sections.length === 0) {
        sections.push({
          heading: 'Saved Together',
          body: 'Little snapshots we never wanted to lose.',
          photos: missing,
        });
      } else {
        sections[sections.length - 1].photos.push(...missing);
      }
    }

    const cleanOpt = (val: unknown, max: number) => {
      const s = String(val ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
      return s || undefined;
    };

    return {
      title: cleanOpt((parsed as any).title, 80) || fallbackTitle,
      subtitle: cleanOpt((parsed as any).subtitle, 120),
      mood: cleanOpt((parsed as any).mood, 28) || 'warm',
      closingNote: cleanOpt((parsed as any).closingNote, 180),
      sections,
    };
  } catch {
    return buildFallback();
  }
}

export function buildMomentArticleMemoryTile(article: Pick<MomentArticle, 'title' | 'photoCount'>): string {
  return `[Today] Created Moment: ${article.title} (${article.photoCount} photos)`.slice(0, 180);
}

export function hydrateArticleSections(
  rawSections: ParsedMomentArticleBatch['sections'],
  batchPhotos: MomentDraftPhoto[],
  persistedMediaIds: Map<string, { mediaId?: string; inlineUrl?: string }>,
  sectionOffset: number
): MomentArticleSection[] {
  return rawSections.map((sec, sIdx) => {
    const photos: MomentArticlePhoto[] = sec.photos
      .map((p): MomentArticlePhoto | null => {
        const src = batchPhotos[p.localIndex];
        if (!src) return null;
        const ref = persistedMediaIds.get(src.id);
        return {
          photoId: `mp_${Date.now().toString(36)}_${sectionOffset + sIdx}_${p.localIndex}`,
          mediaId: ref?.mediaId || src.mediaId,
          inlineUrl: ref?.inlineUrl,
          caption: p.caption,
          dateKey: src.dateKey,
          location: src.location,
        };
      })
      .filter((x): x is MomentArticlePhoto => x !== null);

    return {
      id: `msec_${Date.now().toString(36)}_${sectionOffset + sIdx}`,
      heading: sec.heading,
      body: sec.body,
      photos,
    };
  });
}
