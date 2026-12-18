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
  if (data.memoryBubbles !== undefined) {
    if (!Array.isArray(data.memoryBubbles)) return fail();
    for (const memory of data.memoryBubbles) {
      if (!object(memory) || ['id', 'chatId', 'title', 'startDate', 'endDate', 'summary', 'createdAt'].some(key => typeof memory[key] !== 'string')) return fail();
      fields(memory, ['updatedAt'], 'string');
    }
  }
  if (data.sessionMemory !== undefined) {
    const sm = data.sessionMemory;
    if (!object(sm) || typeof sm.todayDate !== 'string' || typeof sm.currentLocation !== 'string' || typeof sm.currentCompany !== 'string' || !Array.isArray(sm.todayTimeline) || sm.todayTimeline.some((s: unknown) => typeof s !== 'string')) {
      return fail();
    }
    fields(sm, ['activeMemoryDoc', 'yesterdayDate', 'yesterdaySummary', 'yesterdayActiveDoc', 'yesterdayReviewDate', 'yesterdayReviewSource', 'pendingPassiveActiveDoc', 'pendingPassiveSourceDate', 'lastProcessedMessageId', 'lastAiSyncedMessageId', 'lastSyncedAt', 'lastSyncSource', 'userEditedAt', 'userEditedAfterMessageId', 'userCorrectionNote', 'updatedAt'], 'string');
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
  return data as PersonaBackupData['persona'];
}
