// IndexedDB manager for offline outgoing message queue and background notification exchange sync
import { Message } from '../types';

const OFFLINE_DB_NAME = 'whatsapp_offline_db';
const OFFLINE_DB_VERSION = 1;

export const PENDING_OUTBOX_STORE = 'pending_outbox';
export const SYNCED_BACKGROUND_STORE = 'synced_background';

export interface PendingQueueItem {
  id: string;
  chatId: string;
  message: Message;
  queuedAt: number;
  leaseUntil?: number;
  retryStartedAt?: number;
  attempts?: number;
  nextAttemptAt?: number;
}

export function retryExpired(item: PendingQueueItem, now = Date.now(), ttlMs = 60000): boolean {
  return (item.attempts || 0) >= 3 || (item.retryStartedAt !== undefined && now - item.retryStartedAt >= ttlMs);
}

export function pendingDeliveryTurn(items: PendingQueueItem[], stacking: boolean): PendingQueueItem[] {
  const pending = items.filter(item => item.message.status !== 'failed' && !item.message.isDeleted);
  const groupId = pending[0]?.message.deliveryGroupId;
  return groupId ? pending.filter(item => item.message.deliveryGroupId === groupId)
    : stacking ? pending.filter(item => !item.message.deliveryGroupId) : pending.slice(0, 1);
}

export function deliveryHistory(history: Message[], messageIds: string[]): Message[] {
  const through = history.reduce((last, message, index) => messageIds.includes(message.id) ? index : last, -1);
  return history.slice(0, through + 1).filter(message => message.sender !== 'me' || message.status !== 'failed');
}

export async function beginPendingAttempt(chatId: string, history: Message[], stacking = true, ttlMs = 60000): Promise<{ deadline: number; messageIds: string[] } | undefined> {
  const ids = new Set(history.map(message => message.id));
  const items = pendingDeliveryTurn((await getPendingMessages()).filter(item => item.chatId === chatId && ids.has(item.id)).sort((a, b) => a.queuedAt - b.queuedAt), stacking);
  if (!items.length) return;
  const now = Date.now();
  const expired = items.some(item => retryExpired(item, now, ttlMs));
  const startedAt = Math.min(...items.map(item => item.retryStartedAt ?? now));
  const deliveryGroupId = items[0].message.deliveryGroupId || items.at(-1)!.id;
  const db = await openOfflineDB();
  try {
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    items.forEach(item => tx.objectStore(PENDING_OUTBOX_STORE).put({ ...item, message: { ...item.message, deliveryGroupId }, retryStartedAt: startedAt, attempts: (item.attempts || 0) + 1, nextAttemptAt: now + 15000 }));
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
  return { deadline: expired ? now : startedAt + ttlMs, messageIds: items.map(item => item.id) };
}

export async function cacheMessageAudioTranscript(chatId: string, messageId: string, audioTranscript: string, voiceDuration?: number): Promise<void> {
  if (!chatId || !messageId || !audioTranscript) return;
  const db = await openOfflineDB();
  try {
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);
    const req = store.get(messageId);
    req.onsuccess = () => {
      const existing = req.result as PendingQueueItem | undefined;
      if (existing && existing.chatId === chatId) {
        store.put({
          ...existing,
          message: {
            ...existing.message,
            audioTranscript,
            ...(voiceDuration !== undefined ? { voiceDuration } : {}),
          },
        });
      }
    };
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  } catch {
    // Non-fatal if item already cleared from pending outbox
  } finally { db.close(); }
}

export async function setPendingDeliveryStatus(chatId: string, messageIds: string[], status: 'failed' | 'pending'): Promise<void> {
  const db = await openOfflineDB();
  try {
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);
    const request = store.getAll();
    request.onsuccess = () => {
      for (const item of request.result as PendingQueueItem[]) {
        if (item.chatId !== chatId || !messageIds.includes(item.id)) continue;
        store.put({ ...item, message: { ...item.message, status, deliveryGroupId: item.message.deliveryGroupId || messageIds.at(-1) }, leaseUntil: 0,
          ...(status === 'pending' ? { retryStartedAt: undefined, attempts: 0, nextAttemptAt: 0 } : {}) });
      }
    };
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}

