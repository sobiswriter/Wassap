import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Play, Pause, FileText, ChevronDown, ChevronUp, Download } from 'lucide-react';
import { formatAudioDuration, generateWaveformBars } from '../utils/audio';
import { downloadVoiceNoteAudio } from '../utils/exportChat';

// Custom WhatsApp microphone SVG icon
const WhatsAppMicIcon = ({ size = 13, className = '' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none" className={className}>
    <path d="M11.999 14.942c2.001 0 3.531-1.53 3.531-3.531V4.35c0-2.001-1.53-3.531-3.531-3.531-2.001 0-3.531 1.53-3.531 3.531v7.061c0 2.001 1.53 3.531 3.531 3.531z" />
    <path d="M17.653 11.411v-1.127h-1.611v1.127c0 2.228-1.802 4.031-4.043 4.031-2.241 0-4.043-1.803-4.043-4.031v-1.127H6.345v1.127c0 2.85 2.148 5.215 4.848 5.626v2.333h1.611v-2.333c2.7-.411 4.849-2.776 4.849-5.626z" />
  </svg>
);

interface VoiceNotePlayerProps {
  src: string;
  seedId?: string;
  initialDuration?: number;
  transcript?: string;
  rli?: string;
  isMe?: boolean;
  avatar?: string;
  senderName?: string;
  /** Compact fluid layout for voice notes embedded inside photo/video bubbles. */
  compact?: boolean;
}

// Global reference so only one voice note plays at any given time
let currentPlayingAudio: HTMLAudioElement | null = null;

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  src,
  seedId = 'voice',
  initialDuration,
  transcript,
  rli,
  isMe = false,
  avatar,
  senderName,
  compact = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);
  const probingInfinityRef = useRef(false);
  const probedSrcRef = useRef<string>('');
  const desiredSeekTimeRef = useRef<number | null>(null);

  const validInitialDuration =
    typeof initialDuration === 'number' && Number.isFinite(initialDuration) && initialDuration > 0
      ? initialDuration
      : 0;

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(validInitialDuration);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [showTranscript, setShowTranscript] = useState(false);
  const [showRli, setShowRli] = useState(false);
  const [waveform] = useState(() => generateWaveformBars(seedId, 38));

  useEffect(() => {
    if (validInitialDuration > 0) {
      setDuration(prev => (prev > 0 ? prev : validInitialDuration));
    }
  }, [validInitialDuration]);

  // Sync audio duration once loaded (including Infinity-duration WebM streams from MediaRecorder)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let disposed = false;
    let probeTimeout: number | null = null;
    probingInfinityRef.current = false;
    desiredSeekTimeRef.current = null;
    setCurrentTime(0);

    const resolveOfflineDuration = async () => {
      if (disposed || !src || (!src.startsWith('data:') && !src.startsWith('blob:'))) return;
      try {
        const OfflineCtx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
        if (!OfflineCtx) return;
        const response = await fetch(src);
        const buffer = await response.arrayBuffer();
        const offline = new OfflineCtx(1, 1, 16000);
        const decoded = await offline.decodeAudioData(buffer);
        if (!disposed && decoded.duration > 0 && Number.isFinite(decoded.duration)) {
          setDuration(decoded.duration);
        }
      } catch {
        // Ignore decode errors on partial/unsupported streams
      }
    };

    const syncDurationState = () => {
      if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        return true;
      }
      if (audio.seekable && audio.seekable.length > 0) {
        const end = audio.seekable.end(audio.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) {
          setDuration(end);
          return true;
        }
      }
      return false;
    };

    const runInfinityDurationProbe = () => {
      if (probedSrcRef.current === src || !audio.paused) return;
      probedSrcRef.current = src;
      probingInfinityRef.current = true;

      const finishProbe = () => {
        if (!probingInfinityRef.current) return;
        probingInfinityRef.current = false;
        if (probeTimeout !== null) {
          clearTimeout(probeTimeout);
          probeTimeout = null;
        }
        audio.removeEventListener('timeupdate', finishProbe);
        audio.removeEventListener('seeked', finishProbe);
        const resolved = syncDurationState();
        const target = desiredSeekTimeRef.current;
        desiredSeekTimeRef.current = null;
        if (target !== null) {
          audio.currentTime = target;
          setCurrentTime(target);
        } else {
          audio.currentTime = 0;
          setCurrentTime(0);
        }
        if (!resolved) {
          void resolveOfflineDuration();
        }
      };

      audio.addEventListener('timeupdate', finishProbe);
      audio.addEventListener('seeked', finishProbe);
      probeTimeout = window.setTimeout(finishProbe, 450);
      try {
        audio.currentTime = 1e101;
      } catch {
        finishProbe();
      }
    };

    const handleLoadedMetadata = () => {
      if (syncDurationState()) return;
      if (audio.duration === Infinity) {
        runInfinityDurationProbe();
      }
    };

    const handleDurationChange = () => {
      if (syncDurationState()) {
        if (probingInfinityRef.current) {
          probingInfinityRef.current = false;
          if (probeTimeout !== null) {
            clearTimeout(probeTimeout);
            probeTimeout = null;
          }
          const target = desiredSeekTimeRef.current;
          desiredSeekTimeRef.current = null;
          if (target !== null) {
            audio.currentTime = target;
            setCurrentTime(target);
          } else {
            audio.currentTime = 0;
            setCurrentTime(0);
          }
        }
      }
    };

    const handleTimeUpdate = () => {
      if (!isDraggingRef.current && !probingInfinityRef.current) {
        setCurrentTime(audio.currentTime);
        syncDurationState();
      }
    };

    const handleEnded = () => {
      probingInfinityRef.current = false;
      setIsPlaying(false);
      setCurrentTime(0);
    };

    const handlePause = () => {
      setIsPlaying(false);
    };

    const handlePlay = () => {
      setIsPlaying(true);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('durationchange', handleDurationChange);
    audio.addEventListener('canplay', handleLoadedMetadata);
    audio.addEventListener('loadeddata', handleLoadedMetadata);
    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('play', handlePlay);

    // Initial check if already loaded
    if (audio.readyState >= 1) {
      handleLoadedMetadata();
    }

    return () => {
      disposed = true;
      probingInfinityRef.current = false;
      if (probeTimeout !== null) clearTimeout(probeTimeout);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('durationchange', handleDurationChange);
      audio.removeEventListener('canplay', handleLoadedMetadata);
      audio.removeEventListener('loadeddata', handleLoadedMetadata);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('play', handlePlay);
    };
  }, [src]);

  // Toggle play/pause with single-audio concurrency enforcement
  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
    } else {
      if (probingInfinityRef.current) {
        probingInfinityRef.current = false;
        audio.currentTime = desiredSeekTimeRef.current ?? 0;
        desiredSeekTimeRef.current = null;
      } else if (audio.currentTime > 1e6) {
        audio.currentTime = 0;
      }
      if (currentPlayingAudio && currentPlayingAudio !== audio) {
        currentPlayingAudio.pause();
      }
      currentPlayingAudio = audio;
      audio.play().catch(err => console.error("Playback failed:", err));
    }
  };

  // Cycle playback speed: 1x -> 1.5x -> 2x -> 1x
  const cyclePlaybackRate = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rates = [1, 1.5, 2];
    const nextRate = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(nextRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate;
    }
  };

  // Seek logic based on waveform click / drag
  const seekToPosition = useCallback((clientX: number) => {
    const barContainer = waveformRef.current;
    const audio = audioRef.current;
    if (!barContainer || !audio) return;

    const effectiveDuration =
      audio.duration && Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : (duration > 0 ? duration : validInitialDuration);
    if (!effectiveDuration) return;

    const rect = barContainer.getBoundingClientRect();
    if (rect.width <= 0) return;

    const clickX = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const percentage = clickX / rect.width;
    const targetTime = Math.max(0, Math.min(percentage * effectiveDuration, effectiveDuration));

    if (probingInfinityRef.current) {
      desiredSeekTimeRef.current = targetTime;
      setCurrentTime(targetTime);
      return;
    }

    audio.currentTime = targetTime;
    setCurrentTime(targetTime);
  }, [duration, validInitialDuration]);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    isDraggingRef.current = true;
    seekToPosition(e.clientX);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (isDraggingRef.current) {
        seekToPosition(moveEvent.clientX);
      }
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length > 0) {
      isDraggingRef.current = true;
      seekToPosition(e.touches[0].clientX);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (isDraggingRef.current && e.touches.length > 0) {
      seekToPosition(e.touches[0].clientX);
    }
  };

  const handleTouchEnd = (e?: React.TouchEvent) => {
    e?.stopPropagation();
    isDraggingRef.current = false;
  };

  const effectiveDisplayDuration = duration > 0 ? duration : validInitialDuration;
  const progressPercent = effectiveDisplayDuration > 0
    ? Math.max(0, Math.min(1, currentTime / effectiveDisplayDuration))
    : 0;
  const currentBarIndex = Math.floor(progressPercent * waveform.length);

  return (
    <div
      className={`flex flex-col w-full max-w-full overflow-hidden select-none ${
        compact
          ? 'min-w-0 py-0.5'
          : 'min-w-[min(252px,calc(100vw-60px))] sm:w-[430px] md:w-[480px] lg:w-[500px] py-1'
      }`}
    >
      {/* Hidden native audio element */}
      <audio ref={audioRef} src={src} preload="metadata" />

      {/* WhatsApp Voice Note Card */}
      <div className={`flex items-center min-w-0 ${compact ? 'gap-2 px-0.5 py-0.5' : 'gap-2.5 sm:gap-3 px-1 py-1'}`}>
        {/* Avatar with WhatsApp microphone badge */}
        <div className="relative shrink-0">
          <div className={`${compact ? 'w-9 h-9' : 'w-10 h-10 sm:w-12 sm:h-12'} rounded-full overflow-hidden bg-black/5 dark:bg-white/10 flex items-center justify-center border border-black/5 dark:border-white/5 shadow-sm`}>
            {avatar ? (
              <img src={avatar} alt={senderName || "Speaker"} className="w-full h-full object-cover" />
            ) : (
              <span className="text-secondary font-semibold text-sm">
                {(senderName || (isMe ? 'You' : 'VN')).charAt(0)}
              </span>
            )}
          </div>
          {/* Green microphone badge */}
          <div className={`absolute -bottom-0.5 -right-0.5 ${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} bg-[#00a884] rounded-full flex items-center justify-center text-white shadow-sm ring-2 ring-white dark:ring-[#1f2c34]`}>
            <WhatsAppMicIcon size={compact ? 9 : 10} />
          </div>
        </div>

        {/* Play/Pause Button */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          type="button"
          aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
          className={`${compact ? 'w-9 h-9' : 'w-10 h-10 sm:w-11 sm:h-11'} rounded-full bg-[#00a884] hover:bg-[#008f6f] text-white flex items-center justify-center transition-all duration-200 active:scale-95 shrink-0 shadow-sm`}
        >
          {isPlaying ? (
            <Pause size={compact ? 16 : 18} fill="currentColor" />
          ) : (
            <Play size={compact ? 16 : 18} fill="currentColor" className="ml-0.5" />
          )}
        </button>

        {/* Waveform Scrubber & Metadata */}
        <div className="flex-1 flex flex-col justify-center min-w-0 pr-0.5">
          {/* Waveform Bars Scrubber */}
          <div
            ref={waveformRef}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchEnd}
            className="flex items-center justify-between gap-[1.5px] sm:gap-[2px] h-7 cursor-pointer group py-1 relative w-full min-w-0 px-1 overflow-hidden touch-none select-none"
            title="Click or drag to seek"
          >
            {waveform.map((barHeight, idx) => {
              const isPlayed = idx <= currentBarIndex;
              return (
                <span
                  key={idx}
                  className={`flex-1 min-w-[1px] max-w-[3px] rounded-full transition-colors duration-150 ${
                    isPlayed
                      ? 'bg-[#00a884] dark:bg-[#00a884]'
                      : 'bg-[#b4bcc2] dark:bg-[#53616a] group-hover:bg-[#8696a0]'
                  }`}
                  style={{
                    height: `${Math.round(barHeight * 22) + 4}px`,
                  }}
                />
              );
            })}

            {/* Position scrubber dot - perfectly tracks the full waveform without floating off */}
            <div
              className="absolute top-1/2 w-2.5 h-2.5 bg-[#00a884] rounded-full shadow-sm pointer-events-none transition-transform duration-75"
              style={{
                left: `calc(4px + ${progressPercent} * (100% - 8px))`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          </div>

          {/* Time & Speed Controls */}
          <div className="flex items-center justify-between gap-1 min-w-0 text-[11px] text-secondary font-medium tracking-tight mt-0.5 px-0.5">
            <span className="truncate tabular-nums">
              {isPlaying || currentTime > 0
                ? `${formatAudioDuration(currentTime)} / ${formatAudioDuration(effectiveDisplayDuration > 0 ? Math.max(1, Math.round(effectiveDisplayDuration)) : 0)}`
                : formatAudioDuration(effectiveDisplayDuration > 0 ? Math.max(1, Math.round(effectiveDisplayDuration)) : 0)}
            </span>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  downloadVoiceNoteAudio(src, senderName);
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                className="p-1 text-secondary hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/10 rounded transition-colors"
                title="Download voice note (WAV)"
                aria-label="Download voice note"
              >
                <Download size={13} />
              </button>

              {/* WhatsApp Playback Speed Pill */}
              <button
                type="button"
                onClick={cyclePlaybackRate}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                className="px-1.5 py-0.5 bg-black/5 dark:bg-white/10 hover:bg-[#00a884]/20 hover:text-[#00a884] rounded text-[10px] font-bold text-secondary transition-colors"
                title="Change playback speed"
              >
                {playbackRate}x
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Transcript & RLI (Role play instructions) Dropdowns */}
      {(() => {
        const hasTranscript = Boolean(transcript && transcript.trim().length > 0);
        const hasRli = Boolean(rli && rli.trim().length > 0);
        if (!hasTranscript && !hasRli) return null;
        return (
          <div className="mt-2 pt-1.5 border-t border-black/5 dark:border-white/10 w-full">
            <div className="flex flex-wrap items-center gap-3">
              {hasTranscript && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowTranscript(prev => {
                      const next = !prev;
                      if (next) setShowRli(false);
                      return next;
                    });
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  className={`flex items-center gap-1.5 text-[11px] font-medium hover:underline focus:outline-none transition-colors ${isMe ? 'text-[#007a60] dark:text-[#7ee2c1]' : 'text-[#00a884]'}`}
                >
                  <FileText size={12} />
                  <span>{showTranscript ? "Hide Transcript" : "View Transcript"}</span>
                  {showTranscript ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
              )}

              {hasRli && (
                <button
                  type="button"
                  title="Role play instructions"
                  aria-label={showRli ? "Hide role play instructions" : "Show role play instructions"}
                  aria-expanded={showRli}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRli(prev => {
                      const next = !prev;
                      if (next) setShowTranscript(false);
                      return next;
                    });
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  className={`flex items-center gap-1 text-[11px] font-medium hover:underline focus:outline-none transition-colors ${isMe ? 'text-[#007a60] dark:text-[#7ee2c1]' : 'text-[#00a884]'}`}
                >
                  <FileText size={12} />
                  <span>RLI</span>
                  {showRli ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
              )}
            </div>

            {hasTranscript && showTranscript && (
              <div className="mt-1.5 px-3 py-2 bg-black/[0.04] dark:bg-black/25 rounded-lg border border-black/5 dark:border-white/5 text-[calc(var(--msg-font-size)-1px)] text-primary leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto custom-scrollbar shadow-inner animate-in fade-in-50 duration-200">
                {transcript}
              </div>
            )}

            {hasRli && showRli && (
              <div
                data-testid="voice-rli-panel"
                className="mt-1.5 px-3 py-2 bg-black/[0.04] dark:bg-black/25 rounded-lg border border-black/5 dark:border-white/5 text-[calc(var(--msg-font-size)-1px)] text-primary leading-relaxed whitespace-pre-wrap break-words max-h-72 overflow-y-auto custom-scrollbar shadow-inner animate-in fade-in-50 duration-200"
              >
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-secondary mb-0.5">
                  Role play instructions
                </div>
                {rli}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
