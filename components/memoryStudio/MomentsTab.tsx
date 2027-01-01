import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Sliders,
  Sparkles,
  Send,
  Download,
  Trash2,
  X,
  Image as ImageIcon,
  Plus,
  LayoutGrid,
  Rows3,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Compass,
  Check,
  CheckSquare,
  BookOpen,
} from 'lucide-react';
import type { Chat, MomentArticle, StudioMoment, TripRecord } from '../../types';
import { getMedia } from '../../utils/storage';
import { useBackHandler } from '../../utils/backStack';
import { dataUrlToFile } from '../../utils/curatedCamera';
import { CameraCaptureModal } from '../CameraCaptureModal';
import type { MomentDraftPhoto } from '../../utils/momentArticles';
import {
  MOMENT_KIND_LABELS,
  buildUnifiedMomentsList,
  formatGalleryDateHeading,
  groupMoments,
  type MomentGroupMode,
  type MomentKindFilter,
  type MomentLayoutMode,
  type UnifiedMomentItem,
} from '../../utils/momentsGallery';

export type { UnifiedMomentItem };

interface MomentsTabProps {
  chats: Chat[];
  studioMoments: StudioMoment[];
  trips?: TripRecord[];
  momentArticles?: MomentArticle[];
  allMoments?: UnifiedMomentItem[];
  resolvedUrls?: Record<string, string>;
  onResolvedUrls?: (updates: Record<string, string>) => void;
  initialFilterChatId?: string;
  onEditPhoto: (item: UnifiedMomentItem, dataUrl: string) => void;
  onCuratePhoto: (item: UnifiedMomentItem, dataUrl: string) => void;
  onSendToChat: (item: UnifiedMomentItem, dataUrl: string) => void;
  onDeleteStudioMoment: (id: string) => void;
  onAddRawPhotos: (files: FileList) => void;
  onOpenMomentArticle?: (article: MomentArticle) => void;
  onCreateMomentFromSelection?: (photos: MomentDraftPhoto[], defaultChatId?: string) => void;
}

