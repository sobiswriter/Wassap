import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMomentArticleMemoryTile,
  buildMomentArticlePrompt,
  formatMomentDateRange,
  hydrateArticleSections,
  parseMomentArticleJson,
} from '../utils/momentArticles';

test('formatMomentDateRange handles single date, same year, cross year, and empty input', () => {
  assert.equal(formatMomentDateRange([]), undefined);
  assert.equal(formatMomentDateRange(['2026-12-31']), '31 Dec 2026');
  assert.equal(formatMomentDateRange(['2026-12-28', '2026-12-31']), '28 Dec – 31 Dec 2026');
  assert.equal(formatMomentDateRange(['2025-12-30', '2026-01-02']), '30 Dec 2025 – 2 Jan 2026');
});

test('buildMomentArticlePrompt includes title, optional description, and all photo indices', () => {
  const prompt = buildMomentArticlePrompt({
    personaName: 'Maya',
    companionName: 'Sam',
    title: 'Coastal Weekend',
    description: 'Rainy bus ride and beach chai',
    photoHints: [
      { caption: 'Bus window', dateKey: '2026-12-30' },
      { location: 'Beach shack' },
    ],
  });
  assert.match(prompt, /Coastal Weekend/);
  assert.match(prompt, /Rainy bus ride and beach chai/);
  assert.match(prompt, /Photo 1: 2026-12-30/);
  assert.match(prompt, /Photo 2: Beach shack/);
  assert.match(prompt, /from 1 to 2 EXACTLY ONCE/);
});

test('parseMomentArticleJson preserves every selected photo, deduplicates, and recovers missing indices', () => {
  const parsed = parseMomentArticleJson(
    '```json\n{"title":"Goa Glow","subtitle":"Salt air & laughter","mood":"nostalgic","sections":[{"heading":"Evening Tide","body":"We walked forever.","photos":[{"photoIndex":1,"caption":"Warm waves at dusk"},{"photoIndex":1,"caption":"Duplicate ignored"}]}],"closingNote":"Take me back."}\n```',
    3,
    'Fallback'
  );
  assert.equal(parsed.title, 'Goa Glow');
  assert.equal(parsed.subtitle, 'Salt air & laughter');
  assert.equal(parsed.mood, 'nostalgic');
  assert.equal(parsed.closingNote, 'Take me back.');
  const allIndices = parsed.sections.flatMap((s) => s.photos.map((p) => p.localIndex)).sort();
  assert.deepEqual(allIndices, [0, 1, 2]);
});

test('parseMomentArticleJson falls back cleanly on invalid output without dropping photos', () => {
  const fallback = parseMomentArticleJson('not json at all', 4, 'Saved Memory');
  assert.equal(fallback.title, 'Saved Memory');
  const indices = fallback.sections.flatMap((s) => s.photos.map((p) => p.localIndex)).sort();
  assert.deepEqual(indices, [0, 1, 2, 3]);
  assert.equal(fallback.sections.length, 2);
});

test('hydrateArticleSections and memory tile wire persisted media references cleanly', () => {
  const batch = [
    { id: 'p1', dataUrl: 'data:image/png;base64,A=', dateKey: '2026-12-30', location: 'Goa' },
    { id: 'p2', dataUrl: 'data:image/png;base64,B=', dateKey: '2026-12-31' },
  ];
  const map = new Map([
    ['p1', { mediaId: 'med_1' }],
    ['p2', { mediaId: 'med_2' }],
  ]);
  const sections = hydrateArticleSections(
    [{ heading: 'Ch 1', body: 'Hello', photos: [{ localIndex: 0, caption: 'First' }, { localIndex: 1, caption: 'Second' }] }],
    batch,
    map,
    0
  );
  assert.equal(sections[0].photos[0].mediaId, 'med_1');
  assert.equal(sections[0].photos[1].mediaId, 'med_2');
  assert.match(buildMomentArticleMemoryTile({ title: 'Goa', photoCount: 2 }), /Created Moment: Goa \(2 photos\)/);
});
