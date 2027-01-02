
export type MessageStatus = 'sent' | 'delivered' | 'read' | 'failed' | 'pending';

export interface FileAttachment {
  name: string;
  data: string; // Base64 (original or preview)
  type: 'image' | 'document' | 'audio' | 'video';
  size?: number;
  duration?: number;
  mediaId?: string; // ID for IndexedDB storage
  isGif?: boolean;
}

export interface Message {
  call?: { id: string; duration: number; outcome: 'ended' | 'failed' | 'cancelled'; diary: 'none' | 'pending' | 'saved'; startedAt?: number; endedAt?: number; failureReason?: string; transcript?: { speaker: 'me' | 'other'; text: string; interrupted?: boolean }[]; summary?: string };
  id: string;
  text: string;
  date?: string; // Local date key (YYYY-MM-DD) used for chat day dividers and memories
  timestamp: string;
  sender: 'me' | 'other';
  senderName?: string; // For groups
  senderId?: string;   // For groups
  status?: MessageStatus;
  isDeleted?: boolean;
  image?: string; // Base64 image data (fall back or small previews)
  mediaId?: string; // ID for IndexedDB storage (image / primary media)
  attachment?: FileAttachment;
  voiceAttachment?: FileAttachment; // Attached voice note (when paired with image or standalone)
  voiceMediaId?: string; // ID for IndexedDB storage for attached voice note
  voiceDuration?: number; // Duration of attached voice note in seconds
  audioTranscript?: string; // Cached transcription / lyrics & audio notes for long voice notes or shared songs
  replyToMessage?: Message;
  responseToMessageId?: string; // Durable reply receipt for interrupted outbox acknowledgement.
  deliveryGroupId?: string; // Original prompt/stack boundary, retained for manual retry.
  isEvent?: boolean;
  eventTitle?: string;
  timestampEpoch?: number;
  isImageRequest?: boolean;
  isMemoryRecall?: boolean;
  isAtcReference?: boolean;
  hasMeReference?: boolean;
  atcMediaId?: string;
  reactions?: string[];
  isStarred?: boolean;
  isSticker?: boolean;
  isGif?: boolean;
}

// Phase 4 Diary Studio: every field below is optional, so legacy memory exports keep working unchanged.
export type DiaryEntryType =
  | 'diary'
  | 'recollection'
  | 'chronicle'
  | 'story'
  | 'trip'
  | 'call'
  | 'custom'
  | 'capsule';

export type DiaryStationeryThemeId =
  | 'cream-parchment'
  | 'midnight-gold'
  | 'kraft-scrapbook'
  | 'pressed-floral'
  | 'ruled-ledger'
  | 'rainy-dusk'
  | 'matcha-linen'
  | 'blush-vellum'
  | 'starry-plum'
  | 'vintage-postcard'
  | 'ocean-mist'
  | 'espresso-journal';

export type DiaryFontPreset =
  | 'literary-serif'
  | 'handwritten'
  | 'typewriter'
  | 'clean-sans'
  | 'storybook-script'
  | 'modern-editorial'
  | 'fountain-pen'
  | 'soft-rounded';

export type DiaryMoodId =
  | 'warm'
  | 'nostalgic'
  | 'late-night'
  | 'playful'
  | 'heartfelt'
  | 'milestone'
  | 'quiet'
  | 'bittersweet';

export interface DiaryPhotoMoment {
  id: string;
  mediaId: string;          // IndexedDB key (`diary-photo-...`)
  caption?: string;
  takenLabel?: string;      // e.g. "Cafe window, 4:15 PM"
  frameStyle?:
    | 'polaroid'
    | 'washi'
    | 'minimal'
    | 'stamp'
    | 'polaroid-black'
    | 'polaroid-pastel'
    | 'film-strip'
    | 'photo-corners'
    | 'notebook-clip';
  rotation?: number;        // subtle -4..+4 deg tilt
  afterParagraph?: number;  // anchor placement inside entry prose
  sourceMessageId?: string; // if picked from chat
  createdAt: string;
}

