import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  AlertCircle,
  RefreshCw,
  Edit3,
  Eye,
  Compass,
  Tag,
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
  ACTIVE_MAX_EVENT_TILES,
  ACTIVE_SYNC_MIN_MESSAGES,
  appendTimelineStep,
  applyLocalSessionUpdate,
  createEmptySessionMemory,
  formatStructuredMemoryDoc,
  getChatSessionMemoryAnchorId,
  getPendingActiveDelta,
  getYesterdayMessagesForReview,
  mergeAiSessionMemoryResult,
  mergeYesterdayReviewResult,
  parseStructuredMemoryDoc,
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
  onSyncStateChange?: (chatId: string, syncing: boolean) => void;
}

interface SessionMemoryTestReport {
  ok: boolean;
  providerLabel: string;
  latencyMs: number;
  messageCountEvaluated: number;
  autoGateReason: string;
  previewMemory?: SessionMemoryState;
  error?: string;
}

const NOTED_TAG_STYLES: Record<string, string> = {
  preference: 'bg-purple-500/15 text-purple-600 dark:text-purple-300',
  habit: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  fact: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  date: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  promise: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  milestone: 'bg-pink-500/15 text-pink-600 dark:text-pink-300',
};

function splitTagPrefix(entry: string): { tag?: string; body: string } {
  const m = entry.match(/^\[([A-Za-z]+)\]\s*(.+)$/);
  if (!m) return { body: entry };
  return { tag: m[1], body: m[2].trim() };
}

