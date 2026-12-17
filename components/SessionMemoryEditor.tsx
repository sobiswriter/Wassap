import React, { useEffect, useState } from 'react';
import {
  Brain,
  MapPin,
  Users,
  Calendar,
  RotateCcw,
  Check,
  ShieldCheck,
  ArrowRight,
  X,
  FlaskConical,
  Loader2,
  Sparkles,
  Cpu,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import type {
  AppSettings,
  Chat,
  Message,
  PendingLocationTransition,
  SessionMemoryState,
  UserProfile,
} from '../types';
import { getAppDateKey } from '../utils/dates';
import {
  ACTIVE_SYNC_MIN_MESSAGES,
  appendTimelineStep,
  applyLocalSessionUpdate,
  createEmptySessionMemory,
  getChatSessionMemoryAnchorId,
  getPendingActiveDelta,
  getYesterdayMessagesForReview,
  mergeAiSessionMemoryResult,
  mergeYesterdayReviewResult,
  rolloverSessionMemory,
} from '../utils/sessionMemory';
import { runYesterdayMemoryReviewDetailed, syncSessionMemoryDetailed } from '../services/geminiService';
import { runManualActiveMemorySync } from '../services/memorySyncService';

interface SessionMemoryEditorProps {
  chat: Chat;
  todayDate?: string;
  globalEnabled?: boolean;
  settings?: AppSettings;
  userProfile?: UserProfile;
  onSaveSessionMemory: (chatId: string, memory: SessionMemoryState) => void;
  onResetSessionMemory: (chatId: string) => void;
  onCuratePassiveFromActive?: (memory: SessionMemoryState) => Promise<void> | void;
}

interface SessionMemoryTestReport {
  modeTested: 'local' | 'auto';
  ok: boolean;
  providerLabel: string;
  latencyMs: number;
  messageCountEvaluated: number;
  autoGateReason?: string;
  previewMemory?: SessionMemoryState;
  error?: string;
}

export const SessionMemoryEditor: React.FC<SessionMemoryEditorProps> = ({
  chat,
  todayDate = getAppDateKey(),
  globalEnabled = true,
  settings,
  userProfile,
  onSaveSessionMemory,
  onResetSessionMemory,
  onCuratePassiveFromActive,
}) => {
  const rolled = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;
  const activeGlobalMode = settings?.sessionMemoryMode || 'auto';
  const companionName = userProfile?.name && userProfile.name !== 'You' ? userProfile.name : 'User';
  const pendingDeltaCount = getPendingActiveDelta(chat.messages || [], rolled, todayDate).filter(m => !m.call).length;

  const [location, setLocation] = useState(rolled.currentLocation || '');
  const [company, setCompany] = useState(rolled.currentCompany || '');
  const [timelineText, setTimelineText] = useState((rolled.todayTimeline || []).join('\n'));
  const [activeMemoryDoc, setActiveMemoryDoc] = useState(rolled.activeMemoryDoc || '');
  const [yesterdaySummary, setYesterdaySummary] = useState(rolled.yesterdaySummary || '');
  const [pendingTransition, setPendingTransition] = useState<PendingLocationTransition | undefined>(rolled.pendingTransition);
  const [savedNotice, setSavedNotice] = useState(false);

  // Diagnostic mode tester state (non-destructive until user clicks Apply)
  const [showTester, setShowTester] = useState(false);
  const [samplePrompt, setSamplePrompt] = useState('');
  const [isTestingMode, setIsTestingMode] = useState<'local' | 'auto' | null>(null);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [manualSyncStatus, setManualSyncStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [isRunningYesterdayDigest, setIsRunningYesterdayDigest] = useState(false);
  const [yesterdayDigestStatus, setYesterdayDigestStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testReport, setTestReport] = useState<SessionMemoryTestReport | null>(null);

  useEffect(() => {
    setTestReport(null);
    setManualSyncStatus(null);
    setYesterdayDigestStatus(null);
  }, [chat.id]);

  useEffect(() => {
    const fresh = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;
    setLocation(fresh.currentLocation || '');
    setCompany(fresh.currentCompany || '');
    setTimelineText((fresh.todayTimeline || []).join('\n'));
    setActiveMemoryDoc(fresh.activeMemoryDoc || '');
    setYesterdaySummary(fresh.yesterdaySummary || '');
    setPendingTransition(fresh.pendingTransition);
    setSavedNotice(false);
  }, [chat.id, chat.sessionMemory, todayDate]);

  const handleSave = (overrides?: {
    location?: string;
    company?: string;
    timelineLines?: string[];
    activeMemoryDoc?: string;
    yesterdaySummary?: string;
    pending?: PendingLocationTransition | undefined;
  }) => {
    const base = chat.sessionMemory
      ? rolloverSessionMemory(chat.sessionMemory, todayDate).memory
      : createEmptySessionMemory(todayDate);

    const parsedTimeline = (overrides?.timelineLines ?? timelineText.split('\n'))
      .map(line => line.trim())
      .filter(Boolean)
      .slice(-12);

    const nextActiveDoc = (overrides?.activeMemoryDoc ?? activeMemoryDoc).trim();
    const nextYesterday = (overrides?.yesterdaySummary ?? yesterdaySummary).trim();
    const yesterdayWasChanged = nextYesterday !== (base.yesterdaySummary || '').trim();
    const anchorId = getChatSessionMemoryAnchorId(chat);
    const nowIso = new Date().toISOString();
    let derivedYesterdayDate = base.yesterdayDate;
    if (!derivedYesterdayDate && nextYesterday) {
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
      currentCompany: (overrides?.company ?? company).trim(),
      todayTimeline: parsedTimeline,
      activeMemoryDoc: nextActiveDoc || undefined,
      pendingTransition: overrides && 'pending' in overrides ? overrides.pending : pendingTransition,
      yesterdayDate: nextYesterday ? derivedYesterdayDate : undefined,
      yesterdaySummary: nextYesterday || undefined,
      yesterdayReviewDate: nextYesterday
        ? (yesterdayWasChanged ? derivedYesterdayDate : base.yesterdayReviewDate)
        : undefined,
      yesterdayReviewSource: nextYesterday
        ? (yesterdayWasChanged ? 'user' : base.yesterdayReviewSource)
        : undefined,
      lastProcessedMessageId: anchorId || base.lastProcessedMessageId,
      lastAiSyncedMessageId: anchorId || base.lastAiSyncedMessageId,
      messagesSinceAiSync: 0,
      lastSyncedAt: nowIso,
      userEditedAt: nowIso,
      userEditedAfterMessageId: anchorId,
      userCorrectionNote: 'User manually updated session scene/timeline/yesterday',
      updatedAt: nowIso,
    };

    onSaveSessionMemory(chat.id, updated);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  const buildTestMessages = (): Message[] => {
    const recent = (chat.messages || []).filter(m => !m.isDeleted).slice(-120);
    const trimmedSample = samplePrompt.trim();
    if (trimmedSample) {
      return [
        ...recent,
        {
          id: `test-sample-${Date.now()}`,
          sender: 'me',
          text: trimmedSample,
          timestamp: 'Test',
          date: todayDate,
        },
      ];
    }
    if (recent.length > 0) return recent;
    return [
      {
        id: 'test-default-1',
        sender: 'me',
        text: 'Heading to the cafe near college to grab coffee.',
        timestamp: '10:00',
        date: todayDate,
      },
      {
        id: 'test-default-2',
        sender: 'other',
        senderName: chat.name,
        text: 'Just walked into the cafe now, sitting next to you at the window table.',
        timestamp: '10:02',
        date: todayDate,
      },
    ];
  };

  const applyAutoFill = (nextMemory: SessionMemoryState) => {
    setLocation(nextMemory.currentLocation || '');
    setCompany(nextMemory.currentCompany || '');
    setTimelineText((nextMemory.todayTimeline || []).join('\n'));
    setActiveMemoryDoc(nextMemory.activeMemoryDoc || '');
    setPendingTransition(nextMemory.pendingTransition);
    if (nextMemory.yesterdaySummary) setYesterdaySummary(nextMemory.yesterdaySummary);
    onSaveSessionMemory(chat.id, nextMemory);
  };

  const handleManualActiveSync = async () => {
    if (isManualSyncing || isTestingMode !== null) return;
    setIsManualSyncing(true);
    setManualSyncStatus(null);
    try {
      const res = await runManualActiveMemorySync({
        chat,
        todayDate,
        settings,
        userProfile,
      });
      if (!res.ok || !res.memory) {
        setManualSyncStatus({ ok: false, text: res.error || res.notice });
        return;
      }
      applyAutoFill(res.memory);
      setManualSyncStatus({ ok: true, text: res.notice });
    } catch (err: any) {
      setManualSyncStatus({
        ok: false,
        text: err?.message || 'Active Memory manual update failed.',
      });
    } finally {
      setIsManualSyncing(false);
    }
  };

  const handleRunTest = async (modeToTest: 'local' | 'auto') => {
    setIsTestingMode(modeToTest);
    setTestReport(null);
    const messagesToEvaluate = buildTestMessages();
    const baseForTest = samplePrompt.trim() ? { ...rolled, lastProcessedMessageId: undefined, lastAiSyncedMessageId: undefined, userEditedAfterMessageId: undefined } : undefined;
    const t0 = performance.now();

    try {
      const localRes = applyLocalSessionUpdate(baseForTest, messagesToEvaluate, todayDate, {
        mode: modeToTest,
        companionName,
        personaName: chat.name,
      });

      if (modeToTest === 'local') {
        const latencyMs = Math.max(1, Math.round(performance.now() - t0));
        applyAutoFill(localRes.memory);
        setTestReport({
          modeTested: 'local',
          ok: true,
          providerLabel: 'In-House Local Rules Engine (0 AI tokens) — fields filled & saved',
          latencyMs,
          messageCountEvaluated: messagesToEvaluate.length,
          previewMemory: localRes.memory,
        });
        return;
      }

      const gateSummary = localRes.shouldArmCooldown
        ? `Cooldown gate ready (${localRes.pendingActiveDelta.length}/${ACTIVE_SYNC_MIN_MESSAGES}+ msgs since checkpoint)`
        : `Queued (${localRes.pendingActiveDelta.length}/${ACTIVE_SYNC_MIN_MESSAGES} msgs toward 2m rest sync) — manual test run`;

      const aiRes = await syncSessionMemoryDetailed({
        persona: {
          name: chat.name,
          role: chat.role,
          language: chat.language,
          speechStyle: chat.speechStyle,
          about: chat.about,
        },
        memory: localRes.memory,
        deltaMessages: messagesToEvaluate.slice(-40).map(m => ({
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

      if (!aiRes.ok || !aiRes.text) {
        setTestReport({
          modeTested: 'auto',
          ok: false,
          providerLabel: `${aiRes.provider === 'studio' ? 'Gemini AI Studio' : 'Built-in Vertex AI'} (gemini-3.8-flash)`,
          latencyMs: aiRes.latencyMs,
          messageCountEvaluated: messagesToEvaluate.length,
          autoGateReason: gateSummary,
          previewMemory: localRes.memory,
          error: aiRes.error || 'Smart Auto AI call failed.',
        });
        return;
      }

      const merged = mergeAiSessionMemoryResult(
        localRes.memory,
        aiRes.text,
        messagesToEvaluate[messagesToEvaluate.length - 1]?.id
      );

      applyAutoFill(merged);
      setTestReport({
        modeTested: 'auto',
        ok: true,
        providerLabel: `${aiRes.provider === 'studio' ? 'Gemini AI Studio' : 'Built-in Vertex AI'} (gemini-3.8-flash) — Active Memory & Scene saved`,
        latencyMs: aiRes.latencyMs,
        messageCountEvaluated: Math.min(40, messagesToEvaluate.length),
        autoGateReason: gateSummary,
        previewMemory: merged,
      });
    } finally {
      setIsTestingMode(null);
    }
  };

  const derivedYesterdayDate = (() => {
    if (rolled.yesterdayDate) return rolled.yesterdayDate;
    const d = new Date(`${todayDate}T00:00:00`);
    if (Number.isNaN(d.getTime())) return undefined;
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const yesterdayReviewMessages = derivedYesterdayDate
    ? getYesterdayMessagesForReview(chat.messages || [], derivedYesterdayDate)
    : [];

  const handleRunYesterdayDigest = async () => {
    if (!derivedYesterdayDate || (yesterdayReviewMessages.length === 0 && !rolled.yesterdayActiveDoc)) return;
    setIsRunningYesterdayDigest(true);
    setYesterdayDigestStatus(null);
    try {
      const res = await runYesterdayMemoryReviewDetailed({
        persona: {
          name: chat.name,
          role: chat.role,
          language: chat.language,
          speechStyle: chat.speechStyle,
          about: chat.about,
        },
        yesterdayDate: derivedYesterdayDate,
        todayDate,
        yesterdayMessages: yesterdayReviewMessages.slice(-40).map(m => ({
          sender: m.sender,
          senderName: m.senderName,
          text: m.text,
          timestamp: m.timestamp,
          isEvent: m.isEvent,
          eventTitle: m.eventTitle,
        })),
        rolledOverFrom: {
          date: derivedYesterdayDate,
          timeline: [],
          location: rolled.currentLocation,
          company: rolled.currentCompany,
          activeMemoryDoc: rolled.yesterdayActiveDoc,
        },
        userProfile,
        settings,
      });
      if (!res.ok || !res.text) {
        setYesterdayDigestStatus({
          ok: false,
          text: res.error || 'Yesterday AI digest failed.',
        });
        return;
      }
      const reviewed = mergeYesterdayReviewResult(
        rolled,
        res.text,
        derivedYesterdayDate,
        'ai-hydrogen'
      );
      if (reviewed.yesterdaySummary) setYesterdaySummary(reviewed.yesterdaySummary);
      if (reviewed.currentLocation && !location) setLocation(reviewed.currentLocation);
      if (reviewed.currentCompany && !company) setCompany(reviewed.currentCompany);
      onSaveSessionMemory(chat.id, reviewed);

      if (onCuratePassiveFromActive) {
        await onCuratePassiveFromActive(reviewed);
      }
      setYesterdayDigestStatus({
        ok: true,
        text: `Froze Yesterday (${derivedYesterdayDate}) via gemini-4-hydrogen & synced Passive Memory.`,
      });
    } catch (err: any) {
      setYesterdayDigestStatus({
        ok: false,
        text: err?.message || 'Yesterday AI digest failed.',
      });
    } finally {
      setIsRunningYesterdayDigest(false);
    }
  };

  const handleApplyTestResult = () => {
    if (!testReport?.previewMemory) return;
    const p = testReport.previewMemory;
    setLocation(p.currentLocation || '');
    setCompany(p.currentCompany || '');
    setTimelineText((p.todayTimeline || []).join('\n'));
    setActiveMemoryDoc(p.activeMemoryDoc || '');
    setPendingTransition(p.pendingTransition);
    if (p.yesterdaySummary) setYesterdaySummary(p.yesterdaySummary);
    handleSave({
      location: p.currentLocation || '',
      company: p.currentCompany || '',
      timelineLines: p.todayTimeline || [],
      activeMemoryDoc: p.activeMemoryDoc || activeMemoryDoc,
      yesterdaySummary: p.yesterdaySummary || yesterdaySummary,
      pending: p.pendingTransition,
    });
    setTestReport(null);
  };

  const formatLastSyncTime = (iso?: string) => {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const lastSyncTimeStr = formatLastSyncTime(rolled.lastSyncedAt);

  return (
    <div className="p-3.5 rounded-xl border app-border bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Brain size={16} className={globalEnabled ? 'text-[#00a884] shrink-0' : 'text-secondary shrink-0'} />
          <span className="font-semibold text-primary truncate">
            {chat.name}&apos;s Active Memory (2-Day)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {rolled.userEditedAt && (
            <span
              title={`User-verified at ${rolled.userEditedAt}`}
              className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#00a884]/15 text-[#00a884] shrink-0"
            >
              <ShieldCheck size={11} />
              User Locked
            </span>
          )}
          <button
            type="button"
            disabled={isManualSyncing || isTestingMode !== null}
            onClick={() => void handleManualActiveSync()}
            title="Manually update Active Memory (Scene, Events & Notes) right now"
            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 hover:border-[#00a884] text-[#00a884] text-xs font-semibold disabled:opacity-50 transition-colors"
          >
            {isManualSyncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{isManualSyncing ? 'Updating...' : 'Update Active'}</span>
          </button>
        </div>
      </div>

      {/* Live engine status strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-secondary">
        <span className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/5 text-primary">
          {activeGlobalMode === 'local' ? <Cpu size={11} className="text-[#00a884]" /> : <Sparkles size={11} className="text-[#00a884]" />}
          Mode: {activeGlobalMode === 'local' ? 'In-House Local (0 AI Cost)' : 'Smart Auto (Local + Micro-AI)'}
        </span>
        <span>
          {activeGlobalMode === 'auto'
            ? `Queue: ${pendingDeltaCount}/${ACTIVE_SYNC_MIN_MESSAGES} msgs (2m quiet sync)`
            : lastSyncTimeStr
              ? `Synced ${lastSyncTimeStr} (In-House Local)`
              : 'Zero-cost local tracking'}
        </span>
      </div>

      {manualSyncStatus && (
        <p className={`text-[11px] leading-snug ${manualSyncStatus.ok ? 'text-[#00a884]' : 'text-red-500'}`}>
          {manualSyncStatus.text}
        </p>
      )}

      {!globalEnabled && (
        <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
          Active Memory (2-Day) is currently turned off in Global Settings. Turn it on in Settings to inject this context into replies.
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
          Structured Active Note (memory.md — feeds Yesterday &amp; Passive)
        </label>
        <textarea
          value={activeMemoryDoc}
          onChange={(e) => setActiveMemoryDoc(e.target.value)}
          rows={3}
          placeholder={'Scene: Cafe | With you\nEvents: Discussed project notes & upcoming plans\nNoted Clues: Prefers iced Americano; math test Friday'}
          className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-y font-mono text-[11px]"
        />
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
              Yesterday Recap{rolled.yesterdayDate ? ` (${rolled.yesterdayDate})` : ''}
            </label>
            {rolled.yesterdayReviewSource === 'ai-hydrogen' && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#00a884]/15 text-[#00a884]">
                Frozen (Hydrogen)
              </span>
            )}
            {rolled.yesterdayReviewSource === 'user' && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-600 dark:text-sky-400">
                Frozen (User Edited)
              </span>
            )}
          </div>
          {(yesterdayReviewMessages.length > 0 || Boolean(rolled.yesterdayActiveDoc)) && (
            <button
              type="button"
              disabled={isRunningYesterdayDigest}
              onClick={() => void handleRunYesterdayDigest()}
              className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 hover:border-[#00a884] text-[11px] font-semibold text-[#00a884] disabled:opacity-50 transition-colors"
            >
              {isRunningYesterdayDigest ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              <span>{isRunningYesterdayDigest ? 'Reviewing...' : 'Run Yesterday Digest'}</span>
            </button>
          )}
        </div>
        <textarea
          value={yesterdaySummary}
          onChange={(e) => setYesterdaySummary(e.target.value)}
          rows={2}
          placeholder="Automatic end-of-day summary appears here after a day rolls over (or enter manually)."
          className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-none"
        />
        {yesterdayDigestStatus && (
          <p className={`text-[11px] mt-1 ${yesterdayDigestStatus.ok ? 'text-[#00a884]' : 'text-red-500'}`}>
            {yesterdayDigestStatus.text}
          </p>
        )}
        {rolled.yesterdayPendingPlans && rolled.yesterdayPendingPlans.length > 0 && (
          <div className="mt-2 p-2 rounded-lg bg-white/70 dark:bg-[#111b21]/70 border app-border space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
              Carried-Over Plans / Reminders for Today
            </div>
            <ul className="text-[11px] text-primary space-y-0.5 list-disc list-inside">
              {rolled.yesterdayPendingPlans.map((plan, idx) => (
                <li key={idx} className="break-words">{plan}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <p className="text-[11px] text-secondary leading-snug">
        Updates prioritize your messages first, then the persona&apos;s reply, then history. Manual corrections act as ground truth for future updates.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            setTestReport(null);
            onResetSessionMemory(chat.id);
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-red-500 hover:bg-red-500/10 transition-colors"
        >
          <RotateCcw size={13} /> Reset Memory
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTester(prev => !prev)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            <FlaskConical size={13} className="text-[#00a884]" /> {showTester ? 'Hide Tester' : 'Test Modes'}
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

      {/* Mode Diagnostic & Live Verification Drawer */}
      {showTester && (
        <div className="p-3 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 space-y-2.5 animate-in fade-in duration-150">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-primary flex items-center gap-1.5">
              <FlaskConical size={13} className="text-[#00a884]" />
              Test Smart Auto &amp; In-House Local
            </span>
            <span className="text-[10px] text-secondary">
              Uses {(chat.messages || []).filter(m => !m.isDeleted).length > 0 ? 'recent chat messages' : 'sample scene'}
            </span>
          </div>

          <input
            type="text"
            aria-label="Custom test message"
            value={samplePrompt}
            onChange={(e) => setSamplePrompt(e.target.value)}
            placeholder="Optional test prompt (e.g. Just arrived at the library with you)"
            className="w-full bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-xs text-primary outline-none"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isTestingMode !== null}
              onClick={() => void handleRunTest('local')}
              className="py-1.5 px-2.5 rounded-lg border border-[#00a884] text-[#00a884] hover:bg-[#00a884]/10 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {isTestingMode === 'local' ? <Loader2 size={13} className="animate-spin" /> : <Cpu size={13} />}
              Test In-House Local
            </button>

            <button
              type="button"
              disabled={isTestingMode !== null}
              onClick={() => void handleRunTest('auto')}
              className="py-1.5 px-2.5 rounded-lg bg-[#00a884] hover:bg-[#008f6f] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {isTestingMode === 'auto' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              Test Smart Auto (AI)
            </button>
          </div>

          {testReport && (
            <div className={`p-2.5 rounded-lg border text-xs space-y-1.5 ${
              testReport.ok
                ? 'bg-[#00a884]/10 border-[#00a884]/30'
                : 'bg-red-500/10 border-red-500/30'
            }`}>
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span className={testReport.ok ? 'text-[#00a884]' : 'text-red-500'}>
                  {testReport.ok
                    ? `PASS · ${testReport.modeTested === 'local' ? 'In-House Local' : 'Smart Auto (AI)'}`
                    : `FAILED · ${testReport.modeTested === 'local' ? 'In-House Local' : 'Smart Auto (AI)'}`}
                </span>
                <span className="text-[11px] text-secondary">{testReport.latencyMs}ms · {testReport.messageCountEvaluated} msgs</span>
              </div>

              <p className="text-[11px] text-secondary">{testReport.providerLabel}</p>
              {testReport.autoGateReason && (
                <p className="text-[11px] text-secondary">{testReport.autoGateReason}</p>
              )}

              {testReport.error && (
                <p className="text-[11px] text-red-500 flex items-start gap-1">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{testReport.error}</span>
                </p>
              )}

              {testReport.previewMemory && (
                <div className="p-2 rounded bg-white/80 dark:bg-[#111b21]/80 border app-border text-[11px] space-y-1 text-primary">
                  <div><strong>Location:</strong> {testReport.previewMemory.currentLocation || 'Not specified'}</div>
                  {testReport.previewMemory.pendingTransition && (
                    <div><strong>Pending Move:</strong> {testReport.previewMemory.pendingTransition.destination} (turn {testReport.previewMemory.pendingTransition.turnsObserved}/3)</div>
                  )}
                  <div><strong>Company:</strong> {testReport.previewMemory.currentCompany || 'Not specified'}</div>
                  <div>
                    <strong>Timeline:</strong>{' '}
                    {testReport.previewMemory.todayTimeline.length > 0
                      ? testReport.previewMemory.todayTimeline.join(' -> ')
                      : '(None extracted)'}
                  </div>
                </div>
              )}

              {testReport.ok && testReport.previewMemory && (
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleApplyTestResult}
                    className="px-2.5 py-1 rounded bg-[#00a884] hover:bg-[#008f6f] text-white text-[11px] font-semibold"
                  >
                    Apply Result to Memory
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
