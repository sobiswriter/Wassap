import type { AppSettings } from '../types';

// Single source of truth for automatic / background AI credit usage across Wassap.
// Every toggle defaults to existing behavior when omitted so regular users see zero surprises,
// while turning on `disableAutoAiUsage` ("Pause All Auto AI / Dev Saver") hard-stops every
// background AI call without wiping individual toggle preferences.

export interface AutoAiPolicySummary {
  pausedAll: boolean;
  activeCount: number;
  totalCount: number;
}

export const isAutoAiPaused = (settings?: Partial<AppSettings> | null): boolean =>
  Boolean(settings?.disableAutoAiUsage);

export const isAutoActiveMemoryAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.sessionMemoryEnabled !== false
  && settings?.autoActiveMemoryEnabled !== false;

export const isAutoYesterdayFreezeAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.sessionMemoryEnabled !== false
  && settings?.autoYesterdayFreezeEnabled !== false;

export const isAutoPassiveMemoryAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.sessionMemoryEnabled !== false
  && settings?.autoPassiveMemoryEnabled !== false;

export const isAutoDiaryAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.autoDiaryEnabled !== false;

export const isAutoPersonaTriggersAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.autoPersonaTriggersEnabled !== false;

export const isAutoHomeCheckInsAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.autoHomeCheckInsEnabled !== false;

export const isAutoWatchNudgesAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.autoWatchNudgesEnabled !== false;

export const isAutoTranscribeAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && settings?.autoTranscribeLongAudioEnabled !== false;

export const isSearchGroundingAllowed = (settings?: Partial<AppSettings> | null): boolean =>
  !isAutoAiPaused(settings)
  && Boolean(settings?.useSearchGrounding);

export function getAutoAiPolicySummary(settings?: Partial<AppSettings> | null): AutoAiPolicySummary {
  const flags = [
    isAutoActiveMemoryAllowed(settings),
    isAutoYesterdayFreezeAllowed(settings),
    isAutoPassiveMemoryAllowed(settings),
    isAutoDiaryAllowed(settings),
    isAutoPersonaTriggersAllowed(settings),
    isAutoHomeCheckInsAllowed(settings),
    isAutoWatchNudgesAllowed(settings),
    isAutoTranscribeAllowed(settings),
    isSearchGroundingAllowed(settings),
  ];
  return {
    pausedAll: isAutoAiPaused(settings),
    activeCount: flags.filter(Boolean).length,
    totalCount: flags.length,
  };
}

/** Explicit patch that turns every individual automatic AI toggle off cleanly. */
export const buildAllAutoAiOffPatch = (): Partial<AppSettings> => ({
  disableAutoAiUsage: true,
  sessionMemoryEnabled: false,
  autoActiveMemoryEnabled: false,
  autoYesterdayFreezeEnabled: false,
  autoPassiveMemoryEnabled: false,
  autoDiaryEnabled: false,
  autoPersonaTriggersEnabled: false,
  autoHomeCheckInsEnabled: false,
  autoWatchNudgesEnabled: false,
  autoTranscribeLongAudioEnabled: false,
  useSearchGrounding: false,
});

/** Explicit patch restoring all default automatic AI preferences (keeps Search Grounding opt-in). */
export const buildAllAutoAiDefaultsPatch = (): Partial<AppSettings> => ({
  disableAutoAiUsage: false,
  sessionMemoryEnabled: true,
  autoActiveMemoryEnabled: true,
  autoYesterdayFreezeEnabled: true,
  autoPassiveMemoryEnabled: true,
  autoDiaryEnabled: true,
  autoPersonaTriggersEnabled: true,
  autoHomeCheckInsEnabled: true,
  autoWatchNudgesEnabled: true,
  autoTranscribeLongAudioEnabled: true,
});
