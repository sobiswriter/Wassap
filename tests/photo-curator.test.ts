import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CURATOR_ASPECT_OPTIONS,
  CURATOR_QUICK_POSES,
  buildCuratorPrePassPrompt,
  buildCuratorPrompt,
  buildCuratorReferenceStack,
  pickClosestCuratorAspectRatio,
} from '../utils/photoCurator';

test('pickClosestCuratorAspectRatio accurately matches portrait, square, and landscape photos', () => {
  assert.equal(pickClosestCuratorAspectRatio(1000, 1000), '1:1');
  assert.equal(pickClosestCuratorAspectRatio(1080, 1350), '4:5');
  assert.equal(pickClosestCuratorAspectRatio(1200, 1600), '3:4');
  assert.equal(pickClosestCuratorAspectRatio(1080, 1920), '9:16');
  assert.equal(pickClosestCuratorAspectRatio(1600, 1200), '4:3');
  assert.equal(pickClosestCuratorAspectRatio(1920, 1080), '16:9');
  // Camera phone landscape 4000x3000 -> 4:3, tall phone portrait 3000x4000 -> 3:4
  assert.equal(pickClosestCuratorAspectRatio(4000, 3000), '4:3');
  assert.equal(pickClosestCuratorAspectRatio(3000, 4000), '3:4');
  // Safe fallback for invalid dimensions
  assert.equal(pickClosestCuratorAspectRatio(0, 0), '3:4');
  assert.ok(CURATOR_ASPECT_OPTIONS.some((o) => o.id === 'auto'));
});

test('buildCuratorPrompt locks requested aspect ratio and framing without changing orientation', () => {
  const slots = buildCuratorReferenceStack({
    sceneImage: 'data:image/jpeg;base64,AAA=',
    personaAvatar: 'data:image/jpeg;base64,BBB=',
    includePersona: true,
  });
  const prompt = buildCuratorPrompt({
    personaName: 'Maya',
    slots,
    userInFrame: false,
    aspectRatio: '16:9',
  });
  assert.match(prompt, /ASPECT RATIO & FRAMING: Output strictly in 16:9 aspect ratio/);
  assert.match(prompt, /do NOT crop, rotate, pad, letterbox/i);
});

test('PhotoCuratorModal wires dynamic aspect ratio matching and sequential batch Curate All chaining', () => {
  const src = fs.readFileSync('components/PhotoCuratorModal.tsx', 'utf8');
  assert.equal(src.includes("aspectRatio: '3:4'"), false, 'Must not hardcode 3:4 in generateCuratedMomentImage call');
  assert.match(src, /aspectRatio:\s*targetAspect/);
  assert.match(src, /handleCurateAll/);
  assert.match(src, /chainRefUrlRef/);
  assert.match(src, /batchCancelRef/);
});

test('pose reroll prompt avoids prior poses and backend handlers stay in parity', () => {
  const prompt = buildCuratorPrePassPrompt({
    personaName: 'Maya',
    avoidPoses: ['Standing near window', 'Peace sign'],
    rerollPose: true,
  });
  assert.match(prompt, /POSE VARIATION REQUIRED/);
  assert.match(prompt, /Standing near window/);
  assert.match(prompt, /Peace sign/);
  assert.ok(CURATOR_QUICK_POSES.length >= 4);

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const serverHandler = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  assert.match(genApi, /avoidPoses/);
  assert.match(genApi, /rerollPose/);
  assert.match(serverHandler, /avoidPoses/);
  assert.match(serverHandler, /rerollPose/);

  const modalSrc = fs.readFileSync('components/PhotoCuratorModal.tsx', 'utf8');
  assert.match(modalSrc, /look-lock-picker/);
  assert.match(modalSrc, /chainPinnedRef/);
});
