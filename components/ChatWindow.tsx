import React, { useRef, useEffect, useState, useMemo } from 'react';
import { Search, MoreVertical, CheckCheck, Check, Clock, CircleAlert, Upload, Lock, X, Trash2, Info, Eraser, FileText, UserPlus, File, Download, ArrowLeft, User, CornerDownLeft, Copy, Save, Camera, Mic, ChevronDown, ChevronUp, Calendar, Star, Share2, Phone, Archive, ArchiveRestore, Maximize2, RotateCcw, BookmarkPlus, NotebookPen, Compass, Gamepad2, Wand2, Film } from 'lucide-react';
import { Chat, ClearChatMemoryOptions, MemoryBubble, Message, AppSettings, UserProfile, PermaMemoryCategory, PermaMemoryItem, PermaMemoryRecurrence, ActiveActivitySession, ActiveGameState, ActiveWatchSession } from '../types';
import { ActiveSessionStrip } from './ActiveSessionStrip';
import { ConfirmationModal } from './ConfirmationModal';
import { ClearChatMemoryOptionsBox } from './ClearChatMemoryOptionsBox';
import { formatChatDividerLabel, formatDateRangeLabel, getDaysBetween, getMessageDateKey, getMessageTimestampEpoch, isDateInRange, normalizeDateKey, resolveChatMessagesDates, getAppDateKey } from '../utils/dates';
import { getGeminiDiaryEntry } from '../services/geminiService';
import { getMedia } from '../utils/storage';
import { exportChatAsJson, exportChatAsZipBundle } from '../utils/exportChat';
import { resolveRetrySelection, type RetrySelectionResult } from '../utils/retryTurn';
import { PERMA_CATEGORIES, inferPermaDraftFromMessage, normalizePermaMemoryText } from '../utils/permaMemory';
import { Sparkles, Loader2 } from 'lucide-react';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { ImageLightboxModal, type LightboxGalleryItem } from './ImageLightboxModal';
import { ReactionTray } from './ReactionTray';
import { triggerHaptic } from '../utils/haptics';
import { formatCallDuration, callTranscript } from '../utils/calls';
import { MemorySyncDot } from './MemorySyncDot';

interface ChatWindowProps {
  onCall?: () => void;
  chat: Chat | null;
  allChats: Chat[];
  onHeaderClick: () => void;
  onDeleteChat: () => void;
  onClearChat: (options?: ClearChatMemoryOptions | boolean) => void;
  onToggleArchive?: () => void;
  searchTerm: string;
  setSearchTerm: (val: string) => void;
  onBack?: () => void;
  onProfileClick?: () => void;
  onMetaAIClick?: () => void;
  onAddContact?: () => void;
  onReply?: (message: Message) => void;
  onRetryMessage?: (chatId: string, messageId: string) => void;
  onRetryRecentTurn?: (chatId: string, selectedMessageIds: string[], options?: { editedText?: string; hint?: string }) => Promise<{ ok: boolean; error?: string }>;
  retryDisabled?: boolean;
  onSaveMemory?: (chatId: string, memory: MemoryBubble) => void;
  onSavePermaMemory?: (chatId: string, item: PermaMemoryItem) => void;
  /** Diary Studio bridge: keep the selected messages as highlights, Polaroids or a new entry. */
  onSendToDiary?: (chatId: string, messageIds: string[]) => void;
  onDeleteMessages?: (chatId: string, messageIds: string[]) => void;
  onMarkAsRead?: (chatId: string, messageIds?: string[]) => void;
  onToggleReaction?: (chatId: string, messageId: string, emoji: string) => void;
  onToggleStar?: (chatId: string, messageId: string) => void;
  settings?: AppSettings;
  userProfile?: UserProfile;
  isMemorySyncing?: boolean;
  onOpenWithMe?: () => void;
  onOpenGames?: () => void;
  onOpenCurator?: () => void;
  onOpenWatch?: () => void;
  onOpenTheater?: () => void;
  onUpdateActivity?: (chatId: string, session: ActiveActivitySession) => void;
  onEndActivity?: (chatId: string, session: ActiveActivitySession) => void;
  onUpdateGame?: (chatId: string, game: ActiveGameState) => void;
  onEndGame?: (chatId: string, game: ActiveGameState) => void;
  onUpdateWatch?: (chatId: string, watch: ActiveWatchSession) => void;
  onEndWatch?: (chatId: string, watch: ActiveWatchSession) => void;
}

const MEMBER_COLORS = ['#35a62e', '#e542a3', '#9141ac', '#dfa633', '#1d88e5'];

const getSenderLabel = (message: Message, chat: Chat) => {
  if (message.sender === 'me') return 'You';
  return message.senderName || chat.name;
};

const buildCapturedMemorySummary = (chat: Chat, messages: Message[], startDate: string, endDate: string, note: string) => {
  if (note && note.trim()) {
    return note.trim();
  }
  const dateLabel = formatDateRangeLabel(startDate, endDate);
  const textMessages = messages.filter(m => (m.text || '').trim());
  if (textMessages.length === 0) {
    return `Dear Diary, reflecting on ${dateLabel} with ${chat.name}. We spent quiet time connected. Even without words, it was a moment I want to remember.`;
  }
  return `Dear Diary, reflecting on ${dateLabel} with ${chat.name}. We spent time talking and sharing moments together. An intimate day I want to hold onto.`;
};

const DateDivider: React.FC<{ dateKey: string; onClick?: () => void; settings?: AppSettings }> = ({ dateKey, onClick, settings }) => (
  <div className="flex justify-center sticky top-1 sm:top-2 z-10 my-1.5 sm:my-2.5 pointer-events-none">
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={onClick ? 'Save this day as a diary memory' : undefined}
      className={`bg-white dark:bg-[#0b1014] text-[#54656f] dark:text-[#8696a0] text-[12px] px-3 py-1 rounded-lg font-medium tracking-wide shadow-xs transition-all ${onClick ? 'pointer-events-auto cursor-pointer hover:scale-105 active:scale-95 hover:text-[#21c063]' : 'pointer-events-none opacity-90'}`}
    >
      {formatChatDividerLabel(dateKey, settings)}
    </button>
  </div>
);

const DateMemoryModal: React.FC<{
  chat: Chat;
  dateKey: string;
  onCancel: () => void;
  onSave: (memory: MemoryBubble) => void;
  settings?: AppSettings;
  selectedMessages?: Message[];
  userProfile?: UserProfile;
}> = ({ chat, dateKey, onCancel, onSave, settings, selectedMessages, userProfile }) => {
  const isCustomSelection = Boolean(selectedMessages && selectedMessages.length > 0);
  const firstDate = isCustomSelection ? getMessageDateKey(selectedMessages![0]) : dateKey;
  const lastDate = isCustomSelection ? getMessageDateKey(selectedMessages![selectedMessages!.length - 1]) : dateKey;

  const [endDate, setEndDate] = useState(lastDate || dateKey);
  const normalizedStart = normalizeDateKey(firstDate);
  const normalizedEnd = normalizeDateKey(endDate, normalizedStart);
  const isMultiDay = normalizedStart !== normalizedEnd;
  const daysDiff = Math.abs(getDaysBetween(normalizedStart, normalizedEnd)) + 1;

  const getDefaultTitle = (start: string, end: string) => {
    if (isCustomSelection) return `${chat.name} - Cherished Moment`;
    if (start === end) return `${chat.name}'s Diary - ${formatDateRangeLabel(start, end)}`;
    const span = Math.abs(getDaysBetween(start, end)) + 1;
    if (span >= 6 && span <= 8) return `${chat.name}'s Weekly Chronicle - ${formatDateRangeLabel(start, end)}`;
    return `${chat.name}'s Recollection of Events - ${formatDateRangeLabel(start, end)}`;
  };

  const [title, setTitle] = useState(getDefaultTitle(normalizedStart, normalizedEnd));
  const [note, setNote] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStatus, setProgressStatus] = useState('');
  const capturedMessages = isCustomSelection
    ? selectedMessages!
    : chat.messages.filter(message =>
        isDateInRange(getMessageDateKey(message), normalizedStart, normalizedEnd)
      );

  const handleEndDateChange = (newDate: string) => {
    setEndDate(newDate);
    const newEnd = normalizeDateKey(newDate, normalizedStart);
    setTitle(getDefaultTitle(normalizedStart, newEnd));
  };

  const handleSave = () => {
    if (!isCustomSelection && normalizedEnd < normalizedStart) {
      alert('End date cannot be before the selected start day.');
      return;
    }
    if (!isCustomSelection && getDaysBetween(normalizedStart, normalizedEnd) > 31) {
      alert('A diary recollection can span up to 31 days at a time.');
      return;
    }

    onSave({
      id: `memory-${Date.now()}`,
      chatId: chat.id,
      title: title.trim() || getDefaultTitle(normalizedStart, normalizedEnd),
      startDate: normalizedStart,
      endDate: normalizedEnd,
      summary: buildCapturedMemorySummary(chat, capturedMessages, normalizedStart, normalizedEnd, note),
      createdAt: new Date().toISOString()
    });
  };

  const handleGenerateDiary = async () => {
    if (!settings?.apiKey && !settings?.isVertexUnlocked) {
      alert("Please set your Gemini API key or unlock Vertex AI in Settings first.");
      return;
    }
    
    setIsGenerating(true);
    setProgressStatus(isMultiDay ? 'Preparing recollection with Gemini 4 Hydrogen...' : 'Writing diary with Gemini 4 Hydrogen...');
    try {
      const diaryEntry = await getGeminiDiaryEntry(
        { 
          name: chat.name, 
          about: chat.about, 
          role: chat.role, 
          speechStyle: chat.speechStyle, 
          language: chat.language,
          systemInstruction: chat.systemInstruction,
          humaneSettings: chat.humaneSettings,
        },
        capturedMessages.map(m => {
          let text = m.text || '';
          const hasVoice = Boolean(m.voiceAttachment || m.voiceMediaId || (m.attachment?.type === 'audio'));
          const hasVideo = Boolean(m.attachment?.type === 'video');
          const hasImage = Boolean(m.image || m.mediaId || (m.attachment?.type === 'image'));
          const isSticker = Boolean(m.isSticker);
          const isGif = Boolean(m.isGif || m.attachment?.isGif);

          if (hasVoice) {
            const durationStr = m.voiceDuration ? `${Math.floor(m.voiceDuration / 60)}:${String(Math.floor(m.voiceDuration % 60)).padStart(2, '0')}` : '';
            text = `[Voice Note${durationStr ? ` (${durationStr})` : ''}]: "${text || '(spoken audio message)'}"`;
          } else if (hasVideo) {
            text = `[Shared Video${m.attachment?.name ? `: "${m.attachment.name}"` : ''}${text ? ` - "${text}"` : ''}]`;
          } else if (hasImage) {
            text = text ? `[Shared Photo: "${text}"]` : `[Shared Photo${m.attachment?.name ? `: "${m.attachment.name}"` : ''}]`;
          } else if (isSticker) {
            text = `[Sent Sticker: "${m.attachment?.name || 'Sticker'}"]`;
          } else if (isGif) {
            text = `[Sent GIF animation: "${m.attachment?.name || 'GIF'}"]`;
          } else if (m.attachment?.type === 'document') {
            text = `[Shared Document: "${m.attachment.name}"]`;
          }

          return {
            text,
            sender: m.sender,
            senderName: m.senderName,
            date: m.date || getMessageDateKey(m),
            timestamp: m.timestamp,
            isEvent: m.isEvent,
            eventTitle: m.eventTitle,
          };
        }),
        normalizedStart,
        normalizedEnd,
        settings,
        userProfile,
        (status) => setProgressStatus(status)
      );
      setNote(diaryEntry);
    } catch (error) {
      console.error("Diary generation failed", error);
    } finally {
      setIsGenerating(false);
      setProgressStatus('');
    }
  };

  const headerTitle = isCustomSelection
    ? 'Save to Diary'
    : !isMultiDay
      ? `${chat.name}'s Diary`
      : daysDiff >= 6 && daysDiff <= 8
        ? `${chat.name}'s Weekly Chronicle`
        : `${chat.name}'s Recollection of Events`;

  return (
    <div className="fixed inset-0 h-[100dvh] z-[80] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4 overscroll-contain">
      <div className="app-panel border app-border shadow-2xl rounded-xl w-full max-w-[440px] max-h-[90dvh] flex flex-col overflow-hidden text-primary animate-in fade-in zoom-in-95 duration-150">
        <div className="app-header border-b app-border px-3.5 sm:px-4 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#21c063]/10 text-[#21c063] flex items-center justify-center shrink-0">
              <Sparkles size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="text-[calc(var(--msg-font-size)+1px)] font-semibold truncate">
                {headerTitle}
              </h3>
              <p className="text-[calc(var(--msg-font-size)-3px)] text-secondary truncate">
                {formatDateRangeLabel(normalizedStart, normalizedEnd)} · {capturedMessages.length} message{capturedMessages.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          <button aria-label="Close diary" onClick={onCancel} className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-secondary transition-colors shrink-0">
            <X size={18} />
          </button>
        </div>

        <div className="p-3.5 sm:p-4 space-y-3.5 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div>
            <label className="text-[calc(var(--msg-font-size)-3px)] text-secondary uppercase font-bold tracking-wider mb-1 block">
              {isMultiDay ? 'Recollection Title' : 'Diary Entry Title'}
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. A rainy day together, Unspoken feelings"
              className="w-full bg-[#f0f2f5] dark:bg-[#202c33] border app-border rounded-lg px-3 py-2 text-[calc(var(--msg-font-size)-1px)] outline-none focus:border-[#21c063] transition-colors"
            />
          </div>

          {!isCustomSelection && (
            <div>
              <label className="text-[calc(var(--msg-font-size)-3px)] text-secondary uppercase font-bold tracking-wider mb-1 block">
                Span End Date (Single day, weekly, or multi-day range)
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="w-full bg-[#f0f2f5] dark:bg-[#202c33] border app-border rounded-lg px-3 py-2 text-[calc(var(--msg-font-size)-1px)] outline-none focus:border-[#21c063] transition-colors"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[calc(var(--msg-font-size)-3px)] text-secondary uppercase font-bold tracking-wider">
                {isMultiDay ? 'Journal Recollection' : 'Secret Journal Entry'}
              </label>
              <button
                onClick={handleGenerateDiary}
                disabled={isGenerating || capturedMessages.length === 0}
                className="flex items-center gap-1.5 text-[calc(var(--msg-font-size)-2.5px)] text-[#21c063] font-semibold bg-[#21c063]/10 hover:bg-[#21c063]/20 border border-[#21c063]/30 px-2.5 py-1 rounded-full transition-all disabled:opacity-50 disabled:pointer-events-none active:scale-95"
              >
                {isGenerating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {note ? (isMultiDay ? 'Regenerate Recollection' : 'Regenerate AI Diary') : (isMultiDay ? 'Generate Recollection' : 'Generate AI Diary')}
              </button>
            </div>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  isMultiDay
                    ? `Looking back over these past days...\n\nClick "Generate Recollection" above to have ${chat.name} write a thoughtful, intimate recollection across our shared days, weaving key highlights, shared laughs, and unspoken thoughts into a cohesive journal.`
                    : `Dear Diary...\n\nClick "Generate AI Diary" above to have ${chat.name} write an intimate, first-person journal entry reflecting on today's conversation and private feelings.`
                }
                rows={6}
                className="w-full bg-[#fffdfa] dark:bg-[#111b21] border border-[#e2d9cb] dark:border-[#222e35] rounded-lg p-3 text-[calc(var(--msg-font-size)-1px)] italic leading-relaxed text-primary shadow-inner outline-none focus:border-[#21c063] resize-none transition-colors"
              />
              {isGenerating && progressStatus && (
                <p className="mt-1.5 text-[11px] text-[#00a884] font-medium flex items-center gap-1.5">
                  <Loader2 size={11} className="animate-spin shrink-0" />
                  <span>{progressStatus}</span>
                </p>
              )}
          </div>

          <button
            onClick={handleSave}
            className="w-full bg-[#21c063] hover:bg-[#008f6f] text-white font-medium py-2.5 rounded-lg transition-all flex items-center justify-center gap-2 shadow-sm active:scale-[0.98]"
          >
            <Save size={16} /> {isMultiDay ? "Save Recollection to Persona's Journal" : "Save to Persona's Diary"}
          </button>
        </div>
      </div>
    </div>
  );
};

const formatMessageText = (text: string) => {
  if (!text) return null;
  // Match WhatsApp & Standard Markdown: ```code```, `code`, **bold**, *bold*, _italics_, ~~strikethrough~~, ~strikethrough~, [text](url)
  const parts = text.split(/(```[\s\S]*?```|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_|~~[^~]+~~|~[^~]+~|\[[^\]]+\]\([^)]+\))/g);
  
  return parts.map((part, index) => {
    if (part.startsWith('```') && part.endsWith('```')) {
      return <code key={index} className="font-mono bg-black/5 dark:bg-white/10 px-1.5 py-0.5 rounded text-[calc(var(--msg-font-size)-1.5px)] text-[#21c063] block my-1 whitespace-pre-wrap">{part.slice(3, -3)}</code>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index} className="font-mono bg-black/5 dark:bg-white/10 px-1 py-0.5 rounded text-[calc(var(--msg-font-size)-1.5px)] text-[#21c063]">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index} className="font-bold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <strong key={index} className="font-bold">{part.slice(1, -1)}</strong>;
    }
    if (part.startsWith('_') && part.endsWith('_')) {
      return <em key={index} className="italic">{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('~~') && part.endsWith('~~')) {
      return <del key={index} className="line-through text-secondary">{part.slice(2, -2)}</del>;
    }
    if (part.startsWith('~') && part.endsWith('~')) {
      return <del key={index} className="line-through text-secondary">{part.slice(1, -1)}</del>;
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      return <a key={index} href={linkMatch[2]} target="_blank" rel="noopener noreferrer" className="text-[#53bdeb] hover:underline cursor-pointer" onClick={(e) => e.stopPropagation()}>{linkMatch[1]}</a>;
    }
    return <span key={index}>{part}</span>;
  });
};

