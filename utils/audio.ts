/**
 * Audio utilities for AI Voice Notes (gemini-3.1-flash-tts-preview)
 */

export interface MicrophoneRecorderOptions {
  deviceId?: string;
  avoidBluetoothSco?: boolean;
}

export type VoiceCaptureRoute = 'default' | 'built-in' | 'bluetooth';

export interface VoiceNoteRecorderHandle {
  recorder: MediaRecorder;
  cleanup: () => void;
  includesSystemAudio: boolean;
  systemAudioTrack?: MediaStreamTrack;
  captureRoute?: VoiceCaptureRoute;
  usedPhoneMicToAvoidBluetooth?: boolean;
}

const BLUETOOTH_AUDIO_LABEL_PATTERN = /\b(bluetooth|bt|hfp|sco|hands-?free|headset|earbuds?|buds|airpods|wireless|tws)\b/i;
const PRIMARY_BUILTIN_MIC_LABEL_PATTERN = /\b(speakerphone|built-?in|internal|phone\s*mic|bottom|main|handset|back\s*mic|front\s*mic)\b/i;
const SECONDARY_BUILTIN_MIC_LABEL_PATTERN = /\b(microphone|mic|android)\b/i;
const EXTERNAL_NON_BT_LABEL_PATTERN = /\b(usb|wired|headphone|external|line\s*in|hdmi|cable|earpiece)\b/i;

export function isBluetoothAudioLabel(label?: string | null): boolean {
  if (!label) return false;
  return BLUETOOTH_AUDIO_LABEL_PATTERN.test(label);
}

export function isBuiltInPhoneMicDevice(device: Pick<MediaDeviceInfo, 'deviceId' | 'label'>): boolean {
  const label = (device.label || '').trim();
  if (!label) return false;
  if (device.deviceId === 'default' || device.deviceId === 'communications') return false;
  if (isBluetoothAudioLabel(label)) return false;
  if (EXTERNAL_NON_BT_LABEL_PATTERN.test(label)) return false;
  return true;
}

export function findPreferredBuiltInMic(devices: Array<Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'>>): Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'> | undefined {
  const inputs = devices.filter(d => d.kind === 'audioinput' && isBuiltInPhoneMicDevice(d));
  if (inputs.length === 0) return undefined;
  return (
    inputs.find(d => PRIMARY_BUILTIN_MIC_LABEL_PATTERN.test(d.label)) ||
    inputs.find(d => SECONDARY_BUILTIN_MIC_LABEL_PATTERN.test(d.label)) ||
    inputs[0]
  );
}

export function selectVoiceNoteInputDevice(
  devices: Array<Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'>>,
  options?: { preferredDeviceId?: string; avoidBluetoothSco?: boolean }
): {
  targetDeviceId?: string;
  hasBluetoothDevice: boolean;
  bluetoothRouteExpected: boolean;
  usedPhoneMicToAvoidBluetooth: boolean;
} {
  const inputs = devices.filter(d => d.kind === 'audioinput');
  const hasBluetoothDevice = inputs.some(d => isBluetoothAudioLabel(d.label));
  const preferredId = options?.preferredDeviceId && options.preferredDeviceId !== 'default'
    ? options.preferredDeviceId
    : undefined;

  if (preferredId) {
    const match = inputs.find(d => d.deviceId === preferredId);
    const bluetoothSelected = match ? isBluetoothAudioLabel(match.label) : false;
    return {
      targetDeviceId: preferredId,
      hasBluetoothDevice,
      bluetoothRouteExpected: bluetoothSelected,
      usedPhoneMicToAvoidBluetooth: false,
    };
  }

  const avoidBt = options?.avoidBluetoothSco !== false;
  if (avoidBt && hasBluetoothDevice) {
    const builtInMic = findPreferredBuiltInMic(inputs);
    if (builtInMic?.deviceId) {
      return {
        targetDeviceId: builtInMic.deviceId,
        hasBluetoothDevice: true,
        bluetoothRouteExpected: false,
        usedPhoneMicToAvoidBluetooth: true,
      };
    }
    return {
      targetDeviceId: undefined,
      hasBluetoothDevice: true,
      bluetoothRouteExpected: true,
      usedPhoneMicToAvoidBluetooth: false,
    };
  }

  return {
    targetDeviceId: undefined,
    hasBluetoothDevice,
    bluetoothRouteExpected: hasBluetoothDevice,
    usedPhoneMicToAvoidBluetooth: false,
  };
}

export function supportsSystemAudioCapture(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

export async function listAudioInputDevices(): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.enumerateDevices !== 'function') {
    return [];
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter(device => device.kind === 'audioinput');
  } catch {
    return [];
  }
}

