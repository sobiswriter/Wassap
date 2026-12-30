
import React, { useState, useRef, useEffect } from 'react';
import { Smile, SendHorizontal, Image as ImageIcon, FileText, X, Paperclip, Camera, MapPin, Compass, Headphones, Gamepad2, Calendar, Sparkles, Mic, Square, Sticker, Trash2, Check, Volume2, Wand2 } from 'lucide-react';
import { FileAttachment, Message, AppSettings, PendingAtcReference } from '../types';
import { getMedia } from '../utils/storage';
import { compressImage } from '../utils/imageCompressor';
import { createVoiceNoteRecorder, formatAudioDuration, supportsSystemAudioCapture } from '../utils/audio';
import { MAX_UPLOAD_AUDIO_BYTES } from '../utils/longAudio';
import { triggerHaptic } from '../utils/haptics';
import { EmojiPickerTray } from './EmojiPickerTray';
import { CameraCaptureModal } from './CameraCaptureModal';
import { loadCameraPrefs } from '../utils/curatedCamera';

interface MessageInputProps {
  onSendMessage: (
    text: string, 
    attachment?: FileAttachment, 
    replyTo?: Message, 
    isEvent?: boolean, 
    eventTitle?: string,
    voiceAttachment?: FileAttachment,
    isSticker?: boolean,
    isGif?: boolean
  ) => void;
  activeChatId: string;
  chatName?: string;
  replyingTo?: Message | null;
  onCancelReply?: () => void;
  settings?: AppSettings;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onOpenSettings?: () => void;
  pendingAtcReference?: PendingAtcReference;
  onClearPendingAtc?: () => void;
  onUserTypingActivity?: (chatId: string) => void;
  onOpenWithMe?: () => void;
  onOpenGames?: () => void;
  onOpenCurator?: () => void;
  hasActiveActivity?: boolean;
  hasActiveGame?: boolean;
}

export interface MediaPreviewState {
  type: 'gif' | 'sticker';
  url: string;
  name?: string;
  isVideo?: boolean;
}

const EMOJIS = [
  '😀', '😃', '😄', '😁', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😐', '😑', '😬', '🙄', '😯', '😦', '😧', '😮', '😲', '🥱', '😴', '🤤', '😪', '😵', '🤐', '🥴', '🤢', '🤮', '🤧', '😷', '🤒', '🤕', '🤑', '🤠', '😈', '👿', '👹', '👺', '🤡', '👻', '💀', '☠️', '👽', '👾', '🤖', '🎃', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾'
];

