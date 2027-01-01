import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../utils/backStack';
import {
  Camera,
  Check,
  FlipHorizontal2,
  Grid3x3,
  Keyboard,
  Layers,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  SendHorizontal,
  Smartphone,
  Timer,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZapOff,
  SlidersHorizontal,
} from 'lucide-react';
import type { FileAttachment } from '../types';
import { compressImage } from '../utils/imageCompressor';
import {
  CAMERA_ASPECTS,
  CAMERA_GRID_LABELS,
  CAMERA_GRID_ORDER,
  CAMERA_LOOKS,
  CAMERA_SHORTCUT_LIST,
  CAMERA_TIMER_ORDER,
  computeCenteredCropRect,
  cycleValue,
  dataUrlToFile,
  getCameraAspectRatio,
  getCameraLookFilter,
  isHardwareShutterKey,
  loadCameraPrefs,
  matchesVoiceShutterCue,
  saveCameraPrefs,
  type CameraAspectId,
  type CameraLookId,
  type CameraPrefs,
  type CameraTimerSec,
  type VoiceCueMode,
} from '../utils/curatedCamera';

export interface CameraCaptureModalProps {
  title?: string;
  chatName?: string;
  /** Optional reference photo rendered softly over the viewfinder for matching framing/angles. */
  overlayImageUrl?: string;
  /** Initial aspect override when opened for a specific slot (e.g. '1:1' for avatars). */
  defaultAspect?: CameraAspectId;
  /** Allow snapping multiple frames quickly before returning them (Studio / Curator / Trips). */
  allowMultiShot?: boolean;
  /** Chat mode callbacks (MessageInput). */
  onAttachPhoto?: (attachment: FileAttachment) => void;
  onSendPhotoNow?: (attachment: FileAttachment) => void;
  onFallbackNativeCamera?: () => void;
  /** Generic single/multi photo return callback for Studio, Curator, Diary, Our Home, and Avatars. */
  onCapture?: (dataUrl: string, file: File) => void;
  onCaptureMultiple?: (items: Array<{ dataUrl: string; file: File }>) => void;
  primaryActionLabel?: string;
  onClose: () => void;
}

interface CapturedFrame {
  id: string;
  rawUrl: string;
  url: string;
  lookId: CameraLookId;
  size: number;
}

function playSynthTone(freq: number, durationMs: number, gainPeak = 0.08) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000 + 0.02);
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, durationMs + 120);
  } catch {}
}

function playShutterClick() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const bufSize = Math.floor(ctx.sampleRate * 0.05);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.22));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0.14;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 160);
  } catch {}
}