export interface DiaryAudioPin {
  id: string;
  mediaId: string;          // IndexedDB key (`diary-audio-...`)
  label: string;            // e.g. "Her laugh at 1:30 AM"
  durationSec?: number;
  afterParagraph?: number;
  sourceMessageId?: string;
  createdAt: string;
}

export interface DiaryHighlight {
  id: string;
  quote: string;
  color?: 'amber' | 'rose' | 'sage' | 'ink';
  note?: string;            // delicate margin annotation
}

export interface DiaryNarrationChunkMeta {
  paragraphIndices: number[];
  startSec: number;
  endSec: number;
}

export interface DiaryNarrationMeta {
  mediaId: string;          // IndexedDB key (`diary-narration-${bubbleId}`)
  voiceLabel: string;       // e.g. "Aoede (Prebuilt)"
  voiceModel: string;       // 'gemini-3.8-flash-tts'
  durationSec: number;
  createdAt: string;
  sourceTextHash: string;   // FNV-1a hex of normalized spoken prose
  chunkCount: number;
  chunks?: DiaryNarrationChunkMeta[]; // powers read-along highlight & auto-turn
}

export interface MemoryBubble {
  callId?: string;
  id: string;
  chatId: string;
  title: string;
  startDate: string;
  endDate: string;
  summary: string;
  createdAt: string;
  updatedAt?: string;

  // Phase 4 optional extensions:
  entryType?: DiaryEntryType;
  mood?: DiaryMoodId;
  location?: string;
  weather?: string;         // optional poetic stamp ("Rainy night", "Winter sun")
  chapter?: string;         // grouping label ("Exam Week", "December Memories")
  tags?: string[];
  themeId?: DiaryStationeryThemeId;
  fontPreset?: DiaryFontPreset;
  isBookmarked?: boolean;
  isFavorite?: boolean;
  unlockAt?: string;        // ISO date YYYY-MM-DD (time-capsule sealed letter)
  sealedPrompt?: string;    // e.g. "Open on your birthday"
  signOff?: string;         // optional handwritten closing line override
  photoMoments?: DiaryPhotoMoment[];
  audioPins?: DiaryAudioPin[];
  highlights?: DiaryHighlight[];
  narration?: DiaryNarrationMeta;
}

export interface DiaryNotebookMeta {
  coverTitle?: string;
  coverSubtitle?: string;
  dedication?: string;
  coverTheme?: DiaryStationeryThemeId;
  coverMediaId?: string;    // optional IndexedDB custom cover photo
  defaultTheme?: DiaryStationeryThemeId;
  defaultFont?: DiaryFontPreset;
  defaultSignOff?: string;
  soundEffects?: boolean;   // gentle subtle paper-turn sound (default: false)
  lastOpenedBubbleId?: string;
  lastOpenedPageIndex?: number;
  // Local privacy lock (PBKDF2/SHA-256 salted hash via Web Crypto, never a plain PIN)
  lock?: {
    enabled: boolean;
    saltHex: string;
    hashHex: string;
    hint?: string;
    updatedAt: string;
  };
}

export interface StoryGenerationOptions {
  language?: string;
  length?: string;
  pov?: string;
  writingStyle?: string;
  genreMood?: string;
  tense?: string;
  openingHook?: string;
  pacing?: string;
  endingTone?: string;
  voiceCadence?: string;
  background?: string;
  focusNote?: string;
}

export interface DiaryBundleAsset {
  key: string;
  zipPath: string;
  mimeType: string;
  kind: 'photo' | 'audio-pin' | 'narration' | 'cover';
}

// Versioned envelope for enriched `.json` and `.zip` diary import/export.
export interface DiaryBundleEnvelope {
  version: 2;
  type: 'wassap-diary-bundle';
  exportedAt: string;
  persona: { name: string; avatar?: string; notebookMeta?: DiaryNotebookMeta };
  entries: MemoryBubble[];
  assets?: DiaryBundleAsset[];
}

