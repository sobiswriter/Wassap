import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CAMERA_GRID_ORDER,
  CAMERA_TIMER_ORDER,
  DEFAULT_CAMERA_PREFS,
  computeCenteredCropRect,
  cycleValue,
  isHardwareShutterKey,
  loadCameraPrefs,
  matchesVoiceShutterCue,
  saveCameraPrefs,
} from '../utils/curatedCamera';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('matchesVoiceShutterCue matches spoken shutter commands cleanly without false positives', () => {
  for (const phrase of ['cheese', 'Say cheese!', 'take a photo', 'take it now', 'snap', 'CLICK', 'capture', 'shoot', 'smile please']) {
    assert.equal(matchesVoiceShutterCue(phrase), true, `Expected cue match for "${phrase}"`);
  }
  for (const phrase of ['', 'looks nice today', 'move slightly left', 'good morning', 'wait a second']) {
    assert.equal(matchesVoiceShutterCue(phrase), false, `Did not expect cue match for "${phrase}"`);
  }
});

test('computeCenteredCropRect computes aspect crops and digital zoom accurately', () => {
  const full = computeCenteredCropRect(1920, 1080, null, 1);
  assert.deepEqual(full, { sx: 0, sy: 0, sw: 1920, sh: 1080 });

  const square = computeCenteredCropRect(1920, 1080, 1, 1);
  assert.equal(Math.round(square.sw), 1080);
  assert.equal(Math.round(square.sh), 1080);
  assert.equal(Math.round(square.sx), 420);

  const portrait = computeCenteredCropRect(1920, 1080, 3 / 4, 2);
  assert.equal(Math.round(portrait.sw), 405);
  assert.equal(Math.round(portrait.sh), 540);
  assert.ok(portrait.sx > 0 && portrait.sy > 0);
});

test('cycleValue wraps smoothly for grids and timers', () => {
  assert.equal(cycleValue(CAMERA_GRID_ORDER, 'off'), 'thirds');
  assert.equal(cycleValue(CAMERA_GRID_ORDER, 'crosshair'), 'off');
  assert.equal(cycleValue(CAMERA_TIMER_ORDER, 0), 3);
  assert.equal(cycleValue(CAMERA_TIMER_ORDER, 10), 0);
});

test('camera prefs handle missing localStorage safely and round-trip valid values', () => {
  const fallback = loadCameraPrefs();
  assert.equal(fallback.preferNativeCamera, DEFAULT_CAMERA_PREFS.preferNativeCamera);
  assert.equal(fallback.gridMode, 'thirds');

  const store = new Map<string, string>();
  const orig = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  try {
    saveCameraPrefs({ preferNativeCamera: true, lookId: 'warm-home', aspectRatio: '3:4', voiceCueMode: 'clap' });
    const loaded = loadCameraPrefs();
    assert.equal(loaded.preferNativeCamera, true);
    assert.equal(loaded.lookId, 'warm-home');
    assert.equal(loaded.aspectRatio, '3:4');
    assert.equal(loaded.voiceCueMode, 'clap');
  } finally {
    if (orig === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = orig;
  }
});

test('CameraCaptureModal portals full-screen, preserves audio:false, opens from Home & studios, while chat uses device camera', () => {
  const camSrc = fs.readFileSync('components/CameraCaptureModal.tsx', 'utf8');
  assert.match(camSrc, /audio:\s*false/);
  assert.match(camSrc, /createPortal\(/);
  assert.match(camSrc, /preferNativeCamera/);
  assert.match(camSrc, /Voice|clap/i);
  assert.match(camSrc, /CAMERA_SHORTCUT_LIST/);

  const msgInputSrc = fs.readFileSync('components/MessageInput.tsx', 'utf8');
  assert.equal(msgInputSrc.includes('CameraCaptureModal'), false, 'Chats (MessageInput) should open native device camera directly');
  assert.match(msgInputSrc, /cameraInputRef\.current\?\.click\(\)/);

  const targets = [
    'components/ChatList.tsx',
    'components/OurHomeModal.tsx',
    'components/PhotoCuratorModal.tsx',
    'components/ProfilePictureModal.tsx',
    'components/memoryStudio/MomentsTab.tsx',
    'components/memoryStudio/PhotoEditorCanvas.tsx',
    'components/memoryStudio/TripWrapUpModal.tsx',
    'components/diary/DiaryMomentsDrawer.tsx',
    'components/diary/DiaryTableOfContents.tsx',
  ];
  for (const file of targets) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(src.includes('CameraCaptureModal'), `Missing CameraCaptureModal wiring in ${file}`);
  }
});

test('isHardwareShutterKey recognizes volume and hardware camera keys safely', () => {
  for (const key of ['AudioVolumeUp', 'AudioVolumeDown', 'VolumeUp', 'VolumeDown', 'Camera']) {
    assert.equal(isHardwareShutterKey({ key, code: '', keyCode: 0 }), true, `Expected ${key} to trigger shutter`);
    assert.equal(isHardwareShutterKey({ key: '', code: key, keyCode: 0 }), true, `Expected code ${key} to trigger shutter`);
  }
  for (const keyCode of [24, 25, 27, 174, 175]) {
    assert.equal(isHardwareShutterKey({ key: 'Unidentified', code: '', keyCode }), true, `Expected keyCode ${keyCode} to trigger shutter`);
  }
  for (const key of ['a', 'Escape', 'Enter', 'ArrowUp', 'Shift']) {
    assert.equal(isHardwareShutterKey({ key, code: key, keyCode: 0 }), false, `Did not expect ${key} to trigger shutter`);
  }
});

console.log(`\nALL ${passed} curated-camera tests passed.`);
