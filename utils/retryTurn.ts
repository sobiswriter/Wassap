import type { Message } from '../types';

export interface RetrySelectionResult {
  eligible: boolean;
  mode?: 'failed-user' | 'retry-user' | 'regenerate-ai';
  editableMessage?: Message;
  targetUserMessages: Message[];
  aiMessageIdsToRemove: string[];
}

const isIgnorableTurnMessage = (msg: Message): boolean =>
  Boolean(msg.isDeleted || msg.call || msg.id === 'init' || msg.senderName === 'System');

/**
 * Resolves whether a touch-and-hold selection in a chat can be retried/regenerated.
 * Supports:
 * 1) Any failed outgoing user message(s)
 * 2) The latest outgoing user turn (stranded or already answered — allows edit & retry)
 * 3) The latest trailing persona reply turn (allows one-tap regenerate or hint)
 */
export function resolveRetrySelection(messages: Message[], selectedIds: string[]): RetrySelectionResult {
  const empty: RetrySelectionResult = { eligible: false, targetUserMessages: [], aiMessageIdsToRemove: [] };
  if (!messages.length || !selectedIds.length) return empty;

  const selectedSet = new Set(selectedIds);
  const selected = messages.filter(msg => selectedSet.has(msg.id));
  if (selected.length !== selectedIds.length) return empty;
  if (selected.some(isIgnorableTurnMessage)) return empty;

  // 1. Failed outgoing user message(s) anywhere in the chat
  if (selected.every(msg => msg.sender === 'me' && msg.status === 'failed')) {
    const groupIds = new Set(selected.map(m => m.deliveryGroupId).filter(Boolean));
    const targetUserMessages = groupIds.size > 0
      ? messages.filter(m => !isIgnorableTurnMessage(m) && m.sender === 'me' && m.status === 'failed' && (selectedSet.has(m.id) || (m.deliveryGroupId && groupIds.has(m.deliveryGroupId))))
      : selected;
    return {
      eligible: true,
      mode: 'failed-user',
      editableMessage: selected.length === 1 && !selected[0].isSticker ? selected[0] : undefined,
      targetUserMessages,
      aiMessageIdsToRemove: [],
    };
  }

  // Locate the latest user turn and any trailing AI replies after it
  const activeMessages = messages.filter(m => !isIgnorableTurnMessage(m));
  if (!activeMessages.length) return empty;

  let lastUserIdx = -1;
  for (let i = activeMessages.length - 1; i >= 0; i--) {
    if (activeMessages[i].sender === 'me') {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx === -1) return empty;

  let userTurnStartIdx = lastUserIdx;
  while (userTurnStartIdx > 0 && activeMessages[userTurnStartIdx - 1].sender === 'me') {
    userTurnStartIdx--;
  }

  const latestUserTurn = activeMessages.slice(userTurnStartIdx, lastUserIdx + 1);
  const latestAiTurn = activeMessages.slice(lastUserIdx + 1).filter(m => m.sender === 'other');

  const latestUserIds = new Set(latestUserTurn.map(m => m.id));
  const latestAiIds = new Set(latestAiTurn.map(m => m.id));

  // 2. Trailing AI reply turn selected
  if (latestAiTurn.length > 0 && selected.every(m => latestAiIds.has(m.id))) {
    return {
      eligible: true,
      mode: 'regenerate-ai',
      editableMessage: undefined,
      targetUserMessages: latestUserTurn,
      aiMessageIdsToRemove: latestAiTurn.map(m => m.id),
    };
  }

  // 3. Latest user turn selected (either stranded or answered)
  if (selected.every(m => latestUserIds.has(m.id))) {
    return {
      eligible: true,
      mode: 'retry-user',
      editableMessage: selected.length === 1 && !selected[0].isSticker ? selected[0] : undefined,
      targetUserMessages: latestUserTurn,
      aiMessageIdsToRemove: latestAiTurn.map(m => m.id),
    };
  }

  return empty;
}

export function buildRetryHintContext(hint?: string): string | undefined {
  const trimmed = hint?.trim();
  if (!trimmed) return undefined;
  return `[USER RETRY DIRECTION]: ${trimmed}\nUse this optional creative direction naturally to shape your response in-character. Do not mention the direction or break character.`;
}
