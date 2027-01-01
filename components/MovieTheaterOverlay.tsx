import React, { useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import {
  X,
  Play,
  Pause,
  Camera,
  Monitor,
  Send,
  Sun,
  Moon,
  RotateCcw,
  RotateCw,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import type { ActiveWatchSession, Chat } from '../types';
import {
  formatWatchTimestamp,
  getUnlockedBeats,
  getWatchBehaviorOption,
  getWatchElapsedSec,
  getWatchMediaPreset,
  seekWatchSession,
  skipNextWatchBeat,
  toggleWatchRunning,
} from '../utils/movieWatch';
import { isHardwareShutterKey } from '../utils/curatedCamera';

interface MovieTheaterOverlayProps {
  chat: Chat;
  session: ActiveWatchSession;
  onClose: () => void;
  onUpdateSession: (session: ActiveWatchSession) => void;
  onNextEpisode?: (prevSession: ActiveWatchSession) => void;
  onSendMessage: (text: string, capturedFrameDataUrl?: string) => void;
}

export const MovieTheaterOverlay: React.FC<MovieTheaterOverlayProps> = ({
  chat,
  session,
  onClose,
  onUpdateSession,
  onNextEpisode,
  onSendMessage,
}) => {
  useBackHandler(true, onClose);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [quickText, setQuickText] = useState('');
  const [dimLevel, setDimLevel] = useState<boolean>(true);
  const [streamMode, setStreamMode] = useState<'none' | 'camera' | 'screen'>('none');
  const [streamError, setStreamError] = useState('');
  const [wakeLocked, setWakeLocked] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeRef = useRef<any>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      try { wakeRef.current?.release?.(); } catch {}
    };
  }, []);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setStreamMode('none');
  };

  const startCamera = async () => {
    setStreamError('');
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setStreamMode('camera');
    } catch {
      setStreamError('Camera access blocked. Timer watch mode still works smoothly.');
    }
  };

  const startScreen = async () => {
    setStreamError('');
    stopStream();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStreamError('Screen capture is only available on desktop browsers. Use Camera mode on phone!');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setStreamMode('screen');
    } catch {
      setStreamError('Screen sharing cancelled.');
    }
  };

  const toggleWakeLock = async () => {
    try {
      const nav: any = navigator;
      if (!nav.wakeLock?.request) {
        setStreamError('Wake Lock is not supported in this browser.');
        return;
      }
      if (wakeLocked) {
        await wakeRef.current?.release?.();
        wakeRef.current = null;
        setWakeLocked(false);
      } else {
        wakeRef.current = await nav.wakeLock.request('screen');
        setWakeLocked(true);
      }
    } catch {
      setStreamError('Could not keep screen awake.');
    }
  };

  const captureCurrentFrame = (): string | undefined => {
    const v = videoRef.current;
    if (!v || streamMode === 'none' || v.videoWidth === 0 || v.videoHeight === 0) return undefined;
    const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(v.videoWidth * scale));
    c.height = Math.max(1, Math.round(v.videoHeight * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  };

  const elapsedSec = getWatchElapsedSec(session, nowMs);
  const wPreset = getWatchMediaPreset(session.mediaType);
  const wBehavior = getWatchBehaviorOption(session.behavior);
  const stepSec = wPreset.skipStepSec;
  const stepLabel = stepSec >= 60 ? `${Math.round(stepSec / 60)}m` : `${stepSec}s`;
  const unlocked = getUnlockedBeats(session.beats, elapsedSec);
  const latestBeat = unlocked[unlocked.length - 1];
  const activeMood = latestBeat?.mood || session.lastMood || 'watching closely';

  const sendReaction = (text: string, includeSnap: boolean) => {
    const frame = includeSnap ? captureCurrentFrame() : undefined;
    onSendMessage(text, frame);
  };

  // Volume / hardware camera button snaps the active camera or screen frame in Theater Mode
  useEffect(() => {
    if (streamMode === 'none') return;
    const onShutter = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!isHardwareShutterKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const frame = captureCurrentFrame();
      if (frame) onSendMessage('Look at this part!', frame);
    };
    window.addEventListener('keydown', onShutter, { capture: true });
    return () => window.removeEventListener('keydown', onShutter, { capture: true });
  }, [streamMode, onSendMessage]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = quickText.trim();
    if (!cleaned && streamMode === 'none') return;
    sendReaction(cleaned || 'Look at this part!', streamMode !== 'none');
    setQuickText('');
  };

  return (
    <div
      data-modal="movie-theater"
      className={`fixed inset-0 z-[4700] flex flex-col justify-between text-white transition-colors duration-300 ${
        dimLevel ? 'bg-[#030507]' : 'bg-[#0c1318]'
      }`}
    >
      {/* Top Bar */}
      <header className="px-3 pt-[max(env(safe-area-inset-top),12px)] pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold truncate">
            {session.title}{session.episode ? ` · ${session.episode}` : ''}
          </div>
          <div className="text-[11px] text-white/55 truncate">
            {wPreset.shortLabel} · {wBehavior.shortLabel} · {session.autoNudgeDisabled ? 'timers off' : session.pacing} · {session.whisperMode ? 'whisper on' : 'voice ok'}{session.fromCache ? ' · cached' : ''}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setDimLevel((v) => !v)}
            aria-label="Toggle OLED dim mode"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            {dimLevel ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Theater Mode"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* Center Ambient Presence + Optional Live Camera/Screen */}
      <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 gap-4 overflow-hidden">
        <div className="relative flex items-center justify-center">
          {/* Ambient breathing ring */}
          <div
            className={`absolute w-32 h-32 rounded-full border border-[#21c063]/35 ${
              session.running ? 'animate-ping' : ''
            }`}
            style={{ animationDuration: '3.8s' }}
          />
          <div className="w-24 h-24 rounded-full p-1 bg-gradient-to-tr from-[#00a884]/70 via-purple-500/50 to-[#21c063]/70 shadow-[0_0_40px_rgba(33,192,99,0.22)]">
            <img
              src={chat.avatar}
              alt={chat.name}
              className="w-full h-full rounded-full object-cover bg-black"
            />
          </div>
        </div>

        <div className="text-center space-y-1 max-w-[300px]">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-[11px] font-medium text-[#21c063]">
            <Sparkles size={11} /> {chat.name} is {activeMood}
          </div>
          {latestBeat && (
            <div className="pt-1 space-y-0.5">
              <p className="text-[12px] text-white/75 leading-snug font-medium">
                {latestBeat.label}
              </p>
              {latestBeat.details && (
                <p className="text-[11px] text-white/50 leading-snug">
                  {latestBeat.details}
                </p>
              )}
            </div>
          )}
        </div>

        <video
          ref={videoRef}
          muted
          playsInline
          className={`w-full max-w-[320px] max-h-[170px] rounded-xl border border-white/15 object-cover bg-black ${
            streamMode === 'none' ? 'hidden' : 'block'
          }`}
        />

        {/* Optional View Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => (streamMode === 'camera' ? stopStream() : void startCamera())}
            className={`px-3 py-1.5 rounded-full text-[11px] font-medium border flex items-center gap-1.5 cursor-pointer ${
              streamMode === 'camera'
                ? 'border-[#21c063] bg-[#21c063]/20 text-[#21c063]'
                : 'border-white/20 text-white/80 hover:bg-white/10'
            }`}
          >
            <Camera size={13} /> {streamMode === 'camera' ? 'Stop cam' : 'Camera watch'}
          </button>
          <button
            type="button"
            onClick={() => (streamMode === 'screen' ? stopStream() : void startScreen())}
            className={`hidden sm:flex px-3 py-1.5 rounded-full text-[11px] font-medium border items-center gap-1.5 cursor-pointer ${
              streamMode === 'screen'
                ? 'border-[#21c063] bg-[#21c063]/20 text-[#21c063]'
                : 'border-white/20 text-white/80 hover:bg-white/10'
            }`}
          >
            <Monitor size={13} /> {streamMode === 'screen' ? 'Stop screen' : 'Screen watch'}
          </button>
          <button
            type="button"
            onClick={() => void toggleWakeLock()}
            className={`px-3 py-1.5 rounded-full text-[11px] font-medium border cursor-pointer ${
              wakeLocked
                ? 'border-[#21c063] bg-[#21c063]/20 text-[#21c063]'
                : 'border-white/20 text-white/80 hover:bg-white/10'
            }`}
          >
            {wakeLocked ? 'Awake ON' : 'Keep awake'}
          </button>
        </div>

        {streamError && (
          <p className="text-[11px] text-amber-400 text-center max-w-[290px]">{streamError}</p>
        )}
      </main>

      {/* Bottom Timer + Quick Whisper Bar */}
      <footer className="px-4 pt-3 pb-[max(env(safe-area-inset-bottom),14px)] space-y-3 border-t border-white/10 bg-black/40 shrink-0">
        {/* Scrubber with chapter/beat dots (never reveals future labels in Blind mode) */}
        <div className="space-y-1.5">
          <div className="relative flex items-center">
            <input
              type="range"
              aria-label="Movie timeline scrubber"
              min={0}
              max={session.runtimeSec}
              value={Math.min(elapsedSec, session.runtimeSec)}
              onChange={(e) => onUpdateSession(seekWatchSession(session, Number(e.target.value)))}
              className="w-full accent-[#21c063] cursor-pointer relative z-10"
            />
            {session.runtimeSec > 0 && (session.beats || []).length > 0 && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-1 top-1/2 -translate-y-1/2 h-2">
                {session.beats.map((b) => {
                  const pct = Math.max(0, Math.min(100, (b.atSec / session.runtimeSec) * 100));
                  const unlockedBeat = b.atSec <= elapsedSec;
                  return (
                    <span
                      key={b.id}
                      style={{ left: `${pct}%` }}
                      title={unlockedBeat || (session.behavior && session.behavior !== 'blind') ? `${formatWatchTimestamp(b.atSec)} · ${b.label}` : undefined}
                      className={`absolute -translate-x-1/2 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full ${
                        b.skipped ? 'bg-white/20' : unlockedBeat ? 'bg-[#21c063]' : 'bg-purple-400/55'
                      }`}
                    />
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between text-[11px] text-white/65 tabular-nums">
            <span>{formatWatchTimestamp(elapsedSec)}</span>
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              <button
                type="button"
                onClick={() => onUpdateSession(seekWatchSession(session, elapsedSec - stepSec))}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw size={12} /> {stepLabel}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSession(toggleWatchRunning(session))}
                aria-label={session.running ? 'Pause movie timer' : 'Resume movie timer'}
                className="w-9 h-9 rounded-full bg-[#00a884] hover:bg-[#009475] text-white flex items-center justify-center cursor-pointer"
              >
                {session.running ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSession(seekWatchSession(session, elapsedSec + stepSec))}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1 cursor-pointer"
              >
                {stepLabel} <RotateCw size={12} />
              </button>
              {wPreset.introSkipSec && (
                <button
                  type="button"
                  onClick={() => onUpdateSession(seekWatchSession(session, elapsedSec + wPreset.introSkipSec!))}
                  className="px-2 py-1 rounded-lg bg-purple-500/25 hover:bg-purple-500/35 text-purple-200 text-[10px] font-medium cursor-pointer"
                >
                  {wPreset.id === 'anime' ? 'Skip OP' : 'Intro'} +{formatWatchTimestamp(wPreset.introSkipSec)}
                </button>
              )}
              <button
                type="button"
                onClick={() => onUpdateSession(skipNextWatchBeat(session, nowMs))}
                title="Skip next auto-timer beat"
                aria-label="Skip next auto-timer beat"
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1 text-[10px] cursor-pointer"
              >
                <SkipForward size={11} /> Beat
              </button>
              {onNextEpisode &&
                (session.mediaType === 'anime' || session.mediaType === 'web-series') &&
                elapsedSec >= session.runtimeSec * 0.85 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNextEpisode(session);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#00a884] hover:bg-[#009475] text-white text-[10px] font-semibold cursor-pointer"
                  >
                    Next Ep →
                  </button>
                )}
            </div>
            <span>{formatWatchTimestamp(session.runtimeSec)}</span>
          </div>
        </div>

        {/* One-tap Reactions */}
        <div className="flex items-center justify-center gap-1.5 flex-wrap">
          {[
            { label: 'OMG!!', text: 'OMG did you see that??' },
            { label: 'Wait...', text: 'Wait what just happened' },
            { label: 'Haha', text: 'Hahaha okay that was good' },
            { label: 'Nervous', text: 'I feel nervous about this...' },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => sendReaction(chip.text, streamMode !== 'none')}
              className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-medium text-white/90 cursor-pointer"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Quick Whisper Input */}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder={`Whisper to ${chat.name}...`}
            className="flex-1 min-w-0 px-3.5 py-2 rounded-full bg-white/10 border border-white/15 text-[13px] text-white placeholder-white/45 outline-none focus:border-[#21c063]"
          />
          <button
            type="submit"
            aria-label="Send watch reaction"
            className="w-10 h-10 rounded-full bg-[#00a884] hover:bg-[#009475] text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Send size={16} />
          </button>
        </form>
      </footer>
    </div>
  );
};