function linesToArray(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean);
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
  onSyncStateChange,
}) => {
  const rolled = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;
  const parsedRolled = useMemo(() => parseStructuredMemoryDoc(rolled.activeMemoryDoc), [rolled.activeMemoryDoc]);
  const parsedYesterday = useMemo(
    () => parseStructuredMemoryDoc(rolled.yesterdayActiveDoc),
    [rolled.yesterdayActiveDoc]
  );

  const companionName = userProfile?.name && userProfile.name !== 'You' ? userProfile.name : 'User';
  const pendingDeltaCount = getPendingActiveDelta(chat.messages || [], rolled, todayDate).filter(
    (m) => !m.call
  ).length;

  const [location, setLocation] = useState(rolled.currentLocation || parsedRolled.location || '');
  const [company, setCompany] = useState(rolled.currentCompany || parsedRolled.company || '');
  const [vibe, setVibe] = useState(parsedRolled.vibe || '');
  const [timelineText, setTimelineText] = useState(
    (rolled.todayTimeline.length > 0 ? rolled.todayTimeline : parsedRolled.events).join('\n')
  );
  const [plansText, setPlansText] = useState(parsedRolled.plans.join('\n'));
  const [notedInfoText, setNotedInfoText] = useState(parsedRolled.notedInfo.join('\n'));
  const [yesterdaySummary, setYesterdaySummary] = useState(rolled.yesterdaySummary || '');
  const [pendingTransition, setPendingTransition] = useState<PendingLocationTransition | undefined>(
    rolled.pendingTransition
  );
  const [viewMode, setViewMode] = useState<'structured' | 'edit'>('structured');
  const [savedNotice, setSavedNotice] = useState(false);
  const [newTileText, setNewTileText] = useState('');
  const isDirtyRef = useRef(false);
  const lastChatIdRef = useRef(chat.id);
  const savedNoticeTimerRef = useRef<number | null>(null);
  const markDirty = () => { isDirtyRef.current = true; };

  // Foreground manual run & AI sync tester state
  const [showTester, setShowTester] = useState(false);
  const [samplePrompt, setSamplePrompt] = useState('');
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [manualSyncStatus, setManualSyncStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [isRunningYesterdayDigest, setIsRunningYesterdayDigest] = useState(false);
  const [yesterdayDigestStatus, setYesterdayDigestStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testReport, setTestReport] = useState<SessionMemoryTestReport | null>(null);

  useEffect(() => {
    setTestReport(null);
    setManualSyncStatus(null);
    setYesterdayDigestStatus(null);
    setNewTileText('');
    isDirtyRef.current = false;
    setSavedNotice(false);
    if (savedNoticeTimerRef.current !== null) {
      window.clearTimeout(savedNoticeTimerRef.current);
      savedNoticeTimerRef.current = null;
    }
  }, [chat.id]);

  useEffect(() => () => {
    if (savedNoticeTimerRef.current !== null) {
      window.clearTimeout(savedNoticeTimerRef.current);
      savedNoticeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const chatSwitched = lastChatIdRef.current !== chat.id;
    lastChatIdRef.current = chat.id;
    if (!chatSwitched && isDirtyRef.current) return;
    const fresh = rolloverSessionMemory(chat.sessionMemory, todayDate).memory;
    const parsedFresh = parseStructuredMemoryDoc(fresh.activeMemoryDoc);
    setLocation(fresh.currentLocation || parsedFresh.location || '');
    setCompany(fresh.currentCompany || parsedFresh.company || '');
    setVibe(parsedFresh.vibe || '');
    setTimelineText((fresh.todayTimeline.length > 0 ? fresh.todayTimeline : parsedFresh.events).join('\n'));
    setPlansText(parsedFresh.plans.join('\n'));
    setNotedInfoText(parsedFresh.notedInfo.join('\n'));
    setYesterdaySummary(fresh.yesterdaySummary || '');
    setPendingTransition(fresh.pendingTransition);
    if (chatSwitched) setSavedNotice(false);
  }, [chat.id, chat.sessionMemory, todayDate]);

  const draftStructuredDoc = useMemo(
    () =>
      formatStructuredMemoryDoc({
        location,
        company,
        vibe,
        events: linesToArray(timelineText),
        plans: linesToArray(plansText),
        notedInfo: linesToArray(notedInfoText),
      }),
    [location, company, vibe, timelineText, plansText, notedInfoText]
  );

  const syncDraftFromMemory = (nextMemory: SessionMemoryState) => {
    isDirtyRef.current = false;
    const parsed = parseStructuredMemoryDoc(nextMemory.activeMemoryDoc);
    setLocation(nextMemory.currentLocation || parsed.location || '');
    setCompany(nextMemory.currentCompany || parsed.company || '');
    setVibe(parsed.vibe || '');
    setTimelineText((nextMemory.todayTimeline.length > 0 ? nextMemory.todayTimeline : parsed.events).join('\n'));
    setPlansText(parsed.plans.join('\n'));
    setNotedInfoText(parsed.notedInfo.join('\n'));
    if (nextMemory.yesterdaySummary) setYesterdaySummary(nextMemory.yesterdaySummary);
    setPendingTransition(nextMemory.pendingTransition);
  };

  const applyAutoFill = (nextMemory: SessionMemoryState) => {
    syncDraftFromMemory(nextMemory);
    onSaveSessionMemory(chat.id, nextMemory);
  };

  const handleSave = (overrides?: {
    location?: string;
    company?: string;
    vibe?: string;
    timelineLines?: string[];
    plansLines?: string[];
    notedLines?: string[];
    activeMemoryDoc?: string;
    yesterdaySummary?: string;
    pending?: PendingLocationTransition | undefined;
  }) => {
    const base = chat.sessionMemory
      ? rolloverSessionMemory(chat.sessionMemory, todayDate).memory
      : createEmptySessionMemory(todayDate);

    const nextLoc = (overrides?.location ?? location).trim();
    const nextComp = (overrides?.company ?? company).trim();
    const nextVibe = (overrides?.vibe ?? vibe).trim();
    const parsedTimeline = (overrides?.timelineLines ?? linesToArray(timelineText)).slice(-ACTIVE_MAX_EVENT_TILES);
    const parsedPlans = (overrides?.plansLines ?? linesToArray(plansText)).slice(0, 10);
    const parsedNoted = (overrides?.notedLines ?? linesToArray(notedInfoText)).slice(0, 14);

    const nextActiveDoc = (
      overrides?.activeMemoryDoc ??
      formatStructuredMemoryDoc({
        location: nextLoc,
        company: nextComp,
        vibe: nextVibe,
        events: parsedTimeline,
        plans: parsedPlans,
        notedInfo: parsedNoted,
      })
    ).trim();

    const nextYesterday = (overrides?.yesterdaySummary ?? yesterdaySummary).trim();
    const yesterdayWasChanged = nextYesterday !== (base.yesterdaySummary || '').trim();
    const anchorId = getChatSessionMemoryAnchorId(chat);
    const nowIso = new Date().toISOString();
    let derivedYesterdayDate = base.yesterdayDate;
    if (!derivedYesterdayDate && nextYesterday) {
      const d = new Date(`${todayDate}T00:00:00`);
      if (!Number.isNaN(d.getTime())) {
        d.setDate(d.getDate() - 2);
        derivedYesterdayDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    }

    const updated: SessionMemoryState = {
      ...base,
      todayDate,
      currentLocation: nextLoc,
      currentCompany: nextComp,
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
      userCorrectionNote: 'User manually updated Active Memory scene/sections',
      updatedAt: nowIso,
    };

    isDirtyRef.current = false;
    setLocation(nextLoc);
    setCompany(nextComp);
    setVibe(nextVibe);
    setTimelineText(parsedTimeline.join('\n'));
    setPlansText(parsedPlans.join('\n'));
    setNotedInfoText(parsedNoted.join('\n'));
    setYesterdaySummary(nextYesterday);
    onSaveSessionMemory(chat.id, updated);
    setSavedNotice(true);
    if (savedNoticeTimerRef.current !== null) window.clearTimeout(savedNoticeTimerRef.current);
    savedNoticeTimerRef.current = window.setTimeout(() => {
      savedNoticeTimerRef.current = null;
      setSavedNotice(false);
    }, 2200);
  };

  const handleManualActiveSync = async () => {
    if (isManualSyncing || isTestingAi) return;
    setIsManualSyncing(true);
    onSyncStateChange?.(chat.id, true);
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
      onSyncStateChange?.(chat.id, false);
      setIsManualSyncing(false);
    }
  };

  const buildTestMessages = (): Message[] => {
    const recent = (chat.messages || []).filter((m) => !m.isDeleted && !m.call).slice(-120);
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
        text: 'Heading to the cafe near college to grab an iced Americano.',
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

  const handleRunAiTest = async () => {
    setIsTestingAi(true);
    setTestReport(null);
    const messagesToEvaluate = buildTestMessages();
    const baseForTest = samplePrompt.trim()
      ? {
          ...rolled,
          lastProcessedMessageId: undefined,
          lastAiSyncedMessageId: undefined,
          userEditedAfterMessageId: undefined,
        }
      : rolled;

    try {
      const prepRes = applyLocalSessionUpdate(baseForTest, messagesToEvaluate, todayDate, {
        mode: 'auto',
        companionName,
        personaName: chat.name,
      });

      const gateSummary = prepRes.shouldArmCooldown
        ? `Cooldown gate ready (${prepRes.pendingActiveDelta.length}/${ACTIVE_SYNC_MIN_MESSAGES}+ msgs since checkpoint)`
        : `Queue: ${prepRes.pendingActiveDelta.length}/${ACTIVE_SYNC_MIN_MESSAGES} msgs toward 3m quiet sync — manual AI test`;

      const aiRes = await syncSessionMemoryDetailed({
        persona: {
          name: chat.name,
          role: chat.role,
          language: chat.language,
          speechStyle: chat.speechStyle,
          about: chat.about,
        },
        memory: prepRes.memory,
        deltaMessages: messagesToEvaluate.slice(-40).map((m) => ({
          sender: m.sender,
          senderName: m.senderName,
          text: m.text,
          timestamp: m.timestamp,
          isEvent: m.isEvent,
          eventTitle: m.eventTitle,
        })),
        rolledOverFrom: prepRes.rolledOverFrom,
        userProfile,
        settings,
      });

      const providerBase = `${aiRes.provider === 'studio' ? 'Gemini AI Studio' : 'Built-in Vertex AI'} (gemini-3.8-flash)`;

      if (!aiRes.ok || !aiRes.text) {
        setTestReport({
          ok: false,
          providerLabel: providerBase,
          latencyMs: aiRes.latencyMs,
          messageCountEvaluated: Math.min(40, messagesToEvaluate.length),
          autoGateReason: gateSummary,
          error: aiRes.error || 'Active AI sync call failed.',
        });
        return;
      }

      const merged = mergeAiSessionMemoryResult(
        prepRes.memory,
        aiRes.text,
        messagesToEvaluate[messagesToEvaluate.length - 1]?.id
      );

      applyAutoFill(merged);
      setTestReport({
        ok: true,
        providerLabel: `${providerBase} — Structured memory.md saved`,
        latencyMs: aiRes.latencyMs,
        messageCountEvaluated: Math.min(40, messagesToEvaluate.length),
        autoGateReason: gateSummary,
        previewMemory: merged,
      });
    } finally {
      setIsTestingAi(false);
    }
  };

  const derivedYesterdayDate = (() => {
    if (rolled.yesterdayDate) return rolled.yesterdayDate;
    const d = new Date(`${todayDate}T00:00:00`);
    if (Number.isNaN(d.getTime())) return undefined;
    d.setDate(d.getDate() - 2);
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
        yesterdayMessages: yesterdayReviewMessages.slice(-40).map((m) => ({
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
        text: `Froze Day-Before Recap (${derivedYesterdayDate}) via gemini-4-hydrogen & synced Passive Memory.`,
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
    const parsedPreview = parseStructuredMemoryDoc(p.activeMemoryDoc);
    handleSave({
      location: p.currentLocation || parsedPreview.location || '',
      company: p.currentCompany || parsedPreview.company || '',
      vibe: parsedPreview.vibe || '',
      timelineLines: p.todayTimeline.length > 0 ? p.todayTimeline : parsedPreview.events,
      plansLines: parsedPreview.plans,
      notedLines: parsedPreview.notedInfo,
      activeMemoryDoc: p.activeMemoryDoc || draftStructuredDoc,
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
  const currentEventsList = linesToArray(timelineText);
  const currentPlansList = linesToArray(plansText);
  const currentNotedList = linesToArray(notedInfoText);
  const hasAnyStructuredContent =
    currentEventsList.length > 0 ||
    currentPlansList.length > 0 ||
    currentNotedList.length > 0 ||
    Boolean(vibe.trim());

  return (
    <div className="p-3 sm:p-3.5 rounded-xl border app-border bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 space-y-3 text-sm min-w-0">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Brain size={16} className={globalEnabled ? 'text-[#00a884] shrink-0' : 'text-secondary shrink-0'} />
          <span className="font-semibold text-primary leading-snug break-words">
            {chat.name}&apos;s Active Memory (3-Day)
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
            disabled={isManualSyncing || isTestingAi}
            onClick={() => void handleManualActiveSync()}
            title="Manually run AI Active Memory sync (memory.md) right now"
            className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 py-1.5 rounded-lg border app-border bg-white/85 dark:bg-[#111b21]/85 hover:border-[#00a884] text-[#00a884] text-xs font-semibold disabled:opacity-50 transition-colors"
          >
            {isManualSyncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{isManualSyncing ? 'Updating...' : 'Update Active'}</span>
          </button>
        </div>
      </div>

      {/* Live AI Architecture Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-secondary">
        <span className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full bg-[#00a884]/12 text-[#00a884]">
          <Sparkles size={11} />
          AI Pipeline · memory.md
        </span>
        <span className="text-right">
          Queue: {pendingDeltaCount}/{ACTIVE_SYNC_MIN_MESSAGES} msgs (3m quiet sync)
          {lastSyncTimeStr ? ` · Synced ${lastSyncTimeStr}` : ''}
        </span>
      </div>

      {manualSyncStatus && (
        <p className={`text-[11px] leading-snug ${manualSyncStatus.ok ? 'text-[#00a884]' : 'text-red-500'}`}>
          {manualSyncStatus.text}
        </p>
      )}

      {!globalEnabled && (
        <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
          Active Memory (3-Day) is currently turned off in Global Settings. Turn it on in Settings to inject this context into replies.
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
                const nextSteps = appendTimelineStep(currentEventsList, `Moved to ${nextLoc}`);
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

      {/* Scene Grounding Card (Location, Company & Vibe) */}
      <div className="p-2.5 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
              <MapPin size={12} className="text-[#00a884]" /> Current Location
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => { markDirty(); setLocation(e.target.value); }}
              placeholder="e.g. Cafe near college, My apartment"
              maxLength={80}
              className="w-full min-h-[38px] bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none"
            />
          </div>
          <div>
            <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
              <Users size={12} className="text-[#00a884]" /> Current Company
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => { markDirty(); setCompany(e.target.value); }}
              placeholder="e.g. With you (in person), Alone"
              maxLength={80}
              className="w-full min-h-[38px] bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none"
            />
          </div>
        </div>
        <div>
          <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
            <Compass size={12} className="text-[#00a884]" /> Scene Vibe / Activity
          </label>
          <input
            type="text"
            value={vibe}
            onChange={(e) => { markDirty(); setVibe(e.target.value); }}
            placeholder="e.g. Late afternoon coffee & study catch-up"
            maxLength={90}
            className="w-full min-h-[36px] bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none"
          />
        </div>
      </div>

      {/* Today Structured memory.md Card (Viewer + Structured Section Editor) */}
      <div className="p-2.5 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Calendar size={13} className="text-[#00a884] shrink-0" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary truncate">
              {rolled.activeWindowStartDate ? `Yesterday + Today (${rolled.activeWindowStartDate} – ${todayDate})` : `Today + Yesterday (${todayDate})`} · memory.md
            </span>
          </div>
          <div className="inline-flex rounded-lg border app-border bg-[#f0f2f5] dark:bg-[#202c33] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('structured')}
              className={`inline-flex items-center gap-1 min-h-[30px] px-2 rounded-md text-[11px] font-semibold transition-colors ${
                viewMode === 'structured'
                  ? 'bg-[#00a884] text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Eye size={11} />
              <span>Structured</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('edit')}
              className={`inline-flex items-center gap-1 min-h-[30px] px-2 rounded-md text-[11px] font-semibold transition-colors ${
                viewMode === 'edit'
                  ? 'bg-[#00a884] text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Edit3 size={11} />
              <span>Edit Sections</span>
            </button>
          </div>
        </div>

        {viewMode === 'structured' ? (
          <div className="space-y-2.5 text-xs">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
                  ## Active Events (Today + Yesterday)
                </div>
                <span
                  data-testid="active-events-tile-count"
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                    currentEventsList.length >= ACTIVE_MAX_EVENT_TILES
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-[#00a884]/12 text-[#00a884]'
                  }`}
                >
                  {currentEventsList.length} / {ACTIVE_MAX_EVENT_TILES} tiles
                  {currentEventsList.length >= ACTIVE_MAX_EVENT_TILES ? ' · Recomposes on sync' : ''}
                </span>
              </div>

              {currentEventsList.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {currentEventsList.map((step, idx) => (
                    <span
                      key={`${idx}-${step}`}
                      className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-[#f0f2f5] dark:bg-[#202c33] border app-border text-[11px] text-primary break-words max-w-full"
                    >
                      <span className="text-[10px] font-semibold text-[#00a884] shrink-0">{idx + 1}.</span>
                      <span className="break-words">{step}</span>
                      <button
                        type="button"
                        aria-label={`Remove event tile ${idx + 1}`}
                        title="Remove event tile"
                        onClick={() => {
                          const next = currentEventsList.filter((_, i) => i !== idx);
                          handleSave({ timelineLines: next });
                        }}
                        className="p-0.5 rounded hover:bg-red-500/15 text-secondary hover:text-red-500 shrink-0 transition-colors"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-secondary py-0.5 leading-relaxed">
                  No event tiles yet for Today. Tap <strong className="text-primary font-medium">Update Active</strong> or let the 20+ msg quiet AI pipeline build them incrementally (up to {ACTIVE_MAX_EVENT_TILES} tiles).
                </p>
              )}

              <div className="flex items-center gap-1.5 pt-0.5">
                <input
                  type="text"
                  value={newTileText}
                  onChange={(e) => setNewTileText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = newTileText.trim();
                      if (!clean) return;
                      const next = appendTimelineStep(currentEventsList, clean);
                      setNewTileText('');
                      handleSave({ timelineLines: next });
                    }
                  }}
                  placeholder="Add an event tile (e.g. Grabbed chai after class)"
                  maxLength={95}
                  className="flex-1 min-w-0 min-h-[34px] bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1 text-[11px] text-primary outline-none"
                />
                <button
                  type="button"
                  disabled={!newTileText.trim()}
                  onClick={() => {
                    const clean = newTileText.trim();
                    if (!clean) return;
                    const next = appendTimelineStep(currentEventsList, clean);
                    setNewTileText('');
                    handleSave({ timelineLines: next });
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg bg-[#00a884]/15 hover:bg-[#00a884]/25 text-[#00a884] text-[11px] font-semibold disabled:opacity-40 transition-colors shrink-0"
                >
                  + Tile
                </button>
              </div>
            </div>

            {currentPlansList.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
                  ## Plans &amp; Open Threads
                </div>
                <ul className="space-y-1">
                  {currentPlansList.map((plan, idx) => (
                    <li
                      key={`${idx}-${plan}`}
                      className="flex items-start justify-between gap-1.5 px-2 py-1 rounded-md bg-amber-500/10 border border-amber-500/20 text-[11px] text-primary break-words"
                    >
                      <span className="flex items-start gap-1.5 min-w-0">
                        <ArrowRight size={11} className="text-amber-500 shrink-0 mt-0.5" />
                        <span className="break-words">{plan}</span>
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove plan ${idx + 1}`}
                        onClick={() => handleSave({ plansLines: currentPlansList.filter((_, i) => i !== idx) })}
                        className="p-0.5 rounded hover:bg-red-500/15 text-secondary hover:text-red-500 shrink-0 transition-colors"
                      >
                        <X size={11} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {currentNotedList.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
                  ## Noted Info (Feeds AI &amp; Passive Memory)
                </div>
                <ul className="space-y-1">
                  {currentNotedList.map((entry, idx) => {
                    const { tag, body } = splitTagPrefix(entry);
                    const tagStyle = tag
                      ? NOTED_TAG_STYLES[tag.toLowerCase()] || 'bg-black/10 dark:bg-white/10 text-primary'
                      : '';
                    return (
                      <li
                        key={`${idx}-${entry}`}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-[#f0f2f5] dark:bg-[#202c33] border app-border text-[11px] text-primary break-words"
                      >
                        <span className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {tag && (
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${tagStyle}`}>
                              <Tag size={9} />
                              {tag}
                            </span>
                          )}
                          <span className="break-words">{body}</span>
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove noted info ${idx + 1}`}
                          onClick={() => handleSave({ notedLines: currentNotedList.filter((_, i) => i !== idx) })}
                          className="p-0.5 rounded hover:bg-red-500/15 text-secondary hover:text-red-500 shrink-0 transition-colors"
                        >
                          <X size={11} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {!hasAnyStructuredContent && (
              <p className="text-[10.5px] text-secondary leading-snug">
                Switch to <strong className="text-primary font-medium">Edit Sections</strong> anytime to edit Events, Plans, or Noted Info in bulk.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary block mb-1">
                ## Active Events — Today + Yesterday ({currentEventsList.length}/{ACTIVE_MAX_EVENT_TILES} tiles, one per line)
              </label>
              <textarea
                value={timelineText}
                onChange={(e) => { markDirty(); setTimelineText(e.target.value); }}
                rows={3}
                placeholder={'Texted about breakfast\nWent to college\nAt cafe studying together'}
                className="w-full bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-y"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary block mb-1">
                ## Plans &amp; Open Threads — One item per line
              </label>
              <textarea
                value={plansText}
                onChange={(e) => { markDirty(); setPlansText(e.target.value); }}
                rows={2}
                placeholder={'Call tonight at 9 PM\nFinish assignment before dinner'}
                className="w-full bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-y"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary block mb-1">
                ## Noted Info — Use [Preference], [Habit], [Fact], [Date], [Promise]
              </label>
              <textarea
                value={notedInfoText}
                onChange={(e) => { markDirty(); setNotedInfoText(e.target.value); }}
                rows={3}
                placeholder={'[Preference] Drinks iced Americano\n[Date] Organic chemistry quiz Friday\n[Habit] Studies late after 10 PM'}
                className="w-full bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-y font-mono text-[11px]"
              />
            </div>

            {draftStructuredDoc && (
              <details className="text-[11px] text-secondary">
                <summary className="cursor-pointer font-medium hover:text-primary">
                  Preview generated memory.md Markdown
                </summary>
                <pre className="mt-1.5 p-2 rounded bg-[#f0f2f5] dark:bg-[#202c33] border app-border text-[10px] font-mono text-primary whitespace-pre-wrap break-words">
                  {draftStructuredDoc}
                </pre>
              </details>
            )}
          </div>
        )}
      </div>

      {/* Day-Before Frozen Recap Card (2 Days Ago in 3-Day Window) */}
      <div className="p-2.5 rounded-lg border app-border bg-white/60 dark:bg-[#111b21]/60 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
              Day-Before Recap (2 Days Ago){rolled.yesterdayDate ? ` (${rolled.yesterdayDate})` : ''}
            </label>
            {(rolled.yesterdayReviewSource === 'ai-helium' || rolled.yesterdayReviewSource === 'ai-hydrogen') && (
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
              className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg border app-border bg-white/80 dark:bg-[#111b21]/80 hover:border-[#00a884] text-[11px] font-semibold text-[#00a884] disabled:opacity-50 transition-colors"
            >
              {isRunningYesterdayDigest ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              <span>{isRunningYesterdayDigest ? 'Reviewing...' : 'Run Day-Before Digest'}</span>
            </button>
          )}
        </div>
        <textarea
          value={yesterdaySummary}
          onChange={(e) => { markDirty(); setYesterdaySummary(e.target.value); }}
          rows={3}
          placeholder="Automatic summary from 2 days ago appears here after rollover (Today + Yesterday stay in Active Events above)."
          className="w-full bg-white dark:bg-[#111b21] border app-border focus:border-[#00a884] rounded-lg p-2 text-[calc(var(--msg-font-size)-1.5px)] text-primary outline-none resize-none"
        />
        {yesterdayDigestStatus && (
          <p className={`text-[11px] ${yesterdayDigestStatus.ok ? 'text-[#00a884]' : 'text-red-500'}`}>
            {yesterdayDigestStatus.text}
          </p>
        )}
        {parsedYesterday.notedInfo.length > 0 && (
          <div className="p-2 rounded-lg bg-[#f0f2f5]/70 dark:bg-[#202c33]/70 border app-border space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-secondary">
              Day-Before Key Noted Info
            </div>
            <ul className="text-[11px] text-primary space-y-0.5 list-disc list-inside">
              {parsedYesterday.notedInfo.slice(0, 4).map((note, idx) => (
                <li key={idx} className="break-words">{note}</li>
              ))}
            </ul>
          </div>
        )}
        {rolled.yesterdayPendingPlans && rolled.yesterdayPendingPlans.length > 0 && (
          <div className="p-2 rounded-lg bg-white/70 dark:bg-[#111b21]/70 border app-border space-y-1">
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
        Updates prioritize your messages first, then the persona&apos;s reply, then history. Manual corrections act as authoritative ground truth.
      </p>

      {/* Bottom Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            setTestReport(null);
            onResetSessionMemory(chat.id);
          }}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs text-red-500 hover:bg-red-500/10 transition-colors"
        >
          <RotateCcw size={13} /> Reset Memory
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTester((prev) => !prev)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-medium border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            <FlaskConical size={13} className="text-[#00a884]" /> {showTester ? 'Hide Tester' : 'Test AI Sync'}
          </button>

          <button
            type="button"
            onClick={() => handleSave()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#00a884] hover:bg-[#008f6f] text-white transition-colors"
          >
            <Check size={14} /> {savedNotice ? 'Saved!' : 'Save Correction'}
          </button>
        </div>
      </div>

      {/* AI Sync Diagnostic Drawer */}
      {showTester && (
        <div className="p-3 rounded-lg border app-border bg-white/85 dark:bg-[#111b21]/85 space-y-2.5 animate-in fade-in duration-150">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-primary flex items-center gap-1.5">
              <FlaskConical size={13} className="text-[#00a884]" />
              Test Active AI Sync (memory.md)
            </span>
            <span className="text-[10px] text-secondary">
              Uses {(chat.messages || []).filter((m) => !m.isDeleted && !m.call).length > 0 ? 'recent chat messages' : 'sample scene'}
            </span>
          </div>

          <input
            type="text"
            aria-label="Custom test message"
            value={samplePrompt}
            onChange={(e) => setSamplePrompt(e.target.value)}
            placeholder="Optional test prompt (e.g. Just arrived at the library with you)"
            className="w-full min-h-[38px] bg-[#f0f2f5] dark:bg-[#202c33] border app-border focus:border-[#00a884] rounded-lg px-2.5 py-1.5 text-xs text-primary outline-none"
          />

          <button
            type="button"
            disabled={isTestingAi || isManualSyncing}
            onClick={() => void handleRunAiTest()}
            className="w-full min-h-[40px] py-2 px-3 rounded-lg bg-[#00a884] hover:bg-[#008f6f] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
          >
            {isTestingAi ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            Run AI Sync Test
          </button>

          {testReport && (
            <div
              className={`p-2.5 rounded-lg border text-xs space-y-1.5 ${
                testReport.ok
                  ? 'bg-[#00a884]/10 border-[#00a884]/30'
                  : 'bg-red-500/10 border-red-500/30'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span className={testReport.ok ? 'text-[#00a884]' : 'text-red-500'}>
                  {testReport.ok ? 'PASS · Active AI Sync' : 'FAILED · Active AI Sync'}
                </span>
                <span className="text-[11px] text-secondary">
                  {testReport.latencyMs}ms · {testReport.messageCountEvaluated} msgs
                </span>
              </div>

              <p className="text-[11px] text-secondary">{testReport.providerLabel}</p>
              <p className="text-[11px] text-secondary">{testReport.autoGateReason}</p>

              {testReport.error && (
                <p className="text-[11px] text-red-500 flex items-start gap-1">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{testReport.error}</span>
                </p>
              )}

              {testReport.previewMemory && (
                <div className="p-2 rounded bg-white/80 dark:bg-[#111b21]/80 border app-border text-[11px] space-y-1 text-primary">
                  <div>
                    <strong>Location:</strong> {testReport.previewMemory.currentLocation || 'Not specified'}
                  </div>
                  {testReport.previewMemory.pendingTransition && (
                    <div>
                      <strong>Pending Move:</strong> {testReport.previewMemory.pendingTransition.destination} (turn{' '}
                      {testReport.previewMemory.pendingTransition.turnsObserved}/3)
                    </div>
                  )}
                  <div>
                    <strong>Company:</strong> {testReport.previewMemory.currentCompany || 'Not specified'}
                  </div>
                  <div>
                    <strong>Timeline:</strong>{' '}
                    {testReport.previewMemory.todayTimeline.length > 0
                      ? testReport.previewMemory.todayTimeline.join(' -> ')
                      : '(None extracted)'}
                  </div>
                  {testReport.previewMemory.activeMemoryDoc && (
                    <pre className="mt-1 p-1.5 rounded bg-[#f0f2f5] dark:bg-[#202c33] text-[10px] font-mono whitespace-pre-wrap break-words">
                      {testReport.previewMemory.activeMemoryDoc}
                    </pre>
                  )}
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