export interface PendingLocationTransition {
  destination: string;
  proposedBy: 'me' | 'other';
  turnsObserved: number;
}

export interface SessionMemoryState {
  todayDate: string;
  /** Date of the older day preserved alongside todayDate inside the 25-tile Active window (Yesterday in 3-Day Memory). */
  activeWindowStartDate?: string;
  currentLocation: string;
  currentCompany: string;
  todayTimeline: string[];
  activeMemoryDoc?: string;
  pendingTransition?: PendingLocationTransition;
  /** Frozen recap slot (holds Day Before Yesterday in 3-Day Active Memory; field names retained for backup compatibility). */
  yesterdayDate?: string;
  yesterdaySummary?: string;
  yesterdayActiveDoc?: string;
  yesterdayReviewDate?: string;
  yesterdayReviewSource?: 'ai-helium' | 'ai-hydrogen' | 'local' | 'user';
  yesterdayPendingPlans?: string[];
  pendingPassiveActiveDoc?: string;
  pendingPassiveSourceDate?: string;
  lastProcessedMessageId?: string;
  lastAiSyncedMessageId?: string;
  messagesSinceAiSync?: number;
  lastSyncedAt?: string;
  lastSyncSource?: 'local' | 'auto-ai';
  userEditedAt?: string;
  userEditedAfterMessageId?: string;
  userCorrectionNote?: string;
  updatedAt?: string;
}

export interface ClearChatMemoryOptions {
  clearActiveMemory?: boolean;
  clearPassiveMemory?: boolean;
  clearDiaryMemories?: boolean;
}

export interface TimeTrigger {
  id: string;
  context: string; // e.g. "Morning greeting"
  startTime: string; // e.g. "08:00"
  endTime: string;   // e.g. "09:00"
  lastTriggered?: string; // Date string (YYYY-MM-DD)
  lastTriggerType?: 'normal' | 'catchup';
}

export interface InactivityTrigger {
  enabled: boolean;
  hours: number;
  minutes: number;
  seconds: number;
}

export interface PersonaAutomation {
  enabled: boolean;
  timeTriggers: TimeTrigger[];
  inactivity: InactivityTrigger;
  lastInactivityTriggered?: number; // Timestamp
  lastInactivityType?: 'inactivity';
}

export interface PersonaScheduleBlock {
  id: string;
  startTime: string;
  endTime: string;
  context: string;
}

export interface PersonaSchedule {
  enabled: boolean;
  weekday: PersonaScheduleBlock[];
  weekend: PersonaScheduleBlock[];
  holidayDates?: string[];
  weekendDays?: number[]; // 0 for Sunday, 1 for Monday, etc.
}

export interface HumaneSettings {
  enabled: boolean;
  banRoboticLanguage: boolean;
  humanImperfections: boolean;
  varyMessageLength: boolean;
  varyMessageLengthPrompt?: string;
  moodSliderEnabled: boolean;
  moodValue: number; // 0 to 100
}

export type VoiceNoteFrequency = 'off' | 'occasional' | 'frequent' | 'always';
export type VoiceSourceType = 'prebuilt' | 'designed' | 'replicated';

export interface CustomVoiceItem {
  id: string; // voice_... or voicekey_...
  name: string;
  type: 'designed' | 'replicated';
  createdAt: number;
  model: string; // e.g. 'gemini-3.8-flash-tts'
  gender?: 'female' | 'male' | 'neutral';
  languageCode?: string;
  promptDescription?: string; // If designed
  sampleAudioDataUrl?: string; // Cached audio preview for instantaneous browser audition
  storageMode?: 'stored' | 'ephemeral';
}

export interface PersonaVoiceSettings {
  voiceName: string; // e.g. 'Aoede' or 'Fenrir' (Prebuilt fallback)
  voiceModel?: string; // e.g. '' (app default) | 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts' | 'gemini-3.1-flash-tts-preview'
  frequency: VoiceNoteFrequency;
  voiceForVoice: boolean; // default: true

