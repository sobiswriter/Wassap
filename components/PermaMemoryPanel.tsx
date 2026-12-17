import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Calendar,
  Edit3,
  Loader2,
  Pin,
  Plus,
  Repeat,
  Sparkles,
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
  UserProfile,
} from '../types';
import { getAppDateKey } from '../utils/dates';
import {
  PERMA_CATEGORIES,
  buildPassiveSourceDigest,
  curatePassiveMemoryResult,
  mergePermaMemories,
  normalizePermaMemoryKey,
  normalizePermaMemoryText,
  resolvePermaDateCountdown,
} from '../utils/permaMemory';
import { runPassiveConsolidationDetailed } from '../services/geminiService';

interface PermaMemoryPanelProps {
  chat: Chat;
  todayDate?: string;
  settings?: AppSettings;
  userProfile?: UserProfile;
  onUpdatePermaMemories: (items: PermaMemoryItem[], dismissedKeys?: string[], lastPassiveSyncAt?: string) => void;
}

const SOURCE_LABELS: Record<PermaMemoryItem['source'], string> = {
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
 * Dedicated Persona Perma-Remembrance manager (dates, promises, facts, preferences, milestones).
 */
export const PermaMemoryPanel: React.FC<PermaMemoryPanelProps> = ({
  chat,
  todayDate = getAppDateKey(),
  settings,
  userProfile,
  onUpdatePermaMemories,
}) => {
  const items = chat.permaMemories || [];
  const dismissedKeys = chat.dismissedPermaKeys || [];

  const [selectedCategory, setSelectedCategory] = useState<'all' | PermaMemoryCategory>('all');
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftCategory, setDraftCategory] = useState<PermaMemoryCategory>('fact');
  const [draftDate, setDraftDate] = useState('');
  const [draftRecurrence, setDraftRecurrence] = useState<PermaMemoryRecurrence>('none');
  const [draftPinned, setDraftPinned] = useState(false);
  const [isCuratingFromActive, setIsCuratingFromActive] = useState(false);
  const [curateStatus, setCurateStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const activeDigestAvailable = useMemo(
    () => buildPassiveSourceDigest(chat.sessionMemory, todayDate).length >= 36,
    [chat.sessionMemory, todayDate]
  );

  const handleCurateFromActive = async () => {
    if (!chat.sessionMemory || isCuratingFromActive) return;
    setIsCuratingFromActive(true);
    setCurateStatus(null);
    try {
      const res = await runPassiveConsolidationDetailed({
        persona: {
          name: chat.name,
          role: chat.role,
          language: chat.language,
          speechStyle: chat.speechStyle,
          about: chat.about,
        },
        todayDate,
        memory: chat.sessionMemory,
        existingPermaMemories: items,
        dismissedPermaKeys: dismissedKeys,
        userProfile,
        settings,
      });
      if (!res.ok || !res.text) {
        setCurateStatus({ ok: false, text: res.error || 'Could not curate from Active Memory.' });
        return;
      }
      const next = curatePassiveMemoryResult(items, res.text, {
        dismissedKeys,
        defaultSource: 'auto-rollover',
        todayDate,
      });
      const nowIso = new Date().toISOString();
      onUpdatePermaMemories(next, dismissedKeys, nowIso);
      setCurateStatus({
        ok: true,
        text: `Curated strictly from Active Memory (${next.length}/28 facts · ${res.latencyMs}ms).`,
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
    for (const item of items) {
      if (item.category in counts) counts[item.category] += 1;
    }
    return counts;
  }, [items]);

  const sortedFilteredItems = useMemo(() => {
    const filtered = selectedCategory === 'all'
      ? items
      : items.filter((item) => item.category === selectedCategory);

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
  }, [items, selectedCategory, todayDate]);

  const resetEditor = () => {
    setShowEditor(false);
    setEditingId(null);
    setDraftText('');
    setDraftCategory('fact');
    setDraftDate('');
    setDraftRecurrence('none');
    setDraftPinned(false);
  };

  const openAddForm = () => {
    setEditingId(null);
    setDraftText('');
    setDraftCategory(selectedCategory === 'all' ? 'fact' : selectedCategory);
    setDraftDate('');
    setDraftRecurrence('none');
    setDraftPinned(false);
    setShowEditor(true);
  };

  const openEditForm = (item: PermaMemoryItem) => {
    setEditingId(item.id);
    setDraftText(item.text);
    setDraftCategory(item.category);
    setDraftDate(item.eventDate || '');
    setDraftRecurrence(item.recurrence || 'none');
    setDraftPinned(Boolean(item.pinned));
    setShowEditor(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = normalizePermaMemoryText(draftText).slice(0, 180);
    if (cleanText.length < 4) return;

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(draftDate.trim()) ? draftDate.trim() : undefined;
    const nowIso = new Date().toISOString();

    if (editingId) {
      const nextItems = items.map((item) =>
        item.id === editingId
          ? {
              ...item,
              text: cleanText,
              category: draftCategory,
              eventDate: cleanDate,
              recurrence: draftDate ? draftRecurrence : 'none',
              pinned: draftPinned,
              updatedAt: nowIso,
            }
          : item
      );
      const savedKey = normalizePermaMemoryKey(cleanText, cleanDate);
      const nextDismissed = dismissedKeys.filter((k) => k !== savedKey);
      onUpdatePermaMemories(nextItems, nextDismissed);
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
          eventDate: cleanDate,
          recurrence: cleanDate ? draftRecurrence : 'none',
          pinned: draftPinned,
          source: 'manual',
        },
      ],
      { dismissedKeys: nextDismissed, defaultSource: 'manual' }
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

  return (
    <div className="p-3 sm:p-3.5 rounded-xl border app-border bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 space-y-3 text-sm min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookmarkCheck size={16} className="text-[#00a884] shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-primary truncate">
              {chat.name}&apos;s Passive Relationship Memory ({items.length}/28)
            </div>
            <p className="text-[11px] text-secondary leading-snug">
              Curated 1–2x/day strictly from Active Memory notes. Injected naturally &amp; searchable via @rem.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {activeDigestAvailable && (
            <button
              type="button"
              disabled={isCuratingFromActive}
              onClick={() => void handleCurateFromActive()}
              title="Extract habits, personal facts, dates & preferences strictly from Active Memory notes"
              className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 hover:border-[#00a884] text-[#00a884] text-xs font-semibold disabled:opacity-50 transition-colors"
            >
              {isCuratingFromActive ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              <span>{isCuratingFromActive ? 'Curating...' : 'Sync from Active'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (showEditor ? resetEditor() : openAddForm())}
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
          All ({items.length})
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

      {/* Add / Edit Form */}
      {showEditor && (
        <form
          onSubmit={handleSave}
          className="p-3 rounded-lg border app-border bg-white dark:bg-[#111b21] space-y-2.5 animate-in fade-in duration-150"
        >
          <div className="text-xs font-semibold text-primary">
            {editingId ? 'Edit Permanent Remembrance' : 'Add Permanent Fact, Date, or Promise'}
          </div>
          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={2}
            maxLength={180}
            required
            placeholder="e.g. User's birthday is May 14, or Promised to go stargazing together after finals"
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
                Event Date (Optional)
              </label>
              <input
                aria-label="Event date"
                type="date"
                value={draftDate}
                onChange={(e) => setDraftDate(e.target.value)}
                className="w-full min-h-[40px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 text-xs text-primary outline-none"
              />
            </div>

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
          </div>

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
                disabled={normalizePermaMemoryText(draftText).length < 4}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#00a884] hover:bg-[#008f6f] disabled:opacity-50 text-white text-xs font-semibold"
              >
                <Check size={14} />
                <span>{editingId ? 'Save Changes' : 'Save Forever'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* List */}
      {sortedFilteredItems.length === 0 ? (
        <p className="text-xs text-secondary italic py-2">
          {items.length === 0
            ? 'No permanent dates, promises, or core facts recorded yet. They can be captured automatically during conversations or saved with "Remember forever" on any chat message.'
            : 'No entries match this filter yet.'}
        </p>
      ) : (
        <div className="space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
          {sortedFilteredItems.map((item) => {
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
                      · {SOURCE_LABELS[item.source] || 'Saved'}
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
  );
};
