export type CameraGridMode = 'off' | 'thirds' | 'golden' | 'crosshair';
export type CameraAspectId = 'full' | '3:4' | '4:5' | '1:1' | '9:16' | '16:9';
export type CameraLookId = 'natural' | 'warm-home' | 'golden' | 'film-35mm' | 'moody' | 'bw';
export type CameraTimerSec = 0 | 3 | 5 | 10;
export type VoiceCueMode = 'speech' | 'clap';

export interface CameraPrefs {
  preferNativeCamera: boolean;
  gridMode: CameraGridMode;
  aspectRatio: CameraAspectId;
  lookId: CameraLookId;
  mirrorSelfie: boolean;
  soundCues: boolean;
  voiceCueMode: VoiceCueMode;
}

export const CAMERA_PREFS_STORAGE_KEY = 'wassap_camera_prefs';

export const DEFAULT_CAMERA_PREFS: CameraPrefs = {
  preferNativeCamera: false,
  gridMode: 'thirds',
  aspectRatio: 'full',
  lookId: 'natural',
  mirrorSelfie: true,
  soundCues: true,
  voiceCueMode: 'speech',
};

export const CAMERA_GRID_ORDER: CameraGridMode[] = ['off', 'thirds', 'golden', 'crosshair'];
export const CAMERA_GRID_LABELS: Record<CameraGridMode, string> = {
  off: 'Grid Off',
  thirds: '3×3 Thirds',
  golden: 'Golden φ',
  crosshair: 'Crosshair',
};

export const CAMERA_TIMER_ORDER: CameraTimerSec[] = [0, 3, 5, 10];

export const CAMERA_ASPECTS: Array<{ id: CameraAspectId; label: string; ratio: number | null }> = [
  { id: 'full', label: 'Full', ratio: null },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

export const CAMERA_LOOKS: Array<{ id: CameraLookId; label: string; cssFilter: string; swatch: string }> = [
  { id: 'natural', label: 'Natural', cssFilter: 'none', swatch: 'linear-gradient(135deg,#cbd5e1,#64748b)' },
  { id: 'warm-home', label: 'Warm', cssFilter: 'brightness(1.03) contrast(1.02) saturate(1.1) sepia(0.14)', swatch: 'linear-gradient(135deg,#fde68a,#b45309)' },
  { id: 'golden', label: 'Golden', cssFilter: 'brightness(1.05) contrast(1.05) saturate(1.22) sepia(0.22)', swatch: 'linear-gradient(135deg,#fdba74,#ea580c)' },
  { id: 'film-35mm', label: 'Film', cssFilter: 'contrast(0.95) brightness(1.03) saturate(0.88) sepia(0.16)', swatch: 'linear-gradient(135deg,#d6d3d1,#57534e)' },
  { id: 'moody', label: 'Moody', cssFilter: 'brightness(0.93) contrast(1.16) saturate(0.82)', swatch: 'linear-gradient(135deg,#475569,#0f172a)' },
  { id: 'bw', label: 'B&W', cssFilter: 'grayscale(1) contrast(1.12) brightness(1.02)', swatch: 'linear-gradient(135deg,#f8fafc,#111827)' },
];

export const VOICE_SHUTTER_WORDS = [
  'cheese',
  'capture',
  'shoot',
  'snap',
  'click',
  'photo',
  'take it',
  'take photo',
  'smile',
  'picture',
];

const VOICE_SHUTTER_PATTERN = /\b(cheese|capture|shoot|snap|click|photo|take\s+it|take\s+(?:a\s+)?photo|smile|picture)\b/i;

export function matchesVoiceShutterCue(transcript: string): boolean {
  const cleaned = String(transcript || '').trim();
  if (!cleaned) return false;
  return VOICE_SHUTTER_PATTERN.test(cleaned);
}

export function getCameraLookFilter(lookId: CameraLookId): string {
  return CAMERA_LOOKS.find((l) => l.id === lookId)?.cssFilter || 'none';
}

export function getCameraAspectRatio(aspectId: CameraAspectId): number | null {
  return CAMERA_ASPECTS.find((a) => a.id === aspectId)?.ratio ?? null;
}

export function cycleValue<T>(list: readonly T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes source rectangle for centered crop + digital zoom inside a raw video frame.
 */
export function computeCenteredCropRect(
  sourceW: number,
  sourceH: number,
  targetAspectRatio: number | null,
  digitalZoom = 1
): CropRect {
  const safeW = Math.max(1, sourceW);
  const safeH = Math.max(1, sourceH);
  const zoom = Math.max(1, Math.min(4, Number.isFinite(digitalZoom) ? digitalZoom : 1));

  let cropW = safeW;
  let cropH = safeH;
  if (targetAspectRatio && targetAspectRatio > 0) {
    const srcRatio = safeW / safeH;
    if (srcRatio > targetAspectRatio) {
      cropW = safeH * targetAspectRatio;
      cropH = safeH;
    } else {
      cropW = safeW;
      cropH = safeW / targetAspectRatio;
    }
  }

  const zoomedW = Math.max(1, cropW / zoom);
  const zoomedH = Math.max(1, cropH / zoom);
  return {
    sx: Math.max(0, (safeW - zoomedW) / 2),
    sy: Math.max(0, (safeH - zoomedH) / 2),
    sw: zoomedW,
    sh: zoomedH,
  };
}

export function loadCameraPrefs(): CameraPrefs {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_CAMERA_PREFS };
  try {
    const raw = localStorage.getItem(CAMERA_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAMERA_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_CAMERA_PREFS };
    return {
      preferNativeCamera: Boolean(parsed.preferNativeCamera),
      gridMode: CAMERA_GRID_ORDER.includes(parsed.gridMode) ? parsed.gridMode : DEFAULT_CAMERA_PREFS.gridMode,
      aspectRatio: CAMERA_ASPECTS.some((a) => a.id === parsed.aspectRatio) ? parsed.aspectRatio : DEFAULT_CAMERA_PREFS.aspectRatio,
      lookId: CAMERA_LOOKS.some((l) => l.id === parsed.lookId) ? parsed.lookId : DEFAULT_CAMERA_PREFS.lookId,
      mirrorSelfie: typeof parsed.mirrorSelfie === 'boolean' ? parsed.mirrorSelfie : DEFAULT_CAMERA_PREFS.mirrorSelfie,
      soundCues: typeof parsed.soundCues === 'boolean' ? parsed.soundCues : DEFAULT_CAMERA_PREFS.soundCues,
      voiceCueMode: parsed.voiceCueMode === 'clap' ? 'clap' : 'speech',
    };
  } catch {
    return { ...DEFAULT_CAMERA_PREFS };
  }
}

export function saveCameraPrefs(patch: Partial<CameraPrefs>): CameraPrefs {
  const next: CameraPrefs = { ...loadCameraPrefs(), ...patch };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CAMERA_PREFS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
  return next;
}

export function dataUrlToFile(dataUrl: string, filename = `camera_${Date.now()}.jpg`): File {
  const comma = dataUrl.indexOf(',');
  const header = comma >= 0 ? dataUrl.slice(0, comma) : '';
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], filename, { type: mimeType });
}

