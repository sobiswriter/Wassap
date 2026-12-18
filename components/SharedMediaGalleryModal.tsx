import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Play,
  Smile,
} from 'lucide-react';
import { getMedia } from '../utils/storage';
import {
  formatFileSizeLabel,
  type SharedMediaItem,
  type SharedMediaSummary,
  type SharedMediaTab,
} from '../utils/chatMedia';
import { ImageLightboxModal, type LightboxGalleryItem } from './ImageLightboxModal';

interface MediaThumbProps {
  item: SharedMediaItem;
  className?: string;
  onResolved?: (id: string, src: string) => void;
  cachedSrc?: string;
}

const useResolvedMediaSrc = (item: SharedMediaItem, externalCached?: string): string | null => {
  const [src, setSrc] = useState<string | null>(item.inlineSrc || externalCached || null);

  useEffect(() => {
    if (item.inlineSrc && !/^data:audio\//i.test(item.inlineSrc)) {
      setSrc(item.inlineSrc);
      return;
    }
    if (externalCached && !/^data:audio\//i.test(externalCached)) {
      setSrc(externalCached);
      return;
    }
    if (!item.mediaId) {
      setSrc(null);
      return;
    }
    let active = true;
    getMedia(item.mediaId).then(data => {
      if (active && data && !/^data:audio\//i.test(data)) {
        setSrc(data);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [item.id, item.inlineSrc, item.mediaId, externalCached]);

  return src;
};

const StripMediaThumb: React.FC<MediaThumbProps & { onOpen: (tab: SharedMediaTab, resolvedSrc?: string | null) => void }> = ({
  item,
  cachedSrc,
  onOpen,
}) => {
  const resolved = useResolvedMediaSrc(item, cachedSrc);

  return (
    <button
      type="button"
      onClick={() => onOpen(item.category, resolved)}
      className="relative w-[70px] h-[70px] sm:w-[74px] sm:h-[74px] rounded-lg overflow-hidden shrink-0 snap-start bg-black/5 dark:bg-white/5 border app-border hover:opacity-90 active:scale-95 transition-all cursor-pointer flex items-center justify-center group"
      title={item.fileName || item.textSnippet || 'Open shared item'}
    >
      {item.category === 'docs' ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-1.5 bg-[#00a884]/10 text-[#00a884]">
          <FileText size={22} />
          <span className="text-[9px] font-semibold text-primary truncate w-full text-center mt-1 px-0.5">
            {item.fileName || 'Doc'}
          </span>
        </div>
      ) : resolved ? (
        item.isVideo ? (
          <>
            <video src={resolved} muted playsInline className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
              <div className="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center">
                <Play size={11} fill="currentColor" />
              </div>
            </div>
          </>
        ) : (
          <img
            src={resolved}
            alt={item.fileName || 'Shared item'}
            className={`w-full h-full ${item.category === 'stickers' ? 'object-contain p-1.5 bg-black/[0.03] dark:bg-white/[0.04]' : 'object-cover'}`}
            loading="lazy"
          />
        )
      ) : (
        <ImageIcon size={20} className="text-secondary opacity-60" />
      )}

      {(item.isSticker || item.isGif) && (
        <span className="absolute bottom-1 left-1 bg-black/65 text-white text-[8px] font-bold px-1 py-0.2 rounded uppercase tracking-wider">
          {item.isGif ? 'GIF' : 'Sticker'}
        </span>
      )}
    </button>
  );
};

interface SharedMediaStripCardProps {
  summary: SharedMediaSummary;
  onOpenGallery: (initialTab?: SharedMediaTab) => void;
  title?: string;
}

export const SharedMediaStripCard: React.FC<SharedMediaStripCardProps> = ({
  summary,
  onOpenGallery,
  title = 'Media, docs & stickers',
}) => {
  return (
    <div className="mt-2 app-panel px-4 sm:px-6 py-4 shadow-sm border-b app-border space-y-3">
      <button
        type="button"
        onClick={() => onOpenGallery('media')}
        className="w-full min-h-[36px] flex items-center justify-between text-left group cursor-pointer"
      >
        <span className="text-[calc(var(--msg-font-size)-1px)] font-medium text-secondary group-hover:text-primary transition-colors">
          {title}
        </span>
        <span className="flex items-center gap-1 text-[calc(var(--msg-font-size)-1px)] font-medium text-secondary group-hover:text-[#21c063] transition-colors shrink-0">
          <span>{summary.totalCount}</span>
          <ChevronRight size={17} />
        </span>
      </button>

      {summary.stripItems.length > 0 ? (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 touch-pan-x snap-x snap-mandatory scrollbar-thin">
          {summary.stripItems.map(item => (
            <StripMediaThumb
              key={item.id}
              item={item}
              onOpen={(tab) => onOpenGallery(tab)}
            />
          ))}
        </div>
      ) : (
        <div className="flex items-center justify-between text-xs text-secondary/80 py-1">
          <span>No photos, GIFs, docs or stickers shared yet</span>
          <button
            type="button"
            onClick={() => onOpenGallery('media')}
            className="text-[#00a884] font-medium hover:underline cursor-pointer py-1 px-2 shrink-0"
          >
            Browse
          </button>
        </div>
      )}

      {/* Quick category chips */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => onOpenGallery('media')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-[11px] min-h-[36px] sm:min-h-[32px] px-2.5 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.05] text-secondary hover:text-primary transition-colors cursor-pointer min-w-0"
        >
          <ImageIcon size={13} className="text-[#00a884] shrink-0" />
          <span className="truncate">Media ({summary.media.length})</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenGallery('docs')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-[11px] min-h-[36px] sm:min-h-[32px] px-2.5 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.05] text-secondary hover:text-primary transition-colors cursor-pointer min-w-0"
        >
          <FileText size={13} className="text-[#00a884] shrink-0" />
          <span className="truncate">Docs ({summary.docs.length})</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenGallery('stickers')}
          className="inline-flex items-center gap-1.5 text-xs sm:text-[11px] min-h-[36px] sm:min-h-[32px] px-2.5 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.05] text-secondary hover:text-primary transition-colors cursor-pointer min-w-0"
        >
          <Smile size={13} className="text-[#00a884] shrink-0" />
          <span className="truncate">Stickers &amp; GIFs ({summary.stickers.length})</span>
        </button>
      </div>
    </div>
  );
};

interface GalleryTileProps {
  item: SharedMediaItem;
  showChatBadge?: boolean;
  onSelect: (src: string, item: SharedMediaItem) => void;
}

const GalleryVisualTile: React.FC<GalleryTileProps> = ({ item, showChatBadge, onSelect }) => {
  const resolved = useResolvedMediaSrc(item);

  return (
    <button
      type="button"
      onClick={() => resolved && onSelect(resolved, item)}
      disabled={!resolved}
      className="relative aspect-square rounded-lg overflow-hidden bg-black/5 dark:bg-white/5 border app-border group cursor-pointer flex items-center justify-center"
      title={item.textSnippet || item.fileName || item.senderName}
    >
      {resolved ? (
        item.isVideo ? (
          <>
            <video src={resolved} muted playsInline className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-black/25 flex items-center justify-center group-hover:bg-black/35 transition-colors">
              <div className="w-9 h-9 rounded-full bg-black/65 text-white flex items-center justify-center">
                <Film size={16} />
              </div>
            </div>
          </>
        ) : (
          <img
            src={resolved}
            alt={item.fileName || item.category}
            className={`w-full h-full ${item.category === 'stickers' ? 'object-contain p-2 bg-black/[0.02] dark:bg-white/[0.03]' : 'object-cover group-hover:scale-[1.03] transition-transform duration-200'}`}
            loading="lazy"
          />
        )
      ) : (
        <ImageIcon size={24} className="text-secondary opacity-40" />
      )}

      {(item.isGif || item.isSticker) && (
        <span className="absolute top-1.5 left-1.5 bg-black/65 text-white text-[9px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider">
          {item.isGif ? 'GIF' : 'Sticker'}
        </span>
      )}

      {showChatBadge && (
        <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-1.5 py-1 text-[10px] text-white truncate text-left">
          {item.chatName}
        </span>
      )}
    </button>
  );
};

interface SharedMediaGalleryModalProps {
  title: string;
  subtitle?: string;
  summary: SharedMediaSummary;
  initialTab?: SharedMediaTab;
  showChatBadge?: boolean;
  onClose: () => void;
}

export const SharedMediaGalleryModal: React.FC<SharedMediaGalleryModalProps> = ({
  title,
  subtitle,
  summary,
  initialTab = 'media',
  showChatBadge = false,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SharedMediaTab>(initialTab);
  const [lightboxState, setLightboxState] = useState<{
    items: LightboxGalleryItem[];
    initialIndex: number;
  } | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !lightboxState) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, lightboxState]);

  const handleDownloadDoc = async (doc: SharedMediaItem) => {
    let dataUrl = doc.inlineSrc;
    if (!dataUrl && doc.mediaId) {
      dataUrl = (await getMedia(doc.mediaId)) || undefined;
    }
    if (!dataUrl) {
      alert('This document payload is no longer cached locally.');
      return;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = doc.fileName || 'document';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const toLightboxItems = (source: SharedMediaItem[], pickedId: string, pickedSrc: string): { items: LightboxGalleryItem[]; initialIndex: number } => {
    const items: LightboxGalleryItem[] = source.map(it => ({
      id: it.id,
      src: it.id === pickedId ? pickedSrc : it.inlineSrc,
      mediaId: it.mediaId,
      caption: it.category === 'stickers' ? (it.fileName || it.textSnippet) : it.textSnippet,
      senderName: showChatBadge ? `${it.senderName} · ${it.chatName}` : it.senderName,
      timestamp: [it.date, it.timestamp].filter(Boolean).join(' · '),
      isVideo: it.isVideo,
      isSticker: it.isSticker,
      isGif: it.isGif,
    }));
    const idx = Math.max(0, items.findIndex(it => it.id === pickedId));
    return { items, initialIndex: idx };
  };

  const tabs: Array<{ id: SharedMediaTab; label: string; count: number }> = [
    { id: 'media', label: 'Media', count: summary.media.length },
    { id: 'docs', label: 'Docs', count: summary.docs.length },
    { id: 'stickers', label: 'Stickers & GIFs', count: summary.stickers.length },
  ];

  const modal = (
    <div
      data-shared-media-gallery="true"
      className="fixed inset-0 h-[100dvh] z-[4800] bg-[#f0f2f5] dark:bg-[#0b141a] text-primary flex flex-col overscroll-contain animate-in fade-in duration-150"
    >
      {/* Top Bar */}
      <div className="app-header border-b app-border px-2.5 sm:px-4 py-2.5 pt-[max(env(safe-area-inset-top),10px)] flex items-center gap-2 sm:gap-4 shrink-0">
        <button
          type="button"
          aria-label="Close shared media gallery"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-secondary hover:text-primary active:scale-90 transition-all cursor-pointer shrink-0"
        >
          <ArrowLeft size={21} />
        </button>
        <div className="min-w-0">
          <h2 className="text-[calc(var(--msg-font-size)+2px)] font-medium text-primary truncate">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs text-secondary truncate">{subtitle}</p>
          )}
        </div>
      </div>

      {/* Category Tabs */}
      <div className="app-panel border-b app-border grid grid-cols-[1fr_1fr_1.45fr] sm:grid-cols-3 shrink-0">
        {tabs.map(tab => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[46px] py-2.5 px-1 sm:px-2 text-[11px] sm:text-xs font-semibold tracking-tight sm:tracking-wide transition-colors border-b-2 cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap overflow-hidden ${
                isActive
                  ? 'border-[#00a884] text-[#00a884]'
                  : 'border-transparent text-secondary hover:text-primary'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${isActive ? 'bg-[#00a884]/15 text-[#00a884]' : 'bg-black/5 dark:bg-white/5 text-secondary'}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Body Content */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5 pb-[max(env(safe-area-inset-bottom),24px)]">
        <div className="max-w-4xl mx-auto">
          {activeTab === 'media' && (
            summary.media.length === 0 ? (
              <div className="py-16 text-center text-secondary space-y-2">
                <ImageIcon size={36} className="mx-auto opacity-35" />
                <p className="text-sm font-medium text-primary">No shared photos or videos yet</p>
                <p className="text-xs">Photos and videos sent or received in chat will appear here.</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {summary.media.map(item => (
                  <GalleryVisualTile
                    key={item.id}
                    item={item}
                    showChatBadge={showChatBadge}
                    onSelect={(src, picked) =>
                      setLightboxState(toLightboxItems(summary.media, picked.id, src))
                    }
                  />
                ))}
              </div>
            )
          )}

          {activeTab === 'stickers' && (
            summary.stickers.length === 0 ? (
              <div className="py-16 text-center text-secondary space-y-2">
                <Smile size={36} className="mx-auto opacity-35" />
                <p className="text-sm font-medium text-primary">No shared stickers or GIFs yet</p>
                <p className="text-xs">Stickers and GIFs exchanged in conversations will collect here.</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                {summary.stickers.map(item => (
                  <GalleryVisualTile
                    key={item.id}
                    item={item}
                    showChatBadge={showChatBadge}
                    onSelect={(src, picked) =>
                      setLightboxState(toLightboxItems(summary.stickers, picked.id, src))
                    }
                  />
                ))}
              </div>
            )
          )}

          {activeTab === 'docs' && (
            summary.docs.length === 0 ? (
              <div className="py-16 text-center text-secondary space-y-2">
                <FileText size={36} className="mx-auto opacity-35" />
                <p className="text-sm font-medium text-primary">No shared documents yet</p>
                <p className="text-xs">Uploaded documents and files will appear here for quick download.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {summary.docs.map(doc => (
                  <div
                    key={doc.id}
                    className="app-panel border app-border rounded-xl p-3.5 flex items-center justify-between gap-3 shadow-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-lg bg-[#00a884]/15 text-[#00a884] flex items-center justify-center shrink-0">
                        <FileText size={22} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-primary truncate">
                          {doc.fileName || 'Document'}
                        </p>
                        <p className="text-[11px] text-secondary truncate">
                          {formatFileSizeLabel(doc.fileSize)}
                          {showChatBadge ? ` · ${doc.chatName}` : ''}
                          {doc.date ? ` · ${doc.date}` : ''}
                          {doc.timestamp ? ` ${doc.timestamp}` : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDownloadDoc(doc)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#00a884] transition-colors cursor-pointer shrink-0"
                      title="Download document"
                    >
                      <Download size={18} />
                    </button>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );

  const output = (
    <>
      {modal}
      {lightboxState && (
        <ImageLightboxModal
          items={lightboxState.items}
          initialIndex={lightboxState.initialIndex}
          onClose={() => setLightboxState(null)}
        />
      )}
    </>
  );

  if (typeof document === 'undefined') return output;
  return createPortal(output, document.body);
};
