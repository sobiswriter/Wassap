import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { createMicrophoneRecorder, createVoiceNoteRecorder } from '../utils/audio';

test('recordings request unprocessed full-band audio and a high-quality encoder without forcing a codec', async () => {
  const stop = mock.fn();
  const stream = { getTracks: () => [{ stop }] };
  const capture = mock.fn(async (_constraints: MediaStreamConstraints) => stream);
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousRecorder = globalThis.MediaRecorder;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: capture } } });
  let fail = false;
  globalThis.MediaRecorder = class {
    constructor(public stream: unknown, public options: unknown) { if (fail) throw new Error('encoder unavailable'); }
  } as any;
  try {
    const recorder = await createMicrophoneRecorder() as any;
    assert.equal(recorder.stream, stream);
    assert.deepEqual(capture.mock.calls[0].arguments[0], { audio: { sampleRate: { ideal: 48000 }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    assert.deepEqual(recorder.options, { audioBitsPerSecond: 192000 });
    assert.equal(stop.mock.callCount(), 0);
    fail = true;
    await assert.rejects(createMicrophoneRecorder(), /encoder unavailable/);
    assert.equal(stop.mock.callCount(), 1, 'An encoder failure must release the microphone');
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (previousRecorder) globalThis.MediaRecorder = previousRecorder;
    else Reflect.deleteProperty(globalThis, 'MediaRecorder');
  }
});

test('createVoiceNoteRecorder mixes mic and system audio when enabled and cleans up all tracks', async () => {
  const micStop = mock.fn();
  const sysAudioStop = mock.fn();
  const sysVideoStop = mock.fn();
  const removeTrack = mock.fn();
  const closeCtx = mock.fn(async () => {});
  const micStream = { getTracks: () => [{ stop: micStop }] };
  const sysAudioTrack = { stop: sysAudioStop };
  const sysVideoTrack = { stop: sysVideoStop };
  const displayStream = {
    getVideoTracks: () => [sysVideoTrack],
    getAudioTracks: () => [sysAudioTrack],
    getTracks: () => [sysAudioTrack],
    removeTrack,
  };
  const destStream = { getTracks: () => [{ stop: () => {} }] };
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousRecorder = globalThis.MediaRecorder;
  const previousAudioCtx = (globalThis as any).window?.AudioContext;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const fakeCtx = class {
    state = 'running';
    resume = async () => {};
    close = closeCtx;
    createMediaStreamDestination = () => ({ stream: destStream });
    createMediaStreamSource = () => ({ connect: () => ({ connect: () => {}, gain: { value: 1 }, disconnect: () => {} }), disconnect: () => {} });
    createGain = () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} });
  };

  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: fakeCtx, dispatchEvent: () => true } });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => micStream,
        getDisplayMedia: async () => displayStream,
      },
    },
  });
  globalThis.MediaRecorder = class {
    constructor(public stream: unknown, public options: unknown) {}
  } as any;

  try {
    const handle = await createVoiceNoteRecorder({ includeSystemAudio: true });
    assert.equal(handle.includesSystemAudio, true);
    assert.equal(sysVideoStop.mock.callCount(), 1, 'Unused screen video track must stop immediately');
    assert.equal(removeTrack.mock.callCount(), 1);
    handle.cleanup();
    assert.equal(micStop.mock.callCount(), 1);
    assert.equal(sysAudioStop.mock.callCount(), 1);
    assert.equal(closeCtx.mock.callCount(), 1);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (previousRecorder) globalThis.MediaRecorder = previousRecorder;
    else Reflect.deleteProperty(globalThis, 'MediaRecorder');
    if (previousAudioCtx && (globalThis as any).window) (globalThis as any).window.AudioContext = previousAudioCtx;
  }
});
