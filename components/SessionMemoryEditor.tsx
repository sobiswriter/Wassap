import React, { useEffect, useState } from 'react';
import { Brain, MapPin, Users, Calendar, RotateCcw, Check, ShieldCheck, ArrowRight, X } from 'lucide-react';
import type { Chat, PendingLocationTransition, SessionMemoryState } from '../types';
import { getAppDateKey } from '../utils/dates';
import { appendTimelineStep, createEmptySessionMemory, getChatSessionMemoryAnchorId, rolloverSessionMemory } from '../utils/sessionMemory';

interface SessionMemoryEditorProps {
  chat: Chat;
  todayDate?: string;
  globalEnabled?: boolean;
  onSaveSessionMemory: (chatId: string, memory: SessionMemoryState) => void;
  onResetSessionMemory: (chatId: string) => void;
}

export const SessionMemoryEditor: React.FC<SessionMemoryEditorProps> = ({
  chat,
  todayDate = getAppDateKey(),
  globalEnabled = true,
  onSaveSessionMemory,
  onResetSessionMemory,
}) => {
  const rolled = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;

  const [location, setLocation] = useState(rolled.currentLocation || '');
  const [company, setCompany] = useState(rolled.currentCompany || '');
  const [timelineText, setTimelineText] = useState((rolled.todayTimeline || []).join('\n'));
  const [yesterdaySummary, setYesterdaySummary] = useState(rolled.yesterdaySummary || '');
  const [pendingTransition, setPendingTransition] = useState<PendingLocationTransition | undefined>(rolled.pendingTransition);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const fresh = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;
    setLocation(fresh.currentLocation || '');
    setCompany(fresh.currentCompany || '');
    setTimelineText((fresh.todayTimeline || []).join('\n'));
    setYesterdaySummary(fresh.yesterdaySummary || '');
    setPendingTransition(fresh.pendingTransition);
    setSavedNotice(false);
  }, [chat.id, chat.sessionMemory, todayDate]);

  const handleSave = (overrides?: {
    location?: string;
    timelineLines?: string[];
    pending?: PendingLocationTransition | undefined;
  }) => {
    const base = chat.sessionMemory
      ? rolloverSessionMemory(chat.sessionMemory, todayDate).memory
      : createEmptySessionMemory(todayDate);

    const parsedTimeline = (overrides?.timelineLines ?? timelineText.split('\n'))
      .map(line => line.trim())
      .filter(Boolean)
      .slice(-12);

    const anchorId = getChatSessionMemoryAnchorId(chat);
    const nowIso = new Date().toISOString();
    let derivedYesterdayDate = base.yesterdayDate;
    if (!derivedYesterdayDate && yesterdaySummary.trim()) {
      const d = new Date(`${todayDate}T00:00:00`);
      if (!Number.isNaN(d.getTime())) {
        d.setDate(d.getDate() - 1);
        derivedYesterdayDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    }

    const updated: SessionMemoryState = {
      ...base,
      todayDate,
      currentLocation: (overrides?.location ?? location).trim(),
      currentCompany: company.trim(),
      todayTimeline: parsedTimeline,
      pendingTransition: overrides && 'pending' in overrides ? overrides.pending : pendingTransition,
      yesterdayDate: yesterdaySummary.trim() ? derivedYesterdayDate : undefined,
      yesterdaySummary: yesterdaySummary.trim() || undefined,
      lastProcessedMessageId: anchorId || base.lastProcessedMessageId,
      messagesSinceAiSync: 0,
      userEditedAt: nowIso,
      userEditedAfterMessageId: anchorId,
      userCorrectionNote: 'User manually updated session scene/timeline',
      updatedAt: nowIso,
    };

    onSaveSessionMemory(chat.id, updated);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  return (
    <div className="p-3.5 rounded-xl border app-border bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Brain size={16} className={globalEnabled ? 'text-[#00a884] shrink-0' : 'text-secondary shrink-0'} />
          <span className="font-semibold text-primary truncate">
            {chat.name}&apos;s 2-Day Scene &amp; Memory
          </span>
        </div>
        {rolled.userEditedAt && (
          <span
            title={`User-verified at ${rolled.userEditedAt}`}
            className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#00a884]/15 text-[#00a884] shrink-0"
          >
            <ShieldCheck size={11} />
            User Locked
          </span>
        )}
      </div>

      {!globalEnabled && (
        <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
          Session Working Memory is currently turned off in Global Settings. Turn it on in Settings to inject this context into replies.
        </p>
      )}

      {pendingTransition && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs">
          <div className="flex items-center gap-1.5 text-primary min-w-0">
            <ArrowRight size={13} className="text-amber-500 shrink-0" />
            <span className="truncate">
              Pending move: <strong>{pendingTransition.destination}</strong> (turn {pendingTransition.turnsObserved}/3)
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextLoc = pendingTransition.destination;
                const nextSteps = appendTimelineStep(
                  timelineText.split('\n').map(s => s.trim()).filter(Boolean),
                  `Moved to ${nextLoc}`
                );
                setLocation(nextLoc);
                setTimelineText(nextSteps.join('\n'));
                setPendingTransition(undefined);
                handleSave({ location: nextLoc, timelineLines: nextSteps, pending: undefined });
              }}
              className="px-2 py-0.5 rounded bg-[#00a884] text-white font-semibold hover:bg-[#008f6f]"
            >
              Confirm arrival
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingTransition(undefined);
                handleSave({ pending: undefined });
              }}
              className="p-1 text-secondary hover:text-primary"
              title="Cancel pending move"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
            <MapPin size={12} /> Current Location
          </label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Cafe near college, My apartment"
            maxLength={80}
            className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none"
          />
        </div>
        <div>
          <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
            <Users size={12} /> Current Company
          </label>
          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="e.g. With you (in person), Alone"
            maxLength={80}
            className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none"
          />
        </div>
      </div>

      <div>
        <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
          <Calendar size={12} /> Today ({todayDate}) — One event step per line
        </label>
        <textarea
          value={timelineText}
          onChange={(e) => setTimelineText(e.target.value)}
          rows={3}
          placeholder={'Texted about breakfast\nWent to college\nAt cafe sitting together'}
          className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-y"
        />
      </div>

      <div>
        <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary block mb-1">
          Yesterday Recap{rolled.yesterdayDate ? ` (${rolled.yesterdayDate})` : ''}
        </label>
        <textarea
          value={yesterdaySummary}
          onChange={(e) => setYesterdaySummary(e.target.value)}
          rows={2}
          placeholder="Automatic end-of-day summary appears here after a day rolls over (or enter manually)."
          className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-none"
        />
      </div>

      <p className="text-[11px] text-secondary leading-snug">
        Updates prioritize your messages first, then the persona&apos;s reply, then history. Manual corrections act as ground truth for future updates.
      </p>

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => onResetSessionMemory(chat.id)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-red-500 hover:bg-red-500/10 transition-colors"
        >
          <RotateCcw size={13} /> Reset Memory
        </button>

        <button
          type="button"
          onClick={() => handleSave()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#00a884] hover:bg-[#008f6f] text-white transition-colors"
        >
          <Check size={14} /> {savedNotice ? 'Saved!' : 'Save Correction'}
        </button>
      </div>
    </div>
  );
};
