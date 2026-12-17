import type {
  AppSettings,
  Chat,
  Message,
  PermaMemoryItem,
  SessionMemoryState,
  UserProfile,
} from '../types';
import {
  applyLocalSessionUpdate,
  mergeAiSessionMemoryResult,
  rolloverSessionMemory,
} from '../utils/sessionMemory';
import {
  buildPassiveSourceDigest,
  curatePassiveMemoryResult,
} from '../utils/permaMemory';
import {
  runPassiveConsolidationDetailed,
  syncSessionMemoryDetailed,
} from './geminiService';

export interface ManualActiveSyncResult {
  ok: boolean;
  memory?: SessionMemoryState;
  modeUsed: 'auto' | 'local';
  providerLabel: string;
  messageCountEvaluated: number;
  latencyMs: number;
  notice: string;
  error?: string;
}

export interface ManualPassiveSyncResult {
  ok: boolean;
  items?: PermaMemoryItem[];
  dismissedKeys?: string[];
  lastPassiveSyncAt?: string;
  updatedActiveMemory?: SessionMemoryState;
  chainedActiveUpdate?: boolean;
  providerLabel: string;
  latencyMs: number;
  notice: string;
  error?: string;
}

export interface MemorySyncDeps {
  syncSessionMemoryFn?: typeof syncSessionMemoryDetailed;
  runPassiveConsolidationFn?: typeof runPassiveConsolidationDetailed;
}

const getActiveChatMessages = (messages: Message[] | undefined): Message[] =>
  (messages || []).filter((m) => !m.isDeleted && !m.call);

const getCompanionName = (userProfile?: UserProfile): string =>
  userProfile?.name && userProfile.name !== 'You' ? userProfile.name : 'User';

/**
 * Runs an immediate foreground update of a persona's Active Memory (2-Day),
 * bypassing the background 20-message / 2-minute quiet cooldown gate.
 */
