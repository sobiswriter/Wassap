import React, { useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import {
  X,
  Home,
  Plus,
  Trash2,
  Camera,
  Check,
  Bell,
  Loader2,
  RotateCcw,
  Send,
} from 'lucide-react';
import type {
  Chat,
  HomeBoardItem,
  HomeLifeConfig,
  HomeRoomConfig,
  HomeTypeId,
} from '../types';
import {
  DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS,
  HOME_BOARD_MAX_ITEMS,
  HOME_CHECKIN_COOLDOWN_PRESETS,
  HOME_COMM_STYLE_OPTIONS,
  HOME_INDICATOR_OPTIONS,
  HOME_PROXIMITY_OPTIONS,
  HOME_QUIRK_PRESETS,
  HOME_TYPES,
  HOME_VIBE_OPTIONS,
  MAX_HOME_CHECKIN_COOLDOWN_HOURS,
  MIN_HOME_CHECKIN_COOLDOWN_HOURS,
  createDefaultHomeLife,
  formatHomeCheckInCooldown,
  getDefaultRoomsForHomeType,
  getHomeRoomPhotoMediaId,
  getHomeVisualMode,
  resolveHomeCheckInCooldownHours,
} from '../utils/homeLife';
import { compressImage } from '../utils/imageCompressor';
import { deleteMedia, getMedia, saveMedia } from '../utils/storage';
import { CameraCaptureModal } from './CameraCaptureModal';

interface OurHomeModalProps {
  chat: Chat;
  onClose: () => void;
  onSave: (chatId: string, config: HomeLifeConfig) => void;
  onTestCheckIn?: (
    chatId: string,
    draftConfig: HomeLifeConfig
  ) => Promise<{ ok: boolean; kind?: 'text' | 'voice'; error?: string }>;
}

export const OurHomeModal: React.FC<OurHomeModalProps> = ({
  chat,
  onClose,
  onSave,
  onTestCheckIn,
}) => {
  const [draft, setDraft] = useState<HomeLifeConfig>(() => {
    const base = chat.homeLife
      ? {
          ...chat.homeLife,
          vibes: [...(chat.homeLife.vibes || [])],
          quirks: [...(chat.homeLife.quirks || [])],
          rooms: (chat.homeLife.rooms || []).map((r) => ({ ...r })),
          board: (chat.homeLife.board || []).map((b) => ({ ...b })),
        }
      : createDefaultHomeLife('1bhk');
    return base;
  });

  const [roomThumbs, setRoomThumbs] = useState<Record<string, string>>({});
  const [newRoomName, setNewRoomName] = useState('');
  const [newQuirk, setNewQuirk] = useState('');
  const [newBoardItem, setNewBoardItem] = useState('');
  const [photoBusyRoomId, setPhotoBusyRoomId] = useState<string | null>(null);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [previewRoom, setPreviewRoom] = useState<{ name: string; note?: string; src: string } | null>(null);
  const [cameraRoomId, setCameraRoomId] = useState<string | null>(null);

  useBackHandler(true, () => {
    if (cameraRoomId) return false;
    if (previewRoom) {
      setPreviewRoom(null);
      return false;
    }
    onClose();
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [isTestingNudge, setIsTestingNudge] = useState(false);
  const [testNudgeResult, setTestNudgeResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [customCooldownInput, setCustomCooldownInput] = useState<string>(() =>
    String(resolveHomeCheckInCooldownHours(chat.homeLife))
  );

  const activeCooldownHours = resolveHomeCheckInCooldownHours(draft);

  const setCooldownHours = (hours: number) => {
    const clamped = Math.min(
      MAX_HOME_CHECKIN_COOLDOWN_HOURS,
      Math.max(MIN_HOME_CHECKIN_COOLDOWN_HOURS, Math.round(hours * 100) / 100)
    );
    setDraft((prev) => ({ ...prev, autoCheckInCooldownHours: clamped }));
    setCustomCooldownInput(String(clamped));
  };

  const handleTestNudgeClick = async () => {
    if (!onTestCheckIn || isTestingNudge) return;
    setIsTestingNudge(true);
    setTestNudgeResult(null);
    try {
      const res = await onTestCheckIn(chat.id, {
        ...draft,
        autoCheckInCooldownHours: activeCooldownHours,
      });
      if (res.ok) {
        setTestNudgeResult({
          ok: true,
          message: `Test ${res.kind === 'voice' ? 'voice ' : ''}nudge sent — check the chat (real cooldown untouched).`,
        });
      } else {
        setTestNudgeResult({
          ok: false,
          message: res.error || 'Could not send test nudge right now.',
        });
      }
    } catch {
      setTestNudgeResult({
        ok: false,
        message: 'Could not send test nudge right now.',
      });
    } finally {
      setIsTestingNudge(false);
    }
  };

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        draft.rooms
          .filter((r) => Boolean(r.photoMediaId))
          .map(async (r) => {
            const data = r.photoMediaId ? await getMedia(r.photoMediaId).catch(() => null) : null;
            return [r.id, data] as const;
          })
      );
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const [id, data] of entries) {
        if (data) map[id] = data;
      }
      setRoomThumbs((prev) => ({ ...map, ...prev }));
    })();
    return () => {
      cancelled = true;
    };
  }, [chat.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (cameraRoomId) return; // CameraCaptureModal handles its own Escape
        if (previewRoom) setPreviewRoom(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, previewRoom, cameraRoomId]);

  const enabledRooms = draft.rooms.filter((r) => r.enabled && r.name.trim());
  const previewMode = getHomeVisualMode(draft);
  const proximityMeta = HOME_PROXIMITY_OPTIONS.find((p) => p.id === draft.proximity) || HOME_PROXIMITY_OPTIONS[0];

  const updateRoom = (roomId: string, patch: Partial<HomeRoomConfig>) => {
    setDraft((prev) => {
      const nextRooms = prev.rooms.map((r) => (r.id === roomId ? { ...r, ...patch } : r));
      const validIds = new Set(nextRooms.filter((r) => r.enabled).map((r) => r.id));
      const fallback = nextRooms.find((r) => r.enabled)?.id;
      return {
        ...prev,
        rooms: nextRooms,
        userRoomId: prev.userRoomId && validIds.has(prev.userRoomId) ? prev.userRoomId : fallback,
        personaRoomId: prev.personaRoomId && validIds.has(prev.personaRoomId) ? prev.personaRoomId : fallback,
      };
    });
  };

  const handleRoomPhotoUpload = async (roomId: string, file?: File) => {
    if (!file) return;
    setErrorMsg('');
    setPhotoBusyRoomId(roomId);
    try {
      const compressed = await compressImage(file, 960, 0.8);
      const mediaId = getHomeRoomPhotoMediaId(chat.id, roomId);
      await saveMedia(mediaId, compressed);
      setRoomThumbs((prev) => ({ ...prev, [roomId]: compressed }));
      setRemovedPhotoIds((prev) => prev.filter((id) => id !== mediaId));
      updateRoom(roomId, { photoMediaId: mediaId });
    } catch {
      setErrorMsg('Could not save that room photo. Try another image.');
    } finally {
      setPhotoBusyRoomId(null);
    }
  };

  const handleRemoveRoomPhoto = (room: HomeRoomConfig) => {
    if (room.photoMediaId) {
      setRemovedPhotoIds((prev) =>
        prev.includes(room.photoMediaId!) ? prev : [...prev, room.photoMediaId!]
      );
    }
    setRoomThumbs((prev) => {
      const next = { ...prev };
      delete next[room.id];
      return next;
    });
    updateRoom(room.id, { photoMediaId: undefined });
  };

  const handleAddRoom = () => {
    const clean = newRoomName.trim().slice(0, 32);
    if (!clean || draft.rooms.length >= 12) return;
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'room';
    const id = `${slug}-${Date.now().toString(36).slice(-4)}`;
    setDraft((prev) => ({
      ...prev,
      rooms: [...prev.rooms, { id, name: clean, enabled: true }],
    }));
    setNewRoomName('');
  };

  const handleSelectHomeType = (homeType: HomeTypeId) => {
    setDraft((prev) => ({ ...prev, homeType }));
  };

  const handleResetRoomsToPreset = () => {
    const nextRooms = getDefaultRoomsForHomeType(draft.homeType);
    const oldPhotos = draft.rooms.map((r) => r.photoMediaId).filter(Boolean) as string[];
    if (oldPhotos.length) {
      setRemovedPhotoIds((prev) => Array.from(new Set([...prev, ...oldPhotos])));
    }
    setRoomThumbs({});
    setDraft((prev) => ({
      ...prev,
      rooms: nextRooms,
      userRoomId: nextRooms[0]?.id,
      personaRoomId: nextRooms[1]?.id || nextRooms[0]?.id,
    }));
  };

  const toggleVibe = (vibe: string) => {
    setDraft((prev) => {
      const exists = prev.vibes.includes(vibe);
      return {
        ...prev,
        vibes: exists
          ? prev.vibes.filter((v) => v !== vibe)
          : [...prev.vibes, vibe].slice(0, 5),
      };
    });
  };

  const toggleQuirk = (quirk: string) => {
    setDraft((prev) => {
      const exists = prev.quirks.includes(quirk);
      return {
        ...prev,
        quirks: exists
          ? prev.quirks.filter((q) => q !== quirk)
          : [...prev.quirks, quirk].slice(0, 8),
      };
    });
  };

  const handleAddQuirk = () => {
    const clean = newQuirk.trim().slice(0, 50);
    if (!clean) return;
    if (!draft.quirks.includes(clean)) {
      setDraft((prev) => ({ ...prev, quirks: [...prev.quirks, clean].slice(0, 8) }));
    }
    setNewQuirk('');
  };

  const handleAddBoardItem = () => {
    const clean = newBoardItem.trim().slice(0, 64);
    if (!clean || draft.board.length >= HOME_BOARD_MAX_ITEMS) return;
    const item: HomeBoardItem = {
      id: `hb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      text: clean,
      done: false,
    };
    setDraft((prev) => ({ ...prev, board: [...prev.board, item] }));
    setNewBoardItem('');
  };

  const handleSave = () => {
    for (const id of removedPhotoIds) {
      void deleteMedia(id).catch(() => {});
    }
    onSave(chat.id, {
      ...draft,
      autoCheckInCooldownHours: activeCooldownHours || DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS,
      homeLabel: draft.homeLabel?.trim().slice(0, 40) || undefined,
      household: draft.household?.trim().slice(0, 120) || undefined,
      rules: draft.rules?.trim().slice(0, 160) || undefined,
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div
      data-modal="our-home"
      className="fixed inset-0 z-[4500] flex items-end md:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 md:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Our Home with ${chat.name}`}
        className="w-full max-w-[540px] max-h-[92dvh] bg-white dark:bg-[#0b1014] rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Home size={19} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-primary truncate">
                  Our Home · {chat.name}
                </h2>
                {draft.enabled && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                    {proximityMeta.shortLabel}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-secondary truncate">
                Quiet same-roof mode — no banners, no chat spam
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Our Home"
            className="w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* Master Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={draft.enabled}
            onClick={() => setDraft((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl border text-left transition-colors cursor-pointer ${
              draft.enabled
                ? 'border-amber-500/50 bg-amber-500/10'
                : 'app-border hover:bg-black/[0.03] dark:hover:bg-white/[0.03]'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-primary">Living Together</div>
              <div className="text-[11px] text-secondary mt-0.5 leading-snug">
                {draft.enabled
                  ? `${chat.name} knows you share a home without you reminding every chat.`
                  : `Turn on to share a persistent apartment or house with ${chat.name}.`}
              </div>
            </div>
            <span
              aria-hidden="true"
              className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                draft.enabled ? 'bg-amber-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow" />
            </span>
          </button>

          <div className={draft.enabled ? 'space-y-4' : 'space-y-4 opacity-55'}>
            {/* 4-state Proximity Picker */}
            <div>
              <label className="block text-[12px] font-medium text-secondary mb-1.5">
                Who&apos;s home right now?
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {HOME_PROXIMITY_OPTIONS.map((opt) => {
                  const active = draft.proximity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, proximity: opt.id }))}
                      className={`px-2.5 py-2 rounded-xl border text-center transition-all cursor-pointer min-w-0 ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-primary font-semibold ring-1 ring-amber-500/35'
                          : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="text-[12px] leading-tight truncate">{opt.label}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-secondary mt-1">{proximityMeta.desc}</p>
            </div>

            {/* Current Spots */}
            {enabledRooms.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <div className="min-w-0">
                  <label htmlFor="home-user-room" className="block text-[11px] font-medium text-secondary mb-1">
                    Your spot
                  </label>
                  <select
                    id="home-user-room"
                    value={draft.userRoomId || ''}
                    onChange={(e) => setDraft((prev) => ({ ...prev, userRoomId: e.target.value || undefined }))}
                    className="w-full px-2.5 py-2 rounded-xl border app-border bg-white dark:bg-[#182229] text-[12px] text-primary outline-none focus:border-amber-500"
                  >
                    {enabledRooms.map((r) => (
                      <option key={r.id} value={r.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0">
                  <label htmlFor="home-persona-room" className="block text-[11px] font-medium text-secondary mb-1 truncate">
                    {chat.name}&apos;s spot
                  </label>
                  <select
                    id="home-persona-room"
                    value={draft.personaRoomId || ''}
                    onChange={(e) => setDraft((prev) => ({ ...prev, personaRoomId: e.target.value || undefined }))}
                    className="w-full px-2.5 py-2 rounded-xl border app-border bg-white dark:bg-[#182229] text-[12px] text-primary outline-none focus:border-amber-500"
                  >
                    {enabledRooms.map((r) => (
                      <option key={r.id} value={r.id} className="bg-white text-[#111b21] dark:bg-[#182229] dark:text-white">
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Cozy Home Subtle Indicator + Live Preview */}
            <div className="rounded-2xl border app-border p-3 space-y-2.5">
              <div>
                <div className="text-[12px] font-semibold text-primary">At-home chat cue</div>
                <div className="text-[11px] text-secondary">
                  Subtle cozy shift while both are home; fades back when someone steps out.
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {HOME_INDICATOR_OPTIONS.map((opt) => {
                  const active = draft.indicatorStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, indicatorStyle: opt.id }))}
                      className={`px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-primary font-semibold'
                          : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="text-[11px] leading-tight">{opt.label}</div>
                    </button>
                  );
                })}
              </div>
              <div
                data-home-preview="true"
                className={`rounded-xl px-3 py-2.5 border app-border space-y-1.5 ${
                  previewMode.softTint ? 'home-cozy-tint' : ''
                } ${previewMode.warmFont ? 'home-cozy-font' : ''}`}
                style={{ backgroundColor: 'var(--chat-bg)' }}
              >
                <div
                  className="wa-bubble px-2.5 py-1.5 text-[12px] text-primary w-fit max-w-[85%] shadow-xs"
                  style={{ backgroundColor: 'var(--bubble-other)' }}
                >
                  Kettle&apos;s almost done, bring your mug in?
                </div>
                <div
                  className="wa-bubble px-2.5 py-1.5 text-[12px] text-primary w-fit max-w-[85%] ml-auto shadow-xs"
                  style={{ backgroundColor: 'var(--bubble-me)' }}
                >
                  Coming in two mins
                </div>
              </div>
            </div>

            {/* Home Type & Vibe */}
            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-[12px] font-medium text-secondary">Home type</label>
                  <button
                    type="button"
                    onClick={handleResetRoomsToPreset}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    <RotateCcw size={11} /> Load default rooms
                  </button>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {HOME_TYPES.map((t) => {
                    const active = draft.homeType === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleSelectHomeType(t.id)}
                        className={`px-2.5 py-1.5 rounded-xl border text-[12px] whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer transition-colors ${
                          active
                            ? 'border-amber-500 bg-amber-500/15 text-primary font-semibold'
                            : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                      >
                        <span>{t.emoji}</span>
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <input
                type="text"
                maxLength={40}
                value={draft.homeLabel || ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, homeLabel: e.target.value }))}
                placeholder="Optional nickname (e.g. Our little 1BHK, Indiranagar flat)"
                className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-amber-500"
              />

              <div className="flex flex-wrap gap-1.5">
                {HOME_VIBE_OPTIONS.map((vibe) => {
                  const active = draft.vibes.includes(vibe);
                  return (
                    <button
                      key={vibe}
                      type="button"
                      onClick={() => toggleVibe(vibe)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors ${
                        active
                          ? 'border-amber-500 bg-amber-500 text-[#1c1917]'
                          : 'app-border text-secondary hover:text-primary'
                      }`}
                    >
                      {vibe}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Rooms Checklist + 1-Photo Reference per Room */}
            <div className="space-y-2">
              <div>
                <div className="text-[12px] font-semibold text-primary">Rooms &amp; photo anchors</div>
                <p className="text-[11px] text-secondary">
                  Add 1 optional photo per room (saved locally in browser storage). Photo replies pick only the room you&apos;re in — never all at once.
                </p>
              </div>

              <div className="space-y-2">
                {draft.rooms.map((room) => {
                  const thumb = roomThumbs[room.id];
                  const busy = photoBusyRoomId === room.id;
                  return (
                    <div
                      key={room.id}
                      className="rounded-xl border app-border p-2.5 space-y-2 bg-black/[0.02] dark:bg-white/[0.02]"
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateRoom(room.id, { enabled: !room.enabled })}
                          aria-label={room.enabled ? `Disable ${room.name}` : `Enable ${room.name}`}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer ${
                            room.enabled
                              ? 'bg-amber-500 border-amber-500 text-[#1c1917]'
                              : 'app-border'
                          }`}
                        >
                          {room.enabled && <Check size={12} strokeWidth={3} />}
                        </button>
                        <span className={`text-[13px] font-medium flex-1 min-w-0 truncate ${room.enabled ? 'text-primary' : 'text-secondary line-through'}`}>
                          {room.name}
                        </span>

                        {thumb ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Preview ${room.name} photo`}
                              onClick={() => setPreviewRoom({ name: room.name, note: room.note, src: thumb })}
                              className="w-9 h-9 rounded-lg overflow-hidden border app-border hover:ring-2 hover:ring-amber-500/60 transition-all cursor-pointer shrink-0"
                            >
                              <img
                                src={thumb}
                                alt={`${room.name} photo`}
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <button
                              type="button"
                              aria-label={`Capture ${room.name} with camera`}
                              title="Open Camera Studio"
                              disabled={busy}
                              onClick={() => setCameraRoomId(room.id)}
                              className="p-1.5 rounded-lg border app-border text-primary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer disabled:opacity-50"
                            >
                              <Camera size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => fileInputRefs.current[room.id]?.click()}
                              className="px-2 py-1 rounded-lg border app-border text-[10px] font-medium text-primary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                            >
                              Swap
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${room.name} photo`}
                              onClick={() => handleRemoveRoomPhoto(room)}
                              className="p-1 text-secondary hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={`Capture ${room.name} with camera`}
                              title="Open Camera Studio"
                              disabled={busy}
                              onClick={() => setCameraRoomId(room.id)}
                              className="p-1.5 rounded-lg border app-border text-primary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer disabled:opacity-50"
                            >
                              <Camera size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => fileInputRefs.current[room.id]?.click()}
                              className="px-2 py-1 rounded-lg border app-border text-[11px] font-medium text-primary hover:bg-black/5 dark:hover:bg-white/10 inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              <Plus size={12} />
                              {busy ? 'Saving...' : 'Photo'}
                            </button>
                          </div>
                        )}
                        <input
                          ref={(el) => { fileInputRefs.current[room.id] = el; }}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            void handleRoomPhotoUpload(room.id, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </div>

                      {room.enabled && (
                        <input
                          type="text"
                          maxLength={90}
                          value={room.note || ''}
                          onChange={(e) => updateRoom(room.id, { note: e.target.value })}
                          placeholder="e.g. beige couch, warm lamp"
                          className="w-full px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {draft.rooms.length < 12 && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    maxLength={32}
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddRoom();
                      }
                    }}
                    placeholder="Add custom room (e.g. Terrace)..."
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-xl border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    disabled={!newRoomName.trim()}
                    onClick={handleAddRoom}
                    className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#1c1917] text-[12px] font-semibold disabled:opacity-40 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus size={14} /> Add
                  </button>
                </div>
              )}
            </div>

            {/* Household, Quirks & Rules */}
            <div className="space-y-2.5">
              <div className="text-[12px] font-semibold text-primary">Little details &amp; rituals</div>
              <input
                type="text"
                maxLength={120}
                value={draft.household || ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, household: e.target.value }))}
                placeholder="Household or pets (e.g. Just us two, orange cat named Miso)"
                className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
              />
              <div className="flex flex-wrap gap-1.5">
                {HOME_QUIRK_PRESETS.map((q) => {
                  const active = draft.quirks.includes(q);
                  return (
                    <button
                      key={q}
                      type="button"
                      onClick={() => toggleQuirk(q)}
                      className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-colors ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-primary font-medium'
                          : 'app-border text-secondary hover:text-primary'
                      }`}
                    >
                      {q}
                    </button>
                  );
                })}
                {draft.quirks
                  .filter((q) => !HOME_QUIRK_PRESETS.includes(q))
                  .map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => toggleQuirk(q)}
                      className="px-2.5 py-1 rounded-full text-[11px] border border-amber-500 bg-amber-500/15 text-primary font-medium cursor-pointer"
                    >
                      {q} ×
                    </button>
                  ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={50}
                  value={newQuirk}
                  onChange={(e) => setNewQuirk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddQuirk();
                    }
                  }}
                  placeholder="Add custom ritual or quirk..."
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-xl border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  disabled={!newQuirk.trim()}
                  onClick={handleAddQuirk}
                  className="px-3 py-1.5 rounded-xl border app-border text-primary text-[12px] font-medium disabled:opacity-40 cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
              <input
                type="text"
                maxLength={160}
                value={draft.rules || ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, rules: e.target.value }))}
                placeholder="House rule or quirk (e.g. Never lock the latch before midnight)"
                className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
              />
            </div>

            {/* Tiny Home Board */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-semibold text-primary">Tiny home board</div>
                <span className="text-[11px] text-secondary">{draft.board.length}/{HOME_BOARD_MAX_ITEMS}</span>
              </div>
              <div className="space-y-1.5">
                {draft.board.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 text-[12px] px-2.5 py-1.5 rounded-xl border app-border">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          board: prev.board.map((b) => (b.id === item.id ? { ...b, done: !b.done } : b)),
                        }))
                      }
                      aria-label={item.done ? `Mark ${item.text} pending` : `Mark ${item.text} done`}
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                        item.done ? 'bg-[#00a884] border-[#00a884] text-white' : 'app-border'
                      }`}
                    >
                      {item.done && <Check size={11} strokeWidth={3} />}
                    </button>
                    <span className={`flex-1 min-w-0 truncate ${item.done ? 'line-through text-secondary' : 'text-primary'}`}>
                      {item.text}
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete ${item.text}`}
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, board: prev.board.filter((b) => b.id !== item.id) }))
                      }
                      className="text-secondary hover:text-red-500 p-0.5 cursor-pointer shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
              {draft.board.length < HOME_BOARD_MAX_ITEMS && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    maxLength={64}
                    value={newBoardItem}
                    onChange={(e) => setNewBoardItem(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddBoardItem();
                      }
                    }}
                    placeholder="e.g. Milk & bread, Check gas valve, Laundry..."
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-xl border app-border bg-transparent text-[12px] text-primary placeholder-secondary outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    disabled={!newBoardItem.trim()}
                    onClick={handleAddBoardItem}
                    className="px-3 py-1.5 rounded-xl border app-border text-primary text-[12px] font-medium disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {/* Comm Style */}
            <div>
              <label className="block text-[12px] font-medium text-secondary mb-1.5">Home chat style</label>
              <div className="grid grid-cols-2 gap-2">
                {HOME_COMM_STYLE_OPTIONS.map((opt) => {
                  const active = draft.commStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, commStyle: opt.id }))}
                      className={`px-3 py-2 rounded-xl border text-left cursor-pointer transition-colors ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-primary font-semibold'
                          : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="text-[12px]">{opt.label}</div>
                      <div className="text-[10px] font-normal text-secondary leading-snug mt-0.5">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Opt-In Home Check-Ins (default OFF) */}
            <div className="rounded-xl border app-border p-3 space-y-3">
              <button
                type="button"
                role="switch"
                aria-checked={draft.autoCheckInsEnabled}
                onClick={() =>
                  setDraft((prev) => ({ ...prev, autoCheckInsEnabled: !prev.autoCheckInsEnabled }))
                }
                className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-primary">
                    <Bell size={13} className="text-amber-500 shrink-0" />
                    Cozy Home Check-Ins
                  </div>
                  <p className="text-[10px] text-secondary mt-0.5 leading-snug">
                    Optional everyday nudges (kettle, gas, groceries). Off by default; quiet 00:30–08:00 &amp; {formatHomeCheckInCooldown(activeCooldownHours)} cooldown.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                    draft.autoCheckInsEnabled ? 'bg-amber-500 justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow" />
                </span>
              </button>

              {/* Settable Cooldown */}
              <div className="space-y-2 pt-2 border-t app-border">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="home-checkin-cooldown" className="text-[11px] font-medium text-secondary">
                    Check-in cooldown
                  </label>
                  <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                    Every {formatHomeCheckInCooldown(activeCooldownHours)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HOME_CHECKIN_COOLDOWN_PRESETS.map((hrs) => {
                    const active = Math.abs(activeCooldownHours - hrs) < 0.001;
                    return (
                      <button
                        key={hrs}
                        type="button"
                        onClick={() => setCooldownHours(hrs)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors tabular-nums ${
                          active
                            ? 'border-amber-500 bg-amber-500 text-[#1c1917]'
                            : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                        }`}
                      >
                        {formatHomeCheckInCooldown(hrs)}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="home-checkin-cooldown"
                    type="number"
                    min={MIN_HOME_CHECKIN_COOLDOWN_HOURS}
                    max={MAX_HOME_CHECKIN_COOLDOWN_HOURS}
                    step={0.25}
                    value={customCooldownInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomCooldownInput(raw);
                      const parsed = Number(raw);
                      if (Number.isFinite(parsed) && parsed >= MIN_HOME_CHECKIN_COOLDOWN_HOURS && parsed <= MAX_HOME_CHECKIN_COOLDOWN_HOURS) {
                        setDraft((prev) => ({
                          ...prev,
                          autoCheckInCooldownHours: Math.round(parsed * 100) / 100,
                        }));
                      }
                    }}
                    onBlur={() => setCooldownHours(Number(customCooldownInput) || DEFAULT_HOME_CHECKIN_COOLDOWN_HOURS)}
                    className="w-24 px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-[12px] text-primary outline-none focus:border-amber-500 tabular-nums"
                  />
                  <span className="text-[11px] text-secondary">hours (0.25h–48h)</span>
                </div>
              </div>

              {/* Test Nudge Action */}
              {onTestCheckIn && (
                <div className="pt-2 border-t app-border space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isTestingNudge}
                      onClick={() => void handleTestNudgeClick()}
                      className="flex-1 py-2 px-3 rounded-xl border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-primary text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55 transition-colors"
                    >
                      {isTestingNudge ? (
                        <>
                          <Loader2 size={14} className="animate-spin text-amber-500" />
                          <span>Sending test nudge...</span>
                        </>
                      ) : (
                        <>
                          <Send size={13} className="text-amber-500" />
                          <span>Test Nudge Now</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-secondary leading-snug">
                    Sends a real check-in message immediately without touching your cooldown timer or quiet hours.
                  </p>
                  {testNudgeResult && (
                    <div
                      role="status"
                      className={`text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 ${
                        testNudgeResult.ok
                          ? 'bg-[#21c063]/10 border-[#21c063]/35 text-[#0f6b36] dark:text-[#6ee7a0]'
                          : 'bg-red-500/10 border-red-500/35 text-red-600 dark:text-red-400'
                      }`}
                    >
                      <span>{testNudgeResult.message}</span>
                      {testNudgeResult.ok && (
                        <button
                          type="button"
                          onClick={onClose}
                          className="font-semibold underline shrink-0 cursor-pointer"
                        >
                          View
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {errorMsg && (
              <p className="text-[12px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
                {errorMsg}
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t app-border flex items-center gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] bg-black/[0.02] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border app-border text-primary text-[13px] font-medium cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex-1 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#1c1917] text-[13px] font-semibold cursor-pointer transition-colors"
          >
            Save Our Home
          </button>
        </div>
      </div>

      {previewRoom && (
        <div
          data-modal="room-photo-preview"
          role="dialog"
          aria-modal="true"
          aria-label={`${previewRoom.name} photo preview`}
          className="fixed inset-0 z-[4600] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setPreviewRoom(null);
          }}
        >
          <div className="relative w-full max-w-[460px] rounded-2xl overflow-hidden border border-white/15 bg-[#0b1014] shadow-2xl">
            <img
              src={previewRoom.src}
              alt={`${previewRoom.name} full preview`}
              className="w-full max-h-[72dvh] object-contain bg-black"
            />
            <button
              type="button"
              aria-label="Close room photo preview"
              onClick={() => setPreviewRoom(null)}
              className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/65 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
            >
              <X size={18} />
            </button>
            <div className="px-4 py-3 border-t border-white/10">
              <div className="text-[14px] font-semibold text-white">{previewRoom.name}</div>
              {previewRoom.note?.trim() && (
                <div className="text-[12px] text-white/70 mt-0.5">{previewRoom.note.trim()}</div>
              )}
            </div>
          </div>
        </div>
      )}
      {cameraRoomId && (() => {
        const room = draft.rooms.find((r) => r.id === cameraRoomId);
        return (
          <CameraCaptureModal
            title={room ? `Capture ${room.name}` : 'Capture room photo'}
            chatName={chat.name}
            overlayImageUrl={room ? roomThumbs[room.id] : undefined}
            primaryActionLabel="Use room photo"
            onCapture={(_dataUrl, file) => {
              void handleRoomPhotoUpload(cameraRoomId, file);
            }}
            onClose={() => setCameraRoomId(null)}
          />
        );
      })()}
    </div>
  );
};
