import { notificationConversation } from './utils/notificationText';
import { hasActiveBackHandlers, useBackHandler } from './utils/backStack';
import { reactionContext, isSingleEmoji } from './utils/reactions';
import React, { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatList } from './components/ChatList';
import { ChatWallpaper } from './components/ChatWallpaper';
import { ChatWindow } from './components/ChatWindow';
import { MessageInput } from './components/MessageInput';
import { MobileNavigation } from './components/MobileNavigation';
import { DiaryMiniPlayer } from './components/DiaryMiniPlayer';
import { useDiaryPlayer } from './components/diary/diaryAudioPlayer';
import { CallOverlay } from './components/CallOverlay';
import { PersonaCall, generateCallSummary } from './services/liveCall';
import { getCalls, saveCall, deleteCall, shouldSummarizeCall, formatCallDuration, callHistoryText, type CallRecord } from './utils/calls';

// Lazy-loaded secondary panels to optimize initial bundle size & load performance
const ProfilePanel = React.lazy(() => import('./components/ProfilePanel').then(m => ({ default: m.ProfilePanel })));
const SettingsPopover = React.lazy(() => import('./components/SettingsPopover').then(m => ({ default: m.SettingsPopover })));
const UpdatesAndGuidePanel = React.lazy(() => import('./components/UpdatesAndGuidePanel').then(m => ({ default: m.UpdatesAndGuidePanel })));
const DiaryStudioModal = React.lazy(() => import('./components/diary/DiaryStudioModal').then(m => ({ default: m.DiaryStudioModal })));
const DiarySaveFromChatModal = React.lazy(() => import('./components/diary/DiarySaveFromChatModal').then(m => ({ default: m.DiarySaveFromChatModal })));
const MemoryStudioModal = React.lazy(() => import('./components/memoryStudio/MemoryStudioModal').then(m => ({ default: m.MemoryStudioModal })));
const MomentArticleComposerModal = React.lazy(() => import('./components/memoryStudio/MomentArticleComposerModal').then(m => ({ default: m.MomentArticleComposerModal })));
const MomentArticleViewerModal = React.lazy(() => import('./components/memoryStudio/MomentArticleViewerModal').then(m => ({ default: m.MomentArticleViewerModal })));
const PhotoCuratorModal = React.lazy(() => import('./components/PhotoCuratorModal').then(m => ({ default: m.PhotoCuratorModal })));
const MovieTheaterOverlay = React.lazy(() => import('./components/MovieTheaterOverlay').then(m => ({ default: m.MovieTheaterOverlay })));
const NewChatPanel = React.lazy(() => import('./components/NewChatPanel').then(m => ({ default: m.NewChatPanel })));
const NewGroupPanel = React.lazy(() => import('./components/NewGroupPanel').then(m => ({ default: m.NewGroupPanel })));
const UserProfilePanel = React.lazy(() => import('./components/UserProfilePanel').then(m => ({ default: m.UserProfilePanel })));
const CalendarNotesWidget = React.lazy(() => import('./components/CalendarNotesWidget').then(m => ({ default: m.CalendarNotesWidget })));

const PanelLoadingFallback: React.FC = () => (
  <div className="fixed top-0 left-0 right-0 z-[5000] h-[3px] bg-[#21c063]/20 overflow-hidden pointer-events-none">
    <div className="h-full bg-[#21c063] w-1/2 rounded-full animate-pulse" />
  </div>
);
import { INITIAL_CHATS, normalizeTextModel, normalizeImageModel, normalizeLiveModel, DEFAULT_LIVE_MODEL, DEFAULT_IMAGE_MODEL, DEFAULT_VOICE_MODEL, GEMINI_TTS_VOICE_DETAILS } from './constants';
import { Chat, Message, UserProfile, AppSettings, FileAttachment, MemoryBubble, PermaMemoryItem, ClearChatMemoryOptions, MessageStatus, PersonaVoiceSettings, SessionMemoryState, LastGeneratedImageContext, PendingAtcReference, ActiveActivitySession, ActiveGameState, ActiveWatchSession, HomeLifeConfig, StudioMoment, MomentArticle, TripRecord, WardrobePreset } from './types';
import { buildMomentArticleMemoryTile, type MomentDraftPhoto } from './utils/momentArticles';
import { compressImage } from './utils/imageCompressor';
import { WithMeSetupModal } from './components/WithMeSetupModal';
import { GamesPickerModal } from './components/GamesPickerModal';
import { MovieWatchSetupModal } from './components/MovieWatchSetupModal';
import { OurHomeModal } from './components/OurHomeModal';
import {
  buildHomeCheckInPrompt,
  buildHomeLifeContextPrompt,
  evaluateHomeCheckInEligibility,
  getHomeRoomPhotoMediaId,
  getHomeVisualMode,
  resolveHomeRoomPhoto,
} from './utils/homeLife';
import {
  buildPriorCarryoverNote,
  buildWatchContextPrompt,
  buildWatchEndMemoryTile,
  evaluateWatchNudgeEligibility,
  formatWatchTimestamp,
  getWatchElapsedSec,
  incrementEpisodeLabel,
} from './utils/movieWatch';
import { buildTripSavedMemoryTile } from './utils/tripWrapUp';
import {
  buildActivityContextPrompt,
  buildActivityEndMemoryTile,
  buildGameContextPrompt,
  buildGameOpeningMessage,
  formatElapsedDuration,
  getGameDefinition,
} from './utils/activityMode';
import {
  parseImageCommandFlags,
  findLatestGeneratedPhotoMessage,
  findPendingAtcInHistory,
  resolveImageMimeAndBase64,
  resolvePhotoContinuityPlan
} from './utils/imageContinuity';
import { 
  getGeminiResponse, 
  generateGeminiVoiceNote, 
  synthesizeImageContextAndCaption, 
  generatePersonaImage, 
  resolveAvatarBase64,
  buildFullPersonaSystemPrompt, buildPersonaPrompt,
  isRawErrorMessage,
  getInCharacterNetworkGlitchExcuse,
  syncSessionMemoryDetailed,
  runYesterdayMemoryReviewDetailed,
  runPassiveConsolidationDetailed,
  getGeminiDiaryEntry,
  transcribeLongAudio
} from './services/geminiService';
import { formatDateRangeLabel, getLocalDateKey, getTimeGapAndFrequencyContext, getAppNow, getAppDateKey, getAppFormattedTime, getAppTimeContext, resolveChatMessagesDates } from './utils/dates';
import { ACTIVE_SYNC_COOLDOWN_MS, applyLocalSessionUpdate, buildSessionMemoryContextBlock, mergeAiSessionMemoryResult, mergeYesterdayReviewResult } from './utils/sessionMemory';
import { buildCombinedRemRecallBlock, buildPermaMemoryContextBlock, curatePassiveMemoryResult, mergePermaMemories, normalizePermaMemoryKey, pruneExpiredTemporaryPermaMemories, shouldRunPassiveConsolidation } from './utils/permaMemory';
import { cleanSpokenTranscript } from './utils/audio';
import { prepareAudioForTransmission, buildCachedAudioTranscriptText, DIRECT_AUDIO_MAX_SECONDS } from './utils/longAudio';
import { 
  saveMedia, 
  getMedia, 
  deleteMedia 
} from './utils/storage';
import { 
  beginPendingAttempt, retryExpired, pendingDeliveryTurn, deliveryHistory, setPendingDeliveryStatus,
  getPendingMessages, 
  removePendingMessage, 
  removeOfflineMessages,
  requeueTurnForRetry,
  enqueuePendingMessage, 
  getBackgroundExchanges, 
  clearBackgroundExchanges,
  clearOfflineDataForChat,
  recordBackgroundMarkAsRead,
  releasePendingDeliveryLease,
  cacheMessageAudioTranscript
} from './utils/offlineQueue';
import { resolveRetrySelection, buildRetryHintContext } from './utils/retryTurn';
import { MobileActionFAB } from './components/MobileActionFAB';
import type { DiaryStudioRequest, UpdateDiaryChat } from './components/diary/diaryStudioTypes';
import { collectDiaryAssetMediaIds } from './utils/diaryAssets';
import { isDiaryGenerationFailure, toDiaryGenerationHistory } from './utils/diary';
import {
  buildAutoDiaryEntryTitle,
  formatAutoDiaryToast,
  hasDiaryEntryForDate,
  hasRecollectionForRange,
  planAutoDiaryTasks,
  recordAutoDiaryAttempt,
} from './utils/autoDiary';
import {
  isAutoActiveMemoryAllowed,
  isAutoDiaryAllowed,
  isAutoHomeCheckInsAllowed,
  isAutoPassiveMemoryAllowed,
  isAutoPersonaTriggersAllowed,
  isAutoTranscribeAllowed,
  isAutoWatchNudgesAllowed,
  isAutoYesterdayFreezeAllowed,
  isSearchGroundingAllowed,
} from './utils/autoAiPolicy';
import { deleteCachedVoicePartsMany } from './utils/diaryPartCache';

// Helper to determine if a persona should reply with a voice note
const shouldReplyWithVoiceNote = (
  voiceSettings?: PersonaVoiceSettings,
  userSentVoiceNote = false
): boolean => {
  if (!voiceSettings) return false;
  const frequency = voiceSettings.frequency || 'off';
  if (frequency === 'off') return false;

  const voiceForVoice = voiceSettings.voiceForVoice ?? true;
  if (userSentVoiceNote && voiceForVoice) {
    return true;
  }

  if (frequency === 'always') return true;
  if (frequency === 'frequent') return Math.random() < 0.3;
  if (frequency === 'occasional') return Math.random() < 0.1;
  return false;
};

// Module-level pointer to active settings, chats, and user profile to ensure global consistency across time formatting and notification payloads
let globalActiveSettings: AppSettings | undefined = undefined;
let globalActiveUser: UserProfile | undefined = undefined;
let globalActiveChats: Chat[] = [];
const getFormattedTime = (epochMs?: number) => {
  if (typeof epochMs !== 'number') return getAppFormattedTime(globalActiveSettings);
  const offsetMs = globalActiveSettings?.timeMode === 'custom' && typeof globalActiveSettings.customTimeOffsetMs === 'number'
    ? globalActiveSettings.customTimeOffsetMs
    : 0;
  return getAppFormattedTime(globalActiveSettings, new Date(epochMs + offsetMs));
};
const getDateKey = () => getAppDateKey(globalActiveSettings);

const buildNotificationPersonaData = (chat: Chat, overrideUser?: UserProfile, overrideSettings?: AppSettings, overrideChats?: Chat[]) => {
  const currentSettings = overrideSettings || globalActiveSettings;
  const currentUser = overrideUser || globalActiveUser;
  const currentChats = overrideChats || globalActiveChats;
  const clientTimeContext = getAppTimeContext(currentSettings);
  const rawTimeGap = getTimeGapAndFrequencyContext(chat.messages || [], false, currentSettings, chat.timeAwarenessEnabled !== false) || '';
  const permaMemBlock = buildPermaMemoryContextBlock(chat.permaMemories, getAppDateKey(currentSettings));
  const sessionMemBlock = buildSessionMemoryContextBlock(chat.sessionMemory, getAppDateKey(currentSettings), currentSettings?.sessionMemoryEnabled !== false);
  const homeLifeBlock = buildHomeLifeContextPrompt(chat.homeLife, chat.name);
  const timeGapContext = [rawTimeGap, permaMemBlock, sessionMemBlock, homeLifeBlock].filter(Boolean).join('\n\n');

  const recentMessages = (chat.messages || []).filter(m => !m.isDeleted).slice(-45).map(m => ({
    id: m.id,
    text: m.text,
    sender: m.sender,
    senderName: m.senderName || (m.sender === 'me' ? (currentUser?.name || 'You') : chat.name),
    timestamp: m.timestamp,
    timestampEpoch: m.timestampEpoch,
    date: m.date,
    isEvent: (m as any).isEvent,
    eventTitle: (m as any).eventTitle,
    reactions: m.reactions
  }));

  const groupContext = chat.isGroup ? {
    groupName: chat.name,
    otherMembers: (chat.memberIds || []).filter(id => id !== chat.id).map(id => currentChats.find(c => c.id === id)?.name || id)
  } : undefined;

  const fullSystemPrompt = buildFullPersonaSystemPrompt(
    chat,
    recentMessages,
    currentUser,
    groupContext,
    currentSettings,
    timeGapContext,
    clientTimeContext
  );

  return {
    chatId: chat.id,
    chatName: chat.name,
    chatAvatar: chat.avatar,
    isGroup: !!chat.isGroup,
    instruction: chat.systemInstruction,
    role: chat.role,
    speechStyle: chat.speechStyle,
    language: chat.language,
    about: chat.about,
    humaneSettings: chat.humaneSettings,
    voiceSettings: chat.voiceSettings,
    timeAwarenessEnabled: chat.timeAwarenessEnabled !== false,
    model: normalizeTextModel(currentSettings?.selectedModel),
    provider: currentSettings?.aiProvider || 'vertex',
    customApiKey: currentSettings?.apiKey,
    vertexCustomProjectId: currentSettings?.vertexCustomProjectId,
    vertexCustomLocation: currentSettings?.vertexCustomLocation,
    enableTextStacking: currentSettings?.enableTextStacking !== false,
    textStackingDelay: currentSettings?.textStackingDelay || 10,
    clientTimeContext,
    shareTimeContext: currentSettings?.shareTimeContext !== false,
    shareCalendarNotes: !!currentSettings?.shareCalendarNotes,
    calendarNotes: currentSettings?.calendarNotes || '',
    useSearchGrounding: isSearchGroundingAllowed(currentSettings),
    timeGapContext,
    groupContext,
    fullSystemPrompt,
    systemRules: buildPersonaPrompt(chat, [], currentUser, groupContext, { ...currentSettings, shareTimeContext: false }).systemInstruction,
    customTimeOffsetMs: currentSettings?.timeMode === 'custom' ? currentSettings.customTimeOffsetMs : 0,
    userName: currentUser?.name || 'You',
    userAbout: currentUser?.about || '',
    userStatus: currentUser?.status || 'Online',
    userProfile: {
      name: currentUser?.name || 'You',
      about: currentUser?.about || '',
      status: currentUser?.status || 'Online'
    },
    settings: {
      selectedModel: normalizeTextModel(currentSettings?.selectedModel),
      useSearchGrounding: isSearchGroundingAllowed(currentSettings),
      shareTimeContext: currentSettings?.shareTimeContext !== false,
      shareCalendarNotes: currentSettings?.shareCalendarNotes,
      calendarNotes: currentSettings?.calendarNotes,
      clientTimeContext
    },
    recentMessages
  };
};

let handleNotificationChatSelectGlobal: ((id: string) => void) | null = null;

const avatarCache = new Map<string, string>();

// Helper to format rich reply context for AI prompts
const formatQuotedReplyContext = (replyTo: Message, fallbackAuthorName?: string): string => {
  const author = replyTo.sender === 'me' ? 'You' : (replyTo.senderName || fallbackAuthorName || 'Contact');
  const isImage = replyTo.attachment?.type === 'image' || !!replyTo.image;
  const isAudio = replyTo.attachment?.type === 'audio';

  if (isImage) {
    const caption = replyTo.text ? `: "${replyTo.text}"` : '';
    return `[Replying to ${author}'s photo${caption}] `;
  }
  if (isAudio) {
    const transcript = replyTo.text ? ` (transcript: "${replyTo.text}")` : '';
    return `[Replying to ${author}'s voice note${transcript}] `;
  }
  return `[Replying to ${author}: "${replyTo.text || ''}"] `;
};

// Canvas helper to guarantee 1:1 square cropped notification icons with zero stretching across all OS notification shades
const getSquareNotificationIcon = async (url?: string): Promise<string> => {
  const fallback = '/favicon.svg';
  if (!url || typeof window === 'undefined') return fallback;
  if (avatarCache.has(url)) return avatarCache.get(url)!;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 192;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');

        if (!ctx) {
          resolve(url);
          return;
        }

        // Center-crop (aspect-fill cover) into a 1:1 square canvas
        const scale = Math.max(size / img.width, size / img.height);
        const nw = img.width * scale;
        const nh = img.height * scale;
        const dx = (size - nw) / 2;
        const dy = (size - nh) / 2;

        ctx.fillStyle = '#00a884';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, dx, dy, nw, nh);

        const dataUrl = canvas.toDataURL('image/png');
        avatarCache.set(url, dataUrl);
        resolve(dataUrl);
      } catch (e) {
        resolve(url);
      }
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
};

// Robust Native OS Notification Helper for System Tray & Notification Shade
const notificationRevisions = new Map<string, number>();
const showNotification = async (title: string, options: NotificationOptions & { silentUpdate?: boolean }) => {
  if (!('Notification' in window)) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
  const tag = options.tag || title;
  const revision = (notificationRevisions.get(tag) || 0) + 1;
  notificationRevisions.set(tag, revision);

  if (Notification.permission === 'default') {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
    } catch (e) {
      console.warn("Permission request failed", e);
      return;
    }
  }

  if (Notification.permission !== 'granted') return;

  const isSilent = !!options.silentUpdate;
  const avatar = options.icon || options.data?.chatAvatar;
  const squareIcon = avatar ? await getSquareNotificationIcon(avatar as string) : '/favicon.svg';

  const notificationOptions: any = {
    ...options,
    body: options.body,
    icon: squareIcon,
    data: { ...options.data, chatAvatar: squareIcon },
    badge: options.badge || '/badge.svg',
    renotify: !isSilent,
    silent: isSilent,
    vibrate: isSilent ? undefined : [200, 100, 200],
    requireInteraction: false,
    actions: [
      { action: 'reply', title: 'Reply', type: 'text', placeholder: 'Type a message...' },
      { action: 'read', title: 'Mark as read' }
    ]
  };

  // 1. Service Worker Notification (Preferred for Android notification shade with action buttons)
  try {
    if ('serviceWorker' in navigator) {
      const regPromise = navigator.serviceWorker.ready;
      const timeoutPromise = new Promise<null>(resolve => setTimeout(() => resolve(null), 1000));
      const reg = await Promise.race([regPromise, timeoutPromise]);
      // A slow avatar/worker lookup must not replace a newer, more complete reply.
      if (notificationRevisions.get(tag) !== revision) return;
      if (reg && reg.showNotification) {
        await reg.showNotification(title, notificationOptions);
        return;
      }
    }
  } catch (e) {
    console.warn("SW notification failed, falling back to standard Notification", e);
  }

  // 2. Direct Native OS Desktop Notification Fallback
  if (notificationRevisions.get(tag) !== revision) return;
  try {
    const n = new Notification(title, notificationOptions);
    n.onclick = () => {
      window.focus();
      n.close();
      const targetId = (notificationOptions.data && notificationOptions.data.chatId) || notificationOptions.tag;
      if (targetId && typeof handleNotificationChatSelectGlobal === 'function') {
        handleNotificationChatSelectGlobal(targetId);
      }
    };
    setTimeout(() => n.close(), 10000);
  } catch (e) {
    console.warn("Standard Notification API failed", e);
  }
};




let audioBufferCache: AudioBuffer | null = null;
let incomingAudioBufferCache: AudioBuffer | null = null;
let sentAudioBufferCache: AudioBuffer | null = null;
let incomingRawAudio: ArrayBuffer | null = null;
let sentRawAudio: ArrayBuffer | null = null;
let audioContextInstance: AudioContext | null = null;
let isMicCaptureActive = false;
let micCaptureEndedAt = 0;

const closeUiAudioContext = async (): Promise<void> => {
  const ctx = audioContextInstance;
  audioContextInstance = null;
  audioBufferCache = null;
  incomingAudioBufferCache = null;
  sentAudioBufferCache = null;
  if (ctx && ctx.state !== 'closed') {
    try {
      await ctx.close();
    } catch {}
  }
};

const canUseUiAudioContext = (): boolean => {
  if (isMicCaptureActive) return false;
  if (micCaptureEndedAt && Date.now() - micCaptureEndedAt < 500) return false;
  return true;
};

const getAudioContext = () => {
  if (typeof window === 'undefined' || !canUseUiAudioContext()) return null;
  if (audioContextInstance && audioContextInstance.state === 'closed') {
    audioContextInstance = null;
  }
  if (!audioContextInstance) {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      audioContextInstance = new AudioContextClass({ latencyHint: 'playback' });
    }
  }
  return audioContextInstance;
};

const ensureIncomingBuffer = async (ctx: AudioContext): Promise<AudioBuffer | null> => {
  if (incomingAudioBufferCache) return incomingAudioBufferCache;
  if (!incomingRawAudio) {
    const res = await fetch('/whatapp.wav', { cache: 'no-cache' });
    incomingRawAudio = await res.arrayBuffer();
  }
  const decoded = await ctx.decodeAudioData(incomingRawAudio.slice(0));
  audioBufferCache = decoded;
  incomingAudioBufferCache = decoded;
  return decoded;
};

const ensureSentBuffer = async (ctx: AudioContext): Promise<AudioBuffer | null> => {
  if (sentAudioBufferCache) return sentAudioBufferCache;
  if (!sentRawAudio) {
    const res = await fetch('/msgsentpop.mp3', { cache: 'no-cache' });
    sentRawAudio = await res.arrayBuffer();
  }
  const decoded = await ctx.decodeAudioData(sentRawAudio.slice(0));
  sentAudioBufferCache = decoded;
  return decoded;
};

const preloadAudioBuffers = async () => {
  try {
    fetch('/whatapp.wav', { cache: 'no-cache' })
      .then(res => res.arrayBuffer())
      .then(buf => { incomingRawAudio = buf; })
      .catch(e => console.warn("Incoming audio buffer preload fallback:", e));

    fetch('/msgsentpop.mp3', { cache: 'no-cache' })
      .then(res => res.arrayBuffer())
      .then(buf => { sentRawAudio = buf; })
      .catch(e => console.warn("Sent audio buffer preload fallback:", e));
  } catch (e) {
    console.warn("Audio buffer preload fallback:", e);
  }
};

if (typeof window !== 'undefined') {
  void preloadAudioBuffers();
  (window as any).__wassapPrepareAudioForCapture = () => {
    isMicCaptureActive = true;
    return closeUiAudioContext();
  };
  const unlockCtx = () => {
    if (!canUseUiAudioContext()) return;
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    window.removeEventListener('click', unlockCtx);
    window.removeEventListener('keydown', unlockCtx);
    window.removeEventListener('touchstart', unlockCtx);
  };
  window.addEventListener('click', unlockCtx);
  window.addEventListener('keydown', unlockCtx);
  window.addEventListener('touchstart', unlockCtx);
  window.addEventListener('wassap:voice-record-start', () => {
    isMicCaptureActive = true;
    void closeUiAudioContext();
  });
  window.addEventListener('wassap:voice-record-end', () => {
    isMicCaptureActive = false;
    micCaptureEndedAt = Date.now();
    void closeUiAudioContext();
  });
  window.addEventListener('wassap:call-start', () => {
    isMicCaptureActive = true;
    void closeUiAudioContext();
  });
  window.addEventListener('wassap:call-end', () => {
    isMicCaptureActive = false;
    micCaptureEndedAt = Date.now();
    void closeUiAudioContext();
  });
  window.addEventListener('pagehide', () => {
    void closeUiAudioContext();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void closeUiAudioContext();
    }
  });
}

const playIncomingMessageSound = () => {
  if (typeof document !== 'undefined' && document.hidden) return; // Only play sound when actively in the app!
  if (isMicCaptureActive) return;

  // 1. Primary: Web Audio API (when outside mic-capture cooldown)
  try {
    const ctx = getAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const buffer = incomingAudioBufferCache || audioBufferCache;
      if (buffer) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
        return;
      }
      void ensureIncomingBuffer(ctx).then(decoded => {
        if (decoded && canUseUiAudioContext() && audioContextInstance === ctx && ctx.state !== 'closed') {
          const source = ctx.createBufferSource();
          source.buffer = decoded;
          source.connect(ctx.destination);
          source.start(0);
        }
      }).catch(() => {});
      return;
    }
  } catch (e) {
    console.warn("Web Audio API play failed, falling back to HTML5 Audio", e);
  }

  // 2. Fallback: HTML5 Audio (uses standard media route cleanly during SCO settle)
  try {
    const audio = new Audio('/whatapp.wav');
    audio.volume = 1;
    audio.play().catch(e => console.warn("HTML5 Audio play failed:", e));
  } catch (e) {
    console.warn("Failed to play notification sound", e);
  }
};

const playSentMessageSound = () => {
  if (typeof document !== 'undefined' && document.hidden) return; // Only play sound when actively in the app!
  if (isMicCaptureActive) return;

  // 1. Primary: Web Audio API (when outside mic-capture cooldown)
  try {
    const ctx = getAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (sentAudioBufferCache) {
        const source = ctx.createBufferSource();
        source.buffer = sentAudioBufferCache;
        const gainNode = ctx.createGain();
        gainNode.gain.value = 0.85;
        source.connect(gainNode);
        gainNode.connect(ctx.destination);
        source.start(0);
        return;
      }
      void ensureSentBuffer(ctx).then(decoded => {
        if (decoded && canUseUiAudioContext() && audioContextInstance === ctx && ctx.state !== 'closed') {
          const source = ctx.createBufferSource();
          source.buffer = decoded;
          const gainNode = ctx.createGain();
          gainNode.gain.value = 0.85;
          source.connect(gainNode);
          gainNode.connect(ctx.destination);
          source.start(0);
        }
      }).catch(() => {});
      return;
    }
  } catch (e) {
    console.warn("Web Audio API sent sound play failed, falling back to HTML5 Audio", e);
  }

  // 2. Fallback: HTML5 Audio
  try {
    const audio = new Audio('/msgsentpop.mp3');
    audio.volume = 0.85;
    audio.play().catch(e => console.warn("HTML5 Audio sent sound play failed:", e));
  } catch (e) {
    console.warn("Failed to play sent message sound", e);
  }
};




const fragmentTypingDelay = (text: string) => 2350 + Math.min(1250, text.length * 12) + Math.random() * 150;

// Utility to split AI responses into human-like chunks
const splitMessage = (text: string): string[] => {
  if (!text) return [];

  const codeBlocks: string[] = [];
  const placeholderPrefix = "__CODE_BLOCK_";
  
  // 1. Extract code blocks
  let processedText = text.replace(/```[\s\S]*?```/g, (match) => {
    const placeholder = `${placeholderPrefix}${codeBlocks.length}__`;
    codeBlocks.push(match);
    return `\n\n${placeholder}\n\n`;
  });

  const rawChunks = processedText.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
  const finalChunks: string[] = [];

  for (const rawChunk of rawChunks) {
    if (rawChunk.startsWith(placeholderPrefix)) {
      const match = rawChunk.match(/__CODE_BLOCK_(\d+)__/);
      if (match) {
        finalChunks.push(codeBlocks[parseInt(match[1], 10)]);
      }
      continue;
    }

    const words = rawChunk.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    if (wordCount === 0) continue;

    let targetChunksCount = 1;
    if (wordCount <= 8) {
      targetChunksCount = 1;
    } else if (wordCount <= 20) {
      targetChunksCount = 2;
    } else if (wordCount <= 29) {
      targetChunksCount = 3;
    } else {
      targetChunksCount = Math.random() > 0.5 ? 4 : 5; // 4-5 randomly for > 29 words
    }

    if (targetChunksCount === 1) {
      finalChunks.push(rawChunk);
    } else {
      let currentSegment: string[] = [];
      const segmentList: string[] = [];
      
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        currentSegment.push(w);
        
        // Avoid splitting on decimals (e.g. 3.14) or abbreviations (e.g. etc., dr., vs.)
        const isDecimalOrAbbr = /\d+\.\d+$/.test(w) || /^(mr|mrs|dr|ms|prof|sr|jr|vs|etc|eg|ie)\.$/i.test(w);
        const isPunctuationEnd = !isDecimalOrAbbr && (
          /[.!?,\;:\-~—–]+["'”’\)\]*_~]*$/.test(w) ||
          w.endsWith("...")
        );
        const hasTrailingEmoji = !isDecimalOrAbbr && /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]$/u.test(w);
        
        const nextW = words[i+1] ? words[i+1].toLowerCase().replace(/^[^\w]+|[^\w]+$/g, '') : "";
        const isNextConjunction = ["and", "but", "so", "because", "then", "or", "though", "plus", "also", "meanwhile", "anyway"].includes(nextW);
        const shouldSplitConjunction = isNextConjunction && currentSegment.length >= 2;
        
        if (isPunctuationEnd || hasTrailingEmoji || shouldSplitConjunction) {
          segmentList.push(currentSegment.join(' '));
          currentSegment = [];
        }
      }
      if (currentSegment.length > 0) {
        segmentList.push(currentSegment.join(' '));
      }

      let localChunks: string[] = [];
      if (segmentList.length >= targetChunksCount) {
        const idealWordsPerChunk = Math.ceil(wordCount / targetChunksCount);
        let currentChunk = "";
        let currentWordCount = 0;
        
        for (let i = 0; i < segmentList.length; i++) {
          const seg = segmentList[i];
          const segWords = seg.split(/\s+/).length;
          
          if (currentChunk.length === 0) {
            currentChunk = seg;
            currentWordCount = segWords;
          } else {
            const chunksLeft = targetChunksCount - localChunks.length;
            const segmentsLeft = segmentList.length - i;
            
            if (segmentsLeft === chunksLeft - 1) {
              localChunks.push(currentChunk);
              currentChunk = seg;
              currentWordCount = segWords;
            } else if (currentWordCount >= idealWordsPerChunk) {
              localChunks.push(currentChunk);
              currentChunk = seg;
              currentWordCount = segWords;
            } else {
              currentChunk += " " + seg;
              currentWordCount += segWords;
            }
          }
        }
        if (currentChunk) localChunks.push(currentChunk);
        
        while (localChunks.length > targetChunksCount) {
           const last = localChunks.pop();
           if (last !== undefined) {
             localChunks[localChunks.length - 1] += " " + last;
           }
        }
      } else {
        const wordsPerChunk = Math.ceil(wordCount / targetChunksCount);
        let currChunk: string[] = [];
        
        for (let i = 0; i < words.length; i++) {
          currChunk.push(words[i]);
          if (currChunk.length >= wordsPerChunk && localChunks.length < targetChunksCount - 1) {
            localChunks.push(currChunk.join(' '));
            currChunk = [];
          }
        }
        if (currChunk.length > 0) {
          localChunks.push(currChunk.join(' '));
        }
      }
      
      finalChunks.push(...localChunks.filter(c => c.trim().length > 0));
    }
  }

  if (finalChunks.length > 0) {
    const totalWords = finalChunks.join(' ').split(/\s+/).filter(Boolean).length;
    let maxAllowed = 7;
    if (totalWords <= 30) maxAllowed = 4;
    else if (totalWords <= 60) maxAllowed = 5;
    else if (totalWords <= 100) maxAllowed = 6;
    else maxAllowed = 7;

    while (finalChunks.length > maxAllowed) {
      let minLen = Infinity;
      let mergeIdx = 0;
      for (let i = 0; i < finalChunks.length - 1; i++) {
        const combined = finalChunks[i].length + finalChunks[i+1].length;
        if (combined < minLen) {
          minLen = combined;
          mergeIdx = i;
        }
      }
      finalChunks.splice(mergeIdx, 2, finalChunks[mergeIdx] + ' ' + finalChunks[mergeIdx+1]);
    }
    return finalChunks;
  }

  return [text];
};

const convertTo24Hour = (timeStr: string) => {
  if (!timeStr) return timeStr;
  const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!match) return timeStr;
  let [_, hr, min, period] = match;
  let hrNum = parseInt(hr, 10);
  if (period.toLowerCase() === 'pm' && hrNum < 12) hrNum += 12;
  if (period.toLowerCase() === 'am' && hrNum === 12) hrNum = 0;
  return `${String(hrNum).padStart(2, '0')}:${min}`;
};

const getPersonaDefaultVoice = (chat: Partial<Chat>): string => {
  if (chat.voiceSettings?.voiceName) return chat.voiceSettings.voiceName;
  const idMap: Record<string, string> = {
    '1': 'Puck',     // Big Bro
    '2': 'Leda',     // Mom
    '3': 'Zephyr',   // Sis
    '4': 'Aoede',    // My girl
    '5': 'Charon',   // Tom
    '6': 'Achernar', // Meta AI
  };
  if (chat.id && idMap[chat.id]) return idMap[chat.id];
  const combined = `${chat.role || ''} ${chat.name || ''}`.toLowerCase();
  if (combined.includes('brother') || combined.includes('bro') || combined.includes('father') || combined.includes('dad') || combined.includes('boy') || combined.includes('man') || combined.includes('guy')) {
    return 'Puck';
  }
  return 'Aoede';
};

