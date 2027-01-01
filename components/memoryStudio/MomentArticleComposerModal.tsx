import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackHandler } from '../../utils/backStack';
import { X, Sparkles, Loader2, Check, BookOpen } from 'lucide-react';
import type { AppSettings, Chat, MomentArticle, MomentArticleSection, UserProfile } from '../../types';
import { saveMedia } from '../../utils/storage';
import { generateMomentArticleBatches } from '../../services/geminiService';
import {
  MOMENT_ARTICLE_MAX_PHOTOS_PER_CALL,
  formatMomentDateRange,
  hydrateArticleSections,
  type MomentDraftPhoto,
} from '../../utils/momentArticles';

interface MomentArticleComposerModalProps {
  chats: Chat[];
  user: UserProfile;
  settings: AppSettings;
  initialPhotos: MomentDraftPhoto[];
  defaultChatId?: string;
  onSaveArticle: (article: MomentArticle) => void;
  onOpenArticle: (article: MomentArticle) => void;
  onClose: () => void;
}

export const MomentArticleComposerModal: React.FC<MomentArticleComposerModalProps> = ({
  chats,
  user,
  settings,
  initialPhotos,
  defaultChatId,
  onSaveArticle,
  onOpenArticle,
  onClose,
}) => {
  const personaChats = useMemo(() => chats.filter((c) => !c.isGroup), [chats]);
  const initialPersona =
    personaChats.find((c) => c.id === defaultChatId) || personaChats[0] || chats[0];

  const [photos, setPhotos] = useState<MomentDraftPhoto[]>(initialPhotos);
  const [targetChatId, setTargetChatId] = useState(initialPersona?.id || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [generating, setGenerating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [savedArticle, setSavedArticle] = useState<MomentArticle | null>(null);

  useBackHandler(true, () => {
    if (generating) return false;
    onClose();
  });

  const targetChat = chats.find((c) => c.id === targetChatId);
  const batchCount = Math.max(1, Math.ceil(photos.length / MOMENT_ARTICLE_MAX_PHOTOS_PER_CALL));

  const handleCreate = async () => {
    if (!targetChat || photos.length === 0) return;
    setGenerating(true);
    setErrorMsg('');
    setProgressText(`Reading ${photos.length} photo${photos.length === 1 ? '' : 's'}...`);

    try {
      const res = await generateMomentArticleBatches({
        persona: {
          name: targetChat.name,
          role: targetChat.role,
          language: targetChat.language,
          speechStyle: targetChat.speechStyle,
          about: targetChat.about,
          systemInstruction: targetChat.systemInstruction,
          humaneSettings: targetChat.humaneSettings,
        },
        companionName: user?.name && user.name !== 'You' ? user.name : undefined,
        title: title.trim() || undefined,
        description: description.trim() || undefined,
        photos,
        settings,
        onProgress: (cur, total) => {
          setProgressText(
            total > 1
              ? `Curating chapters · pass ${cur}/${total}...`
              : `${targetChat.name} is arranging your Moment...`
          );
        },
      });

      if (!res.ok || res.mergedBatches.length === 0) {
        setErrorMsg(res.error || 'Could not create this Moment right now.');
        return;
      }

      // Reuse existing mediaIds whenever possible so storage stays lean; save inline photos into IndexedDB
      const persistedMap = new Map<string, { mediaId?: string; inlineUrl?: string }>();
      const artId = `mart_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        if (p.mediaId) {
          persistedMap.set(p.id, { mediaId: p.mediaId });
        } else if (p.dataUrl.startsWith('data:')) {
          const mediaId = `moment_art_${artId}_${i}`;
          try {
            await saveMedia(mediaId, p.dataUrl);
            persistedMap.set(p.id, { mediaId });
          } catch {
            persistedMap.set(p.id, { inlineUrl: p.dataUrl });
          }
        } else {
          persistedMap.set(p.id, { inlineUrl: p.dataUrl });
        }
      }

      const sections: MomentArticleSection[] = [];
      for (const batch of res.mergedBatches) {
        const hydrated = hydrateArticleSections(
          batch.parsed.sections,
          batch.batchPhotos,
          persistedMap,
          sections.length
        );
        sections.push(...hydrated);
      }

      const firstPhoto = sections[0]?.photos[0];
      const coverRef = persistedMap.get(photos[0].id);
      const article: MomentArticle = {
        id: artId,
        chatId: targetChat.id,
        title: (title.trim() || res.title || `Moments with ${targetChat.name}`).slice(0, 90),
        subtitle: res.subtitle,
        description: description.trim() || undefined,
        coverMediaId: firstPhoto?.mediaId || coverRef?.mediaId,
        coverInlineUrl: firstPhoto?.inlineUrl || coverRef?.inlineUrl,
        dateRangeLabel: formatMomentDateRange(photos.map((p) => p.dateKey)),
        photoCount: photos.length,
        sections,
        closingNote: res.closingNote,
        mood: res.mood || 'warm',
        createdAt: new Date().toISOString(),
      };

      onSaveArticle(article);
      setSavedArticle(article);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not create Moment.');
    } finally {
      setGenerating(false);
      setProgressText('');
    }
  };

  const modal = (
    <div
      data-modal="moment-composer"
      role="dialog"
      aria-modal="true"
      aria-label="Create Moment"
      className="fixed inset-0 z-[4950] bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !generating) onClose();
      }}
    >
      <div className="w-full max-w-[520px] max-h-[92dvh] app-panel rounded-t-2xl sm:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-primary truncate">
              Create a Moment
            </h2>
            <p className="text-[11px] text-secondary truncate">
              {photos.length} selected photo{photos.length === 1 ? '' : 's'}
              {batchCount > 1 ? ` · ${batchCount} safe passes` : ''} · arranged with captions
            </p>
          </div>
          <button
            type="button"
            disabled={generating}
            aria-label="Close Create Moment"
            onClick={onClose}
            className="w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {savedArticle ? (
            <div className="py-6 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#00a884]/15 text-[#00a884] flex items-center justify-center">
                <Check size={24} />
              </div>
              <h3 className="text-[16px] font-semibold text-primary" style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}>
                &ldquo;{savedArticle.title}&rdquo;
              </h3>
              <p className="text-[12px] text-secondary max-w-[300px] mx-auto">
                Arranged into {savedArticle.sections.length} chapter{savedArticle.sections.length === 1 ? '' : 's'} with {savedArticle.photoCount} photo{savedArticle.photoCount === 1 ? '' : 's'} and captions in {targetChat?.name || 'your persona'}&apos;s voice.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border app-border text-[13px] font-medium text-primary cursor-pointer"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={() => onOpenArticle(savedArticle)}
                  className="px-5 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <BookOpen size={15} /> Open Moment
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Ordered photo strip */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {photos.map((p, idx) => (
                  <div
                    key={p.id}
                    className="relative w-16 h-20 rounded-xl overflow-hidden shrink-0 border app-border bg-black/15"
                  >
                    <img src={p.dataUrl} alt={`Selected ${idx + 1}`} className="w-full h-full object-cover" />
                    <span className="absolute top-1 left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#00a884] text-white text-[9.5px] font-bold flex items-center justify-center tabular-nums shadow">
                      {idx + 1}
                    </span>
                    {photos.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove photo ${idx + 1}`}
                        onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                        className="absolute top-1 right-1 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Persona selector */}
              <div>
                <label htmlFor="moment-persona" className="block text-[12px] font-medium text-secondary mb-1">
                  Written by
                </label>
                <select
                  id="moment-persona"
                  value={targetChatId}
                  onChange={(e) => setTargetChatId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary outline-none focus:border-[#00a884]"
                >
                  {personaChats.map((c) => (
                    <option key={c.id} value={c.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Title (optional) */}
              <div>
                <label htmlFor="moment-title" className="block text-[12px] font-medium text-secondary mb-1">
                  Title <span className="opacity-70">(optional — she can name it)</span>
                </label>
                <input
                  id="moment-title"
                  type="text"
                  maxLength={90}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={`e.g. Weekend in Goa (or let ${targetChat?.name || 'her'} pick)`}
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
              </div>

              {/* Short description (optional) */}
              <div>
                <label htmlFor="moment-desc" className="block text-[12px] font-medium text-secondary mb-1">
                  Short note <span className="opacity-70">(optional)</span>
                </label>
                <textarea
                  id="moment-desc"
                  rows={3}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Any vibe, trip detail, or memory you want woven through the chapters..."
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-[#00a884] resize-none"
                />
              </div>

              {errorMsg && (
                <p className="text-[12px] text-red-500 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
                  {errorMsg}
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!savedArticle && (
          <div className="px-4 py-3 border-t app-border flex items-center gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] bg-black/[0.02] dark:bg-white/[0.02]">
            <button
              type="button"
              disabled={generating}
              onClick={onClose}
              className="px-3.5 py-2.5 rounded-xl border app-border text-primary text-[13px] font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={generating || !targetChat || photos.length === 0}
              onClick={() => void handleCreate()}
              className="flex-1 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-65"
            >
              {generating ? (
                <>
                  <Loader2 size={15} className="animate-spin shrink-0" />
                  <span className="truncate">{progressText || 'Creating Moment...'}</span>
                </>
              ) : (
                <>
                  <Sparkles size={15} className="shrink-0" />
                  <span>Create Moment</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
};
