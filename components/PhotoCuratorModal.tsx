import React, { useEffect, useRef, useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import {
  X,
  Upload,
  Sparkles,
  Loader2,
  Link2,
  Unlink2,
  Sliders,
  Send,
  Volume2,
  Plus,
  Trash2,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Check,
  Bookmark,
  Home,
  Camera,
  Download,
  RotateCcw,
  RefreshCw,
  Undo2,
  Eye,
  Layers,
  Square,
  Image as ImageIcon,
  Pin,
} from 'lucide-react';
import { dataUrlToFile } from '../utils/curatedCamera';
import type {
  AppSettings,
  Chat,
  CuratorSuggestion,
  StudioMoment,
  WardrobePreset,
} from '../types';
import {
  CURATOR_ASPECT_OPTIONS,
  CURATOR_CANDID_POSES,
  CURATOR_FRAMING_OPTIONS,
  CURATOR_QUICK_POSES,
  buildCuratorPrompt,
  buildCuratorReferenceStack,
  pickClosestCuratorAspectRatio,
  resolveCuratorFramingMode,
  type CuratorAspectChoice,
  type CuratorAspectRatio,
  type CuratorFramingMode,
} from '../utils/photoCurator';
import {
  generateCuratedMomentImage,
  generateGeminiVoiceNote,
  resolveAvatarBase64,
  suggestPhotoCuration,
} from '../services/geminiService';
import { getMedia, saveMedia } from '../utils/storage';
import { getAppDateKey } from '../utils/dates';
import { compressImage } from '../utils/imageCompressor';
import { getEnabledRooms } from '../utils/homeLife';
import { CameraCaptureModal } from './CameraCaptureModal';

interface QueuedShot {
  id: string;
  originalUrl: string;
  resultUrl?: string;
  savedMomentId?: string;
  sourceShotId?: string;
  isGeneratedCopy?: boolean;
  hasGeneratedCopy?: boolean;
  width?: number;
  height?: number;
  matchedAspect?: CuratorAspectRatio;
  caption: string;
  placementText: string;
  poseHistory?: string[];
  poseCursor?: number;
  lightingMood: string;
  userInFrame: boolean;
  framingMode?: CuratorFramingMode;
  includePersona: boolean;
  suggestion?: CuratorSuggestion;
  status: 'idle' | 'suggesting' | 'generating' | 'done' | 'error';
  error?: string;
  voicePreviewUrl?: string;
}

function measureImageDimensions(dataUrl: string): Promise<{ width: number; height: number; aspect: CuratorAspectRatio }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      resolve({ width: w, height: h, aspect: pickClosestCuratorAspectRatio(w, h) });
    };
    img.onerror = () => resolve({ width: 0, height: 0, aspect: '3:4' });
    img.src = dataUrl;
  });
}

interface PhotoCuratorModalProps {
  chat: Chat;
  settings: AppSettings;
  studioMoments?: StudioMoment[];
  initialImageUrl?: string;
  initialTripId?: string;
  initialLocation?: string;
  onClose: () => void;
  onSaveStudioMoment: (moment: StudioMoment, dataUrl: string) => Promise<void>;
  onSendToChat: (dataUrl: string, caption?: string) => void;
  onOpenEditor: (dataUrl: string, label?: string, caption?: string, location?: string, momentId?: string) => void;
  onUpdateWardrobePresets: (chatId: string, presets: WardrobePreset[]) => void;
}

