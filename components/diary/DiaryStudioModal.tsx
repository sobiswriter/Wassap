import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AppSettings, Chat, DiaryHighlight, DiaryNotebookMeta, MemoryBubble, UserProfile } from '../../types';
import { ConfirmationModal } from '../ConfirmationModal';
import { getAppDateKey } from '../../utils/dates';
import { stopDiaryAmbiencePreview } from '../../utils/diaryAmbience';
import { deleteCachedVoiceParts } from '../../utils/diaryPartCache';
import {
  applyDiaryImport,
  collectDiaryAssetMediaIds,
  getNotebookLockVersion,
  getNotebookResume,
  getPersonaNotebooks,
  hasNotebookLock,
  isNotebookLocked,
  lockNotebookSession,
  readDiaryPrefs,
  resolveEntryFont,
  resolveEntryTheme,
  sortDiaryEntries,
  subscribeNotebookLocks,
  writeDiaryPrefs,
  type DiaryImportPlan,
  type DiaryNotebookLock,
  type DiaryPrefs,
} from '../../utils/diary';
import { deleteMedia, saveMedia } from '../../utils/storage';
import { DiaryPersonaPicker, DiaryShelfView } from './DiaryShelfView';
import { DiaryBookReader, type DiaryNotebookSection, type DiaryReaderTarget } from './DiaryBookReader';
import { DiaryImportSheet } from './DiaryImportSheet';
import { DiaryComposerModal } from './DiaryComposerModal';
import { DiaryExportModal } from './DiaryExportModal';
import { DiaryCoverEditor } from './DiaryTableOfContents';
import { createDiaryLayerRegistry, DiaryLayerProvider, useDiaryLayer } from './diaryLayers';
import { forgetDiaryMedia, primeDiaryMedia } from './useDiaryMedia';
import { DiaryMomentsDrawer, type DiaryMomentDraft } from './DiaryMomentsDrawer';
import { DiaryHighlightSheet } from './DiaryHighlightSheet';
import { DiaryLockScreen, DiaryLockSheet } from './DiaryLockScreen';
import { cancelVoiceBook } from './useVoiceBook';
import { removeDeletedDiaryTrack } from './diaryAudioPlayer';
import { DIARY_CLEAR_PROPS, DIARY_EASE, diaryLeave, diaryReveal, gsap, prefersReducedMotion, rememberDiaryOrigin, useDiaryMotion } from './diaryMotion';
import type { DiaryComposerPrefill, DiaryStudioRequest, UpdateDiaryChat } from './diaryStudioTypes';
import './diaryThemes.css';

type Route =
  | { view: 'shelf' }
  | { view: 'notebook'; chatId: string; section: DiaryNotebookSection; target: DiaryReaderTarget | null };

type Sheet =
  | { type: 'import'; chatId?: string }
  | { type: 'compose'; chatId: string; entryId?: string; ai?: boolean; prefill?: DiaryComposerPrefill }
  | { type: 'export'; chatId: string; entryId?: string }
  | { type: 'cover'; chatId: string }
  | { type: 'pick'; ai: boolean }
  | { type: 'delete'; chatId: string; entryId: string }
  | { type: 'moments'; chatId: string; entryId: string }
  | { type: 'highlight'; chatId: string; entryId: string; highlightId?: string; quote?: string }
  | { type: 'lock'; chatId: string; mode: 'setup' | 'remove' };

/** Writes a list field, removing the key when the list is empty (an untouched entry stays byte-identical). */
function withList<K extends 'photoMoments' | 'audioPins' | 'highlights'>(bubble: MemoryBubble, key: K, list: NonNullable<MemoryBubble[K]>): MemoryBubble {
  const next = { ...bubble };
  if (list.length) next[key] = list; else delete next[key];
  return next;
}

interface DiaryToast { id: number; message: string; action?: { label: string; run: () => void } }

export interface DiaryStudioModalProps {
  request: DiaryStudioRequest;
  chats: Chat[];
  user: UserProfile;
  settings: AppSettings;
  onUpdateChat: UpdateDiaryChat;
  onClose: () => void;
  /** Used by the Voice Book (slice 4C) to pick the persona's voice exactly as voice notes do. */
  resolvePersonaVoiceName: (chat: Chat) => string;
}

const POSITION_SAVE_DELAY_MS = 1200;
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]';

