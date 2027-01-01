import type { PersonaBackupData } from '../types';

export function parsePersonaBackup(raw: unknown): PersonaBackupData['persona'] {
  const object = (value: unknown): value is Record<string, any> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const fail = (): never => { throw new Error('Invalid persona backup: check the names, settings, schedules, and memories.'); };
  if (!object(raw)) return fail();
  const data = raw.persona === undefined ? raw : raw.persona;
  if (!object(data) || typeof data.name !== 'string' || !data.name.trim()) return fail();
  const fields = (value: Record<string, any>, keys: string[], type: string) => {
    if (keys.some(key => value[key] !== undefined && typeof value[key] !== type)) fail();
  };
  fields(data, ['avatar', 'about', 'role', 'speechStyle', 'language', 'systemInstruction', 'imageModel', 'voiceModel', 'lastGeneratedImageMediaId', 'lastPassiveSyncAt'], 'string');
  if (data.language !== undefined && data.language.length > 160) return fail();
  fields(data, ['memoryEnabled', 'timeAwarenessEnabled'], 'boolean');
  if (data.voiceSettings !== undefined) {
    const voice = data.voiceSettings;
    if (!object(voice)) return fail();
    fields(voice, ['voiceName', 'voiceModel', 'frequency', 'designedVoiceId', 'designedVoiceName', 'replicatedVoiceId', 'replicatedVoiceName', 'replicationStorageMode', 'stylePrompt', 'pitchTone', 'paceSpeed'], 'string');
    fields(voice, ['voiceForVoice', 'enableVoiceDesign', 'enableVoiceReplication', 'enableVoicePrompting'], 'boolean');
    if (voice.frequency !== undefined && !['off', 'occasional', 'frequent', 'always'].includes(voice.frequency)) return fail();
  }
  if (data.humaneSettings !== undefined) {
    if (!object(data.humaneSettings)) return fail();
    fields(data.humaneSettings, ['enabled', 'banRoboticLanguage', 'humanImperfections', 'varyMessageLength', 'moodSliderEnabled'], 'boolean');
    fields(data.humaneSettings, ['varyMessageLengthPrompt'], 'string');
    if (data.humaneSettings.moodValue !== undefined && (!Number.isFinite(data.humaneSettings.moodValue) || data.humaneSettings.moodValue < 0 || data.humaneSettings.moodValue > 100)) return fail();
  }
  const blocks = (items: unknown, trigger = false) => {
    if (!Array.isArray(items)) return fail();
    for (const item of items) {
      if (!object(item) || ['id', 'context', 'startTime', 'endTime'].some(key => typeof item[key] !== 'string')) return fail();
      if (![item.startTime, item.endTime].every(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return fail();
      if (trigger) fields(item, ['lastTriggered', 'lastTriggerType'], 'string');
    }
  };
  if (data.schedule !== undefined) {
    const schedule = data.schedule;
    if (!object(schedule) || typeof schedule.enabled !== 'boolean') return fail();
    blocks(schedule.weekday);
    blocks(schedule.weekend);
    if (schedule.weekendDays !== undefined && (!Array.isArray(schedule.weekendDays) || schedule.weekendDays.some((day: unknown) => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6))) return fail();
    if (schedule.holidayDates !== undefined && (!Array.isArray(schedule.holidayDates) || schedule.holidayDates.some((date: unknown) => typeof date !== 'string'))) return fail();
  }
  if (data.automation !== undefined) {
    const automation = data.automation;
    if (!object(automation) || typeof automation.enabled !== 'boolean' || !object(automation.inactivity) || typeof automation.inactivity.enabled !== 'boolean') return fail();
    blocks(automation.timeTriggers, true);
    if (['hours', 'minutes', 'seconds'].some(key => !Number.isFinite(automation.inactivity[key]) || automation.inactivity[key] < 0)) return fail();
    if (automation.lastInactivityTriggered !== undefined && !Number.isFinite(automation.lastInactivityTriggered)) return fail();
    fields(automation, ['lastInactivityType'], 'string');
  }
  // Phase 4 diary fields are optional; when present they must have the right shape.
  const finite = (value: Record<string, any>, keys: string[]) => {
    if (keys.some(key => value[key] !== undefined && !Number.isFinite(value[key]))) fail();
  };
  const oneOf = (value: unknown, allowed: readonly string[]) => {
    if (value !== undefined && !allowed.includes(value as string)) fail();
  };
  const required = (value: Record<string, any>, keys: string[]) => {
    if (keys.some(key => typeof value[key] !== 'string')) fail();
  };
  const objects = (items: unknown, check: (item: Record<string, any>) => void) => {
    if (items === undefined) return;
    if (!Array.isArray(items)) return fail();
    for (const item of items) {
      if (!object(item)) return fail();
      check(item);
    }
  };
  const DIARY_THEMES = [
    'cream-parchment', 'midnight-gold', 'kraft-scrapbook', 'pressed-floral', 'ruled-ledger', 'rainy-dusk',
    'matcha-linen', 'blush-vellum', 'starry-plum', 'vintage-postcard', 'ocean-mist', 'espresso-journal',
  ];
  const DIARY_FONTS = [
    'literary-serif', 'handwritten', 'typewriter', 'clean-sans',
    'storybook-script', 'modern-editorial', 'fountain-pen', 'soft-rounded',
  ];
  if (data.memoryBubbles !== undefined) {
    if (!Array.isArray(data.memoryBubbles)) return fail();
    for (const memory of data.memoryBubbles) {
      if (!object(memory) || ['id', 'chatId', 'title', 'startDate', 'endDate', 'summary', 'createdAt'].some(key => typeof memory[key] !== 'string')) return fail();
      fields(memory, ['updatedAt', 'callId', 'location', 'weather', 'chapter', 'unlockAt', 'sealedPrompt', 'signOff'], 'string');
      fields(memory, ['isBookmarked', 'isFavorite'], 'boolean');
      oneOf(memory.entryType, ['diary', 'recollection', 'chronicle', 'story', 'trip', 'call', 'custom', 'capsule']);
      oneOf(memory.mood, ['warm', 'nostalgic', 'late-night', 'playful', 'heartfelt', 'milestone', 'quiet', 'bittersweet']);
      oneOf(memory.themeId, DIARY_THEMES);
      oneOf(memory.fontPreset, DIARY_FONTS);
      if (memory.tags !== undefined && (!Array.isArray(memory.tags) || memory.tags.some((tag: unknown) => typeof tag !== 'string'))) return fail();
      objects(memory.photoMoments, moment => {
        required(moment, ['id', 'mediaId', 'createdAt']);
        fields(moment, ['caption', 'takenLabel', 'sourceMessageId'], 'string');
        oneOf(moment.frameStyle, [
          'polaroid', 'washi', 'minimal', 'stamp',
          'polaroid-black', 'polaroid-pastel', 'film-strip', 'photo-corners', 'notebook-clip',
        ]);
        finite(moment, ['rotation', 'afterParagraph']);
      });
      objects(memory.audioPins, pin => {
        required(pin, ['id', 'mediaId', 'label', 'createdAt']);
        fields(pin, ['sourceMessageId'], 'string');
        finite(pin, ['durationSec', 'afterParagraph']);
      });
      objects(memory.highlights, highlight => {
        required(highlight, ['id', 'quote']);
        fields(highlight, ['note'], 'string');
        oneOf(highlight.color, ['amber', 'rose', 'sage', 'ink']);
      });
      if (memory.narration !== undefined) {
        const narration = memory.narration;
        if (!object(narration)) return fail();
        required(narration, ['mediaId', 'voiceLabel', 'voiceModel', 'createdAt', 'sourceTextHash']);
        if (!Number.isFinite(narration.durationSec) || !Number.isFinite(narration.chunkCount)) return fail();
        objects(narration.chunks, chunk => {
          if (!Array.isArray(chunk.paragraphIndices) || chunk.paragraphIndices.some((index: unknown) => !Number.isInteger(index))) fail();
          if (!Number.isFinite(chunk.startSec) || !Number.isFinite(chunk.endSec)) fail();
        });
      }
    }
  }
  if (data.diaryNotebookMeta !== undefined) {
    const meta = data.diaryNotebookMeta;
    if (!object(meta)) return fail();
    fields(meta, ['coverTitle', 'coverSubtitle', 'dedication', 'coverMediaId', 'defaultSignOff', 'lastOpenedBubbleId'], 'string');
    fields(meta, ['soundEffects'], 'boolean');
    oneOf(meta.coverTheme, DIARY_THEMES);
    oneOf(meta.defaultTheme, DIARY_THEMES);
    oneOf(meta.defaultFont, DIARY_FONTS);
    finite(meta, ['lastOpenedPageIndex']);
    if (meta.lock !== undefined) {
      if (!object(meta.lock) || typeof meta.lock.enabled !== 'boolean') return fail();
      required(meta.lock, ['saltHex', 'hashHex', 'updatedAt']);
      fields(meta.lock, ['hint'], 'string');
    }
  }
  if (data.sessionMemory !== undefined) {
    const sm = data.sessionMemory;
    if (!object(sm) || typeof sm.todayDate !== 'string' || typeof sm.currentLocation !== 'string' || typeof sm.currentCompany !== 'string' || !Array.isArray(sm.todayTimeline) || sm.todayTimeline.some((s: unknown) => typeof s !== 'string')) {
      return fail();
    }
    fields(sm, ['activeWindowStartDate', 'activeMemoryDoc', 'yesterdayDate', 'yesterdaySummary', 'yesterdayActiveDoc', 'yesterdayReviewDate', 'yesterdayReviewSource', 'pendingPassiveActiveDoc', 'pendingPassiveSourceDate', 'lastProcessedMessageId', 'lastAiSyncedMessageId', 'lastSyncedAt', 'lastSyncSource', 'userEditedAt', 'userEditedAfterMessageId', 'userCorrectionNote', 'updatedAt'], 'string');
    if (sm.yesterdayReviewSource !== undefined && !['ai-helium', 'ai-hydrogen', 'local', 'user'].includes(sm.yesterdayReviewSource)) return fail();
    if (sm.yesterdayPendingPlans !== undefined && (!Array.isArray(sm.yesterdayPendingPlans) || sm.yesterdayPendingPlans.some((s: unknown) => typeof s !== 'string'))) return fail();
    if (sm.messagesSinceAiSync !== undefined && !Number.isFinite(sm.messagesSinceAiSync)) return fail();
    if (sm.pendingTransition !== undefined) {
      if (!object(sm.pendingTransition) || typeof sm.pendingTransition.destination !== 'string' || !['me', 'other'].includes(sm.pendingTransition.proposedBy) || !Number.isFinite(sm.pendingTransition.turnsObserved)) {
        return fail();
      }
    }
  }
  if (data.permaMemories !== undefined) {
    if (!Array.isArray(data.permaMemories)) return fail();
    for (const item of data.permaMemories) {
      if (!object(item) || typeof item.id !== 'string' || typeof item.text !== 'string' || typeof item.category !== 'string' || typeof item.createdAt !== 'string') return fail();
      if (!['date', 'promise', 'fact', 'preference', 'milestone'].includes(item.category)) return fail();
      fields(item, ['tier', 'eventDate', 'eventTime', 'expiresAfterDate', 'recurrence', 'source', 'sourceMessageId', 'updatedAt'], 'string');
      if (item.tier !== undefined && !['permanent', 'temporary'].includes(item.tier)) return fail();
      if (item.recurrence !== undefined && !['none', 'yearly', 'monthly'].includes(item.recurrence)) return fail();
      fields(item, ['pinned'], 'boolean');
    }
  }
  if (data.dismissedPermaKeys !== undefined) {
    if (!Array.isArray(data.dismissedPermaKeys) || data.dismissedPermaKeys.some((k: unknown) => typeof k !== 'string')) return fail();
  }
  if (data.lastGeneratedImageContext !== undefined) {
    const lg = data.lastGeneratedImageContext;
    if (!object(lg) || typeof lg.updatedAt !== 'string') return fail();
    fields(lg, ['outfit', 'setting', 'lighting', 'pose', 'caption', 'mediaId', 'url'], 'string');
    if (lg.mode !== undefined && !['selfie', 'candid', 'pov'].includes(lg.mode)) return fail();
  }
  if (data.pendingAtcReference !== undefined) {
    const atc = data.pendingAtcReference;
    if (!object(atc) || typeof atc.createdAt !== 'string') return fail();
    fields(atc, ['mediaId', 'url', 'mimeType', 'caption', 'messageId'], 'string');
  }
  if (data.activeActivitySession !== undefined) {
    const act = data.activeActivitySession;
    if (
      !object(act) ||
      typeof act.id !== 'string' ||
      typeof act.presetId !== 'string' ||
      !['cafe', 'walk', 'errands', 'trek', 'trip', 'home', 'study', 'custom'].includes(act.presetId) ||
      typeof act.title !== 'string' ||
      typeof act.vibe !== 'string' ||
      !['chill', 'playful', 'curious', 'cozy', 'hype'].includes(act.vibe) ||
      typeof act.startedAt !== 'string' ||
      typeof act.stageIndex !== 'number' ||
      !Number.isFinite(act.stageIndex) ||
      !Array.isArray(act.stages) ||
      act.stages.some((s: unknown) => typeof s !== 'string') ||
      !Array.isArray(act.checklist) ||
      typeof act.spatialSummary !== 'string' ||
      !Array.isArray(act.localFlavor) ||
      act.localFlavor.some((s: unknown) => typeof s !== 'string') ||
      typeof act.updatedAt !== 'string'
    ) {
      return fail();
    }
    fields(act, ['location', 'notes'], 'string');
    fields(act, ['grounded'], 'boolean');
    if (act.coordinates !== undefined) {
      if (!object(act.coordinates) || !Number.isFinite(act.coordinates.lat) || !Number.isFinite(act.coordinates.lng)) return fail();
    }
    for (const item of act.checklist) {
      if (!object(item) || typeof item.id !== 'string' || typeof item.text !== 'string' || typeof item.done !== 'boolean') return fail();
    }
  }
  if (data.activeGameState !== undefined) {
    const game = data.activeGameState;
    if (
      !object(game) ||
      typeof game.id !== 'string' ||
      typeof game.gameType !== 'string' ||
      !['20-questions', 'truth-or-dare', 'trivia', 'story-builder', 'word-chain'].includes(game.gameType) ||
      typeof game.round !== 'number' ||
      !Number.isFinite(game.round) ||
      typeof game.startedAt !== 'string' ||
      typeof game.updatedAt !== 'string'
    ) {
      return fail();
    }
    fields(game, ['topic'], 'string');
    if (game.starterRole !== undefined && !['persona', 'user'].includes(game.starterRole)) return fail();
  }
  if (data.activeWatchSession !== undefined) {
    const ws = data.activeWatchSession;
    if (
      !object(ws) ||
      typeof ws.id !== 'string' ||
      typeof ws.title !== 'string' ||
      typeof ws.startedAt !== 'string' ||
      !Number.isFinite(ws.baseElapsedSec) ||
      typeof ws.running !== 'boolean' ||
      !Number.isFinite(ws.runtimeSec) ||
      !['manual', 'quiet', 'normal', 'chatty'].includes(ws.pacing) ||
      typeof ws.whisperMode !== 'boolean' ||
      !Array.isArray(ws.beats) ||
      typeof ws.updatedAt !== 'string'
    ) {
      return fail();
    }
    fields(ws, ['episode', 'lastMood', 'priorContextNote', 'seriesPriorSummary', 'afterContextNote', 'aftermathSummary', 'cacheKey', 'fetchedAt'], 'string');
    fields(ws, ['grounded', 'autoNudgeDisabled', 'includePriorContext', 'includeAfterContext', 'fromCache'], 'boolean');
    finite(ws, ['customIdleMin', 'customCooldownMin', 'lastNudgeAtMs', 'lastResumedAtMs']);
    if (ws.mediaType !== undefined && !['movie', 'web-series', 'anime', 'custom'].includes(ws.mediaType)) return fail();
    if (ws.behavior !== undefined && !['blind', 'rewatch', 'analyst'].includes(ws.behavior)) return fail();
    for (const b of ws.beats) {
      if (!object(b) || typeof b.id !== 'string' || !Number.isFinite(b.atSec) || typeof b.label !== 'string' || typeof b.spoilerSafeCue !== 'string') {
        return fail();
      }
      fields(b, ['details'], 'string');
      fields(b, ['triggered', 'skipped'], 'boolean');
      finite(b, ['endSec']);
    }
  }
  if (data.wardrobePresets !== undefined) {
    if (!Array.isArray(data.wardrobePresets)) return fail();
    for (const preset of data.wardrobePresets) {
      if (!object(preset) || typeof preset.id !== 'string' || typeof preset.name !== 'string' || typeof preset.createdAt !== 'string') {
        return fail();
      }
      fields(preset, ['description', 'refMediaId', 'refUrl', 'updatedAt'], 'string');
    }
  }
  if (data.homeLife !== undefined) {
    const hl = data.homeLife;
    if (
      !object(hl) ||
      typeof hl.enabled !== 'boolean' ||
      !['studio', '1bhk', '2bhk', 'house', 'hostel'].includes(hl.homeType) ||
      !['both-home', 'user-out', 'persona-out', 'both-out'].includes(hl.proximity) ||
      !['cozy-texting', 'light-rp'].includes(hl.commStyle) ||
      !['both', 'font', 'tint', 'off'].includes(hl.indicatorStyle) ||
      typeof hl.autoCheckInsEnabled !== 'boolean' ||
      typeof hl.updatedAt !== 'string' ||
      !Array.isArray(hl.vibes) ||
      hl.vibes.some((v: unknown) => typeof v !== 'string') ||
      !Array.isArray(hl.quirks) ||
      hl.quirks.some((q: unknown) => typeof q !== 'string')
    ) {
      return fail();
    }
    fields(hl, ['homeLabel', 'userRoomId', 'personaRoomId', 'household', 'rules'], 'string');
    finite(hl, ['lastHomeCheckInAtMs', 'autoCheckInCooldownHours']);
    objects(hl.rooms, room => {
      required(room, ['id', 'name']);
      if (typeof room.enabled !== 'boolean') fail();
      fields(room, ['note', 'photoMediaId'], 'string');
    });
    objects(hl.board, item => {
      required(item, ['id', 'text']);
      if (typeof item.done !== 'boolean') fail();
    });
  }
  return data as PersonaBackupData['persona'];
}
