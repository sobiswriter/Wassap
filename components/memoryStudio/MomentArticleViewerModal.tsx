import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../../utils/backStack';
import { ArrowLeft, Trash2, Edit3, Check, X, Calendar, Images } from 'lucide-react';
import type { MomentArticle, MomentArticlePhoto } from '../../types';
import { getMedia } from '../../utils/storage';

interface MomentArticleViewerModalProps {
  article: MomentArticle;
  personaName?: string;
  initialUrls?: Record<string, string>;
  onUpdateTitle?: (articleId: string, nextTitle: string) => void;
  onDelete?: (articleId: string) => void;
  onClose: () => void;
}

export const MomentArticleViewerModal: React.FC<MomentArticleViewerModalProps> = ({
  article,
  personaName,
  initialUrls = {},
  onUpdateTitle,
  onDelete,
  onClose,
}) => {
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>(initialUrls);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(article.title);
  const [zoomPhoto, setZoomPhoto] = useState<{ src: string; caption: string; meta?: string } | null>(null);

  useBackHandler(true, () => {
    if (zoomPhoto) {
      setZoomPhoto(null);
      return false;
    }
    if (editingTitle) {
      setEditingTitle(false);
      return false;
    }
    onClose();
  });

  useEffect(() => {
    setTitleDraft(article.title);
  }, [article.title]);

  useEffect(() => {
    let cancelled = false;
    const needed = new Set<string>();
    if (article.coverMediaId && !resolvedUrls[article.coverMediaId]) needed.add(article.coverMediaId);
    for (const sec of article.sections) {
      for (const p of sec.photos) {
        if (p.mediaId && !resolvedUrls[p.mediaId]) needed.add(p.mediaId);
      }
    }
    if (needed.size === 0) return;
    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        Array.from(needed).map(async (id) => {
          const data = await getMedia(id).catch(() => null);
          if (data) updates[id] = data;
        })
      );
      if (!cancelled && Object.keys(updates).length > 0) {
        setResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [article, resolvedUrls]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (zoomPhoto) setZoomPhoto(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [zoomPhoto, onClose]);

  const getPhotoSrc = (p: MomentArticlePhoto) =>
    p.inlineUrl || (p.mediaId ? resolvedUrls[p.mediaId] : undefined);

  const coverSrc =
    article.coverInlineUrl || (article.coverMediaId ? resolvedUrls[article.coverMediaId] : undefined);

  const saveTitle = () => {
    const clean = titleDraft.trim();
    if (clean && clean !== article.title) {
      onUpdateTitle?.(article.id, clean.slice(0, 90));
    }
    setEditingTitle(false);
  };

  const renderPhotoFigure = (p: MomentArticlePhoto, variant: 'feature' | 'pair') => {
    const src = getPhotoSrc(p);
    return (
      <figure
        key={p.photoId}
        className="group rounded-2xl overflow-hidden bg-white dark:bg-[#1a1715] border border-[#e6dccb] dark:border-white/[0.08] shadow-sm transition-shadow hover:shadow-md flex flex-col"
      >
        <button
          type="button"
          disabled={!src}
          onClick={() =>
            src &&
            setZoomPhoto({
              src,
              caption: p.caption,
              meta: [p.location, p.dateKey].filter(Boolean).join(' · ') || undefined,
            })
          }
          className={`w-full overflow-hidden bg-black/10 dark:bg-black/40 cursor-pointer block ${
            variant === 'feature' ? 'aspect-[4/3] sm:aspect-[16/10]' : 'aspect-[4/5]'
          }`}
        >
          {src ? (
            <img
              src={src}
              alt={p.caption}
              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-500"
            />
          ) : (
            <div className="w-full h-full animate-pulse bg-[#e6dccb]/40 dark:bg-white/[0.05]" />
          )}
        </button>
        <figcaption className="px-3.5 py-2.5 text-[12px] sm:text-[12.5px] leading-snug text-[#4f463c] dark:text-[#d6cfc4] italic">
          {p.caption}
        </figcaption>
      </figure>
    );
  };

  const modal = (
    <div
      data-modal="moment-article-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={article.title}
      className="fixed inset-0 h-[100dvh] z-[5000] bg-[#faf6ef] dark:bg-[#12100e] text-[#26201a] dark:text-[#f2ece3] flex flex-col overflow-hidden animate-in fade-in duration-200"
    >
      {/* Top Reader Chrome */}
      <header className="px-2.5 sm:px-5 pt-[max(env(safe-area-inset-top),10px)] pb-2.5 flex items-center justify-between gap-2 border-b border-[#e8decb]/80 dark:border-white/[0.08] bg-[#faf6ef]/90 dark:bg-[#12100e]/90 backdrop-blur-md shrink-0 z-20">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Moment article"
          className="w-9 h-9 rounded-full flex items-center justify-center text-[#5b5044] dark:text-[#c9bfb0] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#8a7965] dark:text-[#a89a88] truncate">
          Moment
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {onUpdateTitle && (
            <button
              type="button"
              aria-label="Rename Moment"
              onClick={() => setEditingTitle((v) => !v)}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#5b5044] dark:text-[#c9bfb0] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <Edit3 size={16} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              aria-label="Delete Moment"
              onClick={() => {
                onDelete(article.id);
                onClose();
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center text-red-600/80 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </header>

      {/* Scrollable Magazine / Diary Article */}
      <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(env(safe-area-inset-bottom),48px)]">
        <article className="max-w-[740px] mx-auto">
          {/* Hero Cover */}
          <div className="relative w-full aspect-[4/3] sm:aspect-[16/9] overflow-hidden bg-[#1e1a16]">
            {coverSrc && (
              <img
                src={coverSrc}
                alt={article.title}
                className="w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/10" />
            <div className="absolute bottom-0 inset-x-0 p-5 sm:p-8 text-white space-y-2">
              {article.mood && (
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/18 backdrop-blur-md text-[10px] font-semibold uppercase tracking-[0.14em] text-white/95">
                  {article.mood}
                </span>
              )}
              {editingTitle ? (
                <div className="flex items-center gap-2 max-w-md">
                  <input
                    type="text"
                    value={titleDraft}
                    maxLength={90}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveTitle();
                      if (e.key === 'Escape') setEditingTitle(false);
                    }}
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-black/55 border border-white/35 text-white text-[20px] sm:text-[26px] outline-none"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                    autoFocus
                  />
                  <button
                    type="button"
                    aria-label="Save title"
                    onClick={saveTitle}
                    className="w-9 h-9 rounded-full bg-[#00a884] text-white flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Check size={16} />
                  </button>
                </div>
              ) : (
                <h1
                  className="text-[24px] sm:text-[34px] leading-[1.15] font-semibold tracking-tight drop-shadow"
                  style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                >
                  {article.title}
                </h1>
              )}
              {article.subtitle && (
                <p
                  className="text-[13.5px] sm:text-[15.5px] text-white/88 italic max-w-xl"
                  style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                >
                  {article.subtitle}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-white/80 pt-1">
                {personaName && <span>By {personaName}</span>}
                {article.dateRangeLabel && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={11} /> {article.dateRangeLabel}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Images size={11} /> {article.photoCount} {article.photoCount === 1 ? 'photo' : 'photos'}
                </span>
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-8 pt-6 sm:pt-8 space-y-9 sm:space-y-11">
            {/* Optional User Preface */}
            {article.description && (
              <blockquote className="pl-4 border-l-2 border-[#00a884]/70 text-[13.5px] sm:text-[14.5px] text-[#5e5246] dark:text-[#bdb3a6] italic leading-relaxed">
                {article.description}
              </blockquote>
            )}

            {/* Curated Sections */}
            {article.sections.map((sec, idx) => (
              <section key={sec.id} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[10.5px] font-semibold tracking-[0.2em] text-[#008069] dark:text-[#4ade80] tabular-nums">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="flex-1 h-px bg-[#e4d9c6] dark:bg-white/[0.1]" />
                  </div>
                  <h2
                    className="text-[20px] sm:text-[24px] leading-snug font-semibold text-[#231d17] dark:text-[#f5efe6]"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    {sec.heading}
                  </h2>
                </div>

                {sec.body && (
                  <p
                    className="text-[15px] sm:text-[16px] leading-[1.8] text-[#3a3129] dark:text-[#ded7cc] whitespace-pre-wrap"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    {sec.body}
                  </p>
                )}

                {sec.photos.length === 1 && renderPhotoFigure(sec.photos[0], 'feature')}

                {sec.photos.length === 2 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {sec.photos.map((p) => renderPhotoFigure(p, 'pair'))}
                  </div>
                )}

                {sec.photos.length >= 3 && (
                  <div className="space-y-3.5">
                    {renderPhotoFigure(sec.photos[0], 'feature')}
                    <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
                      {sec.photos.slice(1).map((p) => renderPhotoFigure(p, 'pair'))}
                    </div>
                  </div>
                )}
              </section>
            ))}

            {/* Closing Sign-Off */}
            {(article.closingNote || personaName) && (
              <footer className="pt-6 pb-8 border-t border-[#e4d9c6] dark:border-white/[0.1] text-center space-y-2">
                {article.closingNote && (
                  <p
                    className="text-[15px] sm:text-[16px] italic text-[#4a3f34] dark:text-[#d8d0c4] max-w-md mx-auto leading-relaxed"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    &ldquo;{article.closingNote}&rdquo;
                  </p>
                )}
                {personaName && (
                  <p className="text-[12px] tracking-[0.12em] uppercase text-[#8a7965] dark:text-[#9f9180]">
                    — {personaName}
                  </p>
                )}
              </footer>
            )}
          </div>
        </article>
      </div>

      {/* Inline Full-Screen Photo Zoom */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[5100] bg-black/95 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            aria-label="Close photo zoom"
            onClick={() => setZoomPhoto(null)}
            className="absolute top-[max(env(safe-area-inset-top),14px)] right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X size={20} />
          </button>
          <img
            src={zoomPhoto.src}
            alt={zoomPhoto.caption}
            className="max-w-full max-h-[78dvh] w-auto h-auto object-contain rounded-xl"
            onClick={(e) => e.stopPropagation()}
          />
          <div className="mt-3 max-w-lg text-center space-y-0.5">
            <p className="text-[13px] text-white/95 italic">{zoomPhoto.caption}</p>
            {zoomPhoto.meta && <p className="text-[11px] text-white/60">{zoomPhoto.meta}</p>}
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