export async function runManualActiveMemorySync(
  params: {
    chat: Chat;
    todayDate: string;
    settings?: AppSettings;
    userProfile?: UserProfile;
    modeOverride?: 'auto' | 'local';
  },
  deps: MemorySyncDeps = {}
): Promise<ManualActiveSyncResult> {
  const { chat, todayDate, settings, userProfile, modeOverride } = params;
  const syncAiFn = deps.syncSessionMemoryFn || syncSessionMemoryDetailed;
  const effectiveMode: 'auto' | 'local' =
    modeOverride || settings?.sessionMemoryMode || 'auto';
  const companionName = getCompanionName(userProfile);
  const activeMessages = getActiveChatMessages(chat.messages);

  if (activeMessages.length === 0) {
    const emptyMsg = 'No chat messages yet to update Active Memory from.';
    return {
      ok: false,
      modeUsed: effectiveMode,
      providerLabel: effectiveMode === 'local' ? 'In-House Local' : 'Smart Auto',
      messageCountEvaluated: 0,
      latencyMs: 0,
      notice: emptyMsg,
      error: emptyMsg,
    };
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rolledExisting = chat.sessionMemory
    ? rolloverSessionMemory(chat.sessionMemory, todayDate).memory
    : undefined;

  // If Local mode is selected and Active Memory has no digest or timeline yet,
  // allow scanning recent active messages instead of getting stuck at an old anchor.
  const seedBase =
    effectiveMode === 'local' &&
    rolledExisting &&
    !rolledExisting.activeMemoryDoc &&
    rolledExisting.todayTimeline.length === 0
      ? {
          ...rolledExisting,
          lastProcessedMessageId: undefined,
          userEditedAfterMessageId: undefined,
        }
      : rolledExisting;

  const recentWindow = activeMessages.slice(-120);
  const localRes = applyLocalSessionUpdate(seedBase, recentWindow, todayDate, {
    mode: effectiveMode,
    companionName,
    personaName: chat.name,
  });

  if (effectiveMode === 'local') {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(1, Math.round(now - t0));
    const count = recentWindow.length;
    return {
      ok: true,
      memory: localRes.memory,
      modeUsed: 'local',
      providerLabel: 'In-House Local (0 AI cost)',
      messageCountEvaluated: count,
      latencyMs,
      notice: `Updated Active Memory (In-House Local · ${count} msgs).`,
    };
  }

  const todayMessages = recentWindow.filter((m) => !m.date || m.date === todayDate);
  const evalSlice =
    localRes.pendingActiveDelta.length > 0
      ? localRes.pendingActiveDelta.slice(-40)
      : todayMessages.length > 0
        ? todayMessages.slice(-40)
        : recentWindow.slice(-24);

  const aiRes = await syncAiFn({
    persona: {
      name: chat.name,
      role: chat.role,
      language: chat.language,
      speechStyle: chat.speechStyle,
      about: chat.about,
    },
    memory: localRes.memory,
    deltaMessages: evalSlice.map((m) => ({
      sender: m.sender,
      senderName: m.senderName,
      text: m.text,
      timestamp: m.timestamp,
      isEvent: m.isEvent,
      eventTitle: m.eventTitle,
    })),
    rolledOverFrom: localRes.rolledOverFrom,
    userProfile,
    settings,
  });

  const providerLabel =
    aiRes.provider === 'studio'
      ? 'Gemini AI Studio (gemini-3.8-flash)'
      : 'Built-in Vertex AI (gemini-3.8-flash)';

  if (!aiRes.ok || !aiRes.text) {
    const errMsg = aiRes.error || 'Smart Auto AI update failed.';
    return {
      ok: false,
      modeUsed: 'auto',
      providerLabel,
      messageCountEvaluated: evalSlice.length,
      latencyMs: aiRes.latencyMs,
      notice: errMsg,
      error: errMsg,
    };
  }

  const merged = mergeAiSessionMemoryResult(
    localRes.memory,
    aiRes.text,
    evalSlice[evalSlice.length - 1]?.id
  );

  return {
    ok: true,
    memory: merged,
    modeUsed: 'auto',
    providerLabel,
    messageCountEvaluated: evalSlice.length,
    latencyMs: aiRes.latencyMs,
    notice: `Updated Active Memory via ${aiRes.provider === 'studio' ? 'AI Studio' : 'Vertex AI'} (${evalSlice.length} msgs · ${aiRes.latencyMs}ms).`,
  };
}

/**
 * Runs an immediate foreground curation of Passive Relationship Memory strictly
 * from Active Memory Notes. If no sufficient Active digest exists yet and the chat
 * has recent turns, refreshes Active Memory first so Passive curation stays grounded
 * in memory.md rather than raw transcript archives.
 */
export async function runManualPassiveMemorySync(
  params: {
    chat: Chat;
    todayDate: string;
    settings?: AppSettings;
    userProfile?: UserProfile;
  },
  deps: MemorySyncDeps = {}
): Promise<ManualPassiveSyncResult> {
  const { chat, todayDate, settings, userProfile } = params;
  const runPassiveFn = deps.runPassiveConsolidationFn || runPassiveConsolidationDetailed;
  const existingItems = chat.permaMemories || [];
  const dismissedKeys = chat.dismissedPermaKeys || [];

  let activeSnapshot = chat.sessionMemory
    ? rolloverSessionMemory(chat.sessionMemory, todayDate).memory
    : undefined;
  let chainedActiveUpdate = false;

  if (buildPassiveSourceDigest(activeSnapshot, todayDate).length < 36) {
    const activeMessages = getActiveChatMessages(chat.messages);
    if (activeMessages.length < 2) {
      const msg =
        'Chat needs at least 2 messages or an Active Memory note before updating Passive Memory.';
      return {
        ok: false,
        providerLabel: 'Passive Consolidation',
        latencyMs: 0,
        notice: msg,
        error: msg,
      };
    }

    const activeRes = await runManualActiveMemorySync(
      { chat, todayDate, settings, userProfile },
      deps
    );
    if (!activeRes.ok || !activeRes.memory) {
      const msg = `Could not build Active Memory first: ${activeRes.error || 'Unknown error'}`;
      return {
        ok: false,
        providerLabel: activeRes.providerLabel,
        latencyMs: activeRes.latencyMs,
        notice: msg,
        error: msg,
      };
    }
    activeSnapshot = activeRes.memory;
    chainedActiveUpdate = true;

    if (buildPassiveSourceDigest(activeSnapshot, todayDate).length < 36) {
      const msg =
        'Active Memory note is still too brief to curate long-term facts. Add a few more conversation turns first.';
      return {
        ok: false,
        updatedActiveMemory: activeSnapshot,
        chainedActiveUpdate,
        providerLabel: activeRes.providerLabel,
        latencyMs: activeRes.latencyMs,
        notice: msg,
        error: msg,
      };
    }
  }

  const passiveRes = await runPassiveFn({
    persona: {
      name: chat.name,
      role: chat.role,
      language: chat.language,
      speechStyle: chat.speechStyle,
      about: chat.about,
    },
    todayDate,
    memory: activeSnapshot,
    existingPermaMemories: existingItems,
    dismissedPermaKeys: dismissedKeys,
    userProfile,
    settings,
  });

  const providerLabel =
    passiveRes.provider === 'studio' ? 'Gemini AI Studio' : 'Built-in Vertex AI';

  if (!passiveRes.ok || !passiveRes.text) {
    const errMsg = passiveRes.error || 'Could not update Passive Memory from Active Notes.';
    return {
      ok: false,
      ...(chainedActiveUpdate && activeSnapshot ? { updatedActiveMemory: activeSnapshot } : {}),
      chainedActiveUpdate,
      providerLabel,
      latencyMs: passiveRes.latencyMs,
      notice: errMsg,
      error: errMsg,
    };
  }

  const nextItems = curatePassiveMemoryResult(existingItems, passiveRes.text, {
    dismissedKeys,
    defaultSource: 'auto-rollover',
    todayDate,
  });
  const nowIso = new Date().toISOString();

  return {
    ok: true,
    items: nextItems,
    dismissedKeys,
    lastPassiveSyncAt: nowIso,
    ...(chainedActiveUpdate && activeSnapshot ? { updatedActiveMemory: activeSnapshot } : {}),
    chainedActiveUpdate,
    providerLabel,
    latencyMs: passiveRes.latencyMs,
    notice: chainedActiveUpdate
      ? `Refreshed Active Memory & updated Passive Memory (${nextItems.length}/28 facts · ${passiveRes.latencyMs}ms).`
      : `Updated Passive Memory strictly from Active Notes (${nextItems.length}/28 facts · ${passiveRes.latencyMs}ms).`,
  };
}