  // Feature A: Voice Design (Togglable)
  enableVoiceDesign?: boolean;
  designedVoiceId?: string;
  designedVoiceName?: string;

  // Feature B: Voice Replication (Togglable)
  enableVoiceReplication?: boolean;
  replicatedVoiceId?: string;
  replicatedVoiceName?: string;
  replicationStorageMode?: 'stored' | 'ephemeral';

  // Feature C: Voice Prompting & Acting Styles (Togglable)
  enableVoicePrompting?: boolean; // Toggles whether pitch, pacing, and emotional acting style directives influence voice notes
  stylePrompt?: string; // Custom turn-level delivery style directive (for 3.8 models, e.g. "whispering", "cheerful and energetic")
  pitchTone?: string; // e.g. 'high pitch', 'deep tone', 'soft & breathy'
  paceSpeed?: string; // 'default' | 'speaking slowly' | 'speaking rapidly'
}

export interface Chat {
  id: string;
  archived?: boolean;
  pinned?: boolean;
  name: string;
  avatar: string;
  lastMessage: string;
  lastMessageTime: string;
  unreadCount?: number;
  status?: 'online' | 'offline' | 'typing...';
  lastSeenTime?: string;
  messages: Message[];
  about?: string;
  role?: string;
  language?: string;
  speechStyle?: string;
  systemInstruction?: string;
  isGroup?: boolean;
  memberIds?: string[]; // IDs of personas in the group
  memoryEnabled?: boolean;
  timeAwarenessEnabled?: boolean;
  memoryBubbles?: MemoryBubble[];
  diaryNotebookMeta?: DiaryNotebookMeta;
  sessionMemory?: SessionMemoryState;
  permaMemories?: PermaMemoryItem[];
  dismissedPermaKeys?: string[];
  lastPassiveSyncAt?: string;
  autoDiaryAttemptedKeys?: Record<string, number>;
  lastGeneratedImageMediaId?: string;
  lastGeneratedImageContext?: LastGeneratedImageContext;
  pendingAtcReference?: PendingAtcReference;
  activeActivitySession?: ActiveActivitySession;
  activeGameState?: ActiveGameState;
  activeWatchSession?: ActiveWatchSession;
  homeLife?: HomeLifeConfig;
  wardrobePresets?: WardrobePreset[];
  schedule?: PersonaSchedule;
  automation?: PersonaAutomation;
  humaneSettings?: HumaneSettings;
  voiceSettings?: PersonaVoiceSettings;
  imageModel?: string; // e.g. 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1' | 'gemini-nano-banana-3'
  voiceModel?: string; // e.g. 'gemini-3.8-flash-tts' or 'gemini-3.8-flash-lite-tts'
}

export interface UserProfile {
  name: string;
  about: string;
  status: string;
  avatar: string;
}

export interface PersonaTemplate {
  id: string;
  name: string;
  prompt: string;
}

export type AiProvider = 'vertex' | 'studio';
export type VertexCustomLocation = 'express' | 'global' | 'us';
export type TimeMode = 'device' | 'custom';

