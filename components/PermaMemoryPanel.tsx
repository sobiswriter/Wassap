import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Calendar,
  CalendarClock,
  Clock,
  Edit3,
  Loader2,
  Pin,
  Plus,
  Repeat,
  RefreshCw,
  Trash2,
  X,
  Check,
} from 'lucide-react';
import type {
  AppSettings,
  Chat,
  PermaMemoryCategory,
  PermaMemoryItem,
  PermaMemoryRecurrence,
  PermaMemoryTier,
  SessionMemoryState,
  UserProfile,
} from '../types';
import { getAppDateKey } from '../utils/dates';
import {
  MAX_PERMA_MEMORIES,
  MAX_TEMP_PERMA_MEMORIES,
  PERMA_CATEGORIES,
  isTemporaryPermaItem,
  mergePermaMemories,
  normalizePermaMemoryKey,
  normalizePermaMemoryText,
  pruneExpiredTemporaryPermaMemories,
  resolvePermaDateCountdown,
} from '../utils/permaMemory';
import { runManualPassiveMemorySync } from '../services/memorySyncService';

interface PermaMemoryPanelProps {
  chat: Chat;
  todayDate?: string;
  settings?: AppSettings;
  userProfile?: UserProfile;
  onUpdatePermaMemories: (items: PermaMemoryItem[], dismissedKeys?: string[], lastPassiveSyncAt?: string) => void;
  onSaveSessionMemory?: (memory: SessionMemoryState) => void;
}

const SOURCE_LABELS: Record<NonNullable<PermaMemoryItem['source']>, string> = {
  'auto-rollover': 'Digest',
  'auto-acute': 'Auto',
  pin: 'Pinned Msg',
  manual: 'Manual',
};