/**
 * Re-enqueues an updated or retried user turn into pending_outbox with a fresh retry budget.
 */
export async function requeueTurnForRetry(chatId: string, messages: Message[]): Promise<void> {
  if (!messages.length) return;
  const deliveryGroupId = messages[0].deliveryGroupId || messages[messages.length - 1].id;
  const now = Date.now();
  const db = await openOfflineDB();
  try {
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);
    messages.forEach((msg, index) => {
      store.put({
        id: msg.id,
        chatId,
        message: { ...msg, deliveryGroupId },
        queuedAt: msg.timestampEpoch || (now + index),
        leaseUntil: 0,
        retryStartedAt: undefined,
        attempts: 0,
        nextAttemptAt: 0,
      } satisfies PendingQueueItem);
    });
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}

export async function releasePendingDeliveryLease(chatId: string, messageIds: string[]): Promise<void> {
  if (!messageIds.length) return;
  const db = await openOfflineDB();
  try {
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);
    const request = store.getAll();
    request.onsuccess = () => {
      for (const item of request.result as PendingQueueItem[]) {
        if (item.chatId !== chatId || !messageIds.includes(item.id)) continue;
        store.put({ ...item, leaseUntil: 0 });
      }
    };
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
  } finally { db.close(); }
}

export interface BackgroundExchangeItem {
  id: string;
  chatId: string;
  type?: 'exchange' | 'MARK_AS_READ';
  userMessage?: Message;
  personaReplies?: Message[];
  timestamp: number;
}

export const openOfflineDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported'));
      return;
    }

    const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(PENDING_OUTBOX_STORE)) {
        db.createObjectStore(PENDING_OUTBOX_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SYNCED_BACKGROUND_STORE)) {
        db.createObjectStore(SYNCED_BACKGROUND_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };

    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      console.warn('whatsapp_offline_db upgrade blocked');
    };
  });
};

// Enqueue message sent while device was offline
export const enqueuePendingMessage = async (chatId: string, message: Message): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);

    const item: PendingQueueItem = {
      id: message.id,
      chatId,
      message,
      queuedAt: Date.now()
    };

    store.put(item);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to enqueue pending offline message:', err);
  }
};

// Get all pending messages waiting to be sent
export const getPendingMessages = async (): Promise<PendingQueueItem[]> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readonly');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);
    tx.oncomplete = () => db.close();

    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to retrieve pending offline messages:', err);
    return [];
  }
};

// Remove a message from pending outbox once sent
export const removePendingMessage = async (id: string): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(PENDING_OUTBOX_STORE, 'readwrite');
    const store = tx.objectStore(PENDING_OUTBOX_STORE);

    return new Promise((resolve, reject) => {
      store.delete(id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to remove pending offline message:', err);
  }
};

// Remove specific deleted messages (e.g. failed or cancelled messages) from both outbox and background sync stores
export const removeOfflineMessages = async (chatId: string, messageIds: string[]): Promise<void> => {
  if (!messageIds.length) return;
  const idSet = new Set(messageIds);
  try {
    const db = await openOfflineDB();
    const tx = db.transaction([PENDING_OUTBOX_STORE, SYNCED_BACKGROUND_STORE], 'readwrite');
    const outboxStore = tx.objectStore(PENDING_OUTBOX_STORE);
    const bgStore = tx.objectStore(SYNCED_BACKGROUND_STORE);

    const outboxReq = outboxStore.getAll();
    outboxReq.onsuccess = () => {
      const items: PendingQueueItem[] = outboxReq.result || [];
      for (const item of items) {
        if (item.chatId === chatId && idSet.has(item.id)) {
          outboxStore.delete(item.id);
        }
      }
    };

    const bgReq = bgStore.getAll();
    bgReq.onsuccess = () => {
      const items: BackgroundExchangeItem[] = bgReq.result || [];
      for (const item of items) {
        if (item.chatId !== chatId) continue;
        const matchesUser = Boolean(item.userMessage?.id && idSet.has(item.userMessage.id));
        const matchesReply = Boolean(item.personaReplies?.some(reply => idSet.has(reply.id)));
        if (idSet.has(item.id) || matchesUser || matchesReply) {
          bgStore.delete(item.id);
        }
      }
    };

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to remove offline messages:', chatId, err);
  }
};

// Record an inline reply & persona response handled while window was closed
export const recordBackgroundExchange = async (
  chatId: string,
  userMessage: Message,
  personaReplies: Message[]
): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(SYNCED_BACKGROUND_STORE, 'readwrite');
    const store = tx.objectStore(SYNCED_BACKGROUND_STORE);

    const item: BackgroundExchangeItem = {
      id: userMessage.id || Date.now().toString(),
      chatId,
      userMessage,
      personaReplies,
      timestamp: Date.now()
    };

    store.put(item);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to record background exchange in IndexedDB:', err);
  }
};