const App: React.FC = () => {
  const callRef = React.useRef<PersonaCall | null>(null);
  const [callSession, setCallSession] = useState<PersonaCall | null>(null);
  const pendingCallDiaries = React.useRef(new Set<string>());
  const diaryControllers = React.useRef(new Map<string, AbortController>());
  const [chats, setChats] = useState<Chat[]>(() => {
    const saved = localStorage.getItem('whatsapp_chats');
    if (saved) {
      try {
        const parsedChats = JSON.parse(saved);
        if (Array.isArray(parsedChats) && parsedChats.length > 0) {
          return parsedChats.map(chat => {
            const defaultVoice = getPersonaDefaultVoice(chat);
            const voiceSettings = chat.voiceSettings ? {
              ...chat.voiceSettings,
              voiceName: chat.voiceSettings.voiceName || defaultVoice
            } : {
              voiceName: defaultVoice,
              frequency: 'off' as const,
              voiceForVoice: true
            };

            const rawMappedMessages = (Array.isArray(chat?.messages) ? chat.messages : []).map(msg => {
              const cleanMsg = {
                ...msg,
                senderName: msg.senderName || (msg.sender === 'me' ? 'You' : (!chat.isGroup ? chat.name : undefined)),
                timestamp: convertTo24Hour(msg?.timestamp || '')
              };
              if (cleanMsg.replyToMessage && !cleanMsg.replyToMessage.senderName) {
                cleanMsg.replyToMessage = {
                  ...cleanMsg.replyToMessage,
                  senderName: cleanMsg.replyToMessage.sender === 'me' ? 'You' : (!chat.isGroup ? chat.name : undefined)
                };
              }
              // Auto-heal legacy raw error bubbles that were saved from transient rate limits/glitches
              if (isRawErrorMessage(cleanMsg.text)) {
                cleanMsg.text = getInCharacterNetworkGlitchExcuse(chat);
              }
              // Only strip an inline copy when the message already has IndexedDB media storage.
              if (cleanMsg.mediaId && cleanMsg.image && cleanMsg.image.length > 500) {
                delete (cleanMsg as any).image;
              }
              return cleanMsg;
            });

            // Dynamically resolve & heal non-regressive monotonic dates for all messages
            let healedMessages = rawMappedMessages;
            try {
              healedMessages = resolveChatMessagesDates(rawMappedMessages, globalActiveSettings);
            } catch (err) {
              console.warn("Date healing fallback for chat:", chat.id, err);
            }

            let healedLastMessage = chat.lastMessage;
            if (isRawErrorMessage(healedLastMessage)) {
              healedLastMessage = healedMessages[healedMessages.length - 1]?.text || "Hey!";
            }

            return {
              ...chat,
              status: 'offline' as const,
              voiceSettings,
              lastMessage: healedLastMessage,
              lastMessageTime: convertTo24Hour(chat?.lastMessageTime || ''),
              messages: healedMessages
            };
          });
        }
      } catch (e) {
        console.error("Failed to parse chats safely", e);
      }
    }
    return INITIAL_CHATS.map(chat => {
      const msgs = (chat.messages || []).map(msg => ({
        ...msg,
        senderName: msg.senderName || (msg.sender === 'me' ? 'You' : (!chat.isGroup ? chat.name : undefined))
      }));
      try {
        return {
          ...chat,
          messages: resolveChatMessagesDates(msgs, globalActiveSettings)
        };
      } catch {
        return { ...chat, messages: msgs };
      }
    });
  });

  const getInitialChatId = (): string => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('chatId') || '';
    } catch {
      return '';
    }
  };

  const initialChatId = getInitialChatId();
  const [activeChatId, setActiveChatId] = useState<string>(initialChatId);
  const activeChatIdRef = React.useRef<string>(initialChatId);
  useEffect(() => { activeChatIdRef.current = activeChatId; }, [activeChatId]);
  const [activeView, setActiveView] = useState<'list' | 'chat'>(initialChatId ? 'chat' : 'list');
  const handleChatSelectRef = React.useRef<(id: string) => void>(() => {});
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [isOnline, setIsOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [showProfilePanel, setShowProfilePanel] = useState(false);
  const [profileClosing, setProfileClosing] = useState(false);
  const profileCloseTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeProfilePanel = React.useCallback(() => {
    if (!isMobile || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShowProfilePanel(false); return; }
    setProfileClosing(true);
    clearTimeout(profileCloseTimer.current);
    profileCloseTimer.current = setTimeout(() => { setShowProfilePanel(false); setProfileClosing(false); }, 220);
  }, [isMobile]);
  useEffect(() => {
    if (!showProfilePanel) setProfileClosing(false);
    return () => clearTimeout(profileCloseTimer.current);
  }, [showProfilePanel]);
  const [showNewChatPanel, setShowNewChatPanel] = useState(false);
  const [showNewGroupPanel, setShowNewGroupPanel] = useState(false);
  const [showUserProfilePanel, setShowUserProfilePanel] = useState(false);
  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  const [showCalendarWidget, setShowCalendarWidget] = useState(false);
  const [showUpdates, setShowUpdates] = useState(false);
  const [diaryStudio, setDiaryStudio] = useState<DiaryStudioRequest | null>(null);
  const [withMeModalChatId, setWithMeModalChatId] = useState<string | null>(null);
  const [ourHomeChatId, setOurHomeChatId] = useState<string | null>(null);
  const [gamesModalChatId, setGamesModalChatId] = useState<string | null>(null);
  const [watchModalChatId, setWatchModalChatId] = useState<string | null>(null);
  const [theaterChatId, setTheaterChatId] = useState<string | null>(null);
  const [memoryStudioState, setMemoryStudioState] = useState<{
    tab?: 'moments' | 'trips' | 'editor';
    editorUrl?: string;
    editorLabel?: string;
    editorCaption?: string;
    editorLocation?: string;
    editorMomentId?: string;
    editorChatId?: string;
    requestNonce?: number;
  } | null>(null);
  const [curatorRequest, setCuratorRequest] = useState<{
    chatId: string;
    imageUrl?: string;
    tripId?: string;
    location?: string;
  } | null>(null);
  const [studioMoments, setStudioMoments] = useState<StudioMoment[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('wassap_studio_moments') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });
  const [trips, setTrips] = useState<TripRecord[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('wassap_trips') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });
  const [momentArticles, setMomentArticles] = useState<MomentArticle[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('wassap_moment_articles') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });
  const [momentDraftRequest, setMomentDraftRequest] = useState<{
    photos: MomentDraftPhoto[];
    defaultChatId?: string;
  } | null>(null);
  const [activeMomentArticle, setActiveMomentArticle] = useState<MomentArticle | null>(null);
  const [dismissedTripKeys, setDismissedTripKeys] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('wassap_dismissed_trips') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem('wassap_studio_moments', JSON.stringify(studioMoments)); } catch {}
  }, [studioMoments]);
  useEffect(() => {
    try { localStorage.setItem('wassap_trips', JSON.stringify(trips)); } catch {}
  }, [trips]);
  useEffect(() => {
    try { localStorage.setItem('wassap_moment_articles', JSON.stringify(momentArticles)); } catch {}
  }, [momentArticles]);
  useEffect(() => {
    try { localStorage.setItem('wassap_dismissed_trips', JSON.stringify(dismissedTripKeys)); } catch {}
  }, [dismissedTripKeys]);

  const handleSaveMomentArticle = (article: MomentArticle) => {
    setMomentArticles(prev => [article, ...prev.filter(a => a.id !== article.id)]);
    const todayKey = getAppDateKey(settingsRef.current);
    const tile = buildMomentArticleMemoryTile(article);
    commitChatUpdate(prev => prev.map(c => {
      if (c.id !== article.chatId) return c;
      const existingSm = c.sessionMemory || { todayDate: todayKey, currentLocation: '', currentCompany: '', todayTimeline: [] };
      const baseTimeline = Array.isArray(existingSm.todayTimeline) ? existingSm.todayTimeline : [];
      return {
        ...c,
        sessionMemory: {
          ...existingSm,
          todayDate: existingSm.todayDate || todayKey,
          todayTimeline: [...baseTimeline, tile].slice(-25),
          updatedAt: new Date().toISOString(),
        },
      };
    }));
  };
  const handleUpdateMomentArticleTitle = (articleId: string, nextTitle: string) => {
    const nowIso = new Date().toISOString();
    setMomentArticles(prev => prev.map(a => a.id === articleId ? { ...a, title: nextTitle, updatedAt: nowIso } : a));
    setActiveMomentArticle(prev => (prev && prev.id === articleId ? { ...prev, title: nextTitle, updatedAt: nowIso } : prev));
  };
  const handleDeleteMomentArticle = (articleId: string) => {
    setMomentArticles(prev => prev.filter(a => a.id !== articleId));
    setActiveMomentArticle(prev => (prev && prev.id === articleId ? null : prev));
  };

  const handleSaveStudioMoment = async (moment: StudioMoment, dataUrl: string) => {
    await saveMedia(moment.mediaId, dataUrl);
    setStudioMoments(prev => [moment, ...prev]);
  };
  const handleReplaceStudioMoment = async (momentId: string, dataUrl: string, caption?: string) => {
    const existing = studioMoments.find(m => m.id === momentId);
    if (!existing) return;
    await saveMedia(existing.mediaId, dataUrl);
    setStudioMoments(prev => prev.map(m => m.id === momentId ? { ...m, caption: caption ?? m.caption, updatedAt: new Date().toISOString() } : m));
  };
  const handleDeleteStudioMoment = (momentId: string) => {
    const target = studioMoments.find(m => m.id === momentId);
    setStudioMoments(prev => prev.filter(m => m.id !== momentId));
    if (target?.mediaId) void deleteMedia(target.mediaId).catch(() => {});
  };
  const handleAddRawStudioFiles = async (files: FileList) => {
    const dateKey = getAppDateKey(settingsRef.current);
    for (const file of Array.from(files).slice(0, 12)) {
      try {
        const dataUrl = await compressImage(file, 1280, 0.85);
        const mediaId = `studio_raw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await handleSaveStudioMoment({
          id: `mom_raw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: 'raw',
          mediaId,
          dateKey,
          createdAt: new Date().toISOString(),
        }, dataUrl);
      } catch {}
    }
  };
  const handleSaveTrip = (trip: TripRecord) => {
    setTrips(prev => [trip, ...prev.filter(t => t.id !== trip.id)]);
  };
  const handleDeleteTrip = (tripId: string) => {
    setTrips(prev => prev.filter(t => t.id !== tripId));
  };
  const handleDismissDetectedTrip = (sourceKey: string) => {
    setDismissedTripKeys(prev => (prev.includes(sourceKey) ? prev : [...prev, sourceKey]));
  };
  const handleUpdateWardrobePresets = (chatId: string, presets: WardrobePreset[]) => {
    commitChatUpdate(prev => prev.map(c => c.id === chatId ? { ...c, wardrobePresets: presets } : c));
  };
  const [autoDiaryToast, setAutoDiaryToast] = useState<{ id: number; chatId: string; entryId: string; message: string } | null>(null);
  const diaryPlayer = useDiaryPlayer();
  useEffect(() => {
    if (!autoDiaryToast) return;
    const t = window.setTimeout(() => setAutoDiaryToast(current => (current?.id === autoDiaryToast.id ? null : current)), 8000);
    return () => window.clearTimeout(t);
  }, [autoDiaryToast]);
  const showDiaryMiniPlayer = Boolean(diaryPlayer.active && diaryPlayer.track && !diaryStudio && !callSession);
  const openDiaryFromMiniPlayer = (chatId: string, entryId: string) => {
    setDiaryStudio({ origin: 'profile', chatId, intent: { type: 'read', bubbleId: entryId } });
  };
  // "To Diary" from the chat selection bar (4B bridge).
  const [diarySaveRequest, setDiarySaveRequest] = useState<{ chatId: string; messageIds: string[] } | null>(null);
  const closingPanelHistoryRef = React.useRef(false);
  const mobilePanelOpen = isMobile && (showSettingsPopover || showNewChatPanel || showNewGroupPanel || showUserProfilePanel || showCalendarWidget || showProfilePanel || showUpdates || Boolean(diaryStudio));

  useEffect(() => {
    if (!mobilePanelOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    let panel: HTMLElement | undefined;
    let addedAttrs: string[] = [];
    const setAttr = (el: HTMLElement, name: string, value: string) => {
      if (!el.hasAttribute(name)) addedAttrs.push(name);
      el.setAttribute(name, value);
    };
    const restoreAttrs = () => {
      if (!panel?.isConnected) return;
      for (const name of addedAttrs) panel.removeAttribute(name);
      addedAttrs = [];
    };
    const focusPanel = () => {
      const next = Array.from(document.querySelectorAll<HTMLElement>('[data-app-panel]'))
        .filter(element => element.getClientRects().length)
        .sort((a, b) => (Number(getComputedStyle(b).zIndex) || 0) - (Number(getComputedStyle(a).zIndex) || 0))[0];
      if (!next || next === panel) return;
      restoreAttrs();
      panel = next;
      setAttr(panel, 'role', 'dialog');
      setAttr(panel, 'aria-modal', 'true');
      setAttr(panel, 'aria-label', panel.dataset.appPanel || 'Panel');
      if (!panel.hasAttribute('tabindex')) {
        addedAttrs.push('tabindex');
        panel.tabIndex = -1;
      }
      (panel.querySelector<HTMLElement>('[data-panel-close]') || panel).focus({ preventScroll: true });
    };
    const handleKey = (event: KeyboardEvent) => {
      if (!panel || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        panel.querySelector<HTMLButtonElement>('[data-panel-close]')?.click();
      } else if (event.key === 'Tab') {
        const targets = Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')).filter(element => element.getClientRects().length);
        const first = targets[0], last = targets[targets.length - 1];
        if (!first) { event.preventDefault(); panel.focus(); }
        else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    // Lazy panels may mount after the effect; focus only when the top panel changes.
    const observer = new MutationObserver(focusPanel);
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true });
    focusPanel();
    window.addEventListener('keydown', handleKey);
    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', handleKey);
      restoreAttrs();
      if (previousFocus?.isConnected && !previousFocus.closest('[inert]')) previousFocus.focus({ preventScroll: true });
    };
  }, [mobilePanelOpen, showSettingsPopover, showNewChatPanel, showNewGroupPanel, showUserProfilePanel, showCalendarWidget, showProfilePanel, showUpdates, diaryStudio]);
  const [chatSearchTerm, setChatSearchTerm] = useState('');
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const chatsRef = React.useRef<Chat[]>(chats);
  const handledTriggersRef = React.useRef<Set<string>>(new Set());
  const activeNotificationSoundChatsRef = React.useRef<Set<string>>(new Set());
  const aiResponseTimeoutsRef = React.useRef<Record<string, number>>({});
  const aiRespondingChatsRef = React.useRef<Set<string>>(new Set());
  const pendingTimeGapsRef = React.useRef<Record<string, string | undefined>>({});
  const pendingReactionContextsRef = React.useRef<Record<string, string | undefined>>({});
  const leftOnReadTimeoutsRef = React.useRef<Record<string, number>>({});
  const handleAutomationTriggerRef = React.useRef<((chatId: string, context: string, triggerId?: string, type?: 'normal' | 'catchup' | 'inactivity' | 'watch-checkin' | 'home-checkin', forceNotification?: boolean) => Promise<{ ok: boolean; kind?: 'text' | 'voice'; error?: string }>) | null>(null);
  const homeCheckInBackoffRef = React.useRef<Record<string, number>>({});
  const watchCheckInBackoffRef = React.useRef<Record<string, number>>({});
  const [watchNextDraft, setWatchNextDraft] = useState<{
    chatId: string;
    title: string;
    episode: string;
    mediaType?: ActiveWatchSession['mediaType'];
    behavior?: ActiveWatchSession['behavior'];
    pacing: ActiveWatchSession['pacing'];
    whisperMode: boolean;
    runtimeMin: number;
    customIdleMin?: number;
    customCooldownMin?: number;
    priorContextNote: string;
  } | null>(null);
  const personaOnlineTimersRef = React.useRef<Record<string, number>>({});
  const personaOnlineExpiresAtRef = React.useRef<Record<string, number>>({});
  const personaDeliveryTimersRef = React.useRef<Record<string, number>>({});
  const personaComingOnlineTimersRef = React.useRef<Record<string, number>>({});
  const personaStatusWatchdogTimersRef = React.useRef<Record<string, number>>({});
  const personaAbortControllersRef = React.useRef<Record<string, AbortController>>({});
  const personaTurnTokensRef = React.useRef<Record<string, number>>({});
  const deletedMessageIdsRef = React.useRef<Set<string>>(new Set());
  const sessionMemorySyncingRef = React.useRef<Set<string>>(new Set());
  const [memorySyncingChatIds, setMemorySyncingChatIds] = useState<string[]>([]);
  const activeMemoryCooldownTimersRef = React.useRef<Record<string, number>>({});
  const pendingActiveSyncChatsRef = React.useRef<Set<string>>(new Set());
  const activeMemorySyncPromisesRef = React.useRef<Record<string, Promise<void>>>({});
  const lastChatActivityAtRef = React.useRef<Record<string, number>>({});
  const isRecordingVoiceNoteRef = React.useRef<boolean>(false);
  useEffect(() => { chatsRef.current = chats; globalActiveChats = chats; }, [chats]);
  useEffect(() => () => {
    (Object.values(activeMemoryCooldownTimersRef.current) as number[]).forEach(t => window.clearTimeout(t));
    activeMemoryCooldownTimersRef.current = {};
  }, []);

  const sendNotificationWithChimeRule = (chatId: string, title: string, avatar: string, bodyText: string, extraData?: any) => {
    const isFirstInChain = !activeNotificationSoundChatsRef.current.has(chatId);
    
    if (isFirstInChain) {
      playIncomingMessageSound();
      activeNotificationSoundChatsRef.current.add(chatId);
    }

    const targetChat = chatsRef.current.find(c => c.id === chatId);
    const personaData = extraData || (targetChat ? buildNotificationPersonaData(targetChat, userRef.current, settingsRef.current) : undefined);

    showNotification(title, {
      body: bodyText,
      icon: avatar,
      tag: chatId,
      silentUpdate: !isFirstInChain,
      data: personaData
    });
  };

  const handleMarkAsRead = React.useCallback((chatId: string, messageIds?: string[], fromNotification = false) => {
    activeNotificationSoundChatsRef.current.delete(chatId);
    recordBackgroundMarkAsRead(chatId);

    setChats(prev => prev.map(c => {
      if (c.id === chatId) {
        const shouldMarkAll = !messageIds || messageIds.length === 0;
        const idsSet = messageIds ? new Set(messageIds) : null;

        let changed = false;
        const updatedMsgs = c.messages.map(m => {
          if ((shouldMarkAll || idsSet?.has(m.id)) && m.status !== 'read' && !(m.sender === 'me' && (m.status === 'failed' || m.status === 'pending'))) {
            changed = true;
            return { ...m, status: 'read' as MessageStatus };
          }
          return m;
        });

        return {
          ...c,
          unreadCount: 0,
          messages: changed ? updatedMsgs : c.messages
        };
      }
      return c;
    }));

    // Clear any pending left-on-read reaction timer for this chat
    if (leftOnReadTimeoutsRef.current[chatId]) {
      clearTimeout(leftOnReadTimeoutsRef.current[chatId]);
      delete leftOnReadTimeoutsRef.current[chatId];
    }

    // Schedule Left-on-Read reaction after a natural hesitation (6.5 to 10s)
    const targetChat = chatsRef.current.find(c => c.id === chatId);
    if (targetChat && !targetChat.isGroup) {
      const lastMsg = targetChat.messages[targetChat.messages.length - 1];
      if (lastMsg && lastMsg.sender === 'other') {
        const delay = 6500 + Math.random() * 3500;
        leftOnReadTimeoutsRef.current[chatId] = window.setTimeout(async () => {
          delete leftOnReadTimeoutsRef.current[chatId];
          const currentChat = chatsRef.current.find(c => c.id === chatId);
          if (!currentChat) return;

          const latestMsg = currentChat.messages[currentChat.messages.length - 1];
          // Guarantee the user hasn't sent a reply in the meantime!
          // Only trigger if document is visible or if triggered in-app, since SW handles background
          if (latestMsg && latestMsg.sender === 'other' && (!document.hidden || !fromNotification)) {
            handleAutomationTriggerRef.current?.(
              chatId,
              `[LEFT ON READ] The user just saw your last message ("${latestMsg.text.slice(0, 50)}") and marked it as read (blue ticks) but did NOT send a reply back. React naturally in character to being left on read in 1 short message.`,
              undefined,
              'inactivity',
              fromNotification
            );
          }
        }, delay);
      }
    }
  }, []);

  // Service Worker Notification Actions Listener (REPLY & MARK AS READ from phone / OS tray)
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      const handleServiceWorkerMessage = async (event: MessageEvent) => {
        const { type, chatId } = event.data || {};
        if (type === 'OPEN_CHAT' && chatId) {
          activeNotificationSoundChatsRef.current.delete(chatId);
          handleChatSelectRef.current(chatId);
        } else if (type === 'BACKGROUND_EXCHANGE_SYNC' && chatId && event.data.personaReplies) {
          const { userMessage, personaReplies } = event.data;
          if (userMessage?.status === 'failed' && !(await getPendingMessages()).some(item => item.id === userMessage.id && item.message.status === 'failed')) return;
          setChats(prev => prev.map(c => {
            if (c.id === chatId) {
              const existingIds = new Set(c.messages.map(m => m.id));
              const toAdd: Message[] = [];
              if (userMessage && !existingIds.has(userMessage.id)) toAdd.push(userMessage);
              for (const r of personaReplies) {
                if (!existingIds.has(r.id)) toAdd.push(r);
              }
              if (toAdd.length === 0 && !personaReplies.length && userMessage?.status !== 'failed') return c;
              const allMsgs = [...c.messages, ...toAdd].map(m => userMessage?.id !== m.id ? m : personaReplies.length ? { ...m, status: 'sent' as MessageStatus } : userMessage.status === 'failed' ? { ...m, status: 'failed' as MessageStatus, deliveryGroupId: userMessage.deliveryGroupId } : m);
              const last = allMsgs[allMsgs.length - 1];
              return {
                ...c,
                unreadCount: 0,
                lastMessage: last?.text || c.lastMessage,
                lastMessageTime: last?.timestamp || c.lastMessageTime,
                messages: allMsgs
              };
            }
            return c;
          }));
        } else if (type === 'INLINE_REPLY' && chatId && event.data.text) {
          const text = event.data.text;
          const targetChat = chatsRef.current.find(c => c.id === chatId);
          if (targetChat) {
            // Process reply in background WITHOUT switching active view or active chat!
            if (leftOnReadTimeoutsRef.current[chatId]) {
              clearTimeout(leftOnReadTimeoutsRef.current[chatId]);
              delete leftOnReadTimeoutsRef.current[chatId];
            }

            const timestamp = getFormattedTime();
            const date = getDateKey();
            const userMsg: Message = event.data.userMessage || {
              id: Date.now().toString(),
              text,
              sender: 'me',
              date,
              timestamp,
              timestampEpoch: getAppNow(settingsRef.current).getTime(),
              status: 'sent'
            };

            setChats(prev => prev.map(c => {
              if (c.id === chatId) {
                return {
                  ...c,
                  unreadCount: 0,
                  lastMessage: text,
                  lastMessageTime: timestamp,
                  messages: c.messages.some(m => m.id === userMsg.id) ? c.messages : [...c.messages, userMsg]
                };
              }
              return c;
            }));

            const updatedMessages = targetChat.messages.some(m => m.id === userMsg.id) ? targetChat.messages : [...targetChat.messages, userMsg];
            const memoryContext = buildMemoryRecallContext(targetChat, text);
            const scheduleContext = buildScheduleContext(targetChat);
            const timeGapContext = getTimeGapAndFrequencyContext(updatedMessages, false, settingsRef.current, targetChat.timeAwarenessEnabled !== false);
            const combinedContexts = combinePersonaContexts(memoryContext, buildPermaMemoryContext(targetChat), buildSessionMemoryContext(targetChat), buildLiveActivityContext(targetChat), scheduleContext, timeGapContext);

            if (targetChat.isGroup) {
              handleGroupResponse(targetChat, updatedMessages, combinedContexts, true);
            } else {
              handleSingleResponse(targetChat, updatedMessages, combinedContexts, false, '', true);
            }
          }
        } else if (type === 'MARK_AS_READ' && chatId) {
          handleMarkAsRead(chatId, undefined, event.data?.fromNotification ?? true);
        }
      };

      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
      return () => navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
    }
  }, []);

  // User and Settings State
  const [user, setUser] = useState<UserProfile>(() => {
    const saved = localStorage.getItem('whatsapp_user');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return {
            name: 'You',
            about: 'Hey there! I am using WhatsApp.',
            status: 'Available',
            avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200&h=200&fit=crop',
            ...parsed
          };
        }
      } catch (e) {
        console.error("Failed to parse user profile safely", e);
      }
    }
    return {
      name: 'You',
      about: 'Hey there! I am using WhatsApp.',
      status: 'Available',
      avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200&h=200&fit=crop'
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem('whatsapp_user', JSON.stringify(user));
      globalActiveUser = user;
    } catch (e) {
      console.warn("Failed to save user profile to localStorage:", e);
    }
  }, [user]);
  globalActiveUser = user;

  const userRef = React.useRef<UserProfile>(user);
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Clear title notification when tab becomes visible
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        document.title = 'Wassap v1.9.9.9';
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = localStorage.getItem('whatsapp_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          let activeVoiceModel = parsed.selectedVoiceModel;
          if (!activeVoiceModel || activeVoiceModel === 'gemini-3.1-flash-tts-preview') {
            activeVoiceModel = DEFAULT_VOICE_MODEL;
          }
          const migratedLiveModel = !parsed.liveModelMigratedV4 && (!parsed.selectedLiveModel || parsed.selectedLiveModel === 'gemini-3.8-live')
            ? DEFAULT_LIVE_MODEL
            : normalizeLiveModel(parsed.selectedLiveModel);
          const migratedImageModel = !parsed.imageModelMigratedV3 && (!parsed.selectedImageModel || parsed.selectedImageModel === 'gemini-3.1-flash-lite-image' || parsed.selectedImageModel === 'gemini-3.1-flash-image')
            ? DEFAULT_IMAGE_MODEL
            : normalizeImageModel(parsed.selectedImageModel);
          return {
            theme: 'light',
            shareUserInfo: true,
            fontSize: 14.5,
            aiProvider: 'vertex',
            chatWallpaper: 'default',
            chatWallpaperOpacity: 0.85,
            selectedVoiceModel: DEFAULT_VOICE_MODEL,
            enableDynamicOnlinePresence: false,
            sessionMemoryEnabled: true,
            ...parsed,
            sessionMemoryMode: 'auto',
            selectedModel: normalizeTextModel(parsed.selectedModel),
            selectedImageModel: migratedImageModel,
            imageModelMigratedV3: true,
            selectedLiveModel: migratedLiveModel,
            liveModelMigratedV4: true,
            isVertexUnlocked: false,
            ...(activeVoiceModel ? { selectedVoiceModel: activeVoiceModel } : {})
          };
        }
      } catch (e) {
        console.error("Failed to parse settings safely", e);
      }
    }
    return {
      theme: 'light',
      shareUserInfo: true,
      fontSize: 14.5,
      aiProvider: 'vertex',
      chatWallpaper: 'default',
      chatWallpaperOpacity: 0.85,
      isVertexUnlocked: false,
      selectedImageModel: DEFAULT_IMAGE_MODEL,
      imageModelMigratedV3: true,
      selectedVoiceModel: DEFAULT_VOICE_MODEL,
      selectedLiveModel: DEFAULT_LIVE_MODEL,
      liveModelMigratedV4: true,
      enableDynamicOnlinePresence: false,
      sessionMemoryEnabled: true,
      sessionMemoryMode: 'auto'
    };
  });

  useEffect(() => {
    let cancelled = false;
    const checkUnlock = () => {
      fetch('/api/gemini/auth').then(res => {
        if (!cancelled && (res.ok || res.status === 401)) {
          setSettings(previous => previous.isVertexUnlocked === res.ok ? previous : { ...previous, isVertexUnlocked: res.ok });
        }
      }).catch(error => console.warn('Cloud unlock check unavailable:', error));
    };
    checkUnlock();
    window.addEventListener('online', checkUnlock);
    return () => { cancelled = true; window.removeEventListener('online', checkUnlock); };
  }, []);

  const settingsRef = React.useRef<AppSettings>(settings);
  useEffect(() => {
    settingsRef.current = settings;
    globalActiveSettings = settings;
  }, [settings]);
  globalActiveSettings = settings;

  useEffect(() => {
    const root = document.documentElement;
    const fontSize = settings.fontSize || 14.5;
    root.style.setProperty('--msg-font-size', `${fontSize}px`);
    root.style.setProperty('--input-font-size', `${fontSize + 2.5}px`);
  }, [settings.fontSize]);

  useEffect(() => {
    localStorage.setItem('whatsapp_settings', JSON.stringify(settings));
  }, [settings]);

  // Throttled and safe localStorage saver for chats state (prevents main thread freeze & quota crashes)
  const saveTimeoutRef = React.useRef<number | null>(null);

  const saveChatsNow = (currentChats: Chat[]) => {
    try {
      const sanitizedChats = currentChats.map(c => ({
        ...c,
        messages: (c.messages || []).map(m => {
          if (m.mediaId && m.image && m.image.length > 500) {
            const { image, ...rest } = m;
            return rest as Message;
          }
          return m;
        })
      }));
      localStorage.setItem('whatsapp_chats', JSON.stringify(sanitizedChats));
      return true;
    } catch (e) {
      console.warn("Throttled localStorage save failed safely:", e);
      return false;
    }
  };

  const commitChatUpdate = (update: (previous: Chat[]) => Chat[]) => {
    const next = update(chatsRef.current);
    chatsRef.current = next;
    const saved = saveChatsNow(next);
    setChats(next);
    return saved;
  };

  // Diary Studio writes go through the same synchronous commit, so chatsRef and localStorage never lag behind.
  const updateDiaryChat: UpdateDiaryChat = (chatId, updater) =>
    commitChatUpdate(previous => previous.map(chat => (chat.id === chatId ? updater(chat) : chat)));

  const completeQueuedTurn = async (chatId: string, messageIds: string[]) => {
    if (!saveChatsNow(chatsRef.current)) return;
    const answered = new Set(messageIds);
    for (const item of await getPendingMessages()) {
      if (item.chatId === chatId && answered.has(item.id)) await removePendingMessage(item.id);
    }
  };

  const failQueuedTurn = async (chat: Chat, messageIds: string[]) => {
    if (!messageIds.length) return;
    await setPendingDeliveryStatus(chat.id, messageIds, 'failed');
    commitChatUpdate(previous => previous.map(current => current.id !== chat.id ? current : { ...current, messages: current.messages.map(message => messageIds.includes(message.id) ? { ...message, status: 'failed' as MessageStatus, deliveryGroupId: messageIds.at(-1) } : message) }));
  };

  useEffect(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = window.setTimeout(() => {
      saveChatsNow(chats);
    }, 400);

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [chats]);

  // Ensure any pending state is saved immediately on page exit / unload
  useEffect(() => {
    const handleBeforeUnload = () => {
      saveChatsNow(chatsRef.current);
      try {
        localStorage.setItem('whatsapp_user', JSON.stringify(user));
        localStorage.setItem('whatsapp_settings', JSON.stringify(settings));
      } catch (e) {
        console.warn("Unload save failed:", e);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    const saveWhenHidden = () => { if (document.hidden) handleBeforeUnload(); };
    document.addEventListener('visibilitychange', saveWhenHidden);
    window.addEventListener('pagehide', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', saveWhenHidden);
      window.removeEventListener('pagehide', handleBeforeUnload);
    };
  }, [user, settings]);

  const activeChat = chats.find(c => c.id === activeChatId) || null;
  const unreadTotal = chats.reduce((sum, c) => sum + (c.archived ? 0 : c.unreadCount || 0), 0);

  useEffect(() => {
    const metaThemeColor = document.querySelector('meta[name="theme-color"]') || document.getElementById('theme-color-meta');
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
      if (metaThemeColor) metaThemeColor.setAttribute('content', '#0b1014');
    } else {
      document.documentElement.classList.remove('dark');
      if (metaThemeColor) metaThemeColor.setAttribute('content', '#ffffff');
    }
  }, [settings.theme]);

  const isBusyChatStatus = (status?: string): boolean => {
    if (!status) return false;
    return status === 'typing...' || 
           status === 'recording audio...' || 
           status.includes('typing') || 
           status.includes('recording');
  };

  const isPersonaPresent = (status?: string): boolean => status === 'online' || isBusyChatStatus(status);

  const clearChatActiveStatus = (chatId: string) => {
    const current = chatsRef.current.find(c => c.id === chatId);
    if (isBusyChatStatus(current?.status)) {
      setChatStatus(chatId, 'online');
    }
  };

  const setChatStatus = (chatId: string, status: string, lastSeenTimeOverride?: string) => {
    // 1. Clear any active watchdog timer for this chat
    if (personaStatusWatchdogTimersRef.current[chatId]) {
      clearTimeout(personaStatusWatchdogTimersRef.current[chatId]);
      delete personaStatusWatchdogTimersRef.current[chatId];
    }

    // 2. If status is busy (typing... or recording audio...), arm an emergency watchdog beyond bounded text + TTS requests
    if (isBusyChatStatus(status)) {
      const currentTurnToken = personaTurnTokensRef.current[chatId] || Date.now();
      personaTurnTokensRef.current[chatId] = currentTurnToken;

      personaStatusWatchdogTimersRef.current[chatId] = window.setTimeout(() => {
        delete personaStatusWatchdogTimersRef.current[chatId];
        const targetChat = chatsRef.current.find(c => c.id === chatId);
        if (targetChat && isBusyChatStatus(targetChat.status)) {
          // If turn token has already progressed or completed, do not trigger stale watchdog
          if (personaTurnTokensRef.current[chatId] !== currentTurnToken) {
            return;
          }

          console.warn(`[Anti-Stall Watchdog] Persona ${targetChat.name} (${chatId}) stuck in "${targetChat.status}" for >90s. Auto-recovering status.`);

          // Invalidate turn token immediately so any late background response is strictly dropped
          personaTurnTokensRef.current[chatId] = 0;

          // Release active generation locks and abort stuck network request
          aiRespondingChatsRef.current.delete(chatId);
          if (personaAbortControllersRef.current[chatId]) {
            personaAbortControllersRef.current[chatId].abort();
            delete personaAbortControllersRef.current[chatId];
          }

          // Recover status to online briefly before settling offline
          setChatStatus(chatId, 'online');
          schedulePersonaOffline(chatId, 4000, true);


        }
      }, 90000);
    }

    if (status === 'offline' && typeof personaOnlineExpiresAtRef !== 'undefined') {
      delete personaOnlineExpiresAtRef.current[chatId];
    }

    const applyChatStatus = (prev: Chat[]) => prev.map(c => {
      if (c.id === chatId) {
        const updatedLastSeen = status === 'offline'
          ? (lastSeenTimeOverride || c.lastSeenTime || getFormattedTime())
          : c.lastSeenTime;
        return { ...c, status: status as any, lastSeenTime: updatedLastSeen };
      }
      return c;
    });
    chatsRef.current = applyChatStatus(chatsRef.current);
    setChats(applyChatStatus);
  };

  const cancelPersonaOfflineTimer = (chatId: string) => {
    if (personaOnlineTimersRef.current[chatId]) {
      clearTimeout(personaOnlineTimersRef.current[chatId]);
      delete personaOnlineTimersRef.current[chatId];
    }
    if (typeof personaOnlineExpiresAtRef !== 'undefined') {
      delete personaOnlineExpiresAtRef.current[chatId];
    }
  };

  const getPersonaOnlineDuration = (customDelayMs?: number, exactDuration = false): number => {
    if (customDelayMs !== undefined && (exactDuration || customDelayMs !== 35000)) {
      return customDelayMs;
    }
    const currentSettings = settingsRef.current;
    if (currentSettings.enableDynamicOnlinePresence && currentSettings.enableTextStacking !== false) {
      const stackingSeconds = currentSettings.textStackingDelay || 10;
      return Math.round(stackingSeconds * 0.75 * 1000);
    }
    return 35000;
  };

  const schedulePersonaOffline = (chatId: string, delayMs = 35000, exactDuration = false) => {
    cancelPersonaOfflineTimer(chatId);
    const effectiveDelay = getPersonaOnlineDuration(delayMs, exactDuration);
    const expiresAt = Date.now() + effectiveDelay;
    if (typeof personaOnlineExpiresAtRef !== 'undefined') {
      personaOnlineExpiresAtRef.current[chatId] = expiresAt;
    }
    personaOnlineTimersRef.current[chatId] = window.setTimeout(() => {
      delete personaOnlineTimersRef.current[chatId];
      const current = chatsRef.current.find(c => c.id === chatId);
      if (callRef.current?.chat.id === chatId && callRef.current.snapshot.status !== 'ended') {
        if (typeof personaOnlineExpiresAtRef !== 'undefined') delete personaOnlineExpiresAtRef.current[chatId];
        return;
      }
      if (!current) {
        if (typeof personaOnlineExpiresAtRef !== 'undefined') delete personaOnlineExpiresAtRef.current[chatId];
        return;
      }
      if (isBusyChatStatus(current.status) || aiRespondingChatsRef.current.has(chatId) || aiResponseTimeoutsRef.current[chatId]) {
        const hasActiveTurn = aiRespondingChatsRef.current.has(chatId) || Boolean(aiResponseTimeoutsRef.current[chatId]);
        const hasWatchdog = Boolean(personaStatusWatchdogTimersRef.current[chatId]);
        if (hasActiveTurn || hasWatchdog || !isBusyChatStatus(current.status)) {
          schedulePersonaOffline(chatId, delayMs, exactDuration);
          return;
        }
      }
      if (typeof personaOnlineExpiresAtRef !== 'undefined') {
        delete personaOnlineExpiresAtRef.current[chatId];
      }
      setChatStatus(chatId, 'offline', getFormattedTime(expiresAt));
    }, effectiveDelay);
  };

  const settlePersonaPresenceAfterCall = (chatId: string) => {
    if (callRef.current?.chat.id === chatId && callRef.current.snapshot.status !== 'ended') return;
    const current = chatsRef.current.find(c => c.id === chatId);
    if (!current) return;
    if (isBusyChatStatus(current.status)) {
      setChatStatus(chatId, 'online');
      schedulePersonaOffline(chatId, 4000, true);
      return;
    }
    if (current.status === 'online') {
      schedulePersonaOffline(chatId, 4000, true);
    }
  };

  const reconcileExpiredOnlinePresences = (refreshSuspendedTimers = false) => {
    const now = Date.now();
    const expiresMap = typeof personaOnlineExpiresAtRef !== 'undefined' ? personaOnlineExpiresAtRef.current : {};
    for (const chat of chatsRef.current) {
      if (callRef.current?.chat.id === chat.id && callRef.current.snapshot.status !== 'ended') continue;
      const hasActiveTurn = aiRespondingChatsRef.current.has(chat.id) || Boolean(aiResponseTimeoutsRef.current[chat.id]);
      if (hasActiveTurn) continue;

      if (chat.status === 'online') {
        const expiresAt = expiresMap[chat.id];
        if (typeof expiresAt === 'number') {
          if (now >= expiresAt) {
            cancelPersonaOfflineTimer(chat.id);
            setChatStatus(chat.id, 'offline', getFormattedTime(expiresAt));
          } else if (refreshSuspendedTimers || !personaOnlineTimersRef.current[chat.id]) {
            schedulePersonaOffline(chat.id, Math.max(500, expiresAt - now), true);
          }
        } else if (!personaOnlineTimersRef.current[chat.id]) {
          schedulePersonaOffline(chat.id, 3000, true);
        }
      } else if (isBusyChatStatus(chat.status) && !personaStatusWatchdogTimersRef.current[chat.id]) {
        cancelPersonaOfflineTimer(chat.id);
        setChatStatus(chat.id, 'offline', getFormattedTime(now));
      }
    }
  };

  const markUserMessagesDelivered = (chatId: string, messageIds?: string[]) => {
    setChats(prev => prev.map(c => {
      if (c.id === chatId) {
        let changed = false;
        const newMsgs = c.messages.map(m => {
          if (m.sender === 'me' && (!messageIds || messageIds.includes(m.id)) && (m.status === 'sent' || (m.status === 'pending' && messageIds?.includes(m.id)))) {
            changed = true;
            return { ...m, status: 'delivered' as const };
          }
          return m;
        });
        return changed ? { ...c, messages: newMsgs } : c;
      }
      return c;
    }));
  };

  const markUserMessagesRead = (chatId: string, messageIds?: string[]) => {
    setChats(prev => prev.map(c => {
      if (c.id === chatId) {
        let changed = false;
        const newMsgs = c.messages.map(m => {
          if (m.sender === 'me' && (!messageIds || messageIds.includes(m.id)) && m.status !== 'read' && m.status !== 'failed' && (m.status !== 'pending' || messageIds?.includes(m.id))) {
            changed = true;
            return { ...m, status: 'read' as const };
          }
          return m;
        });
        return changed ? { ...c, messages: newMsgs } : c;
      }
      return c;
    }));
  };

  const buildMemoryRecallContext = (chat: Chat, text: string) => {
    const isExplicitRecall = /[@\\\/]rem\b/i.test(text);
    if (!isExplicitRecall) return undefined;
    return buildCombinedRemRecallBlock(text, chat.memoryBubbles, chat.permaMemories, getDateKey());
  };

  const handleSaveMemory = (chatId: string, memory: MemoryBubble) => {
    if (memory.chatId !== chatId) return;
    setChats(prev => prev.map(chat => {
      if (chat.id !== chatId) return chat;
      return {
        ...chat,
        memoryEnabled: true,
        memoryBubbles: [...(chat.memoryBubbles || []), memory]
      };
    }));
  };

  const handleSavePermaMemory = (chatId: string, item: PermaMemoryItem) => {
    setChats(prev => prev.map(chat => {
      if (chat.id !== chatId) return chat;
      const key = normalizePermaMemoryKey(item.text, item.eventDate);
      const nextDismissed = (chat.dismissedPermaKeys || []).filter(k => k !== key);
      const merged = mergePermaMemories(chat.permaMemories, [item], {
        dismissedKeys: nextDismissed,
        defaultSource: item.source || 'pin',
        todayDate: getDateKey(),
      });
      return {
        ...chat,
        permaMemories: merged,
        dismissedPermaKeys: nextDismissed,
      };
    }));
  };

  const combinePersonaContexts = (...contexts: Array<string | undefined>) => contexts.filter(Boolean).join('\n\n');

  const buildPermaMemoryContext = (chat: Chat) =>
    buildPermaMemoryContextBlock(chat.permaMemories, getDateKey());

  const buildSessionMemoryContext = (chat: Chat) =>
    buildSessionMemoryContextBlock(chat.sessionMemory, getDateKey(), settingsRef.current.sessionMemoryEnabled !== false);

  const buildLiveActivityContext = (chat: Chat) =>
    combinePersonaContexts(
      buildHomeLifeContextPrompt(chat.homeLife, chat.name),
      buildActivityContextPrompt(chat.activeActivitySession),
      buildGameContextPrompt(chat.activeGameState),
      buildWatchContextPrompt(chat.activeWatchSession)
    ) || undefined;

  // Quiet save: NEVER appends event bubbles or floating banners when tweaking Our Home.
  const handleSaveHomeLife = (chatId: string, config: HomeLifeConfig) => {
    delete homeCheckInBackoffRef.current[chatId];
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, homeLife: config } : c
    ));
  };

  // Manual test trigger for Cozy Home Check-Ins (bypasses cooldown/quiet hours and does NOT reset lastHomeCheckInAtMs).
  const handleTestHomeCheckIn = async (
    chatId: string,
    draftConfig: HomeLifeConfig
  ): Promise<{ ok: boolean; kind?: 'text' | 'voice'; error?: string }> => {
    const prompt = buildHomeCheckInPrompt(draftConfig);
    const fn = handleAutomationTriggerRef.current;
    if (!fn) return { ok: false, error: 'Automation handler is not ready yet.' };
    return fn(chatId, prompt.promptContext, undefined, 'home-checkin', true);
  };

  // Opt-in Cozy Home Check-Ins (strictly OFF by default, quiet 00:30-08:00, configurable cooldown defaulting to 4h)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!isAutoHomeCheckInsAllowed(settingsRef.current)) return;
      if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
      const nowDate = getAppNow(settingsRef.current);
      const nowMs = Date.now();
      for (const chat of chatsRef.current) {
        if (chat.isGroup || !chat.homeLife?.enabled || !chat.homeLife.autoCheckInsEnabled) continue;
        if (chat.activeWatchSession?.running) continue;
        if (aiRespondingChatsRef.current.has(chat.id)) continue;
        if ((homeCheckInBackoffRef.current[chat.id] || 0) > nowMs) continue;
        let lastUserMs = 0;
        for (let i = chat.messages.length - 1; i >= 0; i--) {
          const m = chat.messages[i];
          if (m.sender === 'me' && !m.isEvent && !m.isDeleted && m.timestampEpoch) {
            lastUserMs = m.timestampEpoch;
            break;
          }
        }
        const eligible = evaluateHomeCheckInEligibility({
          homeLife: chat.homeLife,
          lastUserMessageAtMs: lastUserMs,
          nowDate,
          nowMs,
        });
        if (!eligible) continue;
        void handleAutomationTriggerRef.current?.(chat.id, eligible.promptContext, undefined, 'home-checkin', false).then((res) => {
          if (res?.ok) {
            delete homeCheckInBackoffRef.current[chat.id];
            commitChatUpdate(prev => prev.map(c =>
              c.id === chat.id && c.homeLife
                ? { ...c, homeLife: { ...c.homeLife, lastHomeCheckInAtMs: Date.now() } }
                : c
            ));
          } else {
            // Brief 10-minute backoff on failed attempt so errors never spam every 60s or burn the full cooldown.
            homeCheckInBackoffRef.current[chat.id] = Date.now() + 10 * 60 * 1000;
          }
        });
      }
    }, 60000);
    return () => window.clearInterval(id);
  }, []);

  const handleStartWatch = (chatId: string, watch: ActiveWatchSession) => {
    const nowDate = getAppNow(settingsRef.current);
    const label = watch.episode ? `${watch.title} (${watch.episode})` : watch.title;
    const eventMsg: Message = {
      id: `evt_watch_start_${Date.now()}`,
      sender: 'me',
      isEvent: true,
      eventTitle: 'Movie Watch Started',
      text: `Watching "${label}" together (${watch.pacing} pacing${watch.whisperMode ? ', whisper on' : ''})`,
      timestamp: getAppFormattedTime(settingsRef.current),
      timestampEpoch: nowDate.getTime(),
      status: 'read',
    };
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, activeWatchSession: watch, messages: [...c.messages, eventMsg] } : c
    ));
  };

  const handleUpdateWatch = (chatId: string, watch: ActiveWatchSession) => {
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, activeWatchSession: watch } : c
    ));
  };

  const handleEndWatch = (chatId: string, watch: ActiveWatchSession) => {
    const nowDate = getAppNow(settingsRef.current);
    const todayKey = getAppDateKey(settingsRef.current);
    const label = watch.episode ? `${watch.title} (${watch.episode})` : watch.title;
    const tile = buildWatchEndMemoryTile(watch, nowDate.getTime());
    const eventMsg: Message = {
      id: `evt_watch_end_${Date.now()}`,
      sender: 'me',
      isEvent: true,
      eventTitle: 'Movie Watch Ended',
      text: `Finished watching "${label}" at ${formatWatchTimestamp(getWatchElapsedSec(watch, nowDate.getTime()))}`,
      timestamp: getAppFormattedTime(settingsRef.current),
      timestampEpoch: nowDate.getTime(),
      status: 'read',
    };
    commitChatUpdate(prev => prev.map(c => {
      if (c.id !== chatId) return c;
      const existingSm = c.sessionMemory || {
        todayDate: todayKey,
        currentLocation: '',
        currentCompany: '',
        todayTimeline: [],
      };
      const baseTimeline = Array.isArray(existingSm.todayTimeline) ? existingSm.todayTimeline : [];
      return {
        ...c,
        activeWatchSession: undefined,
        messages: [...c.messages, eventMsg],
        sessionMemory: {
          ...existingSm,
          todayDate: existingSm.todayDate || todayKey,
          todayTimeline: [...baseTimeline, tile].slice(-25),
          updatedAt: new Date().toISOString(),
        },
      };
    }));
    if (theaterChatId === chatId) setTheaterChatId(null);
  };

  const handlePrepareNextEpisode = (chatId: string, prevWatch: ActiveWatchSession) => {
    const nextEp = incrementEpisodeLabel(prevWatch.episode);
    const carryover = buildPriorCarryoverNote(prevWatch);
    handleEndWatch(chatId, prevWatch);
    setWatchNextDraft({
      chatId,
      title: prevWatch.title,
      episode: nextEp,
      mediaType: prevWatch.mediaType,
      behavior: prevWatch.behavior,
      pacing: prevWatch.pacing,
      whisperMode: prevWatch.whisperMode,
      runtimeMin: Math.max(5, Math.round(prevWatch.runtimeSec / 60)),
      customIdleMin: prevWatch.customIdleMin,
      customCooldownMin: prevWatch.customCooldownMin,
      priorContextNote: carryover,
    });
    setWatchModalChatId(chatId);
  };

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!isAutoWatchNudgesAllowed(settingsRef.current)) return;
      if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
      const nowMs = Date.now();
      for (const chat of chatsRef.current) {
        const ws = chat.activeWatchSession;
        if (!ws || !ws.running || ws.autoNudgeDisabled || ws.pacing === 'manual') continue;
        if (aiRespondingChatsRef.current.has(chat.id)) continue;
        if ((watchCheckInBackoffRef.current[chat.id] || 0) > nowMs) continue;
        let lastUserMs = Date.parse(ws.startedAt) || nowMs;
        for (let i = chat.messages.length - 1; i >= 0; i--) {
          const m = chat.messages[i];
          if (m.sender === 'me' && !m.isEvent && !m.isDeleted && m.timestampEpoch) {
            lastUserMs = Math.max(lastUserMs, m.timestampEpoch);
            break;
          }
        }
        const eligible = evaluateWatchNudgeEligibility({
          session: ws,
          lastUserMessageAtMs: lastUserMs,
          nowMs,
        });
        if (!eligible) continue;
        const beatId = eligible.beat.id;
        const beatMood = eligible.beat.mood;
        void handleAutomationTriggerRef.current?.(chat.id, eligible.promptContext, beatId, 'watch-checkin', true).then((res) => {
          if (res?.ok) {
            delete watchCheckInBackoffRef.current[chat.id];
            const doneMs = Date.now();
            commitChatUpdate(prev => prev.map(c => {
              if (c.id !== chat.id || !c.activeWatchSession) return c;
              return {
                ...c,
                activeWatchSession: {
                  ...c.activeWatchSession,
                  lastNudgeAtMs: doneMs,
                  lastMood: beatMood,
                  beats: c.activeWatchSession.beats.map(b =>
                    b.id === beatId ? { ...b, triggered: true } : b
                  ),
                  updatedAt: new Date(doneMs).toISOString(),
                },
              };
            }));
          } else {
            // Brief 2-minute backoff on failed attempt so we never burn a key story beat or spam requests
            watchCheckInBackoffRef.current[chat.id] = Date.now() + 2 * 60 * 1000;
          }
        });
      }
    }, 30000);
    return () => window.clearInterval(id);
  }, []);

  const handleStartActivity = (chatId: string, session: ActiveActivitySession) => {
    const nowTime = getAppFormattedTime(settingsRef.current);
    const placePart = session.location ? ` at ${session.location}` : '';
    const eventMsg: Message = {
      id: `evt_act_start_${Date.now()}`,
      sender: 'me',
      isEvent: true,
      eventTitle: 'With Me Started',
      text: `Started "${session.title}"${placePart} together (${session.vibe} vibe)`,
      timestamp: nowTime,
      timestampEpoch: getAppNow(settingsRef.current).getTime(),
      status: 'read',
    };
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId
        ? {
            ...c,
            activeActivitySession: session,
            messages: [...c.messages, eventMsg],
          }
        : c
    ));
  };

  const handleUpdateActivity = (chatId: string, session: ActiveActivitySession) => {
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, activeActivitySession: session } : c
    ));
  };

  const handleEndActivity = (chatId: string, session: ActiveActivitySession) => {
    const nowDate = getAppNow(settingsRef.current);
    const nowTime = getAppFormattedTime(settingsRef.current);
    const todayKey = getAppDateKey(settingsRef.current);
    const tile = buildActivityEndMemoryTile(session, nowDate.getTime());
    const elapsed = formatElapsedDuration(session.startedAt, nowDate.getTime());
    const where = session.location ? ` at ${session.location}` : '';
    const eventMsg: Message = {
      id: `evt_act_end_${Date.now()}`,
      sender: 'me',
      isEvent: true,
      eventTitle: 'With Me Ended',
      text: `Wrapped up "${session.title}"${where} after ${elapsed}`,
      timestamp: nowTime,
      timestampEpoch: nowDate.getTime(),
      status: 'read',
    };
    commitChatUpdate(prev => prev.map(c => {
      if (c.id !== chatId) return c;
      const existingSm = c.sessionMemory || {
        todayDate: todayKey,
        currentLocation: '',
        currentCompany: '',
        todayTimeline: [],
      };
      const baseTimeline = Array.isArray(existingSm.todayTimeline) ? existingSm.todayTimeline : [];
      const nextTimeline = [...baseTimeline, tile].slice(-25);
      return {
        ...c,
        activeActivitySession: undefined,
        messages: [...c.messages, eventMsg],
        sessionMemory: {
          ...existingSm,
          todayDate: existingSm.todayDate || todayKey,
          todayTimeline: nextTimeline,
          updatedAt: new Date().toISOString(),
        },
      };
    }));
  };

  const handleStartGame = (chatId: string, game: ActiveGameState) => {
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, activeGameState: game } : c
    ));
    if (activeChatIdRef.current === chatId) {
      void handleSendMessage(buildGameOpeningMessage(game));
    }
  };

  const handleUpdateGame = (chatId: string, game: ActiveGameState) => {
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId ? { ...c, activeGameState: game } : c
    ));
  };

  const handleEndGame = (chatId: string, game: ActiveGameState) => {
    const def = getGameDefinition(game.gameType);
    const nowDate = getAppNow(settingsRef.current);
    const eventMsg: Message = {
      id: `evt_game_end_${Date.now()}`,
      sender: 'me',
      isEvent: true,
      eventTitle: 'Game Ended',
      text: `Ended ${def.label} after round ${game.round}`,
      timestamp: getAppFormattedTime(settingsRef.current),
      timestampEpoch: nowDate.getTime(),
      status: 'read',
    };
    commitChatUpdate(prev => prev.map(c =>
      c.id === chatId
        ? { ...c, activeGameState: undefined, messages: [...c.messages, eventMsg] }
        : c
    ));
  };

  const clearActiveMemoryCooldownTimer = React.useCallback((chatId: string) => {
    const existingTimer = activeMemoryCooldownTimersRef.current[chatId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete activeMemoryCooldownTimersRef.current[chatId];
    }
  }, []);

  const markChatMemorySyncing = React.useCallback((chatId: string, active: boolean) => {
    if (active) {
      sessionMemorySyncingRef.current.add(chatId);
      setMemorySyncingChatIds(prev => (prev.includes(chatId) ? prev : [...prev, chatId]));
    } else {
      sessionMemorySyncingRef.current.delete(chatId);
      setMemorySyncingChatIds(prev => (prev.includes(chatId) ? prev.filter(id => id !== chatId) : prev));
    }
  }, []);

  const scheduleActiveMemoryCooldownRef = React.useRef<(chatId: string, delayMs?: number) => void>(() => {});

  const recordChatActivity = React.useCallback((chatId: string) => {
    if (!chatId) return;
    lastChatActivityAtRef.current[chatId] = Date.now();
    const hadTimer = Boolean(activeMemoryCooldownTimersRef.current[chatId]);
    clearActiveMemoryCooldownTimer(chatId);
    if (hadTimer || pendingActiveSyncChatsRef.current.has(chatId)) {
      scheduleActiveMemoryCooldownRef.current(chatId, ACTIVE_SYNC_COOLDOWN_MS);
    }
  }, [clearActiveMemoryCooldownTimer]);

  useEffect(() => {
    const onVoiceStart = () => {
      isRecordingVoiceNoteRef.current = true;
      if (activeChatIdRef.current) {
        recordChatActivity(activeChatIdRef.current);
      }
    };
    const onVoiceEnd = () => {
      isRecordingVoiceNoteRef.current = false;
      if (activeChatIdRef.current) {
        recordChatActivity(activeChatIdRef.current);
      }
    };
    window.addEventListener('wassap:voice-record-start', onVoiceStart);
    window.addEventListener('wassap:voice-record-end', onVoiceEnd);
    return () => {
      window.removeEventListener('wassap:voice-record-start', onVoiceStart);
      window.removeEventListener('wassap:voice-record-end', onVoiceEnd);
    };
  }, [recordChatActivity]);

  const waitForActiveMemorySync = React.useCallback(async (chatId: string): Promise<boolean> => {
    const inFlight = activeMemorySyncPromisesRef.current[chatId];
    if (!inFlight) return false;
    await Promise.race([
      inFlight.catch(() => {}),
      new Promise<void>(resolve => window.setTimeout(resolve, 15000)),
    ]);
    return true;
  }, []);

  const refreshMemoryBlocksInContext = (existingContext: string | undefined, chat: Chat): string | undefined => {
    const stripped = (existingContext || '')
      .replace(/\[SESSION WORKING MEMORY — LAST 2 DAYS\][\s\S]*?(?=\n\n\[|$)/g, '')
      .replace(/\[PERMANENT HUMAN MEMORY & LIFE AWARENESS\][\s\S]*?(?=\n\n\[|$)/g, '')
      .trim();
    return combinePersonaContexts(
      buildPermaMemoryContext(chat),
      buildSessionMemoryContext(chat),
      stripped || undefined
    ) || undefined;
  };

  const executeActivePassivePipeline = React.useCallback(async (
    chatId: string,
    opts: { runYesterdayFreeze?: boolean; runPassiveCheck?: boolean; runActiveDelta?: boolean; runAutoDiary?: boolean; completedTurnToday?: boolean }
  ) => {
    const currentSettings = settingsRef.current;
    const allowActiveDelta = isAutoActiveMemoryAllowed(currentSettings);
    const allowYesterdayFreeze = isAutoYesterdayFreezeAllowed(currentSettings);
    const allowPassive = isAutoPassiveMemoryAllowed(currentSettings);
    const sessionEnabled = allowActiveDelta || allowYesterdayFreeze || allowPassive;
    const autoDiaryEnabled = isAutoDiaryAllowed(currentSettings);
    if (!sessionEnabled && !autoDiaryEnabled) return;
    if (sessionMemorySyncingRef.current.has(chatId)) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const provider = currentSettings.aiProvider || 'vertex';
    if (provider === 'vertex' && !currentSettings.isVertexUnlocked) return;
    if (provider === 'studio' && !currentSettings.apiKey) return;

    const initialChat = chatsRef.current.find(c => c.id === chatId);
    if (!initialChat) return;

    const todayDate = getDateKey();
    const companionName = userRef.current?.name && userRef.current.name !== 'You' ? userRef.current.name : 'User';
    const localResult = sessionEnabled
      ? applyLocalSessionUpdate(initialChat.sessionMemory, initialChat.messages, todayDate, {
          mode: 'auto',
          companionName,
          personaName: initialChat.name,
          completedTurnToday: opts.completedTurnToday ?? true,
        })
      : null;

    const hasPendingYesterdayWork = Boolean(
      allowYesterdayFreeze &&
      localResult &&
      opts.runYesterdayFreeze &&
      localResult.needsYesterdayFreeze &&
      (localResult.memory.yesterdayDate || localResult.rolledOverFrom?.date)
    );
    const hasPendingActiveWork = Boolean(
      allowActiveDelta &&
      localResult &&
      opts.runActiveDelta &&
      localResult.shouldArmCooldown &&
      localResult.pendingActiveDelta.length > 0
    );
    const hasPendingPassiveWork = Boolean(
      allowPassive &&
      localResult &&
      !initialChat.isGroup &&
      (opts.runPassiveCheck || localResult.needsPassiveRolloverCheck || hasPendingYesterdayWork) &&
      (
        hasPendingYesterdayWork ||
        shouldRunPassiveConsolidation({
          mode: 'auto',
          memory: localResult.memory,
          todayDate,
          lastPassiveSyncAt: initialChat.lastPassiveSyncAt,
          forceFromYesterdayFreeze: false,
        })
      )
    );
    const hasPendingAutoDiaryWork = Boolean(
      autoDiaryEnabled &&
      opts.runAutoDiary !== false &&
      !initialChat.isGroup &&
      planAutoDiaryTasks(initialChat, todayDate, currentSettings).length > 0
    );
    if (!hasPendingYesterdayWork && !hasPendingActiveWork && !hasPendingPassiveWork && !hasPendingAutoDiaryWork) {
      return;
    }

    const syncJob = (async () => {
      markChatMemorySyncing(chatId, true);
      try {
        let frozeYesterdayThisPass = false;

        // Stage A: Start-of-Day Yesterday Recap + Freeze (built from Yesterday Active Memory + unsynced tail)
        if (allowYesterdayFreeze && localResult && opts.runYesterdayFreeze && localResult.needsYesterdayFreeze) {
          const rolledFromDate = localResult.memory.yesterdayDate || localResult.rolledOverFrom?.date;
          if (rolledFromDate) {
            try {
              const tailMsgs = localResult.unsyncedYesterdayMessages.length > 0
                ? localResult.unsyncedYesterdayMessages.slice(-80)
                : localResult.yesterdayMessages.slice(-60);
              // Even if date rollover already saved on chat-open before turn 1 completed,
              // reconstruct yesterday's Active Memory doc so gemini-helium always derives from it.
              const rolledOverInput = localResult.rolledOverFrom || (
                localResult.memory.yesterdayActiveDoc || localResult.memory.yesterdaySummary
                  ? {
                      date: rolledFromDate,
                      timeline: [],
                      location: localResult.memory.currentLocation || '',
                      company: localResult.memory.currentCompany || '',
                      activeMemoryDoc: localResult.memory.yesterdayActiveDoc || localResult.memory.yesterdaySummary,
                    }
                  : undefined
              );
              const reviewRes = await runYesterdayMemoryReviewDetailed({
                persona: {
                  name: initialChat.name,
                  role: initialChat.role,
                  language: initialChat.language,
                  speechStyle: initialChat.speechStyle,
                  about: initialChat.about,
                },
                yesterdayDate: rolledFromDate,
                todayDate,
                yesterdayMessages: tailMsgs.map(m => ({
                  sender: m.sender,
                  senderName: m.senderName,
                  text: m.text,
                  timestamp: m.timestamp,
                  isEvent: m.isEvent,
                  eventTitle: m.eventTitle,
                })),
                rolledOverFrom: rolledOverInput,
                userProfile: userRef.current,
                settings: currentSettings,
              });
              if (reviewRes.ok && reviewRes.text) {
                const latestBeforeReview = chatsRef.current.find(c => c.id === chatId);
                if (latestBeforeReview && latestBeforeReview.sessionMemory?.yesterdayReviewSource !== 'user') {
                  const reviewedMemory = mergeYesterdayReviewResult(
                    latestBeforeReview.sessionMemory || localResult.memory,
                    reviewRes.text,
                    rolledFromDate,
                    'ai-helium'
                  );
                  frozeYesterdayThisPass = true;
                  commitChatUpdate(prev => prev.map(c => c.id === chatId ? {
                    ...c,
                    sessionMemory: reviewedMemory,
                  } : c));
                }
              } else if (reviewRes.error) {
                console.warn('Yesterday AI freeze skipped:', reviewRes.error);
              }
            } catch (reviewErr) {
              console.warn('Yesterday AI freeze failed:', reviewErr);
            }
          }
        }

        // Stage B: Today's Incremental Active Memory Update (memory.md + >=20 unsynced messages after 3m cooldown)
        let updatedActiveThisPass = false;
        if (allowActiveDelta && localResult && opts.runActiveDelta && localResult.shouldArmCooldown && localResult.pendingActiveDelta.length > 0) {
          const chatForActive = chatsRef.current.find(c => c.id === chatId) || initialChat;
          const memoryForActive = chatForActive.sessionMemory || localResult.memory;
          const deltaBatch = localResult.pendingActiveDelta.slice(0, 40);
          const lastProcessedId = deltaBatch.at(-1)?.id || memoryForActive.lastProcessedMessageId;
          const editMarkerAtStart = memoryForActive.userEditedAt;

          const aiResult = await syncSessionMemoryDetailed({
            persona: {
              name: chatForActive.name,
              role: chatForActive.role,
              language: chatForActive.language,
              speechStyle: chatForActive.speechStyle,
              about: chatForActive.about,
            },
            memory: memoryForActive,
            deltaMessages: deltaBatch.map(m => ({
              sender: m.sender,
              senderName: m.senderName,
              text: m.text,
              timestamp: m.timestamp,
              isEvent: m.isEvent,
              eventTitle: m.eventTitle,
            })),
            rolledOverFrom: localResult.rolledOverFrom,
            userProfile: userRef.current,
            settings: currentSettings,
          });

          if (aiResult.ok && aiResult.text) {
            const latestChat = chatsRef.current.find(c => c.id === chatId);
            if (latestChat) {
              const merged = mergeAiSessionMemoryResult(
                latestChat.sessionMemory || memoryForActive,
                aiResult.text,
                lastProcessedId,
                editMarkerAtStart
              );
              updatedActiveThisPass = true;
              pendingActiveSyncChatsRef.current.delete(chatId);
              commitChatUpdate(prev => prev.map(c => c.id === chatId ? {
                ...c,
                sessionMemory: merged,
              } : c));
            }
          } else if (aiResult.error) {
            console.warn('Active memory sync skipped:', aiResult.error);
          }
        }

        // Stage C: Passive Long-Term Relationship Memory (strictly built FROM Active Memory once per rollover / skipped-day backlog)
        const latestForPassive = chatsRef.current.find(c => c.id === chatId);
        const shouldAttemptPassive = Boolean(
          allowPassive &&
          localResult &&
          (
            frozeYesterdayThisPass ||
            opts.runPassiveCheck ||
            localResult.needsPassiveRolloverCheck
          )
        );
        if (latestForPassive && !latestForPassive.isGroup && shouldAttemptPassive) {
          const runPassive = shouldRunPassiveConsolidation({
            mode: 'auto',
            memory: latestForPassive.sessionMemory,
            todayDate,
            lastPassiveSyncAt: latestForPassive.lastPassiveSyncAt,
            forceFromYesterdayFreeze: frozeYesterdayThisPass,
          });
          if (runPassive && latestForPassive.sessionMemory) {
            const passiveRes = await runPassiveConsolidationDetailed({
              persona: {
                name: latestForPassive.name,
                role: latestForPassive.role,
                language: latestForPassive.language,
                speechStyle: latestForPassive.speechStyle,
                about: latestForPassive.about,
              },
              todayDate,
              memory: latestForPassive.sessionMemory,
              existingPermaMemories: latestForPassive.permaMemories,
              dismissedPermaKeys: latestForPassive.dismissedPermaKeys,
              userProfile: userRef.current,
              settings: currentSettings,
            });
            if (passiveRes.ok && passiveRes.text) {
              const latestAfterPassive = chatsRef.current.find(c => c.id === chatId);
              if (latestAfterPassive) {
                const curated = curatePassiveMemoryResult(latestAfterPassive.permaMemories, passiveRes.text, {
                  dismissedKeys: latestAfterPassive.dismissedPermaKeys,
                  defaultSource: 'auto-rollover',
                  todayDate,
                });
                const nowIso = new Date().toISOString();
                commitChatUpdate(prev => prev.map(c => c.id === chatId ? {
                  ...c,
                  permaMemories: curated,
                  lastPassiveSyncAt: nowIso,
                  sessionMemory: c.sessionMemory ? {
                    ...c.sessionMemory,
                    pendingPassiveActiveDoc: undefined,
                    pendingPassiveSourceDate: undefined,
                  } : c.sessionMemory,
                } : c));
              }
            } else if (passiveRes.error) {
              console.warn('Passive relationship memory skipped:', passiveRes.error);
            }
          } else if (latestForPassive.sessionMemory && (latestForPassive.sessionMemory.pendingPassiveActiveDoc || latestForPassive.sessionMemory.pendingPassiveSourceDate)) {
            // Digest had < 36 chars (no substantive active facts to review); clear pending backlog flag cleanly.
            commitChatUpdate(prev => prev.map(c => c.id === chatId && c.sessionMemory ? {
              ...c,
              sessionMemory: {
                ...c.sessionMemory,
                pendingPassiveActiveDoc: undefined,
                pendingPassiveSourceDate: undefined,
              },
            } : c));
          }
        }

        // Stage D: Automatic Diaries (80+ msgs/day) & 2-Day Recollections (300+ msgs across 2 days)
        if (autoDiaryEnabled && opts.runAutoDiary !== false && !initialChat.isGroup) {
          const initialTasks = planAutoDiaryTasks(chatsRef.current.find(c => c.id === chatId) || initialChat, todayDate, currentSettings);
          const createdAutoEntries: MemoryBubble[] = [];
          for (const planned of initialTasks) {
            const latestBefore = chatsRef.current.find(c => c.id === chatId);
            if (!latestBefore || latestBefore.isGroup || latestBefore.memoryEnabled === false) break;
            const stillPending = planAutoDiaryTasks(latestBefore, todayDate, settingsRef.current)
              .find(task => task.key === planned.key);
            if (!stillPending) continue;

            // Record the attempt upfront so concurrent reloads or failures never spin endlessly.
            commitChatUpdate(prev => prev.map(c => c.id === chatId ? {
              ...c,
              autoDiaryAttemptedKeys: recordAutoDiaryAttempt(c.autoDiaryAttemptedKeys, stillPending.key, todayDate),
            } : c));

            try {
              const diaryText = await getGeminiDiaryEntry(
                {
                  name: latestBefore.name,
                  about: latestBefore.about,
                  role: latestBefore.role,
                  speechStyle: latestBefore.speechStyle,
                  language: latestBefore.language,
                  systemInstruction: latestBefore.systemInstruction,
                  humaneSettings: latestBefore.humaneSettings,
                },
                toDiaryGenerationHistory(stillPending.messages),
                stillPending.startDate,
                stillPending.endDate,
                settingsRef.current,
                userRef.current,
              );
              if (isDiaryGenerationFailure(diaryText) || !diaryText.trim()) {
                console.warn(`Auto ${stillPending.kind} skipped for ${latestBefore.name}:`, diaryText);
                continue;
              }
              const newEntry: MemoryBubble = {
                id: `memory-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                chatId,
                title: buildAutoDiaryEntryTitle(latestBefore.name, stillPending.kind, stillPending.startDate, stillPending.endDate),
                startDate: stillPending.startDate,
                endDate: stillPending.endDate,
                summary: diaryText.trim(),
                createdAt: new Date().toISOString(),
                entryType: stillPending.kind,
              };
              let saved = false;
              commitChatUpdate(prev => prev.map(c => {
                if (c.id !== chatId) return c;
                const alreadyExists = stillPending.kind === 'recollection'
                  ? hasRecollectionForRange(c.memoryBubbles, stillPending.startDate, stillPending.endDate)
                  : hasDiaryEntryForDate(c.memoryBubbles, stillPending.startDate);
                if (alreadyExists) return c;
                saved = true;
                return {
                  ...c,
                  memoryBubbles: [...(c.memoryBubbles || []), newEntry],
                };
              }));
              if (saved) createdAutoEntries.push(newEntry);
            } catch (diaryErr) {
              console.warn(`Auto ${stillPending.kind} failed for ${latestBefore.name}:`, diaryErr);
            }
          }
          if (createdAutoEntries.length > 0) {
            const latestName = chatsRef.current.find(c => c.id === chatId)?.name || initialChat.name;
            setAutoDiaryToast({
              id: Date.now(),
              chatId,
              entryId: createdAutoEntries[createdAutoEntries.length - 1].id,
              message: formatAutoDiaryToast(latestName, createdAutoEntries),
            });
          }
        }
      } catch (err) {
        console.warn('Background memory pipeline error:', err);
      } finally {
        markChatMemorySyncing(chatId, false);
        if (activeMemorySyncPromisesRef.current[chatId] === syncJob) {
          delete activeMemorySyncPromisesRef.current[chatId];
        }
      }
    })();

    activeMemorySyncPromisesRef.current[chatId] = syncJob;
    await syncJob;
  }, [markChatMemorySyncing]);

  const scheduleActiveMemoryCooldownSync = React.useCallback((chatId: string, delayMs = ACTIVE_SYNC_COOLDOWN_MS) => {
    clearActiveMemoryCooldownTimer(chatId);
    activeMemoryCooldownTimersRef.current[chatId] = window.setTimeout(() => {
      delete activeMemoryCooldownTimersRef.current[chatId];
      const elapsedSinceActivity = Date.now() - (lastChatActivityAtRef.current[chatId] || 0);
      if (elapsedSinceActivity < ACTIVE_SYNC_COOLDOWN_MS - 1500) {
        scheduleActiveMemoryCooldownSync(chatId, ACTIVE_SYNC_COOLDOWN_MS - elapsedSinceActivity);
        return;
      }
      const isInCall = callRef.current?.chat.id === chatId && callRef.current.snapshot.status !== 'ended';
      const isVoiceRecordingHere = isRecordingVoiceNoteRef.current && activeChatIdRef.current === chatId;
      const hasLiveActivity =
        aiRespondingChatsRef.current.has(chatId) ||
        Boolean(aiResponseTimeoutsRef.current[chatId]) ||
        retryingMessagesRef.current.has(chatId) ||
        isInCall ||
        isVoiceRecordingHere;
      if (hasLiveActivity) {
        lastChatActivityAtRef.current[chatId] = Date.now();
        scheduleActiveMemoryCooldownSync(chatId, ACTIVE_SYNC_COOLDOWN_MS);
        return;
      }
      void executeActivePassivePipeline(chatId, {
        runActiveDelta: true,
        runYesterdayFreeze: false,
        runAutoDiary: true,
        completedTurnToday: true,
      });
    }, Math.max(1000, delayMs));
  }, [clearActiveMemoryCooldownTimer, executeActivePassivePipeline]);
  scheduleActiveMemoryCooldownRef.current = scheduleActiveMemoryCooldownSync;

  // Periodic quiet check so auto-diaries & recollections also fire if the app stays open past midnight.
  useEffect(() => {
    const checkQuietAutoDiaries = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const currentSettings = settingsRef.current;
      if (!isAutoDiaryAllowed(currentSettings)) return;
      const provider = currentSettings.aiProvider || 'vertex';
      if (provider === 'vertex' && !currentSettings.isVertexUnlocked) return;
      if (provider === 'studio' && !currentSettings.apiKey) return;
      if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
      if (isRecordingVoiceNoteRef.current) return;

      const todayDate = getDateKey();
      const candidate = chatsRef.current.find(c => {
        if (c.isGroup || c.memoryEnabled === false) return false;
        if (sessionMemorySyncingRef.current.has(c.id)) return false;
        if (aiRespondingChatsRef.current.has(c.id) || Boolean(aiResponseTimeoutsRef.current[c.id])) return false;
        return planAutoDiaryTasks(c, todayDate, currentSettings).length > 0;
      });
      if (candidate) {
        void executeActivePassivePipeline(candidate.id, {
          runYesterdayFreeze: false,
          runPassiveCheck: false,
          runActiveDelta: false,
          runAutoDiary: true,
        });
      }
    };
    const startupTimer = window.setTimeout(checkQuietAutoDiaries, 10_000);
    const interval = window.setInterval(checkQuietAutoDiaries, 5 * 60_000);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(interval);
    };
  }, [executeActivePassivePipeline]);

  const triggerSessionMemoryUpdate = React.useCallback(async (
    chatId: string,
    options: { completedTurnToday?: boolean } = {}
  ) => {
    const currentSettings = settingsRef.current;
    const allowActiveDelta = isAutoActiveMemoryAllowed(currentSettings);
    const allowYesterdayFreeze = isAutoYesterdayFreezeAllowed(currentSettings);
    const allowPassive = isAutoPassiveMemoryAllowed(currentSettings);
    const autoDiaryOn = isAutoDiaryAllowed(currentSettings);
    const sessionAllowed = currentSettings.sessionMemoryEnabled !== false;
    if (!sessionAllowed && !autoDiaryOn) return;
    const chat = chatsRef.current.find(c => c.id === chatId);
    if (!chat) return;

    const todayDate = getDateKey();
    if (!sessionAllowed) {
      if (autoDiaryOn && options.completedTurnToday && !chat.isGroup && planAutoDiaryTasks(chat, todayDate, currentSettings).length > 0) {
        void executeActivePassivePipeline(chatId, {
          runYesterdayFreeze: false,
          runPassiveCheck: false,
          runActiveDelta: false,
          runAutoDiary: true,
          completedTurnToday: true,
        });
      }
      return;
    }
    const companionName = userRef.current?.name && userRef.current.name !== 'You' ? userRef.current.name : 'User';
    const localResult = applyLocalSessionUpdate(chat.sessionMemory, chat.messages, todayDate, {
      mode: 'auto',
      companionName,
      personaName: chat.name,
      completedTurnToday: options.completedTurnToday,
    });

    const prunedPerma = pruneExpiredTemporaryPermaMemories(chat.permaMemories, todayDate);
    if (
      JSON.stringify(chat.sessionMemory || null) !== JSON.stringify(localResult.memory) ||
      prunedPerma.removedCount > 0
    ) {
      commitChatUpdate(prev => prev.map(c => c.id === chatId ? {
        ...c,
        sessionMemory: localResult.memory,
        ...(prunedPerma.removedCount > 0 ? { permaMemories: prunedPerma.items } : {}),
      } : c));
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const provider = currentSettings.aiProvider || 'vertex';
    if (provider === 'vertex' && !currentSettings.isVertexUnlocked) return;
    if (provider === 'studio' && !currentSettings.apiKey) return;

    // 1. After the first chat turn of a new day completes, run Yesterday Freeze + once-daily Passive curation + Auto Diary/Recollection
    const hasAutoDiaryDue = autoDiaryOn && !chat.isGroup && planAutoDiaryTasks(chat, todayDate, currentSettings).length > 0;
    const runYesterday = allowYesterdayFreeze && localResult.needsYesterdayFreeze;
    const runPassive = allowPassive && localResult.needsPassiveRolloverCheck;
    if ((runYesterday || runPassive || hasAutoDiaryDue) && options.completedTurnToday) {
      void executeActivePassivePipeline(chatId, {
        runYesterdayFreeze: runYesterday,
        runPassiveCheck: runPassive,
        runActiveDelta: false,
        runAutoDiary: autoDiaryOn,
        completedTurnToday: true,
      });
    }

    // 2. Arm 3-minute quiet cooldown ONLY once >= 20 unsynced messages (~10 interactions) accumulate.
    // Always honor the 3-minute idle rest window so reopening or active composing is never interrupted.
    if (allowActiveDelta && localResult.shouldArmCooldown) {
      pendingActiveSyncChatsRef.current.add(chatId);
      if (!lastChatActivityAtRef.current[chatId]) {
        lastChatActivityAtRef.current[chatId] = Date.now();
      }
      scheduleActiveMemoryCooldownSync(chatId, ACTIVE_SYNC_COOLDOWN_MS);
    } else {
      pendingActiveSyncChatsRef.current.delete(chatId);
    }
  }, [executeActivePassivePipeline, scheduleActiveMemoryCooldownSync]);

  const buildScheduleContext = (chat: Chat) => {
    const schedule = chat.schedule;
    if (!schedule?.enabled) return undefined;

    const now = getAppNow(settingsRef.current);
    const todayDate = getDateKey();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const currentTime = `${hh}:${mm}`;
    const weekendDays = schedule.weekendDays || [0, 6];
    const isWeekend = weekendDays.includes(now.getDay());
    const isHoliday = !!schedule.holidayDates?.includes(todayDate);
    const blocks = isWeekend || isHoliday ? schedule.weekend : schedule.weekday;
    if (!blocks || blocks.length === 0) return undefined;

    const sortedBlocks = [...blocks].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const activeBlock = sortedBlocks.find(block => currentTime >= block.startTime && currentTime <= block.endTime);
    const previousBlock = [...sortedBlocks].reverse().find(block => currentTime > block.endTime);
    const nextBlock = sortedBlocks.find(block => currentTime < block.startTime);
    const relevantBlock = activeBlock || previousBlock || nextBlock;
    if (!relevantBlock?.context.trim()) return undefined;

    const dayType = isWeekend || isHoliday ? 'weekend/holiday' : 'weekday';
    const timing = activeBlock ? 'right now' : previousBlock ? 'recently' : 'later today';
    return `[BACKGROUND SCHEDULE]
CONTEXT: It is currently a ${dayType}. According to your daily routine, ${timing} (between ${relevantBlock.startTime} and ${relevantBlock.endTime}), your current status/activity is: ${relevantBlock.context}.
CRITICAL RULE: Use this as SUBTLE background context only to influence your mood or availability. DO NOT announce what you are doing or mention the time/day unless the User explicitly asks "what are you up to" or similar. Keep it natural!`;
  };

  const prepareHydratedHistory = async (
    messages: Message[],
    personaName?: string
  ) => {
    // Keep recent 25 messages max for LLM context to avoid huge memory/CPU spikes on mobile
    const recentMessages = messages.slice(-25);

    // Identify up to 2 most recent media messages to hydrate with base64 data from IndexedDB.
    // Historical messages with an already-cached audioTranscript don't need raw multi-MB audio bytes re-sent.
    const mediaIndicesToHydrate = new Set<number>();
    for (let i = recentMessages.length - 1; i >= 0; i--) {
      const m = recentMessages[i];
      const hasImageRef = Boolean(m.attachment?.type === 'image' || m.attachment?.type === 'video' || m.image);
      const hasAudioRef = Boolean(m.voiceMediaId || m.voiceAttachment?.mediaId || m.attachment?.type === 'audio');
      const hasRawAudioRef = Boolean(hasAudioRef && !m.audioTranscript);
      if (hasImageRef || hasRawAudioRef || (!hasAudioRef && m.mediaId)) {
        mediaIndicesToHydrate.add(i);
        if (mediaIndicesToHydrate.size >= 2) break;
      }
    }

    return await Promise.all(
      recentMessages.map(async (m, sliceIdx) => {
        let text = m.text;
        if (m.replyToMessage) text = formatQuotedReplyContext(m.replyToMessage, personaName) + text;
        if (m.isSticker && !text) {
          text = `[User sent a sticker: "${m.attachment?.name || 'Sticker'}"]`;
        } else if ((m.isGif || m.attachment?.isGif) && !text) {
          text = `[User sent a GIF animation: "${m.attachment?.name || 'GIF'}"]`;
        } else if (m.attachment?.type === 'video' && !m.isGif) {
          text = text ? `[User sent a video: "${m.attachment?.name || 'video.mp4'}" with caption: "${text}"]` : `[User sent a video: "${m.attachment?.name || 'video.mp4'}"]`;
        }

        const shouldHydrate = mediaIndicesToHydrate.has(sliceIdx);
        let mediaData: string | undefined;
        let voiceData: string | undefined;

        if (shouldHydrate) {
          const mediaId = m.mediaId || m.attachment?.mediaId;
          if (mediaId) mediaData = await getMedia(mediaId);
          const voiceId = m.voiceMediaId || m.voiceAttachment?.mediaId;
          if (voiceId) voiceData = await getMedia(voiceId);
        }

        const hasImage = m.attachment?.type === 'image' || m.attachment?.type === 'video' || !!m.image;
        const hasAudio = m.attachment?.type === 'audio' || !!m.voiceAttachment || !!m.voiceMediaId;

        return {
          messageId: m.id,
          audioName: m.voiceAttachment?.name || (m.attachment?.type === 'audio' ? m.attachment?.name : undefined),
          voiceDuration: m.voiceDuration,
          audioTranscript: m.audioTranscript,
          text,
          sender: m.sender,
          senderName: m.senderName,
          reactions: m.reactions,
          isEvent: m.isEvent,
          eventTitle: m.eventTitle,
          image: mediaData && hasImage ? mediaData : (hasImage ? '[ATTACHED]' : undefined),
          audio: m.audioTranscript
            ? (hasAudio ? '[ATTACHED]' : undefined)
            : ((mediaData && m.attachment?.type === 'audio') ? mediaData : (voiceData || (hasAudio ? '[ATTACHED]' : undefined)))
        };
      })
    );
  };

  /**
   * Compresses short/medium audio or chunks + transcribes long voice notes / songs using Gemini Transcribe 1,
   * caching the transcript onto the persisted message so follow-ups and retries stay small and reliable.
   */
  const prepareLatestUserAudioInHistory = async (
    hydratedHistory: Array<any>,
    chatId: string,
    settings: AppSettings,
    signal?: AbortSignal,
    forceTranscribe = false
  ): Promise<boolean> => {
    const activeAudioTarget = [...hydratedHistory]
      .reverse()
      .find(m => m.sender === 'me' && typeof m.audio === 'string' && m.audio.startsWith('data:') && !m.audioTranscript);
    if (!activeAudioTarget || !activeAudioTarget.audio) return false;

    const plan = await prepareAudioForTransmission({
      audioDataUrl: activeAudioTarget.audio,
      fileName: activeAudioTarget.audioName,
      textHint: activeAudioTarget.text,
      durationSecHint: activeAudioTarget.voiceDuration,
      forceTranscribe,
    });
    if (plan.mode === 'too-large') {
      throw new Error(plan.error || 'REPLY_UNAVAILABLE');
    }
    if (plan.mode === 'direct' && plan.audioDataUrl) {
      activeAudioTarget.audio = plan.audioDataUrl;
      return false;
    }
    if (plan.mode === 'transcribe' && plan.chunks?.length) {
      if (!isAutoTranscribeAllowed(settings)) {
        if (plan.isMusic && plan.songHighlightDataUrl && !forceTranscribe) {
          activeAudioTarget.audio = plan.songHighlightDataUrl;
          return true;
        }
        activeAudioTarget.audio = '[ATTACHED]';
        activeAudioTarget.audioTranscript = '[Long audio (>90s) — automatic transcription is paused in Settings.]';
        return true;
      }
      const transcribed = await transcribeLongAudio({
        chunks: plan.chunks,
        fileName: activeAudioTarget.audioName,
        isMusic: plan.isMusic,
        settings,
        signal,
      });
      if (transcribed.ok && transcribed.transcript) {
        const formattedTranscript = buildCachedAudioTranscriptText({
          fileName: activeAudioTarget.audioName,
          durationSec: plan.durationSec,
          transcript: transcribed.transcript,
          isMusic: plan.isMusic,
        });
        activeAudioTarget.audioTranscript = formattedTranscript;
        // Keep one lightweight 18s musical clip alongside the full lyrics transcript for songs unless already retrying a failed send.
        activeAudioTarget.audio = (plan.isMusic && plan.songHighlightDataUrl && !forceTranscribe) ? plan.songHighlightDataUrl : '[ATTACHED]';

        if (activeAudioTarget.messageId) {
          const durRounded = plan.durationSec !== undefined ? Math.round(plan.durationSec) : undefined;
          commitChatUpdate(prev => prev.map(c => c.id !== chatId ? c : {
            ...c,
            messages: c.messages.map(m => m.id === activeAudioTarget.messageId ? {
              ...m,
              audioTranscript: formattedTranscript,
              ...(durRounded !== undefined ? { voiceDuration: durRounded } : {}),
            } : m),
          }));
          void cacheMessageAudioTranscript(chatId, activeAudioTarget.messageId, formattedTranscript, durRounded);
        }
        return true;
      } else if (plan.isMusic && plan.songHighlightDataUrl && !forceTranscribe) {
        activeAudioTarget.audio = plan.songHighlightDataUrl;
        return true;
      } else {
        throw new Error('REPLY_UNAVAILABLE');
      }
    }
    return false;
  };

  /**
   * Executes a chat generation turn and automatically falls back from raw direct audio (or heavy song highlight)
   * to full Gemini Transcribe 1 text transcript if the multimodal turn fails transiently/due to codec or size.
   */
  const executeGeminiTurnWithAudioRecovery = async (
    chatId: string,
    hydratedHistory: Array<any>,
    settings: AppSettings,
    signal: AbortSignal | undefined,
    invokeChat: () => Promise<string>
  ): Promise<string> => {
    try {
      const text = await invokeChat();
      if (text && !isRawErrorMessage(text)) return text;
    } catch (err: any) {
      if (signal?.aborted || err?.message === 'CLOUD_LOCKED' || err?.message === 'API_KEY_MISSING' || err?.status === 401 || err?.status === 403) {
        throw err;
      }
    }

    const latestRawUserAudio = [...hydratedHistory]
      .reverse()
      .find(m => m.sender === 'me' && typeof m.audio === 'string' && m.audio.startsWith('data:'));
    if (!latestRawUserAudio) {
      throw new Error('REPLY_UNAVAILABLE');
    }

    const knownDur = latestRawUserAudio.voiceDuration;
    const isShortVoiceNote =
      typeof knownDur === 'number' && Number.isFinite(knownDur) && knownDur > 0 && knownDur <= DIRECT_AUDIO_MAX_SECONDS;
    if (!latestRawUserAudio.audioTranscript && !isShortVoiceNote && isAutoTranscribeAllowed(settings)) {
      const recovered = await prepareLatestUserAudioInHistory(hydratedHistory, chatId, settings, signal, true);
      if (!recovered && typeof latestRawUserAudio.audio === 'string' && latestRawUserAudio.audio.startsWith('data:')) {
        throw new Error('REPLY_UNAVAILABLE');
      }
    } else if (latestRawUserAudio.audioTranscript) {
      latestRawUserAudio.audio = '[ATTACHED]';
    }

    const retryText = await invokeChat();
    if (!retryText || isRawErrorMessage(retryText)) {
      throw new Error('REPLY_UNAVAILABLE');
    }
    return retryText;
  };

  const handleAutomationTrigger = async (
    chatId: string, 
    context: string, 
    triggerId?: string, 
    type?: 'normal' | 'catchup' | 'inactivity' | 'watch-checkin' | 'home-checkin',
    forceNotification = false
  ): Promise<{ ok: boolean; kind?: 'text' | 'voice'; error?: string }> => {
    const settings = settingsRef.current;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') {
      return { ok: false, error: 'End the active call before sending a nudge.' };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, error: 'You appear to be offline.' };
    }
    const provider = settings.aiProvider || 'vertex';
    if (provider === 'vertex' && !settings.isVertexUnlocked) {
      return { ok: false, error: 'Vertex AI is locked. Unlock it in Settings first.' };
    }
    if (provider === 'studio' && !settings.apiKey) {
      return { ok: false, error: 'Add your Gemini API key in Settings first.' };
    }
    const targetChat = chatsRef.current.find(c => c.id === chatId);
    if (!targetChat) return { ok: false, error: 'Chat not found.' };
    if (aiRespondingChatsRef.current.has(chatId)) {
      return { ok: false, error: 'Persona is currently replying — try again in a moment.' };
    }

    const scheduleAutomationOffline = () => {
      const isFocusedNow = typeof document !== 'undefined' && !document.hidden && activeChatIdRef.current === chatId;
      schedulePersonaOffline(chatId, isFocusedNow ? undefined : 4000, !isFocusedNow);
    };

    aiRespondingChatsRef.current.add(chatId);
    recordChatActivity(chatId);
    try {
      setChatStatus(chatId, 'online');

      // For quick watch-along whispers, slice recent history and skip unrelated heavy contexts to keep cost tiny.
      const isWatchNudge = type === 'watch-checkin';
      const sourceMessages = isWatchNudge ? targetChat.messages.slice(-10) : targetChat.messages;
      const hydratedHistory = await prepareHydratedHistory(sourceMessages, targetChat.name);

      // Update trigger metadata in state synchronously so chatsRef and localStorage stay consistent
      if (triggerId) {
        commitChatUpdate(prev => prev.map(c => {
          if (c.id === chatId && c.automation) {
            const trigs = c.automation.timeTriggers.map(t => 
              t.id === triggerId ? { ...t, lastTriggered: getDateKey(), lastTriggerType: type as any } : t
            );
            return { ...c, automation: { ...c.automation, timeTriggers: trigs } };
          }
          return c;
        }));
      } else if (type === 'inactivity') {
        commitChatUpdate(prev => prev.map(c => {
          if (c.id === chatId && c.automation) {
            return { ...c, automation: { ...c.automation, lastInactivityTriggered: Date.now(), lastInactivityType: 'inactivity' } };
          }
          return c;
        }));
      }

      // 1. Initial "Thinking" Delay before showing active status (1.8s - 2.5s)
      const thinkingDelay = 1800 + Math.random() * 700;
      await new Promise(resolve => setTimeout(resolve, thinkingDelay));

      const timeGapContext = getTimeGapAndFrequencyContext(targetChat.messages, true, settingsRef.current, targetChat.timeAwarenessEnabled !== false);
      const isVoiceNote = !targetChat.activeWatchSession?.whisperMode && shouldReplyWithVoiceNote(targetChat.voiceSettings, false);

      setChatStatus(chatId, isVoiceNote ? ('recording audio...' as any) : 'typing...');

      const combinedTriggerContext = isWatchNudge
        ? combinePersonaContexts(context, buildWatchContextPrompt(targetChat.activeWatchSession), timeGapContext)
        : combinePersonaContexts(context, buildPermaMemoryContext(targetChat), buildSessionMemoryContext(targetChat), buildLiveActivityContext(targetChat), buildScheduleContext(targetChat), timeGapContext);

      let response = await getGeminiResponse(
        { ...targetChat },
        hydratedHistory,
        settings.shareUserInfo ? user : undefined,
        undefined,
        settings,
        combinedTriggerContext,
        isVoiceNote,
        targetChat.voiceSettings,
        undefined,
        true
      );

      if (!response || isRawErrorMessage(response)) {
        throw new Error('REPLY_UNAVAILABLE');
      }

      if (isVoiceNote) {
        const voiceToUse = targetChat.voiceSettings?.voiceName || getPersonaDefaultVoice(targetChat);
        const ttsRes = await generateGeminiVoiceNote(
          response,
          voiceToUse,
          settings,
          {
            name: targetChat.name,
            speechStyle: targetChat.speechStyle,
            language: targetChat.language,
            role: targetChat.role
          },
          targetChat.voiceSettings
        );

        if (ttsRes.ok && ttsRes.audioDataUrl) {
          const mediaId = `media-${Date.now()}`;
          try {
            await saveMedia(mediaId, ttsRes.audioDataUrl);
          } catch (err) {
            console.error("Failed to save automated voice note to IndexedDB", err);
          }

          const cleanedTranscript = cleanSpokenTranscript(response);
          const recordingDelay = Math.min(Math.max(cleanedTranscript.length * 25, 2000), 5000);
          await new Promise(resolve => setTimeout(resolve, recordingDelay));

          const aiMsg: Message = {
            id: `${Date.now()}-vn`,
            text: cleanedTranscript,
            sender: 'other',
            senderName: targetChat.name,
            date: getDateKey(),
            timestamp: getFormattedTime(),
            timestampEpoch: getAppNow(settingsRef.current).getTime(),
            status: 'delivered',
            attachment: {
              name: 'Voice Note',
              data: '',
              type: 'audio',
              mediaId
            },
            mediaId
          };

          // Use commitChatUpdate so chatsRef and localStorage never lag behind before memory sync runs
          commitChatUpdate(prev => prev.map(c => {
            if (c.id === chatId) {
              return {
                ...c,
                messages: [...c.messages, aiMsg],
                lastMessage: '🎤 Voice message',
                lastMessageTime: aiMsg.timestamp,
                unreadCount: (c.unreadCount || 0) + 1
              };
            }
            return c;
          }));

          playIncomingMessageSound();

          const isFocusingChat = !document.hidden && activeChatIdRef.current === targetChat.id;
          if (settings.enableNotifications && (!isFocusingChat || forceNotification)) {
            if (document.hidden) {
              document.title = `(1) New Voice Message - ${targetChat.name}`;
            }
            showNotification(targetChat.name, {
              body: '🎤 Voice message',
              icon: targetChat.avatar,
              tag: targetChat.id,
              silentUpdate: false,
              data: buildNotificationPersonaData(targetChat, userRef.current, settingsRef.current)
            });
          }

          setChatStatus(chatId, 'online');
          scheduleAutomationOffline();
          recordChatActivity(chatId);
          void triggerSessionMemoryUpdate(chatId, { completedTurnToday: true });
          return { ok: true, kind: 'voice' };
        } else {
          console.warn("Automated voice note generation failed, falling back to text:", ttsRes.error);
        }
      }

      const cleanedResponse = cleanSpokenTranscript(response);
      const chunks = splitMessage(cleanedResponse);
      if (!chunks.length) {
        throw new Error('REPLY_UNAVAILABLE');
      }

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        
        const typingDuration = i > 0 ? fragmentTypingDelay(chunk) : 1800 + Math.random() * 700;

        setChatStatus(chatId, 'typing...');
        await new Promise(resolve => setTimeout(resolve, typingDuration));

        const aiMsg: Message = {
          id: `${Date.now()}-${i}`,
          text: chunk,
          sender: 'other',
          senderName: targetChat.name,
          date: getDateKey(),
          timestamp: getFormattedTime(),
          timestampEpoch: getAppNow(settingsRef.current).getTime(),
          status: 'delivered'
        };

        // Use commitChatUpdate so chatsRef and localStorage never lag behind before memory sync runs
        commitChatUpdate(prev => prev.map(c => {
          if (c.id === chatId) {
            return {
              ...c,
              messages: [...c.messages, aiMsg],
              lastMessage: chunk,
              lastMessageTime: aiMsg.timestamp,
              unreadCount: (c.unreadCount || 0) + 1
            };
          }
          return c;
        }));

        const isFirstChunkOfTurn = (i === 0);
        if (isFirstChunkOfTurn) {
          playIncomingMessageSound();
        }

        const isFocusingChat = !document.hidden && activeChatIdRef.current === chatId;
        if (settings.enableNotifications && (!isFocusingChat || forceNotification)) {
          if (document.hidden) {
            document.title = `(1) New Message - ${targetChat.name}`;
          }
          showNotification(targetChat.name, {
            body: notificationConversation('', chunks.slice(0, i + 1).join('\n\n')),
            icon: targetChat.avatar,
            tag: chatId,
            silentUpdate: !isFirstChunkOfTurn,
            data: buildNotificationPersonaData(targetChat, userRef.current, settingsRef.current)
          });
        }



        // Leave a short online beat before typing the next fragment.
        if (i < chunks.length - 1) {
          setChatStatus(chatId, 'online');
          const interDelay = 150 + Math.random() * 100;
          await new Promise(resolve => setTimeout(resolve, interDelay));
        }
      }

      setChatStatus(chatId, 'online');
      scheduleAutomationOffline();
      recordChatActivity(chatId);
      void triggerSessionMemoryUpdate(chatId, { completedTurnToday: true });
      return { ok: true, kind: 'text' };
    } catch (err: any) {
      console.warn('Automation trigger failed:', err);
      const msg = err?.message === 'REPLY_UNAVAILABLE'
        ? 'AI did not return a reply. Check your provider settings.'
        : (err?.message || 'Could not generate a nudge reply.');
      return { ok: false, error: msg };
    } finally {
      clearChatActiveStatus(chatId);
      aiRespondingChatsRef.current.delete(chatId);
      scheduleAutomationOffline();
    }
  };

  handleAutomationTriggerRef.current = handleAutomationTrigger;

  const handleRefreshPersona = (chatId: string) => {
    // 1. Force state to offline
    setChatStatus(chatId, 'offline');
    
    // 2. Clear all locks, abort controllers, and pending timers
    if (personaStatusWatchdogTimersRef.current[chatId]) {
      clearTimeout(personaStatusWatchdogTimersRef.current[chatId]);
      delete personaStatusWatchdogTimersRef.current[chatId];
    }
    if (personaAbortControllersRef.current[chatId]) {
      personaAbortControllersRef.current[chatId].abort();
      delete personaAbortControllersRef.current[chatId];
    }
    aiRespondingChatsRef.current.delete(chatId);
    cancelPersonaOfflineTimer(chatId);
    if (aiResponseTimeoutsRef.current[chatId]) {
      clearTimeout(aiResponseTimeoutsRef.current[chatId]);
      delete aiResponseTimeoutsRef.current[chatId];
    }
    if (personaDeliveryTimersRef.current[chatId]) {
      clearTimeout(personaDeliveryTimersRef.current[chatId]);
      delete personaDeliveryTimersRef.current[chatId];
    }
    delete pendingTimeGapsRef.current[chatId];
    delete pendingReactionContextsRef.current[chatId];

    // 3. Clear any session locks in handledTriggersRef
    const todayDateStr = getDateKey();
    const keysToRemove: string[] = [];
    handledTriggersRef.current.forEach(key => {
      if (key.startsWith(`${chatId}-`)) keysToRemove.push(key);
    });
    keysToRemove.forEach(key => handledTriggersRef.current.delete(key));
    
    console.log(`[DEBUG] Persona ${chatId} completely refreshed, network requests aborted, and all locks cleared.`);
  };

  const runAutomationChecks = (isInitialMount: boolean = false) => {
    const currentSettings = settingsRef.current;
    if (!isAutoPersonaTriggersAllowed(currentSettings)) return;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
    if ((currentSettings.aiProvider || 'vertex') === 'vertex' && !currentSettings.isVertexUnlocked) return;
    const now = getAppNow(settingsRef.current);
    const todayDateStr = getDateKey(); 
    const currentTimeStr = getFormattedTime();

    setChats(prevChats => {
      let chatUpdated = false;
      const updatedChats = [...prevChats];

      for (let i = 0; i < updatedChats.length; i++) {
        const chat = updatedChats[i];
        if (callRef.current?.chat.id === chat.id && callRef.current.snapshot.status !== 'ended') continue;
        if (chat.isGroup || !chat.automation?.enabled) continue;

        const automation = chat.automation;
        let triggeredContext = null;
        let triggerId = undefined;
        let triggerType: 'normal' | 'catchup' | 'inactivity' | undefined = undefined;

        // PHASE 1: GREETING ENGINE
        // Check for any currently active greetings
        const activeTrig = automation.timeTriggers.find(t => 
          t.lastTriggered !== todayDateStr && 
          !handledTriggersRef.current.has(`${chat.id}-${t.id}-${todayDateStr}`) &&
          currentTimeStr >= t.startTime && currentTimeStr <= t.endTime
        );

        if (activeTrig) {
          triggeredContext = `[SCHEDULED INTERACTION]
INTENT: "${activeTrig.context}"

INSTRUCTION: You are starting a conversation because of this scheduled interaction. 
Your highest priority is delivering the INTENT above, second only to naturally flowing with the existing conversation history.`;
          triggerId = activeTrig.id;
          triggerType = 'normal';
        } else {
          // If no active, check ONLY the absolute latest past greeting
          const missedTriggers = automation.timeTriggers
            .filter(t => currentTimeStr > t.endTime)
            .sort((a, b) => b.endTime.localeCompare(a.endTime)); // Sort to find the MOST RECENT past window

          if (missedTriggers.length > 0) {
            const latestPast = missedTriggers[0];
            const isHandled = latestPast.lastTriggered === todayDateStr || handledTriggersRef.current.has(`${chat.id}-${latestPast.id}-${todayDateStr}`);

            if (!isHandled) {
              triggeredContext = `[CATCH-UP REQUIRED]
INTENT: "${latestPast.context}"

INSTRUCTION: You missed your scheduled window because the app was closed. Now that it's open, acknowledge the delay naturally (e.g., "just getting to my phone") and then deliver on the INTENT above. 
Your highest priority is the INTENT while staying context-aware of our history.`;
              triggerId = latestPast.id;
              triggerType = 'catchup';

              // Persistently mark skipped older triggers as handled for today so they don't pop up again
              const skippedIds = missedTriggers.slice(1).map(t => t.id);
              skippedIds.forEach(id => handledTriggersRef.current.add(`${chat.id}-${id}-${todayDateStr}`));
              
              if (chat.automation) {
                const trigs = chat.automation.timeTriggers.map(t => 
                  skippedIds.includes(t.id) ? { ...t, lastTriggered: todayDateStr, lastTriggerType: 'catchup' as any } : t
                );
                updatedChats[i] = { ...chat, automation: { ...chat.automation, timeTriggers: trigs } };
              }
            } else {
              // The latest past greeting is already handled! We explicitly BREAK/ignore any older ones.
              // Effectively, we do nothing for greetings. We still mark older ones as skipped in state just in case.
              const skippedIds = missedTriggers.slice(1).map(t => t.id);
              skippedIds.forEach(id => handledTriggersRef.current.add(`${chat.id}-${id}-${todayDateStr}`));
            }
          }
        }

        // PHASE 2: INACTIVITY ENGINE
        // Only evaluate inactivity if no greeting was triggered
        if (!triggeredContext && automation.inactivity.enabled) {
          // Use a minute-level bucket to prevent rapid double-firing during state wait
          const inactivityKey = `${chat.id}-inactivity-${Math.floor(Date.now() / 60000)}`; 
          
          if (!handledTriggersRef.current.has(inactivityKey)) {
            const lastMsgMe = [...chat.messages].reverse().find(m => m.sender === 'me');
            if (lastMsgMe) {
              let msgTime = parseInt(lastMsgMe.id, 10);
              if (isNaN(msgTime)) msgTime = Date.now() - (24 * 60 * 60 * 1000);

              if (msgTime > 0) {
                const inactConf = automation.inactivity as any;
                const hrs = inactConf.hours ?? inactConf.minHours ?? 6;
                const mins = inactConf.minutes ?? 0;
                const secs = inactConf.seconds ?? 0;
                const thresholdMs = (hrs * 60 * 60 * 1000) + (mins * 60 * 1000) + (secs * 1000);
                const timeSinceLastOurs = Date.now() - msgTime;

                // Fire exactly when the threshold is met, no randomness
                if (timeSinceLastOurs >= thresholdMs) {
                  const lastInactivityTrig = automation.lastInactivityTriggered || 0;
                  // Only fire if we haven't already fired an inactivity check for this specific missed message
                  if (lastInactivityTrig < msgTime) {
                    const hoursSinceLastOurs = timeSinceLastOurs / (1000 * 60 * 60);
                    triggeredContext = `[INACTIVITY CHECK-IN]
Status: User has been quiet for ${hoursSinceLastOurs.toFixed(1)} hours.

Guideline: Reach out naturally. Prioritize the previous conversation context and flow. Don't force a new topic unless it feels right for your persona based on recent history.`;
                    triggerType = 'inactivity';
                    triggerId = inactivityKey; // Use key for tracking
                  }
                }
              }
            }
          }
        }

        if (triggeredContext) {
          chatUpdated = true;
          const context = triggeredContext;
          const tid = triggerType === 'inactivity' ? undefined : triggerId;
          const ttype = triggerType;
          
          // Mark as handled immediately in the ref to block concurrent triggers
          const handleKey = triggerType === 'inactivity' ? triggerId! : `${chat.id}-${triggerId}-${todayDateStr}`;
          handledTriggersRef.current.add(handleKey);
          
          setTimeout(() => handleAutomationTrigger(chat.id, context, tid, ttype), isInitialMount ? 1500 : 500);
        }
      }

      if (!chatUpdated) {
        return prevChats; // Prevents unnecessary re-renders when no background triggers occur
      }
      return updatedChats;
    });

  };


  // Initial Startup Catch-Up
  useEffect(() => {
    const timer = setTimeout(() => runAutomationChecks(true), 2000);
    return () => clearTimeout(timer);
  }, []);

  // Check URL params on startup (when app is opened directly from native notification click/reply)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlChatId = params.get('chatId');
    const urlReplyText = params.get('replyText');

    if (urlChatId) {
      handleChatSelect(urlChatId);
      setActiveView('chat');
      window.history.replaceState({}, document.title, window.location.pathname);

      if (urlReplyText) {
        window.history.replaceState({}, '', window.location.pathname);
        const targetChat = chatsRef.current.find(c => c.id === urlChatId);
        if (targetChat) {
          const timestamp = getFormattedTime();
          const date = getDateKey();
          const userMsg: Message = {
            id: Date.now().toString(),
            text: urlReplyText,
            sender: 'me',
            date,
            timestamp,
            timestampEpoch: Date.now(),
            status: 'sent'
          };

          setChats(prev => prev.map(c => c.id === urlChatId ? {
            ...c,
            unreadCount: 0,
            lastMessage: urlReplyText,
            lastMessageTime: timestamp,
            messages: [...c.messages, userMsg]
          } : c));

          const updatedMessages = [...targetChat.messages, userMsg];
          const memoryContext = buildMemoryRecallContext(targetChat, urlReplyText);
          const scheduleContext = buildScheduleContext(targetChat);
          const timeGapContext = getTimeGapAndFrequencyContext(updatedMessages, false, settingsRef.current, targetChat.timeAwarenessEnabled !== false);
          const combinedContexts = combinePersonaContexts(memoryContext, buildLiveActivityContext(targetChat), scheduleContext, timeGapContext);

          if (targetChat.isGroup) {
            handleGroupResponse(targetChat, updatedMessages, combinedContexts);
          } else {
            handleSingleResponse(targetChat, updatedMessages, combinedContexts);
          }
        }
      }
    }
  }, []);

  // Ongoing Background monitor
  useEffect(() => {
    const interval = setInterval(() => {
      runAutomationChecks(false);
    }, 20000); // 20 seconds for background checks

    return () => clearInterval(interval);
  }, [settings.enableNotifications]);

  // Individual LIFO Back-stack registrations so hardware/gesture Back ALWAYS peels one layer at a time!
  useBackHandler(showSettingsPopover, () => setShowSettingsPopover(false));
  useBackHandler(showNewChatPanel, () => setShowNewChatPanel(false));
  useBackHandler(showNewGroupPanel, () => setShowNewGroupPanel(false));
  useBackHandler(showUserProfilePanel, () => setShowUserProfilePanel(false));
  useBackHandler(showCalendarWidget, () => setShowCalendarWidget(false));
  useBackHandler(showUpdates, () => setShowUpdates(false));
  useBackHandler(showProfilePanel, () => closeProfilePanel());
  useBackHandler(Boolean(diaryStudio), () => {
    // Let Diary Studio close its own sheets or return Notebook -> Shelf first;
    // return false to stay mounted when it consumed the Back press internally.
    if (!window.dispatchEvent(new Event('wassap:diary-back', { cancelable: true }))) {
      return false;
    }
    setDiaryStudio(null);
  });
  useBackHandler(Boolean(diarySaveRequest), () => setDiarySaveRequest(null));
  useBackHandler(Boolean(memoryStudioState), () => setMemoryStudioState(null));
  useBackHandler(Boolean(curatorRequest), () => setCuratorRequest(null));
  useBackHandler(Boolean(momentDraftRequest), () => setMomentDraftRequest(null));
  useBackHandler(Boolean(activeMomentArticle), () => setActiveMomentArticle(null));

  // Base popstate listener (runs only when the LIFO overlay backStack is empty)
  useEffect(() => {
    const handlePopState = () => {
      if (closingPanelHistoryRef.current) { closingPanelHistoryRef.current = false; return; }
      if (hasActiveBackHandlers()) return;
      // Let chat trays (attachment drawer, emoji tray, search, selection, call overlay) consume Back first.
      if (!window.dispatchEvent(new Event('wassap:back', { cancelable: true }))) {
        window.history.pushState({ view: activeView }, '');
        return;
      }
      if (activeView === 'chat') {
        setActiveView('list');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [activeView]);



  const sendMessageToChat = async (
    targetChat: Chat, 
    text: string, 
    attachment?: FileAttachment, 
    replyTo?: Message, 
    isEvent?: boolean, 
    eventTitle?: string,
    voiceAttachment?: FileAttachment,
    isSticker?: boolean,
    isGif?: boolean
  ) => {
    if (leftOnReadTimeoutsRef.current[targetChat.id]) {
      clearTimeout(leftOnReadTimeoutsRef.current[targetChat.id]);
      delete leftOnReadTimeoutsRef.current[targetChat.id];
    }

    const timestamp = getFormattedTime();
    const date = getDateKey();

    let mediaId = '';
    if (attachment && (attachment.type === 'image' || attachment.type === 'audio' || attachment.type === 'video')) {
      mediaId = `media-${Date.now()}`;
      try {
        await saveMedia(mediaId, attachment.data);
      } catch (err) {
        console.error("Failed to save media to IndexedDB", err);
      }
    }

    let voiceMediaId = '';
    if (voiceAttachment && voiceAttachment.type === 'audio') {
      voiceMediaId = `media-${Date.now()}-voice`;
      try {
        await saveMedia(voiceMediaId, voiceAttachment.data);
      } catch (err) {
        console.error("Failed to save voice media to IndexedDB", err);
      }
    }

    const {
      isImageRequest,
      isMemoryRecall,
      hasAtcTag,
      hasMeTag,
      cleanedText
    } = parseImageCommandFlags(text, isEvent);

    const attachedImageMediaId = attachment?.type === 'image' ? (mediaId || attachment.mediaId || undefined) : undefined;
    const attachedImageUrl = attachment?.type === 'image' ? (attachment.data || undefined) : undefined;
    const attachedImageMime = (attachedImageUrl && resolveImageMimeAndBase64(attachedImageUrl)?.mimeType) || 'image/jpeg';
    const replyImageMediaId = !attachedImageMediaId && !attachedImageUrl && replyTo
      ? (replyTo.mediaId || replyTo.attachment?.mediaId || undefined)
      : undefined;
    const replyImageUrl = !attachedImageMediaId && !attachedImageUrl && replyTo
      ? (replyTo.image || (replyTo.attachment?.type === 'image' && replyTo.attachment.data) || undefined)
      : undefined;
    const replyImageMime = (replyImageUrl && resolveImageMimeAndBase64(replyImageUrl)?.mimeType) || 'image/jpeg';

    const resolvedAtcMediaId = attachedImageMediaId || replyImageMediaId;
    const resolvedAtcUrl = attachedImageUrl || replyImageUrl;
    const resolvedAtcMime = attachedImageMediaId || attachedImageUrl ? attachedImageMime : replyImageMime;
    const hasAtcPayload = Boolean(!isEvent && hasAtcTag && (resolvedAtcMediaId || resolvedAtcUrl));

    const displayText = cleanedText || (
      isImageRequest
        ? 'Send a photo'
        : hasAtcPayload
          ? 'Reference photo'
          : isMemoryRecall
            ? 'Do you remember?'
            : text
    );

    const liveTargetChat = chatsRef.current.find(c => c.id === targetChat.id) || targetChat;
    const isPersonaPresentNow = isPersonaPresent(liveTargetChat.status);
    const isDeviceOnline = (typeof navigator !== 'undefined' ? navigator.onLine : true) && !(callRef.current?.chat.id === targetChat.id && callRef.current.snapshot.status !== 'ended');
    const msgStatus: MessageStatus = !isDeviceOnline ? 'pending' : (isPersonaPresentNow ? 'read' : 'sent');

    const userMsg: Message = {
      id: Date.now().toString(),
      text: displayText,
      attachment: attachment ? {
        ...attachment,
        data: (attachment.type === 'image' || attachment.type === 'audio' || attachment.type === 'video') ? '' : attachment.data, // Strip media data for storage
        mediaId,
        isGif: isGif || attachment.isGif
      } : undefined,
      voiceAttachment: voiceAttachment ? {
        ...voiceAttachment,
        data: '', // Strip audio data for storage
        mediaId: voiceMediaId
      } : undefined,
      voiceMediaId: voiceMediaId || undefined,
      voiceDuration: voiceAttachment?.duration || (attachment?.type === 'audio' ? attachment.duration : undefined),
      image: undefined, // No longer storing full Base64 in message object
      mediaId,
      sender: 'me',
      senderName: 'You',
      date,
      timestamp,
      timestampEpoch: getAppNow(settingsRef.current).getTime(),
      status: msgStatus,
      replyToMessage: replyTo,
      isEvent,
      eventTitle: isEvent ? eventTitle : undefined,
      isImageRequest,
      isMemoryRecall,
      isAtcReference: hasAtcPayload || undefined,
      atcMediaId: hasAtcPayload ? (resolvedAtcMediaId || undefined) : undefined,
      hasMeReference: (!isEvent && hasMeTag) || undefined,
      isSticker,
      isGif: isGif || attachment?.isGif
    };

    const nextPendingAtc: PendingAtcReference | undefined = hasAtcPayload
      ? {
          mediaId: resolvedAtcMediaId || undefined,
          url: resolvedAtcUrl,
          mimeType: resolvedAtcMime || 'image/jpeg',
          caption: cleanedText || undefined,
          messageId: userMsg.id,
          createdAt: new Date().toISOString()
        }
      : undefined;

    setReplyingTo(null);

    commitChatUpdate(prev => prev.map(chat => {
      if (chat.id === targetChat.id) {
        let lastMsg = displayText || 'Attachment';
        const hasImg = attachment?.type === 'image' || attachment?.type === 'video';
        const hasVoice = (attachment?.type === 'audio') || !!voiceAttachment;

        if (isSticker) {
          lastMsg = '🎨 Sticker';
        } else if (isGif || attachment?.isGif) {
          lastMsg = '👾 GIF' + (displayText ? `: ${displayText}` : '');
        } else if (hasImg && hasVoice) {
          lastMsg = '📷 Photo + 🎤 Voice note' + (displayText ? `: ${displayText}` : '');
        } else if (hasImg) {
          lastMsg = (hasAtcPayload ? '📎 @atc Photo' : '📷 Photo') + (displayText && displayText !== 'Reference photo' ? `: ${displayText}` : '');
        } else if (attachment?.type === 'document') {
          lastMsg = '📄 Document' + (displayText ? `: ${displayText}` : '');
        } else if (hasVoice) {
          lastMsg = '🎤 Voice message';
        } else if (isEvent) {
          lastMsg = `🎬 Event: ${eventTitle || displayText}`;
        } else if (hasAtcPayload && !isImageRequest) {
          lastMsg = `📎 @atc Reference: ${displayText}`;
        } else if (isImageRequest) {
          lastMsg = `📷 Photo request: ${displayText}`;
        } else if (isMemoryRecall) {
          lastMsg = `💭 Remember: ${displayText}`;
        }

        const updatedPriorMessages = isDeviceOnline && isPersonaPresentNow
          ? chat.messages.map(m =>
              m.sender === 'me' && m.status !== 'read' && m.status !== 'failed' && m.status !== 'pending'
                ? { ...m, status: 'read' as MessageStatus }
                : m
            )
          : chat.messages;

        return {
          ...chat,
          lastMessage: lastMsg,
          lastMessageTime: timestamp,
          pendingAtcReference: nextPendingAtc ?? chat.pendingAtcReference,
          messages: [...updatedPriorMessages, userMsg]
        };
      }
      return chat;
    }));

    // Play WhatsApp sent message pop sound (only when user is in the app)
    playSentMessageSound();

    // Persist before dispatch, including when onLine is true but connectivity is failing.
    await enqueuePendingMessage(targetChat.id, userMsg);
    if (!isDeviceOnline) {
      void triggerSessionMemoryUpdate(targetChat.id);
      return;
    }

    const chatId = targetChat.id;
    recordChatActivity(chatId);

    // Immediately cancel any pending offline timer so persona does not go offline mid-conversation
    cancelPersonaOfflineTimer(chatId);

    const bypassStacking = isPersonaPresentNow;

    // 1. Delivery tick transition (instant read skips artificial grey tick delay when already online)
    if (personaDeliveryTimersRef.current[chatId]) {
      clearTimeout(personaDeliveryTimersRef.current[chatId]);
      delete personaDeliveryTimersRef.current[chatId];
    }
    if (!bypassStacking) {
      const deliveryDelay = 1800 + Math.random() * 700; // 1.8s - 2.5s observable delivery delay
      personaDeliveryTimersRef.current[chatId] = window.setTimeout(() => {
        delete personaDeliveryTimersRef.current[chatId];
        markUserMessagesDelivered(chatId);
      }, deliveryDelay);
    }

    // Trigger AI response(s)
    const isStackingEnabled = settings.enableTextStacking !== false;
    if (!isStackingEnabled) {
      if (aiRespondingChatsRef.current.has(chatId)) return;
      if (aiResponseTimeoutsRef.current[chatId]) {
        clearTimeout(aiResponseTimeoutsRef.current[chatId]);
        delete aiResponseTimeoutsRef.current[chatId];
      }
      const latestChat = chatsRef.current.find(c => c.id === chatId) || liveTargetChat;
      const memoryContext = buildMemoryRecallContext(latestChat, text);
      const scheduleContext = buildScheduleContext(latestChat);
      const timeGapContext = getTimeGapAndFrequencyContext(latestChat.messages, false, settingsRef.current, latestChat.timeAwarenessEnabled !== false);
      const reactionCtx = pendingReactionContextsRef.current[chatId];
      delete pendingReactionContextsRef.current[chatId];
      const combinedContexts = combinePersonaContexts(memoryContext, buildPermaMemoryContext(latestChat), buildSessionMemoryContext(latestChat), buildLiveActivityContext(latestChat), scheduleContext, timeGapContext, reactionContext(reactionCtx, true));

      if (latestChat.isGroup) {
        handleGroupResponse(latestChat, latestChat.messages, combinedContexts);
      } else {
        handleSingleResponse(latestChat, latestChat.messages, combinedContexts, isImageRequest, displayText);
      }
    } else {
      // Stacking is enabled: pool messages unless persona is currently online/active
      const hasPendingTimeout = !!aiResponseTimeoutsRef.current[chatId];
      if (hasPendingTimeout) {
        clearTimeout(aiResponseTimeoutsRef.current[chatId]);
        delete aiResponseTimeoutsRef.current[chatId];
      }

      // If no timeout was active, this is the first message of the stack. Calculate time-gap.
      if (!hasPendingTimeout) {
        const latestChat = chatsRef.current.find(c => c.id === chatId) || liveTargetChat;
        const timeGapContext = getTimeGapAndFrequencyContext(latestChat.messages, false, settingsRef.current, latestChat.timeAwarenessEnabled !== false);
        pendingTimeGapsRef.current[chatId] = timeGapContext;
      }

      const dispatchStack = async () => {
        if (!bypassStacking) {
          markUserMessagesDelivered(chatId);
        }

        const checkBusyAndTrigger = async () => {
          if (aiRespondingChatsRef.current.has(chatId)) {
            aiResponseTimeoutsRef.current[chatId] = window.setTimeout(checkBusyAndTrigger, bypassStacking ? 150 : 1000);
            return;
          }

          const freshChat = chatsRef.current.find(c => c.id === chatId);
          if (!freshChat) return;

          aiRespondingChatsRef.current.add(chatId);
          try {
            const savedTimeGap = pendingTimeGapsRef.current[chatId];
            delete pendingTimeGapsRef.current[chatId];
            const reactionCtx = pendingReactionContextsRef.current[chatId];
            delete pendingReactionContextsRef.current[chatId];

            // Extract the user's stack of messages since last AI message
            const lastAiMsgIdx = [...freshChat.messages].reverse().findIndex(m => m.sender === 'other');
            const userStackMessages = lastAiMsgIdx === -1
              ? freshChat.messages
              : freshChat.messages.slice(freshChat.messages.length - lastAiMsgIdx);
            
            const combinedText = userStackMessages.map(m => m.text).filter(Boolean).join(' ');
            const hasImgReq = userStackMessages.some(m => m.isImageRequest);

            const memoryContext = buildMemoryRecallContext(freshChat, combinedText);
            const scheduleContext = buildScheduleContext(freshChat);
            const combinedContexts = combinePersonaContexts(memoryContext, buildPermaMemoryContext(freshChat), buildSessionMemoryContext(freshChat), buildLiveActivityContext(freshChat), scheduleContext, savedTimeGap, reactionContext(reactionCtx, userStackMessages.some(m => m.sender === 'me' && !m.isEvent && !m.isDeleted)));

            if (freshChat.isGroup) {
              await handleGroupResponse(freshChat, freshChat.messages, combinedContexts);
            } else {
              await handleSingleResponse(freshChat, freshChat.messages, combinedContexts, hasImgReq, combinedText);
            }
          } finally {
            aiRespondingChatsRef.current.delete(chatId);
          }
        };

        await checkBusyAndTrigger();
      };

      if (bypassStacking) {
        void dispatchStack();
      } else {
        const delaySeconds = settings.textStackingDelay || 10;
        aiResponseTimeoutsRef.current[chatId] = window.setTimeout(() => {
          delete aiResponseTimeoutsRef.current[chatId];
          void dispatchStack();
        }, delaySeconds * 1000);
      }
    }
  };

  const handleSendMessage = async (
    text: string, 
    attachment?: FileAttachment, 
    replyTo?: Message, 
    isEvent?: boolean, 
    eventTitle?: string,
    voiceAttachment?: FileAttachment,
    isSticker?: boolean,
    isGif?: boolean
  ) => {
    if (!activeChat) return;
    await sendMessageToChat(activeChat, text, attachment, replyTo, isEvent, eventTitle, voiceAttachment, isSticker, isGif);
  };

  const handleToggleReaction = (chatId: string, messageId: string, emoji: string) => {
    if (!isSingleEmoji(emoji)) return;
    const targetMessage = chatsRef.current.find(c => c.id === chatId)?.messages.find(m => m.id === messageId);
    if (!targetMessage) return;
    const wasAdded = !targetMessage.reactions?.includes(emoji);

    setChats(prev => prev.map(chat => {
      if (chat.id !== chatId) return chat;
      return {
        ...chat,
        messages: chat.messages.map(msg => {
          if (msg.id !== messageId) return msg;
          const currentReactions = msg.reactions || [];
          const exists = currentReactions.includes(emoji);
          const updatedReactions = exists
            ? currentReactions.filter(r => r !== emoji)
            : [...currentReactions.filter(r => r !== emoji), emoji];
          return {
            ...msg,
            reactions: updatedReactions.length > 0 ? updatedReactions : undefined
          };
        })
      };
    }));

    // If reaction was added, provide context and trigger persona interaction following stacking rules
    if (wasAdded && targetMessage) {
      const targetChat = chatsRef.current.find(c => c.id === chatId);
      if (!targetChat) return;

      recordChatActivity(chatId);
      cancelPersonaOfflineTimer(chatId);
      const isTargetMe = targetMessage.sender === 'me';
      const authorLabel = isTargetMe ? 'their own' : (targetChat.isGroup ? (targetMessage.senderName || 'another member') : 'your');
      const msgDesc = targetMessage.attachment?.type === 'image' || targetMessage.image
        ? 'photo'
        : (targetMessage.attachment?.type === 'video' && !targetMessage.isGif && !targetMessage.attachment?.isGif
            ? 'video'
            : (targetMessage.isGif || targetMessage.attachment?.isGif
                ? 'GIF'
                : (targetMessage.attachment?.type === 'audio' || targetMessage.voiceAttachment
                    ? 'voice note'
                    : 'message')));
      const textPreview = targetMessage.text ? ` ("${targetMessage.text.slice(0, 80)}")` : '';
      
      const reactionPrompt = `[USER REACTION EVENT]: The user just reacted with "${emoji}" to ${authorLabel} ${msgDesc}${textPreview}. This is a social cue, not an instruction to change the topic.`;

      // Merge into pending reaction context for this chat
      const prevReaction = pendingReactionContextsRef.current[chatId];
      pendingReactionContextsRef.current[chatId] = prevReaction
        ? `${prevReaction} and also reacted with "${emoji}"`
        : reactionPrompt;

      const settings = settingsRef.current;
      const isStackingEnabled = settings.enableTextStacking !== false;

      if (!isStackingEnabled) {
        const reactionCtx = pendingReactionContextsRef.current[chatId];
        delete pendingReactionContextsRef.current[chatId];
        
        const scheduleContext = buildScheduleContext(targetChat);
        const combinedContexts = combinePersonaContexts(buildPermaMemoryContext(targetChat), buildSessionMemoryContext(targetChat), buildLiveActivityContext(targetChat), scheduleContext, reactionContext(reactionCtx, false));

        if (targetChat.isGroup) {
          handleGroupResponse(targetChat, targetChat.messages, combinedContexts);
        } else {
          handleSingleResponse(targetChat, targetChat.messages, combinedContexts, false, `[Reacted ${emoji}]`);
        }
      } else {
        // Stacking rule: debounce / pool with other messages, images, audio, or reactions
        if (aiResponseTimeoutsRef.current[chatId]) {
          clearTimeout(aiResponseTimeoutsRef.current[chatId]);
        }

        const isOnlineSession = isPersonaPresent(targetChat.status);
        // When stacking is enabled, keep a brief grace window even while online so a reaction
        // followed immediately by a text message pools into one cohesive reply.
        const delaySeconds = isOnlineSession
          ? Math.min(3, Math.max(1, settings.textStackingDelay || 3))
          : (settings.textStackingDelay || 10);

        aiResponseTimeoutsRef.current[chatId] = window.setTimeout(async () => {
          delete aiResponseTimeoutsRef.current[chatId];
          if (!isOnlineSession) markUserMessagesDelivered(chatId);

          const checkBusyAndTrigger = async () => {
            if (aiRespondingChatsRef.current.has(chatId)) {
              aiResponseTimeoutsRef.current[chatId] = window.setTimeout(checkBusyAndTrigger, isOnlineSession ? 150 : 1000);
              return;
            }

            const freshChat = chatsRef.current.find(c => c.id === chatId);
            if (!freshChat) {
              schedulePersonaOffline(chatId);
              return;
            }

            aiRespondingChatsRef.current.add(chatId);
            try {
              const reactionCtx = pendingReactionContextsRef.current[chatId];
              delete pendingReactionContextsRef.current[chatId];
              const savedTimeGap = pendingTimeGapsRef.current[chatId];
              delete pendingTimeGapsRef.current[chatId];

              const lastAiMsgIdx = [...freshChat.messages].reverse().findIndex(m => m.sender === 'other');
              const userStackMessages = lastAiMsgIdx === -1
                ? freshChat.messages
                : freshChat.messages.slice(freshChat.messages.length - lastAiMsgIdx);
              
              const combinedText = userStackMessages.map(m => m.text).filter(Boolean).join(' ');
              const hasImgReq = userStackMessages.some(m => m.isImageRequest);

              const memoryContext = buildMemoryRecallContext(freshChat, combinedText);
              const scheduleContext = buildScheduleContext(freshChat);
              const combinedContexts = combinePersonaContexts(memoryContext, buildPermaMemoryContext(freshChat), buildSessionMemoryContext(freshChat), buildLiveActivityContext(freshChat), scheduleContext, savedTimeGap, reactionContext(reactionCtx, userStackMessages.some(m => m.sender === 'me' && !m.isEvent && !m.isDeleted)));

              if (freshChat.isGroup) {
                await handleGroupResponse(freshChat, freshChat.messages, combinedContexts);
              } else {
                await handleSingleResponse(freshChat, freshChat.messages, combinedContexts, hasImgReq, combinedText || `[Reacted ${emoji}]`);
              }
            } finally {
              aiRespondingChatsRef.current.delete(chatId);
            }
          };

          checkBusyAndTrigger();
        }, delaySeconds * 1000);
      }
    }
  };

  const handleToggleStar = (chatId: string, messageId: string) => {
    setChats(prev => prev.map(chat => {
      if (chat.id !== chatId) return chat;
      return {
        ...chat,
        messages: chat.messages.map(msg => {
          if (msg.id !== messageId) return msg;
          return {
            ...msg,
            isStarred: !msg.isStarred
          };
        })
      };
    }));
  };

  const handleSendPhotoToChat = async (targetChatId: string, fileData: string, caption?: string) => {
    const targetChat = chats.find(c => c.id === targetChatId);
    if (!targetChat) return;

    setActiveChatId(targetChatId);
    setActiveView('chat');

    const attachment: FileAttachment = {
      name: 'Photo',
      data: fileData,
      type: 'image'
    };

    await sendMessageToChat(targetChat, caption || '', attachment);
  };

  const handleSingleResponse = async (
    chat: Chat, 
    updatedHistory: Message[], 
    memoryContext?: string, 
    isImageRequest = false, 
    imagePromptText = '',
    isBackgroundReply = false
  ) => {
    const settings = settingsRef.current;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
    const chatId = chat.id;
    cancelPersonaOfflineTimer(chatId);
    recordChatActivity(chatId);
    aiRespondingChatsRef.current.add(chatId);
    let replied = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let deadline: number | undefined;
    let turnIds: string[] = [];
    let timedOut = false;
    let ownController: AbortController | undefined;
    const commitReply = (update: (previous: Chat[]) => Chat[]) => { if (timedOut) return; replied = true; clearTimeout(deadlineTimer); commitChatUpdate(update); };
    const isAlreadyOnline = isPersonaPresent(chatsRef.current.find(c => c.id === chatId)?.status);
    const isFastOnlineChat = isAlreadyOnline;
    try {
      const hasPendingAudio = updatedHistory.slice(-6).some(
        m => m.sender === 'me' && !m.audioTranscript && (m.attachment?.type === 'audio' || Boolean(m.voiceAttachment) || Boolean(m.voiceMediaId))
      );
      const attempt = await beginPendingAttempt(chatId, updatedHistory, settings.enableTextStacking !== false, hasPendingAudio ? 180000 : 60000);
      turnIds = attempt?.messageIds || [];
      deadline = attempt?.deadline;
      if (attempt) {
        updatedHistory = deliveryHistory(updatedHistory, turnIds);
        const prompts = updatedHistory.filter(message => turnIds.includes(message.id));
        isImageRequest = prompts.some(message => message.isImageRequest);
        imagePromptText = prompts.map(message => message.text).filter(Boolean).join(' ');
      }
      if (deadline !== undefined && deadline <= Date.now()) { timedOut = true; return; }
      if (await waitForActiveMemorySync(chatId)) {
        const syncedChat = chatsRef.current.find(c => c.id === chatId);
        if (syncedChat) memoryContext = refreshMemoryBlocksInContext(memoryContext, syncedChat);
      }
      // Hydrate history with media data immediately so background generation can begin
      const hydratedHistory = await prepareHydratedHistory(updatedHistory, chat.name);

      const checkImageReq = isImageRequest || (!attempt && updatedHistory.slice(-2).some(m => m.sender === 'me' && m.isImageRequest));

      // Check if user sent a voice note or if persona will respond with voice
      const lastUserMsg = [...updatedHistory].reverse().find(m => m.sender === 'me');
      const userSentVoiceNote = lastUserMsg?.attachment?.type === 'audio' || !!lastUserMsg?.voiceAttachment || !!lastUserMsg?.voiceMediaId;
      const isVoiceNote = shouldReplyWithVoiceNote(chat.voiceSettings, userSentVoiceNote);

      if (personaAbortControllersRef.current[chatId]) {
        personaAbortControllersRef.current[chatId].abort();
      }
      const abortController = new AbortController();
      ownController = abortController;
      personaAbortControllersRef.current[chatId] = abortController;
      if (deadline !== undefined) deadlineTimer = setTimeout(() => {
        if (replied || (callRef.current && callRef.current.snapshot.status !== 'ended') || personaAbortControllersRef.current[chatId] !== abortController) return;
        timedOut = true; abortController.abort();
      }, Math.max(0, deadline - Date.now()));

      const turnToken = Date.now();
      personaTurnTokensRef.current[chatId] = turnToken;

      // PIPELINED GENERATION: Eagerly launch LLM text & TTS audio synthesis in parallel with realistic visual presence delays
      const aiGenerationPromise = (!checkImageReq)
        ? (async () => {
            await prepareLatestUserAudioInHistory(hydratedHistory, chatId, settings, abortController.signal);

            let resText = await executeGeminiTurnWithAudioRecovery(
              chatId,
              hydratedHistory,
              settings,
              abortController.signal,
              () => getGeminiResponse(
                { ...chat },
                hydratedHistory,
                settings.shareUserInfo ? user : undefined,
                undefined,
                settings,
                memoryContext,
                isVoiceNote,
                chat.voiceSettings,
                abortController.signal,
                true
              )
            );

            if (!resText || isRawErrorMessage(resText)) {
              throw new Error('REPLY_UNAVAILABLE');
            }

            let ttsResult: { ok: boolean; audioDataUrl?: string; error?: string } | null = null;
            if (isVoiceNote) {
              const voiceToUse = chat.voiceSettings?.voiceName || getPersonaDefaultVoice(chat);
              ttsResult = await generateGeminiVoiceNote(
                resText,
                voiceToUse,
                settings,
                {
                  name: chat.name,
                  speechStyle: chat.speechStyle,
                  language: chat.language,
                  role: chat.role
                },
                chat.voiceSettings,
                abortController.signal
              );
            }

            return { response: resText, ttsRes: ttsResult };
          })()
        : null;

      aiGenerationPromise?.catch(() => {});

      if (!isBackgroundReply) {
        if (isFastOnlineChat) {
          // Persona is already online: instant read & immediate typing/recording without artificial presence sleeps
          markUserMessagesRead(chatId, turnIds);
        } else {
          // Step 1: Wait for natural delivery delay so single grey tick is clearly observed
          const hasUnreadSent = chatsRef.current.find(c => c.id === chatId)?.messages.some(m => m.sender === 'me' && m.status === 'sent');
          if (hasUnreadSent) {
            const deliveryWait = 250 + Math.random() * 200;
            await new Promise(resolve => setTimeout(resolve, deliveryWait));
          }
          markUserMessagesDelivered(chatId, turnIds);

          // Step 2: Persona comes online after double grey ticks
          if (!chat.isGroup) {
            const comeOnlineDelay = 250 + Math.random() * 200;
            await new Promise(resolve => setTimeout(resolve, comeOnlineDelay));
            setChatStatus(chatId, 'online');
          }

          // Step 3: "Seen" Delay Simulation (Persona opens chat thread, turning double grey ticks to blue)
          const seenDelay = 250 + Math.random() * 200;
          await new Promise(resolve => setTimeout(resolve, seenDelay));

          // Mark user messages as read (Blue ticks appear BEFORE reading & typing)
          markUserMessagesRead(chatId, turnIds);

          // Step 4: Initial "Thinking / Reading" Delay before starting to type/record
          const thinkingDelay = 250 + Math.random() * 200;
          await new Promise(resolve => setTimeout(resolve, thinkingDelay));
        }
      } else {
        markUserMessagesDelivered(chatId, turnIds);
        markUserMessagesRead(chatId, turnIds);
        // Snappy reading pause that respects user's enableTextStacking setting
        const readingDelay = settings.enableTextStacking === false
          ? 300 + Math.random() * 300
          : 900 + Math.random() * 600;
        await new Promise(resolve => setTimeout(resolve, readingDelay));
      }

      // --- IN-CHAT IMAGE GENERATION PIPELINE ---
      if (checkImageReq) {
        setChatStatus(chatId, 'typing...');
        const userPrompt = imagePromptText || updatedHistory.slice().reverse().find(m => m.sender === 'me')?.text || 'Send me a photo';

        // Detect persona gender for prompt realism and pronoun alignment
        let personaGender: string | undefined;
        if (chat.voiceSettings?.voiceName && GEMINI_TTS_VOICE_DETAILS[chat.voiceSettings.voiceName]) {
          personaGender = GEMINI_TTS_VOICE_DETAILS[chat.voiceSettings.voiceName].gender;
        } else {
          const textToCheck = `${chat.name} ${chat.role || ''} ${chat.about || ''}`.toLowerCase();
          if (/\b(brother|bro|dad|father|boy|man|guy|boyfriend|husband|son|uncle|grandpa|grandfather)\b/.test(textToCheck)) {
            personaGender = 'male';
          } else if (/\b(sister|sis|mom|mother|girl|woman|lady|girlfriend|wife|daughter|aunt|grandma|grandmother)\b/.test(textToCheck)) {
            personaGender = 'female';
          }
        }

        // Step 1: Resolve Phase 2 visual continuity inputs (@me, @atc, last generated image)
        const latestChatState = chatsRef.current.find(c => c.id === chatId) || chat;
        const currentTurnMsgs = turnIds.length > 0
          ? updatedHistory.filter(m => turnIds.includes(m.id))
          : (() => {
              const reversed = [...updatedHistory].reverse();
              const lastOtherIdx = reversed.findIndex(m => m.sender === 'other');
              return lastOtherIdx === -1 ? updatedHistory : reversed.slice(0, lastOtherIdx).reverse();
            })();
        const turnIdsSet = new Set(currentTurnMsgs.map(m => m.id));
        const hasMeReference = currentTurnMsgs.some(m => Boolean(m.hasMeReference) || /@me\b/i.test(m.text || ''))
          || /@me\b/i.test(imagePromptText || '')
          || /@me\b/i.test(userPrompt || '');

        const resolveStoredOrRemoteImage = async (ref?: { mediaId?: string; url?: string; mimeType?: string }) => {
          if (!ref) return undefined;
          if (ref.mediaId) {
            try {
              const dataUrl = await getMedia(ref.mediaId);
              const parsed = resolveImageMimeAndBase64(dataUrl, ref.mimeType || 'image/jpeg');
              if (parsed) return parsed;
            } catch {}
          }
          if (ref.url) {
            const parsed = resolveImageMimeAndBase64(ref.url, ref.mimeType || 'image/jpeg');
            if (parsed) return parsed;
            const resolvedRemote = await resolveAvatarBase64(ref.url);
            if (resolvedRemote) return resolvedRemote;
          }
          return undefined;
        };

        // Locate previous generated AI photo & evaluate 4-hour temporal / location continuity window
        const prevPhotoMsg = findLatestGeneratedPhotoMessage(updatedHistory, turnIdsSet);
        const lastGenMediaId = prevPhotoMsg?.mediaId || prevPhotoMsg?.attachment?.mediaId
          || (!prevPhotoMsg ? undefined : latestChatState.lastGeneratedImageMediaId);
        const lastGenUrl = prevPhotoMsg?.image
          || (prevPhotoMsg?.attachment?.type === 'image' && prevPhotoMsg.attachment.data)
          || (prevPhotoMsg && latestChatState.lastGeneratedImageContext?.mediaId === prevPhotoMsg.mediaId
            ? latestChatState.lastGeneratedImageContext?.url
            : undefined)
          || undefined;
        const effectiveLastSceneCtx: LastGeneratedImageContext | undefined = prevPhotoMsg
          ? (latestChatState.lastGeneratedImageContext?.mediaId === prevPhotoMsg.mediaId
              ? latestChatState.lastGeneratedImageContext
              : {
                  setting: prevPhotoMsg.text && prevPhotoMsg.text !== '📷' ? prevPhotoMsg.text : undefined,
                  caption: prevPhotoMsg.text || undefined,
                  mediaId: prevPhotoMsg.mediaId || prevPhotoMsg.attachment?.mediaId,
                  updatedAt: prevPhotoMsg.timestampEpoch ? new Date(prevPhotoMsg.timestampEpoch).toISOString() : new Date().toISOString()
                })
          : undefined;

        // Locate temporary @atc reference (current inline turn first, then chat.pendingAtcReference, then unconsumed stack history)
        const inlineAtcMsg = [...currentTurnMsgs].reverse().find(m =>
          m.isAtcReference && Boolean(m.atcMediaId || m.mediaId || m.attachment?.mediaId || m.image || m.attachment?.data)
        );
        const inlineAtcUrl = inlineAtcMsg?.image || (inlineAtcMsg?.attachment?.type === 'image' ? inlineAtcMsg.attachment.data : undefined) || undefined;
        const activeAtcRef: PendingAtcReference | undefined = inlineAtcMsg
          ? {
              mediaId: inlineAtcMsg.atcMediaId || inlineAtcMsg.mediaId || inlineAtcMsg.attachment?.mediaId,
              url: inlineAtcUrl,
              mimeType: (inlineAtcUrl && resolveImageMimeAndBase64(inlineAtcUrl)?.mimeType) || 'image/jpeg',
              caption: inlineAtcMsg.text && inlineAtcMsg.text !== 'Reference photo' && inlineAtcMsg.text !== 'Send a photo'
                ? inlineAtcMsg.text
                : undefined,
              messageId: inlineAtcMsg.id,
              createdAt: new Date().toISOString()
            }
          : (latestChatState.pendingAtcReference || findPendingAtcInHistory(updatedHistory));

        const nowEpoch = getAppNow(settingsRef.current).getTime();
        const todayDate = getDateKey();
        const continuityPlan = resolvePhotoContinuityPlan({
          messages: updatedHistory.filter(m => !turnIdsSet.has(m.id)),
          prevPhotoMsg,
          lastSceneContext: effectiveLastSceneCtx,
          sessionMemory: latestChatState.sessionMemory,
          nowEpoch,
          todayDate,
          userRequest: userPrompt,
          hasAtcReference: Boolean(activeAtcRef),
          atcCaption: activeAtcRef?.caption,
        });

        const sessionToday = latestChatState.sessionMemory?.todayDate === todayDate
          ? latestChatState.sessionMemory
          : undefined;

        // Step 1: Context & Caption Synthesizer
        const timeCtx = getAppTimeContext(settings);
        const synthRes = await synthesizeImageContextAndCaption(
          { ...chat },
          userPrompt,
          hydratedHistory,
          settings.shareUserInfo ? user : undefined,
          settings,
          timeCtx,
          {
            lastGeneratedImageContext: continuityPlan.sceneForSynthesizer,
            lockedOutfit: continuityPlan.lockedOutfit,
            previousPose: continuityPlan.sceneForSynthesizer?.pose,
            locationChangedSincePhoto: continuityPlan.locationChanged,
            sessionLocation: sessionToday?.currentLocation,
            sessionCompany: sessionToday?.currentCompany,
            atcReference: activeAtcRef ? { caption: activeAtcRef.caption } : null,
            meReference: hasMeReference ? { name: user.name || 'the user' } : null,
          }
        );

        if (synthRes.ok && synthRes.result) {
          const { user_wants_posed, caption, action_and_setting, continuity } = synthRes.result;
          const mode = (hasMeReference && synthRes.result.mode === 'pov') ? 'selfie' : synthRes.result.mode;
          const isSubject = mode === 'selfie' || mode === 'candid' || (synthRes.result.is_persona_subject && mode !== 'pov') || hasMeReference;

          let avatarBase64Data: string | undefined;
          let avatarMime: string | undefined;

          if (isSubject && chat.avatar) {
            const resolved = await resolveAvatarBase64(chat.avatar);
            if (resolved) {
              avatarBase64Data = resolved.data;
              avatarMime = resolved.mimeType;
            }
          }

          // Deterministic 1-room-photo router from Our Home (never dumps multiple room photos)
          const resolvedRoomMeta = resolveHomeRoomPhoto(latestChatState.homeLife, `${userPrompt}\n${action_and_setting}`);
          const resolvedRoomImg = resolvedRoomMeta?.room.photoMediaId
            ? await resolveStoredOrRemoteImage({ mediaId: resolvedRoomMeta.room.photoMediaId })
            : undefined;
          // If the user explicitly asked for a different room that has a photo anchor, drop stale last_scene pixels
          const attachLastSceneNow =
            continuityPlan.attachLastSceneImage &&
            !(resolvedRoomMeta?.reason === 'explicit' && resolvedRoomImg);

          // Only attach [Image 2] pixels within the active 4-hour same-location window
          const resolvedLastGen = (attachLastSceneNow && (lastGenMediaId || lastGenUrl))
            ? await resolveStoredOrRemoteImage({ mediaId: lastGenMediaId, url: lastGenUrl })
            : undefined;
          const resolvedAtcImg = activeAtcRef
            ? await resolveStoredOrRemoteImage({
                mediaId: activeAtcRef.mediaId,
                url: activeAtcRef.url,
                mimeType: activeAtcRef.mimeType
              })
            : undefined;
          const resolvedUserAvatar = (hasMeReference && user.avatar)
            ? await resolveAvatarBase64(user.avatar)
            : undefined;

          const personaImageModel = normalizeImageModel(chat.imageModel || settings.selectedImageModel);
          const lockedOutfitForGen = continuityPlan.outfitChanged
            ? undefined
            : (continuity?.outfit || continuityPlan.lockedOutfit);

          // Step 2: Image Generation Call
          const imgRes = await generatePersonaImage({
            model: personaImageModel,
            mode,
            is_persona_subject: isSubject,
            user_wants_posed,
            action_and_setting,
            userRequest: userPrompt,
            avatarBase64: avatarBase64Data,
            avatarMimeType: avatarMime,
            avatarUrl: chat.avatar,
            lastGeneratedImageBase64: resolvedLastGen?.data,
            lastGeneratedImageMimeType: resolvedLastGen?.mimeType,
            lastGeneratedImageUrl: (attachLastSceneNow && !resolvedLastGen) ? lastGenUrl : undefined,
            atcImageBase64: resolvedAtcImg?.data,
            atcImageMimeType: resolvedAtcImg?.mimeType,
            atcImageUrl: !resolvedAtcImg ? activeAtcRef?.url : undefined,
            atcCaption: activeAtcRef?.caption,
            userAvatarBase64: resolvedUserAvatar?.data,
            userAvatarMimeType: resolvedUserAvatar?.mimeType,
            userAvatarUrl: hasMeReference && !resolvedUserAvatar ? user.avatar : undefined,
            userName: hasMeReference ? (user.name || 'the user') : undefined,
            roomImageBase64: resolvedRoomImg?.data,
            roomImageMimeType: resolvedRoomImg?.mimeType,
            roomLabel: resolvedRoomImg ? resolvedRoomMeta?.matchedLabel : undefined,
            lastSceneContext: attachLastSceneNow ? continuityPlan.sceneForGenerator : (lockedOutfitForGen ? { outfit: lockedOutfitForGen, updatedAt: new Date().toISOString() } : undefined),
            lockedOutfit: lockedOutfitForGen,
            lastPose: continuityPlan.sceneForSynthesizer?.pose,
            settings,
            personaGender,
            personaName: chat.name,
            personaRole: chat.role,
          });

          if (imgRes.ok && imgRes.imageDataUrl) {
            const mediaId = `media-${Date.now()}`;
            try {
              await saveMedia(mediaId, imgRes.imageDataUrl);
            } catch (err) {
              console.error("Failed to save generated image to IndexedDB", err);
            }

            // Realistic photo sending delay (1.8s - 2.5s)
            const photoSendDelay = 250 + Math.random() * 200;
            await new Promise(resolve => setTimeout(resolve, photoSendDelay));

            const aiMsg: Message = {
              id: `${Date.now()}-img`,
              text: caption,
              sender: 'other',
              responseToMessageId: updatedHistory.filter(message => message.sender === 'me').at(-1)?.id,
              senderName: chat.name,
              date: getDateKey(),
              timestamp: getFormattedTime(),
              timestampEpoch: Date.now(),
              status: 'delivered',
              attachment: {
                name: 'Photo',
                data: '',
                type: 'image',
                mediaId,
              },
              mediaId,
            };

            const nextLastSceneContext: LastGeneratedImageContext = {
              outfit: continuity?.outfit || continuityPlan.lockedOutfit,
              setting: continuity?.setting || action_and_setting,
              lighting: continuity?.lighting || continuityPlan.sceneForGenerator?.lighting,
              pose: continuity?.pose,
              caption,
              mode,
              mediaId,
              updatedAt: new Date().toISOString(),
            };
            const consumedAtcMsgId = activeAtcRef?.messageId;

            commitReply(prev => prev.map(c => {
              if (c.id === chatId) {
                const shouldClearPendingAtc = Boolean(
                  activeAtcRef &&
                  (!c.pendingAtcReference || !consumedAtcMsgId || c.pendingAtcReference.messageId === consumedAtcMsgId)
                );
                return {
                  ...c,
                  messages: [...c.messages, aiMsg],
                  lastMessage: '📷 ' + caption,
                  lastMessageTime: aiMsg.timestamp,
                  unreadCount: (c.unreadCount || 0) + 1,
                  lastGeneratedImageMediaId: mediaId,
                  lastGeneratedImageContext: nextLastSceneContext,
                  pendingAtcReference: shouldClearPendingAtc ? undefined : c.pendingAtcReference,
                };
              }
              return c;
            }));

            playIncomingMessageSound();

            const isFocusingChat = !document.hidden && activeChatId === chat.id;
            if (settings.enableNotifications && !isFocusingChat) {
              if (document.hidden) {
                document.title = `(1) New Photo - ${chat.name}`;
              }
              showNotification(chat.name, {
                body: '📷 ' + caption,
                icon: chat.avatar,
                tag: chat.id,
                silentUpdate: false,
                data: buildNotificationPersonaData(chat, userRef.current, settingsRef.current)
              });
            }

            setChatStatus(chatId, 'online');
            schedulePersonaOffline(chatId);
            return;
          }
        }

        throw new Error('PHOTO_UNAVAILABLE');
      }

      // Display authentic active status
      if (!isVoiceNote) {
        setChatStatus(chatId, 'typing...');
      } else {
        setChatStatus(chatId, 'recording audio...' as any);
      }

      // Provider requests already have bounded timeouts; do not race slow TTS with a fake reply.
      const aiResult = aiGenerationPromise ? await aiGenerationPromise : null;

      // 1. Immediately disarm status watchdog since generation is complete
      if (personaStatusWatchdogTimersRef.current[chatId]) {
        clearTimeout(personaStatusWatchdogTimersRef.current[chatId]);
        delete personaStatusWatchdogTimersRef.current[chatId];
      }

      // 2. TURN GUARD: If watchdog already tripped and handled this turn, or turn was cancelled, discard late response!
      if (personaTurnTokensRef.current[chatId] !== turnToken || abortController.signal.aborted) {
        console.warn(`[Turn Guard] Response for ${chat.name} arrived after turn was cancelled/timed out. Discarding to prevent double reply.`);
        return;
      }

      let response = aiResult?.response || '';
      const ttsRes = aiResult?.ttsRes;

      if (!response || isRawErrorMessage(response)) {
        throw new Error('REPLY_UNAVAILABLE');
      }

      if (isVoiceNote) {
        if (ttsRes && ttsRes.ok && ttsRes.audioDataUrl) {
          const mediaId = `media-${Date.now()}`;
          try {
            await saveMedia(mediaId, ttsRes.audioDataUrl);
          } catch (err) {
            console.error("Failed to save voice note to IndexedDB", err);
          }

          const cleanedTranscript = cleanSpokenTranscript(response);

          // Simulated realistic delay for finishing voice note (1.0s - 1.8s)
          const recordingDelay = 1000 + Math.random() * 800;
          await new Promise(resolve => setTimeout(resolve, recordingDelay));

          if (personaTurnTokensRef.current[chatId] !== turnToken || abortController.signal.aborted) {
            console.warn(`[Turn Guard] Voice note for ${chat.name} arrived after turn was cancelled. Discarding.`);
            return;
          }

          const aiMsg: Message = {
            id: `${Date.now()}-vn`,
            text: cleanedTranscript,
            sender: 'other',
          responseToMessageId: updatedHistory.filter(message => message.sender === 'me').at(-1)?.id,
            senderName: chat.name,
            date: getDateKey(),
            timestamp: getFormattedTime(),
            timestampEpoch: Date.now(),
            status: 'delivered',
            attachment: {
              name: 'Voice Note',
              data: '',
              type: 'audio',
              mediaId
            },
            mediaId
          };

          commitReply(prev => prev.map(c => {
            if (c.id === chatId) {
              return {
                ...c,
                messages: [...c.messages, aiMsg],
                lastMessage: '🎤 Voice message',
                lastMessageTime: aiMsg.timestamp,
                unreadCount: (c.unreadCount || 0) + 1
              };
            }
            return c;
          }));

          playIncomingMessageSound();

          const isFocusingChat = !document.hidden && activeChatId === chat.id;
          if (settings.enableNotifications && !isFocusingChat) {
            if (document.hidden) {
              document.title = `(1) New Voice Message - ${chat.name}`;
            }
            showNotification(chat.name, {
              body: '🎤 Voice message',
              icon: chat.avatar,
              tag: chat.id,
              silentUpdate: false,
              data: buildNotificationPersonaData(chat, userRef.current, settingsRef.current)
            });
          }

          setChatStatus(chatId, 'online');
          schedulePersonaOffline(chatId);
          return;
        } else {
          console.warn("TTS generation failed, falling back to clean text response:", ttsRes?.error);
        }
      }

      const cleanedResponse = cleanSpokenTranscript(response);
      const chunks = splitMessage(cleanedResponse);

      for (let i = 0; i < chunks.length; i++) {
        if (personaTurnTokensRef.current[chatId] !== turnToken || abortController.signal.aborted) {
          return;
        }

        const chunk = chunks[i];

        setChatStatus(chatId, 'typing...');

        // Brief typing cue; network time already provides most of the wait.
        if (i > 0) {
          await new Promise(resolve => setTimeout(resolve, fragmentTypingDelay(chunk)));
        } else if (!isBackgroundReply) {
          const typingDuration = isFastOnlineChat
            ? Math.min(Math.max(chunk.length * 6, 100), 350)
            : 250 + Math.random() * 200;
          await new Promise(resolve => setTimeout(resolve, typingDuration));
        } else {
          // Snappy, realistic typing duration so user is never bored waiting
          const typingDuration = settings.enableTextStacking === false
            ? Math.min(Math.max(chunk.length * 10, 300), 800)
            : Math.min(Math.max(chunk.length * 16, 500), 1500);
          await new Promise(resolve => setTimeout(resolve, typingDuration));
        }

        if (personaTurnTokensRef.current[chatId] !== turnToken || abortController.signal.aborted) {
          return;
        }

        const aiMsg: Message = {
          id: `${Date.now()}-${i}`,
          text: chunk,
          sender: 'other',
          responseToMessageId: updatedHistory.filter(message => message.sender === 'me').at(-1)?.id,
          senderName: chat.name,
          date: getDateKey(),
          timestamp: getFormattedTime(),
          timestampEpoch: Date.now(),
          status: 'delivered'
        };

        commitReply(prev => prev.map(c => {
          if (c.id === chatId) {
            return {
              ...c,
              messages: [...c.messages, aiMsg],
              lastMessage: chunk,
              lastMessageTime: aiMsg.timestamp,
              unreadCount: (c.unreadCount || 0) + 1
            };
          }
          return c;
        }));

        const isFirstChunkOfTurn = (i === 0);
        if (isFirstChunkOfTurn) {
          playIncomingMessageSound();
        }

        const isFocusingChat = !document.hidden && activeChatId === chat.id;
        if (settings.enableNotifications && (!isFocusingChat || isBackgroundReply)) {
          if (document.hidden) {
            document.title = `(1) New Message - ${chat.name}`;
          }
          showNotification(chat.name, {
            body: notificationConversation('', chunks.slice(0, i + 1).join('\n\n')),
            icon: chat.avatar,
            tag: chat.id,
            silentUpdate: !isFirstChunkOfTurn,
            data: buildNotificationPersonaData(chat, userRef.current, settingsRef.current)
          });
        }

        // Brief online beat, followed by the next fragment's visible typing cue.
        if (i < chunks.length - 1) {
          if (!isBackgroundReply) {
            setChatStatus(chatId, 'online');
            const interDelay = 150 + Math.random() * 100;
            await new Promise(resolve => setTimeout(resolve, interDelay));
          } else {
            const interPause = 150 + Math.random() * 100;
            await new Promise(resolve => setTimeout(resolve, interPause));
          }
        }
      }

      setChatStatus(chatId, 'online');
      schedulePersonaOffline(chatId);
    } catch (error) {
      console.error("Error getting AI response for single chat:", error);
    } finally {
      clearTimeout(deadlineTimer);
      if (callRef.current && callRef.current.snapshot.status !== 'ended') { aiRespondingChatsRef.current.delete(chatId); return; }
      if (ownController && personaAbortControllersRef.current[chatId] && personaAbortControllersRef.current[chatId] !== ownController) return;
      if (replied) {
        await completeQueuedTurn(chatId, turnIds);
        void triggerSessionMemoryUpdate(chatId, { completedTurnToday: true });
      }
      else if (timedOut) await releasePendingDeliveryLease(chatId, turnIds);
      else await failQueuedTurn(chat, turnIds);
      clearChatActiveStatus(chatId);
      aiRespondingChatsRef.current.delete(chatId);
      schedulePersonaOffline(chatId);
      delete personaAbortControllersRef.current[chatId];
    }
  };

  const handleGroupResponse = async (
    group: Chat, 
    updatedHistory: Message[], 
    memoryContext?: string,
    isBackgroundReply = false
  ) => {
    const settings = settingsRef.current;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
    if (!group.memberIds?.length) return;
    cancelPersonaOfflineTimer(group.id);
    aiRespondingChatsRef.current.add(group.id);
    const hasPendingGroupAudio = updatedHistory.slice(-6).some(
      m => m.sender === 'me' && !m.audioTranscript && (m.attachment?.type === 'audio' || Boolean(m.voiceAttachment) || Boolean(m.voiceMediaId))
    );
    const attempt = await beginPendingAttempt(group.id, updatedHistory, settings.enableTextStacking !== false, hasPendingGroupAudio ? 180000 : 60000);
    const deadline = attempt?.deadline;
    const turnIds = attempt?.messageIds || [];
    if (attempt) updatedHistory = deliveryHistory(updatedHistory, turnIds);
    let replied = false;
    let timedOut = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const commitReply = (update: (previous: Chat[]) => Chat[]) => { if (timedOut) return; replied = true; clearTimeout(deadlineTimer); commitChatUpdate(update); };
    const memberIds = [...(group.memberIds || [])];
    if (memberIds.length === 0) return;
    recordChatActivity(group.id);
    aiRespondingChatsRef.current.add(group.id);
    await waitForActiveMemorySync(group.id);
    const activeGroupSnapshot = chatsRef.current.find(c => c.id === group.id) || group;

    const isGroupOnline = isPersonaPresent(chatsRef.current.find(c => c.id === group.id)?.status);
    const isFastOnlineGroup = isGroupOnline;

    if (!isBackgroundReply) {
      if (isFastOnlineGroup) {
        markUserMessagesRead(group.id, turnIds);
      } else {
        // 1. Natural delivery delay if any messages are still 'sent'
        const hasUnreadSent = chatsRef.current.find(c => c.id === group.id)?.messages.some(m => m.sender === 'me' && m.status === 'sent');
        if (hasUnreadSent) {
          const deliveryWait = 250 + Math.random() * 200;
          await new Promise(resolve => setTimeout(resolve, deliveryWait));
        }
        markUserMessagesDelivered(group.id, turnIds);
        setChatStatus(group.id, 'online');
        // 2. Initial "Seen" Delay for the whole group (simulating someone opening the group)
        const initialSeenDelay = 250 + Math.random() * 200;
        await new Promise(resolve => setTimeout(resolve, initialSeenDelay));
        markUserMessagesRead(group.id, turnIds);
      }
    } else {
      markUserMessagesDelivered(group.id, turnIds);
      markUserMessagesRead(group.id, turnIds);
      await new Promise(resolve => setTimeout(resolve, 400));
    }

    let responseSequence = [...memberIds].sort(() => Math.random() - 0.5);

    if (Math.random() < 0.2) {
      const extraResponderId = memberIds[Math.floor(Math.random() * memberIds.length)];
      const insertIdx = Math.floor(Math.random() * (responseSequence.length + 1));
      responseSequence.splice(insertIdx, 0, extraResponderId);
    }

    let currentHistory = [...updatedHistory];

    for (let i = 0; i < responseSequence.length; i++) {
      if (callRef.current && callRef.current.snapshot.status !== 'ended') break;
      if (deadline !== undefined && Date.now() >= deadline) break;
      const responderId = responseSequence[i];
      const persona = chats.find(c => c.id === responderId);
      if (!persona) continue;

      try {
        if (!isBackgroundReply && !isFastOnlineGroup) {
          // 2. Persona-specific thinking/readiness delay
          const delay = 250 + Math.random() * 200;
          await new Promise(resolve => setTimeout(resolve, delay));
        } else if (isBackgroundReply) {
          const groupDelay = settings.enableTextStacking === false
            ? 300 + Math.random() * 300
            : 800 + Math.random() * 500;
          await new Promise(resolve => setTimeout(resolve, groupDelay));
        }

        setChatStatus(group.id, 'typing...');

        // Hydrate group history with media data from IndexedDB
        const hydratedGroupHistory = await prepareHydratedHistory(currentHistory, group.name);

        const lastUserMsg = [...currentHistory].reverse().find(m => m.sender === 'me');
        const userSentVoiceNote = lastUserMsg?.attachment?.type === 'audio' || !!lastUserMsg?.voiceAttachment || !!lastUserMsg?.voiceMediaId;
        const isVoiceNote = shouldReplyWithVoiceNote(persona.voiceSettings, userSentVoiceNote);

        if (personaAbortControllersRef.current[group.id]) {
          personaAbortControllersRef.current[group.id].abort();
        }
        const abortController = new AbortController();
        personaAbortControllersRef.current[group.id] = abortController;
        if (deadline !== undefined && !replied) deadlineTimer = setTimeout(() => {
          if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
          timedOut = true; abortController.abort();
        }, Math.max(0, deadline - Date.now()));

        const turnToken = Date.now();
        personaTurnTokensRef.current[group.id] = turnToken;

        await prepareLatestUserAudioInHistory(hydratedGroupHistory, group.id, settings, abortController.signal);

        let responseText = await executeGeminiTurnWithAudioRecovery(
          group.id,
          hydratedGroupHistory,
          settings,
          abortController.signal,
          () => getGeminiResponse(
            { ...persona },
            hydratedGroupHistory,
            settings.shareUserInfo ? user : undefined,
            {
              groupName: group.name,
              otherMembers: group.memberIds?.filter(id => id !== responderId).map(id => chats.find(c => c.id === id)?.name || '') || []
            },
            settings,
            combinePersonaContexts(memoryContext, buildPermaMemoryContext(activeGroupSnapshot), buildPermaMemoryContext(persona), buildSessionMemoryContext(activeGroupSnapshot), buildLiveActivityContext(activeGroupSnapshot), buildScheduleContext(persona)),
            isVoiceNote,
            persona.voiceSettings,
            abortController.signal,
            true
          )
        );

        if (personaStatusWatchdogTimersRef.current[group.id]) {
          clearTimeout(personaStatusWatchdogTimersRef.current[group.id]);
          delete personaStatusWatchdogTimersRef.current[group.id];
        }

        if (personaTurnTokensRef.current[group.id] !== turnToken || abortController.signal.aborted) {
          console.warn(`[Turn Guard] Group response for ${persona.name} arrived after turn was cancelled/timed out. Discarding.`);
          continue;
        }

        if (!responseText || isRawErrorMessage(responseText)) {
          throw new Error('REPLY_UNAVAILABLE');
        }

        if (isVoiceNote) {
          setChatStatus(group.id, 'recording audio...' as any);
          const voiceToUse = persona.voiceSettings?.voiceName || getPersonaDefaultVoice(persona);
          const ttsRes = await generateGeminiVoiceNote(
            responseText,
            voiceToUse,
            settings,
            {
              name: persona.name,
              speechStyle: persona.speechStyle,
              language: persona.language,
              role: persona.role
            },
            persona.voiceSettings,
            abortController.signal
          );

          if (ttsRes.ok && ttsRes.audioDataUrl) {
            const mediaId = `media-${Date.now()}`;
            try {
              await saveMedia(mediaId, ttsRes.audioDataUrl);
            } catch (err) {
              console.error("Failed to save group voice note to IndexedDB", err);
            }

            const cleanedTranscript = cleanSpokenTranscript(responseText);
            const recordingDelay = Math.min(Math.max(cleanedTranscript.length * 25, 2000), 5000);
            await new Promise(resolve => setTimeout(resolve, recordingDelay));

            if (personaTurnTokensRef.current[group.id] !== turnToken || abortController.signal.aborted) {
              console.warn(`[Turn Guard] Group voice note for ${persona.name} arrived after turn was cancelled. Discarding.`);
              continue;
            }

            const aiMsg: Message = {
              id: `${Date.now()}-${i}-vn`,
              text: cleanedTranscript,
              sender: 'other',
          responseToMessageId: updatedHistory.filter(message => message.sender === 'me').at(-1)?.id,
              senderName: persona.name,
              senderId: persona.id,
              date: getDateKey(),
              timestamp: getFormattedTime(),
              timestampEpoch: Date.now(),
              status: 'delivered',
              attachment: {
                name: 'Voice Note',
                data: '',
                type: 'audio',
                mediaId
              },
              mediaId
            };

            currentHistory.push(aiMsg);

            commitReply(prev => prev.map(c => {
              if (c.id === group.id) {
                return {
                  ...c,
                  messages: [...c.messages, aiMsg],
                  lastMessage: `${persona.name}: 🎤 Voice message`,
                  lastMessageTime: aiMsg.timestamp,
                  unreadCount: (c.unreadCount || 0) + 1
                };
              }
              return c;
            }));

            playIncomingMessageSound();
            continue;
          } else {
            console.warn("Group persona TTS generation failed, falling back to clean text:", ttsRes.error);
          }
        }

        const cleanedResponse = cleanSpokenTranscript(responseText);
        const chunks = splitMessage(cleanedResponse);

        for (let j = 0; j < chunks.length; j++) {
          if (personaTurnTokensRef.current[group.id] !== turnToken || abortController.signal.aborted) {
            break;
          }

          const chunk = chunks[j];

          setChatStatus(group.id, 'typing...');
          if (j > 0) {
            await new Promise(resolve => setTimeout(resolve, fragmentTypingDelay(chunk)));
          } else if (!isBackgroundReply) {
            const typingDuration = isFastOnlineGroup
              ? Math.min(Math.max(chunk.length * 6, 100), 350)
              : 250 + Math.random() * 200;
            await new Promise(resolve => setTimeout(resolve, typingDuration));
          } else {
            const typingDuration = settings.enableTextStacking === false
              ? Math.min(Math.max(chunk.length * 10, 300), 800)
              : Math.min(Math.max(chunk.length * 16, 500), 1500);
            await new Promise(resolve => setTimeout(resolve, typingDuration));
          }

          if (personaTurnTokensRef.current[group.id] !== turnToken || abortController.signal.aborted) {
            break;
          }

          const aiMsg: Message = {
            id: `${Date.now()}-${i}-${j}`,
            text: chunk,
            sender: 'other',
          responseToMessageId: updatedHistory.filter(message => message.sender === 'me').at(-1)?.id,
            senderName: persona.name,
            senderId: persona.id,
            date: getDateKey(),
            timestamp: getFormattedTime(),
            timestampEpoch: Date.now(),
            status: 'delivered'
          };

          currentHistory.push(aiMsg);

          commitReply(prev => prev.map(c => {
            if (c.id === group.id) {
              return {
                ...c,
                messages: [...c.messages, aiMsg],
                lastMessage: `${persona.name}: ${chunk}`,
                lastMessageTime: aiMsg.timestamp,
                unreadCount: (c.unreadCount || 0) + 1
              };
            }
            return c;
          }));

          const isFirstChunkOfTurn = (j === 0);
          if (isFirstChunkOfTurn) {
            playIncomingMessageSound();
          }

          const isFocusingChat = !document.hidden && activeChatId === group.id;
          if (settings.enableNotifications && (!isFocusingChat || isBackgroundReply)) {
            const personaLabel = chats.find(c => c.id === responderId)?.name || 'Group Member';
            const personaAvatar = chats.find(c => c.id === responderId)?.avatar || group.avatar;
            if (document.hidden) {
              document.title = `(1) New Message - ${group.name}`;
            }
            showNotification(`${group.name} - ${personaLabel}`, {
              body: notificationConversation('', chunks.slice(0, j + 1).join('\n\n')),
              icon: personaAvatar,
              tag: group.id,
              silentUpdate: !isFirstChunkOfTurn,
              data: { ...buildNotificationPersonaData(group, userRef.current, settingsRef.current), language: chats.find(contact => contact.id === responderId)?.language, languagePersonaId: responderId }
            });
          }

          if (j < chunks.length - 1) {
            if (!isBackgroundReply) {
              setChatStatus(group.id, 'online');
              const interDelay = 150 + Math.random() * 100;
              await new Promise(resolve => setTimeout(resolve, interDelay));
            } else {
              const interPause = 150 + Math.random() * 100;
              await new Promise(resolve => setTimeout(resolve, interPause));
            }
          }
        }

        setChatStatus(group.id, 'online');
        schedulePersonaOffline(group.id);
      } catch (error) {
        console.error(`Error getting AI response for group member ${responderId}:`, error);
      } finally {
        clearTimeout(deadlineTimer);
        clearChatActiveStatus(group.id);
        delete personaAbortControllersRef.current[group.id];
      }
    }
    
    if (replied) {
      await completeQueuedTurn(group.id, turnIds);
      void triggerSessionMemoryUpdate(group.id, { completedTurnToday: true });
    }
    else if (timedOut) await releasePendingDeliveryLease(group.id, turnIds);
    else if (!(callRef.current && callRef.current.snapshot.status !== 'ended')) await failQueuedTurn(group, turnIds);
    clearChatActiveStatus(group.id);
    aiRespondingChatsRef.current.delete(group.id);
    schedulePersonaOffline(group.id);
  };

  const handleChatSelect = (id: string) => {
    activeNotificationSoundChatsRef.current.delete(id);
    setActiveChatId(id);
    setChats(prev => prev.map(c => c.id === id ? { ...c, unreadCount: 0 } : c));
    setShowProfilePanel(false);
    setShowNewChatPanel(false);
    setShowNewGroupPanel(false);
    setShowSettingsPopover(false);
    setShowUpdates(false);
    setDiaryStudio(null);
    setShowUserProfilePanel(false);
    setShowCalendarWidget(false);
    setChatSearchTerm('');
    setReplyingTo(null);
    setActiveView('chat');
    if (isMobile) {
      window.history.pushState({ view: 'chat' }, '');
    }
    window.setTimeout(() => { void triggerSessionMemoryUpdate(id, { completedTurnToday: false }); }, 150);
  };

  handleChatSelectRef.current = handleChatSelect;

  useEffect(() => {
    handleChatSelectRef.current = handleChatSelect;
    handleNotificationChatSelectGlobal = (id: string) => {
      handleChatSelect(id);
    };
    return () => {
      handleNotificationChatSelectGlobal = null;
    };
  }, []);

  // Sync background notification shade exchanges from IndexedDB into React chats state
  const reconcileBackgroundExchanges = React.useCallback(async () => {
    try {
      const exchanges = await getBackgroundExchanges();
      if (!exchanges || exchanges.length === 0) return;
      const pending = await getPendingMessages();

      const previous = chatsRef.current;
      let reconciled = previous;
      const saved = commitChatUpdate(prev => {
        let hasChanges = false;
        const updated = prev.map(chat => {
          const matchingExchanges = exchanges.filter(e =>
            e.chatId === chat.id &&
            (!e.userMessage?.id || !deletedMessageIdsRef.current.has(e.userMessage.id)) &&
            (e.userMessage?.status !== 'failed' || pending.some(item => item.id === e.userMessage?.id && item.message.status === 'failed'))
          );
          if (matchingExchanges.length === 0) return chat;

          const hasMarkAsRead = matchingExchanges.some(e => e.type === 'MARK_AS_READ');
          const existingIds = new Set(chat.messages.map(m => m.id));
          const newMessages: Message[] = [];

          for (const ex of matchingExchanges) {
            if (ex.userMessage && !existingIds.has(ex.userMessage.id)) {
              newMessages.push(ex.userMessage);
              existingIds.add(ex.userMessage.id);
            }
            if (ex.personaReplies) {
              for (const reply of ex.personaReplies) {
                if (!existingIds.has(reply.id)) {
                  newMessages.push(reply);
                  existingIds.add(reply.id);
                }
              }
            }
          }

          if (newMessages.length > 0 || hasMarkAsRead || matchingExchanges.some(ex => ex.userMessage?.status === 'failed' || ex.personaReplies?.length && chat.messages.some(m => m.id === ex.userMessage?.id && (m.status === 'pending' || m.status === 'failed')))) {
            hasChanges = true;
            const allMessages = [...chat.messages, ...newMessages].map(m => {
              const exchange = matchingExchanges.find(ex => ex.userMessage?.id === m.id);
              if (m.sender !== 'me' || !exchange) return m;
              return exchange.personaReplies?.length ? { ...m, status: 'sent' as MessageStatus }
                : exchange.userMessage?.status === 'failed' ? { ...m, status: 'failed' as MessageStatus, deliveryGroupId: exchange.userMessage.deliveryGroupId } : m;
            });
            const updatedMessages = hasMarkAsRead
              ? allMessages.map(m => m.status !== 'read' && !(m.sender === 'me' && (m.status === 'pending' || m.status === 'failed')) ? { ...m, status: 'read' as MessageStatus } : m)
              : allMessages;
            const lastMsg = updatedMessages[updatedMessages.length - 1];
            return {
              ...chat,
              unreadCount: hasMarkAsRead ? 0 : chat.unreadCount,
              lastMessage: lastMsg?.text || chat.lastMessage,
              lastMessageTime: lastMsg?.timestamp || chat.lastMessageTime,
              messages: updatedMessages
            };
          }
          return chat;
        });

        reconciled = hasChanges ? updated : prev;
        return reconciled;
      });

      if (saved) await clearBackgroundExchanges(exchanges.map(exchange => exchange.id));
    } catch (err) {
      console.warn('Reconcile background exchanges failed:', err);
    }
  }, []);

  // Flush queued messages when coming back online
  const offlineQueueFlushingRef = React.useRef(false);
  const flushOfflineQueue = React.useCallback(async () => {
    const currentSettings = settingsRef.current;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
    if ((currentSettings.aiProvider || 'vertex') === 'vertex' && !currentSettings.isVertexUnlocked) return;
    if (offlineQueueFlushingRef.current) return;
    offlineQueueFlushingRef.current = true;
    try {
      const pendingItems = (await getPendingMessages())
        .filter(item => !deletedMessageIdsRef.current.has(item.id))
        .sort((a, b) => a.queuedAt - b.queuedAt);
      if (!pendingItems || pendingItems.length === 0) return;

      for (const chatId of new Set(pendingItems.map(item => item.chatId))) {
        if (aiRespondingChatsRef.current.has(chatId) || aiResponseTimeoutsRef.current[chatId]) continue;
        if (callRef.current?.chat.id === chatId && callRef.current.snapshot.status !== 'ended') continue;
        const targetChat = chatsRef.current.find(c => c.id === chatId);
        if (!targetChat) continue;
        const receipts = new Set(targetChat.messages.filter(message => message.sender === 'other').map(message => message.responseToMessageId));
        const answeredIds = new Set(pendingItems.filter(item => item.chatId === chatId && (receipts.has(item.id) || (item.message.deliveryGroupId && receipts.has(item.message.deliveryGroupId)))).map(item => item.id));
        if (answeredIds.size) await completeQueuedTurn(chatId, [...answeredIds]);
        const items = pendingDeliveryTurn(pendingItems.filter(item => item.chatId === chatId && !answeredIds.has(item.id)), currentSettings.enableTextStacking !== false);
        // The outbox is authoritative if suspension interrupted the UI status save.
        const failedItems = pendingItems.filter(item => item.chatId === chatId && item.message.status === 'failed' && !answeredIds.has(item.id));
        if (failedItems.some(item => targetChat.messages.find(message => message.id === item.id)?.status !== 'failed')) {
          commitChatUpdate(previous => previous.map(chat => chat.id !== chatId ? chat : { ...chat, messages: [
            ...chat.messages.map(message => {
              const failed = failedItems.find(item => item.id === message.id);
              return failed ? { ...message, status: 'failed' as MessageStatus, deliveryGroupId: failed.message.deliveryGroupId } : message;
            }),
            ...failedItems.filter(item => !chat.messages.some(message => message.id === item.id)).map(item => item.message)
          ] }));
        }
        if (!items.length) continue;
        if (items.some(item => (item.leaseUntil || 0) > Date.now())) continue;
        const queueAudioTtl = items.some(item =>
          !item.message.audioTranscript && (item.message.attachment?.type === 'audio' || Boolean(item.message.voiceAttachment) || Boolean(item.message.voiceMediaId))
        ) ? 180000 : 60000;
        if (items.some(item => retryExpired(item, Date.now(), queueAudioTtl))) {
          await failQueuedTurn(targetChat, items.map(item => item.id));
          continue;
        }
        if (!navigator.onLine || items.some(item => (item.nextAttemptAt || 0) > Date.now())) continue;
        const ids = new Set(targetChat.messages.map(m => m.id));
        const messages = [...targetChat.messages, ...items.filter(item => !ids.has(item.id)).map(item => item.message)];
        if (messages.length !== targetChat.messages.length) commitChatUpdate(previous => previous.map(chat => chat.id === chatId ? { ...chat, messages } : chat));
        const updatedMessages = deliveryHistory(messages, items.map(item => item.id));
        const last = items[items.length - 1].message;
        const hintContext = buildRetryHintContext(pendingRetryHintsRef.current[chatId]);
        delete pendingRetryHintsRef.current[chatId];
        const combinedContexts = combinePersonaContexts(buildMemoryRecallContext(targetChat, last.text), buildPermaMemoryContext(targetChat), buildSessionMemoryContext(targetChat), buildLiveActivityContext(targetChat), buildScheduleContext(targetChat), getTimeGapAndFrequencyContext(updatedMessages, false, settingsRef.current, targetChat.timeAwarenessEnabled !== false), hintContext);
        if (targetChat.isGroup) await handleGroupResponse(targetChat, updatedMessages, combinedContexts, true);
        else await handleSingleResponse(targetChat, updatedMessages, combinedContexts, last.isImageRequest, last.text, true);
      }
    } catch (e) {
      console.warn('Flush offline queue failed:', e);
    } finally {
      offlineQueueFlushingRef.current = false;
    }
  }, [settings]);

  const retryingMessagesRef = React.useRef(new Set<string>());
  const pendingRetryHintsRef = React.useRef<Record<string, string | undefined>>({});
  const handleRetryMessage = async (chatId: string, messageId: string) => {
    const chat = chatsRef.current.find(chat => chat.id === chatId);
    const message = chat?.messages.find(message => message.id === messageId);
    if (!chat || message?.status !== 'failed' || retryingMessagesRef.current.has(chatId) || aiRespondingChatsRef.current.has(chatId) || (callRef.current && callRef.current.snapshot.status !== 'ended')) return;
    retryingMessagesRef.current.add(chatId);
    recordChatActivity(chatId);
    try {
      const messages = chat.messages.filter(item => item.sender === 'me' && item.status === 'failed' && !item.isDeleted && (message.deliveryGroupId ? item.deliveryGroupId === message.deliveryGroupId : item.id === messageId));
      const pending = await getPendingMessages();
      if (pending.some(item => messages.some(message => message.id === item.id) && (item.leaseUntil || 0) > Date.now())) return;
      // Older failed records may predate the durable outbox; preserve their original IDs/media.
      for (const item of messages) if (!pending.some(queued => queued.id === item.id)) await enqueuePendingMessage(chatId, item);
      const ids = messages.map(message => message.id);
      await setPendingDeliveryStatus(chatId, ids, 'pending');
      commitChatUpdate(previous => previous.map(current => current.id !== chatId ? current : { ...current, messages: current.messages.map(item => ids.includes(item.id) ? { ...item, status: 'pending' as MessageStatus } : item) }));
      if (navigator.onLine) void flushOfflineQueue();
    } catch (error) { console.error('Could not retry message:', error); }
    finally { retryingMessagesRef.current.delete(chatId); }
  };

  const handleRetryRecentTurn = async (
    chatId: string,
    selectedIds: string[],
    options?: { editedText?: string; hint?: string }
  ): Promise<{ ok: boolean; error?: string }> => {
    const chat = chatsRef.current.find(c => c.id === chatId);
    if (!chat) return { ok: false, error: 'Chat not found.' };
    if (callRef.current && callRef.current.snapshot.status !== 'ended') {
      return { ok: false, error: 'End the active call before retrying messages.' };
    }
    if (retryingMessagesRef.current.has(chatId) || aiRespondingChatsRef.current.has(chatId)) {
      return { ok: false, error: 'Please wait for the current reply to finish.' };
    }

    const resolution = resolveRetrySelection(chat.messages, selectedIds);
    if (!resolution.eligible || !resolution.mode) {
      return { ok: false, error: 'Only failed messages or the latest exchange can be retried.' };
    }

    const currentSettings = settingsRef.current;
    const isOnlineNow = typeof navigator !== 'undefined' ? navigator.onLine : true;

    if (resolution.mode !== 'failed-user') {
      if (!isOnlineNow) {
        return { ok: false, error: 'You are offline. Reconnect before regenerating this turn.' };
      }
      if ((currentSettings.aiProvider || 'vertex') === 'vertex' && !currentSettings.isVertexUnlocked) {
        return { ok: false, error: 'Unlock Built-in Cloud in Settings before retrying.' };
      }
      if (currentSettings.aiProvider === 'studio' && !currentSettings.apiKey) {
        return { ok: false, error: 'Add your Gemini API key in Settings before retrying.' };
      }
    }

    retryingMessagesRef.current.add(chatId);
    recordChatActivity(chatId);
    try {
      const pending = await getPendingMessages();
      const targetIds = new Set(resolution.targetUserMessages.map(m => m.id));
      if (pending.some(item => targetIds.has(item.id) && (item.leaseUntil || 0) > Date.now())) {
        return { ok: false, error: 'A background reply is already running for this message.' };
      }

      if (aiResponseTimeoutsRef.current[chatId]) {
        clearTimeout(aiResponseTimeoutsRef.current[chatId]);
        delete aiResponseTimeoutsRef.current[chatId];
      }
      if (personaDeliveryTimersRef.current[chatId]) {
        clearTimeout(personaDeliveryTimersRef.current[chatId]);
        delete personaDeliveryTimersRef.current[chatId];
      }
      if (leftOnReadTimeoutsRef.current[chatId]) {
        clearTimeout(leftOnReadTimeoutsRef.current[chatId]);
        delete leftOnReadTimeoutsRef.current[chatId];
      }
      recordChatActivity(chatId);
      cancelPersonaOfflineTimer(chatId);

      // Clean up replaced AI media & outbox entries
      if (resolution.aiMessageIdsToRemove.length > 0) {
        for (const id of resolution.aiMessageIdsToRemove) {
          const msg = chat.messages.find(m => m.id === id);
          const mediaId = msg?.mediaId || msg?.attachment?.mediaId;
          if (mediaId) await deleteMedia(mediaId).catch(() => {});
          const voiceMediaId = msg?.voiceMediaId || msg?.voiceAttachment?.mediaId;
          if (voiceMediaId) await deleteMedia(voiceMediaId).catch(() => {});
        }
        await removeOfflineMessages(chatId, resolution.aiMessageIdsToRemove);
      }

      const editTarget = resolution.editableMessage;
      const hasEditedText = options?.editedText !== undefined && editTarget;
      const rawEdited = hasEditedText ? options!.editedText! : undefined;

      const transformEditedMessage = (msg: Message): Message => {
        if (!editTarget || msg.id !== editTarget.id || rawEdited === undefined) return msg;
        const parsedFlags = parseImageCommandFlags(rawEdited, msg.isEvent);
        const attachedId = msg.atcMediaId || msg.mediaId || msg.attachment?.mediaId;
        const attachedUrl = msg.image || (msg.attachment?.type === 'image' ? msg.attachment.data : undefined) || undefined;
        const hasAtcPayload = Boolean(!msg.isEvent && parsedFlags.hasAtcTag && (attachedId || attachedUrl));
        const displayText = parsedFlags.cleanedText || (
          parsedFlags.isImageRequest
            ? 'Send a photo'
            : hasAtcPayload
              ? 'Reference photo'
              : parsedFlags.isMemoryRecall
                ? 'Do you remember?'
                : rawEdited
        );
        return {
          ...msg,
          text: displayText,
          isImageRequest: parsedFlags.isImageRequest,
          isMemoryRecall: parsedFlags.isMemoryRecall,
          isAtcReference: hasAtcPayload || undefined,
          atcMediaId: hasAtcPayload ? (attachedId || undefined) : undefined,
          hasMeReference: (!msg.isEvent && parsedFlags.hasMeTag) || undefined,
        };
      };

      const removeAiSet = new Set(resolution.aiMessageIdsToRemove);
      const nextStatus: MessageStatus = resolution.mode === 'failed-user'
        ? (isOnlineNow ? 'pending' : 'failed')
        : (isPersonaPresent(chat.status) ? 'read' : 'sent');

      let updatedMessagesSnapshot: Message[] = [];
      commitChatUpdate(previous => previous.map(current => {
        if (current.id !== chatId) return current;
        const filtered = current.messages
          .filter(m => !removeAiSet.has(m.id))
          .map(m => {
            const edited = transformEditedMessage(m);
            return targetIds.has(edited.id) ? { ...edited, status: nextStatus } : edited;
          });
        updatedMessagesSnapshot = filtered;
        const lastMsg = filtered[filtered.length - 1];
        const remainingPrevPhoto = findLatestGeneratedPhotoMessage(filtered);
        const updatedAtcInTurn = filtered.filter(m => targetIds.has(m.id) && m.isAtcReference).at(-1);
        const updatedAtcUrl = updatedAtcInTurn?.image || (updatedAtcInTurn?.attachment?.type === 'image' ? updatedAtcInTurn.attachment.data : undefined) || undefined;
        const restoredAtc = updatedAtcInTurn
          ? {
              mediaId: updatedAtcInTurn.atcMediaId || updatedAtcInTurn.mediaId || updatedAtcInTurn.attachment?.mediaId,
              url: updatedAtcUrl,
              mimeType: (updatedAtcUrl && resolveImageMimeAndBase64(updatedAtcUrl)?.mimeType) || 'image/jpeg',
              caption: updatedAtcInTurn.text !== 'Reference photo' && updatedAtcInTurn.text !== 'Send a photo' ? updatedAtcInTurn.text : undefined,
              messageId: updatedAtcInTurn.id,
              createdAt: new Date().toISOString()
            }
          : (current.pendingAtcReference || (resolution.aiMessageIdsToRemove.length > 0 ? findPendingAtcInHistory(filtered) : undefined));
        return {
          ...current,
          messages: filtered,
          lastMessage: lastMsg ? (lastMsg.text || current.lastMessage) : '',
          lastMessageTime: lastMsg ? (lastMsg.timestamp || current.lastMessageTime) : '',
          lastGeneratedImageMediaId: remainingPrevPhoto?.mediaId || remainingPrevPhoto?.attachment?.mediaId,
          lastGeneratedImageContext: remainingPrevPhoto ? current.lastGeneratedImageContext : undefined,
          pendingAtcReference: restoredAtc,
        };
      }));

      const updatedTargetMessages = updatedMessagesSnapshot.filter(m => targetIds.has(m.id));
      const hintStr = options?.hint?.trim();
      if (hintStr) pendingRetryHintsRef.current[chatId] = hintStr;
      else delete pendingRetryHintsRef.current[chatId];

      if (resolution.mode === 'failed-user') {
        await requeueTurnForRetry(chatId, updatedTargetMessages);
        if (!isOnlineNow) {
          return { ok: true };
        }
        void flushOfflineQueue();
        return { ok: true };
      }

      await requeueTurnForRetry(chatId, updatedTargetMessages);
      const freshChat = chatsRef.current.find(c => c.id === chatId);
      if (!freshChat) return { ok: false, error: 'Chat not found.' };

      const combinedText = updatedTargetMessages.map(m => m.text).filter(Boolean).join(' ');
      const hasImgReq = updatedTargetMessages.some(m => m.isImageRequest);
      const hintContext = buildRetryHintContext(pendingRetryHintsRef.current[chatId]);
      delete pendingRetryHintsRef.current[chatId];

      const combinedContexts = combinePersonaContexts(
        buildMemoryRecallContext(freshChat, combinedText),
        buildPermaMemoryContext(freshChat),
        buildSessionMemoryContext(freshChat),
        buildLiveActivityContext(freshChat),
        buildScheduleContext(freshChat),
        getTimeGapAndFrequencyContext(updatedMessagesSnapshot, false, currentSettings, freshChat.timeAwarenessEnabled !== false),
        hintContext
      );

      if (freshChat.isGroup) {
        void handleGroupResponse(freshChat, updatedMessagesSnapshot, combinedContexts);
      } else {
        void handleSingleResponse(freshChat, updatedMessagesSnapshot, combinedContexts, hasImgReq, combinedText);
      }
      return { ok: true };
    } catch (error: any) {
      console.error('Could not retry recent turn:', error);
      return { ok: false, error: error?.message || 'Failed to retry message.' };
    } finally {
      retryingMessagesRef.current.delete(chatId);
    }
  };

  useEffect(() => {
    if (navigator.onLine) flushOfflineQueue();
  }, [settings.isVertexUnlocked, settings.aiProvider, flushOfflineQueue]);

  // Online / Offline & Background Reconciliation Lifecycle
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      flushOfflineQueue();
      reconcileBackgroundExchanges();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    const retryTimer = window.setInterval(() => {
      reconcileExpiredOnlinePresences(false);
      void flushOfflineQueue();
    }, 5000);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial background reconciliation on mount
    reconcileBackgroundExchanges();
    reconcileExpiredOnlinePresences(true);

    // Reconcile whenever window becomes visible or focused
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        reconcileExpiredOnlinePresences(true);
        reconcileBackgroundExchanges();
        if (navigator.onLine) {
          flushOfflineQueue();
        }
      }
    };
    const handleFocus = () => {
      reconcileExpiredOnlinePresences(true);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(retryTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [flushOfflineQueue, reconcileBackgroundExchanges]);

  const handleBack = () => {
    // Use history back only when history is synced to the chat view and no overlay owns the top slot.
    if (!hasActiveBackHandlers() && window.history.state?.view === 'chat' && !closingPanelHistoryRef.current) {
      window.history.back();
    } else {
      setActiveView('list');
    }
  };

  const handleCreateGroup = (data: { name: string; avatar: string; memberIds: string[] }) => {
    const newGroup: Chat = {
      id: `group-${Date.now()}`,
      name: data.name,
      avatar: data.avatar,
      memberIds: data.memberIds,
      isGroup: true,
      lastMessage: 'Group created',
      lastMessageTime: getFormattedTime(),
      messages: [{
        id: 'init',
        text: `Welcome to ${data.name}! Members: ${data.memberIds.map(id => chatsRef.current.find(c => c.id === id)?.name || id).join(', ')}`,
        sender: 'other',
        senderName: 'System',
        date: getDateKey(),
        timestamp: '--',
        timestampEpoch: Date.now()
      }]
    };
    setChats(prev => [newGroup, ...prev]);
    setActiveChatId(newGroup.id);
    setShowNewGroupPanel(false);
  };

  const handleCreatePersona = (personaData: any) => {
    const newPersona: Chat = {
      ...personaData,
      id: Date.now().toString(),
      lastMessage: '',
      lastMessageTime: '',
      messages: [],
      status: 'offline',
    };
    setChats(prev => [newPersona, ...prev]);
    setActiveChatId(newPersona.id);
    setShowNewChatPanel(false);
  };

  const handleImportPersona = (personaData: any, roomPhotos?: Record<string, string>) => {
    const newId = Date.now().toString();
    const restoredHomeLife: HomeLifeConfig | undefined = personaData.homeLife
      ? {
          ...personaData.homeLife,
          rooms: (personaData.homeLife.rooms || []).map((room: any) => {
            const restoredDataUrl = roomPhotos?.[room.id];
            if (restoredDataUrl) {
              const newMediaId = getHomeRoomPhotoMediaId(newId, room.id);
              void saveMedia(newMediaId, restoredDataUrl).catch(() => {});
              return { ...room, photoMediaId: newMediaId };
            }
            return { ...room, photoMediaId: undefined };
          }),
        }
      : undefined;

    const newPersona: Chat = {
      name: personaData.name,
      avatar: personaData.avatar || `https://picsum.photos/seed/${Math.random()}/200`,
      about: personaData.about || 'Hey there! I am using WhatsApp.',
      role: personaData.role || '',
      speechStyle: personaData.speechStyle || '',
      language: personaData.language || '',
      systemInstruction: personaData.systemInstruction || '',
      voiceSettings: personaData.voiceSettings,
      schedule: personaData.schedule,
      automation: personaData.automation,
      humaneSettings: personaData.humaneSettings,
      memoryBubbles: Array.isArray(personaData.memoryBubbles) ? personaData.memoryBubbles : [],
      diaryNotebookMeta: personaData.diaryNotebookMeta,
      sessionMemory: personaData.sessionMemory,
      permaMemories: Array.isArray(personaData.permaMemories) ? personaData.permaMemories : [],
      dismissedPermaKeys: Array.isArray(personaData.dismissedPermaKeys) ? personaData.dismissedPermaKeys : [],
      lastPassiveSyncAt: personaData.lastPassiveSyncAt,
      homeLife: restoredHomeLife,
      wardrobePresets: Array.isArray(personaData.wardrobePresets) ? personaData.wardrobePresets : undefined,
      memoryEnabled: personaData.memoryEnabled ?? true,
      timeAwarenessEnabled: personaData.timeAwarenessEnabled !== false,
      imageModel: personaData.imageModel,
      voiceModel: personaData.voiceModel,
      id: newId,
      lastMessage: '',
      lastMessageTime: '',
      messages: [],
      status: 'offline',
    };
    setChats(prev => [newPersona, ...prev]);
    setActiveChatId(newPersona.id);
    if (isMobile) {
      setActiveView('chat');
    }
    setShowSettingsPopover(false);
  };

  const updateActiveChat = (updates: Partial<Chat>) => {
    if (!activeChatId) return;
    if (updates.language !== undefined && 'caches' in window) {
      // Older notification cards and queued worker replies must use the latest saved preference.
      void caches.open('wassap-persona-settings').then(cache => cache.put(`/__persona_language/${encodeURIComponent(activeChatId)}`, new Response(JSON.stringify({ language: updates.language })))).catch(() => {});
    }
    if ('sessionMemory' in updates || 'permaMemories' in updates || 'dismissedPermaKeys' in updates) {
      // Commit memory edits synchronously to chatsRef + localStorage so background syncs or reloads never revert them.
      commitChatUpdate(prev => prev.map(c => c.id === activeChatId ? { ...c, ...updates } : c));
      return;
    }
    setChats(prev => prev.map(c => c.id === activeChatId ? { ...c, ...updates } : c));
  };

  const handleClearPendingAtc = () => {
    if (!activeChatId) return;
    setChats(prev => prev.map(c => {
      if (c.id !== activeChatId) return c;
      return {
        ...c,
        pendingAtcReference: undefined,
        messages: c.messages.map(m => m.isAtcReference ? { ...m, isAtcReference: false } : m),
      };
    }));
  };

  const handleDeleteChat = () => {
    if (!activeChatId) return;
    if (activeChatId === '6') {
      alert("This is a permanent system chat and cannot be deleted.");
      return;
    }
    const targetChat = chatsRef.current.find(c => c.id === activeChatId);
    const endingCall = callRef.current?.chat.id === activeChatId ? callRef.current : null;
    endingCall?.end();
    void (endingCall?.whenSaved() || Promise.resolve()).then(() => getCalls()).then(records => Promise.all(records.filter(record => record.chatId === activeChatId).map(record => deleteCall(record.id)))).catch(() => {});
    if (targetChat) {
      for (const msg of targetChat.messages) {
        const mediaId = msg.mediaId || msg.attachment?.mediaId;
        if (mediaId) {
          deleteMedia(mediaId).catch(() => {});
        }
        const voiceMediaId = msg.voiceMediaId || msg.voiceAttachment?.mediaId;
        if (voiceMediaId) {
          deleteMedia(voiceMediaId).catch(() => {});
        }
      }
      for (const room of targetChat.homeLife?.rooms || []) {
        if (room.photoMediaId) {
          deleteMedia(room.photoMediaId).catch(() => {});
        }
      }
    }
    clearActiveMemoryCooldownTimer(activeChatId);
    pendingActiveSyncChatsRef.current.delete(activeChatId);
    void clearOfflineDataForChat(activeChatId);
    setChats(prev => prev.filter(c => c.id !== activeChatId));
    setActiveChatId('');
    setShowProfilePanel(false);
  };

  const handleClearChat = async (options?: boolean | ClearChatMemoryOptions) => {
    if (!activeChatId) return;
    const clearOpts: ClearChatMemoryOptions = typeof options === 'boolean'
      ? { clearActiveMemory: options, clearPassiveMemory: options, clearDiaryMemories: options }
      : {
          clearActiveMemory: Boolean(options?.clearActiveMemory),
          clearPassiveMemory: Boolean(options?.clearPassiveMemory),
          clearDiaryMemories: Boolean(options?.clearDiaryMemories),
        };
    clearActiveMemoryCooldownTimer(activeChatId);
    pendingActiveSyncChatsRef.current.delete(activeChatId);
    if (callRef.current?.chat.id === activeChatId) { callRef.current.end(); await callRef.current.whenSaved().catch(() => {}); }
    await getCalls().then(records => Promise.all(records.filter(record => record.chatId === activeChatId).map(record => deleteCall(record.id)))).catch(() => {});
    const targetChat = chatsRef.current.find(c => c.id === activeChatId);
    if (targetChat) {
      for (const msg of targetChat.messages) {
        const mediaId = msg.mediaId || msg.attachment?.mediaId;
        if (mediaId) {
          deleteMedia(mediaId).catch(() => {});
        }
        const voiceMediaId = msg.voiceMediaId || msg.voiceAttachment?.mediaId;
        if (voiceMediaId) {
          deleteMedia(voiceMediaId).catch(() => {});
        }
      }
      // D29: deleting the diary entries also deletes their photos, voice clips and narrations (only `diary-*` keys).
      // The notebook's cover, lock and settings stay.
      if (clearOpts.clearDiaryMemories) {
        for (const mediaId of collectDiaryAssetMediaIds(targetChat.memoryBubbles)) deleteMedia(mediaId).catch(() => {});
        void deleteCachedVoicePartsMany((targetChat.memoryBubbles || []).map(b => b.id));
      }
    }

    // Clean up offline data (pending outbox and unreconciled background exchanges)
    await clearOfflineDataForChat(activeChatId);

    // Cancel any active timeouts or pending gaps
    if (aiResponseTimeoutsRef.current[activeChatId]) {
      clearTimeout(aiResponseTimeoutsRef.current[activeChatId]);
      delete aiResponseTimeoutsRef.current[activeChatId];
    }
    if (leftOnReadTimeoutsRef.current[activeChatId]) {
      clearTimeout(leftOnReadTimeoutsRef.current[activeChatId]);
      delete leftOnReadTimeoutsRef.current[activeChatId];
    }
    cancelPersonaOfflineTimer(activeChatId);
    if (personaDeliveryTimersRef.current[activeChatId]) {
      clearTimeout(personaDeliveryTimersRef.current[activeChatId]);
      delete personaDeliveryTimersRef.current[activeChatId];
    }
    if (personaComingOnlineTimersRef.current[activeChatId]) {
      clearTimeout(personaComingOnlineTimersRef.current[activeChatId]);
      delete personaComingOnlineTimersRef.current[activeChatId];
    }
    delete pendingTimeGapsRef.current[activeChatId];
    aiRespondingChatsRef.current.delete(activeChatId);

    const updated = chatsRef.current.map(c => c.id === activeChatId ? {
      ...c,
      status: 'offline' as const,
      lastSeenTime: getFormattedTime(),
      messages: [],
      lastMessage: '',
      lastMessageTime: '',
      unreadCount: 0,
      sessionMemory: clearOpts.clearActiveMemory
        ? undefined
        : (c.sessionMemory ? {
            ...c.sessionMemory,
            lastProcessedMessageId: undefined,
            lastAiSyncedMessageId: undefined,
            userEditedAfterMessageId: undefined,
            messagesSinceAiSync: 0,
          } : undefined),
      lastGeneratedImageMediaId: undefined,
      lastGeneratedImageContext: undefined,
      pendingAtcReference: undefined,
      memoryBubbles: clearOpts.clearDiaryMemories ? [] : c.memoryBubbles,
      memoryEnabled: clearOpts.clearDiaryMemories ? false : c.memoryEnabled,
      permaMemories: clearOpts.clearPassiveMemory ? [] : c.permaMemories,
      dismissedPermaKeys: clearOpts.clearPassiveMemory ? [] : c.dismissedPermaKeys,
      lastPassiveSyncAt: clearOpts.clearPassiveMemory ? undefined : c.lastPassiveSyncAt
    } : c);

    setChats(updated);
    saveChatsNow(updated);
  };

  const handleDeleteMessages = async (chatId: string, messageIds: string[]) => {
    if (!messageIds || messageIds.length === 0) return;
    messageIds.forEach(id => deletedMessageIdsRef.current.add(id));
    const targetChat = chatsRef.current.find(c => c.id === chatId);
    if (!targetChat) return;

    // Clean up media in IndexedDB
    for (const id of messageIds) {
      const msg = targetChat.messages.find(m => m.id === id);
      if (msg?.call) await deleteCall(msg.call.id).catch(() => {});
      const mediaId = msg?.mediaId || msg?.attachment?.mediaId;
      if (mediaId) {
        try {
          await deleteMedia(mediaId);
        } catch (e) {
          console.warn("Failed to delete media from IndexedDB:", e);
        }
      }
      const voiceMediaId = msg?.voiceMediaId || msg?.voiceAttachment?.mediaId;
      if (voiceMediaId) {
        try {
          await deleteMedia(voiceMediaId);
        } catch (e) {
          console.warn("Failed to delete voice media from IndexedDB:", e);
        }
      }
    }

    await removeOfflineMessages(chatId, messageIds);

    // Filter messages & recalculate lastMessage and lastMessageTime synchronously so outbox flush cannot resurrect deleted items
    commitChatUpdate(prev => prev.map(chat => {
      if (chat.id === chatId) {
        const remaining = chat.messages.filter(m => !messageIds.includes(m.id));
        const lastMsg = remaining[remaining.length - 1];
        let newLastMessage = '';
        if (lastMsg) {
          const hasImg = lastMsg.attachment?.type === 'image' || !!lastMsg.image;
          const hasVoice = lastMsg.attachment?.type === 'audio' || !!lastMsg.voiceAttachment || !!lastMsg.voiceMediaId;
          if (hasImg && hasVoice) {
            newLastMessage = '📷 Photo + 🎤 Voice note';
          } else if (hasImg) {
            newLastMessage = '📷 Photo';
          } else if (lastMsg.attachment?.type === 'document') {
            newLastMessage = '📄 Document';
          } else if (hasVoice) {
            newLastMessage = '🎤 Voice message';
          } else {
            newLastMessage = lastMsg.text || '';
          }
        }
        return {
          ...chat,
          messages: remaining,
          lastMessage: newLastMessage,
          lastMessageTime: lastMsg ? (lastMsg.timestamp || '') : '',
        };
      }
      return chat;
    }));

    // Clear replyingTo if the replied-to message was among the deleted ones
    if (replyingTo && messageIds.includes(replyingTo.id)) {
      setReplyingTo(null);
    }
  };

  const processCallRecord = async (record: CallRecord) => {
    if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
    if (pendingCallDiaries.current.has(record.id)) return;
    const chat = chatsRef.current.find(item => item.id === record.chatId);
    if (!chat) return;
    pendingCallDiaries.current.add(record.id);
    try {
      if (record.diary === 'none' && shouldSummarizeCall(record)) record = { ...record, diary: 'pending' };
      const epoch = record.startedAt;
      const timestamp = new Date(epoch).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const date = getLocalDateKey(new Date(epoch));
      const withCall = chatsRef.current.map(item => {
        if (item.id !== record.chatId) return item;
        const existingMessage = item.messages.find(message => message.id === `call-${record.id}`);
        const transcript = existingMessage?.call?.transcript || (record.turns.length ? record.turns : undefined);
        const summary = existingMessage?.call?.summary || record.summary;
        const message: Message = { ...existingMessage, id: `call-${record.id}`, text: callHistoryText({ ...record, turns: transcript || [] }, item.name, summary), sender: 'me', date, timestamp, timestampEpoch: epoch,
          isEvent: true, eventTitle: `Voice call with ${item.name}`,
          call: { ...existingMessage?.call, id: record.id, duration: record.duration, outcome: record.outcome, diary: existingMessage?.call?.diary || record.diary,
            startedAt: record.startedAt, endedAt: record.endedAt, failureReason: record.failureReason, transcript, summary } };
        if (existingMessage) return { ...item, messages: item.messages.map(previous => previous.id === message.id ? message : previous) };
        const messages = [...item.messages];
        const index = messages.findIndex(existing => (existing.timestampEpoch || 0) > epoch);
        if (index < 0) messages.push(message); else messages.splice(index, 0, message);
        return { ...item, messages, ...(index < 0 ? { lastMessage: message.text.split('\n')[0], lastMessageTime: timestamp } : {}) };
      });
      if (!saveChatsNow(withCall)) throw new Error('Call history is waiting for storage space.');
      chatsRef.current = withCall;
      setChats(withCall);
      if (record.diary !== 'pending') {
        if (!record.finished || record.turns.length) await saveCall({ ...record, finished: true, turns: [] });
        return;
      }
      const existing = chat.memoryBubbles?.find(memory => memory.callId === record.id);
      if (!existing && !record.summary) {
        if (callRef.current && callRef.current.snapshot.status !== 'ended') return;
        const controller = new AbortController(); diaryControllers.current.set(record.id, controller);
        record = { ...record, summary: await generateCallSummary(record, chat, settingsRef.current, userRef.current, controller.signal) };
        if (!(await getCalls()).some(saved => saved.id === record.id)) return;
        await saveCall(record);
      }
      const now = new Date().toISOString();
      if (!(await getCalls()).some(saved => saved.id === record.id)) return;
      const updated = chatsRef.current.map(item => item.id !== record.chatId ? item : {
        ...item,
        memoryBubbles: item.memoryBubbles?.some(memory => memory.callId === record.id) ? item.memoryBubbles : [...(item.memoryBubbles || []), {
          id: `call-memory-${record.id}`, callId: record.id, chatId: item.id, title: `${item.name}'s Call Summary · ${date}`, startDate: date, endDate: date, summary: record.summary || existing!.summary, createdAt: now,
        }],
        messages: item.messages.map(message => message.call?.id === record.id ? { ...message,
          text: callHistoryText(record, item.name, record.summary || existing!.summary),
          call: { ...message.call, diary: 'saved' as const, summary: record.summary || existing!.summary } } : message),
      });
      if (!updated.some(item => item.id === record.chatId)) return;
      if (!saveChatsNow(updated)) throw new Error('Call diary is waiting for storage space.');
      chatsRef.current = updated;
      setChats(updated);
      await saveCall({ ...record, diary: 'saved', turns: [] });
    } catch {
      // The durable pending record is retried after reconnect/unlock or next startup.
    } finally { pendingCallDiaries.current.delete(record.id); diaryControllers.current.delete(record.id); }
  };

  const startPersonaCall = (chat: Chat) => {
    if (chat.isGroup) return;
    if (callRef.current && callRef.current.snapshot.status !== 'ended') { window.dispatchEvent(new CustomEvent('wassap:call-open')); return; }
    const currentSettings = settingsRef.current;
    if ((currentSettings.aiProvider || 'vertex') === 'vertex' ? !currentSettings.isVertexUnlocked : !currentSettings.apiKey?.trim()) {
      setShowSettingsPopover(true);
      return;
    }
    const call = new PersonaCall(chat, settingsRef.current, userRef.current, record => {
      recordChatActivity(chat.id);
      settlePersonaPresenceAfterCall(chat.id);
      void call.whenSaved().then(() => {
        void getCalls().then(records => records.forEach(saved => { void processCallRecord(saved); }));
        return reconcileBackgroundExchanges();
      }).then(() => flushOfflineQueue()).catch(() => {});
    });
    callRef.current = call;
    recordChatActivity(chat.id);
    diaryControllers.current.forEach(controller => controller.abort());
    Object.keys(personaAbortControllersRef.current).forEach(id => personaAbortControllersRef.current[id]?.abort());
    aiRespondingChatsRef.current.delete(chat.id);
    Object.keys(aiResponseTimeoutsRef.current).forEach(id => clearTimeout(aiResponseTimeoutsRef.current[id]));
    aiResponseTimeoutsRef.current = {};

    setCallSession(call);
    void call.start();
  };

  useEffect(() => {
    const recover = () => { void getCalls().then(async records => {
      let active: any;
      try { const response = await (await caches.open('wassap-call-control')).match('/__call_active'); active = response && await response.json(); } catch {}
      const lockHeld = navigator.locks ? (await navigator.locks.query()).held?.some(lock => lock.name === 'wassap-persona-call') : false;
      for (const record of records) {
        if (record.id === callRef.current?.id && callRef.current.snapshot.status !== 'ended') continue;
        if (!record.finished && active?.callId === record.id && active.expiresAt > Date.now()) continue;
        if (!record.finished && lockHeld) continue;
        void processCallRecord(record);
      }
    }).catch(() => {}); };
    recover();
    window.addEventListener('online', recover);
    const timer = window.setTimeout(recover, 50000);
    return () => { window.removeEventListener('online', recover); window.clearTimeout(timer); };
  }, [settings.isVertexUnlocked, settings.apiKey, settings.aiProvider]);

  return (
    <div className="app-shell w-full flex flex-col bg-[#f0f2f5] dark:bg-[#0b1014] overflow-hidden p-0">
      {/* Top Title Bar */}
      <div className="hidden md:flex h-[30px] app-panel items-center px-3 gap-2 shrink-0 border-b app-border select-none">
        <div className="bg-[#21c063] p-[2px] rounded flex items-center justify-center">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="white">
            <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.767 5.767 0 1.267.405 2.436 1.096 3.389l-.711 2.597 2.659-.697a5.733 5.733 0 0 0 2.723.678c3.181 0 5.767-2.586 5.767-5.767 0-3.181-2.586-5.767-5.767-5.767zm3.39 8.136c-.147.414-.733.754-1.011.802-.278.048-.543.085-1.545-.303-1.002-.387-1.649-1.398-1.698-1.464-.048-.066-.401-.532-.401-1.022 0-.49.255-.731.345-.83.09-.099.198-.122.264-.122.066 0 .132.001.189.004.057.002.132-.023.208.156.075.18.255.621.28.669.024.047.04.103.01.16-.03.057-.045.094-.09.146-.045.052-.094.113-.137.151-.047.042-.094.085-.042.174.052.09.231.382.495.617.34.303.623.396.711.439.088.042.141.033.193-.028.052-.061.222-.259.283-.349.061-.088.122-.075.208-.042.085.033.543.255.637.302.094.047.156.071.18.113.023.042.023.245-.124.659zM12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2z" />
          </svg>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden bg-white dark:bg-[#0b1014] relative">
        <div className={`hidden md:block`}>
          <Sidebar
            userAvatar={user.avatar}
            unreadCount={unreadTotal}
            onUserProfileClick={() => setShowUserProfilePanel(!showUserProfilePanel)}
            onSettingsClick={() => setShowSettingsPopover(!showSettingsPopover)}
            onCalendarClick={() => setShowCalendarWidget(!showCalendarWidget)}
            onShelfClick={() => setDiaryStudio({ origin: 'shelf' })}
            onUpdatesClick={() => setShowUpdates(true)}
          />
        </div>

        <React.Suspense fallback={<PanelLoadingFallback />}>
          {showSettingsPopover && (
            <SettingsPopover
              settings={settings}
              onUpdate={setSettings}
              onClose={() => setShowSettingsPopover(false)}
              onImportPersona={handleImportPersona}
              onTestNotification={async () => {
                playIncomingMessageSound();
                const testChat = chats[0];
                const senderName = testChat ? testChat.name : 'Wassap Notification';
                const avatar = testChat ? testChat.avatar : 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80';
                const targetId = testChat ? testChat.id : '1';

                await showNotification(senderName, {
                  body: 'Desktop and Mobile notifications are working perfectly! Tap to open this chat.',
                  icon: avatar,
                  badge: '/badge.svg',
                  tag: targetId,
                  data: testChat ? buildNotificationPersonaData(testChat, userRef.current, settingsRef.current) : { chatId: targetId }
                });
              }}
            />
          )}

          {showCalendarWidget && (
            <CalendarNotesWidget
              notes={settings.calendarNotes || ''}
              onUpdateNotes={(notes) => setSettings({ ...settings, calendarNotes: notes })}
              onClose={() => setShowCalendarWidget(false)}
              settings={settings}
            />
          )}
        </React.Suspense>

        <div inert={mobilePanelOpen || (isMobile && activeView !== 'list')} className={`mobile-screen mobile-inbox ${activeView === 'list' ? 'screen-active' : ''} flex w-full md:w-[410px] shrink-0 flex-col h-full`}>
          <ChatList
            chats={chats}
            activeChatId={activeChatId}
            syncingChatIds={memorySyncingChatIds}
            onChatSelect={handleChatSelect}
            onSetChatFlags={(ids, flags) => {
              const selected = new Set(ids);
              setChats(previous => previous.map(chat => selected.has(chat.id) ? { ...chat, ...flags } : chat));
            }}
            onAddPersona={() => setShowNewChatPanel(true)}
            onAddGroup={() => setShowNewGroupPanel(true)}
            onOpenSettings={() => setShowSettingsPopover(true)}
            onProfileClick={() => setShowUserProfilePanel(true)}
            onCalendarClick={() => setShowCalendarWidget(true)}
            onMemoryStudioClick={() => setMemoryStudioState({ tab: 'moments' })}
            onSendPhotoToChat={handleSendPhotoToChat}
            onMetaAIClick={() => handleChatSelect('6')}
            isMobile={isMobile}
            isActive={!isMobile || activeView === 'list'}
          />
          {isMobile && showDiaryMiniPlayer && (
            <DiaryMiniPlayer variant="inbox" onOpenEntry={openDiaryFromMiniPlayer} />
          )}
          {isMobile && <MobileNavigation unreadCount={unreadTotal} onShelfClick={() => setDiaryStudio({ origin: 'shelf' })} onUpdatesClick={() => setShowUpdates(true)} onSettingsClick={() => setShowSettingsPopover(true)} />}
        </div>

        {(() => {
          const homeVisualMode = getHomeVisualMode(activeChat?.homeLife);
          return (
        <div
          data-home-mode={homeVisualMode.active ? 'both-home' : 'default'}
          inert={mobilePanelOpen || (isMobile && activeView !== 'chat')}
          className={`mobile-screen mobile-conversation ${activeView === 'chat' ? 'screen-active' : ''} ${homeVisualMode.softTint ? 'home-cozy-tint' : ''} ${homeVisualMode.warmFont ? 'home-cozy-font' : ''} flex flex-1 min-h-0 flex-col min-w-0 relative overflow-hidden app-chat-bg`}
        >
          <ChatWallpaper settings={settings} />
          <ChatWindow
            chat={activeChat}
            onCall={() => { if (activeChat) startPersonaCall(activeChat); }}
            allChats={chats}
            userProfile={user}
            onHeaderClick={() => setShowProfilePanel(true)}
            onDeleteChat={handleDeleteChat}
            onClearChat={handleClearChat}
            onToggleArchive={() => {
              if (!activeChat) return;
              const archiving = !activeChat.archived;
              setChats(previous => previous.map(chat => chat.id === activeChat.id ? { ...chat, archived: archiving } : chat));
              if (isMobile && archiving) handleBack();
            }}
            searchTerm={chatSearchTerm}
            setSearchTerm={setChatSearchTerm}
            onBack={isMobile ? handleBack : undefined}
            onProfileClick={() => setShowUserProfilePanel(true)}
            onMetaAIClick={() => handleChatSelect('6')}
            onAddContact={() => setShowNewChatPanel(true)}
            onReply={setReplyingTo}
            onRetryMessage={handleRetryMessage}
            onRetryRecentTurn={handleRetryRecentTurn}
            retryDisabled={!!callSession || (activeChat ? isBusyChatStatus(activeChat.status) : false)}
            onSaveMemory={handleSaveMemory}
            onSavePermaMemory={handleSavePermaMemory}
            onSendToDiary={(chatId, messageIds) => setDiarySaveRequest({ chatId, messageIds })}
            onOpenDiaryForDate={(chatId, dateKey) =>
              setDiaryStudio({
                origin: 'chat',
                chatId,
                intent: {
                  type: 'compose',
                  ai: true,
                  prefill: { startDate: dateKey, endDate: dateKey },
                },
              })
            }
            onDeleteMessages={handleDeleteMessages}
            onMarkAsRead={handleMarkAsRead}
            onToggleReaction={handleToggleReaction}
            onToggleStar={handleToggleStar}
            settings={settings}
            isMemorySyncing={Boolean(activeChat && memorySyncingChatIds.includes(activeChat.id))}
            onOpenOurHome={() => activeChat && !activeChat.isGroup && setOurHomeChatId(activeChat.id)}
            onOpenWithMe={() => activeChat && setWithMeModalChatId(activeChat.id)}
            onOpenGames={() => activeChat && setGamesModalChatId(activeChat.id)}
            onOpenCurator={() => activeChat && setCuratorRequest({ chatId: activeChat.id, location: activeChat.activeActivitySession?.location })}
            onOpenWatch={() => activeChat && setWatchModalChatId(activeChat.id)}
            onOpenTheater={() => activeChat && setTheaterChatId(activeChat.id)}
            onUpdateActivity={handleUpdateActivity}
            onEndActivity={handleEndActivity}
            onUpdateGame={handleUpdateGame}
            onEndGame={handleEndGame}
            onUpdateWatch={handleUpdateWatch}
            onEndWatch={handleEndWatch}
          />
          {isMobile && showDiaryMiniPlayer && activeChat && (!showProfilePanel) && (
            <DiaryMiniPlayer variant="chat" onOpenEntry={openDiaryFromMiniPlayer} />
          )}
          {activeChat && (!isMobile || !showProfilePanel) && (
            <MessageInput
              activeChatId={activeChatId}
              chatName={activeChat?.name}
              onSendMessage={handleSendMessage}
              onUserTypingActivity={recordChatActivity}
              replyingTo={replyingTo}
              onCancelReply={() => setReplyingTo(null)}
              settings={settings}
              onUpdateSettings={(patch) => setSettings(prev => ({ ...prev, ...patch }))}
              onOpenSettings={() => setShowSettingsPopover(true)}
              pendingAtcReference={activeChat?.pendingAtcReference}
              onClearPendingAtc={handleClearPendingAtc}
              onOpenWithMe={() => setWithMeModalChatId(activeChat.id)}
              onOpenGames={() => setGamesModalChatId(activeChat.id)}
              onOpenCurator={() => setCuratorRequest({ chatId: activeChat.id, location: activeChat.activeActivitySession?.location })}
              hasActiveActivity={Boolean(activeChat.activeActivitySession)}
              hasActiveGame={Boolean(activeChat.activeGameState)}
            />
          )}
        </div>
          );
        })()}

        <React.Suspense fallback={<PanelLoadingFallback />}>
          {showProfilePanel && activeChat && (
            <ProfilePanel
              closing={profileClosing}
              chat={chats.find(c => c.id === activeChatId)!}
              allChats={chats}
              userProfile={user}
              settings={settings}
              onClose={closeProfilePanel}
              onUpdate={updateActiveChat}
              onDeleteChat={handleDeleteChat}
              onClearChat={handleClearChat}
              onRefreshPersona={handleRefreshPersona}
              isMemorySyncing={memorySyncingChatIds.includes(activeChat.id)}
              onMemorySyncStateChange={markChatMemorySyncing}
              onOpenDiaryNotebook={(chatId, intent) => setDiaryStudio({ origin: 'profile', chatId, intent })}
              onOpenOurHome={(chatId) => setOurHomeChatId(chatId)}
              onCreateMomentFromGallery={(photos, defaultChatId) => {
                setMomentDraftRequest({ photos, defaultChatId });
              }}
              onTestAutomation={(chatId, type, contextOverride) => {
                setShowProfilePanel(false);
                const customContext = type === 'inactivity'
                  ? `[MANUAL TEST] Perform an inactivity check-in now.`
                  : `[MANUAL TEST] Deliver this greeting context: "${contextOverride}"`;
                handleAutomationTrigger(chatId, customContext, undefined, type);
              }}
            />
          )}
          {showNewChatPanel && (
            <NewChatPanel
              onClose={() => setShowNewChatPanel(false)}
              onCreate={handleCreatePersona}
            />
          )}
          {showNewGroupPanel && (
            <NewGroupPanel
              personas={chats.filter(c => !c.isGroup)}
              onClose={() => setShowNewGroupPanel(false)}
              onCreate={handleCreateGroup}
            />
          )}
          {showUserProfilePanel && (
            <UserProfilePanel
              user={user}
              chats={chats}
              settings={settings}
              onClose={() => setShowUserProfilePanel(false)}
              onUpdate={setUser}
              onCreateMomentFromGallery={(photos, defaultChatId) => {
                setMomentDraftRequest({ photos, defaultChatId });
              }}
              onRestoreState={(restoredChats, restoredSettings, restoredUser) => {
                if (Array.isArray(restoredChats)) {
                  const normalizedChats = restoredChats.map(chat => ({
                    ...chat,
                    status: (chat.status && chat.status !== 'offline' ? 'offline' : chat.status) as Chat['status'],
                  }));
                  commitChatUpdate(() => normalizedChats);
                  if (activeChatId && !normalizedChats.some(c => c.id === activeChatId)) {
                    setActiveChatId(normalizedChats[0]?.id || null);
                  }
                }
                if (restoredSettings) {
                  setSettings(prev => ({
                    ...restoredSettings,
                    apiKey: restoredSettings.apiKey || prev.apiKey,
                    isVertexUnlocked: restoredSettings.isVertexUnlocked ?? prev.isVertexUnlocked,
                  }));
                }
                if (restoredUser) setUser(restoredUser);
                setShowUserProfilePanel(false);
              }}
            />
          )}
          {showUpdates && (
            <UpdatesAndGuidePanel onClose={() => setShowUpdates(false)} />
          )}
          {diaryStudio && (
            <DiaryStudioModal
              request={diaryStudio}
              chats={chats}
              user={user}
              settings={settings}
              onUpdateChat={updateDiaryChat}
              onClose={() => setDiaryStudio(null)}
              resolvePersonaVoiceName={getPersonaDefaultVoice}
            />
          )}
          {diarySaveRequest && (
            <DiarySaveFromChatModal
              request={diarySaveRequest}
              chats={chats}
              settings={settings}
              onUpdateChat={updateDiaryChat}
              onClose={() => setDiarySaveRequest(null)}
              onOpenStudio={request => { setDiarySaveRequest(null); setDiaryStudio(request); }}
            />
          )}
          {memoryStudioState && (
            <MemoryStudioModal
              chats={chats}
              user={user}
              settings={settings}
              studioMoments={studioMoments}
              trips={trips}
              momentArticles={momentArticles}
              dismissedTripKeys={dismissedTripKeys}
              initialTab={memoryStudioState.tab}
              initialEditorUrl={memoryStudioState.editorUrl}
              initialEditorLabel={memoryStudioState.editorLabel}
              initialEditorCaption={memoryStudioState.editorCaption}
              initialEditorLocation={memoryStudioState.editorLocation}
              initialEditorMomentId={memoryStudioState.editorMomentId}
              initialEditorChatId={memoryStudioState.editorChatId}
              editorRequestNonce={memoryStudioState.requestNonce}
              onClose={() => setMemoryStudioState(null)}
              onOpenCurator={(opts) => {
                const targetChatId = opts?.chatId || activeChat?.id || chats.find(c => !c.isGroup)?.id || chats[0]?.id;
                if (!targetChatId) return;
                setCuratorRequest({ chatId: targetChatId, imageUrl: opts?.imageUrl, tripId: opts?.tripId, location: opts?.location });
              }}
              onSaveStudioMoment={handleSaveStudioMoment}
              onReplaceStudioMoment={handleReplaceStudioMoment}
              onDeleteStudioMoment={handleDeleteStudioMoment}
              onSendPhotoToChat={(targetChatId, dataUrl, caption) => {
                void handleSendPhotoToChat(targetChatId, dataUrl, caption);
                setMemoryStudioState(null);
              }}
              onSaveTrip={handleSaveTrip}
              onDeleteTrip={handleDeleteTrip}
              onDismissDetectedTrip={handleDismissDetectedTrip}
              onAddRawFiles={handleAddRawStudioFiles}
              onSaveTripDiary={(chatId, entry, trip) => {
                const todayKey = getAppDateKey(settingsRef.current);
                const tile = buildTripSavedMemoryTile(trip, entry.photoMoments?.length || 0);
                commitChatUpdate(prev => prev.map(c => {
                  if (c.id !== chatId) return c;
                  const existingBubbles = Array.isArray(c.memoryBubbles) ? c.memoryBubbles : [];
                  const existingSm = c.sessionMemory || { todayDate: todayKey, currentLocation: '', currentCompany: '', todayTimeline: [] };
                  const baseTimeline = Array.isArray(existingSm.todayTimeline) ? existingSm.todayTimeline : [];
                  return {
                    ...c,
                    memoryBubbles: [entry, ...existingBubbles],
                    sessionMemory: {
                      ...existingSm,
                      todayDate: existingSm.todayDate || todayKey,
                      todayTimeline: [...baseTimeline, tile].slice(-25),
                      updatedAt: new Date().toISOString(),
                    },
                  };
                }));
              }}
              onOpenDiaryEntry={(chatId, entryId) => {
                setMemoryStudioState(null);
                setDiaryStudio({ origin: 'profile', chatId, intent: { type: 'read', bubbleId: entryId } });
              }}
              onOpenMomentArticle={(article) => setActiveMomentArticle(article)}
              onCreateMomentFromSelection={(photos, defaultChatId) => {
                setMomentDraftRequest({ photos, defaultChatId });
              }}
            />
          )}
          {momentDraftRequest && (
            <MomentArticleComposerModal
              chats={chats}
              user={user}
              settings={settings}
              initialPhotos={momentDraftRequest.photos}
              defaultChatId={momentDraftRequest.defaultChatId || activeChat?.id}
              onSaveArticle={handleSaveMomentArticle}
              onOpenArticle={(article) => {
                setMomentDraftRequest(null);
                setShowProfilePanel(false);
                setShowUserProfilePanel(false);
                setActiveMomentArticle(article);
              }}
              onClose={() => setMomentDraftRequest(null)}
            />
          )}
          {activeMomentArticle && (
            <MomentArticleViewerModal
              article={activeMomentArticle}
              personaName={chats.find(c => c.id === activeMomentArticle.chatId)?.name}
              onUpdateTitle={handleUpdateMomentArticleTitle}
              onDelete={handleDeleteMomentArticle}
              onClose={() => setActiveMomentArticle(null)}
            />
          )}
          {curatorRequest && (() => {
            const target = chats.find(c => c.id === curatorRequest.chatId);
            if (!target) return null;
            return (
              <PhotoCuratorModal
                chat={target}
                settings={settings}
                studioMoments={studioMoments}
                initialImageUrl={curatorRequest.imageUrl}
                initialTripId={curatorRequest.tripId}
                initialLocation={curatorRequest.location}
                onClose={() => setCuratorRequest(null)}
                onSaveStudioMoment={handleSaveStudioMoment}
                onSendToChat={(dataUrl, caption) => {
                  void handleSendPhotoToChat(target.id, dataUrl, caption);
                  setCuratorRequest(null);
                }}
                onOpenEditor={(url, label, caption, location, momentId) => {
                  setCuratorRequest(null);
                  setMemoryStudioState({
                    tab: 'editor',
                    editorUrl: url,
                    editorLabel: label,
                    editorCaption: caption,
                    editorLocation: location,
                    editorMomentId: momentId,
                    editorChatId: target.id,
                    requestNonce: Date.now(),
                  });
                }}
                onUpdateWardrobePresets={handleUpdateWardrobePresets}
              />
            );
          })()}
          {theaterChatId && (() => {
            const target = chats.find(c => c.id === theaterChatId);
            if (!target?.activeWatchSession) return null;
            return (
              <MovieTheaterOverlay
                chat={target}
                session={target.activeWatchSession}
                onClose={() => setTheaterChatId(null)}
                onUpdateSession={(next) => handleUpdateWatch(target.id, next)}
                onNextEpisode={(prevWatch) => handlePrepareNextEpisode(target.id, prevWatch)}
                onSendMessage={(text, frameUrl) => {
                  if (frameUrl) {
                    void handleSendPhotoToChat(target.id, frameUrl, text);
                  } else {
                    void handleSendMessage(text);
                  }
                }}
              />
            );
          })()}
        </React.Suspense>

        {withMeModalChatId && (() => {
          const target = chats.find(c => c.id === withMeModalChatId);
          if (!target) return null;
          return (
            <WithMeSetupModal
              chat={target}
              settings={settings}
              existingSession={target.activeActivitySession}
              onClose={() => setWithMeModalChatId(null)}
              onStart={(session) => handleStartActivity(target.id, session)}
              onUpdate={(session) => handleUpdateActivity(target.id, session)}
              onEnd={(session) => handleEndActivity(target.id, session)}
              onSwitchToWatch={() => {
                setWithMeModalChatId(null);
                setWatchModalChatId(target.id);
              }}
              onOpenOurHome={!target.isGroup ? () => {
                setWithMeModalChatId(null);
                setOurHomeChatId(target.id);
              } : undefined}
            />
          );
        })()}

        {ourHomeChatId && (() => {
          const target = chats.find(c => c.id === ourHomeChatId);
          if (!target) return null;
          return (
            <OurHomeModal
              chat={target}
              onClose={() => setOurHomeChatId(null)}
              onSave={handleSaveHomeLife}
              onTestCheckIn={handleTestHomeCheckIn}
            />
          );
        })()}

        {watchModalChatId && (() => {
          const target = chats.find(c => c.id === watchModalChatId);
          if (!target) return null;
          const draft = watchNextDraft?.chatId === target.id ? watchNextDraft : undefined;
          return (
            <MovieWatchSetupModal
              chat={target}
              settings={settings}
              existingSession={target.activeWatchSession}
              nextEpisodeDraft={draft}
              onClose={() => { setWatchModalChatId(null); setWatchNextDraft(null); }}
              onStart={(session) => { setWatchNextDraft(null); handleStartWatch(target.id, session); }}
              onUpdate={(session) => handleUpdateWatch(target.id, session)}
              onEnd={(session) => handleEndWatch(target.id, session)}
              onNextEpisode={(prevWatch) => handlePrepareNextEpisode(target.id, prevWatch)}
            />
          );
        })()}

        {gamesModalChatId && (() => {
          const target = chats.find(c => c.id === gamesModalChatId);
          if (!target) return null;
          return (
            <GamesPickerModal
              personaName={target.name}
              activeGame={target.activeGameState}
              onClose={() => setGamesModalChatId(null)}
              onStartGame={(game) => handleStartGame(target.id, game)}
              onEndGame={(game) => handleEndGame(target.id, game)}
            />
          );
        })()}

        {showDiaryMiniPlayer && (
          <DiaryMiniPlayer variant="desktop" onOpenEntry={openDiaryFromMiniPlayer} />
        )}
        {autoDiaryToast && !diaryStudio && (
          <div
            role="status"
            aria-live="polite"
            className="fixed top-[max(env(safe-area-inset-top),12px)] md:top-auto md:bottom-4 right-3 left-3 md:left-auto md:right-4 md:w-auto md:max-w-[380px] z-[1300] flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl app-panel border app-border shadow-lg text-xs text-primary"
          >
            <span className="flex-1 min-w-0 truncate font-medium">{autoDiaryToast.message}</span>
            <button
              type="button"
              onClick={() => {
                setDiaryStudio({ origin: 'profile', chatId: autoDiaryToast.chatId, intent: { type: 'read', bubbleId: autoDiaryToast.entryId } });
                setAutoDiaryToast(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#00a884] hover:bg-[#008069] text-white font-semibold shrink-0 cursor-pointer"
            >
              Open
            </button>
            <button
              type="button"
              aria-label="Dismiss diary notice"
              onClick={() => setAutoDiaryToast(null)}
              className="text-secondary hover:text-primary px-1 shrink-0 cursor-pointer"
            >
              ×
            </button>
          </div>
        )}
        {callSession && <CallOverlay key={callSession.id} call={callSession} onClose={() => { const closedChatId = callSession.chat.id; callSession.end(); setCallSession(null); recordChatActivity(closedChatId); settlePersonaPresenceAfterCall(closedChatId); void flushOfflineQueue(); }} />}
        {/* Mobile Floating Action Button Hub */}
        {isMobile && activeView === 'list' && !showSettingsPopover && !showNewChatPanel && !showNewGroupPanel && !showUserProfilePanel && !showCalendarWidget && !showProfilePanel && !showUpdates && !diaryStudio && !memoryStudioState && !curatorRequest && !watchModalChatId && !theaterChatId && (
          <MobileActionFAB
            onAddPersona={() => setShowNewChatPanel(true)}
            onMetaAIClick={() => handleChatSelect('6')}
            liftForMiniPlayer={showDiaryMiniPlayer}
          />
        )}
      </div>
    </div>
  );
};

export default App;