function initialState(request: DiaryStudioRequest, notebooks: Chat[]): { route: Route; sheet: Sheet | null } {
  const chat = request.chatId ? notebooks.find(item => item.id === request.chatId) : undefined;
  const intent = request.intent;
  if (!chat) return { route: { view: 'shelf' }, sheet: intent?.type === 'import' ? { type: 'import' } : null };
  const notebook: Route = { view: 'notebook', chatId: chat.id, section: 'cover', target: null };
  switch (intent?.type) {
    case 'read':
      return intent.bubbleId
        ? { route: { ...notebook, section: 'reader', target: { entryId: intent.bubbleId, entryPageIndex: 0, seq: 1 } }, sheet: null }
        : { route: notebook, sheet: null };
    case 'compose':
      return { route: notebook, sheet: { type: 'compose', chatId: chat.id, ai: intent.ai, prefill: intent.prefill } };
    case 'import':
      return { route: notebook, sheet: { type: 'import', chatId: chat.id } };
    case 'export':
      return { route: notebook, sheet: { type: 'export', chatId: chat.id } };
    default:
      return { route: notebook, sheet: null };
  }
}

const isFocusable = (element: HTMLElement) => {
  if (element.tabIndex < 0 || element.closest('[aria-hidden="true"], .diary-probe, .diary-probe-slot')) return false;
  const check = (element as HTMLElement & { checkVisibility?: (options?: Record<string, boolean>) => boolean }).checkVisibility;
  return check ? check.call(element, { visibilityProperty: true }) : element.getClientRects().length > 0;
};

