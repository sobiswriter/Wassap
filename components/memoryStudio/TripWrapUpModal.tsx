import React, { useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../../utils/backStack';
import { Camera, X, Upload, BookOpen, Loader2, Check, Sparkles } from 'lucide-react';
import { CameraCaptureModal } from '../CameraCaptureModal';
import type {
  AppSettings,
  Chat,
  DiaryPhotoMoment,
  MemoryBubble,
  StudioMoment,
  TripRecord,
  UserProfile,
} from '../../types';
import { getMedia, saveMedia } from '../../utils/storage';
import { compressImage } from '../../utils/imageCompressor';
import { generateTripDiaryEntry } from '../../services/geminiService';
import {
  TRIP_WRAPUP_MAX_POLAROIDS,
  TRIP_WRAPUP_MAX_PHOTOS_PER_CALL,
} from '../../utils/tripWrapUp';

interface PickablePhoto {
  id: string;
  mediaId?: string;
  dataUrl: string;
  caption?: string;
  selected: boolean;
}

interface TripWrapUpModalProps {
  trip: TripRecord;
  chats: Chat[];
  user: UserProfile;
  settings: AppSettings;
  studioMoments: StudioMoment[];
  onClose: () => void;
  onSaveTripDiary: (chatId: string, entry: MemoryBubble, trip: TripRecord) => void;
  onOpenDiaryEntry: (chatId: string, entryId: string) => void;
}

export const TripWrapUpModal: React.FC<TripWrapUpModalProps> = ({
  trip,
  chats,
  user,
  settings,
  studioMoments,
  onClose,
  onSaveTripDiary,
  onOpenDiaryEntry,
}) => {
  const defaultChat =
    chats.find((c) => trip.chatIds.includes(c.id)) ||
    chats.find((c) => !c.isGroup) ||
    chats[0];
  const [targetChatId, setTargetChatId] = useState(defaultChat?.id || '');
  const [notes, setNotes] = useState(trip.notes || '');
  const [creativity, setCreativity] = useState(0.85);
  const [photos, setPhotos] = useState<PickablePhoto[]>([]);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedEntry, setSavedEntry] = useState<{ chatId: string; entryId: string } | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useBackHandler(true, () => {
    if (showCamera) return false;
    if (generating) return false;
    onClose();
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const relevantMoments = studioMoments.filter(
        (m) => m.tripId === trip.id || (m.dateKey >= trip.startDate && m.dateKey <= trip.endDate)
      );
      const chatCandidates: Array<{ id: string; mediaId?: string; url?: string; caption?: string }> = [];
      for (const chat of chats) {
        if (trip.chatIds.length > 0 && !trip.chatIds.includes(chat.id)) continue;
        for (const msg of chat.messages || []) {
          if (msg.isDeleted || msg.isEvent || msg.sender !== 'other') continue;
          const isPhoto = msg.attachment?.type === 'image' || Boolean(msg.image);
          if (!isPhoto) continue;
          const d = msg.date || '';
          if (d && (d < trip.startDate || d > trip.endDate)) continue;
          chatCandidates.push({
            id: `msg_${msg.id}`,
            mediaId: msg.mediaId || msg.attachment?.mediaId,
            url: msg.image && msg.image.startsWith('data:') ? msg.image : undefined,
            caption: msg.text,
          });
        }
      }

      const loaded: PickablePhoto[] = [];
      for (const m of relevantMoments.slice(0, 12)) {
        const data = await getMedia(m.mediaId).catch(() => null);
        if (data) loaded.push({ id: m.id, mediaId: m.mediaId, dataUrl: data, caption: m.caption, selected: true });
      }
      for (const c of chatCandidates.slice(0, 8)) {
        const data = c.url || (c.mediaId ? await getMedia(c.mediaId).catch(() => null) : null);
        if (data) loaded.push({ id: c.id, mediaId: c.mediaId, dataUrl: data, caption: c.caption, selected: loaded.length < 10 });
      }
      if (!cancelled) setPhotos(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [trip.id]);

  const handleUpload = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: PickablePhoto[] = [];
    for (const f of Array.from(files).slice(0, 20)) {
      try {
        const dataUrl = await compressImage(f, 1024, 0.8);
        added.push({
          id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          dataUrl,
          selected: true,
        });
      } catch {}
    }
    if (added.length > 0) setPhotos((prev) => [...prev, ...added]);
  };

  const selectedPhotos = photos.filter((p) => p.selected);
  const targetChat = chats.find((c) => c.id === targetChatId);
  const chunkCount = Math.max(1, Math.ceil(selectedPhotos.length / TRIP_WRAPUP_MAX_PHOTOS_PER_CALL));

  const handleGenerate = async () => {
    if (!targetChat) return;
    setGenerating(true);
    setErrorMsg('');
    try {
      const res = await generateTripDiaryEntry({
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
        trip,
        userNotes: notes.trim() || undefined,
        photos: selectedPhotos.map((p) => ({ id: p.id, dataUrl: p.dataUrl, caption: p.caption })),
        temperature: creativity,
        settings,
      });

      if (!res.ok || !res.text) {
        setErrorMsg(res.error || 'Could not generate Trip Diary.');
        return;
      }

      // Attach up to 8 selected photos as authentic Diary Polaroid moments
      const polaroids: DiaryPhotoMoment[] = [];
      const tilts = [-2.5, 1.8, -1.2, 2.4, -2.0, 1.5, -1.6, 2.1];
      for (let i = 0; i < Math.min(TRIP_WRAPUP_MAX_POLAROIDS, selectedPhotos.length); i++) {
        const p = selectedPhotos[i];
        const mediaId = `diary-photo-trip-${Date.now()}-${i}`;
        try {
          await saveMedia(mediaId, p.dataUrl);
          polaroids.push({
            id: `dp_trip_${Date.now()}_${i}`,
            mediaId,
            caption: p.caption?.slice(0, 80),
            takenLabel: trip.location,
            frameStyle: 'polaroid',
            rotation: tilts[i % tilts.length],
            afterParagraph: i,
            createdAt: new Date().toISOString(),
          });
        } catch {}
      }

      const entryId = `trip_diary_${Date.now().toString(36)}`;
      const entry: MemoryBubble = {
        id: entryId,
        chatId: targetChat.id,
        title: trip.title,
        startDate: trip.startDate,
        endDate: trip.endDate || trip.startDate,
        summary: res.text,
        createdAt: new Date().toISOString(),
        entryType: 'trip',
        location: trip.location,
        tags: ['trip'],
        photoMoments: polaroids.length > 0 ? polaroids : undefined,
      };
      onSaveTripDiary(targetChat.id, entry, trip);
      setSavedEntry({ chatId: targetChat.id, entryId });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Trip Diary wrap-up failed.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      data-modal="trip-wrapup"
      className="fixed inset-0 z-[4800] bg-black/70 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !generating) onClose();
      }}
    >
      <div className="w-full max-w-[540px] max-h-[92dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-primary truncate">
              Wrap Up · {trip.title}
            </h2>
            <p className="text-[11px] text-secondary truncate">
              Gemini 4 Hydrogen · Multi-photo Diary
            </p>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={onClose}
            aria-label="Close trip wrap-up"
            className="w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {savedEntry ? (
            <div className="py-6 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#00a884]/15 text-[#00a884] flex items-center justify-center">
                <Check size={24} />
              </div>
              <h3 className="text-[15px] font-semibold text-primary">Trip Diary saved!</h3>
              <p className="text-[12px] text-secondary max-w-[300px] mx-auto">
                Your trip memory and Polaroids are waiting inside Diary Studio under the Trips filter, and a tile was added to Active Memory.
              </p>
              <button
                type="button"
                onClick={() => onOpenDiaryEntry(savedEntry.chatId, savedEntry.entryId)}
                className="px-5 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <BookOpen size={15} /> Open in Diary Studio
              </button>
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="wrapup-persona" className="block text-[12px] font-medium text-secondary mb-1">
                  Written by
                </label>
                <select
                  id="wrapup-persona"
                  value={targetChatId}
                  onChange={(e) => setTargetChatId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary outline-none focus:border-[#00a884]"
                >
                  {chats.filter((c) => !c.isGroup).map((c) => (
                    <option key={c.id} value={c.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[12px] font-medium text-secondary">
                    Photos ({selectedPhotos.length} selected{selectedPhotos.length > TRIP_WRAPUP_MAX_PHOTOS_PER_CALL ? ` · ${chunkCount} safe passes` : ''})
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowCamera(true)}
                      aria-label="Capture trip photo with camera"
                      className="px-2 py-1 rounded-lg border app-border text-[11px] font-medium text-primary flex items-center gap-1 cursor-pointer"
                    >
                      <Camera size={12} /> Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="px-2.5 py-1 rounded-lg border app-border text-[11px] font-medium text-primary flex items-center gap-1 cursor-pointer"
                    >
                      <Upload size={12} /> Add photos
                    </button>
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </div>
                {photos.length === 0 ? (
                  <p className="text-[11px] text-secondary rounded-xl border border-dashed app-border p-3 text-center">
                    No photos loaded yet — upload trip photos above, or write from your notes below.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
                    {photos.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setPhotos((prev) =>
                            prev.map((x) => (x.id === p.id ? { ...x, selected: !x.selected } : x))
                          )
                        }
                        className={`relative aspect-square rounded-lg overflow-hidden border-2 cursor-pointer ${
                          p.selected ? 'border-[#21c063]' : 'border-transparent opacity-50'
                        }`}
                      >
                        <img src={p.dataUrl} alt={p.caption || 'Trip photo'} className="w-full h-full object-cover" />
                        {p.selected && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#21c063] text-white flex items-center justify-center">
                            <Check size={10} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="wrapup-notes" className="block text-[12px] font-medium text-secondary mb-1">
                  Highlights &amp; notes <span className="opacity-70">(optional)</span>
                </label>
                <textarea
                  id="wrapup-notes"
                  rows={3}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Anything funny that happened, favorite food, how the sunset felt..."
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-[#00a884] resize-none"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-secondary">Expressiveness</span>
                  <span className="text-primary tabular-nums">{creativity.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Trip Diary expressiveness"
                  min={0.2}
                  max={1.3}
                  step={0.05}
                  value={creativity}
                  onChange={(e) => setCreativity(Number(e.target.value))}
                  className="w-full accent-[#00a884] cursor-pointer"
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

        {!savedEntry && (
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
              disabled={generating || !targetChat}
              onClick={() => void handleGenerate()}
              className="flex-1 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-65"
            >
              {generating ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Writing Trip Diary...
                </>
              ) : (
                <>
                  <Sparkles size={15} /> Write Trip Diary
                </>
              )}
            </button>
          </div>
        )}
      </div>
      {showCamera && (
        <CameraCaptureModal
          title={`Capture · ${trip.title}`}
          allowMultiShot={true}
          onCapture={(dataUrl) => {
            setPhotos((prev) => [
              ...prev,
              { id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, dataUrl, selected: true },
            ]);
          }}
          onCaptureMultiple={(items) => {
            setPhotos((prev) => [
              ...prev,
              ...items.map((item, idx) => ({
                id: `up_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
                dataUrl: item.dataUrl,
                selected: true,
              })),
            ]);
          }}
          onClose={() => setShowCamera(false)}
        />
      )}
    </div>
  );
};