// Record a mark as read event handled while window was closed or in background
export const recordBackgroundMarkAsRead = async (chatId: string): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(SYNCED_BACKGROUND_STORE, 'readwrite');
    const store = tx.objectStore(SYNCED_BACKGROUND_STORE);

    const item: BackgroundExchangeItem = {
      id: `mark-read-${chatId}-${Date.now()}`,
      chatId,
      type: 'MARK_AS_READ',
      timestamp: Date.now()
    };

    store.put(item);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to record background mark as read in IndexedDB:', err);
  }
};

// Retrieve all background exchanges to sync with active chat state
export const getBackgroundExchanges = async (): Promise<BackgroundExchangeItem[]> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(SYNCED_BACKGROUND_STORE, 'readonly');
    const store = tx.objectStore(SYNCED_BACKGROUND_STORE);
    tx.oncomplete = () => db.close();

    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to get background exchanges:', err);
    return [];
  }
};

// Clear all background exchanges once reconciled in React state
export const clearBackgroundExchanges = async (ids?: string[]): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction(SYNCED_BACKGROUND_STORE, 'readwrite');
    const store = tx.objectStore(SYNCED_BACKGROUND_STORE);
    tx.oncomplete = () => db.close();

    return new Promise((resolve, reject) => {
      if (ids) ids.forEach(id => store.delete(id)); else store.clear();
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (err) {
    console.warn('Failed to clear background exchanges:', err);
  }
};

// Clear all offline outbox and background exchanges for a specific chat
export const clearOfflineDataForChat = async (chatId: string): Promise<void> => {
  try {
    const db = await openOfflineDB();
    const tx = db.transaction([PENDING_OUTBOX_STORE, SYNCED_BACKGROUND_STORE], 'readwrite');
    const outboxStore = tx.objectStore(PENDING_OUTBOX_STORE);
    const bgStore = tx.objectStore(SYNCED_BACKGROUND_STORE);

    // Delete matching items from outbox
    const outboxReq = outboxStore.getAll();
    outboxReq.onsuccess = () => {
      const items: PendingQueueItem[] = outboxReq.result || [];
      for (const item of items) {
        if (item.chatId === chatId) {
          outboxStore.delete(item.id);
        }
      }
    };

    // Delete matching items from background exchanges
    const bgReq = bgStore.getAll();
    bgReq.onsuccess = () => {
      const items: BackgroundExchangeItem[] = bgReq.result || [];
      for (const item of items) {
        if (item.chatId === chatId) {
          bgStore.delete(item.id);
        }
      }
    };

    await new Promise<void>((resolve) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { db.close(); resolve(); };
    });
  } catch (err) {
    console.warn('Failed to clear offline data for chat:', chatId, err);
  }
};