const MessageDeliveryStatus = ({ message, onRetry, disabled }: { message: Message; onRetry?: (messageId: string) => void; disabled?: boolean }) => {
  if (message.status === 'failed') return <button type="button" aria-label="Message not sent. Retry" title="Message not sent. Tap to retry" disabled={disabled || !onRetry}
    className="relative inline-flex shrink-0 rounded-full before:absolute before:-inset-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ea4f62] disabled:opacity-50"
    onTouchStart={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); onRetry?.(message.id); }}><CircleAlert size={16} className="fill-[#ea4f62] text-white" /></button>;
  return <span className={`${message.status === 'read' ? 'text-[#53bdeb]' : 'text-secondary'} animate-status-tick`}>
    {message.status === 'pending' ? <Clock size={13} aria-label="Waiting to send" className="text-secondary/70 animate-pulse" /> : message.status === 'sent' ? <Check size={16} /> : <CheckCheck size={16} />}
  </span>;
};

const BubbleTail: React.FC<{ isMe: boolean }> = ({ isMe }) => (
  <svg
    viewBox="0 0 9 13"
    width="9"
    height="13"
    aria-hidden="true"
    shapeRendering="geometricPrecision"
    className={`pointer-events-none select-none absolute top-0 z-10 ${isMe ? '-right-[8px]' : '-left-[8px]'}`}
  >
    <path
      d={
        isMe
          ? 'M 0 0 L 7.2 0 C 8.55 0 9.1 0.95 8.32 1.92 C 6.55 4.1 1.85 8.15 1 12.6 L 0 11.0 Z'
          : 'M 9 0 L 1.8 0 C 0.45 0 -0.1 0.95 0.68 1.92 C 2.45 4.1 7.15 8.15 8 12.6 L 9 11.0 Z'
      }
      fill={isMe ? 'var(--bubble-me)' : 'var(--bubble-other)'}
    />
  </svg>
);

const formatMessageForCopy = (message: Message, chatName?: string): string => {
  if (message.call) {
    const started = message.call.startedAt || message.timestampEpoch;
    const when = started ? new Date(started).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const detail = message.call.outcome === 'failed'
      ? message.call.failureReason || 'Could not connect'
      : message.call.outcome === 'cancelled'
        ? 'Cancelled'
        : formatCallDuration(message.call.duration);
    const header = `[Voice call${when ? ` · ${when}` : ''} · ${detail}]`;
    const body = message.call.summary
      ? message.call.summary
      : message.call.transcript?.length
        ? callTranscript(message.call.transcript, chatName || 'Persona')
        : '';
    return body ? `${header}\n${body}` : header;
  }
  if (message.isEvent) {
    const trimmedText = (message.text || '').trim();
    const title = message.eventTitle?.trim() || (trimmedText ? trimmedText.split(/\s+/).slice(0, 5).join(' ') : 'Event');
    return trimmedText && trimmedText !== title ? `[Event: ${title}] ${trimmedText}` : `[Event: ${title}]`;
  }
  return message.text || '';
};