export interface AppSettings {
  aiProvider?: AiProvider; // 'vertex' (Built-in Server Credits) | 'studio' (Custom API Key: AI Studio or Vertex AI Platform)
  theme: 'light' | 'dark';
  shareUserInfo: boolean;
  apiKey?: string;
  vertexCustomProjectId?: string;
  vertexCustomLocation?: VertexCustomLocation;
  shareTimeContext?: boolean;
  shareCalendarNotes?: boolean;
  useSearchGrounding?: boolean;
  selectedModel?: string;
  selectedImageModel?: string; // 'gemini-nano-banana-3' | 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image'
  imageModelMigratedV3?: boolean;
  selectedVoiceModel?: string; // 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts' | 'gemini-3.1-flash-tts-preview'
  selectedLiveModel?: string;
  liveModelMigratedV4?: boolean;
  calendarNotes?: string;
  enableNotifications?: boolean;
  fontSize?: number;
  customTemplates?: PersonaTemplate[];
  enableTextStacking?: boolean;
  textStackingDelay?: number;
  enableDynamicOnlinePresence?: boolean;
  chatWallpaper?: string;
  chatWallpaperOpacity?: number;
  isVertexUnlocked?: boolean;
  timeMode?: TimeMode;
  customTimeOffsetMs?: number;
  clientTimeContext?: string;
  giphyApiKey?: string;
  voiceNoteMicDeviceId?: string;
  avoidBluetoothScoWhenRecording?: boolean;
  includeSystemAudioInVoiceNotes?: boolean;
  sessionMemoryEnabled?: boolean;
  sessionMemoryMode?: 'auto' | 'local';
  disableAutoAiUsage?: boolean; // Master Dev Saver toggle: pauses all automatic/background AI calls without clearing sub-preferences
  autoActiveMemoryEnabled?: boolean; // Granular: 3-day Active Memory delta sync (20+ msgs + 3 min rest)
  autoYesterdayFreezeEnabled?: boolean; // Granular: midnight rollover Yesterday recap/freeze
  autoPassiveMemoryEnabled?: boolean; // Granular: once-daily Passive Relationship Memory curation
  autoPersonaTriggersEnabled?: boolean; // Granular: scheduled greetings, catch-ups & inactivity check-ins
  autoHomeCheckInsEnabled?: boolean; // Granular: global switch for Our Home auto check-ins
  autoWatchNudgesEnabled?: boolean; // Granular: global switch for Movie/Binge timer nudges
  autoTranscribeLongAudioEnabled?: boolean; // Granular: automatic transcription for voice notes > 90s
  autoDiaryEnabled?: boolean;
  autoDiaryMinMessages?: number;
  autoRecollectionMinMessages?: number;
}

export type FilterType = 'All' | 'Unread' | 'Favourites' | 'Groups';

export interface PersonaBackupData {
  version: 1;
  type: 'wassap-persona-backup';
  exportedAt: string;
  persona: {
    name: string;
    avatar: string;
    about?: string;
    role?: string;
    language?: string;
    speechStyle?: string;
    systemInstruction?: string;
    voiceSettings?: PersonaVoiceSettings;
    schedule?: PersonaSchedule;
    automation?: PersonaAutomation;
    humaneSettings?: HumaneSettings;
    memoryEnabled?: boolean;
    timeAwarenessEnabled?: boolean;
    memoryBubbles?: MemoryBubble[];
    diaryNotebookMeta?: DiaryNotebookMeta;
    sessionMemory?: SessionMemoryState;
    permaMemories?: PermaMemoryItem[];
    dismissedPermaKeys?: string[];
    lastPassiveSyncAt?: string;
    lastGeneratedImageMediaId?: string;
    lastGeneratedImageContext?: LastGeneratedImageContext;
    pendingAtcReference?: PendingAtcReference;
    activeActivitySession?: ActiveActivitySession;
    activeGameState?: ActiveGameState;
    activeWatchSession?: ActiveWatchSession;
    homeLife?: HomeLifeConfig;
    wardrobePresets?: WardrobePreset[];
    imageModel?: string;
    voiceModel?: string;
  };
}

export interface LastGeneratedImageContext {
  outfit?: string;
  setting?: string;
  lighting?: string;
  pose?: string;
  caption?: string;
  mode?: 'selfie' | 'candid' | 'pov';
  mediaId?: string;
  url?: string;
  updatedAt: string;
}

export interface PendingAtcReference {
  mediaId?: string;
  url?: string;
  mimeType?: string;
  caption?: string;
  messageId?: string;
  createdAt: string;
}

export type PermaMemoryCategory = 'date' | 'promise' | 'fact' | 'preference' | 'milestone';
export type PermaMemoryRecurrence = 'none' | 'yearly' | 'monthly';
export type PermaMemoryTier = 'permanent' | 'temporary';

