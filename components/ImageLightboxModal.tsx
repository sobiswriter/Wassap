import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import { X, Download, ChevronLeft, ChevronRight, Film } from 'lucide-react';
import { getMedia } from '../utils/storage';

export interface LightboxGalleryItem {
  id: string;
  src?: string;
  mediaId?: string;
  caption?: string;
  senderName?: string;
  timestamp?: string;
  isVideo?: boolean;
  isSticker?: boolean;
  isGif?: boolean;
}

interface ImageLightboxModalProps {
  src?: string;
  caption?: string;
  senderName?: string;
  timestamp?: string;
  isVideo?: boolean;
  items?: LightboxGalleryItem[];
  initialIndex?: number;
  onClose: () => void;
}

export const ImageLightboxModal: React.FC<ImageLightboxModalProps> = ({
  src,
  caption,
  senderName,
  timestamp,
  isVideo = false,
  items,
  initialIndex = 0,
  onClose,
}) => {
  useBackHandler(true, onClose);
  const galleryItems = useMemo<LightboxGalleryItem[]>(() => {
    if (items && items.length > 0) return items;
    if (!src) return [];
    return [{ id: 'single', src, caption, senderName, timestamp, isVideo }];
  }, [items, src, caption, senderName, timestamp, isVideo]);

  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, galleryItems.length - 1));
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>(() => {
    const seeded: Record<string, string> = {};
    for (const item of galleryItems) {
      if (item.src) seeded[item.id] = item.src;
    }
    return seeded;
  });
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number; time: number; locked?: 'h' | 'v'; lastDx: number } | null>(null);
  const suppressNextBackdropClickRef = useRef(false);
  const thumbRailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActiveIndex(safeInitial);
  }, [safeInitial, galleryItems.length]);

  useEffect(() => {
    setResolvedUrls(prev => {
      let changed = false;
      const next = { ...prev };
      for (const item of galleryItems) {
        if (item.src && !next[item.id]) {
          next[item.id] = item.src;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [galleryItems]);

  // Lazily resolve current item plus immediate neighbors for instant swipe transitions
  useEffect(() => {
    let cancelled = false;
    const targets = [activeIndex, activeIndex - 1, activeIndex + 1]
      .filter(i => i >= 0 && i < galleryItems.length)
      .map(i => galleryItems[i]);

    for (const item of targets) {
      if (!item || resolvedUrls[item.id] || !item.mediaId) continue;
      void getMedia(item.mediaId).then(dataUrl => {
        if (!cancelled && dataUrl) {
          setResolvedUrls(prev => (prev[item.id] ? prev : { ...prev, [item.id]: dataUrl }));
        }
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [activeIndex, galleryItems, resolvedUrls]);

  // Center active thumbnail cleanly in bottom strip
  useEffect(() => {
    const rail = thumbRailRef.current;
    if (!rail) return;
    const activeThumb = rail.children[activeIndex] as HTMLElement | undefined;
    activeThumb?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeIndex]);

  const canGoPrev = activeIndex > 0;
  const canGoNext = activeIndex < galleryItems.length - 1;

  const goPrev = () => {
    if (canGoPrev) setActiveIndex(idx => Math.max(0, idx - 1));
  };

  const goNext = () => {
    if (canGoNext) setActiveIndex(idx => Math.min(galleryItems.length - 1, idx + 1));
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        goNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [onClose, activeIndex, galleryItems.length]);

  const currentItem = galleryItems[activeIndex];
  if (!currentItem) return null;

  const activeSrc = resolvedUrls[currentItem.id] || currentItem.src || '';
  const activeCaption = currentItem.caption;
  const activeSender = currentItem.senderName;
  const activeTimestamp = currentItem.timestamp;
  const activeIsVideo = Boolean(currentItem.isVideo);

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeSrc) return;
    const link = document.createElement('a');
    link.href = activeSrc;
    link.download = activeIsVideo ? `video-${Date.now()}.mp4` : `photo-${Date.now()}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (galleryItems.length <= 1 || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now(), lastDx: 0 };
    suppressNextBackdropClickRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1 || galleryItems.length <= 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'h' : 'v';
    }
    if (start.locked !== 'h') return;

    start.lastDx = dx;
    suppressNextBackdropClickRef.current = true;
    const atBoundary = (dx > 0 && !canGoPrev) || (dx < 0 && !canGoNext);
    setDragOffsetX(atBoundary ? dx * 0.3 : dx);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) {
      setDragOffsetX(0);
      return;
    }
    const endTouch = e.changedTouches?.[0];
    const dx = endTouch ? endTouch.clientX - start.x : start.lastDx;
    const dy = endTouch ? endTouch.clientY - start.y : 0;
    const isHorizontal = start.locked === 'h' || (!start.locked && Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.1);
    if (!isHorizontal) {
      setDragOffsetX(0);
      return;
    }
    const elapsed = Math.max(1, Date.now() - start.time);
    const shouldAdvance = Math.abs(dx) > 48 || (Math.abs(dx) > 22 && elapsed < 220);
    if (shouldAdvance) {
      if (dx < 0 && canGoNext) goNext();
      else if (dx > 0 && canGoPrev) goPrev();
    }
    setDragOffsetX(0);
  };

  return (
    <div
      data-lightbox-gallery="true"
      className="fixed inset-0 h-[100dvh] z-[9999] bg-black flex flex-col justify-between p-2 sm:p-4 pt-[max(env(safe-area-inset-top),8px)] pb-[max(env(safe-area-inset-bottom),12px)] overscroll-contain select-none"
      onClick={() => {
        if (suppressNextBackdropClickRef.current) {
          suppressNextBackdropClickRef.current = false;
          return;
        }
        onClose();
      }}
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between px-2 sm:px-4 py-2 z-10 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col text-white min-w-0 pr-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-sm sm:text-base truncate">
              {activeSender || (activeIsVideo ? 'Video' : currentItem.isSticker ? 'Sticker' : 'Photo')}
            </span>
            {galleryItems.length > 1 && (
              <span
                data-testid="lightbox-counter"
                className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/15 text-white/90 shrink-0"
              >
                {activeIndex + 1} / {galleryItems.length}
              </span>
            )}
          </div>
          {activeTimestamp && (
            <span className="text-xs text-white/60 truncate">{activeTimestamp}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            disabled={!activeSrc}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 transition-colors cursor-pointer"
            title={activeIsVideo ? 'Download video' : 'Download photo'}
          >
            <Download size={20} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            title="Close"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Main Stage (supports horizontal touch swipe + arrow navigation) */}
      <div
        data-testid="lightbox-stage"
        className="relative flex-1 w-full flex items-center justify-center px-0 sm:px-14 min-h-0 overflow-hidden touch-pan-y"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={(e) => {
          e.stopPropagation();
          if (suppressNextBackdropClickRef.current) {
            suppressNextBackdropClickRef.current = false;
            return;
          }
          onClose();
        }}
      >
        {galleryItems.length > 1 && canGoPrev && (
          <button
            type="button"
            aria-label="Previous media"
            onClick={(e) => { e.stopPropagation(); goPrev(); }}
            className="hidden sm:flex absolute left-3 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
          >
            <ChevronLeft size={24} />
          </button>
        )}

        <div
          className="flex items-center justify-center max-w-full max-h-full"
          style={{
            transform: dragOffsetX ? `translate3d(${dragOffsetX}px, 0, 0)` : undefined,
            transition: dragOffsetX ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {!activeSrc ? (
            <div className="text-white/70 text-sm px-6 py-10">Loading media...</div>
          ) : activeIsVideo ? (
            <video
              key={currentItem.id}
              src={activeSrc}
              controls
              autoPlay
              playsInline
              className="w-full max-w-[min(100%,760px)] max-h-[72dvh] h-auto object-contain sm:rounded-xl cursor-default"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <img
              key={currentItem.id}
              src={activeSrc}
              alt={activeCaption || 'Full screen view'}
              draggable={false}
              className={`w-full max-w-[min(100%,760px)] max-h-[72dvh] h-auto object-contain sm:rounded-xl cursor-default ${
                currentItem.isSticker ? 'p-4 bg-white/[0.04] rounded-2xl' : ''
              }`}
              onClick={(e) => e.stopPropagation()}
            />
          )}
        </div>

        {galleryItems.length > 1 && canGoNext && (
          <button
            type="button"
            aria-label="Next media"
            onClick={(e) => { e.stopPropagation(); goNext(); }}
            className="hidden sm:flex absolute right-3 z-20 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      {/* Bottom Caption + Gallery Thumbnail Strip */}
      <div className="flex flex-col gap-2 z-10 shrink-0" onClick={(e) => e.stopPropagation()}>
        {activeCaption && (
          <div className="max-w-2xl mx-auto w-full px-4 py-2.5 bg-black/60 backdrop-blur-md rounded-2xl border border-white/10 text-white text-center text-sm sm:text-base shadow-xl">
            <p className="leading-relaxed whitespace-pre-wrap">{activeCaption}</p>
          </div>
        )}

        {galleryItems.length > 1 && (
          <div
            ref={thumbRailRef}
            className="flex items-center gap-1.5 overflow-x-auto max-w-2xl mx-auto w-full px-2 py-1 scrollbar-none justify-start sm:justify-center"
          >
            {galleryItems.map((item, idx) => {
              const thumbSrc = resolvedUrls[item.id] || item.src;
              const isCurrent = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={`View item ${idx + 1}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`relative w-11 h-11 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                    isCurrent
                      ? 'border-[#21c063] scale-105 opacity-100'
                      : 'border-white/15 opacity-55 hover:opacity-85'
                  }`}
                >
                  {thumbSrc ? (
                    item.isVideo ? (
                      <div className="w-full h-full bg-black/70 flex items-center justify-center text-white">
                        <Film size={16} />
                      </div>
                    ) : (
                      <img src={thumbSrc} alt="" draggable={false} className="w-full h-full object-cover" />
                    )
                  ) : (
                    <div className="w-full h-full bg-white/10" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
