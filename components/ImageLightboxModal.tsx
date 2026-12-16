import React, { useEffect } from 'react';
import { X, Download } from 'lucide-react';

interface ImageLightboxModalProps {
  src: string;
  caption?: string;
  senderName?: string;
  timestamp?: string;
  isVideo?: boolean;
  onClose: () => void;
}

export const ImageLightboxModal: React.FC<ImageLightboxModalProps> = ({
  src,
  caption,
  senderName,
  timestamp,
  isVideo = false,
  onClose,
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    const link = document.createElement('a');
    link.href = src;
    link.download = isVideo ? `video-${Date.now()}.mp4` : `photo-${Date.now()}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 h-[100dvh] z-[9999] bg-black/95 backdrop-blur-sm flex flex-col justify-between p-2 sm:p-4 pt-[max(env(safe-area-inset-top),8px)] pb-[max(env(safe-area-inset-bottom),12px)] overscroll-contain select-none animate-in fade-in duration-200"
      onClick={onClose}
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between px-2 sm:px-4 py-2 z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col text-white min-w-0 pr-2">
          <span className="font-semibold text-sm sm:text-base truncate">
            {senderName || (isVideo ? 'Video' : 'Photo')}
          </span>
          {timestamp && (
            <span className="text-xs text-white/60 truncate">{timestamp}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <button
            onClick={handleDownload}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            title={isVideo ? "Download video" : "Download photo"}
          >
            <Download size={20} />
          </button>
          <button
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            title="Close"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Main Stage */}
      <div
        className="flex-1 w-full flex items-center justify-center px-0 sm:p-4 min-h-0 overflow-hidden"
        onClick={onClose}
      >
        {isVideo ? (
          <video
            src={src}
            controls
            autoPlay
            playsInline
            className="w-full max-w-[min(100%,760px)] max-h-full h-auto object-contain sm:rounded-xl cursor-default"
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <img
            src={src}
            alt={caption || 'Full screen view'}
            className="w-full max-w-[min(100%,760px)] max-h-full h-auto object-contain sm:rounded-xl cursor-default transition-all duration-300"
            onClick={(e) => e.stopPropagation()}
          />
        )}
      </div>

      {/* Bottom Caption Bar */}
      {caption && (
        <div
          className="max-w-2xl mx-auto w-full px-4 py-3 bg-black/60 backdrop-blur-md rounded-2xl border border-white/10 text-white text-center text-sm sm:text-base shadow-xl mb-2 sm:mb-4 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="leading-relaxed whitespace-pre-wrap">{caption}</p>
        </div>
      )}
    </div>
  );
};