export interface PermaMemoryItem {
  id: string;
  text: string;
  category: PermaMemoryCategory;
  tier?: PermaMemoryTier;
  eventDate?: string;
  eventTime?: string;
  expiresAfterDate?: string;
  recurrence?: PermaMemoryRecurrence;
  source?: 'auto-rollover' | 'auto-acute' | 'pin' | 'manual';
  sourceMessageId?: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt?: string;
}

// Phase 5A: "With Me" Outing / Activity Mode & Built-In Games
export type ActivityPresetId =
  | 'cafe'
  | 'walk'
  | 'errands'
  | 'trek'
  | 'trip'
  | 'home'
  | 'study'
  | 'custom';

export type ActivityVibeId = 'chill' | 'playful' | 'curious' | 'cozy' | 'hype';

export interface ActivityChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface ActivitySpatialBlueprint {
  settingSummary: string;
  localFlavor: string[];
  stages: string[];
  checklist: ActivityChecklistItem[];
  grounded?: boolean;
  source?: 'ai-grounded' | 'ai' | 'preset';
  updatedAt: string;
}

export interface ActiveActivitySession {
  id: string;
  presetId: ActivityPresetId;
  title: string;
  location?: string;
  coordinates?: { lat: number; lng: number };
  vibe: ActivityVibeId;
  startedAt: string;
  stageIndex: number;
  stages: string[];
  checklist: ActivityChecklistItem[];
  spatialSummary: string;
  localFlavor: string[];
  grounded?: boolean;
  notes?: string;
  updatedAt: string;
}

export type GameType =
  | '20-questions'
  | 'truth-or-dare'
  | 'trivia'
  | 'story-builder'
  | 'word-chain';

export interface ActiveGameState {
  id: string;
  gameType: GameType;
  topic?: string;
  starterRole?: 'persona' | 'user';
  round: number;
  startedAt: string;
  updatedAt: string;
}

// Phase 5B: Memory Studio, Wardrobe Presets, Trips & Smart Photo Curator
export interface WardrobePreset {
  id: string;
  name: string;
  description?: string;
  refMediaId?: string;
  refUrl?: string;
  createdAt: string;
  updatedAt?: string;
}

export type CuratorFramingMode = 'solo' | 'selfie' | 'candid';

