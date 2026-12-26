import type { Chat, DiaryEntryType, StoryGenerationOptions } from '../../types';

// Types shared between App (eager, type-only import) and the lazy Diary Studio chunk.

export type DiaryStudioOrigin = 'shelf' | 'profile' | 'chat';

export interface DiaryComposerPrefill {
  title?: string;
  startDate?: string;
  endDate?: string;
  summary?: string;
  entryType?: DiaryEntryType;
  storyMode?: boolean;
  storySourceText?: string;
  storySourceLabel?: string;
  creativity?: number;
  storyOptions?: StoryGenerationOptions;
  photoSources?: Array<{ src: string; caption?: string; sourceMessageId?: string }>;
}

export type DiaryStudioIntent =
  | { type: 'read'; bubbleId?: string }
  | { type: 'compose'; ai?: boolean; prefill?: DiaryComposerPrefill }
  | { type: 'import' }
  | { type: 'export' };

export interface DiaryStudioRequest {
  origin: DiaryStudioOrigin;
  chatId?: string;
  intent?: DiaryStudioIntent;
}

/** Commits a synchronous chat mutation (App wraps `commitChatUpdate`); returns false if saving failed. */
export type UpdateDiaryChat = (chatId: string, updater: (chat: Chat) => Chat) => boolean;
