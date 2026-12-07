import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, SendHorizontal, Smartphone, X } from 'lucide-react';
import { FileAttachment } from '../types';
import { compressImage } from '../utils/imageCompressor';

interface CameraCaptureModalProps {
  chatName?: string;
  onAttachPhoto: (attachment: FileAttachment) => void;
  onSendPhotoNow: (attachment: FileAttachment) => void;
  onFallbackNativeCamera: () => void;
  onClose: () => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  chatName,
  onAttachPhoto,
  onSendPhotoNow,
  onFallbackNativeCamera,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountIdRef = useRef(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedSize, setCapturedSize] = useState<number>(0);
  const [isStarting, setIsStarting] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const stopCameraStream = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      stream.getTracks().forEach(track => {
        try {
          track.stop();
        } catch {}
      });
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }
  }, []);

  const startCamera = useCallback(async (targetFacing: 'environment' | 'user') => {
    const startId = ++mountIdRef.current;
    stopCameraStream();
    setIsStarting(true);
    setCameraError('');

    if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      setIsStarting(false);
      setCameraError('Live camera preview is unavailable here. Use Phone Camera below.');
      return;
    }

    const tryConstraints = async (constraints: MediaStreamConstraints): Promise<MediaStream> => {
      // Strictly audio: false so opening camera never switches Bluetooth earbuds into call/SCO mode.
      return await navigator.mediaDevices.getUserMedia({ ...constraints, audio: false });
    };

    try {
      let stream: MediaStream;
      try {
        stream = await tryConstraints({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        stream = await tryConstraints({
          video: { facingMode: targetFacing },
          audio: false,
        });
      }

      if (mountIdRef.current !== startId) {
        stream.getTracks().forEach(track => {
          try { track.stop(); } catch {}
        });
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setIsStarting(false);
    } catch (err: any) {
      if (mountIdRef.current !== startId) return;
      setIsStarting(false);
      const msg =
        err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          ? 'Camera permission denied. Allow camera access or open your Phone Camera below.'
          : err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError'
            ? 'No compatible live camera found. Tap Phone Camera below.'
            : (err?.message || 'Could not start live camera preview.');
      setCameraError(msg);
    }
  }, [stopCameraStream]);

  useEffect(() => {
    try { (document.activeElement as HTMLElement)?.blur?.(); } catch {}
  }, []);

  useEffect(() => {
    if (!capturedUrl) {
      void startCamera(facingMode);
    }
    return () => {
      mountIdRef.current++;
      stopCameraStream();
    };
  }, [facingMode, capturedUrl, startCamera, stopCameraStream]);

  useEffect(() => {
    const handleDismiss = (event: Event) => {
      if (event.defaultPrevented) return;
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      event.preventDefault();
      stopCameraStream();
      onClose();
    };
    const handleHide = () => {
      if (document.visibilityState === 'hidden') {
        stopCameraStream();
      }
    };
    window.addEventListener('keydown', handleDismiss);
    window.addEventListener('wassap:back', handleDismiss);
    window.addEventListener('pagehide', stopCameraStream);
    document.addEventListener('visibilitychange', handleHide);
    return () => {
      window.removeEventListener('keydown', handleDismiss);
      window.removeEventListener('wassap:back', handleDismiss);
      window.removeEventListener('pagehide', stopCameraStream);
      document.removeEventListener('visibilitychange', handleHide);
    };
  }, [onClose, stopCameraStream]);

  const handleCapture = async () => {
    if (isCapturing || isStarting || !streamRef.current) return;
    setIsCapturing(true);
    try {
      const videoTrack = streamRef.current.getVideoTracks()[0];
      const video = videoRef.current;

      // Prefer native full-sensor ImageCapture for rear camera when supported (no mirror needed).
      const ImageCaptureCtor = (window as any).ImageCapture;
      if (facingMode === 'environment' && typeof ImageCaptureCtor === 'function' && videoTrack) {
        try {
          const capturer = new ImageCaptureCtor(videoTrack);
          if (typeof capturer.takePhoto === 'function') {
            const blob: Blob = await capturer.takePhoto();
            if (blob && blob.size > 0) {
              const file = new File([blob], `camera_${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' });
              const compressed = await compressImage(file, 1280, 0.78);
              stopCameraStream();
              setCapturedSize(file.size);
              setCapturedUrl(compressed);
              return;
            }
          }
        } catch {
          // Fall back cleanly to video frame canvas snapshot below
        }
      }

      if (!video || !video.videoWidth || !video.videoHeight) {
        throw new Error('Camera frame not ready yet.');
      }

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');

      if (facingMode === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const rawDataUrl = canvas.toDataURL('image/jpeg', 0.9);
      const compressed = await compressImage(rawDataUrl, 1280, 0.78);
      stopCameraStream();
      setCapturedSize(Math.round(compressed.length * 0.75));
      setCapturedUrl(compressed);
    } catch (err: any) {
      setCameraError(err?.message || 'Failed to capture photo.');
    } finally {
      setIsCapturing(false);
    }
  };

  const buildAttachment = (): FileAttachment | null => {
    if (!capturedUrl) return null;
    return {
      name: `camera_${Date.now()}.jpg`,
      data: capturedUrl,
      type: 'image',
      size: capturedSize || Math.round(capturedUrl.length * 0.75),
    };
  };

  const handleUseNativeCamera = () => {
    stopCameraStream();
    onClose();
    onFallbackNativeCamera();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="In-chat camera"
      className="fixed inset-0 z-[2600] bg-black flex flex-col justify-between text-white select-none animate-in fade-in duration-150"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3 bg-gradient-to-b from-black/75 to-transparent z-10">
        <button
          type="button"
          onClick={() => {
            stopCameraStream();
            onClose();
          }}
          className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white active:scale-95 transition-all"
          aria-label="Close camera"
          title="Close camera"
        >
          <X size={22} />
        </button>

        <div className="text-center">
          <p className="text-sm font-medium text-white">Camera</p>
          {chatName && <p className="text-[11px] text-white/70 truncate max-w-[180px]">{chatName}</p>}
        </div>

        <button
          type="button"
          onClick={handleUseNativeCamera}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium text-white active:scale-95 transition-all"
          title="Open device Phone Camera app"
        >
          <Smartphone size={15} />
          <span>Phone Cam</span>
        </button>
      </div>

      {/* Viewfinder or Snapshot Preview */}
      <div className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden bg-black">
        {capturedUrl ? (
          <img
            src={capturedUrl}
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
                className="px-4 py-2.5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-sm font-medium shadow-md active:scale-95 transition-all"
              >
                Open Phone Camera
              </button>
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                className="px-4 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium active:scale-95 transition-all"
              >
                Retry Live Camera
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
            />
            {isStarting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 gap-2">
                <Camera size={28} className="text-white/80 animate-pulse" />
                <span className="text-xs text-white/75">Starting camera...</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-6 pt-4 pb-[max(env(safe-area-inset-bottom),24px)] bg-gradient-to-t from-black/85 to-transparent flex items-center justify-around z-10">
        {capturedUrl ? (
          <>
            <button
              type="button"
              onClick={() => setCapturedUrl(null)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium active:scale-95 transition-all"
            >
              <RotateCcw size={18} />
              <span>Retake</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const attachment = buildAttachment();
                if (!attachment) return;
                stopCameraStream();
                onAttachPhoto(attachment);
                onClose();
              }}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/20 hover:bg-white/30 text-white text-sm font-medium active:scale-95 transition-all"
            >
              <Check size={18} />
              <span>Add Caption</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const attachment = buildAttachment();
                if (!attachment) return;
                stopCameraStream();
                onSendPhotoNow(attachment);
                onClose();
              }}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-sm font-semibold shadow-lg active:scale-95 transition-all"
            >
              <SendHorizontal size={18} />
              <span>Send</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setFacingMode(prev => (prev === 'environment' ? 'user' : 'environment'))}
              disabled={Boolean(cameraError)}
              className="p-3.5 rounded-full bg-white/15 hover:bg-white/25 text-white disabled:opacity-35 active:scale-90 transition-all"
              aria-label="Switch camera"
              title="Switch front or back camera"
            >
              <RefreshCw size={22} />
            </button>

            <button
              type="button"
              onClick={() => void handleCapture()}
              disabled={isStarting || isCapturing || Boolean(cameraError)}
              aria-label="Take photo"
              title="Take photo"
              className="w-[74px] h-[74px] rounded-full border-4 border-white flex items-center justify-center p-1 active:scale-90 transition-transform disabled:opacity-40"
            >
              <div className="w-full h-full rounded-full bg-white hover:bg-white/90" />
            </button>

            <div className="w-[50px]" />
          </>
        )}
      </div>
    </div>
  );
};
