import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Sliders, Sparkles, Send, Download, Trash2, X, Image as ImageIcon, Plus } from 'lucide-react';
import type { Chat, StudioMoment } from '../../types';
import { getMedia } from '../../utils/storage';
import { getMessageDateKey } from '../../utils/dates';
import { CameraCaptureModal } from '../CameraCaptureModal';

export interface UnifiedMomentItem {
  id: string;
  kind: 'generated' | 'curated' | 'raw' | 'edited';
  chatId?: string;
  chatName?: string;
  mediaId?: string;
  inlineUrl?: string;
  caption?: string;
  location?: string;
  dateKey: string;
  createdAtMs: number;
  studioMomentId?: string;
}

interface MomentsTabProps {
  chats: Chat[];
  studioMoments: StudioMoment[];
  initialFilterChatId?: string;
  onEditPhoto: (item: UnifiedMomentItem, dataUrl: string) => void;
  onCuratePhoto: (item: UnifiedMomentItem, dataUrl: string) => void;
  onSendToChat: (item: UnifiedMomentItem, dataUrl: string) => void;
  onDeleteStudioMoment: (id: string) => void;
  onAddRawPhotos: (files: FileList) => void;
}

export const MomentsTab: React.FC<MomentsTabProps> = ({
  chats,
  studioMoments,
  initialFilterChatId,
  onEditPhoto,
  onCuratePhoto,
  onSendToChat,
  onDeleteStudioMoment,
  onAddRawPhotos,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | 'generated' | 'curated' | 'raw' | 'edited'>('all');
  const [chatFilter, setChatFilter] = useState<string>(initialFilterChatId || 'all');
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<UnifiedMomentItem | null>(null);
  const [showCamera, setShowCamera] = useState(false);

  const items = useMemo<UnifiedMomentItem[]>(() => {
    const out: UnifiedMomentItem[] = [];

    // 1. Studio moments (curated / raw / edited)
    for (const m of studioMoments || []) {
      const chat = m.chatId ? chats.find((c) => c.id === m.chatId) : undefined;
      out.push({
        id: `studio_${m.id}`,
        kind: m.kind,
        chatId: m.chatId,
        chatName: chat?.name,
        mediaId: m.mediaId,
        caption: m.caption,
        location: m.location,
        dateKey: m.dateKey,
        createdAtMs: Date.parse(m.createdAt) || 0,
        studioMomentId: m.id,
      });
    }

    // 2. Existing AI-generated images from ALL persona chats (zero duplicate storage!)
    for (const chat of chats || []) {
      for (const msg of chat.messages || []) {
        if (msg.isDeleted || msg.isEvent) continue;
        const isPhoto = msg.attachment?.type === 'image' || Boolean(msg.image);
        if (!isPhoto) continue;
        // Include all generated persona photos directly without duplicating blobs
        if (msg.sender !== 'other') continue;
        const mediaId = msg.mediaId || msg.attachment?.mediaId;
        const inlineUrl =
          (msg.image && (msg.image.startsWith('data:') || msg.image.startsWith('http'))) ? msg.image
          : (msg.attachment?.data && msg.attachment.data.startsWith('data:')) ? msg.attachment.data
          : undefined;
        if (!mediaId && !inlineUrl) continue;
        out.push({
          id: `msg_${chat.id}_${msg.id}`,
          kind: 'generated',
          chatId: chat.id,
          chatName: chat.name,
          mediaId,
          inlineUrl,
          caption: msg.text,
          dateKey: getMessageDateKey(msg) || '',
          createdAtMs: msg.timestampEpoch || 0,
        });
      }
    }

    return out
      .filter((it) => (kindFilter === 'all' ? true : it.kind === kindFilter))
      .filter((it) => (chatFilter === 'all' ? true : it.chatId === chatFilter))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [chats, studioMoments, kindFilter, chatFilter]);

  useEffect(() => {
    let cancelled = false;
    const missing = items.filter((it) => it.mediaId && !resolvedUrls[it.mediaId] && !it.inlineUrl).slice(0, 60);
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
        setResolvedUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [items]);

  const getUrl = (item: UnifiedMomentItem): string | undefined =>
    item.inlineUrl || (item.mediaId ? resolvedUrls[item.mediaId] : undefined);

  const handleDownload = (item: UnifiedMomentItem) => {
    const url = getUrl(item);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `wassap-${item.kind}-${item.dateKey || Date.now()}.jpg`;
    a.click();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Compact Filter Bar */}
      <div className="px-3 py-2 border-b app-border space-y-2 shrink-0">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {([
            ['all', 'All'],
            ['generated', 'Generated'],
            ['curated', 'Curated'],
            ['edited', 'Edited'],
            ['raw', 'Raw'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKindFilter(id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer border ${
                kindFilter === id
                  ? 'bg-[#00a884] border-[#00a884] text-white'
                  : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter moments by companion"
            value={chatFilter}
            onChange={(e) => setChatFilter(e.target.value)}
            className="flex-1 min-w-0 sm:flex-initial sm:min-w-[210px] px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary outline-none focus:border-[#00a884]"
          >
            <option value="all" className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">All companions & uploads</option>
            {chats.filter((c) => !c.isGroup).map((c) => (
              <option key={c.id} value={c.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                {c.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowCamera(true)}
            aria-label="Open Camera Studio"
            title="Capture moment with Camera Studio"
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border app-border text-primary flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Camera size={13} /> Camera
          </button>

          <label className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-[#00a884]/15 text-[#008069] dark:text-[#21c063] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#00a884]/25">
            <Plus size={13} /> Add photos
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

      {/* Grid */}
      <div className="flex-1 overflow-y-auto p-2.5 sm:p-3">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-2.5">
            <div className="w-12 h-12 rounded-2xl bg-[#00a884]/12 text-[#00a884] flex items-center justify-center">
              <ImageIcon size={24} />
            </div>
            <p className="text-[14px] font-semibold text-primary">No moments here yet</p>
            <p className="text-[12px] text-secondary max-w-[260px]">
              AI photos from your chats appear here automatically. You can also drop phone photos to edit or curate.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-1.5 sm:gap-2">
            {items.map((item) => {
              const url = getUrl(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => url && setSelected(item)}
                  className="relative aspect-[3/4] rounded-xl overflow-hidden bg-black/20 border app-border group cursor-pointer"
                >
                  {url ? (
                    <img src={url} alt={item.caption || item.kind} className="w-full h-full object-cover" loading="lazy" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-secondary text-[10px]">
                      ...
                    </div>
                  )}
                  <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-white text-[9px] font-medium uppercase tracking-wide">
                    {item.kind === 'generated' ? 'AI' : item.kind}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Action Sheet */}
      {selected && (() => {
        const url = getUrl(selected);
        if (!url) return null;
        return (
          <div
            className="fixed inset-0 z-[4800] bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelected(null);
            }}
          >
            <div className="w-full max-w-[400px] app-panel rounded-t-2xl sm:rounded-2xl border app-border overflow-hidden">
              <div className="relative bg-black flex items-center justify-center max-h-[52dvh]">
                <img src={url} alt={selected.caption || 'Moment'} className="max-h-[52dvh] w-auto object-contain" />
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close moment preview"
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-secondary">
                  <span className="truncate font-medium text-primary">
                    {selected.chatName || 'Uploaded'} {selected.dateKey ? `· ${selected.dateKey}` : ''}
                  </span>
                  <span className="uppercase px-1.5 py-0.5 rounded bg-[#00a884]/12 text-[#00a884] text-[10px] font-semibold">
                    {selected.kind}
                  </span>
                </div>
                {selected.caption && (
                  <p className="text-[12px] text-secondary line-clamp-2">{selected.caption}</p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onEditPhoto(selected, url);
                      setSelected(null);
                    }}
                    className="py-2 rounded-xl bg-[#00a884] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sliders size={14} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCuratePhoto(selected, url);
                      setSelected(null);
                    }}
                    className="py-2 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <Sparkles size={14} /> Curate
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSendToChat(selected, url);
                      setSelected(null);
                    }}
                    className="py-2 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <Send size={14} /> Send
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(selected)}
                    className="py-2 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <Download size={14} /> Save file
                  </button>
                </div>
                {selected.studioMomentId && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteStudioMoment(selected.studioMomentId!);
                      setSelected(null);
                    }}
                    className="w-full py-2 rounded-xl border border-red-500/35 text-red-500 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-red-500/10"
                  >
                    <Trash2 size={13} /> Delete from Studio
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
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