function dispatchWindowEventSafe(name: string): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof Event !== 'function') {
    return;
  }
  try {
    window.dispatchEvent(new Event(name));
  } catch {}
}

export function pauseCompetingPlaybackForRecording(): void {
  dispatchWindowEventSafe('wassap:voice-record-start');
  if (typeof document !== 'undefined') {
    document.querySelectorAll<HTMLMediaElement>('audio,video').forEach(el => {
      try {
        if (!el.paused) el.pause();
      } catch {}
    });
  }
}

async function releaseAudioForRecording(): Promise<void> {
  pauseCompetingPlaybackForRecording();
  if (typeof window !== 'undefined') {
    const prepare = (window as any).__wassapPrepareAudioForCapture;
    if (typeof prepare === 'function') {
      try {
        await Promise.race([
          Promise.resolve(prepare()),
          new Promise<void>(resolve => setTimeout(resolve, 120)),
        ]);
      } catch {}
    }
  }
}

function buildMicAudioConstraints(deviceId?: string, options?: { bluetoothRouteActive?: boolean }): MediaTrackConstraints {
  const base: MediaTrackConstraints = options?.bluetoothRouteActive
    ? {
        // Bluetooth HFP/SCO runs natively at 8kHz/16kHz; forcing 48kHz causes HAL resampling glitches on Android.
        channelCount: { ideal: 1 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      }
    : {
        sampleRate: { ideal: 48000 },
        channelCount: { ideal: 1 },
        // Voice recordings do not need the speech processing used by two-way calls.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
  if (deviceId && deviceId !== 'default') {
    base.deviceId = { exact: deviceId };
  }
  return base;
}

interface OpenedMicStream {
  stream: MediaStream;
  route: VoiceCaptureRoute;
  usedPhoneMicToAvoidBluetooth: boolean;
}

async function requestMicWithFallback(deviceId?: string, bluetoothRouteActive = false): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: buildMicAudioConstraints(deviceId, { bluetoothRouteActive })
    });
  } catch (err) {
    // Fallback to default microphone if a previously saved deviceId was disconnected
    if (deviceId && deviceId !== 'default') {
      return await navigator.mediaDevices.getUserMedia({
        audio: buildMicAudioConstraints(undefined, { bluetoothRouteActive })
      });
    }
    throw err;
  }
}

