import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AI_EDIT_MAX_EXTRA_REFS,
  buildAiEditPrompt,
  computeAnnotationBounds,
  describeAnnotationsForPrompt,
  describeRegionPosition,
  hitTestAnnotation,
  nextPinNumber,
  type AiEditAnnotation,
} from '../utils/aiPhotoEditor';

test('aiPhotoEditor computes normalized bounds, regions, pin numbering, and hit-tests', () => {
  const box: AiEditAnnotation = {
    id: 'b1',
    kind: 'box',
    color: 'coral',
    points: [{ x: 0.8, y: 0.2 }, { x: 0.6, y: 0.4 }],
  };
  assert.deepEqual(computeAnnotationBounds(box), { minX: 0.6, minY: 0.2, maxX: 0.8, maxY: 0.4 });
  assert.equal(describeRegionPosition(0.7, 0.3), 'upper-right');
  assert.equal(describeRegionPosition(0.5, 0.5), 'center');
  assert.equal(describeRegionPosition(0.2, 0.8), 'lower-left');

  assert.equal(hitTestAnnotation(box, { x: 0.7, y: 0.3 }), true);
  assert.equal(hitTestAnnotation(box, { x: 0.1, y: 0.1 }), false);

  const brush: AiEditAnnotation = {
    id: 'br1',
    kind: 'brush',
    color: 'cyan',
    points: [{ x: 0.2, y: 0.5 }, { x: 0.25, y: 0.5 }],
    size: 0.04,
  };
  assert.equal(hitTestAnnotation(brush, { x: 0.22, y: 0.5 }), true);
  assert.equal(hitTestAnnotation(brush, { x: 0.9, y: 0.9 }), false);

  const pin: AiEditAnnotation = {
    id: 'p1',
    kind: 'pin',
    color: 'amber',
    points: [{ x: 0.5, y: 0.5 }],
    pinNumber: 3,
    label: 'fix hand',
  };
  assert.equal(nextPinNumber([box, pin]), 4);
  assert.equal(hitTestAnnotation(pin, { x: 0.52, y: 0.51 }), true);

  const desc = describeAnnotationsForPrompt([box, pin]);
  assert.equal(desc.length, 2);
  assert.match(desc[0], /coral boxed area in upper-right \(x: 60%–80%, y: 20%–40%\)/);
  assert.match(desc[1], /Pin #3 \(amber marker\) at center \(50%, 50%\) — "fix hand"/);
});

test('buildAiEditPrompt maps base, marked guide, and up to 4 extra references cleanly', () => {
  const promptWithMarks = buildAiEditPrompt({
    instruction: 'Fix her face and replace sweater.',
    personaName: 'Maya',
    annotations: [
      { id: 'c1', kind: 'circle', color: 'coral', points: [{ x: 0.4, y: 0.1 }, { x: 0.6, y: 0.35 }] },
      { id: 'p1', kind: 'pin', color: 'amber', points: [{ x: 0.5, y: 0.5 }], pinNumber: 1, label: 'sweater' },
    ],
    references: [
      { id: 'r1', dataUrl: 'data:image/jpeg;base64,a', role: 'identity', label: 'Maya avatar' },
      { id: 'r2', dataUrl: 'data:image/jpeg;base64,b', role: 'outfit', label: 'Cream knit', note: 'exact knit texture' },
      { id: 'r3', dataUrl: 'data:image/jpeg;base64,c', role: 'output', label: 'Prior shot' },
      { id: 'r4', dataUrl: 'data:image/jpeg;base64,d', role: 'object', label: 'Coffee mug' },
      { id: 'r5', dataUrl: 'data:image/jpeg;base64,e', role: 'background', label: 'Overflow ref' },
    ],
  });

  assert.equal(AI_EDIT_MAX_EXTRA_REFS, 4);
  assert.match(promptWithMarks, /\[Image 1\] CLEAN BASE PHOTO/);
  assert.match(promptWithMarks, /\[Image 2\] MARKED REGION GUIDE/);
  assert.match(promptWithMarks, /DO NOT draw, trace, or leave ANY colored marker strokes/i);
  assert.match(promptWithMarks, /\[Image 3\] Face \/ Identity \(Maya avatar\)/);
  assert.match(promptWithMarks, /\[Image 4\] Outfit \/ Clothing \(Cream knit\).*exact knit texture/);
  assert.match(promptWithMarks, /\[Image 5\] Output \/ Style Ref \(Prior shot\)/);
  assert.match(promptWithMarks, /\[Image 6\] Object \/ Prop \(Coffee mug\)/);
  assert.doesNotMatch(promptWithMarks, /Overflow ref/);

  // Without marks, extra references start at [Image 2].
  const noMarks = buildAiEditPrompt({
    instruction: 'Match warm cafe lighting.',
    annotations: [],
    references: [{ id: 'r1', dataUrl: 'data:image/jpeg;base64,a', role: 'output', label: 'Cafe ref' }],
  });
  assert.doesNotMatch(noMarks, /MARKED REGION GUIDE/);
  assert.match(noMarks, /\[Image 2\] Output \/ Style Ref \(Cafe ref\)/);
});

test('api and server image-generate stay in parity at 6 curatorRefs within 12-route Vercel cap', () => {
  const apiSrc = fs.readFileSync('api/gemini/image-generate.ts', 'utf8');
  const serverSrc = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  assert.match(apiSrc, /curatorRefs\.slice\(0, 6\)/);
  assert.match(serverSrc, /curatorRefs\.slice\(0, 6\)/);

  const apiRoutes = fs.readdirSync('api/gemini').filter((f) => f.endsWith('.ts'));
  assert.ok(apiRoutes.length <= 12, `Expected <= 12 api routes, got ${apiRoutes.length}`);
});
