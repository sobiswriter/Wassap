import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { createMicrophoneRecorder, createVoiceNoteRecorder, findPreferredBuiltInMic, isBluetoothAudioLabel, selectVoiceNoteInputDevice } from '../utils/audio';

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

test('selectVoiceNoteInputDevice automatically picks phone mic when Bluetooth headset is connected unless disabled', () => {
  const devices = [
    { deviceId: 'default', kind: 'audioinput' as const, label: 'Default - Bluetooth headset' },
    { deviceId: 'bt-1', kind: 'audioinput' as const, label: 'Bluetooth headset (Earbuds)' },
    { deviceId: 'spk-1', kind: 'audioinput' as const, label: 'Speakerphone' },
  ];
  assert.equal(isBluetoothAudioLabel('Bluetooth headset (Earbuds)'), true);
  assert.equal(isBluetoothAudioLabel('Speakerphone'), false);
  assert.equal(findPreferredBuiltInMic(devices)?.deviceId, 'spk-1');

  const auto = selectVoiceNoteInputDevice(devices, {});
  assert.equal(auto.targetDeviceId, 'spk-1');
  assert.equal(auto.usedPhoneMicToAvoidBluetooth, true);
  assert.equal(auto.bluetoothRouteExpected, false);

  const allowBt = selectVoiceNoteInputDevice(devices, { avoidBluetoothSco: false });
  assert.equal(allowBt.targetDeviceId, undefined);
  assert.equal(allowBt.usedPhoneMicToAvoidBluetooth, false);
  assert.equal(allowBt.bluetoothRouteExpected, true);

  const explicitBt = selectVoiceNoteInputDevice(devices, { preferredDeviceId: 'bt-1' });
  assert.equal(explicitBt.targetDeviceId, 'bt-1');
  assert.equal(explicitBt.bluetoothRouteExpected, true);
});

test('createVoiceNoteRecorder uses Bluetooth-safe constraints/bitrate when Bluetooth headset is active and switches to Speakerphone post-permission', async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousRecorder = globalThis.MediaRecorder;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const events: string[] = [];
  const micActiveCalls: boolean[] = [];
  let enumerateStep = 0;
  const capturedCalls: MediaStreamConstraints[] = [];
  const recorderOptionsList: unknown[] = [];
  const btStop = mock.fn();
  const phoneStop = mock.fn();

  globalThis.MediaRecorder = class {
    constructor(public stream: unknown, public options: unknown) {
      recorderOptionsList.push(options);
    }
  } as any;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      dispatchEvent: (ev: Event) => {
        events.push(ev.type);
        return true;
      },
    },
  });

  // Scenario A: first-ever recording where labels unlock only after initial getUserMedia -> immediately stops BT SCO and switches to Speakerphone
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaSession: {
        setMicrophoneActive: (active: boolean) => micActiveCalls.push(active),
      },
      mediaDevices: {
        enumerateDevices: async () => {
          enumerateStep++;
          if (enumerateStep === 1) {
            return [{ deviceId: 'default', kind: 'audioinput', label: '' }];
          }
          return [
            { deviceId: 'bt-1', kind: 'audioinput', label: 'Bluetooth headset' },
            { deviceId: 'spk-1', kind: 'audioinput', label: 'Speakerphone' },
          ];
        },
        getUserMedia: async (constraints: MediaStreamConstraints) => {
          capturedCalls.push(constraints);
          const audio = constraints.audio as MediaTrackConstraints;
          if ((audio.deviceId as any)?.exact === 'spk-1') {
            const track = { label: 'Speakerphone', stop: phoneStop };
            return { getTracks: () => [track], getAudioTracks: () => [track] };
          }
          const track = { label: 'Bluetooth headset', stop: btStop };
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    },
  });

  try {
    const handle = await createVoiceNoteRecorder({});
    assert.equal(handle.usedPhoneMicToAvoidBluetooth, true);
    assert.equal(handle.captureRoute, 'built-in');
    assert.equal(btStop.mock.callCount(), 1, 'Accidental initial BT SCO track must stop before opening phone mic');
    assert.equal((capturedCalls[1].audio as MediaTrackConstraints).sampleRate && ((capturedCalls[1].audio as MediaTrackConstraints).sampleRate as any).ideal, 48000);
    assert.deepEqual(recorderOptionsList[0], { audioBitsPerSecond: 192000 });
    handle.cleanup();
    assert.equal(phoneStop.mock.callCount(), 1);
    assert.deepEqual(micActiveCalls, [false]);
    assert.equal(events.includes('wassap:voice-record-start'), true);
    assert.equal(events.includes('wassap:voice-record-end'), true);

    // Scenario B: Bluetooth only (no separate built-in phone mic) -> omits 48kHz constraint and caps BT encoder bitrate
    capturedCalls.length = 0;
    recorderOptionsList.length = 0;
    (globalThis.navigator.mediaDevices as any).enumerateDevices = async () => [
      { deviceId: 'bt-only', kind: 'audioinput', label: 'Bluetooth earbuds HFP' },
    ];
    const btOnly = await createVoiceNoteRecorder({});
    assert.equal(btOnly.captureRoute, 'bluetooth');
    assert.equal((capturedCalls[0].audio as MediaTrackConstraints).sampleRate, undefined);
    assert.deepEqual(recorderOptionsList[0], { audioBitsPerSecond: 64000 });
    btOnly.cleanup();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (previousRecorder) globalThis.MediaRecorder = previousRecorder;
    else Reflect.deleteProperty(globalThis, 'MediaRecorder');
  }
});