async function openMicrophoneStreamWithDetails(options?: MicrophoneRecorderOptions): Promise<OpenedMicStream> {
  const devices = await listAudioInputDevices();
  const selection = selectVoiceNoteInputDevice(devices, {
    preferredDeviceId: options?.deviceId,
    avoidBluetoothSco: options?.avoidBluetoothSco,
  });

  const stream = await requestMicWithFallback(selection.targetDeviceId, selection.bluetoothRouteExpected);
  const track = stream.getAudioTracks?.()[0];
  const trackLabel = track?.label || '';

  // If permission was just granted for the first time (labels were previously empty) and Android auto-routed
  // onto a Bluetooth headset while a built-in phone mic is actually available, release SCO cleanly and switch.
  if (
    !options?.deviceId &&
    options?.avoidBluetoothSco !== false &&
    !selection.usedPhoneMicToAvoidBluetooth &&
    isBluetoothAudioLabel(trackLabel)
  ) {
    const freshDevices = await listAudioInputDevices();
    const builtInMic = findPreferredBuiltInMic(freshDevices);
    if (builtInMic?.deviceId) {
      try {
        stream.getTracks().forEach(t => t.stop());
      } catch {}
      await new Promise<void>(resolve => setTimeout(resolve, 220));
      const phoneStream = await requestMicWithFallback(builtInMic.deviceId, false);
      return {
        stream: phoneStream,
        route: 'built-in',
        usedPhoneMicToAvoidBluetooth: true,
      };
    }
  }

  const actualIsBluetooth = isBluetoothAudioLabel(trackLabel) || selection.bluetoothRouteExpected;
  return {
    stream,
    route: selection.usedPhoneMicToAvoidBluetooth
      ? 'built-in'
      : actualIsBluetooth
        ? 'bluetooth'
        : 'default',
    usedPhoneMicToAvoidBluetooth: selection.usedPhoneMicToAvoidBluetooth,
  };
}

function createMediaRecorderForRoute(stream: MediaStream, route: VoiceCaptureRoute): MediaRecorder {
  if (route === 'bluetooth') {
    const supportedMime =
      typeof MediaRecorder.isTypeSupported === 'function'
        ? (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : undefined)
        : undefined;
    try {
      return new MediaRecorder(stream, {
        ...(supportedMime ? { mimeType: supportedMime } : {}),
        audioBitsPerSecond: 64000,
      });
    } catch {
      return new MediaRecorder(stream);
    }
  }
  return new MediaRecorder(stream, { audioBitsPerSecond: 192000 });
}

export async function createMicrophoneRecorder(options?: MicrophoneRecorderOptions): Promise<MediaRecorder> {
  const opened = await openMicrophoneStreamWithDetails(options);
  try {
    return createMediaRecorderForRoute(opened.stream, opened.route);
  } catch (error) {
    opened.stream.getTracks().forEach(track => track.stop());
    throw error;
  }
}