export interface StudioMoment {
  id: string;
  kind: 'raw' | 'curated' | 'edited';
  mediaId: string;
  chatId?: string;
  tripId?: string;
  caption?: string;
  location?: string;
  dateKey: string;
  includePersona?: boolean;
  userInFrame?: boolean;
  framingMode?: CuratorFramingMode;
  outfitText?: string;
  promptUsed?: string;
  sourceMediaId?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface MomentArticlePhoto {
  photoId: string;
  mediaId?: string;
  inlineUrl?: string;
  caption: string;
  dateKey?: string;
  location?: string;
}

export interface MomentArticleSection {
  id: string;
  heading: string;
  body: string;
  photos: MomentArticlePhoto[];
}

export interface MomentArticle {
  id: string;
  chatId: string;
  title: string;
  subtitle?: string;
  description?: string;
  coverMediaId?: string;
  coverInlineUrl?: string;
  dateRangeLabel?: string;
  photoCount: number;
  sections: MomentArticleSection[];
  closingNote?: string;
  mood?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface TripRecord {
  id: string;
  title: string;
  location?: string;
  startDate: string;
  endDate: string;
  chatIds: string[];
  momentIds: string[];
  outfitPresetId?: string;
  notes?: string;
  source: 'planned' | 'detected' | 'manual';
  sourceKey?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CuratorSuggestion {
  personAlreadyInFrame: boolean;
  lightingMood: string;
  cameraAngle: string;
  suggestedPlacement: string;
  suggestedOutfit: string;
  suggestedCaption: string;
  personaNote: string;
  mood: string;
}

export type PhotoEditorCropAspect = 'free' | '1:1' | '4:5' | '3:4' | '16:9';
export type PhotoEditorFrame = 'none' | 'polaroid' | 'film' | 'postcard' | 'minimal';
export type PhotoEditorCaptionStyle = 'clean' | 'handwritten';

export interface PhotoEditorState {
  cropAspect: PhotoEditorCropAspect;
  rotateDeg: 0 | 90 | 180 | 270;
  straightenDeg: number; // -15..15
  flipH: boolean;
  flipV: boolean;
  exposure: number; // -100..100
  contrast: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  warmth: number; // -100..100
  tint: number; // -100..100
  saturation: number; // -100..100
  fade: number; // 0..100
  grain: number; // 0..100
  vignette: number; // 0..100
  softness: number; // 0..100
  frame: PhotoEditorFrame;
  showDateStamp: boolean;
  dateText: string;
  showLocationStamp: boolean;
  locationText: string;
  captionText: string;
  captionStyle: PhotoEditorCaptionStyle;
}

// Phase 5C: Movie, Anime & Web Series Watch Mode (Timestamp-Stacked Cache + Behaviors + Idle Auto-Text Nudges)
export type WatchPacing = 'manual' | 'quiet' | 'normal' | 'chatty';
export type WatchMediaType = 'movie' | 'web-series' | 'anime' | 'custom';
export type WatchBehavior = 'blind' | 'rewatch' | 'analyst';

export interface MovieBeat {
  id: string;
  atSec: number;
  endSec?: number;
  label: string;
  mood: string;
  spoilerSafeCue: string;
  details?: string;
  reactionHint: string;
  importance: 1 | 2 | 3;
  triggered?: boolean;
  skipped?: boolean;
}

export interface SrtCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ActiveWatchSession {
  id: string;
  title: string;
  episode?: string;
  mediaType?: WatchMediaType;
  behavior?: WatchBehavior;
  startedAt: string;
  baseElapsedSec: number;
  running: boolean;
  lastResumedAtMs?: number;
  runtimeSec: number;
  pacing: WatchPacing;
  autoNudgeDisabled?: boolean;
  customIdleMin?: number;
  customCooldownMin?: number;
  whisperMode: boolean;
  includePriorContext?: boolean;
  priorContextNote?: string;
  seriesPriorSummary?: string;
  includeAfterContext?: boolean;
  afterContextNote?: string;
  aftermathSummary?: string;
  grounded?: boolean;
  fromCache?: boolean;
  cacheKey?: string;
  fetchedAt?: string;
  beats: MovieBeat[];
  srtCues?: SrtCue[];
  lastNudgeAtMs?: number;
  lastMood?: string;
  updatedAt: string;
}

// Phase 5E: "Living Together" (Our Home Mode) — persistent same-roof baseline state
export type HomeProximity = 'both-home' | 'user-out' | 'persona-out' | 'both-out';
export type HomeTypeId = 'studio' | '1bhk' | '2bhk' | 'house' | 'hostel';
export type HomeIndicatorStyle = 'both' | 'font' | 'tint' | 'off';
export type HomeCommStyle = 'cozy-texting' | 'light-rp';

export interface HomeRoomConfig {
  id: string;
  name: string;
  note?: string;
  enabled: boolean;
  photoMediaId?: string;
}

export interface HomeBoardItem {
  id: string;
  text: string;
  done: boolean;
}

export interface HomeLifeConfig {
  enabled: boolean;
  homeType: HomeTypeId;
  homeLabel?: string;
  vibes: string[];
  rooms: HomeRoomConfig[];
  proximity: HomeProximity;
  userRoomId?: string;
  personaRoomId?: string;
  household?: string;
  quirks: string[];
  rules?: string;
  board: HomeBoardItem[];
  commStyle: HomeCommStyle;
  indicatorStyle: HomeIndicatorStyle;
  autoCheckInsEnabled: boolean;
  autoCheckInCooldownHours?: number;
  lastHomeCheckInAtMs?: number;
  updatedAt: string;
}
