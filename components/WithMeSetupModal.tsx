import React, { useState } from 'react';
import { useBackHandler } from '../utils/backStack';
import {
  X,
  MapPin,
  Sparkles,
  Loader2,
  Compass,
  Navigation,
  Zap,
  Globe,
  CheckCircle2,
  Flag,
} from 'lucide-react';
import type {
  ActiveActivitySession,
  ActivityPresetId,
  ActivityVibeId,
  AppSettings,
  Chat,
} from '../types';
import {
  ACTIVITY_PRESETS,
  ACTIVITY_VIBES,
  buildFallbackActivityBlueprint,
  createActivitySession,
  formatElapsedDuration,
  getActivityPreset,
  setActivityStage,
} from '../utils/activityMode';
import { generateActivityBlueprint } from '../services/geminiService';

interface WithMeSetupModalProps {
  chat: Chat;
  settings: AppSettings;
  existingSession?: ActiveActivitySession;
  onClose: () => void;
  onStart: (session: ActiveActivitySession) => void;
  onUpdate: (session: ActiveActivitySession) => void;
  onEnd: (session: ActiveActivitySession) => void;
  onSwitchToWatch?: () => void;
  onOpenOurHome?: () => void;
}

export const WithMeSetupModal: React.FC<WithMeSetupModalProps> = ({
  chat,
  settings,
  existingSession,
  onClose,
  onStart,
  onUpdate,
  onEnd,
  onSwitchToWatch,
  onOpenOurHome,
}) => {
  useBackHandler(true, onClose);
  const [presetId, setPresetId] = useState<ActivityPresetId>(existingSession?.presetId || 'cafe');
  const [title, setTitle] = useState<string>(existingSession?.title || '');
  const [location, setLocation] = useState<string>(existingSession?.location || '');
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | undefined>(
    existingSession?.coordinates
  );
  const [vibe, setVibe] = useState<ActivityVibeId>(
    existingSession?.vibe || getActivityPreset('cafe').defaultVibe
  );
  const [notes, setNotes] = useState<string>(existingSession?.notes || '');
  const [useSearchGrounding, setUseSearchGrounding] = useState<boolean>(true);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [gpsMessage, setGpsMessage] = useState<string>('');
  const [starting, setStarting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const selectPreset = (nextId: ActivityPresetId) => {
    setPresetId(nextId);
    const preset = getActivityPreset(nextId);
    setVibe(preset.defaultVibe);
    if (!existingSession && nextId !== 'custom') {
      setTitle('');
    }
  };

  const handleUseMyArea = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('error');
      setGpsMessage('Location is unavailable on this browser.');
      return;
    }
    setGpsStatus('loading');
    setGpsMessage('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(4)),
          lng: Number(pos.coords.longitude.toFixed(4)),
        };
        setCoordinates(coords);
        setGpsStatus('ready');
        setGpsMessage(`Area pinned (${coords.lat.toFixed(2)}, ${coords.lng.toFixed(2)})`);
      },
      () => {
        setGpsStatus('error');
        setGpsMessage('Could not access location. Type a place name instead.');
      },
      { timeout: 10000, maximumAge: 120000 }
    );
  };

  const handleStart = async (quickPresetOnly: boolean) => {
    setErrorMsg('');
    const preset = getActivityPreset(presetId);
    const resolvedTitle = title.trim() || preset.label;
    const resolvedLocation = location.trim() || undefined;

    if (quickPresetOnly) {
      const bp = buildFallbackActivityBlueprint(presetId, resolvedLocation, resolvedTitle);
      onStart(
        createActivitySession({
          presetId,
          title: resolvedTitle,
          location: resolvedLocation,
          coordinates,
          vibe,
          notes,
          blueprint: bp,
        })
      );
      onClose();
      return;
    }

    setStarting(true);
    try {
      const result = await generateActivityBlueprint({
        presetId,
        title: resolvedTitle,
        location: resolvedLocation,
        coordinates,
        vibe,
        notes,
        personaName: chat.name,
        personaRole: chat.role,
        language: chat.language,
        useSearchGrounding,
        settings,
      });
      if (result.error && result.usedFallback) {
        setErrorMsg('');
      }
      onStart(
        createActivitySession({
          presetId,
          title: resolvedTitle,
          location: resolvedLocation,
          coordinates,
          vibe,
          notes,
          blueprint: result.blueprint,
        })
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start session. Try Quick Start.');
    } finally {
      setStarting(false);
    }
  };

  const handleSaveEdit = () => {
    if (!existingSession) return;
    const preset = getActivityPreset(presetId);
    onUpdate({
      ...existingSession,
      presetId,
      title: title.trim() || preset.label,
      location: location.trim() || undefined,
      coordinates,
      vibe,
      notes: notes.trim() || undefined,
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div
      data-modal="with-me-setup"
      className="fixed inset-0 z-[4500] flex items-end md:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 md:p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !starting) onClose();
      }}
    >
      <div className="w-full max-w-[568px] max-h-[92dvh] app-panel rounded-t-2xl md:rounded-2xl border app-border shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b app-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-[#00a884]/15 text-[#00a884] dark:text-[#21c063] flex items-center justify-center shrink-0">
              <Compass size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-primary truncate">
                {existingSession ? 'Manage With Me' : `With Me · ${chat.name}`}
              </h2>
              <p className="text-[12px] text-secondary truncate">
                {existingSession
                  ? `Active for ${formatElapsedDuration(existingSession.startedAt)}`
                  : 'Bring them along wherever you go'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={starting}
            aria-label="Close With Me setup"
            className="icon-button w-9 h-9 rounded-full flex items-center justify-center text-secondary hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {!existingSession && onSwitchToWatch && (
            <div className="grid grid-cols-2 p-1 rounded-xl bg-black/5 dark:bg-white/5 border app-border text-[12px] font-medium">
              <div className="py-1.5 rounded-lg bg-[#00a884] text-white text-center">Outing / Activity</div>
              <button
                type="button"
                onClick={onSwitchToWatch}
                className="py-1.5 rounded-lg text-secondary hover:text-primary text-center cursor-pointer"
              >
                Movie Watch
              </button>
            </div>
          )}
          {existingSession && (
            <div className="rounded-xl border border-[#00a884]/30 bg-[#00a884]/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="font-medium text-[#008069] dark:text-[#21c063] flex items-center gap-1.5 min-w-0 truncate">
                  <Flag size={13} className="shrink-0" />
                  Stage {existingSession.stageIndex + 1}/{existingSession.stages.length}:{' '}
                  {existingSession.stages[existingSession.stageIndex]}
                </span>
                {existingSession.grounded && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-black/10 dark:bg-white/10 text-primary shrink-0">
                    <Globe size={10} /> Grounded
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {existingSession.stages.map((st, idx) => (
                  <button
                    key={st + idx}
                    type="button"
                    onClick={() => onUpdate(setActivityStage(existingSession, idx))}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      idx === existingSession.stageIndex
                        ? 'bg-[#00a884] text-white'
                        : 'bg-white/70 dark:bg-white/10 text-primary hover:bg-white dark:hover:bg-white/20'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Presets */}
          <div>
            <label className="block text-[12px] font-medium text-secondary mb-2">
              What are you doing together?
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ACTIVITY_PRESETS.map((preset) => {
                const active = preset.id === presetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => selectPreset(preset.id)}
                    className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer min-w-0 ${
                      active
                        ? 'border-[#00a884] bg-[#00a884]/12 ring-1 ring-[#00a884]/40'
                        : 'app-border hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="text-base leading-none">{preset.emoji}</span>
                    <span className="text-[12px] font-medium text-primary leading-tight truncate w-full mt-1">
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Title */}
          <div>
            <label htmlFor="with-me-title" className="block text-[12px] font-medium text-secondary mb-1">
              Activity name <span className="opacity-70">(optional)</span>
            </label>
            <input
              id="with-me-title"
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`e.g. ${getActivityPreset(presetId).label}`}
              className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[14px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
            />
          </div>

          {/* Location + opt-in GPS */}
          <div>
            <label htmlFor="with-me-location" className="block text-[12px] font-medium text-secondary mb-1">
              Place or area <span className="opacity-70">(optional)</span>
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <MapPin
                  size={15}
                  className="text-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  id="with-me-location"
                  type="text"
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Cafe name, park, neighborhood, city..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl border app-border bg-transparent text-[14px] text-primary placeholder-secondary outline-none focus:border-[#00a884]"
                />
              </div>
              <button
                type="button"
                onClick={handleUseMyArea}
                disabled={gpsStatus === 'loading'}
                className={`px-2.5 py-2 rounded-xl border text-[12px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  gpsStatus === 'ready'
                    ? 'border-[#00a884] text-[#00a884] bg-[#00a884]/10'
                    : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                }`}
                title="Use coarse current area for local cues"
              >
                {gpsStatus === 'loading' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : gpsStatus === 'ready' ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <Navigation size={14} />
                )}
                <span className="hidden sm:inline">My area</span>
              </button>
            </div>
            {gpsMessage && (
              <p
                className={`text-[11px] mt-1 ${
                  gpsStatus === 'error' ? 'text-amber-600 dark:text-amber-400' : 'text-[#008069] dark:text-[#21c063]'
                }`}
              >
                {gpsMessage}
              </p>
            )}
          </div>

          {/* Vibe */}
          <div>
            <label className="block text-[12px] font-medium text-secondary mb-1.5">Vibe</label>
            <div className="flex flex-wrap gap-1.5">
              {ACTIVITY_VIBES.map((v) => {
                const active = v.id === vibe;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setVibe(v.id)}
                    className={`px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#00a884] border-[#00a884] text-white'
                        : 'app-border text-primary hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label htmlFor="with-me-notes" className="block text-[12px] font-medium text-secondary mb-1">
              Quick note or plan <span className="opacity-70">(optional)</span>
            </label>
            <textarea
              id="with-me-notes"
              rows={2}
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Grabbing iced latte before sunset, low battery so short texts..."
              className="w-full px-3 py-2 rounded-xl border app-border bg-transparent text-[13px] text-primary placeholder-secondary outline-none focus:border-[#00a884] resize-none"
            />
          </div>

          {/* Search Grounding toggle (only for new session) */}
          {!existingSession && (
            <button
              type="button"
              onClick={() => setUseSearchGrounding((prev) => !prev)}
              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border app-border hover:bg-black/5 dark:hover:bg-white/5 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-primary">
                  <Globe size={14} className="text-[#00a884] shrink-0" />
                  <span>Google Search spatial cues</span>
                </div>
                <p className="text-[11px] text-secondary mt-0.5 leading-snug">
                  Runs once at start to gather local vibe & spots — never charged on every chat reply.
                </p>
              </div>
              <span
                aria-hidden="true"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  useSearchGrounding ? 'bg-[#00a884] justify-end' : 'bg-black/20 dark:bg-white/20 justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow" />
              </span>
            </button>
          )}

          {errorMsg && (
            <p className="text-[12px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}
          {!existingSession && onOpenOurHome && (
            <button
              type="button"
              onClick={onOpenOurHome}
              className="w-full px-3 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[12px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition-colors cursor-pointer text-left"
            >
              Living together instead? Open quiet <span className="font-semibold">Our Home</span> mode →
            </button>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t app-border flex items-center gap-2 shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] bg-black/[0.02] dark:bg-white/[0.02]">
          {existingSession ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onEnd(existingSession);
                  onClose();
                }}
                className="px-3.5 py-2.5 rounded-xl border border-red-500/40 text-red-500 hover:bg-red-500/10 text-[13px] font-medium cursor-pointer shrink-0"
              >
                End outing
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="flex-1 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold cursor-pointer"
              >
                Save changes
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStart(true)}
                className="px-3 py-2.5 rounded-xl border app-border text-primary hover:bg-black/5 dark:hover:bg-white/5 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                title="Start instantly with preset stages (no AI setup call)"
              >
                <Zap size={14} />
                Quick
              </button>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStart(false)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#00a884] hover:bg-[#009475] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
              >
                {starting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Setting the scene...
                  </>
                ) : (
                  <>
                    <Sparkles size={15} />
                    Start With Me
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
