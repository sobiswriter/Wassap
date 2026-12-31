import React, { useEffect, useMemo, useState } from 'react';
import { X, Sparkles, Image as ImageIcon, Compass, Sliders } from 'lucide-react';
import type { AppSettings, Chat, MemoryBubble, StudioMoment, TripRecord, UserProfile } from '../../types';
import { getMedia } from '../../utils/storage';
import { getMessageDateKey } from '../../utils/dates';
import { MomentsTab, type UnifiedMomentItem } from './MomentsTab';
import { TripsTab } from './TripsTab';
import { PhotoEditorCanvas } from './PhotoEditorCanvas';
import { TripWrapUpModal } from './TripWrapUpModal';

export type MemoryStudioTab = 'moments' | 'trips' | 'editor';

interface MemoryStudioModalProps {
  chats: Chat[];
  user: UserProfile;
  settings: AppSettings;
  studioMoments: StudioMoment[];
  trips: TripRecord[];
  dismissedTripKeys: string[];
  initialTab?: MemoryStudioTab;
  initialEditorUrl?: string;
  initialEditorLabel?: string;
  initialEditorCaption?: string;
  initialEditorLocation?: string;
  initialEditorMomentId?: string;
  initialEditorChatId?: string;
  editorRequestNonce?: number;
  onClose: () => void;
  onOpenCurator: (opts?: { chatId?: string; imageUrl?: string; tripId?: string; location?: string }) => void;
  onSaveStudioMoment: (moment: StudioMoment, dataUrl: string) => Promise<void>;
  onReplaceStudioMoment: (momentId: string, dataUrl: string, caption?: string) => Promise<void>;
  onDeleteStudioMoment: (id: string) => void;
  onSendPhotoToChat: (chatId: string, dataUrl: string, caption?: string) => void;
  onSaveTrip: (trip: TripRecord) => void;
  onDeleteTrip: (tripId: string) => void;
  onDismissDetectedTrip: (sourceKey: string) => void;
  onAddRawFiles: (files: FileList) => Promise<void>;
  onSaveTripDiary: (chatId: string, entry: MemoryBubble, trip: TripRecord) => void;
  onOpenDiaryEntry: (chatId: string, entryId: string) => void;
}