export async function createVoiceNoteRecorder(options?: {
  deviceId?: string;
  includeSystemAudio?: boolean;
  avoidBluetoothSco?: boolean;
}): Promise<VoiceNoteRecorderHandle> {
  await releaseAudioForRecording();

  if (!options?.includeSystemAudio) {
    const opened = await openMicrophoneStreamWithDetails({
      deviceId: options?.deviceId,
      avoidBluetoothSco: options?.avoidBluetoothSco,
    });
    let recorder: MediaRecorder;
    try {
      recorder = createMediaRecorderForRoute(opened.stream, opened.route);
    } catch (error) {
      opened.stream.getTracks().forEach(track => track.stop());
      dispatchWindowEventSafe('wassap:voice-record-end');
      throw error;
    }

    let cleaned = false;
    return {
      recorder,
      includesSystemAudio: false,
      captureRoute: opened.route,
      usedPhoneMicToAvoidBluetooth: opened.usedPhoneMicToAvoidBluetooth,
      cleanup: () => {
        if (cleaned) return;
        cleaned = true;
        try {
          opened.stream.getTracks().forEach(track => track.stop());
        } catch {}
        try {
          if (typeof navigator !== 'undefined') {
            (navigator.mediaSession as any)?.setMicrophoneActive?.(false);
          }
        } catch {}
        dispatchWindowEventSafe('wassap:voice-record-end');
      }
    };
  }

  if (!supportsSystemAudioCapture()) {
    dispatchWindowEventSafe('wassap:voice-record-end');
    throw new Error('System audio capture is not supported in this browser. Turn off System Audio or use a desktop Chromium browser.');
  }

  let displayStream: MediaStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      } as any,
      systemAudio: 'include',
      suppressLocalAudioPlayback: false
    } as any);
  } catch (err) {
    dispatchWindowEventSafe('wassap:voice-record-end');
    throw err;
  }

  // We only capture audio; stop the screen video track right away so no video frames are processed.
  displayStream.getVideoTracks().forEach(track => {
    try {
      track.stop();
      displayStream.removeTrack(track);
    } catch {}
  });

  const systemAudioTrack = displayStream.getAudioTracks()[0];
  if (!systemAudioTrack) {
    displayStream.getTracks().forEach(track => track.stop());
    dispatchWindowEventSafe('wassap:voice-record-end');
    throw new Error('No system or tab audio was shared. Check "Share audio" in the browser picker and try again.');
  }

  let openedMic: OpenedMicStream;
  try {
    openedMic = await openMicrophoneStreamWithDetails({
      deviceId: options?.deviceId,
      avoidBluetoothSco: options?.avoidBluetoothSco,
    });
  } catch (err) {
    displayStream.getTracks().forEach(track => track.stop());
    dispatchWindowEventSafe('wassap:voice-record-end');
    throw err;
  }
  const micStream = openedMic.stream;

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const mixerCtx: AudioContext = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
  if (mixerCtx.state === 'suspended') {
    await mixerCtx.resume().catch(() => {});
  }

  const destination = mixerCtx.createMediaStreamDestination();
  const micSource = mixerCtx.createMediaStreamSource(micStream);
  const micGain = mixerCtx.createGain();
  micGain.gain.value = 1.0;
  micSource.connect(micGain).connect(destination);

  const sysSource = mixerCtx.createMediaStreamSource(displayStream);
  const sysGain = mixerCtx.createGain();
  sysGain.gain.value = 0.9;
  sysSource.connect(sysGain).connect(destination);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { micSource.disconnect(); } catch {}
    try { sysSource.disconnect(); } catch {}
    try { micGain.disconnect(); } catch {}
    try { sysGain.disconnect(); } catch {}
    try { micStream.getTracks().forEach(track => track.stop()); } catch {}
    try { displayStream.getTracks().forEach(track => track.stop()); } catch {}
    try { destination.stream.getTracks().forEach(track => track.stop()); } catch {}
    try { void mixerCtx.close(); } catch {}
    try {
      if (typeof navigator !== 'undefined') {
        (navigator.mediaSession as any)?.setMicrophoneActive?.(false);
      }
    } catch {}
    dispatchWindowEventSafe('wassap:voice-record-end');
  };

  try {
    const mixedRecorder = createMediaRecorderForRoute(destination.stream, openedMic.route);
    return {
      recorder: mixedRecorder,
      includesSystemAudio: true,
      systemAudioTrack,
      captureRoute: openedMic.route,
      usedPhoneMicToAvoidBluetooth: openedMic.usedPhoneMicToAvoidBluetooth,
      cleanup
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Strips all emoji characters, variation selectors, and pictographs from voice transcripts and speech inputs.
 */
export function stripEmojis(text: string): string {
  if (!text) return '';
  return text
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D\u20E3]/gu, '')
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/gu, '')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Strips bracketed emotional cues, vocal tags, and emojis from persona responses so visible text previews
 * and voice note transcripts read naturally and cleanly in the UI without emojis or leaked stage directions.
 */
export function cleanSpokenTranscript(text: string): string {
  if (!text) return '';
  const withoutCues = text
    // Replace bracketed/asterisked/parenthesized audio, emotional, and delivery cues
    .replace(/[\[\*(](?:scoffs?|scoffing|whispers?|whispering|sighs?|sighing|laughs?|laughing|chuckles?|chuckling|giggles?|giggling|gasps?|gasping|excited(?:ly)?|pauses?|pause|crying|groans?|groaning|yells?|yelling|shouts?|shouting|snickers?|snickering|clears?\s+throat|throat-clearing|smiling|smirks?|smirking|sarcastically|grunts?|grunting|snorts?|snorting|yawns?|yawning|coughs?|coughing|pants?|panting|screams?|screaming|sobs?|sobbing|wheezes?|wheezing|softly|loudly|cheerfully|angrily|nervously|hesitantly|teasing|playfully)[^\]\*\)]*[\]\*)]/gi, '')
    // Clean inline vocal tags like <laugh>, <sigh>, <gasp>, <whisper>, </whisper>, <snort>, <yawn>, <cough>, etc.
    .replace(/<(?:\/?[a-zA-Z_-]+)[^>]*>/gi, '')
    // Clean any lingering generic short bracket cues like [sarcastic] or [soft chuckle] that might leak into transcript
    .replace(/\[[a-zA-Z\s_-]{2,30}\]/g, '');

  return stripEmojis(withoutCues);
}

