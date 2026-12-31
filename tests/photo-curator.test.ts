import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CURATOR_ASPECT_OPTIONS,
  CURATOR_CANDID_POSES,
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

test('candid background framing mode places only persona in background without adding user', () => {
  const slots = buildCuratorReferenceStack({
    sceneImage: 'data:image/jpeg;base64,AAA=',
    personaAvatar: 'data:image/jpeg;base64,BBB=',
    includePersona: true,
  });
  const candidPrompt = buildCuratorPrompt({
    personaName: 'Maya',
    slots,
    userInFrame: false,
    framingMode: 'candid',
  });
  assert.match(candidPrompt, /CANDID BACKGROUND PLACEMENT \(CRITICAL\)/);
  assert.match(candidPrompt, /Do NOT add the user, photographer, or any other extra person/);
  assert.match(candidPrompt, /mid-ground or background/);
  assert.equal(candidPrompt.includes('USER ALREADY IN FRAME (CRITICAL)'), false);

  const prePass = buildCuratorPrePassPrompt({
    personaName: 'Maya',
    framingMode: 'candid',
  });
  assert.match(prePass, /FRAMING MODE \(CANDID BACKGROUND\)/);
  assert.match(prePass, /do NOT add the user/i);
  assert.ok(CURATOR_CANDID_POSES.length >= 4);

  const genApi = fs.readFileSync('api/gemini/generate.ts', 'utf8');
  const serverHandler = fs.readFileSync('server/vertexHandler.ts', 'utf8');
  assert.match(genApi, /FRAMING MODE \(CANDID BACKGROUND\)/);
  assert.match(serverHandler, /FRAMING MODE \(CANDID BACKGROUND\)/);

  const modalSrc = fs.readFileSync('components/PhotoCuratorModal.tsx', 'utf8');
  assert.match(modalSrc, /CURATOR_FRAMING_OPTIONS/);
  assert.match(modalSrc, /CURATOR_CANDID_POSES/);
  assert.match(modalSrc, /framingMode/);
});

test('PhotoCuratorModal keeps OG photo beside generated takes by default and supports Undo', () => {
  const modalSrc = fs.readFileSync('components/PhotoCuratorModal.tsx', 'utf8');
  assert.match(modalSrc, /keepOriginalCopy/);
  assert.match(modalSrc, /handleUndoShot/);
  assert.match(modalSrc, /isGeneratedCopy/);
  assert.match(modalSrc, /Keep OG beside generated takes/);
  assert.match(modalSrc, /aria-label="Undo generation"/);
});