const CATEGORY_BADGE_CLASSES: Record<PermaMemoryCategory, string> = {
  date: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  promise: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  fact: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  preference: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  milestone: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

/**
 * Dedicated Persona Passive Memory manager:
 * 1) Temporary Dated Schedule & Reminders (strictly date-wise, auto-deleted once past)
 * 2) Permanent Core Archive (enduring traits, origins, interests & annual dates)
 */
export const PermaMemoryPanel: React.FC<PermaMemoryPanelProps> = ({
  chat,
  todayDate = getAppDateKey(),
  settings,
  userProfile,
  onUpdatePermaMemories,
  onSaveSessionMemory,
}) => {
  const rawItems = chat.permaMemories || [];
  const dismissedKeys = chat.dismissedPermaKeys || [];

  const pruned = useMemo(
    () => pruneExpiredTemporaryPermaMemories(rawItems, todayDate),
    [rawItems, todayDate]
  );
  const items = pruned.items;

  // Automatically strip expired temporary items from saved state when a day rolls over
  useEffect(() => {
    if (pruned.removedCount > 0) {
      onUpdatePermaMemories(pruned.items, dismissedKeys);
    }
  }, [chat.id, pruned.removedCount]);

  const temporaryItems = useMemo(
    () => items.filter((item) => isTemporaryPermaItem(item)),
    [items]
  );
  const permanentItems = useMemo(
    () => items.filter((item) => !isTemporaryPermaItem(item)),
    [items]
  );

  const [selectedCategory, setSelectedCategory] = useState<'all' | PermaMemoryCategory>('all');
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTier, setDraftTier] = useState<PermaMemoryTier>('permanent');
  const [draftText, setDraftText] = useState('');
  const [draftCategory, setDraftCategory] = useState<PermaMemoryCategory>('fact');
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');
  const [draftExpiresAfterDate, setDraftExpiresAfterDate] = useState('');
  const [draftRecurrence, setDraftRecurrence] = useState<PermaMemoryRecurrence>('none');
  const [draftPinned, setDraftPinned] = useState(false);
  const [isCuratingFromActive, setIsCuratingFromActive] = useState(false);
  const [curateStatus, setCurateStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const handleCurateFromActive = async () => {
    if (isCuratingFromActive) return;
    setIsCuratingFromActive(true);
    setCurateStatus(null);
    try {
      const res = await runManualPassiveMemorySync({
        chat: { ...chat, permaMemories: items },
        todayDate,
        settings,
        userProfile,
      });
      if (res.updatedActiveMemory && onSaveSessionMemory) {
        onSaveSessionMemory(res.updatedActiveMemory);
      }
      if (!res.ok || !res.items) {
        setCurateStatus({ ok: false, text: res.error || res.notice });
        return;
      }
      onUpdatePermaMemories(res.items, res.dismissedKeys, res.lastPassiveSyncAt);
      setCurateStatus({ ok: true, text: res.notice });
    } catch (err: any) {
      setCurateStatus({
        ok: false,
        text: err?.message || 'Passive Memory manual update failed.',
      });
    } finally {
      setIsCuratingFromActive(false);
    }
  };

  const countsByCategory = useMemo(() => {
    const counts: Record<PermaMemoryCategory, number> = {
      date: 0,
      promise: 0,
      fact: 0,
      preference: 0,
      milestone: 0,
    };
    for (const item of permanentItems) {
      if (item.category in counts) counts[item.category] += 1;
    }
    return counts;
  }, [permanentItems]);

  const sortedFilteredPermanent = useMemo(() => {
    const filtered =
      selectedCategory === 'all'
        ? permanentItems
        : permanentItems.filter((item) => item.category === selectedCategory);

    return [...filtered].sort((a, b) => {
      const aPinned = a.pinned ? 1 : 0;
      const bPinned = b.pinned ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;

      const aCd = resolvePermaDateCountdown(a.eventDate, a.recurrence || 'none', todayDate);
      const bCd = resolvePermaDateCountdown(b.eventDate, b.recurrence || 'none', todayDate);
      const aUrgent = aCd?.isUrgent ? 1 : 0;
      const bUrgent = bCd?.isUrgent ? 1 : 0;
      if (aUrgent !== bUrgent) return bUrgent - aUrgent;

      return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
    });
  }, [permanentItems, selectedCategory, todayDate]);

  // Group temporary items strictly date-wise chronologically
  const temporaryGroupedByDate = useMemo(() => {
    const map = new Map<string, PermaMemoryItem[]>();
    for (const item of temporaryItems) {
      const dateKey = item.eventDate || item.expiresAfterDate || todayDate;
      const group = map.get(dateKey);
      if (group) group.push(item);
      else map.set(dateKey, [item]);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [temporaryItems, todayDate]);

  const resetEditor = () => {
    setShowEditor(false);
    setEditingId(null);
    setDraftTier('permanent');
    setDraftText('');
    setDraftCategory('fact');
    setDraftDate('');
    setDraftTime('');
    setDraftExpiresAfterDate('');
    setDraftRecurrence('none');
    setDraftPinned(false);
  };

  const openAddForm = (tier: PermaMemoryTier = 'permanent') => {
    setEditingId(null);
    setDraftTier(tier);
    setDraftText('');
    setDraftCategory(
      tier === 'temporary'
        ? 'date'
        : selectedCategory === 'all'
          ? 'fact'
          : selectedCategory
    );
    setDraftDate(tier === 'temporary' ? todayDate : '');
    setDraftTime('');
    setDraftExpiresAfterDate('');
    setDraftRecurrence('none');
    setDraftPinned(false);
    setShowEditor(true);
  };

  const openEditForm = (item: PermaMemoryItem) => {
    setEditingId(item.id);
    setDraftTier(isTemporaryPermaItem(item) ? 'temporary' : 'permanent');
    setDraftText(item.text);
    setDraftCategory(item.category);
    setDraftDate(item.eventDate || '');
    setDraftTime(item.eventTime || '');
    setDraftExpiresAfterDate(item.expiresAfterDate || '');
    setDraftRecurrence(isTemporaryPermaItem(item) ? 'none' : (item.recurrence || 'none'));
    setDraftPinned(Boolean(item.pinned));
    setShowEditor(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = normalizePermaMemoryText(draftText).slice(0, 180);
    if (cleanText.length < 4) return;

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(draftDate.trim()) ? draftDate.trim() : undefined;
    if (draftTier === 'temporary' && !cleanDate) return;
    const cleanTime = draftTime.replace(/\s+/g, ' ').trim().slice(0, 24) || undefined;
    const cleanExpires = /^\d{4}-\d{2}-\d{2}$/.test(draftExpiresAfterDate.trim())
      ? draftExpiresAfterDate.trim()
      : undefined;
    const nowIso = new Date().toISOString();

    if (editingId) {
      const nextItems = items.map((item) =>
        item.id === editingId
          ? {
              ...item,
              text: cleanText,
              category: draftCategory,
              ...(draftTier === 'temporary' ? { tier: 'temporary' as const } : { tier: undefined }),
              eventDate: cleanDate,
              ...(draftTier === 'temporary' && cleanTime ? { eventTime: cleanTime } : { eventTime: undefined }),
              ...(draftTier === 'temporary' && cleanExpires && cleanExpires !== cleanDate
                ? { expiresAfterDate: cleanExpires }
                : { expiresAfterDate: undefined }),
              recurrence: draftTier === 'temporary' ? 'none' : (cleanDate ? draftRecurrence : 'none'),
              pinned: draftPinned,
              updatedAt: nowIso,
            }
          : item
      );
      const savedKey = normalizePermaMemoryKey(cleanText, cleanDate);
      const nextDismissed = dismissedKeys.filter((k) => k !== savedKey);
      onUpdatePermaMemories(
        pruneExpiredTemporaryPermaMemories(nextItems, todayDate).items,
        nextDismissed
      );
      resetEditor();
      return;
    }

    const savedKey = normalizePermaMemoryKey(cleanText, cleanDate);
    const nextDismissed = dismissedKeys.filter((k) => k !== savedKey);
    const merged = mergePermaMemories(
      items,
      [
        {
          text: cleanText,
          category: draftCategory,
          tier: draftTier,
          eventDate: cleanDate,
          eventTime: draftTier === 'temporary' ? cleanTime : undefined,
          expiresAfterDate: draftTier === 'temporary' ? cleanExpires : undefined,
          recurrence: draftTier === 'temporary' ? 'none' : (cleanDate ? draftRecurrence : 'none'),
          pinned: draftPinned,
          source: 'manual',
        },
      ],
      { dismissedKeys: nextDismissed, defaultSource: 'manual', todayDate }
    );
    onUpdatePermaMemories(merged, nextDismissed);
    resetEditor();
  };

  const handleTogglePin = (id: string) => {
    const nowIso = new Date().toISOString();
    onUpdatePermaMemories(
      items.map((item) =>
        item.id === id ? { ...item, pinned: !item.pinned, updatedAt: nowIso } : item
      ),
      dismissedKeys
    );
  };

  const handleDelete = (item: PermaMemoryItem) => {
    const fullKey = normalizePermaMemoryKey(item.text, item.eventDate);
    const textOnlyKey = normalizePermaMemoryKey(item.text);
    const nextDismissed = Array.from(new Set([...dismissedKeys, fullKey, textOnlyKey]));
    onUpdatePermaMemories(
      items.filter((entry) => entry.id !== item.id),
      nextDismissed
    );
    if (editingId === item.id) resetEditor();
  };

  const isTempSubmitDisabled =
    normalizePermaMemoryText(draftText).length < 4 ||
    (draftTier === 'temporary' && !/^\d{4}-\d{2}-\d{2}$/.test(draftDate.trim()));

  return (
    <div className="p-3 sm:p-3.5 rounded-xl border app-border bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 space-y-3 text-sm min-w-0">
      {/* Main Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookmarkCheck size={16} className="text-[#00a884] shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-primary leading-snug break-words">
              {chat.name}&apos;s Passive Memory ({permanentItems.length}/{MAX_PERMA_MEMORIES})
            </div>
            <p className="text-[11px] text-secondary leading-snug">
              Updated once daily at rollover strictly from Active Memory (enduring traits + date-wise reminders · @rem).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={isCuratingFromActive}
            onClick={() => void handleCurateFromActive()}
            title="Manually update Permanent Core & Temporary Reminders strictly from Active Memory notes"
            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 hover:border-[#00a884] text-[#00a884] text-xs font-semibold disabled:opacity-50 transition-colors"
          >
            {isCuratingFromActive ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{isCuratingFromActive ? 'Updating...' : 'Update Passive'}</span>
          </button>
          <button
            type="button"
            onClick={() => (showEditor ? resetEditor() : openAddForm('permanent'))}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f6f] text-white text-xs font-semibold shrink-0 transition-colors"
          >
            {showEditor ? <X size={14} /> : <Plus size={14} />}
            <span>{showEditor ? 'Close' : 'Remember'}</span>
          </button>
        </div>
      </div>

      {curateStatus && (
        <p className={`text-[11px] ${curateStatus.ok ? 'text-[#00a884]' : 'text-red-500'}`}>
          {curateStatus.text}
        </p>
      )}

      {/* Add / Edit Form (Permanent Core OR Temporary Dated Schedule) */}
      {showEditor && (
        <form
          onSubmit={handleSave}
          className="p-3 rounded-lg border app-border bg-white dark:bg-[#111b21] space-y-2.5 animate-in fade-in duration-150"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-primary">
              {editingId
                ? 'Edit Memory'
                : draftTier === 'temporary'
                  ? 'Add Temporary Dated Reminder'
                  : 'Add Permanent Fact or Trait'}
            </span>
            <div className="inline-flex rounded-lg border app-border bg-[#f0f2f5] dark:bg-[#202c33] p-0.5">
              <button
                type="button"
                onClick={() => setDraftTier('permanent')}
                className={`min-h-[30px] px-2 rounded-md text-[11px] font-semibold transition-colors ${
                  draftTier === 'permanent'
                    ? 'bg-[#00a884] text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                Permanent Core
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftTier('temporary');
                  setDraftRecurrence('none');
                  if (!draftDate) setDraftDate(todayDate);
                }}
                className={`min-h-[30px] px-2 rounded-md text-[11px] font-semibold transition-colors ${
                  draftTier === 'temporary'
                    ? 'bg-amber-500 text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                Temporary Reminder
              </button>
            </div>
          </div>

          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={2}
            maxLength={180}
            required
            placeholder={
              draftTier === 'temporary'
                ? 'e.g. Operating Systems exam at 10 AM, or Submit physics lab report'
                : "e.g. User's birthday is May 14, or Grew up in Jaipur & allergic to peanuts"
            }
            className="w-full bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg p-2.5 text-xs text-primary outline-none resize-none"
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1">
                Category
              </label>
              <select
                aria-label="Remembrance category"
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value as PermaMemoryCategory)}
                className="w-full min-h-[40px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none"
              >
                {PERMA_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1">
                {draftTier === 'temporary' ? 'Schedule Date (Required)' : 'Event Date (Optional)'}
              </label>
              <input
                aria-label="Event date"
                type="date"
                required={draftTier === 'temporary'}
                value={draftDate}
                onChange={(e) => setDraftDate(e.target.value)}
                className="w-full min-h-[40px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none"
              />
            </div>

            {draftTier === 'temporary' ? (
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1">
                  Time (Optional)
                </label>
                <input
                  aria-label="Event time"
                  type="text"
                  maxLength={24}
                  placeholder="e.g. 11:00 AM"
                  value={draftTime}
                  onChange={(e) => setDraftTime(e.target.value)}
                  className="w-full min-h-[40px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1">
                  Repeat
                </label>
                <select
                  aria-label="Repeat cadence"
                  value={draftRecurrence}
                  disabled={!draftDate}
                  onChange={(e) => setDraftRecurrence(e.target.value as PermaMemoryRecurrence)}
                  className="w-full min-h-[40px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none disabled:opacity-50"
                >
                  <option value="none">One-time</option>
                  <option value="yearly">Yearly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
            )}
          </div>

          {draftTier === 'temporary' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-secondary mb-1">
                  End Date (Optional for multi-day trips)
                </label>
                <input
                  aria-label="End date"
                  type="date"
                  value={draftExpiresAfterDate}
                  min={draftDate || undefined}
                  onChange={(e) => setDraftExpiresAfterDate(e.target.value)}
                  className="w-full min-h-[38px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none"
                />
              </div>
              <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug pb-1">
                Stored date-wise &amp; auto-deleted automatically once its date passes.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 min-h-[38px] text-xs text-primary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draftPinned}
                onChange={(e) => setDraftPinned(e.target.checked)}
                className="w-4 h-4 rounded border-gray-400 text-[#00a884] focus:ring-[#00a884]"
              />
              <span>Pin to top of context</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetEditor}
                className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs text-secondary hover:bg-black/5 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isTempSubmitDisabled}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f6f] disabled:opacity-50 text-white text-xs font-semibold"
              >
                <Check size={14} />
                <span>
                  {editingId
                    ? 'Save Changes'
                    : draftTier === 'temporary'
                      ? 'Save Reminder'
                      : 'Save Forever'}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* SECTION 1: Temporary Dated Schedule & Upcoming Reminders (Date-Wise, Auto-Clears After Date) */}
      <div className="p-2.5 sm:p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <CalendarClock size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-primary leading-snug">
                Temporary Dated Schedule ({temporaryItems.length}/{MAX_TEMP_PERMA_MEMORIES})
              </div>
              <p className="text-[10px] text-secondary leading-snug">
                Upcoming exams, deadlines, trips &amp; errands — sorted date-wise &amp; deleted automatically after the date passes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openAddForm('temporary')}
            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-amber-500/40 bg-white/80 dark:bg-[#111b21]/80 hover:border-amber-500 text-amber-700 dark:text-amber-300 text-[11px] font-semibold shrink-0 transition-colors"
          >
            <Plus size={12} />
            <span>Schedule</span>
          </button>
        </div>

        {temporaryGroupedByDate.length === 0 ? (
          <p className="text-[11px] text-secondary italic py-1">
            No upcoming temporary reminders scheduled. Upcoming exams, calls, labs, or trips extracted at rollover appear here date-wise until they pass.
          </p>
        ) : (
          <div className="space-y-2 max-h-[240px] overflow-y-auto pr-0.5">
            {temporaryGroupedByDate.map(([dateKey, groupItems]) => {
              const cd = resolvePermaDateCountdown(dateKey, 'none', todayDate);
              return (
                <div
                  key={dateKey}
                  className="rounded-lg border app-border bg-white/90 dark:bg-[#111b21]/90 p-2 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-b app-border pb-1">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                      <Calendar size={11} className="text-amber-500" />
                      <span>{dateKey}</span>
                    </span>
                    {cd && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          cd.isUrgent
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : 'bg-black/5 dark:bg-white/10 text-secondary'
                        }`}
                      >
                        {cd.badgeLabel}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {groupItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${CATEGORY_BADGE_CLASSES[item.category]}`}
                            >
                              {PERMA_CATEGORIES.find((c) => c.id === item.category)?.shortLabel || item.category}
                            </span>
                            {item.eventTime && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                <Clock size={9} />
                                <span>{item.eventTime}</span>
                              </span>
                            )}
                            {item.expiresAfterDate && item.expiresAfterDate !== item.eventDate && (
                              <span className="text-[10px] text-secondary">
                                until {item.expiresAfterDate}
                              </span>
                            )}
                          </div>
                          <p className="text-[calc(var(--msg-font-size)-1px)] text-primary leading-snug break-words">
                            {item.text}
                          </p>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditForm(item)}
                            title="Edit reminder"
                            aria-label="Edit temporary reminder"
                            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            title="Mark done & remove reminder"
                            aria-label="Delete temporary reminder"
                            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-secondary hover:text-red-500 hover:bg-red-500/10 transition-colors"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 2: Permanent Core Archive */}
      <div className="space-y-2 pt-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
            Permanent Core Archive ({permanentItems.length}/{MAX_PERMA_MEMORIES})
          </span>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`min-h-[34px] px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
              selectedCategory === 'all'
                ? 'bg-[#00a884] text-white border-[#00a884]'
                : 'app-border bg-white/80 dark:bg-[#111b21]/80 text-secondary hover:text-primary'
            }`}
          >
            All ({permanentItems.length})
          </button>
          {PERMA_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-[34px] px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                selectedCategory === cat.id
                  ? 'bg-[#00a884] text-white border-[#00a884]'
                  : 'app-border bg-white/80 dark:bg-[#111b21]/80 text-secondary hover:text-primary'
              }`}
            >
              {cat.label} ({countsByCategory[cat.id]})
            </button>
          ))}
        </div>

        {/* Permanent List */}
        {sortedFilteredPermanent.length === 0 ? (
          <p className="text-xs text-secondary italic py-2">
            {permanentItems.length === 0
              ? 'No permanent origins, identity traits, enduring interests, or birthdays recorded yet.'
              : 'No permanent entries match this filter yet.'}
          </p>
        ) : (
          <div className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
            {sortedFilteredPermanent.map((item) => {
              const countdown = resolvePermaDateCountdown(
                item.eventDate,
                item.recurrence || 'none',
                todayDate
              );
              const catMeta = PERMA_CATEGORIES.find((c) => c.id === item.category);
              return (
                <div
                  key={item.id}
                  className={`p-2.5 sm:p-3 rounded-lg border bg-white dark:bg-[#111b21] flex items-start justify-between gap-2 transition-colors ${
                    item.pinned
                      ? 'border-[#00a884]/50 shadow-xs'
                      : 'app-border'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${CATEGORY_BADGE_CLASSES[item.category]}`}
                      >
                        {catMeta?.shortLabel || item.category}
                      </span>
                      {item.pinned && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#00a884]/15 text-[#00a884]">
                          <Pin size={10} />
                          Pinned
                        </span>
                      )}
                      {countdown && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            countdown.isUrgent
                              ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                              : 'bg-black/5 dark:bg-white/10 text-secondary'
                          }`}
                        >
                          <Calendar size={10} />
                          <span>{countdown.badgeLabel}</span>
                        </span>
                      )}
                      {item.recurrence && item.recurrence !== 'none' && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-secondary">
                          <Repeat size={10} />
                          <span>{item.recurrence}</span>
                        </span>
                      )}
                      <span className="text-[10px] text-secondary">
                        · {item.source ? (SOURCE_LABELS[item.source] || 'Saved') : 'Saved'}
                      </span>
                    </div>
                    <p className="text-[calc(var(--msg-font-size)-1px)] text-primary leading-snug break-words">
                      {item.text}
                    </p>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTogglePin(item.id)}
                      title={item.pinned ? 'Unpin memory' : 'Pin memory to top'}
                      aria-label={item.pinned ? 'Unpin memory' : 'Pin memory to top'}
                      className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg transition-colors ${
                        item.pinned
                          ? 'text-[#00a884] bg-[#00a884]/10 hover:bg-[#00a884]/20'
                          : 'text-secondary hover:text-[#00a884] hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <Pin size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(item)}
                      title="Edit memory"
                      aria-label="Edit permanent memory"
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-secondary hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                    >
                      <Edit3 size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      title="Delete memory"
                      aria-label="Delete permanent memory"
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-secondary hover:text-red-500 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