async function applyLookToDataUrl(rawUrl: string, lookId: CameraLookId): Promise<string> {
  const filter = getCameraLookFilter(lookId);
  if (filter === 'none') return rawUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        const g = c.getContext('2d');
        if (!g) { resolve(rawUrl); return; }
        g.filter = filter;
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.86));
      } catch {
        resolve(rawUrl);
      }
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  title,
  chatName,
  overlayImageUrl,
  defaultAspect,
  allowMultiShot = false,
  onAttachPhoto,
  onSendPhotoNow,
  onFallbackNativeCamera,
  onCapture,
  onCaptureMultiple,
  primaryActionLabel,
  onClose,
}) => {
  const isChatMode = Boolean(onAttachPhoto || onSendPhotoNow);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountIdRef = useRef(0);
  const nativeInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const clapCtxRef = useRef<AudioContext | null>(null);
  const clapStreamRef = useRef<MediaStream | null>(null);
  const clapRafRef = useRef<number | null>(null);
  const lastVoiceTriggerRef = useRef(0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const lastTapRef = useRef(0);
  const countdownTimerRef = useRef<number | null>(null);

  const [prefs, setPrefs] = useState<CameraPrefs>(() => {
    const loaded = loadCameraPrefs();
    return defaultAspect ? { ...loaded, aspectRatio: defaultAspect } : loaded;
  });
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [zoom, setZoom] = useState(1);
  const [zoomMax, setZoomMax] = useState(3);
  const [hardwareZoomSupported, setHardwareZoomSupported] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [screenFlash, setScreenFlash] = useState(false);
  const [timerSec, setTimerSec] = useState<CameraTimerSec>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [ghostOn, setGhostOn] = useState(false);
  const [ghostOpacity, setGhostOpacity] = useState(0.35);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [showLooks, setShowLooks] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);
  const [flashBlink, setFlashBlink] = useState(false);
  const [tiltDeg, setTiltDeg] = useState<number | null>(null);

  // Hands-free voice/audio cue shutter (strictly opt-in — never touches mic on camera open!)
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceHint, setVoiceHint] = useState('');
  const [voiceError, setVoiceError] = useState('');

  // Captured frames & review
  const [frames, setFrames] = useState<CapturedFrame[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [activeFrameIdx, setActiveFrameIdx] = useState(0);
  const [isStarting, setIsStarting] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const activeFrame = frames[activeFrameIdx] || null;
  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const updatePrefs = useCallback((patch: Partial<CameraPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveCameraPrefs(patch);
      return next;
    });
  }, []);

  const stopVoiceCue = useCallback(() => {
    setVoiceActive(false);
    setVoiceHint('');
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
    if (clapRafRef.current !== null) {
      cancelAnimationFrame(clapRafRef.current);
      clapRafRef.current = null;
    }
    if (clapStreamRef.current) {
      clapStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      clapStreamRef.current = null;
    }
    if (clapCtxRef.current) {
      void clapCtxRef.current.close().catch(() => {});
      clapCtxRef.current = null;
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
      setCountdown(null);
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try { track.stop(); } catch {}
      });
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (targetFacing: 'environment' | 'user', deviceId?: string) => {
      const startId = ++mountIdRef.current;
      stopCameraStream();
      setIsStarting(true);
      setCameraError('');
      setZoom(1);
      setTorchSupported(false);
      setHardwareZoomSupported(false);

      if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
        setIsStarting(false);
        setCameraError('Live camera preview is unavailable here. Use Phone Camera below.');
        return;
      }

      const videoConstraint: MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { facingMode: { ideal: targetFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } };

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: deviceId ? { deviceId: { ideal: deviceId } } : { facingMode: targetFacing },
            audio: false,
          });
        }

        if (mountIdRef.current !== startId) {
          stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const track = stream.getVideoTracks()[0];
        const caps = (track as any)?.getCapabilities?.() || {};
        if (caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
          setHardwareZoomSupported(true);
          setZoomMax(Math.min(6, Math.max(2, Number(caps.zoom.max))));
        } else {
          setHardwareZoomSupported(false);
          setZoomMax(3);
        }
        setTorchSupported(Boolean(caps.torch));

        try {
          const all = await navigator.mediaDevices.enumerateDevices();
          setVideoDevices(all.filter((d) => d.kind === 'videoinput'));
        } catch {}

        setIsStarting(false);
      } catch (err: any) {
        if (mountIdRef.current !== startId) return;
        setIsStarting(false);
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? 'Camera permission denied. Allow access or use your Phone Camera below.'
            : err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError'
              ? 'No compatible live camera found. Tap Phone Camera below.'
              : err?.message || 'Could not start live camera preview.';
        setCameraError(msg);
      }
    },
    [stopCameraStream]
  );

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(1, Math.min(zoomMax, Number(nextZoom.toFixed(2))));
      setZoom(clamped);
      if (hardwareZoomSupported && streamRef.current) {
        const track = streamRef.current.getVideoTracks()[0];
        if (track) {
          void (track as any).applyConstraints?.({ advanced: [{ zoom: clamped }] }).catch(() => {});
        }
      }
    },
    [hardwareZoomSupported, zoomMax]
  );

  const toggleTorch = useCallback(async () => {
    if (!torchSupported || !streamRef.current) {
      setScreenFlash((v) => !v);
      return;
    }
    const track = streamRef.current.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await (track as any).applyConstraints?.({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      setScreenFlash((v) => !v);
    }
  }, [torchOn, torchSupported]);

  useEffect(() => {
    try { (document.activeElement as HTMLElement)?.blur?.(); } catch {}
  }, []);

  useEffect(() => {
    if (!reviewing) {
      void startCamera(facingMode, selectedDeviceId || undefined);
    }
    return () => {
      mountIdRef.current++;
      stopCameraStream();
    };
  }, [facingMode, selectedDeviceId, reviewing, startCamera, stopCameraStream]);

  useEffect(() => {
    if (reviewing || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      if (typeof e.gamma === 'number' && Number.isFinite(e.gamma)) {
        setTiltDeg(Math.max(-45, Math.min(45, e.gamma)));
      }
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [reviewing]);

  const handleCloseAll = useCallback(() => {
    stopVoiceCue();
    stopCameraStream();
    onClose();
  }, [onClose, stopCameraStream, stopVoiceCue]);

  const handleUseNativeCamera = useCallback(() => {
    stopVoiceCue();
    stopCameraStream();
    if (onFallbackNativeCamera) {
      onClose();
      onFallbackNativeCamera();
      return;
    }
    nativeInputRef.current?.click();
  }, [onClose, onFallbackNativeCamera, stopCameraStream, stopVoiceCue]);

  const handleNativeFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImage(file, 1280, 0.82);
      if (onCapture) {
        onCapture(compressed, file);
        handleCloseAll();
        return;
      }
      if (onCaptureMultiple) {
        onCaptureMultiple([{ dataUrl: compressed, file }]);
        handleCloseAll();
        return;
      }
      const attachment: FileAttachment = {
        name: file.name || `camera_${Date.now()}.jpg`,
        data: compressed,
        type: 'image',
        size: file.size || Math.round(compressed.length * 0.75),
      };
      if (onAttachPhoto) onAttachPhoto(attachment);
      else if (onSendPhotoNow) onSendPhotoNow(attachment);
      handleCloseAll();
    } catch {
      setCameraError('Could not read the captured photo.');
    }
  };

  const captureFrameNow = useCallback(async () => {
    if (isCapturing || isStarting || !streamRef.current) return;
    setIsCapturing(true);
    setVoiceError('');
    try {
      const video = videoRef.current;
      if (!video || !video.videoWidth || !video.videoHeight) {
        throw new Error('Camera frame not ready yet.');
      }

      if (screenFlash && facingMode === 'user') {
        await new Promise((r) => setTimeout(r, 120));
      }

      const digitalZoom = hardwareZoomSupported ? 1 : zoom;
      const ratio = getCameraAspectRatio(prefs.aspectRatio);
      const crop = computeCenteredCropRect(video.videoWidth, video.videoHeight, ratio, digitalZoom);

      const scale = Math.min(1, 1440 / Math.max(crop.sw, crop.sh));
      const outW = Math.max(1, Math.round(crop.sw * scale));
      const outH = Math.max(1, Math.round(crop.sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');

      const shouldMirror = facingMode === 'user' && prefs.mirrorSelfie;
      if (shouldMirror) {
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);

      const rawUrl = canvas.toDataURL('image/jpeg', 0.9);
      const filteredUrl = await applyLookToDataUrl(rawUrl, prefs.lookId);
      const compressed = await compressImage(filteredUrl, 1280, 0.82);

      setFlashBlink(true);
      window.setTimeout(() => setFlashBlink(false), 160);
      if (prefs.soundCues) playShutterClick();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(18); } catch {}
      }

      const nextFrame: CapturedFrame = {
        id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        rawUrl,
        url: compressed,
        lookId: prefs.lookId,
        size: Math.round(compressed.length * 0.75),
      };

      if (allowMultiShot) {
        setFrames((prev) => {
          const next = [...prev, nextFrame].slice(-8);
          setActiveFrameIdx(next.length - 1);
          return next;
        });
      } else {
        stopVoiceCue();
        stopCameraStream();
        setFrames([nextFrame]);
        setActiveFrameIdx(0);
        setReviewing(true);
      }
    } catch (err: any) {
      setCameraError(err?.message || 'Failed to capture photo.');
    } finally {
      setIsCapturing(false);
    }
  }, [
    allowMultiShot,
    facingMode,
    hardwareZoomSupported,
    isCapturing,
    isStarting,
    prefs.aspectRatio,
    prefs.lookId,
    prefs.mirrorSelfie,
    prefs.soundCues,
    screenFlash,
    stopCameraStream,
    stopVoiceCue,
    zoom,
  ]);

  const triggerCapture = useCallback(() => {
    if (isCapturing || isStarting || Boolean(cameraError) || reviewing) return;
    if (countdown !== null) {
      if (countdownTimerRef.current !== null) {
        window.clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdown(null);
      return;
    }
    if (timerSec <= 0) {
      void captureFrameNow();
      return;
    }
    let remaining = timerSec;
    setCountdown(remaining);
    if (prefs.soundCues) playSynthTone(620, 90, 0.06);
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countdownTimerRef.current !== null) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(null);
        if (prefs.soundCues) playSynthTone(980, 120, 0.08);
        void captureFrameNow();
      } else {
        setCountdown(remaining);
        if (prefs.soundCues) playSynthTone(620, 80, 0.05);
      }
    }, 1000);
  }, [cameraError, captureFrameNow, countdown, isCapturing, isStarting, prefs.soundCues, reviewing, timerSec]);

  const triggerCaptureRef = useRef(triggerCapture);
  triggerCaptureRef.current = triggerCapture;

  const startVoiceCue = useCallback(
    async (modeOverride?: VoiceCueMode) => {
      stopVoiceCue();
      setVoiceError('');
      const mode: VoiceCueMode = modeOverride || (speechSupported ? prefs.voiceCueMode : 'clap');

      if (mode === 'speech' && speechSupported) {
        try {
          const SpeechCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
          const rec = new SpeechCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          rec.onresult = (event: any) => {
            const latest = event.results?.[event.results.length - 1];
            const transcript = latest?.[0]?.transcript || '';
            setVoiceHint(`Heard: "${transcript.trim().slice(-24)}"`);
            if (matchesVoiceShutterCue(transcript)) {
              const now = Date.now();
              if (now - lastVoiceTriggerRef.current > 2200) {
                lastVoiceTriggerRef.current = now;
                setVoiceHint('Cue matched — snapping!');
                triggerCaptureRef.current();
              }
            }
          };
          rec.onerror = (ev: any) => {
            if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
              setVoiceError('Mic permission blocked for voice shutter.');
              stopVoiceCue();
            }
          };
          rec.onend = () => {
            if (recognitionRef.current === rec) {
              try { rec.start(); } catch { stopVoiceCue(); }
            }
          };
          recognitionRef.current = rec;
          rec.start();
          setVoiceActive(true);
          setVoiceHint('Say "cheese", "snap" or "capture"');
          return;
        } catch {}
      }

      // Clap / Finger-Snap Audio Peak detector fallback
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
          setVoiceError('Hands-free audio cue unavailable on this browser.');
          return;
        }
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        const audioCtx = new AudioCtx();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        const source = audioCtx.createMediaStreamSource(micStream);
        source.connect(analyser);
        const samples = new Uint8Array(analyser.frequencyBinCount);

        clapStreamRef.current = micStream;
        clapCtxRef.current = audioCtx;
        setVoiceActive(true);
        setVoiceHint('Clap or finger-snap to capture');

        const tick = () => {
          if (!clapCtxRef.current) return;
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (let i = 0; i < samples.length; i++) {
            const dev = Math.abs(samples[i] - 128) / 128;
            if (dev > peak) peak = dev;
          }
          if (peak > 0.42) {
            const now = Date.now();
            if (now - lastVoiceTriggerRef.current > 2000) {
              lastVoiceTriggerRef.current = now;
              setVoiceHint('Snap heard!');
              triggerCaptureRef.current();
            }
          }
          clapRafRef.current = requestAnimationFrame(tick);
        };
        clapRafRef.current = requestAnimationFrame(tick);
      } catch {
        setVoiceError('Mic access needed for clap / voice shutter.');
        stopVoiceCue();
      }
    },
    [prefs.voiceCueMode, speechSupported, stopVoiceCue]
  );

  const toggleVoiceCue = useCallback(() => {
    if (voiceActive) stopVoiceCue();
    else void startVoiceCue();
  }, [startVoiceCue, stopVoiceCue, voiceActive]);

  useEffect(() => {
    const handleHide = () => {
      if (document.visibilityState === 'hidden') {
        stopVoiceCue();
        stopCameraStream();
      }
    };
    window.addEventListener('pagehide', handleHide);
    document.addEventListener('visibilitychange', handleHide);
    return () => {
      window.removeEventListener('pagehide', handleHide);
      document.removeEventListener('visibilitychange', handleHide);
      stopVoiceCue();
      stopCameraStream();
    };
  }, [stopCameraStream, stopVoiceCue]);

  useBackHandler(true, () => {
    if (showShortcuts) {
      setShowShortcuts(false);
      return false;
    }
    if (showOptions) {
      setShowOptions(false);
      return false;
    }
    if (reviewing) {
      setReviewing(false);
      return false;
    }
    handleCloseAll();
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.defaultPrevented) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (showShortcuts) setShowShortcuts(false);
        else if (showOptions) setShowOptions(false);
        else handleCloseAll();
        return;
      }
      if (reviewing) return;

      const lower = event.key.toLowerCase();
      if (isHardwareShutterKey(event) || event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        triggerCapture();
      } else if (lower === 'f') {
        event.preventDefault();
        setSelectedDeviceId('');
        setFacingMode((p) => (p === 'environment' ? 'user' : 'environment'));
      } else if (lower === 'g') {
        event.preventDefault();
        updatePrefs({ gridMode: cycleValue(CAMERA_GRID_ORDER, prefs.gridMode) });
      } else if (lower === 't') {
        event.preventDefault();
        setTimerSec((t) => cycleValue(CAMERA_TIMER_ORDER, t));
      } else if (lower === 'a') {
        event.preventDefault();
        updatePrefs({ aspectRatio: cycleValue(CAMERA_ASPECTS.map((a) => a.id), prefs.aspectRatio) });
      } else if (lower === 'l') {
        event.preventDefault();
        updatePrefs({ lookId: cycleValue(CAMERA_LOOKS.map((l) => l.id), prefs.lookId) });
      } else if (lower === 'm') {
        event.preventDefault();
        updatePrefs({ mirrorSelfie: !prefs.mirrorSelfie });
      } else if (lower === 'v') {
        event.preventDefault();
        toggleVoiceCue();
      } else if (lower === 'd') {
        event.preventDefault();
        handleUseNativeCamera();
      } else if (event.key === '?') {
        event.preventDefault();
        setShowShortcuts((v) => !v);
      }
    };
    const onBack = (event: Event) => {
      event.preventDefault();
      if (showShortcuts) setShowShortcuts(false);
      else if (showOptions) setShowOptions(false);
      else handleCloseAll();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    window.addEventListener('wassap:back', onBack);
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      window.removeEventListener('wassap:back', onBack);
    };
  }, [
    handleCloseAll,
    handleUseNativeCamera,
    prefs.aspectRatio,
    prefs.gridMode,
    prefs.lookId,
    prefs.mirrorSelfie,
    reviewing,
    showOptions,
    showShortcuts,
    toggleVoiceCue,
    triggerCapture,
    updatePrefs,
  ]);

  const handleChangeReviewLook = async (lookId: CameraLookId) => {
    if (!activeFrame) return;
    const filtered = await applyLookToDataUrl(activeFrame.rawUrl, lookId);
    const compressed = await compressImage(filtered, 1280, 0.82);
    setFrames((prev) =>
      prev.map((f, i) =>
        i === activeFrameIdx ? { ...f, lookId, url: compressed, size: Math.round(compressed.length * 0.75) } : f
      )
    );
  };

  const handleConfirmSingle = (mode: 'attach' | 'send' | 'capture') => {
    const target = activeFrame;
    if (!target) return;
    const file = dataUrlToFile(target.url, `camera_${Date.now()}.jpg`);
    if (mode === 'capture') {
      if (allowMultiShot && frames.length > 1 && onCaptureMultiple) {
        onCaptureMultiple(
          frames.map((f, idx) => ({
            dataUrl: f.url,
            file: dataUrlToFile(f.url, `camera_${Date.now()}_${idx + 1}.jpg`),
          }))
        );
      } else if (onCapture) {
        onCapture(target.url, file);
      } else if (onCaptureMultiple) {
        onCaptureMultiple([{ dataUrl: target.url, file }]);
      }
      handleCloseAll();
      return;
    }

    const attachment: FileAttachment = {
      name: file.name,
      data: target.url,
      type: 'image',
      size: target.size,
    };
    if (mode === 'attach') onAttachPhoto?.(attachment);
    else onSendPhotoNow?.(attachment);
    handleCloseAll();
  };

  const handleViewfinderTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (reviewing) return;
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoom;
    }
  };

  const handleViewfinderTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (reviewing || e.touches.length !== 2 || !pinchStartDistRef.current) return;
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    const dist = Math.hypot(dx, dy);
    if (dist > 0) applyZoom(pinchStartZoomRef.current * (dist / pinchStartDistRef.current));
  };

  const handleViewfinderClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (reviewing || Boolean(cameraError)) return;
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      setSelectedDeviceId('');
      setFacingMode((p) => (p === 'environment' ? 'user' : 'environment'));
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;
    const rect = e.currentTarget.getBoundingClientRect();
    setFocusRing({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    window.setTimeout(() => setFocusRing(null), 650);
  };

  const aspectRatioVal = getCameraAspectRatio(prefs.aspectRatio);
  const activeLookFilter = getCameraLookFilter(prefs.lookId);
  const cssDigitalZoom = hardwareZoomSupported ? 1 : zoom;

  const modalContent = (
    <div
      data-modal="curated-camera"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Curated camera studio'}
      className="fixed inset-0 z-[5200] bg-black flex flex-col justify-between text-white select-none animate-in fade-in duration-150 overflow-hidden"
    >
      <input
        ref={nativeInputRef}
        type="file"
        accept="image/*"
        capture={facingMode === 'user' ? 'user' : 'environment'}
        className="hidden"
        onChange={(e) => void handleNativeFileChange(e)}
      />

      {screenFlash && facingMode === 'user' && !reviewing && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 border-[18px] border-white/85 shadow-[inset_0_0_80px_rgba(255,250,235,0.65)]"
        />
      )}

      {flashBlink && <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 bg-white/85" />}

      {/* Top Glass Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 pt-[max(env(safe-area-inset-top),10px)] pb-2.5 bg-gradient-to-b from-black/80 via-black/45 to-transparent z-30 shrink-0">
        <button
          type="button"
          onClick={handleCloseAll}
          aria-label="Close camera"
          title="Close (Esc)"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center active:scale-95 transition-all shrink-0 cursor-pointer"
        >
          <X size={21} />
        </button>

        {!reviewing ? (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar px-1">
            <button
              type="button"
              onClick={() => void toggleTorch()}
              aria-label="Toggle flash"
              title="Flash / Screen light"
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                torchOn || screenFlash ? 'bg-amber-400 text-[#111b21]' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              {torchOn || screenFlash ? <Zap size={17} /> : <ZapOff size={17} />}
            </button>
            <button
              type="button"
              onClick={() => setTimerSec((t) => cycleValue(CAMERA_TIMER_ORDER, t))}
              aria-label="Cycle timer"
              title="Timer (T)"
              className={`h-9 px-2.5 rounded-full flex items-center gap-1 text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                timerSec > 0 ? 'bg-amber-400 text-[#111b21]' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              <Timer size={15} />
              {timerSec > 0 ? `${timerSec}s` : ''}
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ gridMode: cycleValue(CAMERA_GRID_ORDER, prefs.gridMode) })}
              aria-label={`Grid: ${CAMERA_GRID_LABELS[prefs.gridMode]}`}
              title={`Grid: ${CAMERA_GRID_LABELS[prefs.gridMode]} (G)`}
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                prefs.gridMode !== 'off' ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-white/75'
              }`}
            >
              <Grid3x3 size={16} />
            </button>
            <button
              type="button"
              onClick={toggleVoiceCue}
              aria-label={voiceActive ? 'Stop voice shutter' : 'Start voice shutter'}
              title="Hands-free Voice / Clap Shutter (V)"
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                voiceActive
                  ? 'bg-[#21c063] text-white ring-2 ring-[#21c063]/50 animate-pulse'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              {voiceActive ? <Mic size={16} /> : <MicOff size={16} />}
            </button>
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              aria-label="Camera options"
              title="More camera settings"
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                showOptions ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              <SlidersHorizontal size={16} />
            </button>
          </div>
        ) : (
          <div className="text-center min-w-0">
            <p className="text-[13px] font-semibold truncate">{title || 'Review photo'}</p>
            {chatName && <p className="text-[10px] text-white/65 truncate">{chatName}</p>}
          </div>
        )}

        <button
          type="button"
          onClick={handleUseNativeCamera}
          aria-label="Open Phone Camera"
          title="Open device Phone Camera (D)"
          className="h-9 px-2.5 rounded-full bg-white/15 hover:bg-white/25 flex items-center gap-1.5 text-[11px] font-medium shrink-0 cursor-pointer active:scale-95 transition-all"
        >
          <Smartphone size={14} />
          <span className="hidden sm:inline">Phone</span>
        </button>
      </div>

      {/* Expandable Camera Options Popover */}
      {showOptions && !reviewing && (
        <div
          role="region"
          aria-label="Camera settings"
          className="absolute top-[64px] left-3 right-3 sm:left-auto sm:right-4 sm:w-[320px] z-40 rounded-2xl bg-[#101820]/95 backdrop-blur-md border border-white/15 p-3.5 space-y-3 shadow-2xl text-[12px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">Camera Options</span>
            <button
              type="button"
              onClick={() => setShowShortcuts((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] text-[#21c063] font-medium cursor-pointer"
            >
              <Keyboard size={13} /> Shortcuts
            </button>
          </div>

          <div>
            <span className="block text-[10px] uppercase tracking-wider text-white/55 mb-1">Aspect Ratio</span>
            <div className="grid grid-cols-6 gap-1">
              {CAMERA_ASPECTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => updatePrefs({ aspectRatio: a.id })}
                  className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                    prefs.aspectRatio === a.id ? 'bg-[#21c063] text-white' : 'bg-white/10 text-white/80 hover:bg-white/20'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => updatePrefs({ mirrorSelfie: !prefs.mirrorSelfie })}
              className="w-full flex items-center justify-between py-1 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-white/90">
                <FlipHorizontal2 size={15} /> Mirror front selfie
              </span>
              <span className={`text-[11px] font-semibold ${prefs.mirrorSelfie ? 'text-[#21c063]' : 'text-white/45'}`}>
                {prefs.mirrorSelfie ? 'ON' : 'OFF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ soundCues: !prefs.soundCues })}
              className="w-full flex items-center justify-between py-1 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-white/90">
                {prefs.soundCues ? <Volume2 size={15} /> : <VolumeX size={15} />} Shutter &amp; timer sounds
              </span>
              <span className={`text-[11px] font-semibold ${prefs.soundCues ? 'text-[#21c063]' : 'text-white/45'}`}>
                {prefs.soundCues ? 'ON' : 'OFF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => updatePrefs({ preferNativeCamera: !prefs.preferNativeCamera })}
              className="w-full flex items-center justify-between py-1 text-left cursor-pointer border-t border-white/10 pt-2"
            >
              <div className="min-w-0 pr-2">
                <div className="text-white/90 font-medium">Default to Phone Camera</div>
                <div className="text-[10px] text-white/50">Skip studio and open device camera directly</div>
              </div>
              <span
                className={`text-[10px] font-semibold shrink-0 px-2 py-0.5 rounded-full ${
                  prefs.preferNativeCamera
                    ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                    : 'bg-white/10 text-white/80'
                }`}
              >
                {prefs.preferNativeCamera ? 'Phone' : 'Studio'}
              </span>
            </button>
          </div>

          <div>
            <span className="block text-[10px] uppercase tracking-wider text-white/55 mb-1">Hands-free cue mode</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  updatePrefs({ voiceCueMode: 'speech' });
                  if (voiceActive) void startVoiceCue('speech');
                }}
                className={`py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                  prefs.voiceCueMode === 'speech' ? 'bg-[#21c063] text-white' : 'bg-white/10 text-white/80'
                }`}
              >
                Voice (&ldquo;cheese&rdquo;)
              </button>
              <button
                type="button"
                onClick={() => {
                  updatePrefs({ voiceCueMode: 'clap' });
                  if (voiceActive) void startVoiceCue('clap');
                }}
                className={`py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                  prefs.voiceCueMode === 'clap' ? 'bg-[#21c063] text-white' : 'bg-white/10 text-white/80'
                }`}
              >
                Clap / Snap
              </button>
            </div>
          </div>

          {videoDevices.length > 1 && (
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-white/55 mb-1">Camera lens</span>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#1b2730] border border-white/15 text-[11px] text-white outline-none"
              >
                <option value="">Auto ({facingMode === 'user' ? 'Front' : 'Rear'})</option>
                {videoDevices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {overlayImageUrl && (
            <div className="space-y-1.5 border-t border-white/10 pt-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-white/90">
                  <Layers size={14} /> Angle match overlay
                </span>
                <button
                  type="button"
                  onClick={() => setGhostOn((v) => !v)}
                  className={`text-[11px] font-semibold cursor-pointer ${ghostOn ? 'text-[#21c063]' : 'text-white/45'}`}
                >
                  {ghostOn ? 'ON' : 'OFF'}
                </button>
              </div>
              {ghostOn && (
                <input
                  type="range"
                  min={0.15}
                  max={0.65}
                  step={0.05}
                  value={ghostOpacity}
                  onChange={(e) => setGhostOpacity(Number(e.target.value))}
                  className="w-full accent-[#21c063]"
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* Shortcuts Cheat Sheet */}
      {showShortcuts && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Camera shortcuts"
          onClick={() => setShowShortcuts(false)}
          className="fixed inset-0 z-[5300] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[360px] rounded-2xl bg-[#101820] border border-white/15 p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-white flex items-center gap-2">
                <Keyboard size={16} className="text-[#21c063]" /> Quick Camera Shortcuts
              </h3>
              <button
                type="button"
                aria-label="Close shortcuts"
                onClick={() => setShowShortcuts(false)}
                className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="divide-y divide-white/10 text-[12px]">
              {CAMERA_SHORTCUT_LIST.map((row) => (
                <div key={row.keys} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="text-white/75">{row.action}</span>
                  <kbd className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-mono text-white shrink-0">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-white/50">
              Voice cues: say &ldquo;cheese&rdquo;, &ldquo;snap&rdquo;, &ldquo;capture&rdquo;, &ldquo;shoot&rdquo;, &ldquo;click&rdquo;, or &ldquo;photo&rdquo;. Note: mobile browsers may reserve volume keys for system audio; Bluetooth shutter remotes, supported WebViews &amp; the native app trigger capture directly.
            </p>
          </div>
        </div>
      )}

      {/* Viewfinder / Review Stage */}
      <div
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden bg-black touch-none"
        onTouchStart={handleViewfinderTouchStart}
        onTouchMove={handleViewfinderTouchMove}
        onTouchEnd={() => { pinchStartDistRef.current = null; }}
        onClick={handleViewfinderClick}
      >
        {reviewing && activeFrame ? (
          <img
            src={activeFrame.url}
            alt="Captured photo preview"
            className="max-w-full max-h-full object-contain"
          />
        ) : cameraError ? (
          <div className="max-w-sm mx-auto px-6 text-center flex flex-col items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-white/10 flex items-center justify-center text-white/80">
              <Camera size={30} />
            </div>
            <p className="text-sm text-white/85 leading-relaxed">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleUseNativeCamera}
                className="px-4 py-2.5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-sm font-medium shadow-md active:scale-95 transition-all cursor-pointer"
              >
                Open Phone Camera
              </button>
              <button
                type="button"
                onClick={() => void startCamera(facingMode, selectedDeviceId || undefined)}
                className="px-4 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium active:scale-95 transition-all cursor-pointer"
              >
                Retry Live Camera
              </button>
            </div>
          </div>
        ) : (
          <div
            className="relative flex items-center justify-center overflow-hidden bg-black w-full h-full"
            style={
              aspectRatioVal
                ? {
                    maxWidth: '100%',
                    maxHeight: '100%',
                    aspectRatio: String(aspectRatioVal),
                    width: aspectRatioVal >= 1 ? '100%' : 'auto',
                    height: aspectRatioVal >= 1 ? 'auto' : '100%',
                  }
                : undefined
            }
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                filter: activeLookFilter,
                transform: `${facingMode === 'user' && prefs.mirrorSelfie ? 'scaleX(-1) ' : ''}scale(${cssDigitalZoom})`,
              }}
              className={`w-full h-full transition-transform duration-100 ${
                aspectRatioVal ? 'object-cover' : 'object-cover md:object-contain'
              }`}
            />

            {ghostOn && overlayImageUrl && (
              <img
                src={overlayImageUrl}
                alt=""
                aria-hidden="true"
                style={{ opacity: ghostOpacity }}
                className="pointer-events-none absolute inset-0 w-full h-full object-cover"
              />
            )}

            {prefs.gridMode === 'thirds' && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
                <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
                <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
                <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
              </div>
            )}
            {prefs.gridMode === 'golden' && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute left-[38.2%] top-0 bottom-0 w-px bg-amber-300/35" />
                <div className="absolute left-[61.8%] top-0 bottom-0 w-px bg-amber-300/35" />
                <div className="absolute top-[38.2%] left-0 right-0 h-px bg-amber-300/35" />
                <div className="absolute top-[61.8%] left-0 right-0 h-px bg-amber-300/35" />
              </div>
            )}
            {prefs.gridMode === 'crosshair' && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-10 h-px bg-white/45" />
                <div className="h-10 w-px bg-white/45 -ml-[20px]" />
              </div>
            )}

            {tiltDeg !== null && Math.abs(tiltDeg) < 25 && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div
                  style={{ transform: `rotate(${-tiltDeg}deg)` }}
                  className={`w-16 h-[2px] rounded-full transition-colors ${
                    Math.abs(tiltDeg) <= 1.5 ? 'bg-[#21c063]' : 'bg-white/40'
                  }`}
                />
              </div>
            )}

            {focusRing && (
              <span
                aria-hidden="true"
                style={{ left: focusRing.x - 28, top: focusRing.y - 28 }}
                className="pointer-events-none absolute w-14 h-14 rounded-full border-2 border-amber-300 animate-ping"
              />
            )}

            {(voiceActive || voiceError) && (
              <div
                role="status"
                className={`absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full text-[11px] font-medium flex items-center gap-1.5 backdrop-blur-sm max-w-[90%] truncate ${
                  voiceError ? 'bg-red-500/80 text-white' : 'bg-[#21c063]/85 text-white'
                }`}
              >
                <Mic size={12} className="shrink-0" />
                <span className="truncate">{voiceError || voiceHint}</span>
              </div>
            )}

            {countdown !== null && (
              <div
                aria-live="assertive"
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25"
              >
                <span className="text-[96px] font-bold text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)] tabular-nums animate-pulse">
                  {countdown}
                </span>
              </div>
            )}

            {isStarting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 gap-2">
                <Camera size={28} className="text-white/80 animate-pulse" />
                <span className="text-xs text-white/75">Starting camera studio...</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),18px)] bg-gradient-to-t from-black/90 via-black/70 to-transparent z-30 shrink-0 space-y-2.5">
        {reviewing && activeFrame ? (
          <>
            {frames.length > 1 && (
              <div className="flex items-center justify-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {frames.map((f, idx) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFrameIdx(idx)}
                    className={`relative w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                      idx === activeFrameIdx ? 'border-[#21c063]' : 'border-white/25 opacity-70'
                    }`}
                  >
                    <img src={f.url} alt={`Shot ${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-center gap-1.5 overflow-x-auto no-scrollbar">
              {CAMERA_LOOKS.map((look) => (
                <button
                  key={look.id}
                  type="button"
                  onClick={() => void handleChangeReviewLook(look.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${
                    activeFrame.lookId === look.id
                      ? 'bg-[#21c063] text-white'
                      : 'bg-white/10 text-white/80 hover:bg-white/20'
                  }`}
                >
                  {look.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-around gap-2">
              <button
                type="button"
                onClick={() => {
                  setFrames([]);
                  setReviewing(false);
                }}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[13px] font-medium active:scale-95 transition-all cursor-pointer"
              >
                <RotateCcw size={17} />
                <span>Retake</span>
              </button>

              {isChatMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleConfirmSingle('attach')}
                    className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/20 hover:bg-white/30 text-white text-[13px] font-medium active:scale-95 transition-all cursor-pointer"
                  >
                    <Check size={17} />
                    <span>Caption</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmSingle('send')}
                    className="flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-[13px] font-semibold shadow-lg active:scale-95 transition-all cursor-pointer"
                  >
                    <SendHorizontal size={17} />
                    <span>Send</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConfirmSingle('capture')}
                  className="flex-1 max-w-[240px] flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-[13px] font-semibold shadow-lg active:scale-95 transition-all cursor-pointer"
                >
                  <Check size={18} />
                  <span>
                    {primaryActionLabel ||
                      (allowMultiShot && frames.length > 1 ? `Use ${frames.length} Photos` : 'Use Photo')}
                  </span>
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {!cameraError && (
              <div className="flex items-center justify-center gap-2">
                <div className="inline-flex items-center gap-1 bg-black/50 backdrop-blur-sm border border-white/10 rounded-full p-0.5">
                  {[1, 1.5, 2, 3].filter((z) => z <= zoomMax).map((z) => {
                    const active = Math.abs(zoom - z) < 0.15;
                    return (
                      <button
                        key={z}
                        type="button"
                        onClick={() => applyZoom(z)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold cursor-pointer transition-colors ${
                          active ? 'bg-amber-400 text-[#111b21]' : 'text-white/80 hover:text-white'
                        }`}
                      >
                        {z}x
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setShowLooks((v) => !v)}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border cursor-pointer transition-colors ${
                    showLooks || prefs.lookId !== 'natural'
                      ? 'border-amber-400 bg-amber-400/20 text-amber-300'
                      : 'border-white/15 bg-black/50 text-white/80'
                  }`}
                >
                  {CAMERA_LOOKS.find((l) => l.id === prefs.lookId)?.label || 'Looks'}
                </button>
              </div>
            )}

            {showLooks && !cameraError && (
              <div className="flex items-center justify-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {CAMERA_LOOKS.map((look) => (
                  <button
                    key={look.id}
                    type="button"
                    onClick={() => updatePrefs({ lookId: look.id })}
                    className={`flex flex-col items-center gap-1 px-1.5 py-1 rounded-xl shrink-0 cursor-pointer transition-all ${
                      prefs.lookId === look.id ? 'bg-white/20 ring-1 ring-amber-400' : 'opacity-75 hover:opacity-100'
                    }`}
                  >
                    <span className="w-7 h-7 rounded-full border border-white/30" style={{ background: look.swatch }} />
                    <span className="text-[10px] text-white font-medium">{look.label}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-around">
              <button
                type="button"
                onClick={() => {
                  setSelectedDeviceId('');
                  setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
                }}
                disabled={Boolean(cameraError)}
                className="w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 text-white disabled:opacity-35 flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                aria-label="Switch camera"
                title="Switch front or back camera (F)"
              >
                <RefreshCw size={21} />
              </button>

              <button
                type="button"
                onClick={triggerCapture}
                disabled={isStarting || isCapturing || Boolean(cameraError)}
                aria-label={countdown !== null ? 'Cancel timer' : 'Take photo'}
                title="Take photo (Space)"
                className={`w-[74px] h-[74px] rounded-full border-4 flex items-center justify-center p-1 active:scale-90 transition-transform disabled:opacity-40 cursor-pointer ${
                  countdown !== null ? 'border-amber-400' : 'border-white'
                }`}
              >
                <div
                  className={`w-full h-full rounded-full transition-colors ${
                    countdown !== null ? 'bg-amber-400' : 'bg-white hover:bg-white/90'
                  }`}
                />
              </button>

              {allowMultiShot && frames.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    stopVoiceCue();
                    stopCameraStream();
                    setReviewing(true);
                  }}
                  aria-label={`Review ${frames.length} captured photos`}
                  className="relative w-12 h-12 rounded-xl overflow-hidden border-2 border-[#21c063] cursor-pointer shrink-0"
                >
                  <img src={frames[frames.length - 1].url} alt="Latest shot" className="w-full h-full object-cover" />
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] rounded-full bg-[#21c063] text-white text-[10px] font-bold flex items-center justify-center px-1">
                    {frames.length}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowShortcuts(true)}
                  aria-label="Shortcuts"
                  title="Shortcuts & voice cues (?)"
                  className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white/85 flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                >
                  <Keyboard size={19} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );

  // Portal to document.body so parent stacking contexts (z-30/z-40 headers, overflow-hidden modals) never clip the camera.
  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