/** Registers the delete confirmation as a layer so Escape and Back cancel it. */
const DiaryDeleteConfirm: React.FC<{ entry: MemoryBubble; onConfirm: () => void; onCancel: () => void }> = ({ entry, onConfirm, onCancel }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  useDiaryLayer(true, onCancel);
  useEffect(() => {
    const frame = requestAnimationFrame(() => hostRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={hostRef} data-diary-modal="" className="diary-confirm-host">
      <ConfirmationModal
        title="Delete this entry?"
        message={`“${entry.title}” will be removed from this notebook, together with its photos, voice clips and narration on this device. This can't be undone.`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </div>
  );
};

/** Full-screen Diary Studio: Shelf <-> Notebook (cover, contents, reader) with its sheets. Lazy-loaded by App. */
export const DiaryStudioModal: React.FC<DiaryStudioModalProps> = ({ request, chats, user, settings, onUpdateChat, onClose, resolvePersonaVoiceName }) => {
  const notebooks = useMemo(() => getPersonaNotebooks(chats), [chats]);
  const todayKey = getAppDateKey(settings);
  // Unlocked notebooks and early-opened capsules are per-tab session state (D14, D15).
  const sessionVersion = useSyncExternalStore(subscribeNotebookLocks, getNotebookLockVersion, getNotebookLockVersion);
  const [prefs, setPrefs] = useState<DiaryPrefs>(readDiaryPrefs);
  const updatePrefs = useCallback((patch: Partial<DiaryPrefs>) => setPrefs(writeDiaryPrefs(patch)), []);
  const initial = useMemo(() => initialState(request, notebooks), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [route, setRoute] = useState<Route>(initial.route);
  const [sheet, setSheet] = useState<Sheet | null>(initial.sheet);
  const [toast, setToast] = useState<DiaryToast | null>(null);
  const canReturnToShelf = request.origin === 'shelf';
  // A sheet opened straight from Contact info (New Entry, Import, Export) returns there when cancelled.
  const launchSheet = useRef(initial.sheet !== null && request.origin !== 'shelf');
  const rootRef = useRef<HTMLDivElement>(null);
  const toastRegionRef = useRef<HTMLDivElement>(null);
  /** Set once the closing motion has started; Escape and Back are then swallowed until App unmounts the studio. */
  const closingRef = useRef(false);
  const registry = useMemo(() => createDiaryLayerRegistry(), []);
  const targetSeq = useRef(1);
  const targetFor = (entryId: string, entryPageIndex = 0): DiaryReaderTarget => ({ entryId, entryPageIndex, seq: ++targetSeq.current });

  const latest = useRef({ route, chats, onUpdateChat, onClose });
  latest.current = { route, chats, onUpdateChat, onClose };

  // ---- Reading position (D9): debounced, flushed on leave, close and pagehide ----------------------
  const pendingPosition = useRef<{ chatId: string; entryId: string; pageIndex: number } | null>(null);
  const positionTimer = useRef<number | undefined>(undefined);
  const flushPosition = useCallback(() => {
    window.clearTimeout(positionTimer.current);
    const pending = pendingPosition.current;
    pendingPosition.current = null;
    if (!pending) return;
    const chat = latest.current.chats.find(item => item.id === pending.chatId);
    if (!chat || !(chat.memoryBubbles || []).some(entry => entry.id === pending.entryId)) return;
    const meta = chat.diaryNotebookMeta;
    if (meta?.lastOpenedBubbleId === pending.entryId && (meta.lastOpenedPageIndex ?? 0) === pending.pageIndex) return;
    latest.current.onUpdateChat(pending.chatId, current => ({
      ...current,
      diaryNotebookMeta: { ...(current.diaryNotebookMeta || {}), lastOpenedBubbleId: pending.entryId, lastOpenedPageIndex: pending.pageIndex },
    }));
  }, []);
  const handlePositionChange = useCallback((entryId: string, pageIndex: number) => {
    const current = latest.current.route;
    if (current.view !== 'notebook') return;
    pendingPosition.current = { chatId: current.chatId, entryId, pageIndex };
    window.clearTimeout(positionTimer.current);
    positionTimer.current = window.setTimeout(flushPosition, POSITION_SAVE_DELAY_MS);
  }, [flushPosition]);
  useEffect(() => {
    window.addEventListener('pagehide', flushPosition);
    return () => {
      window.removeEventListener('pagehide', flushPosition);
      flushPosition();
      stopDiaryAmbiencePreview();
    };
  }, [flushPosition]);

  // ---- Motion: the studio rises over the app on open and recedes into it on close --------------------
  useDiaryMotion(rootRef, (reduced, root) => {
    if (!reduced) gsap.from(root, { opacity: 0, scale: 1.012, duration: 0.34, ease: DIARY_EASE.out, clearProps: DIARY_CLEAR_PROPS });
  });

  // ---- Navigation --------------------------------------------------------------------------------
  const closeStudio = useCallback(() => {
    if (closingRef.current) return;
    flushPosition();
    const root = rootRef.current;
    if (!root || prefersReducedMotion()) { latest.current.onClose(); return; }
    closingRef.current = true;
    gsap.killTweensOf(root);
    void diaryLeave(root, { y: 0, scale: 0.985, duration: 0.24 }).then(() => latest.current.onClose());
  }, [flushPosition]);

  const leaveNotebook = useCallback(() => {
    flushPosition();
    const current = latest.current.route;
    // The closed notebook flies back into its slot on the Shelf (see rememberDiaryOrigin in diaryMotion).
    if (current.view === 'notebook') {
      rememberDiaryOrigin(`shelf:${current.chatId}`, rootRef.current?.querySelector('.diary-cover-hero .diary-cover, .diary-lock-cover .diary-cover'));
    }
    setRoute({ view: 'shelf' });
  }, [flushPosition]);

  /** Escape and hardware Back: the top sheet first, then Notebook -> Shelf; false means "close the studio". */
  const handleBack = useCallback((): boolean => {
    if (registry.closeTop()) return true;
    if (latest.current.route.view === 'notebook' && canReturnToShelf) { leaveNotebook(); return true; }
    return false;
  }, [registry, canReturnToShelf, leaveNotebook]);

  useEffect(() => {
    const onDiaryBack = (event: Event) => {
      if (closingRef.current || handleBack()) { event.preventDefault(); return; }
      // Nothing is left to close inside: the studio plays its closing motion and then calls onClose. App keeps
      // its re-pushed history entry and consumes it when the studio unmounts, as it does for the close button.
      if (!prefersReducedMotion()) { event.preventDefault(); closeStudio(); }
    };
    window.addEventListener('wassap:diary-back', onDiaryBack);
    return () => window.removeEventListener('wassap:diary-back', onDiaryBack);
  }, [handleBack, closeStudio]);

  // Capture phase, so the studio handles Escape before App's panel handler (which then sees defaultPrevented).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      if (closingRef.current) {
        // Already leaving: a second Escape must not reach App (it would close a Contact info panel underneath).
        if (event.key === 'Escape') event.preventDefault();
        return;
      }
      if (event.key === 'Escape') {
        if (event.defaultPrevented || event.isComposing) return;
        const target = event.target as HTMLInputElement | null;
        if (target?.dataset?.diaryEscape === 'local' && target.value) return;
        event.preventDefault();
        if (!handleBack()) closeStudio();
        return;
      }
      if (event.key !== 'Tab') return;
      const modals = root.querySelectorAll<HTMLElement>('[data-diary-modal]');
      const scope = modals[modals.length - 1] || root;
      const items = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isFocusable);
      const active = document.activeElement as HTMLElement | null;
      if (!items.length) { event.preventDefault(); scope.focus({ preventScroll: true }); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (!active || !scope.contains(active)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && (active === first || active === scope)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleBack, closeStudio]);

  // Focus the header control on open and after every view change; restore the opener's focus on close.
  // Closing the studio also stops a Voice Book recording (its finished parts stay cached for a resume).
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = rootRef.current;
    return () => {
      // App may unmount the studio mid-close (a chat opened from a notification); the exit tween goes with it.
      if (root) gsap.killTweensOf(root);
      cancelVoiceBook();
      window.clearTimeout(positionTimer.current);
      if (previous?.isConnected && !previous.closest('[inert]')) previous.focus({ preventScroll: true });
    };
  }, []);
  const routeKey = route.view === 'notebook' ? `notebook:${route.chatId}` : 'shelf';
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      const active = document.activeElement;
      if (!active || active === document.body || active === root || !root.contains(active)) {
        root.querySelector<HTMLElement>('[data-panel-close]')?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [routeKey]);

  // ---- Toasts --------------------------------------------------------------------------------------
  const showToast = useCallback((message: string, action?: DiaryToast['action']) => setToast({ id: Date.now() + Math.random(), message, action }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      // The note sinks away before it is removed (at once under reduced motion).
      void diaryLeave(toastRegionRef.current?.querySelector('.diary-toast'), { y: 12, scale: 0.97, duration: 0.2 })
        .then(() => setToast(current => (current?.id === toast.id ? null : current)));
    }, toast.action ? 7000 : 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useLayoutEffect(() => {
    if (!toast) return;
    const tween = diaryReveal(toastRegionRef.current?.querySelector('.diary-toast'), { y: 18, scale: 0.96, duration: 0.42, ease: DIARY_EASE.settle });
    return () => { tween?.revert(); };
  }, [toast]);
  const saveFailed = useCallback(() => showToast("Couldn't save. Your device storage may be full."), [showToast]);
  // A toast's shortcut ("Open notebook") is stale once the reader has moved on, so it leaves with the view.
  useEffect(() => { setToast(current => (current?.action ? null : current)); }, [routeKey]);

  // ---- Actions -------------------------------------------------------------------------------------
  const openNotebook = useCallback((chatId: string, section: DiaryNotebookSection = 'cover', target: DiaryReaderTarget | null = null) => {
    flushPosition();
    setRoute({ view: 'notebook', chatId, section, target });
  }, [flushPosition]);

  const closeSheet = useCallback((completed = false) => {
    if (launchSheet.current) {
      launchSheet.current = false;
      // Cancelled straight back to Contact info: the sheet leaves together with the studio.
      if (!completed) { closeStudio(); return; }
    }
    setSheet(null);
  }, [closeStudio]);

  const startEntry = (ai: boolean) => {
    if (notebooks.length === 1) setSheet({ type: 'compose', chatId: notebooks[0].id, ai });
    else setSheet({ type: 'pick', ai });
  };

  const saveEntry = (chatId: string, entry: MemoryBubble, isNew: boolean): boolean => {
    const saved = onUpdateChat(chatId, chat => ({
      ...chat,
      memoryBubbles: isNew
        ? [...(chat.memoryBubbles || []), entry]
        : (chat.memoryBubbles || []).map(bubble => (bubble.id === entry.id ? entry : bubble)),
    }));
    if (!saved) {
      // Keep memory and storage consistent: a page that could not be stored is not shown either.
      if (isNew) onUpdateChat(chatId, chat => ({ ...chat, memoryBubbles: (chat.memoryBubbles || []).filter(bubble => bubble.id !== entry.id) }));
      return false;
    }
    const chat = notebooks.find(item => item.id === chatId);
    closeSheet(true);
    if (isNew) {
      openNotebook(chatId, 'reader', targetFor(entry.id));
      showToast(chat ? `Saved to ${chat.name}'s journal` : 'Entry saved');
    } else {
      showToast('Entry updated');
    }
    return true;
  };

  const runImport = (chatId: string, plan: DiaryImportPlan, options?: { availableAssetKeys?: Set<string>; restoredMediaCount?: number }): boolean => {
    if (!onUpdateChat(chatId, chat => applyDiaryImport(chat, plan, options?.availableAssetKeys))) return false;
    const chat = notebooks.find(item => item.id === chatId);
    const inThatNotebook = route.view === 'notebook' && route.chatId === chatId;
    const restoredCount = options?.restoredMediaCount || 0;
    closeSheet(true);
    const message = plan.newCount > 0
      ? `Imported ${plan.newCount} ${plan.newCount === 1 ? 'entry' : 'entries'}${restoredCount ? ` & ${restoredCount} ${restoredCount === 1 ? 'keepsake' : 'keepsakes'}` : ''}${chat ? ` into ${chat.name}'s journal` : ''}`
      : `Restored ${restoredCount} missing ${restoredCount === 1 ? 'keepsake' : 'keepsakes'}${chat ? ` in ${chat.name}'s journal` : ''}`;
    showToast(
      message,
      inThatNotebook ? undefined : { label: 'Open notebook', run: () => openNotebook(chatId, 'cover') },
    );
    return true;
  };

  const saveCover = (chatId: string, patch: Partial<DiaryNotebookMeta>, remove: Array<keyof DiaryNotebookMeta>): boolean => {
    const saved = onUpdateChat(chatId, chat => {
      const meta: DiaryNotebookMeta = { ...(chat.diaryNotebookMeta || {}), ...patch };
      for (const key of remove) delete meta[key];
      return { ...chat, diaryNotebookMeta: meta };
    });
    if (saved) showToast('Cover saved');
    return saved;
  };

  const deleteEntry = (chatId: string, entryId: string) => {
    const chat = notebooks.find(item => item.id === chatId);
    const entry = chat?.memoryBubbles?.find(bubble => bubble.id === entryId);
    setSheet(null);
    if (!chat || !entry) return;
    const sorted = sortDiaryEntries(chat.memoryBubbles);
    const index = sorted.findIndex(item => item.id === entryId);
    const neighbour = sorted[index + 1] || sorted[index - 1];
    if (pendingPosition.current?.entryId === entryId) pendingPosition.current = null;
    const saved = onUpdateChat(chatId, current => {
      const next: Chat = { ...current, memoryBubbles: (current.memoryBubbles || []).filter(bubble => bubble.id !== entryId) };
      if (current.diaryNotebookMeta?.lastOpenedBubbleId === entryId) {
        const { lastOpenedBubbleId: _id, lastOpenedPageIndex: _page, ...meta } = current.diaryNotebookMeta;
        next.diaryNotebookMeta = meta;
      }
      return next;
    });
    if (!saved) saveFailed();
    for (const mediaId of collectDiaryAssetMediaIds([entry])) {
      forgetDiaryMedia(mediaId);
      void deleteMedia(mediaId).catch(() => {});
    }
    void deleteCachedVoiceParts(entryId);
    removeDeletedDiaryTrack(chatId, entryId);
    setRoute(current => (current.view === 'notebook'
      ? neighbour ? { ...current, section: 'reader', target: targetFor(neighbour.id) } : { ...current, section: 'cover', target: null }
      : current));
    showToast('Entry deleted');
  };

  const updateEntry = (chatId: string, entryId: string, change: (bubble: MemoryBubble) => MemoryBubble) =>
    onUpdateChat(chatId, chat => ({ ...chat, memoryBubbles: (chat.memoryBubbles || []).map(bubble => (bubble.id === entryId ? change(bubble) : bubble)) }));

  /** Live mode: the moment's media is stored first, then the entry is committed (D10 copies, `diary-*` keys). */
  const addMoment = async (chatId: string, entryId: string, draft: DiaryMomentDraft): Promise<boolean> => {
    const mediaId = draft.kind === 'photo' ? draft.moment.mediaId : draft.pin.mediaId;
    try {
      await saveMedia(mediaId, draft.data);
    } catch {
      return false;
    }
    primeDiaryMedia(mediaId, draft.data);
    const saved = updateEntry(chatId, entryId, bubble => (draft.kind === 'photo'
      ? withList(bubble, 'photoMoments', [...(bubble.photoMoments || []), draft.moment])
      : withList(bubble, 'audioPins', [...(bubble.audioPins || []), draft.pin])));
    if (!saved) {
      forgetDiaryMedia(mediaId);
      void deleteMedia(mediaId).catch(() => {});
      return false;
    }
    return true;
  };

  const removeMoment = (chatId: string, entryId: string, kind: 'photo' | 'audio', id: string) => {
    const entry = notebooks.find(item => item.id === chatId)?.memoryBubbles?.find(bubble => bubble.id === entryId);
    const item = kind === 'photo' ? entry?.photoMoments?.find(moment => moment.id === id) : entry?.audioPins?.find(pin => pin.id === id);
    if (!entry || !item) return;
    const saved = updateEntry(chatId, entryId, bubble => (kind === 'photo'
      ? withList(bubble, 'photoMoments', (bubble.photoMoments || []).filter(moment => moment.id !== id))
      : withList(bubble, 'audioPins', (bubble.audioPins || []).filter(pin => pin.id !== id))));
    if (!saved) { saveFailed(); return; }
    if (item.mediaId.startsWith('diary-')) {
      forgetDiaryMedia(item.mediaId);
      void deleteMedia(item.mediaId).catch(() => {});
    }
    showToast(kind === 'photo' ? 'Photo removed' : 'Voice clip removed');
  };

  const saveHighlight = (chatId: string, entryId: string, highlight: DiaryHighlight, remove = false): boolean => {
    const saved = updateEntry(chatId, entryId, bubble => {
      const list = [...(bubble.highlights || [])];
      const index = list.findIndex(item => item.id === highlight.id);
      if (remove) { if (index !== -1) list.splice(index, 1); }
      else if (index === -1) list.push(highlight);
      else list[index] = highlight;
      return withList(bubble, 'highlights', list);
    });
    if (saved) {
      closeSheet(true);
      showToast(remove ? 'Highlight removed' : 'Highlight saved');
    }
    return saved;
  };

  const saveLock = (chatId: string, lock: DiaryNotebookLock | null): boolean => {
    const saved = onUpdateChat(chatId, chat => {
      const meta: DiaryNotebookMeta = { ...(chat.diaryNotebookMeta || {}) };
      if (lock) meta.lock = lock; else delete meta.lock;
      return { ...chat, diaryNotebookMeta: meta };
    });
    if (!saved) return false;
    flushPosition();
    if (!lock) lockNotebookSession(chatId);
    closeSheet(true);
    showToast(lock ? 'Notebook locked. Its PIN opens it again.' : 'Lock removed');
    return true;
  };

  const lockNotebook = (chatId: string) => {
    const chat = notebooks.find(item => item.id === chatId);
    if (!chat) return;
    if (!hasNotebookLock(chat)) { setSheet({ type: 'lock', chatId, mode: 'setup' }); return; }
    flushPosition();
    lockNotebookSession(chatId);
    showToast('Notebook locked');
  };

  // ---- Render ----------------------------------------------------------------------------------------
  const routeChat = route.view === 'notebook' ? notebooks.find(item => item.id === route.chatId) : undefined;
  const routeLocked = Boolean(routeChat && isNotebookLocked(routeChat));
  useEffect(() => {
    if (route.view === 'notebook' && !routeChat) setRoute({ view: 'shelf' });
  }, [route, routeChat]);
  const takenIds = useMemo(() => new Set(chats.flatMap(chat => (chat.memoryBubbles || []).map(bubble => bubble.id))), [chats]);
  const theme = resolveEntryTheme(null, routeChat?.diaryNotebookMeta, prefs);
  const font = resolveEntryFont(null, routeChat?.diaryNotebookMeta, prefs);
  const view = route.view === 'notebook' && routeChat ? (routeLocked ? 'lock' : route.section) : 'shelf';
  const back = request.origin === 'shelf'
    ? { label: 'Back to Shelf', text: 'Shelf' }
    : request.origin === 'profile'
      ? { label: 'Back to Contact info', text: 'Contact info' }
      : { label: 'Back to chat', text: 'Chat' };

  const sheetChat = sheet && 'chatId' in sheet && sheet.chatId ? notebooks.find(item => item.id === sheet.chatId) : undefined;
  // A locked notebook's pages stay behind its lock screen: the sheet waits until the PIN opens it.
  const sheetLocked = Boolean(sheet && sheet.type !== 'import' && sheetChat && isNotebookLocked(sheetChat));
  const sheetLockedChatId = sheetLocked ? sheetChat?.id : undefined;
  useEffect(() => {
    if (!sheetLockedChatId) return;
    setRoute(current => (current.view === 'notebook' && current.chatId === sheetLockedChatId ? current : { view: 'notebook', chatId: sheetLockedChatId, section: 'cover', target: null }));
  }, [sheetLockedChatId, sessionVersion]);
  const sheetEntry = sheet && 'entryId' in sheet && sheet.entryId && sheetChat ? sheetChat.memoryBubbles?.find(bubble => bubble.id === sheet.entryId) : undefined;
  let sheetNode: React.ReactNode = null;
  if (sheetLocked) {
    sheetNode = null;
  } else if (sheet?.type === 'moments' && sheetChat && sheetEntry) {
    sheetNode = (
      <DiaryMomentsDrawer
        chat={sheetChat}
        entryId={sheetEntry.id}
        summary={sheetEntry.summary}
        photoMoments={sheetEntry.photoMoments || []}
        audioPins={sheetEntry.audioPins || []}
        onAdd={draft => addMoment(sheetChat.id, sheetEntry.id, draft)}
        onRemove={(kind, id) => removeMoment(sheetChat.id, sheetEntry.id, kind, id)}
        onClose={() => closeSheet()}
      />
    );
  } else if (sheet?.type === 'highlight' && sheetChat && sheetEntry) {
    sheetNode = (
      <DiaryHighlightSheet
        key={`${sheetEntry.id}:${sheet.highlightId || sheet.quote || 'pick'}`}
        entry={sheetEntry}
        highlight={sheet.highlightId ? sheetEntry.highlights?.find(item => item.id === sheet.highlightId) : undefined}
        quote={sheet.quote}
        onSave={highlight => saveHighlight(sheetChat.id, sheetEntry.id, highlight)}
        onRemove={id => { const existing = sheetEntry.highlights?.find(item => item.id === id); if (existing) saveHighlight(sheetChat.id, sheetEntry.id, existing, true); }}
        onClose={() => closeSheet()}
      />
    );
  } else if (sheet?.type === 'lock' && sheetChat) {
    sheetNode = <DiaryLockSheet chat={sheetChat} mode={sheet.mode} onSave={lock => saveLock(sheetChat.id, lock)} onClose={() => closeSheet()} />;
  } else if (sheet?.type === 'pick') {
    sheetNode = <DiaryPersonaPicker notebooks={notebooks} todayKey={todayKey} ai={sheet.ai} onClose={() => closeSheet()} onPick={chatId => setSheet({ type: 'compose', chatId, ai: sheet.ai })} />;
  } else if (sheet?.type === 'import') {
    sheetNode = <DiaryImportSheet chats={chats} notebooks={notebooks} preferredChatId={sheet.chatId} onImport={runImport} onClose={() => closeSheet()} />;
  } else if (sheet?.type === 'compose' && sheetChat) {
    sheetNode = (
      <DiaryComposerModal
        key={`${sheet.chatId}:${sheet.entryId || 'new'}`}
        chat={sheetChat}
        entry={sheet.entryId ? sheetChat.memoryBubbles?.find(bubble => bubble.id === sheet.entryId) : undefined}
        aiMode={sheet.ai}
        prefill={sheet.prefill}
        settings={settings}
        user={user}
        prefs={prefs}
        todayKey={todayKey}
        takenIds={takenIds}
        onSave={(entry, isNew) => saveEntry(sheetChat.id, entry, isNew)}
        onClose={() => closeSheet()}
      />
    );
  } else if (sheet?.type === 'export' && sheetChat) {
    sheetNode = (
      <DiaryExportModal
        chat={sheetChat}
        entry={sheet.entryId ? sheetChat.memoryBubbles?.find(bubble => bubble.id === sheet.entryId) : undefined}
        prefs={prefs}
        todayKey={todayKey}
        userName={!user.name?.trim() || user.name.trim().toLowerCase() === 'you' ? 'you' : user.name.trim()}
        onExported={fileName => { closeSheet(true); showToast(`Downloaded ${fileName}`); }}
        onClose={() => closeSheet()}
      />
    );
  } else if (sheet?.type === 'cover' && sheetChat) {
    sheetNode = <DiaryCoverEditor chat={sheetChat} onSave={(patch, remove) => saveCover(sheetChat.id, patch, remove)} onClose={() => closeSheet()} onRemoveLock={() => setSheet({ type: 'lock', chatId: sheetChat.id, mode: 'remove' })} />;
  } else if (sheet?.type === 'delete' && sheetChat) {
    const entry = sheetChat.memoryBubbles?.find(bubble => bubble.id === sheet.entryId);
    if (entry) sheetNode = <DiaryDeleteConfirm entry={entry} onCancel={() => closeSheet()} onConfirm={() => deleteEntry(sheetChat.id, entry.id)} />;
  }

  return (
    <DiaryLayerProvider registry={registry}>
      <div
        ref={rootRef}
        data-app-panel="Diary Studio"
        role="dialog"
        aria-modal="true"
        aria-label="Diary Studio"
        tabIndex={-1}
        className={`diary-studio-root diary-theme-${theme} diary-font-${font} diary-size-${(prefs.textSize || 'M').toLowerCase()}`}
        data-diary-view={view}
      >
        {route.view === 'notebook' && routeChat && routeLocked ? (
          <DiaryLockScreen
            key={`lock-${routeChat.id}`}
            chat={routeChat}
            todayKey={todayKey}
            backLabel={back.label}
            backText={back.text}
            onBack={() => (canReturnToShelf ? leaveNotebook() : closeStudio())}
          />
        ) : route.view === 'notebook' && routeChat ? (
          <DiaryBookReader
            key={routeChat.id}
            chat={routeChat}
            user={user}
            prefs={prefs}
            todayKey={todayKey}
            section={route.section}
            target={route.target}
            backLabel={back.label}
            backText={back.text}
            onBack={() => (canReturnToShelf ? leaveNotebook() : closeStudio())}
            onSectionChange={section => setRoute(current => (current.view === 'notebook' ? { ...current, section } : current))}
            onUpdateChat={onUpdateChat}
            onUpdatePrefs={updatePrefs}
            onPositionChange={handlePositionChange}
            onNewEntry={() => setSheet({ type: 'compose', chatId: routeChat.id })}
            onEditEntry={entryId => setSheet({ type: 'compose', chatId: routeChat.id, entryId })}
            onMakeStory={entryId => {
              const sourceEntry = routeChat.memoryBubbles?.find(bubble => bubble.id === entryId);
              if (!sourceEntry) return;
              setSheet({
                type: 'compose',
                chatId: routeChat.id,
                ai: true,
                prefill: {
                  entryType: 'story',
                  storyMode: true,
                  title: `${sourceEntry.title} — Story`,
                  startDate: sourceEntry.startDate,
                  endDate: sourceEntry.endDate,
                  storySourceText: sourceEntry.summary,
                  storySourceLabel: `From entry: ${sourceEntry.title}`,
                  creativity: 0.9,
                },
              });
            }}
            onExport={entryId => setSheet({ type: 'export', chatId: routeChat.id, entryId })}
            onDeleteEntry={entryId => setSheet({ type: 'delete', chatId: routeChat.id, entryId })}
            onEditCover={() => setSheet({ type: 'cover', chatId: routeChat.id })}
            onImport={() => setSheet({ type: 'import', chatId: routeChat.id })}
            onSaveError={saveFailed}
            onAddMoments={entryId => setSheet({ type: 'moments', chatId: routeChat.id, entryId })}
            onHighlight={(entryId, options) => setSheet({ type: 'highlight', chatId: routeChat.id, entryId, ...options })}
            onLockNotebook={() => lockNotebook(routeChat.id)}
            settings={settings}
            resolvePersonaVoiceName={resolvePersonaVoiceName}
          />
        ) : (
          <DiaryShelfView
            notebooks={notebooks}
            todayKey={todayKey}
            prefs={prefs}
            sessionVersion={sessionVersion}
            onClose={closeStudio}
            onOpenNotebook={chatId => openNotebook(chatId, 'cover')}
            onContinue={chatId => {
              const chat = notebooks.find(item => item.id === chatId);
              const resume = chat ? getNotebookResume(chat) : null;
              if (resume) openNotebook(chatId, 'reader', targetFor(resume.entry.id, resume.pageIndex));
              else openNotebook(chatId, 'cover');
            }}
            onOpenEntry={(chatId, entryId) => openNotebook(chatId, 'reader', targetFor(entryId))}
            onNewEntry={() => startEntry(false)}
            onGenerateAi={() => startEntry(true)}
            onImport={() => setSheet({ type: 'import' })}
            onUpdatePrefs={updatePrefs}
          />
        )}
        {sheetNode}
        <div ref={toastRegionRef} className="diary-toast-region" aria-live="polite">
          {toast && (
            <div key={toast.id} className="diary-toast">
              <span>{toast.message}</span>
              {toast.action && <button type="button" className="diary-btn" onClick={() => { toast.action?.run(); setToast(null); }}>{toast.action.label}</button>}
            </div>
          )}
        </div>
      </div>
    </DiaryLayerProvider>
  );
};