export const PhotoCuratorModal: React.FC<PhotoCuratorModalProps> = ({
  chat,
  settings,
  studioMoments = [],
  initialImageUrl,
  initialTripId,
  initialLocation = '',
  onClose,
  onSaveStudioMoment,
  onSendToChat,
  onOpenEditor,
  onUpdateWardrobePresets,
}) => {
  const [shots, setShots] = useState<QueuedShot[]>(() =>
    initialImageUrl
      ? [
          {
            id: `shot_${Date.now()}`,
            originalUrl: initialImageUrl,
            caption: '',
            placementText: '',
            lightingMood: '',
            userInFrame: false,
            includePersona: false,
            status: 'idle',
          },
        ]
      : []
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [location, setLocation] = useState(initialLocation || chat.activeActivitySession?.location || '');
  const [outfitText, setOutfitText] = useState('');
  const [outfitImageUrl, setOutfitImageUrl] = useState<string>('');
  const [extraImageUrl, setExtraImageUrl] = useState<string>('');
  const [chainEnabled, setChainEnabled] = useState(true);
  const [chainRefUrl, setChainRefUrl] = useState<string>('');
  const [chainPinned, setChainPinned] = useState<boolean>(false);
  const [showLookPicker, setShowLookPicker] = useState<boolean>(false);
  useBackHandler(showLookPicker, () => setShowLookPicker(false));
  const [lookPickerUrls, setLookPickerUrls] = useState<Record<string, string>>({});
  const [showQuickPoses, setShowQuickPoses] = useState<boolean>(false);
  const [aspectChoice, setAspectChoice] = useState<CuratorAspectChoice>('auto');
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [showOutfitSection, setShowOutfitSection] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [playingVoice, setPlayingVoice] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [cameraTarget, setCameraTarget] = useState<'scene' | 'outfit' | 'extra' | 'chain' | null>(null);
  const [showOriginalCompare, setShowOriginalCompare] = useState(false);
  const [keepOriginalCopy, setKeepOriginalCopy] = useState(true);

  const batchFileRef = useRef<HTMLInputElement>(null);
  const outfitFileRef = useRef<HTMLInputElement>(null);
  const extraFileRef = useRef<HTMLInputElement>(null);
  const chainFileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const chainRefUrlRef = useRef<string>('');
  const chainPinnedRef = useRef<boolean>(false);
  const batchCancelRef = useRef<boolean>(false);
  const shotsRef = useRef<QueuedShot[]>(shots);

  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);

  useEffect(() => {
    setShowOriginalCompare(false);
  }, [activeIdx]);

  useEffect(() => {
    chainRefUrlRef.current = chainRefUrl;
  }, [chainRefUrl]);

  useEffect(() => {
    chainPinnedRef.current = chainPinned;
  }, [chainPinned]);

  // Lazy-load saved Studio & persona chat photos when the Look Lock Picker opens
  const lookLibraryItems = React.useMemo(() => {
    if (!showLookPicker) return [];
    const items: Array<{ id: string; label: string; mediaId?: string; inlineUrl?: string }> = [];
    for (const m of studioMoments || []) {
      if (m.chatId && m.chatId !== chat.id) continue;
      items.push({ id: `st_${m.id}`, label: m.kind, mediaId: m.mediaId });
    }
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
      items.push({ id: `chat_${msg.id}`, label: 'chat', mediaId, inlineUrl });
    }
    return items.slice(0, 48);
  }, [showLookPicker, studioMoments, chat.id, chat.messages]);

  useEffect(() => {
    if (!showLookPicker) return;
    let cancelled = false;
    const missing = lookLibraryItems.filter((it) => it.mediaId && !lookPickerUrls[it.mediaId] && !it.inlineUrl);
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
        setLookPickerUrls((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => { cancelled = true; };
  }, [showLookPicker, lookLibraryItems, lookPickerUrls]);

  // Measure initialImageUrl dimensions so Auto matches its real aspect ratio right away
  useEffect(() => {
    if (!initialImageUrl) return;
    let cancelled = false;
    void measureImageDimensions(initialImageUrl).then((dims) => {
      if (cancelled || !dims.width) return;
      setShots((prev) =>
        prev.map((s) =>
          s.originalUrl === initialImageUrl && !s.matchedAspect
            ? { ...s, width: dims.width, height: dims.height, matchedAspect: dims.aspect }
            : s
        )
      );
    });
    return () => { cancelled = true; };
  }, [initialImageUrl]);

  const activeShot = shots[activeIdx] || null;
  const presets = chat.wardrobePresets || [];
  const homePhotoRooms = chat.homeLife?.enabled
    ? getEnabledRooms(chat.homeLife).filter((r) => Boolean(r.photoMediaId))
    : [];

  const handleUseHomeRoomPhoto = async (roomId: string, roomName: string, mediaId: string, mode: 'scene' | 'extra') => {
    const dataUrl = await getMedia(mediaId).catch(() => null);
    if (!dataUrl) {
      flashNotice(`Could not load ${roomName} photo`);
      return;
    }
    if (mode === 'scene') {
      const dims = await measureImageDimensions(dataUrl);
      const added: QueuedShot = {
        id: `shot_${Date.now()}_${roomId}`,
        originalUrl: dataUrl,
        width: dims.width,
        height: dims.height,
        matchedAspect: dims.aspect,
        caption: `${roomName} at home`,
        placementText: '',
        lightingMood: '',
        userInFrame: false,
        includePersona: true,
        status: 'idle',
      };
      setShots((prev) => {
        const next = [...prev, added];
        setActiveIdx(prev.length);
        return next;
      });
      if (!location.trim()) setLocation(chat.homeLife?.homeLabel?.trim() || 'Home');
    } else {
      setExtraImageUrl(dataUrl);
      flashNotice(`Attached ${roomName} photo`);
    }
  };

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const flashNotice = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice((c) => (c === msg ? '' : c)), 2500);
  };

  const updateShot = (id: string, patch: Partial<QueuedShot>) => {
    setShots((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleAddFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const added: QueuedShot[] = [];
    for (const file of Array.from(files).slice(0, 12)) {
      try {
        const dataUrl = await compressImage(file, 1280, 0.85);
        const dims = await measureImageDimensions(dataUrl);
        added.push({
          id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          originalUrl: dataUrl,
          width: dims.width,
          height: dims.height,
          matchedAspect: dims.aspect,
          caption: '',
          placementText: '',
          lightingMood: '',
          userInFrame: false,
          includePersona: false,
          status: 'idle',
        });
      } catch {
        // Skip unreadable image
      }
    }
    if (added.length > 0) {
      setShots((prev) => {
        const next = [...prev, ...added];
        setActiveIdx(prev.length);
        return next;
      });
    }
  };

  const readSingleImage = async (file: File | undefined, setter: (url: string) => void) => {
    if (!file) return;
    try {
      const dataUrl = await compressImage(file, 960, 0.82);
      setter(dataUrl);
    } catch {}
  };

  const handleSuggest = async (shot: QueuedShot, options?: { rerollPose?: boolean }) => {
    const rerollPose = Boolean(options?.rerollPose);
    const currentFraming = resolveCuratorFramingMode(shot.framingMode, shot.userInFrame);
    const existingHistory = Array.isArray(shot.poseHistory) ? shot.poseHistory : [];
    const avoidPoses = rerollPose
      ? Array.from(new Set([...existingHistory, shot.placementText.trim()].filter(Boolean))).slice(-6)
      : undefined;

    updateShot(shot.id, { status: 'suggesting', error: undefined });
    const res = await suggestPhotoCuration({
      imageDataUrl: shot.originalUrl,
      personaName: chat.name,
      personaRole: chat.role,
      speechStyle: chat.speechStyle,
      language: chat.language,
      location: location.trim() || undefined,
      previousOutfit: chainEnabled && chainRefUrl ? outfitText.trim() || undefined : undefined,
      framingMode: currentFraming,
      avoidPoses,
      rerollPose,
      settings,
    });
    const sug = res.suggestion;
    const nextFraming: CuratorFramingMode =
      rerollPose || currentFraming === 'candid'
        ? currentFraming
        : sug.personAlreadyInFrame
          ? 'selfie'
          : 'solo';
    const nextPlacement = rerollPose
      ? sug.suggestedPlacement
      : (shot.placementText || sug.suggestedPlacement);
    const mergedHistory = nextPlacement.trim()
      ? Array.from(new Set([...existingHistory, ...(shot.placementText.trim() ? [shot.placementText.trim()] : []), nextPlacement.trim()])).slice(-8)
      : existingHistory;
    const nextCursor = mergedHistory.length > 0 ? Math.max(0, mergedHistory.indexOf(nextPlacement.trim())) : 0;

    updateShot(shot.id, {
      status: shot.resultUrl ? 'done' : 'idle',
      suggestion: sug,
      framingMode: nextFraming,
      userInFrame: nextFraming === 'selfie',
      lightingMood: shot.lightingMood || sug.lightingMood,
      placementText: nextPlacement,
      poseHistory: mergedHistory,
      poseCursor: nextCursor,
      caption: shot.caption || sug.suggestedCaption,
      ...(rerollPose ? { voicePreviewUrl: undefined } : {}),
    });
    if (!outfitText.trim() && sug.suggestedOutfit && !outfitImageUrl) {
      setOutfitText(sug.suggestedOutfit);
    }
    if (rerollPose) flashNotice('New pose ready!');
  };

  const applyPoseChoice = (shot: QueuedShot, pose: string) => {
    const clean = pose.trim();
    if (!clean) return;
    const existingHistory = Array.isArray(shot.poseHistory) ? shot.poseHistory : [];
    const merged = Array.from(new Set([...existingHistory, ...(shot.placementText.trim() ? [shot.placementText.trim()] : []), clean])).slice(-8);
    updateShot(shot.id, {
      placementText: clean,
      poseHistory: merged,
      poseCursor: Math.max(0, merged.indexOf(clean)),
    });
  };

  const stepPoseHistory = (shot: QueuedShot, delta: -1 | 1) => {
    const hist = shot.poseHistory || [];
    if (hist.length < 2) return;
    const cur = typeof shot.poseCursor === 'number' ? shot.poseCursor : hist.length - 1;
    const nextIdx = (cur + delta + hist.length) % hist.length;
    updateShot(shot.id, { placementText: hist[nextIdx], poseCursor: nextIdx });
  };

  const handleHearSuggestion = async (shot: QueuedShot) => {
    const note = shot.suggestion?.personaNote?.trim();
    if (!note) return;
    if (shot.voicePreviewUrl) {
      audioRef.current?.pause();
      const a = new Audio(shot.voicePreviewUrl);
      audioRef.current = a;
      setPlayingVoice(true);
      a.onended = () => setPlayingVoice(false);
      void a.play().catch(() => setPlayingVoice(false));
      return;
    }
    setVoiceLoading(true);
    try {
      const voiceName = chat.voiceSettings?.voiceName || 'Puck';
      const tts = await generateGeminiVoiceNote(
        note,
        voiceName,
        settings,
        { name: chat.name, language: chat.language, speechStyle: chat.speechStyle, role: chat.role },
        chat.voiceSettings
      );
      if (tts?.ok && tts.audioDataUrl) {
        updateShot(shot.id, { voicePreviewUrl: tts.audioDataUrl });
        audioRef.current?.pause();
        const a = new Audio(tts.audioDataUrl);
        audioRef.current = a;
        setPlayingVoice(true);
        a.onended = () => setPlayingVoice(false);
        void a.play().catch(() => setPlayingVoice(false));
      } else {
        flashNotice('Voice unavailable right now');
      }
    } catch {
      flashNotice('Voice unavailable right now');
    } finally {
      setVoiceLoading(false);
    }
  };

  const resolveAspectForShot = async (shot: QueuedShot): Promise<CuratorAspectRatio> => {
    if (aspectChoice !== 'auto') return aspectChoice;
    if (shot.matchedAspect) return shot.matchedAspect;
    const dims = await measureImageDimensions(shot.originalUrl);
    if (dims.width) {
      updateShot(shot.id, { width: dims.width, height: dims.height, matchedAspect: dims.aspect });
    }
    return dims.aspect;
  };

  const handleGenerateShot = async (
    shot: QueuedShot,
    options?: { chainOverride?: string; silentToast?: boolean }
  ): Promise<{ ok: boolean; resultUrl?: string }> => {
    if (!shot.includePersona) {
      const momentId = `mom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      // Save raw moment directly without calling image generation!
      await onSaveStudioMoment(
        {
          id: momentId,
          kind: 'raw',
          mediaId: `studio_media_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          chatId: chat.id,
          tripId: initialTripId,
          caption: shot.caption.trim() || undefined,
          location: location.trim() || undefined,
          dateKey: getAppDateKey(settings),
          includePersona: false,
          userInFrame: shot.userInFrame,
          createdAt: new Date().toISOString(),
        },
        shot.originalUrl
      );
      updateShot(shot.id, { status: 'done', resultUrl: shot.originalUrl, savedMomentId: momentId });
      if (!options?.silentToast) flashNotice('Saved raw photo to Studio!');
      return { ok: true, resultUrl: shot.originalUrl };
    }

    updateShot(shot.id, { status: 'generating', error: undefined });
    try {
      let personaAvatarUrl: string | undefined;
      if (chat.avatar) {
        if (chat.avatar.startsWith('data:image/')) {
          personaAvatarUrl = chat.avatar;
        } else {
          const resolved = await resolveAvatarBase64(chat.avatar);
          if (resolved?.data) {
            personaAvatarUrl = `data:${resolved.mimeType || 'image/jpeg'};base64,${resolved.data}`;
          }
        }
      }

      const activeChainUrl = options?.chainOverride !== undefined ? options.chainOverride : chainRefUrlRef.current;
      const targetAspect = await resolveAspectForShot(shot);
      const framingMode = resolveCuratorFramingMode(shot.framingMode, shot.userInFrame);

      const slots = buildCuratorReferenceStack({
        sceneImage: shot.originalUrl,
        personaAvatar: personaAvatarUrl,
        chainPreviousImage: chainEnabled ? activeChainUrl : undefined,
        outfitImage: outfitImageUrl || undefined,
        extraImage: extraImageUrl || undefined,
        includePersona: true,
        chainEnabled,
      });

      const prompt = buildCuratorPrompt({
        personaName: chat.name,
        slots,
        userInFrame: framingMode === 'selfie',
        framingMode,
        placementText: shot.placementText,
        outfitText: outfitText.trim() || undefined,
        lightingMood: shot.lightingMood || undefined,
        caption: shot.caption.trim() || undefined,
        location: location.trim() || undefined,
        aspectRatio: targetAspect,
      });

      const res = await generateCuratedMomentImage({
        refs: slots,
        prompt,
        aspectRatio: targetAspect,
        imageModel: chat.imageModel || settings.selectedImageModel,
        personaName: chat.name,
        settings,
      });

      if (!res.ok || !res.imageData) {
        updateShot(shot.id, { status: 'error', error: res.error || 'Generation failed.' });
        return { ok: false };
      }

      const momentId = `mom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      // Keep the user's explicitly pinned look untouched; only auto-lock in rolling mode!
      if (chainEnabled && (!chainPinnedRef.current || !chainRefUrlRef.current)) {
        chainRefUrlRef.current = res.imageData;
        setChainRefUrl(res.imageData);
      }

      await onSaveStudioMoment(
        {
          id: momentId,
          kind: 'curated',
          mediaId: `studio_media_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          chatId: chat.id,
          tripId: initialTripId,
          caption: shot.caption.trim() || undefined,
          location: location.trim() || undefined,
          dateKey: getAppDateKey(settings),
          includePersona: true,
          userInFrame: framingMode === 'selfie',
          framingMode,
          outfitText: outfitText.trim() || undefined,
          promptUsed: prompt.slice(0, 600),
          createdAt: new Date().toISOString(),
        },
        res.imageData
      );
      if (keepOriginalCopy) {
        const baseOgId = shot.sourceShotId || shot.id;
        const currentList = shotsRef.current;
        const ogShot = currentList.find((s) => s.id === baseOgId) || shot;
        const generatedShot: QueuedShot = {
          ...ogShot,
          id: `shot_gen_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          originalUrl: ogShot.originalUrl,
          resultUrl: res.imageData,
          savedMomentId: momentId,
          sourceShotId: baseOgId,
          isGeneratedCopy: true,
          hasGeneratedCopy: false,
          matchedAspect: targetAspect,
          framingMode,
          userInFrame: framingMode === 'selfie',
          placementText: shot.placementText,
          lightingMood: shot.lightingMood,
          caption: shot.caption,
          includePersona: true,
          status: 'done',
          error: undefined,
        };
        const updatedBase = currentList.map((s) =>
          s.id === baseOgId
            ? { ...s, status: 'idle' as const, error: undefined, hasGeneratedCopy: true }
            : s.id === shot.id && s.id !== baseOgId
              ? { ...s, status: 'done' as const, error: undefined }
              : s
        );
        // Insert right after the OG and any existing takes of that same OG
        let insertAt = updatedBase.findIndex((s) => s.id === baseOgId) + 1;
        while (insertAt < updatedBase.length && updatedBase[insertAt].sourceShotId === baseOgId) {
          insertAt++;
        }
        const safeInsertAt = insertAt > 0 ? insertAt : updatedBase.length;
        const nextList = [
          ...updatedBase.slice(0, safeInsertAt),
          generatedShot,
          ...updatedBase.slice(safeInsertAt),
        ];
        shotsRef.current = nextList;
        setShots(nextList);
        setActiveIdx(safeInsertAt);
        setShowOriginalCompare(false);
      } else {
        updateShot(shot.id, { status: 'done', resultUrl: res.imageData, savedMomentId: momentId, matchedAspect: targetAspect });
        setShowOriginalCompare(false);
      }
      if (!options?.silentToast) {
        flashNotice(
          keepOriginalCopy
            ? `Added beside OG (${targetAspect}) & saved!`
            : chainEnabled
              ? `Curated (${targetAspect})! Locked for next shot.`
              : `Curated (${targetAspect}) & saved!`
        );
      }
      return { ok: true, resultUrl: res.imageData };
    } catch (err: any) {
      updateShot(shot.id, { status: 'error', error: err?.message || 'Could not generate shot.' });
      return { ok: false };
    }
  };

  const handleUndoShot = (shot: QueuedShot) => {
    const currentList = shotsRef.current;
    if (shot.isGeneratedCopy) {
      const remaining = currentList.filter((s) => s.id !== shot.id);
      const baseOgId = shot.sourceShotId;
      const stillHasCopies = baseOgId ? remaining.some((s) => s.sourceShotId === baseOgId) : false;
      const finalList = remaining.map((s) =>
        baseOgId && s.id === baseOgId ? { ...s, hasGeneratedCopy: stillHasCopies } : s
      );
      const targetIdx = baseOgId
        ? Math.max(0, finalList.findIndex((s) => s.id === baseOgId))
        : Math.max(0, Math.min(activeIdx - 1, finalList.length - 1));
      shotsRef.current = finalList;
      setShots(finalList);
      setActiveIdx(targetIdx);
      setShowOriginalCompare(false);
      flashNotice('Back to original!');
      return;
    }
    updateShot(shot.id, {
      status: 'idle',
      resultUrl: undefined,
      savedMomentId: undefined,
      error: undefined,
    });
    setShowOriginalCompare(false);
    flashNotice('Reverted to original!');
  };

  const handleCurateAll = async () => {
    if (batchProgress) {
      batchCancelRef.current = true;
      return;
    }
    const pendingEntries = shotsRef.current
      .map((shot) => shot)
      .filter((shot) => !shot.isGeneratedCopy && !shot.hasGeneratedCopy && shot.status !== 'done');
    if (pendingEntries.length === 0) return;

    batchCancelRef.current = false;
    setBatchProgress({ current: 0, total: pendingEntries.length });
    let okCount = 0;
    let failCount = 0;
    let runningChain = chainRefUrlRef.current;

    for (let i = 0; i < pendingEntries.length; i++) {
      if (batchCancelRef.current) break;
      const shot = pendingEntries[i];
      const liveIdx = shotsRef.current.findIndex((s) => s.id === shot.id);
      if (liveIdx >= 0) setActiveIdx(liveIdx);
      setBatchProgress({ current: i + 1, total: pendingEntries.length });
      const res = await handleGenerateShot(shot, { chainOverride: runningChain, silentToast: true });
      if (res.ok) {
        okCount++;
        if (shot.includePersona && chainEnabled && res.resultUrl && (!chainPinnedRef.current || !runningChain)) {
          runningChain = res.resultUrl;
        }
      } else {
        failCount++;
      }
    }

    const cancelled = batchCancelRef.current;
    batchCancelRef.current = false;
    setBatchProgress(null);
    if (cancelled) {
      flashNotice(`Stopped (${okCount} saved)`);
    } else if (failCount > 0) {
      flashNotice(`Batch done: ${okCount} saved, ${failCount} failed`);
    } else {
      flashNotice(`Batch done: ${okCount} saved to Studio!`);
    }
  };

  const handleDownloadToDevice = (url: string) => {
    if (!url) return;
    const filename = `wassap-curated-${Date.now()}.jpg`;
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
    flashNotice('Saved to device!');
  };

  const handleSaveWardrobePreset = async () => {
    const cleanName = presetNameDraft.trim();
    if (!cleanName || (!outfitText.trim() && !outfitImageUrl)) return;
    let refMediaId: string | undefined;
    if (outfitImageUrl) {
      refMediaId = `wardrobe_${chat.id}_${Date.now()}`;
      try {
        await saveMedia(refMediaId, outfitImageUrl);
      } catch {}
    }
    const next: WardrobePreset = {
      id: `wp_${Date.now().toString(36)}`,
      name: cleanName.slice(0, 40),
      description: outfitText.trim().slice(0, 180) || undefined,
      refMediaId,
      createdAt: new Date().toISOString(),
    };
    onUpdateWardrobePresets(chat.id, [...presets, next]);
    setPresetNameDraft('');
    flashNotice(`Saved "${next.name}"`);
  };

  const handleApplyPreset = async (preset: WardrobePreset) => {
    setOutfitText(preset.description || '');
    if (preset.refMediaId) {
      const data = await getMedia(preset.refMediaId);
      setOutfitImageUrl(data || '');
    } else if (preset.refUrl) {
      setOutfitImageUrl(preset.refUrl);
    } else {
      setOutfitImageUrl('');
    }
    flashNotice(`Loaded "${preset.name}"`);
  };

  const previewUrl = activeShot ? activeShot.resultUrl || activeShot.originalUrl : '';

  return (
    <div
      data-modal="photo-curator"
      className="fixed inset-0 z-[4600] bg-black/70 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[780px] h-[95dvh] md:h-auto md:max-h-[92dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-3.5 py-3 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#00a884]/15 text-[#00a884] dark:text-[#21c063] flex items-center justify-center shrink-0">
              <Sparkles size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14px] sm:text-[15px] font-semibold text-primary truncate">
                Photo Curator · {chat.name}
              </h2>
              <p className="text-[11px] text-secondary truncate">
                Snap, tweak &amp; chain outing shots
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Photo Curator"
            className="w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        {!activeShot ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[#00a884]/12 text-[#00a884] flex items-center justify-center">
              <Upload size={26} />
            </div>
            <h3 className="text-[15px] font-semibold text-primary">Drop a photo or trip batch</h3>
            <p className="text-[12px] text-secondary max-w-[300px]">
              Upload a place shot or selfie. {chat.name} is only added when you toggle it on — and every next shot stays outfit-locked automatically.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => batchFileRef.current?.click()}
                className="px-5 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold cursor-pointer"
              >
                Upload photo(s)
              </button>
              <button
                type="button"
                onClick={() => setCameraTarget('scene')}
                className="px-4 py-2.5 rounded-xl border app-border text-primary text-[13px] font-semibold inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <Camera size={15} /> Open Camera
              </button>
            </div>
            {homePhotoRooms.length > 0 && (
              <div className="pt-2 space-y-1.5 max-w-[340px]">
                <p className="text-[11px] text-secondary flex items-center justify-center gap-1">
                  <Home size={11} className="text-amber-500" /> Or start with a saved room from Our Home
                </p>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {homePhotoRooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => r.photoMediaId && void handleUseHomeRoomPhoto(r.id, r.name, r.photoMediaId, 'scene')}
                      className="px-2.5 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer"
                    >
                      Use {r.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <input
              ref={batchFileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden flex flex-col md:flex-row">
            {/* Left: Preview + Batch Strip */}
            <div className="md:w-[46%] shrink-0 bg-[#0b1014] flex flex-col border-b md:border-b-0 md:border-r app-border">
              <div className="relative h-[180px] sm:h-[220px] md:h-auto md:flex-1 flex items-center justify-center p-2 overflow-hidden">
                <img
                  src={showOriginalCompare && activeShot.resultUrl ? activeShot.originalUrl : previewUrl}
                  alt="Curator preview"
                  className="max-h-full max-w-full w-auto h-auto rounded-lg object-contain"
                />
                {activeShot.status === 'done' && (
                  <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-[#00a884] text-white text-[10px] font-semibold flex items-center gap-1 shadow">
                    <Check size={10} strokeWidth={3} /> Saved in Studio
                  </span>
                )}
                {activeShot.resultUrl && activeShot.resultUrl !== activeShot.originalUrl && (
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleUndoShot(activeShot)}
                      aria-label="Undo generation"
                      title={activeShot.isGeneratedCopy ? 'Remove this take & return to OG' : 'Revert to OG photo'}
                      className="px-2 py-1 rounded-full text-[10px] font-medium flex items-center gap-1 cursor-pointer select-none shadow bg-black/70 hover:bg-black/85 text-white/95"
                    >
                      <Undo2 size={11} /> Undo
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowOriginalCompare((v) => !v)}
                      aria-pressed={showOriginalCompare}
                      className={`px-2 py-1 rounded-full text-[10px] font-medium flex items-center gap-1 cursor-pointer select-none shadow ${
                        showOriginalCompare ? 'bg-[#00a884] text-white' : 'bg-black/65 text-white/90'
                      }`}
                    >
                      <Eye size={11} /> {showOriginalCompare ? 'Original' : 'Before'}
                    </button>
                  </div>
                )}
                {savedNotice && (
                  <span className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#00a884] text-white text-[11px] font-medium shadow">
                    {savedNotice}
                  </span>
                )}
              </div>

              {/* Horizontal Batch Queue */}
              <div className="px-2.5 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-t border-white/10">
                {shots.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`relative w-11 h-11 rounded-lg overflow-hidden shrink-0 border-2 cursor-pointer ${
                      idx === activeIdx ? 'border-[#21c063]' : 'border-transparent opacity-70'
                    }`}
                  >
                    <img src={s.resultUrl || s.originalUrl} alt={s.isGeneratedCopy ? `Curated take ${idx + 1}` : `Shot ${idx + 1}`} className="w-full h-full object-cover" />
                    {!s.isGeneratedCopy && s.hasGeneratedCopy && (
                      <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[8px] font-bold text-white uppercase tracking-wider">
                        OG
                      </span>
                    )}
                    {s.status === 'done' && (
                      <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#21c063] text-white flex items-center justify-center">
                        <Check size={9} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => batchFileRef.current?.click()}
                  aria-label="Add more photos"
                  className="w-11 h-11 rounded-lg border border-dashed border-white/30 text-white/80 hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Plus size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => setCameraTarget('scene')}
                  aria-label="Take photo for curator"
                  title="Take photo with Camera Studio"
                  className="w-11 h-11 rounded-lg border border-dashed border-white/30 text-white/80 hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Camera size={17} />
                </button>
                <input
                  ref={batchFileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleAddFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>
              {/* Keep-OG toggle + Batch Controls Bar */}
              <div className="px-2.5 pb-2 space-y-1.5">
                {shots.some((s) => s.includePersona) && (
                  <label className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/[0.05] text-[10px] text-white/85 cursor-pointer select-none">
                    <span className="truncate">Keep OG beside generated takes</span>
                    <input
                      type="checkbox"
                      checked={keepOriginalCopy}
                      onChange={(e) => setKeepOriginalCopy(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#00a884] shrink-0"
                    />
                  </label>
                )}
                {shots.length >= 2 && (
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={Boolean(batchProgress)}
                        onClick={() =>
                          setShots((prev) => prev.map((s) => (s.status === 'done' || s.isGeneratedCopy ? s : { ...s, includePersona: true })))
                        }
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-medium text-white/90 disabled:opacity-40 cursor-pointer"
                      >
                        All +{chat.name}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(batchProgress)}
                        onClick={() =>
                          setShots((prev) => prev.map((s) => (s.status === 'done' || s.isGeneratedCopy ? s : { ...s, includePersona: false })))
                        }
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-medium text-white/80 disabled:opacity-40 cursor-pointer"
                      >
                        All Raw
                      </button>
                    </div>
                    {(() => {
                      const pendingCount = shots.filter((s) => !s.isGeneratedCopy && !s.hasGeneratedCopy && s.status !== 'done').length;
                      if (!batchProgress && pendingCount === 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => void handleCurateAll()}
                          className={`px-2.5 py-1 rounded-lg text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                            batchProgress
                              ? 'bg-amber-500 text-[#1c1917]'
                              : 'bg-[#00a884] hover:bg-[#009475] text-white'
                          }`}
                        >
                          {batchProgress ? (
                            <>
                              <Square size={10} fill="currentColor" />
                              <span>Stop ({batchProgress.current}/{batchProgress.total})</span>
                            </>
                          ) : (
                            <>
                              <Layers size={11} />
                              <span>Curate All ({pendingCount})</span>
                            </>
                          )}
                        </button>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Controls */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3">
              {/* Persona-voiced suggestion button + bubble */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={activeShot.status === 'suggesting'}
                  onClick={() => void handleSuggest(activeShot)}
                  className="w-full py-2 px-3 rounded-xl border border-[#00a884]/40 bg-[#00a884]/10 text-[#008069] dark:text-[#21c063] text-[12px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {activeShot.status === 'suggesting' ? (
                    <>
                      <Loader2 size={14} className="animate-spin" /> Asking {chat.name}...
                    </>
                  ) : (
                    <>
                      <Sparkles size={14} /> Get {chat.name}&apos;s take
                    </>
                  )}
                </button>
                {activeShot.suggestion && (
                  <div className="rounded-xl border app-border bg-black/[0.03] dark:bg-white/[0.04] p-2.5 space-y-1.5">
                    <p className="text-[12px] text-primary leading-snug italic">
                      &ldquo;{activeShot.suggestion.personaNote}&rdquo;
                    </p>
                    <button
                      type="button"
                      disabled={voiceLoading}
                      onClick={() => void handleHearSuggestion(activeShot)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#008069] dark:text-[#21c063] cursor-pointer disabled:opacity-60"
                    >
                      {voiceLoading ? <Loader2 size={12} className="animate-spin" /> : <Volume2 size={12} />}
                      {playingVoice ? 'Playing...' : 'Hear her say it'}
                    </button>
                  </div>
                )}
              </div>

              {/* Core opt-in toggles */}
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border app-border cursor-pointer">
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-primary">
                      Add {chat.name} into this photo
                    </div>
                    <div className="text-[10px] text-secondary">
                      Leave off to save/edit the raw photo untouched
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={activeShot.includePersona}
                    onChange={(e) => updateShot(activeShot.id, { includePersona: e.target.checked })}
                    className="w-4 h-4 accent-[#00a884] shrink-0"
                  />
                </label>

                {activeShot.includePersona && (
                  <>
                    {/* Aspect Ratio Matcher & Picker */}
                    <div className="px-3 py-2 rounded-xl border app-border space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-primary">Aspect ratio</span>
                        <span className="text-[10px] font-semibold text-[#008069] dark:text-[#21c063] tabular-nums">
                          {aspectChoice === 'auto'
                            ? `Match raw (${activeShot.matchedAspect || '3:4'})`
                            : aspectChoice}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {CURATOR_ASPECT_OPTIONS.map((opt) => {
                          const active = aspectChoice === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              title={opt.desc}
                              onClick={() => setAspectChoice(opt.id)}
                              className={`px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                                active
                                  ? 'border-[#00a884] bg-[#00a884] text-white'
                                  : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Framing Mode Selector: Solo / Selfie / Candid (background) */}
                    {(() => {
                      const activeFraming = resolveCuratorFramingMode(activeShot.framingMode, activeShot.userInFrame);
                      const framingHint =
                        activeFraming === 'selfie'
                          ? `Keeps you unchanged & puts ${chat.name} beside you`
                          : activeFraming === 'candid'
                            ? `Only ${chat.name} in the background · doesn't add you`
                            : `Places ${chat.name} naturally as the main subject`;
                      return (
                        <div className="px-3 py-2 rounded-xl border app-border space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-medium text-primary">Photo framing</span>
                            <span className="text-[10px] font-semibold text-[#008069] dark:text-[#21c063]">
                              {activeFraming === 'candid' ? 'Background only' : activeFraming === 'selfie' ? 'You + ' + chat.name : 'Solo shot'}
                            </span>
                          </div>
                          <div
                            role="radiogroup"
                            aria-label="Photo framing"
                            className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] border app-border"
                          >
                            {CURATOR_FRAMING_OPTIONS.map((opt) => {
                              const active = activeFraming === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  onClick={() =>
                                    updateShot(activeShot.id, {
                                      framingMode: opt.id,
                                      userInFrame: opt.id === 'selfie',
                                    })
                                  }
                                  className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-[#00a884] text-white shadow-sm'
                                      : 'text-secondary hover:text-primary'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[10px] text-secondary">{framingHint}</p>
                        </div>
                      );
                    })()}

                    {/* Visible Look Lock Card (thumbnail + change/pin picker) */}
                    <div className="px-2.5 py-2 rounded-xl border app-border flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setShowLookPicker(true)}
                        aria-label="Choose locked look"
                        title="Preview or change locked look"
                        className="w-10 h-10 rounded-lg overflow-hidden border border-dashed border-[#00a884]/50 bg-black/10 dark:bg-white/5 flex items-center justify-center shrink-0 cursor-pointer hover:ring-2 hover:ring-[#00a884]/50 transition-all"
                      >
                        {chainRefUrl ? (
                          <img src={chainRefUrl} alt="Locked look preview" className="w-full h-full object-cover" />
                        ) : (
                          <ImageIcon size={16} className="text-secondary" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => setChainEnabled((v) => !v)}
                          className="flex items-center gap-1 text-[12px] font-medium text-primary cursor-pointer min-w-0"
                        >
                          {chainEnabled ? (
                            <Link2 size={13} className="text-[#00a884] shrink-0" />
                          ) : (
                            <Unlink2 size={13} className="text-secondary shrink-0" />
                          )}
                          <span className="truncate">
                            {chainEnabled ? 'Lock look across shots' : 'Independent shots'}
                          </span>
                        </button>
                        <p className="text-[10px] text-secondary truncate">
                          {!chainEnabled
                            ? 'Each shot picks a fresh look'
                            : chainRefUrl
                              ? chainPinned
                                ? 'Pinned look · stays fixed for all shots'
                                : 'Locked · updates after each shot'
                              : 'Auto-locks after Shot #1'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowLookPicker(true)}
                        className="px-2 py-1 rounded-lg border app-border text-[10.5px] font-semibold text-[#008069] dark:text-[#21c063] hover:bg-[#00a884]/10 shrink-0 cursor-pointer"
                      >
                        {chainRefUrl ? 'Change' : 'Pick'}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Placement, Pose Switcher, Caption & Location */}
              <div className="space-y-2 text-[12px]">
                <input
                  type="text"
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Location (optional)"
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
                {activeShot.includePersona && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={180}
                        value={activeShot.placementText}
                        onChange={(e) => updateShot(activeShot.id, { placementText: e.target.value })}
                        placeholder={
                          resolveCuratorFramingMode(activeShot.framingMode, activeShot.userInFrame) === 'candid'
                            ? 'Background pose (e.g. walking near railing, looking away)'
                            : 'Pose / placement (e.g. leaning on railing laughing)'
                        }
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border app-border bg-transparent text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                      />
                      <button
                        type="button"
                        disabled={activeShot.status === 'suggesting'}
                        onClick={() => void handleSuggest(activeShot, { rerollPose: true })}
                        aria-label="New pose suggestion"
                        title="Ask AI for a different pose"
                        className="px-2.5 py-2 rounded-xl border border-[#00a884]/40 bg-[#00a884]/10 text-[#008069] dark:text-[#21c063] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {activeShot.status === 'suggesting' ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <RefreshCw size={13} />
                        )}
                        <span className="hidden sm:inline">New pose</span>
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <button
                        type="button"
                        onClick={() => setShowQuickPoses((v) => !v)}
                        className="text-[10.5px] font-medium text-[#008069] dark:text-[#21c063] hover:underline cursor-pointer"
                      >
                        {showQuickPoses ? 'Hide quick poses' : 'Quick poses (free)'}
                      </button>
                      {(activeShot.poseHistory?.length || 0) > 1 && (
                        <div className="inline-flex items-center gap-1 text-[10px] text-secondary tabular-nums">
                          <button
                            type="button"
                            aria-label="Previous pose"
                            onClick={() => stepPoseHistory(activeShot, -1)}
                            className="w-5 h-5 rounded border app-border flex items-center justify-center hover:text-primary cursor-pointer"
                          >
                            <ChevronLeft size={12} />
                          </button>
                          <span>
                            {(typeof activeShot.poseCursor === 'number' ? activeShot.poseCursor : (activeShot.poseHistory!.length - 1)) + 1}/{activeShot.poseHistory!.length}
                          </span>
                          <button
                            type="button"
                            aria-label="Next pose"
                            onClick={() => stepPoseHistory(activeShot, 1)}
                            className="w-5 h-5 rounded border app-border flex items-center justify-center hover:text-primary cursor-pointer"
                          >
                            <ChevronRight size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                    {showQuickPoses && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {(resolveCuratorFramingMode(activeShot.framingMode, activeShot.userInFrame) === 'candid'
                          ? CURATOR_CANDID_POSES
                          : CURATOR_QUICK_POSES
                        ).map((pose) => (
                          <button
                            key={pose}
                            type="button"
                            onClick={() => applyPoseChoice(activeShot, pose)}
                            className={`px-2 py-1 rounded-full border text-[10.5px] cursor-pointer transition-colors ${
                              activeShot.placementText === pose
                                ? 'border-[#00a884] bg-[#00a884]/15 text-[#008069] dark:text-[#21c063] font-medium'
                                : 'app-border text-secondary hover:text-primary'
                            }`}
                          >
                            {pose}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <input
                  type="text"
                  maxLength={120}
                  value={activeShot.caption}
                  onChange={(e) => updateShot(activeShot.id, { caption: e.target.value })}
                  placeholder="Moment caption (optional)"
                  className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
              </div>

              {/* Optional Outfit & Extra Ref Accordion */}
              {activeShot.includePersona && (
                <div className="rounded-xl border app-border overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowOutfitSection((v) => !v)}
                    className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-medium text-primary hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Bookmark size={13} className="text-[#00a884]" />
                      Outfit & extra references <span className="text-secondary font-normal">(optional)</span>
                    </span>
                    {showOutfitSection ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {showOutfitSection && (
                    <div className="px-3 pb-3 pt-1.5 space-y-2.5 border-t app-border text-[12px]">
                      <textarea
                        rows={2}
                        maxLength={180}
                        value={outfitText}
                        onChange={(e) => setOutfitText(e.target.value)}
                        placeholder="Describe outfit in words (no photo needed)..."
                        className="w-full px-2.5 py-1.5 rounded-lg border app-border bg-transparent text-primary outline-none focus:border-[#00a884] resize-none"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => outfitFileRef.current?.click()}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                            outfitImageUrl ? 'border-[#00a884] text-[#00a884] bg-[#00a884]/10' : 'app-border text-primary'
                          }`}
                        >
                          {outfitImageUrl ? 'Outfit img ✓' : '+ Outfit img'}
                        </button>
                        <button
                          type="button"
                          aria-label="Capture outfit photo with camera"
                          onClick={() => setCameraTarget('outfit')}
                          className="p-1.5 rounded-lg border app-border text-primary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                          title="Snap outfit reference"
                        >
                          <Camera size={12} />
                        </button>
                        {outfitImageUrl && (
                          <button type="button" onClick={() => setOutfitImageUrl('')} className="text-[11px] text-red-500 cursor-pointer">
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => extraFileRef.current?.click()}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                            extraImageUrl ? 'border-[#00a884] text-[#00a884] bg-[#00a884]/10' : 'app-border text-primary'
                          }`}
                        >
                          {extraImageUrl ? 'Extra ref ✓' : '+ Extra ref'}
                        </button>
                        <button
                          type="button"
                          aria-label="Capture extra reference photo with camera"
                          onClick={() => setCameraTarget('extra')}
                          className="p-1.5 rounded-lg border app-border text-primary hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                          title="Snap extra reference"
                        >
                          <Camera size={12} />
                        </button>
                        {extraImageUrl && (
                          <button type="button" onClick={() => setExtraImageUrl('')} className="text-[11px] text-red-500 cursor-pointer">
                            Clear
                          </button>
                        )}
                        <input ref={outfitFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void readSingleImage(e.target.files?.[0], setOutfitImageUrl); e.target.value = ''; }} />
                        <input ref={extraFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void readSingleImage(e.target.files?.[0], setExtraImageUrl); e.target.value = ''; }} />
                      </div>
                      {homePhotoRooms.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] text-secondary flex items-center gap-1">
                            <Home size={10} className="text-amber-500" /> Room ref:
                          </span>
                          {homePhotoRooms.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => r.photoMediaId && void handleUseHomeRoomPhoto(r.id, r.name, r.photoMediaId, 'extra')}
                              className="px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-[10px] font-medium text-amber-700 dark:text-amber-300 cursor-pointer"
                            >
                              {r.name}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Saved Wardrobe Presets */}
                      {presets.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {presets.map((p) => (
                            <div key={p.id} className="inline-flex items-center rounded-full border app-border overflow-hidden">
                              <button
                                type="button"
                                onClick={() => void handleApplyPreset(p)}
                                className="px-2.5 py-0.5 text-[11px] text-primary hover:bg-[#00a884]/10 cursor-pointer"
                              >
                                {p.name}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete preset ${p.name}`}
                                onClick={() => onUpdateWardrobePresets(chat.id, presets.filter((x) => x.id !== p.id))}
                                className="px-1.5 py-0.5 text-secondary hover:text-red-500 cursor-pointer"
                              >
                                <Trash2 size={10} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          maxLength={40}
                          value={presetNameDraft}
                          onChange={(e) => setPresetNameDraft(e.target.value)}
                          placeholder="Save as wardrobe preset..."
                          className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border app-border bg-transparent text-[11px] text-primary outline-none focus:border-[#00a884]"
                        />
                        <button
                          type="button"
                          disabled={!presetNameDraft.trim() || (!outfitText.trim() && !outfitImageUrl)}
                          onClick={() => void handleSaveWardrobePreset()}
                          className="px-2.5 py-1 rounded-lg bg-[#00a884] text-white text-[11px] font-medium disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeShot.error && (
                <p className="text-[11px] text-red-500 bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2">
                  {activeShot.error}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Footer Actions */}
        {activeShot && (
          <div className="px-2.5 sm:px-3 py-2.5 border-t app-border flex items-center gap-1.5 sm:gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),10px)] bg-black/[0.02] dark:bg-white/[0.02]">
            <button
              type="button"
              onClick={() => onOpenEditor(previewUrl, activeShot.caption || chat.name, activeShot.caption, location, activeShot.savedMomentId)}
              aria-label="Edit photo in local editor"
              title="Edit in Studio Editor"
              className="py-2.5 px-2.5 sm:px-3 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center gap-1 cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Sliders size={14} /> <span className="hidden sm:inline">Edit</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadToDevice(previewUrl)}
              aria-label="Save photo to device"
              title="Save to device"
              className="py-2.5 px-2.5 sm:px-3 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center gap-1 cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Download size={14} /> <span className="hidden sm:inline">Save</span>
            </button>
            <button
              type="button"
              onClick={() => onSendToChat(previewUrl, activeShot.caption.trim() || undefined)}
              aria-label="Send photo to chat"
              title="Send to chat"
              className="py-2.5 px-2.5 sm:px-3 rounded-xl border app-border text-primary text-[12px] font-medium flex items-center gap-1 cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Send size={14} /> <span className="hidden sm:inline">Send</span>
            </button>
            {activeShot.status === 'done' && activeShot.resultUrl ? (
              <>
                <button
                  type="button"
                  disabled={Boolean(batchProgress)}
                  onClick={() => void handleGenerateShot(activeShot)}
                  aria-label="Re-curate shot"
                  title="Generate again"
                  className="py-2.5 px-2.5 rounded-xl border app-border text-secondary hover:text-primary text-[12px] font-medium flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <RotateCcw size={14} />
                </button>
                <button
                  type="button"
                  disabled={Boolean(batchProgress)}
                  onClick={onClose}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-w-0 disabled:opacity-50"
                >
                  <Check size={15} className="shrink-0" strokeWidth={2.5} />
                  <span className="truncate">Saved · Done</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={activeShot.status === 'generating' || Boolean(batchProgress)}
                onClick={() => void handleGenerateShot(activeShot)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 min-w-0"
              >
                {activeShot.status === 'generating' ? (
                  <>
                    <Loader2 size={15} className="animate-spin shrink-0" />
                    <span className="truncate">Curating...</span>
                  </>
                ) : activeShot.includePersona ? (
                  <>
                    <Sparkles size={15} className="shrink-0" />
                    <span className="truncate">Curate Shot</span>
                  </>
                ) : (
                  <span className="truncate">Save Raw</span>
                )}
              </button>
            )}
          </div>
        )}
      </div>
      {/* Look Lock Picker Sheet */}
      {showLookPicker && (
        <div
          data-modal="look-lock-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Choose locked look"
          className="fixed inset-0 z-[4700] bg-black/75 backdrop-blur-[2px] flex items-end md:items-center justify-center p-0 md:p-4"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setShowLookPicker(false);
          }}
        >
          <div className="w-full max-w-[480px] max-h-[85dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b app-border flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-primary truncate">
                  Locked Look · {chat.name}
                </h3>
                <p className="text-[11px] text-secondary truncate">
                  Pick the exact photo whose outfit &amp; styling should carry across shots
                </p>
              </div>
              <button
                type="button"
                aria-label="Close look picker"
                onClick={() => setShowLookPicker(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
              {/* Current Locked Look Preview + Pin Mode */}
              {chainRefUrl ? (
                <div className="rounded-xl border border-[#00a884]/40 bg-[#00a884]/8 p-2.5 flex items-center gap-3">
                  <img
                    src={chainRefUrl}
                    alt="Current locked look"
                    className="w-20 h-20 rounded-xl object-cover border border-white/15 shrink-0 bg-black"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="text-[12px] font-semibold text-primary">
                      {chainPinned ? 'Pinned look active' : 'Rolling look active'}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          chainPinnedRef.current = !chainPinned;
                          setChainPinned((v) => !v);
                        }}
                        className={`px-2 py-1 rounded-lg border text-[10.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                          chainPinned
                            ? 'border-[#00a884] bg-[#00a884] text-white'
                            : 'app-border text-primary'
                        }`}
                      >
                        <Pin size={10} /> {chainPinned ? 'Pinned' : 'Auto-update'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          chainRefUrlRef.current = '';
                          chainPinnedRef.current = false;
                          setChainRefUrl('');
                          setChainPinned(false);
                          flashNotice('Look unlocked — fresh outfit!');
                        }}
                        className="px-2 py-1 rounded-lg border border-red-500/40 text-red-500 text-[10.5px] font-medium cursor-pointer"
                      >
                        Clear look
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-secondary rounded-xl border border-dashed app-border px-3 py-2.5 text-center">
                  No look pinned yet. Pick one below, or leave blank to auto-lock from Shot #1.
                </p>
              )}

              {/* Upload / Camera */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => chainFileRef.current?.click()}
                  className="flex-1 py-2 px-3 rounded-xl border app-border text-[12px] font-medium text-primary inline-flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Upload size={14} /> Upload look
                </button>
                <button
                  type="button"
                  onClick={() => setCameraTarget('chain')}
                  className="flex-1 py-2 px-3 rounded-xl border app-border text-[12px] font-medium text-primary inline-flex items-center justify-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Camera size={14} /> Snap look
                </button>
                <input
                  ref={chainFileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    void readSingleImage(file, (url) => {
                      chainRefUrlRef.current = url;
                      chainPinnedRef.current = true;
                      setChainRefUrl(url);
                      setChainPinned(true);
                      setChainEnabled(true);
                      setShowLookPicker(false);
                      flashNotice('Look pinned!');
                    });
                  }}
                />
              </div>

              {/* Current Batch Shots */}
              {shots.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-secondary">From this batch</div>
                  <div className="grid grid-cols-4 gap-2">
                    {shots.map((s, idx) => {
                      const src = s.resultUrl || s.originalUrl;
                      const active = chainRefUrl === src;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            chainRefUrlRef.current = src;
                            chainPinnedRef.current = true;
                            setChainRefUrl(src);
                            setChainPinned(true);
                            setChainEnabled(true);
                            setShowLookPicker(false);
                            flashNotice(`Pinned Shot #${idx + 1} look!`);
                          }}
                          className={`relative aspect-square rounded-xl overflow-hidden border-2 cursor-pointer ${
                            active ? 'border-[#00a884]' : 'border-transparent hover:border-[#00a884]/60'
                          }`}
                        >
                          <img src={src} alt={`Batch shot ${idx + 1}`} className="w-full h-full object-cover" />
                          <span className="absolute bottom-1 left-1 px-1 rounded bg-black/65 text-[9px] text-white">
                            #{idx + 1}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Saved Studio & Chat Photos */}
              {lookLibraryItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-secondary">From Studio &amp; chat</div>
                  <div className="grid grid-cols-4 gap-2">
                    {lookLibraryItems.map((it) => {
                      const src = it.inlineUrl || (it.mediaId ? lookPickerUrls[it.mediaId] : undefined);
                      const active = Boolean(src && chainRefUrl === src);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          disabled={!src}
                          onClick={() => {
                            if (!src) return;
                            chainRefUrlRef.current = src;
                            chainPinnedRef.current = true;
                            setChainRefUrl(src);
                            setChainPinned(true);
                            setChainEnabled(true);
                            setShowLookPicker(false);
                            flashNotice('Look pinned from Studio!');
                          }}
                          className={`relative aspect-square rounded-xl overflow-hidden border-2 cursor-pointer disabled:opacity-40 bg-black/10 ${
                            active ? 'border-[#00a884]' : 'border-transparent hover:border-[#00a884]/60'
                          }`}
                        >
                          {src ? (
                            <img src={src} alt={it.label} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full animate-pulse bg-black/20" />
                          )}
                          <span className="absolute bottom-1 left-1 px-1 rounded bg-black/65 text-[9px] text-white capitalize">
                            {it.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {cameraTarget && (
        <CameraCaptureModal
          title={
            cameraTarget === 'outfit'
              ? 'Capture outfit reference'
              : cameraTarget === 'extra'
                ? 'Capture extra reference'
                : cameraTarget === 'chain'
                  ? 'Capture locked look photo'
                  : 'Capture outing shot'
          }
          chatName={chat.name}
          allowMultiShot={cameraTarget === 'scene'}
          overlayImageUrl={cameraTarget === 'scene' && chainEnabled && chainRefUrl ? chainRefUrl : undefined}
          onCapture={(dataUrl) => {
            if (cameraTarget === 'outfit') {
              setOutfitImageUrl(dataUrl);
            } else if (cameraTarget === 'extra') {
              setExtraImageUrl(dataUrl);
            } else if (cameraTarget === 'chain') {
              chainRefUrlRef.current = dataUrl;
              chainPinnedRef.current = true;
              setChainRefUrl(dataUrl);
              setChainPinned(true);
              setChainEnabled(true);
              setShowLookPicker(false);
              flashNotice('Look pinned!');
            } else {
              void measureImageDimensions(dataUrl).then((dims) => {
                const newShot: QueuedShot = {
                  id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                  originalUrl: dataUrl,
                  width: dims.width,
                  height: dims.height,
                  matchedAspect: dims.aspect,
                  caption: '',
                  placementText: '',
                  lightingMood: '',
                  userInFrame: false,
                  includePersona: false,
                  status: 'idle',
                };
                setShots((prev) => {
                  const next = [...prev, newShot];
                  setActiveIdx(prev.length);
                  return next;
                });
              });
            }
          }}
          onCaptureMultiple={(items) => {
            if (cameraTarget !== 'scene' || !items.length) return;
            void Promise.all(
              items.map(async (item, idx) => {
                const dims = await measureImageDimensions(item.dataUrl);
                return {
                  id: `shot_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
                  originalUrl: item.dataUrl,
                  width: dims.width,
                  height: dims.height,
                  matchedAspect: dims.aspect,
                  caption: '',
                  placementText: '',
                  lightingMood: '',
                  userInFrame: false,
                  includePersona: false,
                  status: 'idle',
                } satisfies QueuedShot;
              })
            ).then((added) => {
              setShots((prev) => {
                const next = [...prev, ...added];
                setActiveIdx(prev.length);
                return next;
              });
            });
          }}
          onClose={() => setCameraTarget(null)}
        />
      )}
    </div>
  );
};