export const MemoryStudioModal: React.FC<MemoryStudioModalProps> = ({
  chats,
  user,
  settings,
  studioMoments,
  trips,
  dismissedTripKeys,
  initialTab = 'moments',
  initialEditorUrl,
  initialEditorLabel,
  initialEditorCaption,
  initialEditorLocation,
  initialEditorMomentId,
  initialEditorChatId,
  editorRequestNonce,
  onClose,
  onOpenCurator,
  onSaveStudioMoment,
  onReplaceStudioMoment,
  onDeleteStudioMoment,
  onSendPhotoToChat,
  onSaveTrip,
  onDeleteTrip,
  onDismissDetectedTrip,
  onAddRawFiles,
  onSaveTripDiary,
  onOpenDiaryEntry,
}) => {
  const [tab, setTab] = useState<MemoryStudioTab>(initialTab);
  const [wrapUpTrip, setWrapUpTrip] = useState<TripRecord | null>(null);
  const [editorUrl, setEditorUrl] = useState<string | undefined>(initialEditorUrl);
  const [editorLabel, setEditorLabel] = useState<string>(initialEditorLabel || '');
  const [editorCaption, setEditorCaption] = useState<string>(initialEditorCaption || '');
  const [editorLocation, setEditorLocation] = useState<string>(initialEditorLocation || '');
  const [editorMomentId, setEditorMomentId] = useState<string | undefined>(initialEditorMomentId);
  const [editorChatId, setEditorChatId] = useState<string | undefined>(initialEditorChatId);
  const [showStudioPicker, setShowStudioPicker] = useState(false);
  const [pickerUrls, setPickerUrls] = useState<Record<string, string>>({});

  // Sync editor props even when MemoryStudioModal was already mounted (e.g. clicking Edit from Photo Curator!)
  useEffect(() => {
    if (!editorRequestNonce) return;
    if (initialTab) setTab(initialTab);
    if (initialEditorUrl !== undefined) setEditorUrl(initialEditorUrl);
    if (initialEditorLabel !== undefined) setEditorLabel(initialEditorLabel);
    if (initialEditorCaption !== undefined) setEditorCaption(initialEditorCaption);
    if (initialEditorLocation !== undefined) setEditorLocation(initialEditorLocation);
    setEditorMomentId(initialEditorMomentId);
    setEditorChatId(initialEditorChatId);
  }, [
    editorRequestNonce,
    initialTab,
    initialEditorUrl,
    initialEditorLabel,
    initialEditorCaption,
    initialEditorLocation,
    initialEditorMomentId,
    initialEditorChatId,
  ]);

  const pickerItems = useMemo<UnifiedMomentItem[]>(() => {
    if (!showStudioPicker) return [];
    const out: UnifiedMomentItem[] = [];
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
    for (const chat of chats || []) {
      for (const msg of chat.messages || []) {
        if (msg.isDeleted || msg.isEvent || msg.sender !== 'other') continue;
        const isPhoto = msg.attachment?.type === 'image' || Boolean(msg.image);
        if (!isPhoto) continue;
        const mediaId = msg.mediaId || msg.attachment?.mediaId;
        const inlineUrl =
          msg.image && (msg.image.startsWith('data:') || msg.image.startsWith('http')) ? msg.image
          : msg.attachment?.data && msg.attachment.data.startsWith('data:') ? msg.attachment.data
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
    return out.sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 60);
  }, [showStudioPicker, studioMoments, chats]);

  useEffect(() => {
    if (!showStudioPicker) return;
    let cancelled = false;
    const missing = pickerItems.filter((it) => it.mediaId && !pickerUrls[it.mediaId] && !it.inlineUrl);
    if (!missing.length) return;
    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        missing.map(async (it) => {
          if (!it.mediaId) return;
          const data = await getMedia(it.mediaId).catch(() => null);
          if (data) updates[it.mediaId] = data;
        })
      );
      if (!cancelled && Object.keys(updates).length) {
        setPickerUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => { cancelled = true; };
  }, [showStudioPicker, pickerItems, pickerUrls]);

  const defaultChatId =
    editorChatId || chats.find((c) => !c.isGroup)?.id || chats[0]?.id || '';

  const openItemInEditor = (item: UnifiedMomentItem, dataUrl: string) => {
    setEditorUrl(dataUrl);
    setEditorLabel(item.chatName || 'Moment');
    setEditorCaption(item.caption || '');
    setEditorLocation(item.location || '');
    setEditorMomentId(item.studioMomentId);
    setEditorChatId(item.chatId);
    setTab('editor');
  };

  return (
    <div
      data-modal="memory-studio"
      className="fixed inset-0 z-[4400] bg-white dark:bg-[#0b141a] flex flex-col overflow-hidden"
    >
      {/* Top Bar */}
      <header className="px-3 sm:px-4 pt-[max(env(safe-area-inset-top),10px)] pb-2.5 app-header border-b app-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Memory Studio"
            className="w-9 h-9 rounded-full flex items-center justify-center text-primary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={20} />
          </button>
          <div className="min-w-0">
            <h2 className="text-[15px] sm:text-[16px] font-semibold text-primary truncate">Memory Studio</h2>
            <p className="text-[11px] text-secondary truncate hidden sm:block">
              Photos, trips & local editor
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenCurator({ chatId: defaultChatId })}
          className="px-3 py-1.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[12px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Sparkles size={14} /> Curate
        </button>
      </header>

      {/* Primary Tabs */}
      <nav className="flex border-b app-border app-header shrink-0">
        {([
          { id: 'moments', label: 'Moments', icon: ImageIcon },
          { id: 'trips', label: 'Trips', icon: Compass },
          { id: 'editor', label: 'Editor', icon: Sliders },
        ] as Array<{ id: MemoryStudioTab; label: string; icon: any }>).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 py-2.5 px-2 flex items-center justify-center gap-1.5 text-[12px] sm:text-[13px] font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#00a884] text-[#00a884] dark:text-[#21c063]'
                  : 'border-transparent text-secondary hover:text-primary'
              }`}
            >
              <Icon size={15} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Tab Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {tab === 'moments' && (
          <MomentsTab
            chats={chats}
            studioMoments={studioMoments}
            onEditPhoto={openItemInEditor}
            onCuratePhoto={(item, url) =>
              onOpenCurator({
                chatId: item.chatId || defaultChatId,
                imageUrl: url,
                location: item.location,
              })
            }
            onSendToChat={(item, url) => {
              const targetChatId = item.chatId || defaultChatId;
              if (targetChatId) onSendPhotoToChat(targetChatId, url, item.caption);
            }}
            onDeleteStudioMoment={onDeleteStudioMoment}
            onAddRawPhotos={(files) => {
              void onAddRawFiles(files);
            }}
          />
        )}

        {tab === 'trips' && (
          <TripsTab
            chats={chats}
            trips={trips}
            dismissedTripKeys={dismissedTripKeys}
            studioMoments={studioMoments}
            onSaveTrip={onSaveTrip}
            onDeleteTrip={onDeleteTrip}
            onDismissDetected={onDismissDetectedTrip}
            onOpenCuratorForTrip={(trip) =>
              onOpenCurator({
                chatId: trip.chatIds[0] || defaultChatId,
                tripId: trip.id,
                location: trip.location,
              })
            }
            onWrapUpTrip={(trip) => setWrapUpTrip(trip)}
          />
        )}

        {tab === 'editor' && (
          <PhotoEditorCanvas
            sourceDataUrl={editorUrl}
            sourceLabel={editorLabel}
            initialLocation={editorLocation}
            initialCaption={editorCaption}
            canReplace={Boolean(editorMomentId)}
            onOpenStudioPicker={() => setShowStudioPicker(true)}
            onPickLocalFile={(url) => {
              setEditorUrl(url);
              setEditorLabel('Local photo');
              setEditorMomentId(undefined);
            }}
            onSaveCopy={(url, caption) => {
              void onSaveStudioMoment(
                {
                  id: `mom_edit_${Date.now().toString(36)}`,
                  kind: 'edited',
                  mediaId: `studio_edit_${Date.now()}`,
                  chatId: editorChatId,
                  caption,
                  location: editorLocation || undefined,
                  dateKey: new Date().toISOString().slice(0, 10),
                  createdAt: new Date().toISOString(),
                },
                url
              );
            }}
            onReplace={
              editorMomentId
                ? (url, caption) => {
                    void onReplaceStudioMoment(editorMomentId, url, caption);
                  }
                : undefined
            }
            onSendToChat={(url, caption) => {
              if (defaultChatId) onSendPhotoToChat(defaultChatId, url, caption);
            }}
          />
        )}
      </div>

      {showStudioPicker && (
        <div
          data-modal="studio-editor-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Pick a photo from Studio"
          className="fixed inset-0 z-[4550] bg-black/75 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowStudioPicker(false);
          }}
        >
          <div className="w-full max-w-[560px] max-h-[82dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b app-border flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-[14px] font-semibold text-primary">Pick from Studio</h3>
                <p className="text-[11px] text-secondary">Curated, raw, edited &amp; chat photos</p>
              </div>
              <button
                type="button"
                aria-label="Close Studio picker"
                onClick={() => setShowStudioPicker(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {pickerItems.length === 0 ? (
                <p className="text-[12px] text-secondary text-center py-10">
                  No saved Studio or chat photos yet. Upload one or snap with the camera!
                </p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {pickerItems.map((it) => {
                    const src = it.inlineUrl || (it.mediaId ? pickerUrls[it.mediaId] : undefined);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        disabled={!src}
                        onClick={() => {
                          if (!src) return;
                          openItemInEditor(it, src);
                          setShowStudioPicker(false);
                        }}
                        className="relative aspect-square rounded-xl overflow-hidden border app-border bg-black/10 hover:ring-2 hover:ring-[#00a884] transition-all cursor-pointer disabled:opacity-40"
                      >
                        {src ? (
                          <img src={src} alt={it.caption || it.kind} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full animate-pulse bg-black/15" />
                        )}
                        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/65 text-[9px] font-medium text-white capitalize">
                          {it.kind}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {wrapUpTrip && (
        <TripWrapUpModal
          trip={wrapUpTrip}
          chats={chats}
          user={user}
          settings={settings}
          studioMoments={studioMoments}
          onClose={() => setWrapUpTrip(null)}
          onSaveTripDiary={onSaveTripDiary}
          onOpenDiaryEntry={(chatId, entryId) => {
            setWrapUpTrip(null);
            onOpenDiaryEntry(chatId, entryId);
          }}
        />
      )}
    </div>
  );
};