export const MomentsTab: React.FC<MomentsTabProps> = ({
  chats,
  studioMoments,
  trips = [],
  momentArticles = [],
  allMoments,
  resolvedUrls: externalResolvedUrls,
  onResolvedUrls,
  initialFilterChatId,
  onEditPhoto,
  onCuratePhoto,
  onSendToChat,
  onDeleteStudioMoment,
  onAddRawPhotos,
  onOpenMomentArticle,
  onCreateMomentFromSelection,
}) => {
  const [kindFilter, setKindFilter] = useState<MomentKindFilter>('all');
  const [chatFilter, setChatFilter] = useState<string>(initialFilterChatId || 'all');
  const [groupMode, setGroupMode] = useState<MomentGroupMode>('date');
  const [layoutMode, setLayoutMode] = useState<MomentLayoutMode>('grid');
  const [localResolvedUrls, setLocalResolvedUrls] = useState<Record<string, string>>({});
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [showCamera, setShowCamera] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creatingLoading, setCreatingLoading] = useState(false);

  useBackHandler(viewerIndex !== null, () => setViewerIndex(null));
  useBackHandler(selecting, () => {
    setSelectedIds([]);
    setSelecting(false);
  });

  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextTileClickRef = useRef(false);

  const touchStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    locked?: 'h' | 'v';
    lastDx: number;
  } | null>(null);
  const swipedRef = useRef(false);
  const filmstripRef = useRef<HTMLDivElement>(null);

  const resolvedUrls = externalResolvedUrls ?? localResolvedUrls;

  const baseItems = useMemo<UnifiedMomentItem[]>(
    () => allMoments ?? buildUnifiedMomentsList(chats, studioMoments, trips),
    [allMoments, chats, studioMoments, trips]
  );

  const kindCounts = useMemo(() => {
    const counts: Record<MomentKindFilter, number> = {
      all: 0,
      generated: 0,
      curated: 0,
      edited: 0,
      raw: 0,
    };
    for (const it of baseItems) {
      if (chatFilter !== 'all' && it.chatId !== chatFilter) continue;
      counts.all++;
      counts[it.kind]++;
    }
    return counts;
  }, [baseItems, chatFilter]);

  const filteredItems = useMemo(
    () =>
      baseItems
        .filter((it) => (kindFilter === 'all' ? true : it.kind === kindFilter))
        .filter((it) => (chatFilter === 'all' ? true : it.chatId === chatFilter)),
    [baseItems, kindFilter, chatFilter]
  );

  const groups = useMemo(
    () => groupMoments(filteredItems, groupMode),
    [filteredItems, groupMode]
  );

  // Flat gallery order matches exact visual reading order across active groups
  const flatItems = useMemo(
    () => groups.flatMap((g) => g.items),
    [groups]
  );

  // Resolve visible thumbnails cleanly without duplicating IndexedDB work
  useEffect(() => {
    if (externalResolvedUrls && onResolvedUrls) return;
    let cancelled = false;
    const missing = flatItems
      .filter((it) => it.mediaId && !resolvedUrls[it.mediaId] && !it.inlineUrl)
      .slice(0, 120);
    if (missing.length === 0) return;

    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        missing.map(async (it) => {
          if (!it.mediaId) return;
          try {
            const data = await getMedia(it.mediaId);
            if (data) updates[it.mediaId] = data;
          } catch {}
        })
      );
      if (!cancelled && Object.keys(updates).length > 0) {
        if (onResolvedUrls) onResolvedUrls(updates);
        else setLocalResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [flatItems, externalResolvedUrls, onResolvedUrls, resolvedUrls]);

  // Preload active lightbox item + neighbors instantly
  useEffect(() => {
    if (viewerIndex === null) return;
    let cancelled = false;
    const targets = [viewerIndex, viewerIndex - 1, viewerIndex + 1]
      .filter((i) => i >= 0 && i < flatItems.length)
      .map((i) => flatItems[i])
      .filter((it) => it && it.mediaId && !resolvedUrls[it.mediaId] && !it.inlineUrl);
    if (targets.length === 0) return;
    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        targets.map(async (it) => {
          if (!it.mediaId) return;
          try {
            const data = await getMedia(it.mediaId);
            if (data) updates[it.mediaId] = data;
          } catch {}
        })
      );
      if (!cancelled && Object.keys(updates).length > 0) {
        if (onResolvedUrls) onResolvedUrls(updates);
        else setLocalResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [viewerIndex, flatItems, resolvedUrls, onResolvedUrls]);

  // Auto-center active thumbnail inside viewer filmstrip
  useEffect(() => {
    if (viewerIndex === null) return;
    const strip = filmstripRef.current;
    if (!strip) return;
    const active = strip.children[viewerIndex] as HTMLElement | undefined;
    active?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [viewerIndex]);

  // Clamp viewer index if filters or deletion shorten the list
  useEffect(() => {
    if (viewerIndex === null) return;
    if (flatItems.length === 0) setViewerIndex(null);
    else if (viewerIndex >= flatItems.length) setViewerIndex(flatItems.length - 1);
  }, [viewerIndex, flatItems.length]);

  const canGoPrev = viewerIndex !== null && viewerIndex > 0;
  const canGoNext = viewerIndex !== null && viewerIndex < flatItems.length - 1;

  const goPrev = () => {
    if (canGoPrev) setViewerIndex((i) => (i === null ? null : Math.max(0, i - 1)));
  };
  const goNext = () => {
    if (canGoNext) setViewerIndex((i) => (i === null ? null : Math.min(flatItems.length - 1, i + 1)));
  };

  useEffect(() => {
    if (viewerIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setViewerIndex(null);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [viewerIndex, flatItems.length]);

  const getUrl = (item: UnifiedMomentItem): string | undefined =>
    item.inlineUrl || (item.mediaId ? resolvedUrls[item.mediaId] : undefined);

  const handleDownload = (item: UnifiedMomentItem) => {
    const url = getUrl(item);
    if (!url) return;
    const filename = `wassap-${item.kind}-${item.dateKey || Date.now()}.jpg`;
    try {
      const file = dataUrlToFile(url, filename);
      const blobUrl = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    } catch {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (flatItems.length <= 1 || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now(), lastDx: 0 };
    swipedRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || e.touches.length !== 1 || flatItems.length <= 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!start.locked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      start.locked = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'h' : 'v';
    }
    if (start.locked !== 'h') return;
    start.lastDx = dx;
    swipedRef.current = true;
    const atBoundary = (dx > 0 && !canGoPrev) || (dx < 0 && !canGoNext);
    setDragOffsetX(atBoundary ? dx * 0.28 : dx);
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
    const isHorizontal =
      start.locked === 'h' || (!start.locked && Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.1);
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

  const openViewerForItem = (item: UnifiedMomentItem) => {
    const idx = flatItems.findIndex((x) => x.id === item.id);
    if (idx >= 0) {
      setChromeVisible(true);
      setViewerIndex(idx);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((x) => x !== id);
        if (next.length === 0) setSelecting(false);
        return next;
      }
      return [...prev, id];
    });
  };

  const clearSelection = () => {
    setSelectedIds([]);
    setSelecting(false);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  };

  const handleTilePointerDown = (e: React.PointerEvent, itemId: string) => {
    if (!onCreateMomentFromSelection) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    cancelLongPress();
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      suppressNextTileClickRef.current = true;
      setSelecting(true);
      setSelectedIds((prev) => (prev.includes(itemId) ? prev : [...prev, itemId]));
      try { navigator.vibrate?.(18); } catch {}
    }, 420);
  };

  const handleTilePointerMove = (e: React.PointerEvent) => {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      cancelLongPress();
    }
  };

  const handleTileClick = (item: UnifiedMomentItem) => {
    if (suppressNextTileClickRef.current) {
      suppressNextTileClickRef.current = false;
      return;
    }
    if (selecting) {
      toggleSelectId(item.id);
      return;
    }
    openViewerForItem(item);
  };

  const handleBuildMomentFromSelection = async () => {
    if (!onCreateMomentFromSelection || selectedIds.length === 0 || creatingLoading) return;
    setCreatingLoading(true);
    try {
      const drafts: MomentDraftPhoto[] = [];
      for (const id of selectedIds) {
        const it = baseItems.find((x) => x.id === id);
        if (!it) continue;
        let dataUrl = getUrl(it);
        if (!dataUrl && it.mediaId) {
          dataUrl = (await getMedia(it.mediaId).catch(() => null)) || undefined;
        }
        if (!dataUrl) continue;
        drafts.push({
          id: it.id,
          mediaId: it.mediaId,
          dataUrl,
          caption: it.caption,
          dateKey: it.dateKey || undefined,
          location: it.location,
        });
      }
      if (drafts.length > 0) {
        const firstChatId = baseItems.find((x) => x.id === selectedIds[0])?.chatId;
        clearSelection();
        onCreateMomentFromSelection(drafts, firstChatId || (chatFilter !== 'all' ? chatFilter : undefined));
      }
    } finally {
      setCreatingLoading(false);
    }
  };

  // Resolve cover thumbnails for any saved Moment Articles displayed in the showcase strip
  useEffect(() => {
    if (!momentArticles.length) return;
    const missing = momentArticles
      .map((a) => a.coverMediaId)
      .filter((id): id is string => Boolean(id && !resolvedUrls[id]));
    if (!missing.length) return;
    let cancelled = false;
    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        Array.from(new Set(missing)).map(async (id) => {
          const data = await getMedia(id).catch(() => null);
          if (data) updates[id] = data;
        })
      );
      if (!cancelled && Object.keys(updates).length) {
        if (onResolvedUrls) onResolvedUrls(updates);
        else setLocalResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => { cancelled = true; };
  }, [momentArticles, resolvedUrls, onResolvedUrls]);

  const filteredArticles = useMemo(
    () =>
      momentArticles
        .filter((a) => (chatFilter === 'all' ? true : a.chatId === chatFilter))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [momentArticles, chatFilter]
  );

  const activeItem = viewerIndex !== null ? flatItems[viewerIndex] : null;
  const activeUrl = activeItem ? getUrl(activeItem) : undefined;

  const lightboxNode = activeItem && (
    <div
      data-modal="moments-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Moments gallery viewer"
      className="fixed inset-0 h-[100dvh] z-[4800] bg-[#06090c] text-white flex flex-col justify-between overflow-hidden select-none animate-in fade-in duration-150"
    >
      {/* Top Frosted Chrome */}
      <div
        className={`px-2.5 sm:px-4 pt-[max(env(safe-area-inset-top),10px)] pb-2.5 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent z-20 transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] font-semibold truncate">
              {activeItem.chatName || 'Uploaded moment'}
            </span>
            {flatItems.length > 1 && (
              <span
                data-testid="moments-lightbox-counter"
                className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-white/15 text-white/95 tabular-nums shrink-0"
              >
                {(viewerIndex ?? 0) + 1} / {flatItems.length}
              </span>
            )}
            <span className="hidden sm:inline-flex uppercase text-[9.5px] font-bold tracking-wider px-1.5 py-0.5 rounded bg-[#00a884]/25 text-[#4ade80] shrink-0">
              {MOMENT_KIND_LABELS[activeItem.kind]}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-white/70 truncate mt-0.5">
            {activeItem.dateKey && (
              <span>{formatGalleryDateHeading(activeItem.dateKey)}</span>
            )}
            {activeItem.location && (
              <span className="inline-flex items-center gap-0.5 truncate">
                <MapPin size={10} /> {activeItem.location}
              </span>
            )}
            {activeItem.tripTitle && (
              <span className="inline-flex items-center gap-0.5 truncate text-[#4ade80]">
                <Compass size={10} /> {activeItem.tripTitle}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setViewerIndex(null)}
          aria-label="Close moment preview"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X size={20} />
        </button>
      </div>

      {/* Main Swipeable Stage */}
      <div
        data-testid="moments-lightbox-stage"
        className="relative flex-1 min-h-0 w-full flex items-center justify-center px-1 sm:px-14 overflow-hidden touch-pan-y"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClick={() => {
          if (swipedRef.current) {
            swipedRef.current = false;
            return;
          }
          setChromeVisible((v) => !v);
        }}
      >
        {canGoPrev && (
          <button
            type="button"
            aria-label="Previous moment"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className={`hidden sm:flex absolute left-3 z-20 w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 text-white items-center justify-center backdrop-blur-md transition-opacity cursor-pointer ${
              chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <ChevronLeft size={24} />
          </button>
        )}

        <div
          className="flex items-center justify-center max-w-full max-h-full"
          style={{
            transform: dragOffsetX ? `translate3d(${dragOffsetX}px, 0, 0)` : undefined,
            transition: dragOffsetX ? 'none' : 'transform 190ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {activeUrl ? (
            <img
              key={activeItem.id}
              src={activeUrl}
              alt={activeItem.caption || activeItem.kind}
              draggable={false}
              className="max-w-full max-h-[68dvh] sm:max-h-[72dvh] w-auto h-auto object-contain rounded-lg sm:rounded-2xl shadow-2xl"
            />
          ) : (
            <div className="text-white/60 text-sm py-12">Loading photo...</div>
          )}
        </div>

        {canGoNext && (
          <button
            type="button"
            aria-label="Next moment"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className={`hidden sm:flex absolute right-3 z-20 w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 text-white items-center justify-center backdrop-blur-md transition-opacity cursor-pointer ${
              chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <ChevronRight size={24} />
          </button>
        )}
      </div>

      {/* Bottom Caption + Filmstrip + Action Dock */}
      <div
        className={`px-2.5 sm:px-4 pt-2 pb-[max(env(safe-area-inset-bottom),12px)] bg-gradient-to-t from-black/90 via-black/70 to-transparent space-y-2.5 z-20 transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {activeItem.caption && (
          <p className="max-w-xl mx-auto text-center text-[12.5px] sm:text-[13px] text-white/90 leading-snug line-clamp-2 px-2">
            {activeItem.caption}
          </p>
        )}

        {flatItems.length > 1 && (
          <div
            ref={filmstripRef}
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-2xl mx-auto px-1 py-0.5 justify-start sm:justify-center"
          >
            {flatItems.map((it, idx) => {
              const tUrl = getUrl(it);
              const current = idx === viewerIndex;
              return (
                <button
                  key={it.id}
                  type="button"
                  aria-label={`View moment ${idx + 1}`}
                  onClick={() => setViewerIndex(idx)}
                  className={`w-10 h-12 rounded-lg overflow-hidden shrink-0 border-2 transition-all cursor-pointer bg-white/10 ${
                    current
                      ? 'border-[#21c063] scale-105 opacity-100'
                      : 'border-transparent opacity-50 hover:opacity-85'
                  }`}
                >
                  {tUrl && (
                    <img src={tUrl} alt="" draggable={false} className="w-full h-full object-cover" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="max-w-xl mx-auto flex items-center justify-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled={!activeUrl}
            onClick={() => {
              if (!activeUrl) return;
              onEditPhoto(activeItem, activeUrl);
              setViewerIndex(null);
            }}
            className="flex-1 max-w-[130px] py-2 px-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Sliders size={14} /> Edit
          </button>
          <button
            type="button"
            disabled={!activeUrl}
            onClick={() => {
              if (!activeUrl) return;
              onCuratePhoto(activeItem, activeUrl);
              setViewerIndex(null);
            }}
            className="flex-1 max-w-[130px] py-2 px-2.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Sparkles size={14} /> Curate
          </button>
          <button
            type="button"
            disabled={!activeUrl}
            aria-label="Send moment to chat"
            title="Send to chat"
            onClick={() => {
              if (!activeUrl) return;
              onSendToChat(activeItem, activeUrl);
              setViewerIndex(null);
            }}
            className="w-9 h-9 rounded-xl bg-white/12 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
          >
            <Send size={14} />
          </button>
          <button
            type="button"
            disabled={!activeUrl}
            aria-label="Save file"
            title="Save file"
            onClick={() => handleDownload(activeItem)}
            className="w-9 h-9 rounded-xl bg-white/12 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
          >
            <Download size={14} />
          </button>
          {activeItem.studioMomentId && (
            <button
              type="button"
              aria-label="Delete from Studio"
              title="Delete from Studio"
              onClick={() => {
                onDeleteStudioMoment(activeItem.studioMomentId!);
                if (flatItems.length <= 1) setViewerIndex(null);
              }}
              className="w-9 h-9 rounded-xl bg-red-500/20 hover:bg-red-500/35 text-red-300 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Compact Delicate Gallery Toolbar */}
      <div className="px-3 py-2 border-b app-border space-y-2 shrink-0 bg-white/60 dark:bg-[#0b141a]/80 backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
            {([
              ['all', 'All'],
              ['generated', 'AI'],
              ['curated', 'Curated'],
              ['edited', 'Edited'],
              ['raw', 'Raw'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setKindFilter(id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer border inline-flex items-center gap-1 transition-colors ${
                  kindFilter === id
                    ? 'bg-[#00a884] border-[#00a884] text-white'
                    : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <span>{label}</span>
                {kindCounts[id] > 0 && (
                  <span
                    className={`text-[9.5px] tabular-nums ${
                      kindFilter === id ? 'text-white/85' : 'text-secondary'
                    }`}
                  >
                    {kindCounts[id]}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Gallery layout"
            className="flex items-center rounded-lg border app-border p-0.5 shrink-0"
          >
            <button
              type="button"
              aria-label="Compact grid view"
              aria-pressed={layoutMode === 'grid'}
              onClick={() => setLayoutMode('grid')}
              className={`p-1 rounded-md cursor-pointer transition-colors ${
                layoutMode === 'grid'
                  ? 'bg-[#00a884]/15 text-[#008069] dark:text-[#21c063]'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              aria-label="Editorial cozy view"
              aria-pressed={layoutMode === 'cozy'}
              onClick={() => setLayoutMode('cozy')}
              className={`p-1 rounded-md cursor-pointer transition-colors ${
                layoutMode === 'cozy'
                  ? 'bg-[#00a884]/15 text-[#008069] dark:text-[#21c063]'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Rows3 size={14} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <select
            aria-label="Group moments by"
            value={groupMode}
            onChange={(e) => setGroupMode(e.target.value as MomentGroupMode)}
            className="px-2 py-1.5 rounded-lg border app-border bg-transparent text-[11px] font-medium text-primary outline-none focus:border-[#00a884] shrink-0"
          >
            <option value="date" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">By date</option>
            <option value="all" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">All at once</option>
            <option value="trip" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">By trip</option>
            <option value="companion" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">By person</option>
            <option value="kind" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">By type</option>
          </select>

          <select
            aria-label="Filter moments by companion"
            value={chatFilter}
            onChange={(e) => setChatFilter(e.target.value)}
            className="flex-1 min-w-0 sm:flex-initial sm:min-w-[165px] px-2 py-1.5 rounded-lg border app-border bg-transparent text-[11px] text-primary outline-none focus:border-[#00a884]"
          >
            <option value="all" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">All companions</option>
            {chats.filter((c) => !c.isGroup).map((c) => (
              <option key={c.id} value={c.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                {c.name}
              </option>
            ))}
          </select>

          {onCreateMomentFromSelection && flatItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (selecting) clearSelection();
                else setSelecting(true);
              }}
              aria-label={selecting ? 'Cancel selection' : 'Select photos for Moment'}
              title="Select photos to create a Moment"
              className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                selecting
                  ? 'border-[#00a884] bg-[#00a884] text-white'
                  : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <CheckSquare size={13} />
              <span className="hidden sm:inline">{selecting ? 'Done' : 'Select'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCamera(true)}
            aria-label="Open Camera Studio"
            title="Capture moment with Camera Studio"
            className="px-2 py-1.5 rounded-lg text-[11px] font-semibold border app-border text-primary flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Camera size={13} />
            <span className="hidden sm:inline">Camera</span>
          </button>

          <label className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[#00a884]/15 text-[#008069] dark:text-[#21c063] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#00a884]/25">
            <Plus size={13} />
            <span className="sm:hidden">Add</span>
            <span className="hidden sm:inline">Add photos</span>
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) onAddRawPhotos(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Delicate Grouped / Unified Gallery Stream */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-2.5 sm:px-4 py-3 pb-[max(env(safe-area-inset-bottom),84px)] space-y-5">
        {/* Saved Moments Showcase (magazine/diary visual story cards) */}
        {filteredArticles.length > 0 && !selecting && (
          <section data-section="saved-moments" className="space-y-2.5">
            <div className="flex items-end justify-between gap-2 pb-1 border-b border-black/[0.06] dark:border-white/[0.07]">
              <div className="flex items-center gap-1.5 min-w-0">
                <BookOpen size={14} className="text-[#00a884] shrink-0" />
                <h3 className="text-[13px] sm:text-[14px] font-semibold tracking-tight text-primary truncate">
                  Saved Moments
                </h3>
              </div>
              <span className="text-[10.5px] font-medium text-secondary tabular-nums shrink-0 pb-0.5">
                {filteredArticles.length} {filteredArticles.length === 1 ? 'story' : 'stories'}
              </span>
            </div>
            <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 snap-x snap-mandatory">
              {filteredArticles.map((art) => {
                const cover = art.coverInlineUrl || (art.coverMediaId ? resolvedUrls[art.coverMediaId] : undefined);
                const author = chats.find((c) => c.id === art.chatId)?.name;
                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => onOpenMomentArticle?.(art)}
                    className="relative w-[190px] sm:w-[225px] aspect-[16/11] rounded-2xl overflow-hidden shrink-0 snap-start border app-border bg-[#191614] shadow-sm hover:shadow-md active:scale-[0.98] transition-all text-left group cursor-pointer"
                  >
                    {cover ? (
                      <img
                        src={cover}
                        alt={art.title}
                        className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#0f766e]/60 to-[#111b21]" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                    <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded-full bg-black/50 backdrop-blur-sm text-[9px] font-semibold uppercase tracking-wider text-white/95">
                      {art.photoCount} photos
                    </div>
                    <div className="absolute bottom-0 inset-x-0 p-2.5 space-y-0.5">
                      <p
                        className="text-[13.5px] leading-tight font-semibold text-white line-clamp-2 drop-shadow"
                        style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                      >
                        {art.title}
                      </p>
                      <p className="text-[10px] text-white/80 truncate">
                        {[author, art.dateRangeLabel].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {flatItems.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-6 gap-2.5">
            <div className="w-14 h-14 rounded-2xl bg-[#00a884]/12 text-[#00a884] flex items-center justify-center">
              <ImageIcon size={26} />
            </div>
            <p className="text-[14px] font-semibold text-primary">No moments here yet</p>
            <p className="text-[12px] text-secondary max-w-[260px]">
              AI photos from your chats appear here automatically. Drop phone photos or snap one to start your gallery.
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.key} className="space-y-2.5">
              {/* Delicate Editorial Section Header */}
              <div className="flex items-end justify-between gap-2 pb-1 border-b border-black/[0.06] dark:border-white/[0.07]">
                <div className="min-w-0">
                  <h3 className="text-[13px] sm:text-[14px] font-semibold tracking-tight text-primary truncate">
                    {group.title}
                  </h3>
                  {group.subtitle && group.subtitle !== group.title && (
                    <p className="text-[10.5px] text-secondary truncate">{group.subtitle}</p>
                  )}
                </div>
                <span className="text-[10.5px] font-medium text-secondary tabular-nums shrink-0 pb-0.5">
                  {group.items.length} {group.items.length === 1 ? 'photo' : 'photos'}
                </span>
              </div>

              {layoutMode === 'grid' ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5 sm:gap-2.5">
                  {group.items.map((item) => {
                    const url = getUrl(item);
                    const selIdx = selectedIds.indexOf(item.id);
                    const isSelected = selIdx >= 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onPointerDown={(e) => handleTilePointerDown(e, item.id)}
                        onPointerMove={handleTilePointerMove}
                        onPointerUp={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onContextMenu={(e) => {
                          if (onCreateMomentFromSelection) e.preventDefault();
                        }}
                        onClick={() => handleTileClick(item)}
                        className={`relative aspect-[3/4] rounded-xl overflow-hidden bg-black/10 dark:bg-white/[0.04] group cursor-pointer active:scale-[0.97] transition-all select-none ${
                          isSelected
                            ? 'ring-2 ring-[#00a884] scale-[0.96]'
                            : 'ring-1 ring-black/[0.06] dark:ring-white/[0.08]'
                        }`}
                        title={item.caption || item.location || item.chatName || item.kind}
                      >
                        {url ? (
                          <img
                            src={url}
                            alt={item.caption || item.kind}
                            draggable={false}
                            className={`w-full h-full object-cover transition-transform duration-300 ${
                              isSelected ? 'opacity-85' : 'group-hover:scale-[1.04]'
                            }`}
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full animate-pulse bg-black/10 dark:bg-white/[0.06]" />
                        )}
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-xs text-white text-[8.5px] font-semibold uppercase tracking-wider">
                          {MOMENT_KIND_LABELS[item.kind]}
                        </span>
                        {selecting && (
                          <span
                            className={`absolute top-1.5 right-1.5 min-w-[20px] h-5 px-1 rounded-full text-[10px] font-bold flex items-center justify-center shadow ${
                              isSelected
                                ? 'bg-[#00a884] text-white'
                                : 'bg-black/45 border border-white/70 text-transparent'
                            }`}
                          >
                            {isSelected ? selIdx + 1 : <Check size={10} />}
                          </span>
                        )}
                        {(item.caption || item.tripTitle) && !selecting && (
                          <span className="hidden sm:block absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2 pt-4 pb-1.5 text-[10px] text-white/95 truncate text-left opacity-0 group-hover:opacity-100 transition-opacity">
                            {item.tripTitle ? `✦ ${item.tripTitle}` : item.caption}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                  {group.items.map((item) => {
                    const url = getUrl(item);
                    const selIdx = selectedIds.indexOf(item.id);
                    const isSelected = selIdx >= 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onPointerDown={(e) => handleTilePointerDown(e, item.id)}
                        onPointerMove={handleTilePointerMove}
                        onPointerUp={cancelLongPress}
                        onPointerCancel={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onContextMenu={(e) => {
                          if (onCreateMomentFromSelection) e.preventDefault();
                        }}
                        onClick={() => handleTileClick(item)}
                        className={`rounded-2xl overflow-hidden bg-white dark:bg-[#111b21] border shadow-xs hover:shadow-md transition-all text-left flex flex-col group cursor-pointer active:scale-[0.98] select-none ${
                          isSelected ? 'border-[#00a884] ring-2 ring-[#00a884]/50' : 'app-border'
                        }`}
                      >
                        <div className="relative aspect-[4/5] w-full bg-black/10 dark:bg-white/[0.04] overflow-hidden">
                          {url ? (
                            <img
                              src={url}
                              alt={item.caption || item.kind}
                              draggable={false}
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                              loading="lazy"
                            />
                          ) : (
                            <div className="w-full h-full animate-pulse bg-black/10 dark:bg-white/[0.06]" />
                          )}
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-xs text-white text-[9px] font-semibold uppercase tracking-wider">
                            {MOMENT_KIND_LABELS[item.kind]}
                          </span>
                          {selecting && (
                            <span
                              className={`absolute top-2 right-2 min-w-[22px] h-[22px] px-1 rounded-full text-[10.5px] font-bold flex items-center justify-center shadow ${
                                isSelected
                                  ? 'bg-[#00a884] text-white'
                                  : 'bg-black/45 border border-white/70 text-transparent'
                              }`}
                            >
                              {isSelected ? selIdx + 1 : <Check size={11} />}
                            </span>
                          )}
                        </div>
                        <div className="px-2.5 py-2 space-y-0.5">
                          <p className="text-[11.5px] font-medium text-primary truncate">
                            {item.caption || item.chatName || 'Saved moment'}
                          </p>
                          <div className="flex items-center justify-between gap-1 text-[10px] text-secondary">
                            <span className="truncate">
                              {item.location || item.tripTitle || item.chatName || 'Gallery'}
                            </span>
                            {item.dateKey && (
                              <span className="shrink-0 tabular-nums">
                                {formatGalleryDateHeading(item.dateKey)}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ))
        )}
      </div>

      {selecting && (
        <div
          data-testid="moments-selection-bar"
          className="px-3 py-2.5 border-t app-border app-header flex items-center justify-between gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),10px)] shadow-lg"
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label="Clear selection"
              onClick={clearSelection}
              className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X size={16} />
            </button>
            <span className="text-[12.5px] font-semibold text-primary tabular-nums truncate">
              {selectedIds.length} selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(flatItems.map((it) => it.id))}
              className="text-[11px] font-medium text-[#008069] dark:text-[#21c063] hover:underline cursor-pointer shrink-0"
            >
              All
            </button>
          </div>
          <button
            type="button"
            disabled={selectedIds.length === 0 || creatingLoading}
            onClick={() => void handleBuildMomentFromSelection()}
            className="px-3.5 py-2 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0"
          >
            <Sparkles size={13} />
            <span>{creatingLoading ? 'Loading...' : 'Make Moment'}</span>
          </button>
        </div>
      )}

      {lightboxNode && (typeof document !== 'undefined' ? createPortal(lightboxNode, document.body) : lightboxNode)}

      {showCamera && (
        <CameraCaptureModal
          title="Capture Studio Moment"
          allowMultiShot={true}
          onCapture={(_dataUrl, file) => {
            const dt = new DataTransfer();
            dt.items.add(file);
            onAddRawPhotos(dt.files);
          }}
          onCaptureMultiple={(items) => {
            const dt = new DataTransfer();
            for (const item of items) dt.items.add(item.file);
            onAddRawPhotos(dt.files);
          }}
          onClose={() => setShowCamera(false)}
        />
      )}
    </div>
  );
};