const HARDWARE_SHUTTER_KEYS = new Set([
  'AudioVolumeUp',
  'AudioVolumeDown',
  'VolumeUp',
  'VolumeDown',
  'Camera',
]);

// Covers standard browsers (174/175) and Android WebView key codes (24=VolUp, 25=VolDown, 27=Camera).
const HARDWARE_SHUTTER_KEY_CODES = new Set([24, 25, 27, 174, 175]);

export function isHardwareShutterKey(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'keyCode'>
): boolean {
  if (HARDWARE_SHUTTER_KEYS.has(event.key) || HARDWARE_SHUTTER_KEYS.has(event.code)) {
    return true;
  }
  return typeof event.keyCode === 'number' && HARDWARE_SHUTTER_KEY_CODES.has(event.keyCode);
}

export const CAMERA_SHORTCUT_LIST: Array<{ keys: string; action: string }> = [
  { keys: 'Space / Enter', action: 'Take photo' },
  { keys: 'Volume Up / Down', action: 'Shutter (where OS allows)' },
  { keys: 'V', action: 'Toggle voice / clap shutter' },
  { keys: 'F / Double-tap', action: 'Flip front & rear camera' },
  { keys: 'T', action: 'Cycle timer (Off / 3 / 5 / 10s)' },
  { keys: 'G', action: 'Cycle grid overlay' },
  { keys: 'A', action: 'Cycle aspect ratio' },
  { keys: 'L', action: 'Cycle film look' },
  { keys: 'M', action: 'Toggle mirror selfie' },
  { keys: 'D', action: 'Open device Phone Camera' },
  { keys: 'Pinch', action: 'Zoom smoothly' },
  { keys: 'Esc', action: 'Close camera' },
];