const WhatsAppMicIcon = ({ size = 20, className = '' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none" className={className}>
    <path d="M11.999 14.942c2.001 0 3.531-1.53 3.531-3.531V4.35c0-2.001-1.53-3.531-3.531-3.531-2.001 0-3.531 1.53-3.531 3.531v7.061c0 2.001 1.53 3.531 3.531 3.531z" />
    <path d="M17.653 11.411v-1.127h-1.611v1.127c0 2.228-1.802 4.031-4.043 4.031-2.241 0-4.043-1.803-4.043-4.031v-1.127H6.345v1.127c0 2.85 2.148 5.215 4.848 5.626v2.333h1.611v-2.333c2.7-.411 4.849-2.776 4.849-5.626z" />
  </svg>
);

export const MessageInput: React.FC<MessageInputProps> = ({ onSendMessage, activeChatId, chatName, replyingTo, onCancelReply, settings, onUpdateSettings, onOpenSettings, pendingAtcReference, onClearPendingAtc, onUserTypingActivity, onOpenWithMe, onOpenGames, onOpenCurator, hasActiveActivity, hasActiveGame }) => {
  const [text, setText] = useState('');
  const [pendingAtcThumb, setPendingAtcThumb] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showNativeHint, setShowNativeHint] = useState(false);
  const nativeHintTimerRef = useRef<number | null>(null);
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [stagedAttachment, setStagedAttachment] = useState<FileAttachment | null>(null);
  const [stagedVoiceNote, setStagedVoiceNote] = useState<FileAttachment | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [showEventModal, setShowEventModal] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventText, setEventText] = useState('');
  const [eventImage, setEventImage] = useState<FileAttachment | null>(null);

  // Live GIF & Sticker Preview / Confirmation State
  const [mediaPreview, setMediaPreview] = useState<MediaPreviewState | null>(null);
  const [previewCaption, setPreviewCaption] = useState('');
  
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recorderCleanupRef = useRef<(() => void) | null>(null);
  const recordingCancelledRef = useRef<boolean>(false);
  const recordingWithSystemRef = useRef<boolean>(false);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number>(0);
  const stopFallbackTimerRef = useRef<number | null>(null);
  const lastTypingPingAtRef = useRef<number>(0);
  const notifyTypingActivity = () => {
    if (!onUserTypingActivity || !activeChatId) return;
    const now = Date.now();
    if (now - lastTypingPingAtRef.current < 1500) return;
    lastTypingPingAtRef.current = now;
    onUserTypingActivity(activeChatId);
  };
  const [recordingIncludesSystem, setRecordingIncludesSystem] = useState(false);
  const [recordingBypassedBt, setRecordingBypassedBt] = useState(false);
  const systemAudioSupported = supportsSystemAudioCapture();

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const eventImageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const emojiMenuRef = useRef<HTMLDivElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);

  // Auto-focus and clear state when chat changes
  useEffect(() => {
    const focusTimer = setTimeout(() => {
      if (window.matchMedia('(min-width: 768px)').matches) inputRef.current?.focus();
    }, 100);

    setShowEmojiPicker(false);
    setShowNativeHint(false);
    setShowAttachmentMenu(false);
    setAttachmentError('');
    setStagedAttachment(null);
    setStagedVoiceNote(null);
    setShowEventModal(false);
    setShowCameraModal(false);
    setEventTitle('');
    setEventText('');
    setEventImage(null);
    setMediaPreview(null);
    setPreviewCaption('');
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current || isRecording) {
      cancelRecording();
    }
    setRecordingDuration(0);
    setText('');

    if (inputRef.current) {
      inputRef.current.style.height = 'auto';
    }

    return () => clearTimeout(focusTimer);
  }, [activeChatId]);

  useEffect(() => {
    if (!showEmojiPicker && !showAttachmentMenu) return;
    const dismiss = (event: Event) => {
      if (event.defaultPrevented) return;
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      event.preventDefault();
      setShowEmojiPicker(false);
      setShowAttachmentMenu(false);
      if (event instanceof KeyboardEvent) inputRef.current?.focus();
    };
    window.addEventListener('keydown', dismiss);
    window.addEventListener('wassap:back', dismiss);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('wassap:back', dismiss);
    };
  }, [showEmojiPicker, showAttachmentMenu]);

  // Resolve preview thumbnail for armed 1-shot @atc reference
  useEffect(() => {
    let cancelled = false;
    if (!pendingAtcReference) {
      setPendingAtcThumb('');
      return;
    }
    if (pendingAtcReference.url) {
      setPendingAtcThumb(pendingAtcReference.url);
      return;
    }
    if (pendingAtcReference.mediaId) {
      void getMedia(pendingAtcReference.mediaId).then(data => {
        if (!cancelled) setPendingAtcThumb(data || '');
      }).catch(() => {
        if (!cancelled) setPendingAtcThumb('');
      });
    } else {
      setPendingAtcThumb('');
    }
    return () => {
      cancelled = true;
    };
  }, [pendingAtcReference?.mediaId, pendingAtcReference?.url]);

  // Global Escape key listener to close media confirmation modal
  useEffect(() => {
    if (!mediaPreview) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMediaPreview(null);
        setPreviewCaption('');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mediaPreview]);

  // Click outside handlers
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      // Check emoji trigger or emoji menu
      const isEmojiToggleClick = emojiRef.current?.contains(target);
      const isEmojiMenuClick = emojiMenuRef.current?.contains(target);
      if (!isEmojiToggleClick && !isEmojiMenuClick) {
        setShowEmojiPicker(false);
      }

      // Check attachment menu
      const isAttachToggleClick = attachRef.current?.contains(target);
      const isAttachMenuClick = attachMenuRef.current?.contains(target);
      if (!isAttachToggleClick && !isAttachMenuClick) {
        setShowAttachmentMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, []);

  const handleSend = () => {
    if (text.trim() || stagedAttachment || stagedVoiceNote) {
      triggerHaptic('send');
      onSendMessage(
        text, 
        stagedAttachment || undefined, 
        replyingTo || undefined, 
        false, 
        undefined, 
        stagedVoiceNote || undefined
      );
      setText('');
      setStagedAttachment(null);
      setStagedVoiceNote(null);
      if (onCancelReply) onCancelReply();
      if (inputRef.current) {
        inputRef.current.style.height = 'auto';
        inputRef.current.focus();
      }
    }
  };

  const handleEmojiClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    triggerHaptic('tap');
    setShowAttachmentMenu(false);
    inputRef.current?.blur();
    setShowEmojiPicker(prev => !prev);
  };

  const toggleCommandTag = (tag: '@img' | '@atc' | '@me') => {
    const regex = tag === '@img' ? /@(img|image)\b/gi : tag === '@atc' ? /@atc\b/gi : /@me\b/gi;
    setText(prev => {
      if (regex.test(prev)) {
        return prev.replace(regex, '').replace(/\s{2,}/g, ' ').trim();
      }
      const trimmed = prev.trim();
      return trimmed ? `${trimmed} ${tag} ` : `${tag} `;
    });
    inputRef.current?.focus();
  };

  const applyQuickTag = (tag: '@img' | '@atc' | '@me') => {
    setText(prev => {
      const replaced = prev.replace(/(^|\s)@(?:[a-z]{0,6})$/i, (_match, space) => `${space}${tag} `);
      if (replaced !== prev) return replaced;
      const trimmed = prev.trim();
      return trimmed ? `${trimmed} ${tag} ` : `${tag} `;
    });
    inputRef.current?.focus();
  };

  const showTagSuggestions = /(?:^|\s)@(?:[a-z]{0,6})$/i.test(text) && !isRecording;
  const hasStagedAtcTag = /@atc\b/i.test(text);
  const hasStagedImgTag = /@(img|image)\b/i.test(text);

  const handleSelectEmoji = (emoji: string) => {
    const textarea = inputRef.current;
    if (!textarea) {
      setText(prev => prev + emoji);
      return;
    }
    const start = textarea.selectionStart ?? text.length;
    const end = textarea.selectionEnd ?? text.length;
    const newText = text.substring(0, start) + emoji + text.substring(end);
    setText(newText);

    requestAnimationFrame(() => {
      const newPos = start + emoji.length;
      textarea.setSelectionRange(newPos, newPos);
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
    });
  };

  const handleSelectGif = (gifUrl: string, name?: string) => {
    triggerHaptic('tap');
    setShowEmojiPicker(false);
    setMediaPreview({
      type: 'gif',
      url: gifUrl,
      name: name || 'GIF'
    });
    setPreviewCaption('');
  };

  const handleSelectSticker = (stickerUrl: string, name?: string) => {
    triggerHaptic('tap');
    setShowEmojiPicker(false);
    setMediaPreview({
      type: 'sticker',
      url: stickerUrl,
      name: name || 'Sticker'
    });
    setPreviewCaption('');
  };

  const handleStickerFileSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (dataUrl) {
        triggerHaptic('tap');
        setMediaPreview({
          type: 'sticker',
          url: dataUrl,
          name: file.name || 'custom-sticker.webp'
        });
        setPreviewCaption('');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleConfirmSendPreview = () => {
    if (!mediaPreview) return;
    triggerHaptic('send');
    if (mediaPreview.type === 'gif') {
      const isActualVideo = Boolean(mediaPreview.isVideo);
      onSendMessage(
        previewCaption.trim(),
        {
          name: mediaPreview.name || (isActualVideo ? 'clip.mp4' : 'animation.gif'),
          data: mediaPreview.url,
          type: isActualVideo ? 'video' : 'image',
          size: 0,
          isGif: !isActualVideo
        },
        replyingTo || undefined,
        false,
        undefined,
        undefined,
        false,
        !isActualVideo
      );
    } else {
      onSendMessage(
        previewCaption.trim(),
        {
          name: mediaPreview.name || 'sticker.webp',
          data: mediaPreview.url,
          type: 'image',
          size: 0
        },
        replyingTo || undefined,
        false,
        undefined,
        undefined,
        true,
        false
      );
    }
    setMediaPreview(null);
    setPreviewCaption('');
    if (onCancelReply) onCancelReply();
  };

  const handleCancelPreview = () => {
    triggerHaptic('tap');
    setMediaPreview(null);
    setPreviewCaption('');
  };

  const handleRichFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file) return;

    const isGif = file.type === 'image/gif' || file.name.toLowerCase().endsWith('.gif');
    const isVideo = file.type.startsWith('video/') || file.name.toLowerCase().endsWith('.mp4') || file.name.toLowerCase().endsWith('.webm');
    const isWebpSticker = file.type === 'image/webp' || file.name.toLowerCase().includes('sticker');

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (!dataUrl) return;

      if (isGif || isVideo) {
        triggerHaptic('tap');
        setMediaPreview({
          type: 'gif',
          url: dataUrl,
          name: file.name || (isVideo ? 'clip.mp4' : 'animation.gif'),
          isVideo
        });
        setPreviewCaption(text.trim());
        setText('');
      } else if (isWebpSticker) {
        triggerHaptic('tap');
        setMediaPreview({
          type: 'sticker',
          url: dataUrl,
          name: file.name || 'sticker.webp'
        });
        setPreviewCaption('');
      } else if (file.type.startsWith('image/')) {
        // Standard pasted image
        setStagedAttachment({
          name: file.name || 'pasted-image.png',
          data: dataUrl,
          type: 'image',
          size: file.size
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) return;

    const files: File[] = [];
    if (clipboardData.files && clipboardData.files.length > 0) {
      for (let i = 0; i < clipboardData.files.length; i++) {
        files.push(clipboardData.files[i]);
      }
    } else if (clipboardData.items && clipboardData.items.length > 0) {
      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    }

    if (files.length > 0) {
      e.preventDefault();
      handleRichFiles(files);
    }
  };

  const handleBeforeInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const inputEvent = e.nativeEvent as any;
    if (inputEvent?.dataTransfer?.files && inputEvent.dataTransfer.files.length > 0) {
      e.preventDefault();
      handleRichFiles(inputEvent.dataTransfer.files);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      handleRichFiles(e.dataTransfer.files);
    }
  };

  const handleTriggerEvent = () => {
    const trimmedDesc = eventText.trim();
    const trimmedTitle = eventTitle.trim();
    if (trimmedDesc || eventImage) {
      // If title is not set, derive from the first few words of the description
      let finalTitle = trimmedTitle;
      if (!finalTitle) {
        if (trimmedDesc) {
          const words = trimmedDesc.split(/\s+/);
          if (words.length <= 5) {
            finalTitle = words.join(' ');
          } else {
            finalTitle = words.slice(0, 5).join(' ') + '...';
          }
        } else {
          finalTitle = 'Story Event';
        }
      }

      onSendMessage(trimmedDesc, eventImage || undefined, replyingTo || undefined, true, finalTitle);
      setShowEventModal(false);
      setEventTitle('');
      setEventText('');
      setEventImage(null);
      if (onCancelReply) onCancelReply();
    }
  };


  const handleFileSelection = async (e: React.ChangeEvent<HTMLInputElement>, type: 'image' | 'document' | 'audio') => {
    const file = e.target.files?.[0];
    if (file) {
      if (type === 'audio' && file.size > MAX_UPLOAD_AUDIO_BYTES) {
        setAttachmentError(`Audio file is too large (${Math.round(file.size / (1024 * 1024))} MB). Please keep songs and audio under 45 MB.`);
        setShowAttachmentMenu(false);
        e.target.value = '';
        return;
      }
      const isVideoFile = file.type.startsWith('video/') || file.name.toLowerCase().endsWith('.mp4') || file.name.toLowerCase().endsWith('.webm');
      if (type === 'image' && !isVideoFile) {
        try {
          const compressedDataUrl = await compressImage(file, 1280, 0.78);
          setStagedAttachment({
            name: file.name,
            data: compressedDataUrl,
            type: 'image',
            size: file.size
          });
          setShowAttachmentMenu(false);
          e.target.value = '';
          inputRef.current?.focus();
          return;
        } catch (err) {
          console.warn("Failed to compress attached image, falling back to raw:", err);
        }
      }

      const reader = new FileReader();
      reader.onloadend = () => {
        if (type === 'audio') {
          setStagedVoiceNote({
            name: file.name,
            data: reader.result as string,
            type: 'audio',
            size: file.size
          });
        } else {
          setStagedAttachment({
            name: file.name,
            data: reader.result as string,
            type: isVideoFile ? 'video' : type,
            size: file.size
          });
        }
        setShowAttachmentMenu(false);
        // Reset file input so same file can be selected again if removed
        e.target.value = '';
        inputRef.current?.focus();
      };
      reader.readAsDataURL(file);
    }
  };

  useEffect(() => {
    const cleanupOnLeave = () => {
      if (stopFallbackTimerRef.current) {
        clearTimeout(stopFallbackTimerRef.current);
        stopFallbackTimerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        recordingCancelledRef.current = true;
        mediaRecorderRef.current.onstop = null;
        try { mediaRecorderRef.current.stop(); } catch {}
        mediaRecorderRef.current = null;
      }
      recorderCleanupRef.current?.();
      recorderCleanupRef.current = null;
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        // Stop cleanly (keeping captured audio) when app goes to background so Android releases mic/SCO right away.
        stopRecording();
      }
    };
    window.addEventListener('pagehide', cleanupOnLeave);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', cleanupOnLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      cleanupOnLeave();
    };
  }, []);

  const startRecording = async () => {
    if (isRecording || mediaRecorderRef.current) return;
    setAttachmentError('');
    try {
      const includeSystemAudio = Boolean(settings?.includeSystemAudioInVoiceNotes && systemAudioSupported);
      const handle = await createVoiceNoteRecorder({
        deviceId: settings?.voiceNoteMicDeviceId,
        includeSystemAudio,
        avoidBluetoothSco: settings?.avoidBluetoothScoWhenRecording !== false,
      });
      const mediaRecorder = handle.recorder;
      recorderCleanupRef.current = handle.cleanup;
      recordingCancelledRef.current = false;
      recordingWithSystemRef.current = handle.includesSystemAudio;
      setRecordingIncludesSystem(handle.includesSystemAudio);
      setRecordingBypassedBt(Boolean(handle.usedPhoneMicToAvoidBluetooth));
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      setRecordingDuration(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingDuration(prev => prev + 1);
      }, 1000);

      if (handle.systemAudioTrack) {
        handle.systemAudioTrack.onended = () => {
          if (mediaRecorderRef.current === mediaRecorder && mediaRecorder.state !== 'inactive') {
            mediaRecorder.stop();
          }
        };
      }

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        if (stopFallbackTimerRef.current) {
          clearTimeout(stopFallbackTimerRef.current);
          stopFallbackTimerRef.current = null;
        }
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        const wasCancelled = recordingCancelledRef.current;
        const chunks = audioChunksRef.current;
        const mimeType = mediaRecorder.mimeType || chunks[0]?.type;
        const recordedDurationSec = recordingStartedAtRef.current > 0
          ? Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1000))
          : undefined;
        recordingStartedAtRef.current = 0;
        mediaRecorderRef.current = null;
        recorderCleanupRef.current?.();
        recorderCleanupRef.current = null;
        audioChunksRef.current = [];
        setIsRecording(false);
        setRecordingIncludesSystem(false);
        setRecordingBypassedBt(false);
        setRecordingDuration(0);

        if (wasCancelled || chunks.length === 0) return;

        const audioBlob = new Blob(chunks, { type: mimeType });
        if (audioBlob.size === 0) return;
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = () => {
          setStagedVoiceNote({
            name: recordingWithSystemRef.current ? 'Voice Note (+ System Sound)' : 'Voice Note',
            data: reader.result as string,
            type: 'audio',
            size: audioBlob.size,
            duration: recordedDurationSec,
          });
        };
      };

      recordingStartedAtRef.current = Date.now();
      mediaRecorder.start();
      setIsRecording(true);
    } catch (err: any) {
      recorderCleanupRef.current?.();
      recorderCleanupRef.current = null;
      mediaRecorderRef.current = null;
      setIsRecording(false);
      setRecordingIncludesSystem(false);
      setRecordingBypassedBt(false);
      console.error("Microphone access denied or error:", err);
      setAttachmentError(err?.message || 'Microphone access denied or unavailable.');
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      if (stopFallbackTimerRef.current) {
        clearTimeout(stopFallbackTimerRef.current);
      }
      // Guarantee OS mic/Bluetooth tracks always release even if a mobile MediaRecorder stalls onstop.
      stopFallbackTimerRef.current = window.setTimeout(() => {
        stopFallbackTimerRef.current = null;
        if (mediaRecorderRef.current === recorder) {
          mediaRecorderRef.current = null;
          recorderCleanupRef.current?.();
          recorderCleanupRef.current = null;
          setIsRecording(false);
          setRecordingIncludesSystem(false);
          setRecordingBypassedBt(false);
          setRecordingDuration(0);
        }
      }, 1500);
      recorder.stop();
    }
  };

  const cancelRecording = () => {
    recordingCancelledRef.current = true;
    if (stopFallbackTimerRef.current) {
      clearTimeout(stopFallbackTimerRef.current);
      stopFallbackTimerRef.current = null;
    }
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.onstop = null;
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      mediaRecorderRef.current = null;
    }
    recorderCleanupRef.current?.();
    recorderCleanupRef.current = null;
    audioChunksRef.current = [];
    setIsRecording(false);
    setRecordingIncludesSystem(false);
    setRecordingBypassedBt(false);
    setRecordingDuration(0);
  };

  return (
    <div className="message-composer flex flex-col shrink-0 z-30">
      {settings?.includeSystemAudioInVoiceNotes && systemAudioSupported && !isRecording && (
        <div className="bg-[#f0f2f5]/90 dark:bg-[#0b1014]/90 border-t app-border px-3 py-1.5 flex items-center justify-between text-xs text-primary">
          <div className="flex items-center gap-2 min-w-0">
            <Volume2 size={14} className="text-[#00a884] shrink-0" />
            <span className="truncate">System / tab audio will mix with your mic when recording a voice note</span>
          </div>
          {onUpdateSettings && (
            <button
              type="button"
              onClick={() => onUpdateSettings({ includeSystemAudioInVoiceNotes: false })}
              className="text-secondary hover:text-primary px-2 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            >
              Turn off
            </button>
          )}
        </div>
      )}
      {attachmentError && (
        <div role="status" className="app-panel text-primary text-sm px-4 py-2 flex items-center justify-between gap-2">
          <span>{attachmentError}</span>
          <button type="button" className="icon-button" aria-label="Dismiss attachment error" onClick={() => setAttachmentError('')}><X size={20} /></button>
        </div>
      )}
      {/* Event Modal */}
      {showEventModal && (
        <div 
          className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowEventModal(false);
              setEventTitle('');
              setEventText('');
              setEventImage(null);
            }
          }}
        >
          <div className="bg-white dark:bg-[#222e35] rounded-xl shadow-2xl w-full max-w-[380px] overflow-hidden text-primary border border-black/10 dark:border-white/10 animate-in zoom-in-95 duration-150 flex flex-col">
            {/* Header */}
            <div className="px-5 py-3.5 flex items-center justify-between border-b border-black/10 dark:border-white/10 bg-[#f0f2f5] dark:bg-[#0b1014]">
              <h3 className="text-[15px] font-medium text-primary">New Event</h3>
              <button 
                onClick={() => {
                  setShowEventModal(false);
                  setEventTitle('');
                  setEventText('');
                  setEventImage(null);
                }} 
                className="text-secondary hover:text-primary p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Form Fields */}
            <div className="p-4 space-y-3.5">
              {/* Event Title */}
              <div>
                <label className="text-[12px] font-medium text-secondary block mb-1">Event title (optional)</label>
                <input
                  type="text"
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder="e.g. Someone knocks on the door"
                  maxLength={60}
                  className="w-full bg-[#f0f2f5] dark:bg-[#111b21] border border-transparent focus:border-[#00a884] rounded-lg px-3 py-2 text-[14px] text-primary placeholder:text-secondary/50 outline-none transition-colors"
                />
              </div>

              {/* Description */}
              <div>
                <label className="text-[12px] font-medium text-secondary block mb-1">Description</label>
                <textarea
                  value={eventText}
                  onChange={(e) => setEventText(e.target.value)}
                  placeholder="Describe what happens..."
                  rows={3}
                  className="w-full bg-[#f0f2f5] dark:bg-[#111b21] border border-transparent focus:border-[#00a884] rounded-lg px-3 py-2 text-[14px] text-primary placeholder:text-secondary/50 outline-none transition-colors resize-none leading-relaxed"
                />
              </div>

              {/* Hidden file input */}
              <input 
                type="file" 
                ref={eventImageInputRef} 
                className="hidden" 
                accept="image/*" 
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    try {
                      const compressed = await compressImage(file, 1280, 0.78);
                      setEventImage({ name: file.name, data: compressed, type: 'image', size: file.size });
                    } catch (err) {
                      const reader = new FileReader();
                      reader.onloadend = () => setEventImage({ name: file.name, data: reader.result as string, type: 'image', size: file.size });
                      reader.readAsDataURL(file);
                    }
                  }
                  e.target.value = '';
                }} 
              />

              {/* Image Preview or Attachment Trigger */}
              {eventImage ? (
                <div className="relative rounded-lg overflow-hidden border border-black/10 dark:border-white/10 group">
                  <img src={eventImage.data} className="w-full h-24 object-cover" alt="Event preview" />
                  <button 
                    type="button"
                    onClick={() => setEventImage(null)}
                    className="absolute top-1.5 right-1.5 bg-black/60 hover:bg-black/80 text-white p-1 rounded-full transition-colors shadow"
                    title="Remove image"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <button 
                  type="button"
                  onClick={() => eventImageInputRef.current?.click()}
                  className="text-[13px] text-[#00a884] hover:text-[#008069] flex items-center gap-1.5 font-medium transition-colors pt-0.5"
                >
                  <ImageIcon size={16} />
                  <span>Attach image (optional)</span>
                </button>
              )}

              {/* Action Buttons */}
              <div className="flex justify-end items-center gap-2 pt-2 border-t border-black/5 dark:border-white/5">
                <button
                  type="button"
                  onClick={() => {
                    setShowEventModal(false);
                    setEventTitle('');
                    setEventText('');
                    setEventImage(null);
                  }}
                  className="px-4 py-1.5 text-[13px] font-medium text-secondary hover:text-primary transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleTriggerEvent}
                  disabled={!eventText.trim() && !eventImage}
                  className="px-5 py-1.5 text-[13px] font-medium text-white bg-[#00a884] hover:bg-[#008069] rounded-full disabled:opacity-40 disabled:pointer-events-none transition-colors shadow-sm"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live GIF & Sticker Preview / Confirmation Window */}
      {mediaPreview && (
        <div
          className="fixed inset-0 z-[2500] bg-black/85 backdrop-blur-md flex flex-col justify-between p-3 sm:p-6 animate-in fade-in duration-200"
          onClick={handleCancelPreview}
        >
          {/* Top Navigation Bar */}
          <div
            className="w-full max-w-4xl mx-auto flex items-center justify-between z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={handleCancelPreview}
              className="p-2 sm:p-2.5 rounded-full text-white/80 hover:text-white hover:bg-white/10 active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
              title="Cancel (Esc)"
            >
              <X size={22} />
              <span className="text-[13px] font-medium hidden sm:inline">Cancel</span>
            </button>

            <div className="flex items-center gap-2">
              <span className="text-[14px] sm:text-[15px] font-medium text-white truncate max-w-[200px] sm:max-w-md">
                Send to {chatName || 'Chat'}
              </span>
              <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full ${
                mediaPreview.type === 'gif'
                  ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              }`}>
                {mediaPreview.type === 'gif' ? 'GIF' : 'Sticker'}
              </span>
            </div>

            <div className="w-10 sm:w-16" />
          </div>

          {/* Center Stage: High-Resolution Live Preview */}
          <div
            className="flex-1 flex flex-col items-center justify-center p-2 sm:p-4 min-h-0 overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {mediaPreview.type === 'gif' ? (
              <div className="relative max-w-full max-h-[55vh] sm:max-h-[62vh] rounded-2xl overflow-hidden shadow-2xl border border-white/15 bg-black/40 flex items-center justify-center animate-in zoom-in-95 duration-200">
                {mediaPreview.isVideo ? (
                  <video
                    src={mediaPreview.url}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="max-h-[55vh] sm:max-h-[62vh] max-w-full object-contain"
                  />
                ) : (
                  <img
                    src={mediaPreview.url}
                    alt={mediaPreview.name || 'GIF Preview'}
                    className="max-h-[55vh] sm:max-h-[62vh] max-w-full object-contain"
                  />
                )}
                <span className="absolute top-2.5 left-2.5 bg-black/60 backdrop-blur-xs text-white text-[10px] font-bold px-2 py-0.5 rounded tracking-wider uppercase">
                  GIF
                </span>
              </div>
            ) : (
              <div className="relative max-w-[280px] sm:max-w-[340px] aspect-square rounded-2xl flex items-center justify-center p-4 animate-in zoom-in-95 duration-200">
                <img
                  src={mediaPreview.url}
                  alt={mediaPreview.name || 'Sticker Preview'}
                  className="max-h-full max-w-full object-contain filter drop-shadow-[0_12px_24px_rgba(0,0,0,0.4)] transition-transform hover:scale-105"
                />
              </div>
            )}

            {mediaPreview.name && (
              <p className="mt-3 text-white/60 text-[12px] font-medium text-center truncate max-w-sm px-2">
                {mediaPreview.name}
              </p>
            )}
          </div>

          {/* Bottom Controls / Caption Bar */}
          <div
            className="w-full max-w-2xl mx-auto z-10 pb-1 sm:pb-3"
            onClick={(e) => e.stopPropagation()}
          >
            {mediaPreview.type === 'gif' ? (
              <div className="flex items-center gap-3">
                <div className="flex-1 bg-white/10 dark:bg-[#0b1014] border border-white/15 rounded-full px-4 py-2.5 flex items-center gap-2.5 text-white focus-within:border-[#21c063] transition-colors shadow-lg">
                  <input
                    type="text"
                    placeholder="Add somethin.."
                    value={previewCaption}
                    onChange={(e) => setPreviewCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirmSendPreview();
                      }
                    }}
                    autoFocus
                    className="flex-1 bg-transparent outline-none text-[14px] text-white placeholder:text-white/45 min-w-0"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleConfirmSendPreview}
                  className="w-[48px] h-[48px] sm:w-[52px] sm:h-[52px] rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white flex items-center justify-center shadow-[0_4px_16px_rgba(33,192,99,0.4)] active:scale-95 transition-all touch-btn shrink-0 cursor-pointer"
                  title="Send GIF (Enter)"
                >
                  <SendHorizontal size={22} className="ml-0.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-3 max-w-sm mx-auto">
                <button
                  type="button"
                  onClick={handleCancelPreview}
                  className="flex-1 py-2.5 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-[13.5px] font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSendPreview}
                  className="flex-1 py-2.5 px-5 rounded-full bg-[#21c063] hover:bg-[#1eb05b] text-white text-[13.5px] font-semibold transition-all shadow-[0_4px_16px_rgba(33,192,99,0.35)] flex items-center justify-center gap-2 active:scale-95 touch-btn cursor-pointer"
                >
                  <SendHorizontal size={17} />
                  <span>Send Sticker</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Attachment Preview Area (Staged) */}
      {(stagedAttachment || stagedVoiceNote) && (
        <div
          data-testid="staged-attachment-bar"
          className="bg-[#f0f2f5] dark:bg-[#0b1014] border-t app-border px-3.5 pt-3 pb-2.5 flex flex-col gap-2.5 animate-in slide-in-from-bottom-2 duration-250 shadow-inner overflow-hidden min-w-0"
        >
          {/* Header Row */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-baseline gap-2 min-w-0 flex-1">
              <span className="text-[12.5px] leading-tight text-primary font-semibold truncate shrink-0">
                {stagedAttachment && stagedVoiceNote
                  ? 'Photo + Voice Note'
                  : stagedAttachment?.type === 'image'
                    ? (hasStagedAtcTag ? '@atc Reference Photo' : 'Send Photo')
                    : stagedVoiceNote
                      ? 'Send Voice Note'
                      : 'Send Attachment'}
              </span>
              <span className="hidden sm:inline text-[11.5px] text-secondary italic truncate min-w-0">
                {stagedAttachment && stagedVoiceNote
                  ? 'Voice note and caption attach to this photo'
                  : stagedAttachment?.type === 'image'
                    ? (hasStagedAtcTag
                        ? (hasStagedImgTag ? 'Generates right away & consumes @atc' : 'Stages for your next @img generation')
                        : 'Add a caption or tag as @atc reference')
                    : stagedVoiceNote
                      ? 'Add an optional caption below'
                      : stagedAttachment?.name}
              </span>
            </div>
          </div>

          {/* Staged Cards Strip (never crushes sideways on 320px/360px phones) */}
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Staged Image or Document */}
            {stagedAttachment && (
              <div className="relative group bg-white dark:bg-[#2a3942] p-1 rounded-xl border app-border shadow-sm shrink-0">
                <button
                  type="button"
                  onClick={() => setStagedAttachment(null)}
                  className="absolute -top-2 -right-2 w-6 h-6 flex items-center justify-center bg-red-500 text-white rounded-full shadow-md ring-2 ring-[#f0f2f5] dark:ring-[#0b1014] hover:bg-red-600 transition-colors z-20 active:scale-90 cursor-pointer"
                  title="Remove attachment"
                  aria-label="Remove attachment"
                >
                  <X size={13} strokeWidth={2.5} />
                </button>
                {stagedAttachment.type === 'image' && (
                  <div className="relative w-16 h-16 sm:w-20 sm:h-20 overflow-hidden rounded-lg">
                    <img src={stagedAttachment.data} className="w-full h-full object-cover" alt="preview" />
                  </div>
                )}
                {stagedAttachment.type === 'document' && (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 flex flex-col items-center justify-center bg-gray-50 dark:bg-[#0b1014] rounded-lg border app-border p-1.5">
                    <FileText className="text-[#7f66ff] mb-1" size={24} />
                    <span className="text-[10px] text-[#667781] text-center line-clamp-2 w-full leading-tight font-medium">{stagedAttachment.name}</span>
                  </div>
                )}
              </div>
            )}

            {/* Staged Voice Note */}
            {stagedVoiceNote && (
              <div className="relative group bg-white dark:bg-[#2a3942] px-2.5 py-2 rounded-xl border app-border shadow-sm flex-1 min-w-0 max-w-[320px] flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setStagedVoiceNote(null)}
                  className="absolute -top-2 -right-2 w-6 h-6 flex items-center justify-center bg-red-500 text-white rounded-full shadow-md ring-2 ring-[#f0f2f5] dark:ring-[#0b1014] hover:bg-red-600 transition-colors z-20 active:scale-90 cursor-pointer"
                  title="Remove voice note"
                  aria-label="Remove voice note"
                >
                  <X size={13} strokeWidth={2.5} />
                </button>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#21c063] flex items-center justify-center text-white shrink-0 shadow-xs">
                  <Mic size={18} />
                </div>
                <div className="flex flex-col min-w-0 flex-1 pr-1">
                  <span className="text-[12.5px] font-semibold text-primary truncate">{stagedVoiceNote.name || 'Voice Note'}</span>
                  <span className="text-[11px] text-secondary truncate">Audio attached</span>
                </div>
              </div>
            )}

            {/* Single Image / Document helper text beside thumbnail */}
            {stagedAttachment && !stagedVoiceNote && (
              <div className="flex-1 min-w-0 flex flex-col gap-1 sm:hidden">
                <span className="text-[11.5px] text-secondary leading-snug line-clamp-2">
                  {stagedAttachment.type === 'image'
                    ? (hasStagedAtcTag
                        ? (hasStagedImgTag ? 'Generates right away & consumes @atc' : 'Stages for your next @img generation')
                        : 'Add a caption or tag as @atc reference')
                    : stagedAttachment.name}
                </span>
              </div>
            )}
          </div>

          {/* @atc / @img Quick Pills Row — full width, crisp horizontal pills on all phones */}
          {stagedAttachment?.type === 'image' && (
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-testid="staged-atc-toggle"
                onClick={() => toggleCommandTag('@atc')}
                className={`min-h-[34px] px-3 py-1 rounded-full text-[11.5px] font-medium whitespace-nowrap flex items-center gap-1 transition-all active:scale-95 cursor-pointer ${
                  hasStagedAtcTag
                    ? 'bg-[#21c063] text-white shadow-xs'
                    : 'bg-white dark:bg-[#2a3942] text-primary border app-border hover:border-[#21c063]'
                }`}
              >
                {hasStagedAtcTag ? '✓ @atc Ref' : 'Use as @atc ref'}
              </button>
              {hasStagedAtcTag && (
                <button
                  type="button"
                  data-testid="staged-img-toggle"
                  onClick={() => toggleCommandTag('@img')}
                  className={`min-h-[34px] px-3 py-1 rounded-full text-[11.5px] font-medium whitespace-nowrap flex items-center gap-1 transition-all active:scale-95 cursor-pointer ${
                    hasStagedImgTag
                      ? 'bg-[#0b846d] text-white shadow-xs'
                      : 'bg-white dark:bg-[#2a3942] text-primary border app-border hover:border-[#21c063]'
                  }`}
                >
                  {hasStagedImgTag ? '✓ + @img Now' : '+ @img Now'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Armed 1-shot @atc Reference Banner */}
      {pendingAtcReference && (
        <div
          data-testid="pending-atc-banner"
          className="bg-[#f0f2f5] dark:bg-[#0b1014] border-t app-border px-2.5 sm:px-3 py-2 flex items-center gap-2.5 animate-in slide-in-from-bottom-2 duration-200 min-w-0"
        >
          {pendingAtcThumb ? (
            <img
              src={pendingAtcThumb}
              alt="Active @atc reference"
              className="w-10 h-10 rounded-lg object-cover border app-border shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-[#21c063]/15 text-[#21c063] flex items-center justify-center shrink-0">
              <ImageIcon size={18} />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] font-semibold text-[#21c063] uppercase tracking-wide shrink-0">@atc ready</span>
              {pendingAtcReference.caption && (
                <span className="text-[11.5px] text-secondary truncate">· {pendingAtcReference.caption}</span>
              )}
            </div>
            <p className="text-[11.5px] text-secondary truncate">
              Next @img uses this reference (1-shot)
            </p>
          </div>
          {!hasStagedImgTag && (
            <button
              type="button"
              data-testid="pending-atc-add-img"
              onClick={() => toggleCommandTag('@img')}
              className="min-h-[36px] px-2.5 py-1 rounded-full bg-[#21c063] text-white text-[12px] font-medium shrink-0 active:scale-95 transition-transform cursor-pointer"
            >
              + @img
            </button>
          )}
          {onClearPendingAtc && (
            <button
              type="button"
              data-testid="pending-atc-clear"
              onClick={onClearPendingAtc}
              aria-label="Clear @atc reference"
              className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 shrink-0 active:scale-90 transition-colors cursor-pointer"
              title="Cancel @atc reference"
            >
              <X size={16} />
            </button>
          )}
        </div>
      )}

      {/* @ Command Quick-Pick Bar */}
      {showTagSuggestions && (
        <div
          data-testid="at-command-suggestions"
          className="bg-[#f0f2f5] dark:bg-[#0b1014] border-t app-border px-2 sm:px-3 py-1.5 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar"
        >
          <button
            type="button"
            onClick={() => applyQuickTag('@img')}
            className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border app-border hover:border-[#21c063] text-[12px] font-medium text-primary flex items-center gap-1 sm:gap-1.5 shrink-0 active:scale-95 cursor-pointer"
          >
            <span className="text-[#21c063] font-semibold">@img</span>
            <span className="text-secondary text-[11px]">Photo</span>
          </button>
          <button
            type="button"
            onClick={() => applyQuickTag('@atc')}
            className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border app-border hover:border-[#21c063] text-[12px] font-medium text-primary flex items-center gap-1 sm:gap-1.5 shrink-0 active:scale-95 cursor-pointer"
          >
            <span className="text-[#21c063] font-semibold">@atc</span>
            <span className="text-secondary text-[11px]">1-shot ref</span>
          </button>
          <button
            type="button"
            onClick={() => applyQuickTag('@me')}
            className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-full bg-white dark:bg-[#2a3942] border app-border hover:border-[#21c063] text-[12px] font-medium text-primary flex items-center gap-1 sm:gap-1.5 shrink-0 active:scale-95 cursor-pointer"
          >
            <span className="text-[#21c063] font-semibold">@me</span>
            <span className="text-secondary text-[11px]">With me</span>
          </button>
        </div>
      )}

      {/* Reply Banner Area */}
      {replyingTo && (
        <div className="bg-[#f0f2f5] dark:bg-[#0b1014] border-t app-border px-3 py-2 flex items-center gap-3 animate-in slide-in-from-bottom-2 duration-300">
           <div className="flex-1 bg-black/5 dark:bg-black/20 border-l-4 border-[#21c063] rounded p-2 relative pr-8 overflow-hidden">
             <button onClick={onCancelReply} className="absolute right-2 top-2 text-secondary hover:text-primary"><X size={16}/></button>
             <p className="text-[calc(var(--input-font-size)-4px)] text-[#21c063] font-medium mb-0.5 truncate">
               {replyingTo.sender === 'me' ? 'You' : (replyingTo.senderName || chatName || 'Contact')}
             </p>
             <div className="text-[calc(var(--input-font-size)-5px)] text-secondary flex items-center gap-1.5 truncate">
               {(replyingTo.image || replyingTo.attachment?.type === 'image') && (
                 <span className="inline-flex items-center gap-1 text-primary font-medium shrink-0">
                   <Camera size={13} className="text-secondary" />
                   <span>Photo</span>
                 </span>
               )}
               {(replyingTo.voiceAttachment || replyingTo.attachment?.type === 'audio') && (
                 <span className="inline-flex items-center gap-1 text-primary font-medium shrink-0">
                   <Mic size={13} className="text-[#21c063]" />
                   <span>Voice message</span>
                 </span>
               )}
               <span className="truncate">
                 {replyingTo.text || ((replyingTo.image || replyingTo.attachment?.type === 'image') ? '' : replyingTo.attachment ? 'Attachment' : 'Message')}
               </span>
             </div>
           </div>
        </div>
      )}

      {/* In-Chat Live Camera Capture Modal */}
      {showCameraModal && (
        <CameraCaptureModal
          chatName={chatName}
          onAttachPhoto={(attachment) => {
            setStagedAttachment(attachment);
            inputRef.current?.focus();
          }}
          onSendPhotoNow={(attachment) => {
            triggerHaptic('send');
            onSendMessage(text.trim(), attachment, replyingTo || undefined);
            setText('');
            setStagedAttachment(null);
            if (onCancelReply) onCancelReply();
            if (inputRef.current) {
              inputRef.current.style.height = 'auto';
            }
          }}
          onFallbackNativeCamera={() => cameraInputRef.current?.click()}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      {/* Main Input Bar */}
      <div className="composer-bar bg-transparent px-2 py-2 flex items-end gap-2 relative w-full z-40">
        <input type="file" ref={cameraInputRef} className="hidden" accept="image/*" capture="environment" onChange={(e) => handleFileSelection(e, 'image')} />
        <input type="file" ref={imageInputRef} className="hidden" accept="image/*,video/*" onChange={(e) => handleFileSelection(e, 'image')} />
        <input type="file" ref={docInputRef} className="hidden" accept=".pdf,.doc,.docx,.txt,.md,.xlsx,.pptx" onChange={(e) => handleFileSelection(e, 'document')} />
        <input type="file" ref={audioInputRef} className="hidden" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac,.opus,.webm" onChange={(e) => handleFileSelection(e, 'audio')} />
        <input type="file" ref={stickerInputRef} className="hidden" accept="image/*,.webp" onChange={handleStickerFileSelection} />

        <div className="flex-1 bg-white dark:bg-[#0b1014] rounded-[24px] flex items-end shadow-[0_1px_2px_rgba(11,20,26,.1)] overflow-hidden min-h-[48px]">
          {isRecording ? (
            <div className="flex-1 py-[10px] px-4 flex items-center justify-between text-primary animate-in fade-in duration-200">
              <div className="flex items-center gap-2.5">
                <div className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping shrink-0" />
                <div className="flex items-center gap-1.5 text-red-500 font-semibold text-[14px]">
                  <Mic size={17} />
                  <span>{formatAudioDuration(recordingDuration)}</span>
                </div>
                <span className="text-[12px] text-secondary hidden sm:inline ml-2 animate-pulse">
                  {stagedAttachment?.type === 'image'
                    ? 'Recording voice note for attached photo...'
                    : recordingIncludesSystem
                      ? 'Recording mic + system audio...'
                      : recordingBypassedBt
                        ? 'Recording phone mic (earbuds hi-fi)...'
                        : 'Recording audio...'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={cancelRecording}
                  className="text-secondary hover:text-red-500 p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                  title="Discard voice note"
                >
                  <Trash2 size={20} />
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  className="bg-[#21c063] hover:bg-[#1eb05b] text-white p-1.5 rounded-full shadow transition-all active:scale-95"
                  title="Attach voice note"
                >
                  <Check size={18} strokeWidth={2.5} />
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="relative shrink-0" ref={emojiRef}>
                <button
                  type="button"
                  onClick={handleEmojiClick}
                  aria-expanded={showEmojiPicker}
                  aria-controls="emoji-tray"
                  className={`icon-button transition-colors ${showEmojiPicker ? 'text-[#21c063]' : 'text-[#667781] dark:text-[#8696a0]'} touch-icon cursor-pointer`}
                  title="Open emojis"
                  aria-label="Open emojis"
                >
                  <Smile size={24} strokeWidth={1.8} />
                </button>
              </div>

              <textarea
                ref={inputRef}
                placeholder={stagedAttachment || stagedVoiceNote ? 'Add somethin..' : 'Message'}
                aria-label="Message"
                className="flex-1 bg-transparent outline-none text-[length:var(--input-font-size)] py-3 min-w-0 resize-none max-h-[140px] leading-6 custom-scrollbar disabled:opacity-70"
                value={text}
                rows={1}
                onChange={(e) => {
                  setText(e.target.value);
                  notifyTypingActivity();
                  e.target.style.height = 'auto';
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                onPaste={handlePaste}
                onBeforeInput={handleBeforeInput}
                onDrop={handleDrop}
              />

              <div className="relative shrink-0 flex items-center text-[#667781] dark:text-[#8696a0]" ref={attachRef}>
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiPicker(false);
                    inputRef.current?.blur();
                    setAttachmentError('');
                    setShowAttachmentMenu(!showAttachmentMenu);
                  }}
                  aria-expanded={showAttachmentMenu}
                  aria-controls="attachment-tray"
                  className={`icon-button transition-transform duration-200 ${showAttachmentMenu ? 'text-[#21c063]' : ''}`}
                  title="Attach"
                >
                  <Paperclip size={23} strokeWidth={1.8} className="-rotate-45" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('tap');
                    setShowAttachmentMenu(false);
                    setShowEmojiPicker(false);
                    inputRef.current?.blur();
                    if (loadCameraPrefs().preferNativeCamera) cameraInputRef.current?.click();
                    else setShowCameraModal(true);
                  }}
                  className="icon-button composer-camera transition-colors active:scale-95"
                  title="Camera"
                >
                  <Camera size={23} strokeWidth={1.8} />
                </button>

                {/* Quick Mic action inside composer when an image is staged and voice note not yet recorded */}
                {stagedAttachment?.type === 'image' && !stagedVoiceNote && (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="icon-button !w-9 !h-9 sm:!w-10 sm:!h-10 text-[#21c063] hover:opacity-80 active:scale-95"
                    title="Attach voice note to photo"
                  >
                    <Mic size={21} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="w-[48px] h-[48px] shrink-0 mb-[0.5px]">
          {text.trim() || stagedAttachment || stagedVoiceNote ? (
            <button
              onClick={handleSend}
              className="w-full h-full bg-[#21c063] hover:bg-[#1eb05b] rounded-full flex items-center justify-center text-white transition-all duration-150 active:scale-90 hover:scale-105 shadow-[0_2px_8px_rgba(33,192,99,0.3)] touch-btn"
              title="Send"
            >
              <SendHorizontal size={24} fill="currentColor" strokeWidth={1} className="ml-1" />
            </button>
          ) : (
            <button
              onClick={() => {
                triggerHaptic(isRecording ? 'tap' : 'send');
                if (isRecording) stopRecording();
                else startRecording();
              }}
              className={`w-full h-full rounded-full flex items-center justify-center text-white transition-all duration-150 active:scale-90 hover:scale-105 shadow-[0_2px_8px_rgba(33,192,99,0.3)] touch-btn ${isRecording ? 'bg-red-500 hover:bg-red-600 animate-pulse' : 'bg-[#21c063] hover:bg-[#1eb05b]'}`}
              title={isRecording ? "Stop recording" : "Record voice note"}
            >
              {isRecording ? <Square size={18} fill="currentColor" /> : <WhatsAppMicIcon size={24} className="ml-[1px]" />}
            </button>
          )}
        </div>

        {/* Authentic WhatsApp Attachment Menu Sheet */}
        {showAttachmentMenu && (
          <div ref={attachMenuRef} id="attachment-tray" role="region" aria-label="Attachments" className="attachment-tray absolute bottom-[calc(100%+4px)] left-2 md:left-auto md:right-14 w-[calc(100%-16px)] md:w-[360px] app-panel shadow-lg rounded-2xl p-4 animate-in fade-in slide-in-from-bottom-3 border app-border z-[100] origin-bottom">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-secondary">Share in this chat</span>
              <button type="button" className="icon-button" aria-label="Close attachments" onClick={() => setShowAttachmentMenu(false)}><X size={20} /></button>
            </div>
            <div className="grid grid-cols-4 gap-y-4 gap-x-2">
              {/* Gallery */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); imageInputRef.current?.click(); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <ImageIcon size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Gallery</span>
              </button>

              {/* Camera */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); if (loadCameraPrefs().preferNativeCamera) cameraInputRef.current?.click(); else setShowCameraModal(true); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <Camera size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Camera</span>
              </button>

              {/* Location */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => {
                setShowAttachmentMenu(false);
                if (navigator.geolocation) {
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      const lat = pos.coords.latitude.toFixed(5);
                      const lng = pos.coords.longitude.toFixed(5);
                      onSendMessage(`📍 Location: https://maps.google.com/?q=${lat},${lng}`);
                    },
                    () => {
                      setAttachmentError('Location unavailable. Allow location access and try again.');
                    }, { timeout: 10000, maximumAge: 0 }
                  );
                } else {
                  setAttachmentError('Location sharing is not supported by this browser.');
                }
              }}>
                <div className="attachment-icon flex items-center justify-center">
                  <MapPin size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Location</span>
              </button>

              {/* With Me (replaces static Contact text stub) */}
              <button
                type="button"
                className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card"
                onClick={() => {
                  setShowAttachmentMenu(false);
                  onOpenWithMe?.();
                }}
              >
                <div className={`attachment-icon flex items-center justify-center ${hasActiveActivity ? 'ring-2 ring-[#21c063] text-[#21c063]' : ''}`}>
                  <Compass size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">With Me</span>
              </button>

              {/* Document */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); docInputRef.current?.click(); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <FileText size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Document</span>
              </button>

              {/* Audio */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); audioInputRef.current?.click(); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <Headphones size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Audio</span>
              </button>

              {/* Games (replaces static Poll text stub) */}
              <button
                type="button"
                className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card"
                onClick={() => {
                  setShowAttachmentMenu(false);
                  onOpenGames?.();
                }}
              >
                <div className={`attachment-icon flex items-center justify-center ${hasActiveGame ? 'ring-2 ring-[#21c063] text-[#21c063]' : ''}`}>
                  <Gamepad2 size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Games</span>
              </button>

              {/* Event */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); setShowEventModal(true); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <Calendar size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Event</span>
              </button>

              {/* Sticker */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => { setShowAttachmentMenu(false); stickerInputRef.current?.click(); }}>
                <div className="attachment-icon flex items-center justify-center">
                  <Sticker size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">Sticker</span>
              </button>

              {/* AI Images */}
              <button type="button" className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card" onClick={() => {
                setShowAttachmentMenu(false);
                setText('@image Send me a photo of ');
                inputRef.current?.focus();
              }}>
                <div className="attachment-icon flex items-center justify-center">
                  <Sparkles size={26} strokeWidth={2} />
                </div>
                <span className="text-[12px] font-normal text-primary text-center">AI Images</span>
              </button>

              {/* Photo Curator (fills 12th slot for clean 4x3 mobile grid!) */}
              {onOpenCurator && (
                <button
                  type="button"
                  className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card"
                  onClick={() => {
                    setShowAttachmentMenu(false);
                    onOpenCurator();
                  }}
                >
                  <div className="attachment-icon flex items-center justify-center">
                    <Wand2 size={26} strokeWidth={2} />
                  </div>
                  <span className="text-[12px] font-normal text-primary text-center">Curator</span>
                </button>
              )}

              {/* System Audio for Voice Notes */}
              {onUpdateSettings && (
                <button
                  type="button"
                  disabled={!systemAudioSupported}
                  title={systemAudioSupported ? 'Mix system or tab audio into voice notes' : 'System audio capture is only available on desktop browsers'}
                  className="flex flex-col items-center gap-1.5 cursor-pointer group rounded-xl py-1 touch-card disabled:opacity-45"
                  onClick={() => {
                    onUpdateSettings({ includeSystemAudioInVoiceNotes: !settings?.includeSystemAudioInVoiceNotes });
                    setShowAttachmentMenu(false);
                  }}
                >
                  <div className={`attachment-icon flex items-center justify-center ${settings?.includeSystemAudioInVoiceNotes && systemAudioSupported ? 'ring-2 ring-[#21c063] text-[#21c063]' : ''}`}>
                    <Volume2 size={26} strokeWidth={2} />
                  </div>
                  <span className="text-[12px] font-normal text-primary text-center">
                    {settings?.includeSystemAudioInVoiceNotes && systemAudioSupported ? 'Sys Audio On' : 'Sys Audio'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Authentic WhatsApp Emoji, GIF & Sticker Picker Tray */}
        {showEmojiPicker && (
          <div
            ref={emojiMenuRef}
            id="emoji-tray"
            role="region"
            aria-label="Emoji, GIF and sticker picker"
            className="emoji-tray absolute bottom-[calc(100%+4px)] left-2 md:left-3 z-[100] w-[calc(100%-16px)] md:w-[390px] max-w-[420px]"
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          >
            <EmojiPickerTray
              onSelectEmoji={handleSelectEmoji}
              onSelectGif={handleSelectGif}
              onSelectSticker={handleSelectSticker}
              onClose={() => setShowEmojiPicker(false)}
              giphyApiKey={settings?.giphyApiKey}
              onOpenSettings={onOpenSettings}
            />
          </div>
        )}

      </div>

    </div>
  );
};
