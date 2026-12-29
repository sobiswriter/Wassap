import React, { useState } from 'react';
import { X, Sparkles, Image as ImageIcon, Compass, Sliders } from 'lucide-react';
import type { AppSettings, Chat, MemoryBubble, StudioMoment, TripRecord, UserProfile } from '../../types';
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
  const [editorChatId, setEditorChatId] = useState<string | undefined>(undefined);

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
      className="fixed inset-0 z-[4400] app-panel flex flex-col overflow-hidden animate-in fade-in duration-150"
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