/**
 * Converts bracketed emotional expressions (e.g., [laughs], [sighs], [scoffs], [whispers], [pause])
 * into official Google Gemini 3.8 TTS inline vocal tags:
 * (<laugh>, <laughter>, <chuckle>, <sigh>, <gasp>, <cough>, <groan>, <whispers>, <short pause>, <long pause>, etc.)
 * Also strips unpronounceable bracket directions and all emojis so the TTS voice engine never speaks them verbatim.
 */
export function convertToGeminiVocalTags(text: string): string {
  if (!text) return '';
  const converted = text
    .replace(/[\[\*(](?:laughs?|laughing|cackles?)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<laugh>')
    .replace(/[\[\*(](?:chuckles?|chuckling)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<chuckle>')
    .replace(/[\[\*(](?:giggles?|giggling|snickers?|snickering)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<chuckle>')
    .replace(/[\[\*(](?:sighs?|sighing|scoffs?|scoffing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<sigh>')
    .replace(/[\[\*(](?:gasps?|gasping)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<gasp>')
    .replace(/[\[\*(](?:coughs?|coughing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<cough>')
    .replace(/[\[\*(](?:groans?|groaning|grunts?|grunting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<groan>')
    .replace(/[\[\*(](?:clears?\s+throat|throat-clearing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<throat-clearing>')
    .replace(/[\[\*(](?:yawns?|yawning)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<yawn>')
    .replace(/[\[\*(](?:snorts?|snorting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<snort>')
    .replace(/[\[\*(](?:pants?|panting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<pant>')
    .replace(/[\[\*(](?:whispers?|whispering|softly)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<whispers>')
    .replace(/[\[\*(](?:short\s+pause|brief\s+pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<short pause>')
    .replace(/[\[\*(](?:long\s+pause|awkward\s+pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<long pause>')
    .replace(/[\[\*(](?:pauses?|pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<short pause>')
    .replace(/[\[\*(](?:sobs?|sobbing|crying)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<sob>')
    .replace(/[\[\*(](?:cheers?|cheering)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<cheer>')
    .replace(/[\[\*(](?:phew|relieved)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<phew>')
    // Normalize any legacy <whisper> to official <whispers>
    .replace(/<whisper>/gi, '<whispers>')
    // Strip any remaining bracketed or asterisked acting cues that are not pronounceable vocal bursts
    .replace(/\[[a-zA-Z\s_-]{2,30}\]/g, '')
    .replace(/\*[a-zA-Z\s_-]{2,30}\*/g, '');

  return stripEmojis(converted);
}

/**
 * Formats time in seconds into m:ss format (e.g., 0:14 or 1:05).
 */
export function formatAudioDuration(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Generates an array of normalized bar heights (0.15 to 1.0) for the audio waveform visualization.
 * Uses a deterministic hash of the seed string so bars remain consistent for a given audio message.
 */
export function generateWaveformBars(seed: string | number, count = 36): number[] {
  const str = String(seed || 'wassap-voice');
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }

  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random number between 0.15 and 0.95
    const x = Math.sin(hash + i * 1.618) * 10000;
    const rand = x - Math.floor(x);
    // Add natural speech cadence (peaks and valleys)
    const cadence = 0.3 + 0.6 * Math.abs(Math.sin((i / count) * Math.PI * 3 + (hash % 10)));
    const height = Math.min(Math.max(0.18, (rand * 0.5 + cadence * 0.5)), 0.95);
    bars.push(parseFloat(height.toFixed(2)));
  }
  return bars;
}

/**
 * Converts raw 16-bit linear PCM base64 data to a WAV data URL with a standard 44-byte RIFF/WAVE header.
 * This allows raw PCM returned by Gemini TTS preview models to be natively decoded and played by HTML5 Audio elements.
 */
export function pcmBase64ToWavDataUrl(
  pcmBase64: string,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): string {
  // If it's already a full data URI or WAV/MP3, return directly
  if (pcmBase64.startsWith('data:audio/')) {
    return pcmBase64;
  }

  // Gemini 3.8 returns a native 24kHz WAV with a 44-byte RIFF header (base64 begins with 'UklGR')
  if (pcmBase64.startsWith('UklGR')) {
    return `data:audio/wav;base64,${pcmBase64}`;
  }

  // If environment has Buffer (Node.js / server-side)
  if (typeof Buffer !== 'undefined') {
    try {
      const pcmBuffer = Buffer.from(pcmBase64, 'base64');
      const dataSize = pcmBuffer.length;
      const header = Buffer.alloc(44);

      header.write('RIFF', 0);
      header.writeUInt32LE(36 + dataSize, 4);
      header.write('WAVE', 8);
      header.write('fmt ', 12);
      header.writeUInt32LE(16, 16); // Subchunk1Size
      header.writeUInt16LE(1, 20);  // AudioFormat (1 = PCM)
      header.writeUInt16LE(numChannels, 22);
      header.writeUInt32LE(sampleRate, 24);
      header.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28); // ByteRate
      header.writeUInt16LE(numChannels * (bitsPerSample / 8), 32); // BlockAlign
      header.writeUInt16LE(bitsPerSample, 34);
      header.write('data', 36);
      header.writeUInt32LE(dataSize, 40);

      const wavBuffer = Buffer.concat([header, pcmBuffer]);
      return `data:audio/wav;base64,${wavBuffer.toString('base64')}`;
    } catch (err) {
      console.warn('Server PCM conversion fallback:', err);
    }
  }

  // Browser-compatible base64 to WAV converter
  try {
    const binaryString = typeof atob === 'function' ? atob(pcmBase64) : '';
    const pcmLength = binaryString.length;
    const buffer = new ArrayBuffer(44 + pcmLength);
    const view = new DataView(buffer);

    // RIFF identifier
    view.setUint8(0, 0x52); // R
    view.setUint8(1, 0x49); // I
    view.setUint8(2, 0x46); // F
    view.setUint8(3, 0x46); // F
    view.setUint32(4, 36 + pcmLength, true); // file length - 8
    // WAVE identifier
    view.setUint8(8, 0x57);  // W
    view.setUint8(9, 0x41);  // A
    view.setUint8(10, 0x56); // V
    view.setUint8(11, 0x45); // E
    // fmt subchunk
    view.setUint8(12, 0x66); // f
    view.setUint8(13, 0x6d); // m
    view.setUint8(14, 0x74); // t
    view.setUint8(15, 0x20); // ' '
    view.setUint32(16, 16, true); // Subchunk1Size
    view.setUint16(20, 1, true);  // AudioFormat (1 = PCM)
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
    view.setUint16(32, numChannels * (bitsPerSample / 8), true);
    view.setUint16(34, bitsPerSample, true);
    // data subchunk
    view.setUint8(36, 0x64); // d
    view.setUint8(37, 0x61); // a
    view.setUint8(38, 0x74); // t
    view.setUint8(39, 0x61); // a
    view.setUint32(40, pcmLength, true);

    const uint8 = new Uint8Array(buffer);
    for (let i = 0; i < pcmLength; i++) {
      uint8[44 + i] = binaryString.charCodeAt(i);
    }

    let binary = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }

    return `data:audio/wav;base64,${btoa(binary)}`;
  } catch (e) {
    console.error('Failed to convert PCM to WAV data URL:', e);
    return `data:audio/wav;base64,${pcmBase64}`;
  }
}