const MessageBubble = React.memo<{ 
  message: Message; 
  highlight?: boolean; 
  isGroup?: boolean; 
  chatName?: string;
  chatAvatar?: string;
  onReply?: (message: Message) => void;
  onRetry?: (messageId: string) => void;
  retryDisabled?: boolean;
  selected?: boolean;
  showReactionTray?: boolean;
  onToggleSelect?: (message: Message) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  selectionMode?: boolean;
  isConsecutive?: boolean;
  isRecent?: boolean;
  onOpenImage?: (src: string, caption?: string, senderName?: string, timestamp?: string, isVideo?: boolean) => void;
}>(({ message, highlight, isGroup, chatName, chatAvatar, onReply, onRetry, retryDisabled, selected, showReactionTray, onToggleSelect, onToggleReaction, selectionMode, isConsecutive, isRecent, onOpenImage }) => {
  const isMe = message.sender === 'me';
  const nameColor = isGroup && !isMe ? MEMBER_COLORS[Math.abs(message.senderName?.length || 0) % MEMBER_COLORS.length] : '';
  const hasAttachment = !!message.attachment || !!message.image || !!message.mediaId || !!message.voiceAttachment || !!message.voiceMediaId;
  const [mediaData, setMediaData] = useState<string | null>(null);
  const [voiceData, setVoiceData] = useState<string | null>(null);
  const [isEventExpanded, setIsEventExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const didSwipeRef = useRef(false);
  const dragStartX = useRef<number | null>(null);
  const dragStartY = useRef<number | null>(null);
  const hasTriggeredThreshold = useRef(false);
  const lastTap = useRef(0);
  const holdTimerRef = useRef<any>(null);
  const isHoldTriggered = useRef(false);

  // Dedicated Mobile Touch & Gesture Tracking
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const isTouchActiveRef = useRef(false);
  const isVerticalScrollRef = useRef(false);
  const isHorizontalDragRef = useRef(false);

  // --- Mobile Touch Handlers ---
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    didSwipeRef.current = false;
    isTouchActiveRef.current = true;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    isVerticalScrollRef.current = false;
    isHorizontalDragRef.current = false;
    hasTriggeredThreshold.current = false;
    isHoldTriggered.current = false;

    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
    }

    holdTimerRef.current = setTimeout(() => {
      isHoldTriggered.current = true;
      if (onToggleSelect) {
        onToggleSelect(message);
        triggerHaptic('selection');
      }
    }, 420);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;
    const distance = Math.hypot(deltaX, deltaY);

    // Cancel hold timer if finger moved beyond micro-jitter threshold (14px)
    if (distance > 14 && holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    // Directional locking
    if (!isVerticalScrollRef.current && !isHorizontalDragRef.current) {
      // If moving predominantly vertically: lock to vertical scrolling
      if (Math.abs(deltaY) > 8 && Math.abs(deltaY) > Math.abs(deltaX)) {
        isVerticalScrollRef.current = true;
        return;
      }
      // If swiping right and not in selectionMode: lock to horizontal reply swipe
      if (deltaX > 10 && deltaX > Math.abs(deltaY) * 1.2 && onReply && !selectionMode) {
        isHorizontalDragRef.current = true;
      }
    }

    // Apply horizontal drag translation if locked
    if (isHorizontalDragRef.current && onReply && !selectionMode) {
      const damped = Math.min(Math.max(0, deltaX - 10) * 0.46, 55);
      setDragOffset(damped);

      if (damped >= 36 && !hasTriggeredThreshold.current) {
        hasTriggeredThreshold.current = true;
        triggerHaptic('threshold');
      } else if (damped < 36 && hasTriggeredThreshold.current) {
        hasTriggeredThreshold.current = false;
      }
    }
  };

  const handleTouchEnd = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    if (dragOffset >= 36 && onReply && !selectionMode) {
      didSwipeRef.current = true;
      onReply({
        ...message,
        senderName: message.senderName || (isMe ? 'You' : (!isGroup ? chatName : undefined))
      });
    }

    setDragOffset(0);
    touchStartRef.current = null;
    isVerticalScrollRef.current = false;
    isHorizontalDragRef.current = false;
    hasTriggeredThreshold.current = false;

    // Suppress synthetic mouse events on touch devices
    setTimeout(() => {
      isTouchActiveRef.current = false;
    }, 350);
  };

  const handleTouchCancel = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setDragOffset(0);
    touchStartRef.current = null;
    isVerticalScrollRef.current = false;
    isHorizontalDragRef.current = false;
    hasTriggeredThreshold.current = false;

    setTimeout(() => {
      isTouchActiveRef.current = false;
    }, 350);
  };

  // --- Desktop Mouse Handlers ---
  const handleMouseDown = (e: React.MouseEvent) => {
    if (isTouchActiveRef.current || e.button !== 0) return;
    didSwipeRef.current = false;
    dragStartX.current = e.clientX;
    dragStartY.current = e.clientY;
    hasTriggeredThreshold.current = false;
    isHoldTriggered.current = false;

    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
    }

    holdTimerRef.current = setTimeout(() => {
      isHoldTriggered.current = true;
      if (onToggleSelect) {
        onToggleSelect(message);
        triggerHaptic('selection');
      }
    }, 420);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isTouchActiveRef.current || dragStartX.current === null) return;
    const diffX = e.clientX - dragStartX.current;
    const diffY = e.clientY - (dragStartY.current || e.clientY);

    if (Math.hypot(diffX, diffY) > 8 && holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    // Pull right to reply
    if (diffX > 0 && onReply && !selectionMode) {
      const damped = Math.min(diffX * 0.44, 55);
      setDragOffset(damped);
      if (damped >= 36 && !hasTriggeredThreshold.current) {
        hasTriggeredThreshold.current = true;
        triggerHaptic('threshold');
      } else if (damped < 36 && hasTriggeredThreshold.current) {
        hasTriggeredThreshold.current = false;
      }
    }
  };

  const handleMouseUpOrLeave = () => {
    if (isTouchActiveRef.current) return;
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (dragOffset >= 36 && onReply && !selectionMode) {
      didSwipeRef.current = true;
      onReply({
        ...message,
        senderName: message.senderName || (isMe ? 'You' : (!isGroup ? chatName : undefined))
      });
    }
    setDragOffset(0);
    dragStartX.current = null;
    dragStartY.current = null;
    hasTriggeredThreshold.current = false;
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isTouchActiveRef.current && onToggleSelect) {
      onToggleSelect(message);
    }
  };

  const handleBubbleClick = (e: React.MouseEvent) => {
    if (didSwipeRef.current) { didSwipeRef.current = false; e.stopPropagation(); return; }
    if (isHoldTriggered.current) {
      isHoldTriggered.current = false;
      e.stopPropagation();
      return;
    }
    if (dragOffset > 5) {
      e.stopPropagation();
      return;
    }
    if (!onToggleSelect) return;
    const now = Date.now();
    if (now - lastTap.current < 300) {
      // Double Tap Detected
      e.stopPropagation();
      onToggleSelect(message);
      lastTap.current = 0;
    } else {
      lastTap.current = now;
      if (selectionMode) {
        e.stopPropagation();
        onToggleSelect(message);
      }
    }
  };

  const gestureProps = {
    onTouchStart: handleTouchStart,
    onTouchMove: handleTouchMove,
    onTouchEnd: handleTouchEnd,
    onTouchCancel: handleTouchCancel,
    onMouseDown: handleMouseDown,
    onMouseMove: handleMouseMove,
    onMouseUp: handleMouseUpOrLeave,
    onMouseLeave: handleMouseUpOrLeave,
    onContextMenu: handleContextMenu,
  };

  useEffect(() => {
    let isMounted = true;
    const loadMedia = async () => {
      const mediaId = message.mediaId || message.attachment?.mediaId;
      if (mediaId) {
        try {
          const data = await getMedia(mediaId);
          if (data && isMounted) setMediaData(data);
        } catch (err) {
          console.error("Error loading media from IndexedDB", err);
        }
      }
      const voiceId = message.voiceMediaId || message.voiceAttachment?.mediaId;
      if (voiceId) {
        try {
          const vData = await getMedia(voiceId);
          if (vData && isMounted) setVoiceData(vData);
        } catch (err) {
          console.error("Error loading voice note from IndexedDB", err);
        }
      }
    };
    loadMedia();
    return () => { isMounted = false; };
  }, [message.mediaId, message.attachment?.mediaId, message.voiceMediaId, message.voiceAttachment?.mediaId]);

  const mediaSrc = mediaData || message.image || message.attachment?.data || null;
  const voiceSrc = voiceData || message.voiceAttachment?.data || (message.attachment?.type === 'audio' ? mediaSrc : null);
  const isRealVideoMessage = Boolean(
    message.attachment?.type === 'video' && !message.isGif && !message.attachment?.isGif && !message.isSticker
  );
  const isGifMessage = Boolean(
    !isRealVideoMessage && (
      message.isGif ||
      message.attachment?.isGif ||
      (mediaSrc && message.attachment?.name && /\.gif$/i.test(message.attachment.name))
    )
  );
  const hasImage = Boolean(mediaSrc && message.attachment?.type !== 'audio');
  const hasVoice = Boolean(voiceSrc);
  const isMediaMessage = hasImage || isRealVideoMessage;

  if (message.call) {
    return (
      <div
        className={`flex ${message.sender === 'me' ? 'justify-end' : 'justify-start'} my-2 px-3 py-0.5 select-none transition-colors duration-150 ${selected ? 'bg-[#21c063]/20 dark:bg-white/10 selection-highlight' : ''} ${selectionMode && !selected ? 'opacity-85' : 'opacity-100'}`}
        onClick={() => {
          if (selectionMode && onToggleSelect) onToggleSelect(message);
        }}
      >
        <div
          {...gestureProps}
          onClick={(e) => {
            if (isHoldTriggered.current) {
              isHoldTriggered.current = false;
              e.stopPropagation();
              return;
            }
            if (selectionMode && onToggleSelect) {
              e.preventDefault();
              e.stopPropagation();
              onToggleSelect(message);
            }
          }}
          className={`call-history-card cursor-pointer transition-all duration-150 ${selected ? 'ring-2 ring-[#21c063] scale-[1.01] shadow-md' : ''}`}
          style={{ touchAction: 'pan-y' }}
          data-call-card="true"
        >
          <span className="call-history-icon"><Phone size={22} /></span>
          <div className="call-history-body">
            <strong>Voice call</strong>
            <p>{message.call.outcome === 'failed' ? message.call.failureReason || 'Could not connect' : message.call.outcome === 'cancelled' ? 'Cancelled' : formatCallDuration(message.call.duration)}{message.call.diary === 'pending' ? ' · Diary pending' : message.call.diary === 'saved' ? ' · Saved to diary' : ''}</p>
            {(message.call.startedAt || message.timestampEpoch) && <div className="call-history-date">{new Date(message.call.startedAt || message.timestampEpoch!).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div>}
            {message.call.transcript?.length ? (
              <details
                className="call-history-details"
                onClick={(e) => {
                  if (selectionMode) {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleSelect?.(message);
                  }
                }}
              >
                <summary>View transcript</summary>
                <div>{callTranscript(message.call.transcript, chatName || 'Persona')}</div>
              </details>
            ) : null}
            {message.call.summary && (
              <details
                className="call-history-details"
                onClick={(e) => {
                  if (selectionMode) {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleSelect?.(message);
                  }
                }}
              >
                <summary>View summary</summary>
                <div>{message.call.summary}</div>
              </details>
            )}
          </div>
          <time>{message.timestamp}</time>
        </div>
      </div>
    );
  }
  if (message.isEvent) {
    const trimmedText = message.text ? message.text.trim() : '';
    const displayTitle = message.eventTitle || (
      trimmedText 
        ? (trimmedText.split(/\s+/).slice(0, 5).join(' ') + (trimmedText.split(/\s+/).length > 5 ? '...' : '')) 
        : 'Event'
    );
    // Don't duplicate text if description is identical to the title
    const hasDistinctDescription = Boolean(trimmedText && trimmedText !== displayTitle);
    const isLongDescription = Boolean(trimmedText && trimmedText.length > 75);

    return (
      <div
        className={`flex justify-center w-full my-2.5 px-3 py-0.5 select-none transition-colors duration-150 ${selected ? 'bg-[#21c063]/20 dark:bg-white/10 selection-highlight' : ''} ${selectionMode && !selected ? 'opacity-85' : 'opacity-100'}`}
        onClick={() => {
          if (selectionMode && onToggleSelect) onToggleSelect(message);
        }}
      >
        <div 
          {...gestureProps}
          onClick={(e) => {
            if (isHoldTriggered.current) {
              isHoldTriggered.current = false;
              e.stopPropagation();
              return;
            }
            if (selectionMode && onToggleSelect) {
              e.stopPropagation();
              onToggleSelect(message);
              return;
            }
            if (isLongDescription) setIsEventExpanded(prev => !prev);
          }}
          style={{ touchAction: 'pan-y' }}
          data-event-card="true"
          className={`relative overflow-hidden transition-all duration-150 cursor-pointer ${
            selected ? 'ring-2 ring-[#21c063] scale-[1.01] shadow-md' : ''
          } bg-[#ffffff] dark:bg-[#1f2c34] border border-black/10 dark:border-white/10 rounded-xl p-3.5 shadow-sm w-full max-w-[340px] sm:max-w-[380px] text-left`}
        >
          {/* Header Tag */}
          <div className="flex items-center gap-1.5 text-[#00a884] dark:text-[#25d366] text-[11px] font-semibold uppercase tracking-wider mb-1">
            <Calendar size={13} strokeWidth={2.5} />
            <span>Event</span>
          </div>

          {/* Event Title */}
          <h4 className="font-semibold text-[calc(var(--msg-font-size))] text-primary leading-snug">
            {displayTitle}
          </h4>

          {/* Attached Image if any */}
          {mediaSrc && (
            <div className="mt-2 rounded-lg overflow-hidden border border-black/10 dark:border-white/10">
              <img 
                src={mediaSrc} 
                alt="Event" 
                onClick={(e) => {
                  e.stopPropagation();
                  if (selectionMode && onToggleSelect) {
                    onToggleSelect(message);
                  } else if (onOpenImage) {
                    onOpenImage(mediaSrc, trimmedText, displayTitle, message.timestamp);
                  }
                }}
                className="w-full max-h-[200px] object-cover cursor-pointer hover:opacity-95 transition-opacity" 
              />
            </div>
          )}

          {/* Scenario Description */}
          {hasDistinctDescription && (
            <div className="mt-1.5">
              <p 
                className={`text-[calc(var(--msg-font-size)-1px)] text-secondary leading-relaxed ${
                  !isEventExpanded && isLongDescription ? 'line-clamp-2' : ''
                }`}
              >
                {trimmedText}
              </p>
              
              {/* Expand / Collapse Toggle */}
              {isLongDescription && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (selectionMode && onToggleSelect) {
                      onToggleSelect(message);
                    } else {
                      setIsEventExpanded(prev => !prev);
                    }
                  }}
                  className="text-[12px] text-[#00a884] dark:text-[#25d366] hover:underline font-medium mt-1 inline-block"
                >
                  {isEventExpanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </div>
          )}

          {/* Timestamp footer */}
          <div className="text-[11px] text-secondary/70 text-right mt-2">
            {message.timestamp}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div 
      className={`flex w-full group/bubble px-1 relative ${isConsecutive ? 'py-[1px]' : 'pt-[5px] pb-[1px]'} transition-colors duration-150 ${selected ? 'bg-[#21c063]/20 dark:bg-white/10 selection-highlight' : ''} ${selectionMode && !selected ? 'opacity-85' : 'opacity-100'} ${isMe ? 'justify-end' : 'justify-start'}`}
      onClick={() => {
        if (selectionMode && onToggleSelect) {
          onToggleSelect(message);
        }
      }}
    >
      {/* Swipe to reply reveal indicator */}
      {dragOffset > 0 && (
        <div 
          className="absolute left-2 self-center flex items-center justify-center w-8 h-8 rounded-full bg-[#21c063]/20 text-[#21c063] transition-transform duration-75 pointer-events-none z-10"
          style={{
            transform: `scale(${Math.min(dragOffset / 36, 1.2)}) rotate(${Math.min(dragOffset * 3, 180)}deg)`,
            opacity: Math.min(dragOffset / 20, 1)
          }}
        >
          <CornerDownLeft size={18} />
        </div>
      )}

      {!isMe && onReply && !selectionMode && (
        <button 
          onClick={() => onReply({
            ...message,
            senderName: message.senderName || (!isGroup ? chatName : undefined)
          })} 
          className="hidden md:block opacity-0 group-hover/bubble:opacity-100 p-2 text-secondary hover:text-primary transition-opacity mr-1 self-center scale-x-[-1] touch-btn"
        >
          <CornerDownLeft size={18} />
        </button>
      )}

      {/* Transparent Sticker Rendering */}
      {message.isSticker ? (
        <div 
          {...gestureProps}
          className={`sticker-message-container p-1 cursor-pointer touch-bubble relative ${isRecent ? 'animate-bubble-enter' : ''} ${selected ? 'scale-[1.03] ring-2 ring-[#21c063] rounded-2xl p-2' : ''}`}
          style={{
            transform: dragOffset > 0 ? `translateX(${dragOffset}px)` : undefined,
            transition: dragOffset === 0 ? 'transform 200ms var(--ease-micro), scale 150ms ease' : 'none',
            touchAction: 'pan-y'
          }}
          onClick={(e) => {
            if (isHoldTriggered.current) {
              isHoldTriggered.current = false;
              e.stopPropagation();
              return;
            }
            if (selectionMode && onToggleSelect) {
              e.stopPropagation();
              onToggleSelect(message);
            } else if (onOpenImage && mediaSrc) {
              e.stopPropagation();
              onOpenImage(mediaSrc, undefined, isMe ? 'You' : (message.senderName || undefined), message.timestamp);
            }
          }}
        >
          {showReactionTray && onToggleReaction && (
            <ReactionTray
              onSelectReaction={(emoji) => {
                onToggleReaction(message.id, emoji);
                onToggleSelect?.(message);
              }}
              onClose={() => onToggleSelect?.(message)}
              currentReaction={message.reactions?.[0]}
              isMe={isMe}
            />
          )}

          {message.attachment?.type === 'video' ? (
            <video
              src={mediaSrc || ''}
              autoPlay
              loop
              muted
              playsInline
              className="sticker-message-img"
            />
          ) : (
            <img
              src={mediaSrc || ''}
              alt="Sticker"
              className="sticker-message-img"
              loading="lazy"
            />
          )}

          <div className="flex items-center gap-1 justify-end mt-1 px-1">
            {message.isStarred && (
              <Star size={11} className="text-amber-500 fill-amber-500 shrink-0 inline mr-0.5" />
            )}
            <span className="text-[10px] text-secondary font-medium bg-black/10 dark:bg-white/10 px-1.5 py-0.5 rounded-full">
              {message.timestamp}
            </span>
            {isMe && (
              <MessageDeliveryStatus message={message} onRetry={onRetry} disabled={retryDisabled} />
            )}
          </div>

          {/* Reaction Badge on Sticker */}
          {message.reactions && message.reactions.length > 0 && (
            <div
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (onToggleReaction) {
                  triggerHaptic('reaction');
                  onToggleReaction(message.id, message.reactions![0]);
                }
              }}
              className={`absolute -bottom-2 ${isMe ? 'right-2' : 'left-2'} z-20 flex items-center gap-0.5 bg-white dark:bg-[#1f2c34] border border-black/10 dark:border-white/10 rounded-full px-1.5 py-0.5 shadow-sm text-[12px] cursor-pointer hover:scale-110 active:scale-90 transition-transform animate-reaction-pop`}
              title="Reaction (click to toggle)"
            >
              <span>{message.reactions.join(' ')}</span>
            </div>
          )}
        </div>
      ) : (
        <div
          {...gestureProps}
          onClick={handleBubbleClick}
          className={`${
            isMediaMessage
              ? `media-message-bubble${isGifMessage ? ' is-gif' : ''}${hasVoice ? ' has-voice' : ''}`
              : (hasVoice ? 'w-auto max-w-[92%] sm:max-w-[88%] md:max-w-[540px] p-1' : 'max-w-[85%] sm:max-w-[75%] p-1')
          } wa-bubble relative transition-colors duration-200 select-none md:select-auto my-[1px] touch-bubble ${isRecent ? 'animate-bubble-enter' : ''} ${selected ? 'ring-2 ring-[#21c063] scale-[1.01] shadow-md z-30' : ''} ${highlight ? 'ring-2 ring-[#21c063]' : ''} ${!isConsecutive ? (isMe ? 'wa-bubble-tail-me' : 'wa-bubble-tail-other') : ''}`}
          style={{ 
            backgroundColor: isMe ? 'var(--bubble-me)' : 'var(--bubble-other)',
            transform: dragOffset > 0 ? `translateX(${dragOffset}px)` : undefined,
            transition: dragOffset === 0 ? 'transform 200ms var(--ease-micro), scale 150ms ease' : 'none',
            touchAction: 'pan-y',
            ...(isMediaMessage ? { width: 'fit-content' } : {})
          }}
        >
          {showReactionTray && onToggleReaction && (
            <ReactionTray
              onSelectReaction={(emoji) => {
                onToggleReaction(message.id, emoji);
                onToggleSelect?.(message);
              }}
              onClose={() => onToggleSelect?.(message)}
              currentReaction={message.reactions?.[0]}
              isMe={isMe}
            />
          )}

          {message.replyToMessage && (
            <div className="px-2.5 py-1.5 rounded-[10px] mb-1 border-l-4 text-[calc(var(--msg-font-size)-1.5px)] bg-black/5 dark:bg-black/20 overflow-hidden cursor-pointer"
                 style={{ borderLeftColor: message.replyToMessage.sender === 'me' ? '#53bdeb' : (nameColor || '#35a62e') }}>
               <div className="font-bold mb-0.5" style={{ color: message.replyToMessage.sender === 'me' ? '#53bdeb' : (nameColor || '#35a62e') }}>
                  {message.replyToMessage.sender === 'me' ? 'You' : (message.replyToMessage.senderName || (!isGroup ? chatName : 'Contact') || 'Contact')}
               </div>
               <div className="text-secondary truncate flex items-center gap-1.5">
                 {(message.replyToMessage.image || message.replyToMessage.attachment?.type === 'image') && (
                   <span className="inline-flex items-center gap-1 text-primary font-medium shrink-0">
                     <Camera size={13} className="text-secondary" />
                     <span>Photo</span>
                     {(message.replyToMessage.voiceAttachment || message.replyToMessage.voiceMediaId || message.replyToMessage.attachment?.type === 'audio') && (
                       <>
                         <span className="text-secondary">+</span>
                         <Mic size={13} className="text-[#21c063]" />
                         <span>Voice</span>
                       </>
                     )}
                   </span>
                 )}
                 {!(message.replyToMessage.image || message.replyToMessage.attachment?.type === 'image') && 
                  (message.replyToMessage.voiceAttachment || message.replyToMessage.attachment?.type === 'audio') && (
                   <span className="inline-flex items-center gap-1 text-primary font-medium shrink-0">
                     <Mic size={13} className="text-[#21c063]" />
                     <span>Voice message</span>
                   </span>
                 )}
                 <span className="truncate">
                   {message.replyToMessage.text || ((message.replyToMessage.image || message.replyToMessage.attachment?.type === 'image') ? '' : message.replyToMessage.attachment ? 'Attachment' : 'Message')}
                 </span>
               </div>
            </div>
          )}

          {isGroup && !isMe && message.senderName && !isConsecutive && (
            <div className="text-[calc(var(--msg-font-size)-1.5px)] font-bold mb-1 px-2 pt-1" style={{ color: nameColor }}>
              {message.senderName}
            </div>
          )}

          {isMediaMessage ? (
            <>
              <div 
                className="image-wrapper cursor-pointer group/img relative"
                onClick={(e) => {
                  if (isHoldTriggered.current) {
                    isHoldTriggered.current = false;
                    e.stopPropagation();
                    return;
                  }
                  if (selectionMode && onToggleSelect) {
                    e.stopPropagation();
                    onToggleSelect(message);
                    return;
                  }
                  e.stopPropagation();
                  onOpenImage?.(
                    mediaSrc,
                    message.text,
                    isMe ? 'You' : (message.senderName || undefined),
                    message.timestamp,
                    isRealVideoMessage
                  );
                }}
              >
                {isMe && message.status === 'failed' && onRetry && <button type="button" aria-label="Retry media message" disabled={retryDisabled}
                  className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 inline-flex min-h-11 items-center gap-2 rounded-full bg-black/60 px-5 py-2 text-white font-medium disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                  onTouchStart={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
                  onClick={event => { event.stopPropagation(); onRetry(message.id); }}><Upload size={20} />Retry</button>}
                {isRealVideoMessage ? (
                  <div className="relative overflow-hidden rounded-[11px] w-full mx-auto bg-black/20 group/vid" onClick={(e) => e.stopPropagation()}>
                    <video
                      src={mediaSrc}
                      controls
                      playsInline
                      className="w-full h-auto max-h-[260px] sm:max-h-[300px] object-cover rounded-[11px]"
                    />
                    <button
                      type="button"
                      aria-label="Expand video"
                      title="Expand video"
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-white opacity-0 group-hover/vid:opacity-100 transition-opacity hover:bg-black/80 cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenImage?.(
                          mediaSrc,
                          message.text,
                          isMe ? 'You' : (message.senderName || undefined),
                          message.timestamp,
                          true
                        );
                      }}
                    >
                      <Maximize2 size={16} />
                    </button>
                  </div>
                ) : isGifMessage ? (
                  <div className="relative overflow-hidden rounded-[11px] max-w-[186px] sm:max-w-[220px] max-h-[180px] sm:max-h-[215px] mx-auto">
                    {message.attachment?.type === 'video' ? (
                      <video
                        src={mediaSrc}
                        autoPlay
                        loop
                        muted
                        playsInline
                        disablePictureInPicture
                        className="w-full h-auto max-h-[180px] sm:max-h-[215px] object-cover rounded-[11px]"
                      />
                    ) : (
                      <img
                        src={mediaSrc}
                        alt="GIF"
                        className="w-full h-auto max-h-[180px] sm:max-h-[215px] object-cover rounded-[11px]"
                        loading="lazy"
                      />
                    )}
                    <span className="absolute bottom-1.5 left-1.5 bg-black/60 text-white text-[9.5px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider backdrop-blur-xs select-none">
                      GIF
                    </span>
                  </div>
                ) : (
                  <img
                    src={mediaSrc}
                    alt="Sent photo"
                    className="transition-transform duration-200 group-hover/img:scale-[1.01]"
                    loading="lazy"
                  />
                )}
              </div>

              {/* Attached Voice Note directly beneath image inside the same bubble */}
              {hasVoice && (
                <div className="w-full min-w-0 px-0.5 pt-1.5 pb-0.5 overflow-hidden">
                  <VoiceNotePlayer
                    src={voiceSrc!}
                    seedId={`${message.id}-attached-voice`}
                    initialDuration={message.voiceDuration}
                    transcript={message.audioTranscript}
                    isMe={isMe}
                    avatar={isMe ? undefined : chatAvatar}
                    senderName={isMe ? 'You' : (message.senderName || 'Voice Note')}
                    compact
                  />
                </div>
              )}

              {message.text ? (
                <div className="caption-text flex flex-col relative w-full">
                  <p className="text-primary whitespace-pre-wrap break-words pb-1 leading-[1.35]">
                    {formatMessageText(message.text)}
                    {'\u200B'}
                    <span
                      className="inline-block select-none pointer-events-none"
                      style={{ width: `${(isMe ? 62 : 42) + (message.isStarred ? 14 : 0)}px`, height: '14px' }}
                      aria-hidden="true"
                    />
                  </p>
                  <div className="flex items-center gap-1 self-end absolute bottom-1 right-2">
                    {message.isStarred && (
                      <Star size={11} className="text-amber-500 fill-amber-500 shrink-0 inline mr-0.5" />
                    )}
                    <span className="text-[calc(var(--msg-font-size)-4.5px)] text-secondary uppercase whitespace-nowrap font-medium">{message.timestamp}</span>
                    {isMe && (
                      <MessageDeliveryStatus message={message} onRetry={onRetry} disabled={retryDisabled} />
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1 self-end mt-1 mb-0.5 mr-1.5">
                  {message.isStarred && (
                    <Star size={11} className="text-amber-500 fill-amber-500 shrink-0 inline mr-0.5" />
                  )}
                  <span className="text-[calc(var(--msg-font-size)-4.5px)] text-secondary uppercase whitespace-nowrap font-medium">{message.timestamp}</span>
                  {isMe && (
                    <MessageDeliveryStatus message={message} onRetry={onRetry} disabled={retryDisabled} />
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              {message.attachment?.type === 'document' && (
                <div className="p-2 flex items-center gap-3 bg-black/5 dark:bg-black/20 rounded-[10px] mb-1 border border-black/5 hover:bg-black/10 transition-colors cursor-pointer group">
                  <div className="w-12 h-12 bg-[#21c063] rounded-lg flex items-center justify-center text-white shadow-sm shrink-0 group-hover:scale-105 transition-transform">
                    <FileText size={24} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[calc(var(--msg-font-size)-0.5px)] text-primary font-medium truncate">{message.attachment.name}</p>
                    <p className="text-[calc(var(--msg-font-size)-2.5px)] text-secondary uppercase font-bold tracking-tighter">Document</p>
                  </div>
                  <Download size={20} className="text-secondary cursor-pointer hover:text-[#21c063] transition-colors" />
                </div>
              )}

              {(message.attachment?.type === 'audio' || hasVoice) && (
                <div className="p-1 pb-0 w-full">
                  <VoiceNotePlayer
                    src={voiceSrc || mediaSrc || message.attachment?.data || ''}
                    seedId={message.id}
                    initialDuration={message.voiceDuration}
                    transcript={isMe ? message.audioTranscript : (message.audioTranscript || message.text)}
                    rli={isMe ? message.text : undefined}
                    isMe={isMe}
                    avatar={isMe ? undefined : chatAvatar}
                    senderName={isMe ? 'You' : (message.senderName || 'Voice Note')}
                  />
                </div>
              )}

              {(() => {
                const isVoiceBubble = message.attachment?.type === 'audio' || hasVoice;
                const showOpenText = Boolean(message.text && !isVoiceBubble);
                return (
                  <div className="px-2 py-1 flex flex-col relative">
                    {showOpenText && (
                      <p className={`text-[length:var(--msg-font-size)] text-primary whitespace-pre-wrap break-words leading-[1.35] ${hasAttachment ? 'pt-0.5 pb-1' : 'pb-1'}`}>
                        {formatMessageText(message.text)}
                        {'\u200B'}
                        <span
                          className="inline-block select-none pointer-events-none"
                          style={{ width: `${(isMe ? 62 : 42) + (message.isStarred ? 14 : 0)}px`, height: '14px' }}
                          aria-hidden="true"
                        />
                      </p>
                    )}

                    <div className={`flex items-center gap-1 self-end ${showOpenText ? 'absolute bottom-1 right-2' : 'mt-1 mb-0.5 mr-1'}`}>
                      {message.isStarred && (
                        <Star size={11} className="text-amber-500 fill-amber-500 shrink-0 inline mr-0.5" />
                      )}
                      <span className="text-[calc(var(--msg-font-size)-4.5px)] text-secondary uppercase whitespace-nowrap font-medium">{message.timestamp}</span>
                      {isMe && (
                        <MessageDeliveryStatus message={message} onRetry={onRetry} disabled={retryDisabled} />
                      )}
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          {!isConsecutive && <BubbleTail isMe={isMe} />}

          {/* Reaction Badge on standard bubble */}
          {message.reactions && message.reactions.length > 0 && (
            <div
              onTouchStart={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (onToggleReaction) {
                  triggerHaptic('reaction');
                  onToggleReaction(message.id, message.reactions![0]);
                }
              }}
              className={`absolute -bottom-2.5 ${isMe ? 'right-2' : 'left-2'} z-20 flex items-center gap-0.5 bg-white dark:bg-[#1f2c34] border border-black/10 dark:border-white/10 rounded-full px-1.5 py-0.5 shadow-sm text-[12px] cursor-pointer hover:scale-110 active:scale-90 transition-transform animate-reaction-pop`}
              title="Reaction (click to toggle)"
            >
              <span>{message.reactions.join(' ')}</span>
            </div>
          )}
        </div>
      )}

      {isMe && onReply && !selectionMode && (
        <button 
          onClick={() => onReply({ ...message, senderName: 'You' })} 
          className="hidden md:block opacity-0 group-hover/bubble:opacity-100 p-2 text-secondary hover:text-primary transition-opacity ml-1 self-center touch-btn"
        >
          <CornerDownLeft size={18} />
        </button>
      )}
    </div>
  );
});

const TypingBubble: React.FC = () => (
  <div className="flex w-full px-1 py-[2px] justify-start mb-2">
    <div 
      className="p-1.5 wa-bubble relative transition-all duration-300 select-none wa-bubble-tail-other"
      style={{ backgroundColor: 'var(--bubble-other)' }}
    >
      <div className="dot-typing">
        <span></span>
        <span></span>
        <span></span>
      </div>
      <BubbleTail isMe={false} />
    </div>
  </div>
);

const RecordingAudioBubble: React.FC = () => (
  <div className="flex w-full px-1 py-[2px] justify-start mb-2 animate-fade-in">
    <div 
      className="px-3 py-1.5 wa-bubble relative transition-all duration-300 select-none wa-bubble-tail-other flex items-center gap-2"
      style={{ backgroundColor: 'var(--bubble-other)' }}
    >
      <Mic className="w-3.5 h-3.5 text-secondary animate-pulse" />
      <span className="text-[12.5px] text-secondary font-medium italic">recording audio...</span>
      <BubbleTail isMe={false} />
    </div>
  </div>
);

export const ChatWindow: React.FC<ChatWindowProps> = ({ 
  onCall,
  chat, 
  allChats, 
  onHeaderClick, 
  onDeleteChat, 
  onClearChat, 
  onToggleArchive,
  searchTerm, 
  setSearchTerm, 
  onBack, 
  onProfileClick, 
  onMetaAIClick, 
  onAddContact, 
  onReply, 
  onRetryMessage,
  onRetryRecentTurn,
  retryDisabled,
  onSaveMemory,
  onSavePermaMemory,
  onSendToDiary,
  onDeleteMessages, 
  onMarkAsRead, 
  onToggleReaction,
  onToggleStar,
  settings,
  userProfile,
  isMemorySyncing = false,
  onOpenWithMe,
  onOpenGames,
  onOpenCurator,
  onOpenWatch,
  onOpenTheater,
  onUpdateActivity,
  onEndActivity,
  onUpdateGame,
  onEndGame,
  onUpdateWatch,
  onEndWatch,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(80);
  useEffect(() => setVisibleCount(80), [chat?.id]);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [hasNewUnreadWhileScrolled, setHasNewUnreadWhileScrolled] = useState(false);
  const lastMessageCountRef = useRef(chat?.messages?.length || 0);
  const [recentMessageIds, setRecentMessageIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!recentMessageIds.size) return;
    const timer = window.setTimeout(() => setRecentMessageIds(new Set()), 240);
    return () => window.clearTimeout(timer);
  }, [recentMessageIds]);

  const presenceViewportRef = useRef<HTMLDivElement>(null);
  const presenceTextRef = useRef<HTMLSpanElement>(null);
  const [presenceOverflowPx, setPresenceOverflowPx] = useState(0);

  const presencePlainKey = !chat
    ? ''
    : chat.status === 'typing...' || chat.status === 'recording audio...' || chat.status === 'online'
      ? chat.status
      : chat.status === 'offline'
        ? `last seen today at ${chat.lastSeenTime || chat.messages.filter(m => m.sender === 'other').pop()?.timestamp || chat.lastMessageTime || '12:00 PM'}`.toLowerCase()
        : chat.isGroup
          ? `group:${(chat.memberIds || []).join(',')}`
          : (chat.status || '');

  React.useLayoutEffect(() => {
    const measure = () => {
      const viewport = presenceViewportRef.current;
      const textEl = presenceTextRef.current;
      if (!viewport || !textEl) {
        setPresenceOverflowPx(0);
        return;
      }
      const timeEl = textEl.querySelector('.chat-presence-time') as HTMLElement | null;
      const isNarrowViewport = typeof window !== 'undefined' && window.innerWidth < 768;
      const overhang = Math.ceil(textEl.scrollWidth - viewport.clientWidth);
      if (timeEl && (isNarrowViewport || overhang > 1)) {
        // Measure prefix width invariant to active transform/ancestors so the whole prefix leaves viewport
        // and only the time ("15:48") remains aligned cleanly at the left edge.
        const prefixWidth = Math.ceil(timeEl.getBoundingClientRect().left - textEl.getBoundingClientRect().left);
        const shiftToTime = Math.max(prefixWidth, overhang > 1 ? overhang + 2 : 0);
        setPresenceOverflowPx(shiftToTime > 0 ? shiftToTime : 0);
        return;
      }
      setPresenceOverflowPx(overhang > 1 ? overhang + 2 : 0);
    };

    measure();
    const viewport = presenceViewportRef.current;
    if (typeof ResizeObserver !== 'undefined' && viewport) {
      const ro = new ResizeObserver(measure);
      ro.observe(viewport);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [chat?.id, presencePlainKey]);

  const [showSearch, setShowSearch] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearMemoryOpts, setClearMemoryOpts] = useState<ClearChatMemoryOptions>({
    clearActiveMemory: false,
    clearPassiveMemory: false,
    clearDiaryMemories: false,
  });
  useEffect(() => {
    if (!showClearModal) {
      setClearMemoryOpts({ clearActiveMemory: false, clearPassiveMemory: false, clearDiaryMemories: false });
    }
  }, [showClearModal]);
  const [showDeleteMessagesModal, setShowDeleteMessagesModal] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [memoryCaptureDate, setMemoryCaptureDate] = useState<string | null>(null);
  const [memoryFromSelectionMessages, setMemoryFromSelectionMessages] = useState<Message[] | null>(null);
  const [permaCaptureDraft, setPermaCaptureDraft] = useState<{
    messageId: string;
    text: string;
    category: PermaMemoryCategory;
    tier: 'permanent' | 'temporary';
    eventDate: string;
    eventTime: string;
    recurrence: PermaMemoryRecurrence;
    pinned: boolean;
  } | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    items: LightboxGalleryItem[];
    initialIndex: number;
  } | null>(null);

  const inChatVisualItems = useMemo<LightboxGalleryItem[]>(() => {
    if (!chat) return [];
    const items: LightboxGalleryItem[] = [];
    for (const msg of chat.messages || []) {
      if (!msg || msg.isDeleted) continue;
      const inlineSrc = (msg.attachment?.data && msg.attachment.type !== 'audio')
        ? msg.attachment.data
        : (msg.image && !/^data:audio\//i.test(msg.image) ? msg.image : undefined);
      const mediaId = msg.mediaId || msg.attachment?.mediaId;
      const hasVisual =
        msg.attachment?.type === 'image' ||
        msg.attachment?.type === 'video' ||
        (Boolean(msg.image) && !/^data:audio\//i.test(msg.image || ''));
      if (!hasVisual || (!inlineSrc && !mediaId)) continue;
      items.push({
        id: msg.id,
        src: inlineSrc,
        mediaId,
        caption: msg.text && !['📷', '👾 GIF', '🎨 Sticker'].includes(msg.text.trim()) ? msg.text : undefined,
        senderName: msg.sender === 'me' ? 'You' : (msg.senderName || chat.name),
        timestamp: [msg.date, msg.timestamp].filter(Boolean).join(' · '),
        isVideo: msg.attachment?.type === 'video' && !msg.isGif && !msg.attachment?.isGif,
        isSticker: Boolean(msg.isSticker),
        isGif: Boolean(msg.isGif || msg.attachment?.isGif),
      });
    }
    return items;
  }, [chat]);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [retryModalState, setRetryModalState] = useState<{
    selectedIds: string[];
    selection: RetrySelectionResult;
    editedText: string;
    hint: string;
    error: string;
    submitting: boolean;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const retrySelection = useMemo(
    () => (chat ? resolveRetrySelection(chat.messages, selectedMessageIds) : { eligible: false, targetUserMessages: [], aiMessageIdsToRemove: [] }),
    [chat, selectedMessageIds]
  );

  useEffect(() => {
    if (!showMenu && !showSearch && !selectedMessageIds.length && !lightboxImage && !permaCaptureDraft) return;
    const dismiss = (event: Event) => {
      if (event.defaultPrevented || (event instanceof KeyboardEvent && event.key !== 'Escape')) return;
      event.preventDefault();
      if (lightboxImage) setLightboxImage(null);
      else if (permaCaptureDraft) setPermaCaptureDraft(null);
      else if (showMenu) setShowMenu(false);
      else if (selectedMessageIds.length) setSelectedMessageIds([]);
      else { setShowSearch(false); setSearchTerm(''); }
    };
    window.addEventListener('keydown', dismiss);
    window.addEventListener('wassap:back', dismiss);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('wassap:back', dismiss);
    };
  }, [showMenu, showSearch, selectedMessageIds.length, lightboxImage, setSearchTerm]);

  useEffect(() => {
    setSelectedMessageIds([]);
    setMemoryCaptureDate(null);
    setMemoryFromSelectionMessages(null);
    setRetryModalState(null);
    setRecentMessageIds(new Set());
    lastMessageCountRef.current = chat?.messages?.length || 0;
    setShowScrollBottom(false);
    setHasNewUnreadWhileScrolled(false);
  }, [chat?.id]);

  useEffect(() => {
    if (!chat?.messages) return;
    const currentCount = chat.messages.length;
    if (currentCount > lastMessageCountRef.current) {
      setRecentMessageIds(new Set(chat.messages.slice(lastMessageCountRef.current).map(message => message.id)));

      if (showScrollBottom) {
        setHasNewUnreadWhileScrolled(true);
      } else if (scrollRef.current) {
        scrollRef.current.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'end' });
      }
    } else {
      if (!showScrollBottom && scrollRef.current) {
        scrollRef.current.scrollIntoView({ behavior: 'auto', block: 'end' });
      }
    }
    lastMessageCountRef.current = currentCount;
  }, [chat?.messages?.length]);

  const handleScroll = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    const isFarFromBottom = scrollHeight - scrollTop - clientHeight > 140;
    setShowScrollBottom(isFarFromBottom);
    if (!isFarFromBottom) {
      setHasNewUnreadWhileScrolled(false);
    }
  };

  const scrollToBottom = () => {
    triggerHaptic('tap');
    if (scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'end' });
    }
    setHasNewUnreadWhileScrolled(false);
    setShowScrollBottom(false);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredMessages = useMemo(() => {
    if (!chat?.messages) return [];
    return chat.messages.filter(msg =>
      !searchTerm || (msg.text || '').toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [chat?.messages, searchTerm]);

  // Dynamic clock listener to automatically update relative date labels (e.g. Today -> Yesterday at midnight or on time changes)
  const [liveDateKey, setLiveDateKey] = useState(() => getAppDateKey(settings));
  useEffect(() => {
    const timer = setInterval(() => {
      const nextKey = getAppDateKey(settings);
      if (nextKey !== liveDateKey) {
        setLiveDateKey(nextKey);
      }
    }, 20000);
    return () => clearInterval(timer);
  }, [settings, liveDateKey]);

  const messageGroups = useMemo(() => {
    if (!chat) return [];

    try {
      // Heal all messages with strictly monotonic forward-flowing dates
      const healedList = resolveChatMessagesDates(filteredMessages, settings).slice(searchTerm ? 0 : -visibleCount);

      // Map strictly keyed by unique dateKey to mathematically eliminate duplicate date dividers
      const groupMap = new Map<string, { msg: Message; isConsecutive: boolean }[]>();

      healedList.forEach((msg, index) => {
        const dateKey = msg.date || 'old';
        const previousDateKey = index > 0 ? (healedList[index - 1].date || '') : '';

        const isConsecutive = (() => {
          if (index === 0) return false;
          const prevMsg = healedList[index - 1];
          if (msg.isEvent || prevMsg.isEvent) return false;
          if (msg.sender !== prevMsg.sender) return false;
          if (chat?.isGroup && msg.senderName !== prevMsg.senderName) return false;
          if (dateKey !== previousDateKey) return false;

          const currentMs = getMessageTimestampEpoch(msg, settings);
          const prevMs = getMessageTimestampEpoch(prevMsg, settings);
          return (currentMs - prevMs) < 120000; // 2 minutes
        })();

        if (!groupMap.has(dateKey)) {
          groupMap.set(dateKey, []);
        }
        groupMap.get(dateKey)!.push({ msg, isConsecutive });
      });

      return Array.from(groupMap.entries()).map(([dateKey, items]) => ({
        dateKey,
        items
      }));
    } catch (err) {
      console.error("Failsafe caught in messageGroups:", err);
      return [{
        dateKey: 'old',
        items: (searchTerm ? filteredMessages : filteredMessages.slice(-visibleCount)).map((msg, index) => ({
          msg,
          isConsecutive: index > 0 && filteredMessages[index - 1]?.sender === msg.sender
        }))
      }];
    }
  }, [filteredMessages, chat?.id, chat?.isGroup, settings, liveDateKey, visibleCount, searchTerm]);

  if (!chat) {
    return (
      <div className="flex-1 app-header flex flex-col items-center justify-center relative overflow-hidden transition-colors duration-300">
        <div className="flex gap-8 relative z-10 p-12 border rounded-xl app-border bg-[#f8f9fa] dark:bg-[#0b1014] shadow-sm">
          <div className="flex flex-col items-center gap-3 group cursor-pointer" onClick={onProfileClick}>
            <div className="w-20 h-20 rounded-2xl bg-black/5 dark:bg-white/5 flex items-center justify-center text-[#54656f] group-hover:bg-black/10 dark:group-hover:bg-white/10 transition-all active:scale-95">
              <User size={32} />
            </div>
            <span className="text-[calc(var(--msg-font-size)-0.5px)] text-secondary font-medium">Your Profile</span>
          </div>

          <div className="flex flex-col items-center gap-3 group cursor-pointer" onClick={onAddContact}>
            <div className="w-20 h-20 rounded-2xl bg-black/5 dark:bg-white/5 flex items-center justify-center text-[#54656f] group-hover:bg-black/10 dark:group-hover:bg-white/10 transition-all active:scale-95">
              <UserPlus size={32} />
            </div>
            <span className="text-[calc(var(--msg-font-size)-0.5px)] text-secondary font-medium">Add contact</span>
          </div>

          <div className="flex flex-col items-center gap-3 group cursor-pointer" onClick={onMetaAIClick}>
            <div className="w-20 h-20 rounded-2xl bg-black/5 dark:bg-white/5 flex items-center justify-center group-hover:bg-black/10 dark:group-hover:bg-white/10 transition-all active:scale-95">
              <div className="w-8 h-8 rounded-full border-[3px] p-[1px] bg-clip-border"
                style={{
                  background: 'linear-gradient(45deg, #00d2ff 0%, #3a7bd5 50%, #8e2de2 100%)',
                  borderColor: 'transparent'
                }}>
                <div className="w-full h-full rounded-full bg-[#f8f9fa] dark:bg-[#0b1014]"></div>
              </div>
            </div>
            <span className="text-[calc(var(--msg-font-size)-0.5px)] text-secondary font-medium">Ask Meta AI</span>
          </div>
        </div>
      </div>
    );
  }

  const getGroupMembersLabel = () => {
    if (chat.status === 'typing...') return <span className="text-secondary font-medium italic animate-pulse">typing...</span>;
    if (chat.status === 'recording audio...') {
      return (
        <span className="text-secondary font-medium italic animate-pulse flex items-center gap-1">
          <Mic className="w-3.5 h-3.5 inline animate-bounce" />
          recording audio...
        </span>
      );
    }
    if (!chat.isGroup || !chat.memberIds) {
      if (chat.status === 'online') {
        return <span className="text-[#21c063] dark:text-[#25d366] font-medium transition-colors">online</span>;
      }
      if (chat.status === 'offline') {
        const lastMsgTime = (chat.lastSeenTime || chat.messages.filter(m => m.sender === 'other').pop()?.timestamp || chat.lastMessageTime || '12:00 PM').toLowerCase();
        return (
          <>
            <span className="chat-presence-prefix">last seen today at </span>
            <span className="chat-presence-time">{lastMsgTime}</span>
          </>
        );
      }
      return chat.status || 'offline';
    }
    const names = chat.memberIds.map(id => allChats.find(c => id === c.id)?.name).filter(Boolean);
    return [...names, 'You'].join(', ');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 relative overflow-hidden transition-colors duration-300">
      {showDeleteModal && (
        <ConfirmationModal
          title={chat.isGroup ? "Exit group?" : "Delete this persona?"}
          message={chat.isGroup ? `Are you sure you want to exit and delete "${chat.name}"?` : `Are you sure you want to delete "${chat.name}"? This will remove the contact and all associated message history.`}
          confirmLabel={chat.isGroup ? "Exit" : "Delete"}
          onCancel={() => setShowDeleteModal(false)}
          onConfirm={() => {
            onDeleteChat();
            setShowDeleteModal(false);
          }}
        />
      )}

      {showClearModal && (
        <ConfirmationModal
          title="Reset chat messages?"
          message={`Are you sure you want to clear all messages in "${chat.name}"? This cannot be undone.`}
          confirmLabel="Clear Chat"
          onCancel={() => setShowClearModal(false)}
          onConfirm={() => {
            onClearChat(clearMemoryOpts);
            setShowClearModal(false);
          }}
        >
          <ClearChatMemoryOptionsBox
            chat={chat}
            options={clearMemoryOpts}
            onChange={setClearMemoryOpts}
          />
        </ConfirmationModal>
      )}

      {memoryCaptureDate && !chat.isGroup && onSaveMemory && (
        <DateMemoryModal
          key={chat.id}
          chat={chat}
          dateKey={memoryCaptureDate}
          onCancel={() => setMemoryCaptureDate(null)}
          onSave={(memory) => {
            onSaveMemory(chat.id, memory);
            setMemoryCaptureDate(null);
          }}
          settings={settings}
          userProfile={userProfile}
        />
      )}

      {memoryFromSelectionMessages && !chat.isGroup && onSaveMemory && (
        <DateMemoryModal
          key={chat.id}
          chat={chat}
          dateKey={getMessageDateKey(memoryFromSelectionMessages[0])}
          selectedMessages={memoryFromSelectionMessages}
          onCancel={() => {
            setMemoryFromSelectionMessages(null);
            setSelectedMessageIds([]);
          }}
          onSave={(memory) => {
            onSaveMemory(chat.id, memory);
            setMemoryFromSelectionMessages(null);
            setSelectedMessageIds([]);
          }}
          settings={settings}
          userProfile={userProfile}
        />
      )}

      {permaCaptureDraft && !chat.isGroup && onSavePermaMemory && (
        <div
          className="fixed inset-0 z-[4100] bg-black/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setPermaCaptureDraft(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Remember forever"
            onClick={(e) => e.stopPropagation()}
            className="app-panel w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border app-border shadow-2xl p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BookmarkPlus size={18} className="text-[#00a884] shrink-0" />
                <h3 className="text-base font-semibold text-primary truncate">
                  Remember Forever
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close remember forever dialog"
                onClick={() => setPermaCaptureDraft(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-secondary hover:bg-black/5 dark:hover:bg-white/5"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-secondary leading-snug">
              Save this as a permanent date, promise, preference, or fact for {chat.name}. It stays active in replies without needing @rem.
            </p>

            <textarea
              aria-label="Permanent memory note"
              value={permaCaptureDraft.text}
              onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, text: e.target.value } : prev)}
              rows={3}
              maxLength={180}
              className="w-full bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-xl p-3 text-sm text-primary outline-none resize-none"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPermaCaptureDraft(prev => prev ? { ...prev, tier: 'permanent' } : prev)}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  permaCaptureDraft.tier === 'permanent'
                    ? 'bg-[#00a884] text-white border-[#00a884]'
                    : 'bg-[#f0f2f5] dark:bg-[#202c33] text-secondary app-border hover:text-primary'
                }`}
              >
                Permanent Core
              </button>
              <button
                type="button"
                onClick={() => setPermaCaptureDraft(prev => prev ? {
                  ...prev,
                  tier: 'temporary',
                  recurrence: 'none',
                  eventDate: prev.eventDate || getAppDateKey(settings),
                } : prev)}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  permaCaptureDraft.tier === 'temporary'
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-[#f0f2f5] dark:bg-[#202c33] text-secondary app-border hover:text-primary'
                }`}
              >
                Temporary Reminder
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
                  Category
                </label>
                <select
                  aria-label="Category"
                  value={permaCaptureDraft.category}
                  onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, category: e.target.value as PermaMemoryCategory } : prev)}
                  className="w-full min-h-[42px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-xl px-2.5 text-xs text-primary outline-none"
                >
                  {PERMA_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
                  {permaCaptureDraft.tier === 'temporary' ? 'Schedule Date (Required)' : 'Date (Optional)'}
                </label>
                <input
                  aria-label="Date"
                  type="date"
                  value={permaCaptureDraft.eventDate}
                  onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, eventDate: e.target.value } : prev)}
                  className="w-full min-h-[42px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-xl px-2.5 text-xs text-primary outline-none"
                />
              </div>
              {permaCaptureDraft.tier === 'temporary' ? (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
                    Time (Optional)
                  </label>
                  <input
                    aria-label="Time"
                    type="text"
                    maxLength={24}
                    placeholder="e.g. 11:00 AM"
                    value={permaCaptureDraft.eventTime}
                    onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, eventTime: e.target.value } : prev)}
                    className="w-full min-h-[42px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-xl px-2.5 text-xs text-primary outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
                    Repeat
                  </label>
                  <select
                    aria-label="Repeat"
                    value={permaCaptureDraft.recurrence}
                    disabled={!permaCaptureDraft.eventDate}
                    onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, recurrence: e.target.value as PermaMemoryRecurrence } : prev)}
                    className="w-full min-h-[42px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-xl px-2.5 text-xs text-primary outline-none disabled:opacity-50"
                  >
                    <option value="none">One-time</option>
                    <option value="yearly">Yearly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
              )}
            </div>
            {permaCaptureDraft.tier === 'temporary' && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Auto-deletes once the scheduled date passes so permanent memory stays clean.
              </p>
            )}

            <label className="inline-flex items-center gap-2 min-h-[40px] text-xs text-primary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={permaCaptureDraft.pinned}
                onChange={(e) => setPermaCaptureDraft(prev => prev ? { ...prev, pinned: e.target.checked } : prev)}
                className="w-4 h-4 rounded border-gray-400 text-[#00a884] focus:ring-[#00a884]"
              />
              <span>Pin near top of {chat.name}&apos;s memory context</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPermaCaptureDraft(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl text-xs font-medium text-secondary hover:bg-black/5 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  normalizePermaMemoryText(permaCaptureDraft.text).length < 4 ||
                  (permaCaptureDraft.tier === 'temporary' && !/^\d{4}-\d{2}-\d{2}$/.test(permaCaptureDraft.eventDate.trim()))
                }
                onClick={() => {
                  const cleanText = normalizePermaMemoryText(permaCaptureDraft.text).slice(0, 180);
                  if (cleanText.length < 4) return;
                  const nowIso = new Date().toISOString();
                  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(permaCaptureDraft.eventDate.trim())
                    ? permaCaptureDraft.eventDate.trim()
                    : undefined;
                  if (permaCaptureDraft.tier === 'temporary' && !cleanDate) return;
                  const cleanTime = permaCaptureDraft.eventTime.replace(/\s+/g, ' ').trim().slice(0, 24);
                  onSavePermaMemory(chat.id, {
                    id: `perma-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    text: cleanText,
                    category: permaCaptureDraft.category,
                    ...(permaCaptureDraft.tier === 'temporary' ? { tier: 'temporary' as const } : {}),
                    eventDate: cleanDate,
                    ...(permaCaptureDraft.tier === 'temporary' && cleanTime ? { eventTime: cleanTime } : {}),
                    recurrence: permaCaptureDraft.tier === 'temporary' ? 'none' : (cleanDate ? permaCaptureDraft.recurrence : 'none'),
                    source: 'pin',
                    sourceMessageId: permaCaptureDraft.messageId,
                    pinned: permaCaptureDraft.pinned,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  });
                  setPermaCaptureDraft(null);
                  setSelectedMessageIds([]);
                }}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-[#00a884] hover:bg-[#008f6f] disabled:opacity-50 text-white text-xs font-semibold"
              >
                <BookmarkPlus size={15} />
                <span>{permaCaptureDraft.tier === 'temporary' ? 'Save Reminder' : 'Save Forever'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteMessagesModal && (
        <ConfirmationModal
          title={selectedMessageIds.length === 1 ? "Delete message?" : "Delete messages?"}
          message={
            selectedMessageIds.length === 1
              ? "Are you sure you want to delete this message? This cannot be undone."
              : `Are you sure you want to delete ${selectedMessageIds.length} messages? This cannot be undone.`
          }
          confirmLabel="Delete"
          onCancel={() => setShowDeleteMessagesModal(false)}
          onConfirm={() => {
            onDeleteMessages?.(chat.id, selectedMessageIds);
            setSelectedMessageIds([]);
            setShowDeleteMessagesModal(false);
          }}
        />
      )}

      {selectedMessageIds.length > 0 ? (
        <div className="h-[59px] bg-[#f0f2f5] dark:bg-[#202c33] border-b app-border px-2 sm:px-4 flex items-center justify-between gap-1 z-20 shrink-0 animate-toolbar-in shadow-xs min-w-0 overflow-hidden">
          <div className="flex items-center shrink-0">
            <button 
              onClick={() => {
                triggerHaptic('tap');
                setSelectedMessageIds([]);
              }} 
              title="Cancel selection" 
              className="p-2 mr-0.5 sm:mr-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full text-secondary transition-colors touch-btn"
            >
              <X size={20} />
            </button>
            <span className="text-[calc(var(--msg-font-size)+4.5px)] ml-1 sm:ml-4 text-primary font-medium">{selectedMessageIds.length}</span>
          </div>
          <div className="flex items-center flex-1 min-w-0 justify-end gap-0 sm:gap-2 text-secondary overflow-x-auto no-scrollbar">
             {selectedMessageIds.length === 1 && onReply && (
                <button 
                  onClick={() => {
                     triggerHaptic('tap');
                     const msg = chat.messages.find(m => m.id === selectedMessageIds[0]);
                     if (msg) onReply({
                       ...msg,
                       senderName: msg.senderName || (msg.sender === 'me' ? 'You' : (!chat.isGroup ? chat.name : undefined))
                     });
                     setSelectedMessageIds([]);
                  }} 
                  title="Reply"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors scale-x-[-1] touch-btn shrink-0"
                >
                  <CornerDownLeft size={20} />
                </button>
             )}
             {onToggleStar && (
                <button
                  onClick={() => {
                    triggerHaptic('tap');
                    selectedMessageIds.forEach(id => onToggleStar(chat.id, id));
                    setSelectedMessageIds([]);
                  }}
                  title="Star / Unstar"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-amber-500 touch-btn shrink-0"
                >
                  <Star size={20} className={chat.messages.some(m => selectedMessageIds.includes(m.id) && m.isStarred) ? "text-amber-500 fill-amber-500" : ""} />
                </button>
             )}
             {!chat.isGroup && onSaveMemory && (
                <button
                  onClick={() => {
                    triggerHaptic('tap');
                    const selMsgs = chat.messages.filter(m => selectedMessageIds.includes(m.id));
                    if (selMsgs.length > 0) {
                      setMemoryFromSelectionMessages(selMsgs);
                    }
                  }}
                  title="Save selected messages as memory"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-[#21c063] touch-btn shrink-0"
                >
                  <Sparkles size={20} />
                </button>
             )}
             {!chat.isGroup && onSendToDiary && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    const ids = chat.messages.filter(m => selectedMessageIds.includes(m.id)).map(m => m.id);
                    if (ids.length > 0) onSendToDiary(chat.id, ids);
                    setSelectedMessageIds([]);
                  }}
                  title="Send to Diary Studio"
                  aria-label="To Diary"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-[#21c063] touch-btn shrink-0"
                >
                  <NotebookPen size={20} />
                </button>
             )}
             {!chat.isGroup && onSavePermaMemory && selectedMessageIds.length === 1 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    const msg = chat.messages.find(m => m.id === selectedMessageIds[0]);
                    if (msg) {
                      const draft = inferPermaDraftFromMessage(msg, getAppDateKey(settings));
                      setPermaCaptureDraft({
                        messageId: msg.id,
                        ...draft,
                        eventTime: '',
                        pinned: true,
                      });
                    }
                  }}
                  title="Remember forever (Perma-Memory)"
                  aria-label="Remember forever"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-[#21c063] touch-btn shrink-0"
                >
                  <BookmarkPlus size={20} />
                </button>
             )}
             {onRetryRecentTurn && retrySelection.eligible && (
                <button
                  type="button"
                  disabled={retryDisabled}
                  onClick={() => {
                    triggerHaptic('tap');
                    setRetryModalState({
                      selectedIds: [...selectedMessageIds],
                      selection: retrySelection,
                      editedText: retrySelection.editableMessage?.text || '',
                      hint: '',
                      error: '',
                      submitting: false,
                    });
                  }}
                  title={retrySelection.editableMessage ? 'Edit & Retry message' : 'Retry / Regenerate response'}
                  aria-label={retrySelection.editableMessage ? 'Edit and retry message' : 'Retry response'}
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-[#21c063] disabled:opacity-40 touch-btn shrink-0"
                >
                  <RotateCcw size={20} />
                </button>
             )}
             {onMarkAsRead && (
                <button
                  onClick={() => {
                    triggerHaptic('tap');
                    onMarkAsRead(chat.id, selectedMessageIds);
                    setSelectedMessageIds([]);
                  }}
                  title="Mark as read"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-[#53bdeb] text-secondary flex items-center justify-center touch-btn shrink-0"
                >
                  <CheckCheck size={20} className="text-[#53bdeb]" />
                </button>
             )}
             <button 
               onClick={() => {
                  triggerHaptic('tap');
                  const texts = chat.messages.filter(m => selectedMessageIds.includes(m.id)).map(m => formatMessageForCopy(m, chat.name)).filter(Boolean).join('\n\n');
                  if (texts) {
                      navigator.clipboard.writeText(texts).then(() => setSelectedMessageIds([]));
                  }
               }} 
               title="Copy message text"
               className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors touch-btn shrink-0"
             >
               <Copy size={20} />
             </button>
             <button
               onClick={() => {
                 triggerHaptic('tap');
                 const texts = chat.messages.filter(m => selectedMessageIds.includes(m.id)).map(m => formatMessageForCopy(m, chat.name)).filter(Boolean).join('\n\n');
                 if (texts && typeof navigator !== 'undefined' && navigator.share) {
                   navigator.share({ text: texts }).catch(() => {});
                 } else if (texts) {
                   navigator.clipboard.writeText(texts).then(() => setSelectedMessageIds([]));
                 }
               }}
               title="Forward message"
               className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors touch-btn shrink-0"
             >
               <Share2 size={20} />
             </button>
             {onDeleteMessages && (
                <button
                  onClick={() => {
                    triggerHaptic('tap');
                    setShowDeleteMessagesModal(true);
                  }}
                  title="Delete message"
                  className="p-1.5 sm:p-2 hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-colors hover:text-red-500 touch-btn shrink-0"
                >
                  <Trash2 size={20} />
                </button>
             )}
          </div>
        </div>
      ) : (
        <div className="min-h-[64px] app-header border-b app-border px-1 md:px-3 flex items-center justify-between gap-1 z-20 shrink-0 min-w-0 overflow-hidden">
          <div className="flex items-center cursor-pointer flex-1 min-w-0">
            {onBack && (
              <button
                onClick={(e) => { e.stopPropagation(); onBack(); }}
                aria-label="Back to chats" className="icon-button hover:bg-black/5 text-secondary md:hidden"
              >
                <ArrowLeft size={20} />
              </button>
            )}
            <div className="flex items-center flex-1 min-w-0 ml-1 cursor-pointer active:opacity-75 transition-opacity select-none" onClick={onHeaderClick}>
              <div className="relative shrink-0 mr-2">
                <img src={chat.avatar} alt={chat.name} className="w-8 h-8 md:w-10 md:h-10 rounded-full object-cover shadow-sm" />
                {isMemorySyncing && <MemorySyncDot size="sm" className="!ring-[var(--header-bg)]" />}
              </div>
              <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
                <h2 className="text-[calc(var(--msg-font-size)+1.5px)] text-primary font-medium leading-none truncate">{chat.name}</h2>
                <div
                  ref={presenceViewportRef}
                  className="chat-presence-viewport min-w-0 max-w-full overflow-hidden mt-1"
                >
                  <span
                    key={`${chat.id}:${presencePlainKey}`}
                    ref={presenceTextRef}
                    data-presence-marquee={presenceOverflowPx > 0 ? 'sliding' : 'static'}
                    style={
                      presenceOverflowPx > 0
                        ? ({ '--presence-shift': `-${presenceOverflowPx}px` } as React.CSSProperties)
                        : undefined
                    }
                    className={`text-[calc(var(--msg-font-size)-2.5px)] chat-presence text-secondary leading-tight block w-fit max-w-none whitespace-nowrap ${
                      presenceOverflowPx > 0 ? 'chat-presence-marquee' : ''
                    }`}
                  >
                    {getGroupMembersLabel()}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="chat-header-actions flex items-center gap-0 md:gap-2 text-secondary relative shrink-0">
            <button type="button" aria-label="Voice call" title={chat.isGroup ? 'Group calls are not available' : 'Start voice call'} disabled={chat.isGroup} className="icon-button text-primary hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30" onClick={onCall}><Phone size={23} strokeWidth={1.8} /></button>
            <button
              onClick={() => setShowSearch(!showSearch)}
              aria-label="Search messages" aria-expanded={showSearch}
              className={`icon-button rounded-full transition-colors ${showSearch ? 'bg-black/5 text-[#21c063]' : 'hover:bg-black/5 text-secondary hover:text-primary'}`}
            >
              <Search size={20} />
            </button>
            <div className="relative" ref={menuRef}>
              <button 
                onClick={() => setShowMenu(!showMenu)}
                aria-label="Chat options" aria-expanded={showMenu}
                className={`icon-button rounded-full transition-colors ${showMenu ? 'bg-black/5 text-[#21c063]' : 'hover:bg-black/5 text-secondary hover:text-primary'}`}
              >
                <MoreVertical size={20} />
              </button>
              {showMenu && (
                <div className="absolute right-2 top-10 w-[210px] bg-[#ffffff] dark:bg-[#233138] shadow-2xl rounded-lg py-2 z-[100] animate-in fade-in zoom-in duration-200 origin-top-right border app-border overflow-hidden">
                  {onToggleArchive && <button type="button" onClick={() => { onToggleArchive(); setShowMenu(false); }} className="w-full text-left px-4 py-3 text-sm text-primary hover:bg-black/5 dark:hover:bg-white/5 flex items-center gap-3">{chat.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}{chat.archived ? 'Unarchive chat' : 'Archive chat'}</button>}
                  <button
                    onClick={() => { onHeaderClick(); setShowMenu(false); }}
                    className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center gap-3 transition-colors"
                  >
                    <Info size={18} className="text-secondary" /> {chat.isGroup ? 'Group info' : 'Contact info / Edit'}
                  </button>
                  <button
                    onClick={() => { setShowSearch(true); setShowMenu(false); }}
                    className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center gap-3 transition-colors"
                  >
                    <Search size={18} className="text-secondary" /> Search messages
                  </button>
                  {(onOpenWithMe || onOpenGames) && (
                    <>
                      <div className="h-[1px] app-border bg-border mx-2 my-1 opacity-50" />
                      {onOpenWithMe && (
                        <button
                          type="button"
                          onClick={() => { onOpenWithMe(); setShowMenu(false); }}
                          className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="flex items-center gap-3">
                            <Compass size={18} className={chat.activeActivitySession ? 'text-[#21c063]' : 'text-secondary'} />
                            With Me mode
                          </span>
                          {chat.activeActivitySession && <span className="w-2 h-2 rounded-full bg-[#21c063] shrink-0" />}
                        </button>
                      )}
                      {onOpenGames && (
                        <button
                          type="button"
                          onClick={() => { onOpenGames(); setShowMenu(false); }}
                          className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="flex items-center gap-3">
                            <Gamepad2 size={18} className={chat.activeGameState ? 'text-[#21c063]' : 'text-secondary'} />
                            Games
                          </span>
                          {chat.activeGameState && <span className="w-2 h-2 rounded-full bg-[#21c063] shrink-0" />}
                        </button>
                      )}
                      {onOpenWatch && (
                        <button
                          type="button"
                          onClick={() => { onOpenWatch(); setShowMenu(false); }}
                          className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="flex items-center gap-3">
                            <Film size={18} className={chat.activeWatchSession ? 'text-purple-400' : 'text-secondary'} />
                            Movie Watch
                          </span>
                          {chat.activeWatchSession && <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0" />}
                        </button>
                      )}
                      {onOpenCurator && (
                        <button
                          type="button"
                          onClick={() => { onOpenCurator(); setShowMenu(false); }}
                          className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center gap-3 transition-colors"
                        >
                          <Wand2 size={18} className="text-secondary" />
                          Photo Curator
                        </button>
                      )}
                    </>
                  )}
                  <div className="h-[1px] app-border bg-border mx-2 my-1 opacity-50" />
                  <button
                    onClick={() => { setShowClearModal(true); setShowMenu(false); }}
                    className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center gap-3 transition-colors"
                  >
                    <Eraser size={18} className="text-secondary" /> Clear chat
                  </button>
                  <button
                    onClick={() => { setShowExportModal(true); setShowMenu(false); }}
                    className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-primary hover:bg-black/5 flex items-center gap-3 transition-colors"
                  >
                    <Download size={18} className="text-secondary" /> Export chat
                  </button>
                  <div className="h-[1px] app-border bg-border mx-2 my-1 opacity-50" />
                  <button
                    onClick={() => { onDeleteChat(); setShowMenu(false); }}
                    className="w-full text-left px-4 py-3 text-[calc(var(--msg-font-size))] text-[#ea0038] hover:bg-black/5 flex items-center gap-3 transition-colors"
                  >
                    <Trash2 size={18} /> {chat.isGroup ? 'Exit group' : 'Delete chat'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showSearch && (
        <div className="app-header border-b app-border px-4 py-2 flex items-center gap-3 animate-in slide-in-from-top duration-200 shadow-sm z-20 shrink-0">
          <div className="flex-1 bg-[#f0f2f5] dark:bg-[#202c33] rounded-lg px-3 py-1.5 flex items-center gap-3 border app-border focus-within:ring-1 focus-within:ring-[#21c063]/20">
            <Search size={16} className="text-secondary" />
            <input
              type="text"
              placeholder="Search in chat..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="flex-1 outline-none text-[calc(var(--input-font-size)-2px)] bg-transparent text-primary"
              autoFocus
            />
          </div>
          <X
            size={20}
            className="text-secondary cursor-pointer hover:text-primary transition-colors"
            onClick={() => { setShowSearch(false); setSearchTerm(''); }}
          />
        </div>
      )}

      {(chat.activeActivitySession || chat.activeGameState || chat.activeWatchSession) && onUpdateActivity && onEndActivity && onUpdateGame && onEndGame && onOpenWithMe && onOpenGames && (
        <ActiveSessionStrip
          activity={chat.activeActivitySession}
          game={chat.activeGameState}
          watch={chat.activeWatchSession}
          onUpdateActivity={(next) => onUpdateActivity(chat.id, next)}
          onEndActivity={(session) => onEndActivity(chat.id, session)}
          onOpenActivitySetup={onOpenWithMe}
          onUpdateGame={(next) => onUpdateGame(chat.id, next)}
          onEndGame={(game) => onEndGame(chat.id, game)}
          onOpenGamesPicker={onOpenGames}
          onOpenCurator={onOpenCurator}
          onUpdateWatch={onUpdateWatch ? (next) => onUpdateWatch(chat.id, next) : undefined}
          onEndWatch={onEndWatch ? (session) => onEndWatch(chat.id, session) : undefined}
          onOpenWatchSetup={onOpenWatch}
          onOpenTheater={onOpenTheater}
        />
      )}

      <div 
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="conversation-messages flex-1 min-h-0 flex flex-col px-3 py-2 md:p-10 space-y-1 overflow-y-auto pointer-events-auto z-10 relative custom-scrollbar"
      >
        <div className="flex justify-center my-2 md:my-4">
          <div className="encryption-box text-[calc(var(--msg-font-size)-2px)] px-3 py-2 rounded-lg shadow-sm flex items-center gap-2 max-w-[500px] text-center border app-border">
            <Lock size={12} className="shrink-0 opacity-60" />
            <span>Chats are saved on this device. Messages you send are processed by your selected AI provider.</span>
          </div>
        </div>

        {searchTerm && filteredMessages.length === 0 && (
          <div className="flex justify-center py-10">
            <span className="app-header px-4 py-2 rounded-lg text-secondary text-[calc(var(--msg-font-size)-1.5px)] shadow-sm">
              No messages found matching "{searchTerm}"
            </span>
          </div>
        )}

        {!searchTerm && filteredMessages.length > visibleCount && <button type="button" className="mx-auto block app-header text-primary rounded-full px-4 py-2 my-3" onClick={() => {
          const container = scrollContainerRef.current; const height = container?.scrollHeight || 0; const top = container?.scrollTop || 0;
          setVisibleCount(count => count + 80);
          requestAnimationFrame(() => { if (container) container.scrollTop = top + container.scrollHeight - height; });
        }}>Load earlier messages</button>}
        {messageGroups.map((group) => (
          <div key={group.dateKey} className="relative space-y-1">
            <DateDivider
              dateKey={group.dateKey}
              settings={settings}
              onClick={!chat.isGroup && onSaveMemory && group.dateKey !== 'old' ? () => setMemoryCaptureDate(group.dateKey) : undefined}
            />
            {group.items.map(({ msg, isConsecutive }) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                highlight={!!searchTerm}
                isGroup={chat.isGroup}
                chatName={chat.name}
                chatAvatar={
                  msg.sender === 'me'
                    ? undefined
                    : (chat.isGroup
                        ? (allChats.find(c => c.id === msg.senderId || c.name === msg.senderName)?.avatar || chat.avatar)
                        : chat.avatar)
                }
                onReply={onReply}
                onRetry={messageId => onRetryMessage?.(chat.id, messageId)}
                retryDisabled={retryDisabled || selectedMessageIds.length > 0}
                selected={selectedMessageIds.includes(msg.id)}
                showReactionTray={selectedMessageIds.length === 1 && selectedMessageIds[0] === msg.id}
                onToggleSelect={(m) => {
                   setSelectedMessageIds(prev => prev.includes(m.id) ? prev.filter(id => id !== m.id) : [...prev, m.id]);
                }}
                onToggleReaction={(messageId, emoji) => onToggleReaction?.(chat.id, messageId, emoji)}
                selectionMode={selectedMessageIds.length > 0}
                isConsecutive={isConsecutive}
                isRecent={recentMessageIds.has(msg.id)}
                onOpenImage={(src, caption, senderName, timestamp, isVideo) => {
                  const matchedIdx = inChatVisualItems.findIndex(item => item.id === msg.id);
                  if (matchedIdx >= 0) {
                    const updatedItems = inChatVisualItems.map((item, idx) =>
                      idx === matchedIdx ? { ...item, src: src || item.src, caption: caption ?? item.caption } : item
                    );
                    setLightboxImage({ items: updatedItems, initialIndex: matchedIdx });
                  } else {
                    setLightboxImage({
                      items: [{
                        id: msg.id,
                        src,
                        caption,
                        senderName: senderName || (msg.sender === 'me' ? 'You' : (msg.senderName || chat.name)),
                        timestamp: timestamp || msg.timestamp,
                        isVideo,
                      }],
                      initialIndex: 0,
                    });
                  }
                }}
              />
            ))}
          </div>
        ))}
        {!searchTerm && chat.status === 'typing...' && <TypingBubble />}
        {!searchTerm && chat.status === 'recording audio...' && <RecordingAudioBubble />}
        <div ref={scrollRef} />
      </div>

      {/* Floating Scroll to Bottom Pill */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 right-4 z-40 w-10 h-10 rounded-full bg-white dark:bg-[#202c33] text-secondary hover:text-primary shadow-lg border app-border flex items-center justify-center animate-float-in touch-btn hover:scale-105 active:scale-90"
          title="Scroll to bottom"
        >
          <ChevronDown size={22} />
          {hasNewUnreadWhileScrolled && (
            <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#21c063] border-2 border-white dark:border-[#202c33]" />
          )}
        </button>
      )}

      {showExportModal && (
        <div className="fixed inset-0 z-[120] bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="app-panel border app-border shadow-2xl rounded-xl w-full max-w-[420px] overflow-hidden text-primary animate-in fade-in zoom-in-95 duration-150">
            <div className="app-header border-b app-border px-4 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#00a884]/10 text-[#00a884] flex items-center justify-center shrink-0">
                  <Download size={18} />
                </div>
                <div>
                  <h3 className="text-[calc(var(--msg-font-size)+1px)] font-semibold truncate">
                    Export Chat
                  </h3>
                  <p className="text-[calc(var(--msg-font-size)-3px)] text-secondary truncate">
                    {chat.name} · {chat.messages.length} messages
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close export modal"
                onClick={() => { setShowExportModal(false); setExportProgress(null); }}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-secondary transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <p className="text-[calc(var(--msg-font-size)-1px)] text-secondary">
                Choose an export format for this conversation:
              </p>

              {exportProgress && (
                <div className="p-3 bg-[#00a884]/10 rounded-lg text-xs text-[#00a884] flex items-center gap-2">
                  <Loader2 size={14} className="animate-spin shrink-0" />
                  <span>{exportProgress}</span>
                </div>
              )}

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(exportProgress)}
                  onClick={() => {
                    exportChatAsJson(chat);
                    setShowExportModal(false);
                  }}
                  className="w-full text-left p-3 rounded-lg border app-border hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-start gap-3 disabled:opacity-50"
                >
                  <FileText size={20} className="text-[#00a884] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-sm block text-primary">Export as JSON</span>
                    <span className="text-xs text-secondary block">Standalone JSON file containing all messages, transcripts, timestamps and metadata.</span>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={Boolean(exportProgress)}
                  onClick={async () => {
                    try {
                      setExportProgress('Packing chat and audio voice notes...');
                      await exportChatAsZipBundle(chat, setExportProgress);
                      setShowExportModal(false);
                      setExportProgress(null);
                    } catch (err) {
                      console.error('ZIP export failed', err);
                      setExportProgress('Export failed. Please try JSON export.');
                    }
                  }}
                  className="w-full text-left p-3 rounded-lg border app-border hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-start gap-3 disabled:opacity-50"
                >
                  <Archive size={20} className="text-[#00a884] shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-sm block text-primary">Export as ZIP (JSON + Voice Notes)</span>
                    <span className="text-xs text-secondary block">Complete archive containing chat.json plus all voice note WAV audio files extracted from storage.</span>
                  </div>
                </button>
              </div>
            </div>

            <div className="app-header border-t app-border px-4 py-3 flex justify-end">
              <button
                type="button"
                onClick={() => { setShowExportModal(false); setExportProgress(null); }}
                className="px-4 py-1.5 rounded-lg text-sm text-secondary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {retryModalState && onRetryRecentTurn && (
        <div
          className="fixed inset-0 z-[3600] bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !retryModalState.submitting) {
              setRetryModalState(null);
            }
          }}
        >
          <div className="bg-white dark:bg-[#222e35] border app-border rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="app-header border-b app-border px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-primary font-semibold text-base">
                <RotateCcw size={18} className="text-[#00a884]" />
                <span>{retryModalState.selection.editableMessage ? 'Retry or Edit Message' : 'Regenerate Response'}</span>
              </div>
              <button
                type="button"
                disabled={retryModalState.submitting}
                onClick={() => setRetryModalState(null)}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-secondary"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-sm">
              {retryModalState.selection.editableMessage && (
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-secondary block mb-1">
                    Your Message (optional edit)
                  </label>
                  <textarea
                    value={retryModalState.editedText}
                    onChange={(e) => setRetryModalState(prev => prev ? { ...prev, editedText: e.target.value, error: '' } : null)}
                    rows={3}
                    placeholder="Edit your message before retrying..."
                    className="w-full bg-[#f0f2f5] dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2.5 text-sm text-primary outline-none resize-y"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-secondary block mb-1">
                  Roleplay Hint / Direction (optional)
                </label>
                <textarea
                  value={retryModalState.hint}
                  onChange={(e) => setRetryModalState(prev => prev ? { ...prev, hint: e.target.value, error: '' } : null)}
                  rows={2}
                  maxLength={280}
                  placeholder="Optional: e.g. tease more, keep it 1 short line, remember we're still at the cafe..."
                  className="w-full bg-[#f0f2f5] dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2.5 text-sm text-primary outline-none resize-none"
                />
              </div>

              {retryModalState.error && (
                <p role="alert" className="text-xs text-[#ea4f62] bg-[#ea4f62]/10 border border-[#ea4f62]/30 rounded-lg px-3 py-2">
                  {retryModalState.error}
                </p>
              )}
            </div>

            <div className="app-header border-t app-border px-4 py-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={retryModalState.submitting}
                onClick={() => setRetryModalState(null)}
                className="px-4 py-1.5 rounded-lg text-sm text-secondary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={retryModalState.submitting || (Boolean(retryModalState.selection.editableMessage) && !retryModalState.editedText.trim() && !retryModalState.selection.editableMessage?.attachment && !retryModalState.selection.editableMessage?.mediaId && !retryModalState.selection.editableMessage?.voiceAttachment && !retryModalState.selection.editableMessage?.voiceMediaId)}
                onClick={async () => {
                  const target = retryModalState;
                  setRetryModalState(prev => prev ? { ...prev, submitting: true, error: '' } : null);
                  const hasEdit = Boolean(target.selection.editableMessage && target.editedText !== target.selection.editableMessage.text);
                  const res = await onRetryRecentTurn(chat.id, target.selectedIds, {
                    ...(hasEdit ? { editedText: target.editedText } : {}),
                    ...(target.hint.trim() ? { hint: target.hint.trim() } : {}),
                  });
                  if (res.ok) {
                    setRetryModalState(null);
                    setSelectedMessageIds([]);
                  } else {
                    setRetryModalState(prev => prev ? { ...prev, submitting: false, error: res.error || 'Could not retry this turn.' } : null);
                  }
                }}
                className="px-4 py-1.5 rounded-lg text-sm font-semibold bg-[#00a884] hover:bg-[#008f6f] text-white transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                {retryModalState.submitting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                {retryModalState.selection.editableMessage && retryModalState.editedText !== retryModalState.selection.editableMessage.text
                  ? 'Save Edit & Retry'
                  : 'Retry'}
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxImage && (
        <ImageLightboxModal
          items={lightboxImage.items}
          initialIndex={lightboxImage.initialIndex}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
};
