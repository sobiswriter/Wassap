import { useSyncExternalStore } from 'react';

// Background ambience for Diary Studio (100% offline).
// Ships 5 synthesized loops plus a strictly optional, device-local custom audio slot (MP3/M4A/WAV/OGG)
// stored as a raw Blob in IndexedDB so raw diary entries & exports stay completely untouched.

export type DiaryAmbienceBuiltinTrackId =
  | 'off'
  | 'music-box'
  | 'lofi-rain'
  | 'cozy-piano'
  | 'fireplace'
  | 'breeze';

export type DiaryAmbienceTrackId = DiaryAmbienceBuiltinTrackId | 'custom';

export interface DiaryAmbienceTrackMeta {
  id: DiaryAmbienceBuiltinTrackId;
  label: string;
  desc: string;
}

export interface DiaryCustomAudioMeta {
  name: string;
  mime: string;
  size: number;
  addedAt: string;
}

export const DIARY_AMBIENCE_TRACKS: DiaryAmbienceTrackMeta[] = [
  { id: 'off', label: 'Off', desc: 'No background music' },
  { id: 'music-box', label: 'Music Box', desc: 'Gentle twinkling lullaby' },
  { id: 'lofi-rain', label: 'Soft Rain', desc: 'Warm rain on window glass' },
  { id: 'cozy-piano', label: 'Evening Keys', desc: 'Slow dreamy warm chords' },
  { id: 'fireplace', label: 'Warm Hearth', desc: 'Soft hearth & tiny crackles' },
  { id: 'breeze', label: 'Night Breeze', desc: 'Airy shimmer & wind chimes' },
];

export const LOCAL_AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac';
export const MAX_CUSTOM_AUDIO_BYTES = 25 * 1024 * 1024;
const SUPPORTED_EXT_RE = /\.(mp3|m4a|aac|wav|ogg|opus|flac|webm)$/i;

export function isSupportedLocalAudioFile(file: { name?: string; type?: string; size?: number }): boolean {
  if (!file) return false;
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').trim();
  if (type.startsWith('audio/')) return true;
  if ((!type || type === 'application/octet-stream') && SUPPORTED_EXT_RE.test(name)) return true;
  return SUPPORTED_EXT_RE.test(name);
}

export function formatAudioFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface DiaryAmbienceState {
  track: DiaryAmbienceTrackId;
  volume: number; // 0..0.6
  previewing: boolean;
  playing: boolean;
  customTrack: DiaryCustomAudioMeta | null;
  customBusy: boolean;
  customError: string | null;
}

const PREFS_KEY = 'wassap_diary_ambience_prefs';
const VALID_BUILTIN_TRACKS = new Set<string>(DIARY_AMBIENCE_TRACKS.map(t => t.id));
const MAX_VOLUME = 0.6;
const DEFAULT_VOLUME = 0.28;

// Dedicated tiny IndexedDB database for raw local audio Blobs (avoids base64 RAM overhead on Android
// and avoids migrating whatsapp_media_db).
const CUSTOM_DB_NAME = 'wassap_diary_ambience';
const CUSTOM_DB_VERSION = 1;
const CUSTOM_STORE = 'tracks';
const CUSTOM_KEY = 'primary';

function clampVolume(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_VOLUME;
  return Math.max(0, Math.min(MAX_VOLUME, Math.round(v * 100) / 100));
}

function sanitizeCustomMeta(raw: unknown): DiaryCustomAudioMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<DiaryCustomAudioMeta>;
  if (typeof r.name !== 'string' || !r.name.trim()) return null;
  if (typeof r.size !== 'number' || !Number.isFinite(r.size) || r.size <= 0) return null;
  return {
    name: r.name.trim().slice(0, 120),
    mime: typeof r.mime === 'string' && r.mime ? r.mime : 'audio/mpeg',
    size: r.size,
    addedAt: typeof r.addedAt === 'string' && r.addedAt ? r.addedAt : new Date().toISOString(),
  };
}

function loadPrefs(): { track: DiaryAmbienceTrackId; volume: number; customTrack: DiaryCustomAudioMeta | null } {
  try {
    if (typeof localStorage === 'undefined') return { track: 'off', volume: DEFAULT_VOLUME, customTrack: null };
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const customTrack = sanitizeCustomMeta(raw?.customTrack);
    let track: DiaryAmbienceTrackId = 'off';
    if (raw?.track === 'custom' && customTrack) track = 'custom';
    else if (VALID_BUILTIN_TRACKS.has(raw?.track)) track = raw.track as DiaryAmbienceBuiltinTrackId;
    const volume = clampVolume(typeof raw?.volume === 'number' ? raw.volume : DEFAULT_VOLUME);
    return { track, volume, customTrack };
  } catch {
    return { track: 'off', volume: DEFAULT_VOLUME, customTrack: null };
  }
}

function savePrefs(track: DiaryAmbienceTrackId, volume: number, customTrack: DiaryCustomAudioMeta | null) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        track,
        volume,
        ...(customTrack ? { customTrack } : {}),
      }));
    }
  } catch {}
}

function openCustomDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Local audio storage is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(CUSTOM_DB_NAME, CUSTOM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CUSTOM_STORE)) {
        db.createObjectStore(CUSTOM_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('Could not open local audio storage.'));
    req.onblocked = () => reject(new Error('Local audio storage is busy. Close other tabs and retry.'));
  });
}

async function saveCustomBlob(blob: Blob): Promise<void> {
  const db = await openCustomDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CUSTOM_STORE, 'readwrite');
    tx.objectStore(CUSTOM_STORE).put(blob, CUSTOM_KEY);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Could not save audio file on this device.'));
    };
  });
}

async function loadCustomBlob(): Promise<Blob | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openCustomDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CUSTOM_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_STORE).get(CUSTOM_KEY);
      req.onsuccess = () => {
        const result = req.result;
        resolve(result instanceof Blob ? result : null);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = tx.onabort = () => db.close();
    });
  } catch {
    return null;
  }
}

async function deleteCustomBlob(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openCustomDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_STORE, 'readwrite');
      tx.objectStore(CUSTOM_STORE).delete(CUSTOM_KEY);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    });
  } catch {}
}

// ---------------------------------------------------------------------------
// Singleton state + Web Audio synthesizer + optional local HTMLAudioElement
// ---------------------------------------------------------------------------

const init = loadPrefs();
let state: DiaryAmbienceState = {
  track: init.track,
  volume: init.volume,
  previewing: false,
  playing: false,
  customTrack: init.customTrack,
  customBusy: false,
  customError: null,
};

let voiceBookPlaying = false;
let callActive = false;
let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let loopTimers: number[] = [];
let activeNodes: AudioNode[] = [];
let currentSynthTrack: DiaryAmbienceBuiltinTrackId = 'off';
let callListenerBound = false;

let customAudioEl: HTMLAudioElement | null = null;
let customObjectUrl: string | null = null;
let customBlobToken = 0;
let customFadeTimer: number | null = null;
let customFadeToken = 0;
let synthFadeTimer: number | null = null;

const listeners = new Set<() => void>();
const emit = (patch: Partial<DiaryAmbienceState>) => {
  state = { ...state, ...patch };
  listeners.forEach(fn => fn());
};

const getSnapshot = () => state;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

export const useDiaryAmbience = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
export const getDiaryAmbienceState = () => state;

type AudioCtxCtor = typeof AudioContext;

function bindCallListener() {
  if (typeof window === 'undefined' || callListenerBound) return;
  callListenerBound = true;
  window.addEventListener('wassap:call-start', () => {
    callActive = true;
    emit({ previewing: false });
    reconcilePlayback();
  });
}

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  bindCallListener();
  if (ctx) return ctx;
  const Ctor: AudioCtxCtor | undefined =
    window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtxCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;
    masterGain.connect(ctx.destination);
    return ctx;
  } catch {
    return null;
  }
}

function clearCustomFade() {
  customFadeToken += 1;
  if (customFadeTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(customFadeTimer);
    customFadeTimer = null;
  }
}

function safeSetCustomVolume(el: HTMLAudioElement, value: number) {
  try {
    el.volume = Math.max(0, Math.min(1, value));
  } catch {}
}

function revokeCustomObjectUrl() {
  if (customObjectUrl) {
    try { URL.revokeObjectURL(customObjectUrl); } catch {}
    customObjectUrl = null;
  }
}

function stopCustomAudioImmediate() {
  clearCustomFade();
  if (customAudioEl) {
    try {
      customAudioEl.pause();
      safeSetCustomVolume(customAudioEl, 0);
    } catch {}
  }
}

function fadeCustomVolume(el: HTMLAudioElement, target: number, durationMs: number, onDone?: () => void) {
  clearCustomFade();
  const token = customFadeToken;
  if (typeof window === 'undefined') {
    safeSetCustomVolume(el, target);
    onDone?.();
    return;
  }
  const start = Number.isFinite(el.volume) ? el.volume : 0;
  const delta = target - start;
  const stepMs = 30;
  const steps = Math.max(1, Math.round(durationMs / stepMs));
  let step = 0;
  if (Math.abs(delta) < 0.005) {
    safeSetCustomVolume(el, target);
    onDone?.();
    return;
  }
  customFadeTimer = window.setInterval(() => {
    if (token !== customFadeToken) return;
    step += 1;
    const ratio = Math.min(1, step / steps);
    safeSetCustomVolume(el, start + delta * ratio);
    if (step >= steps) {
      clearCustomFade();
      onDone?.();
    }
  }, stepMs);
}

function ensureCustomAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  bindCallListener();
  if (customAudioEl) return customAudioEl;
  const el = new Audio();
  el.loop = true;
  el.preload = 'auto';
  try { el.setAttribute('playsinline', ''); } catch {}
  el.addEventListener('error', () => {
    if (state.track === 'custom' && customObjectUrl) {
      emit({
        playing: false,
        previewing: false,
        customError: "Couldn't decode this audio file. Try a standard MP3, M4A, WAV, or OGG file.",
      });
    }
  });
  customAudioEl = el;
  return el;
}

async function ensureCustomSourceLoaded(token: number): Promise<HTMLAudioElement | null> {
  const el = ensureCustomAudio();
  if (!el) return null;
  if (customObjectUrl && el.src) return el;
  const blob = await loadCustomBlob();
  if (token !== customBlobToken) return null;
  if (!blob) {
    emit({
      playing: false,
      previewing: false,
      customError: "Local audio isn't available on this device. Please choose the file again.",
    });
    return null;
  }
  revokeCustomObjectUrl();
  const url = URL.createObjectURL(blob);
  customObjectUrl = url;
  el.src = url;
  el.loop = true;
  return el;
}

function fadeOutSynth() {
  if (synthFadeTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(synthFadeTimer);
    synthFadeTimer = null;
  }
  if (ctx && masterGain) {
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    if (typeof window !== 'undefined') {
      synthFadeTimer = window.setTimeout(() => {
        synthFadeTimer = null;
        if (state.track === 'off' || state.track === 'custom' || (!voiceBookPlaying && !state.previewing) || callActive) {
          clearSynth();
        }
      }, 450);
    }
  } else {
    clearSynth();
  }
}

function clearSynth() {
  for (const id of loopTimers) {
    if (typeof window !== 'undefined') window.clearInterval(id);
  }
  loopTimers = [];
  for (const node of activeNodes) {
    try {
      if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
        (node as AudioScheduledSourceNode).stop();
      }
      node.disconnect();
    } catch {}
  }
  activeNodes = [];
  currentSynthTrack = 'off';
}

function makeNoiseBuffer(audioCtx: AudioContext, seconds: number, warm: boolean): AudioBuffer {
  const len = Math.max(1, Math.round(audioCtx.sampleRate * seconds));
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i += 1) {
    const white = Math.random() * 2 - 1;
    if (warm) {
      last = (last + 0.03 * white) / 1.03;
      data[i] = last * 2.8;
    } else {
      last = 0.96 * last + 0.04 * white;
      data[i] = (white * 0.35 + last * 1.4) * 0.55;
    }
  }
  return buf;
}

function startSynth(track: DiaryAmbienceBuiltinTrackId) {
  if (track === 'off') {
    clearSynth();
    return;
  }
  const audioCtx = ensureContext();
  if (!audioCtx || !masterGain) return;
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
  clearSynth();
  currentSynthTrack = track;

  if (track === 'music-box') {
    // Twinkling Fmaj7 -> Dm7 -> Bbmaj7 -> C9 music-box lullaby arpeggio
    const chords = [
      [523.25, 659.25, 783.99, 1046.5],
      [440.0, 523.25, 659.25, 880.0],
      [466.16, 587.33, 698.46, 932.33],
      [523.25, 587.33, 783.99, 987.77],
    ];
    let step = 0;
    const playNote = () => {
      if (!ctx || !masterGain || currentSynthTrack !== 'music-box') return;
      const chord = chords[Math.floor(step / 4) % chords.length];
      const freq = chord[step % 4];
      step += 1;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      harmonic.type = 'triangle';
      osc.frequency.value = freq;
      harmonic.frequency.value = freq * 2;
      const hGain = ctx.createGain();
      hGain.gain.value = 0.14;
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(0.32, now + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 1.85);
      osc.connect(env);
      harmonic.connect(hGain).connect(env);
      env.connect(masterGain);
      osc.start(now);
      harmonic.start(now);
      osc.stop(now + 1.9);
      harmonic.stop(now + 1.9);
    };
    playNote();
    loopTimers.push(window.setInterval(playNote, 620));
    return;
  }

  if (track === 'cozy-piano') {
    // Slow breathing electric-piano pad chords
    const chords = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 392.0],
    ];
    let cIdx = 0;
    const playChord = () => {
      if (!ctx || !masterGain || currentSynthTrack !== 'cozy-piano') return;
      const notes = chords[cIdx % chords.length];
      cIdx += 1;
      const now = ctx.currentTime;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.linearRampToValueAtTime(1150, now + 1.8);
      filter.frequency.linearRampToValueAtTime(520, now + 4.4);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.22, now + 0.55);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 4.6);
      filter.connect(env).connect(masterGain);
      for (const freq of notes) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        osc.connect(filter);
        osc.start(now);
        osc.stop(now + 4.7);
      }
    };
    playChord();
    loopTimers.push(window.setInterval(playChord, 4300));
    return;
  }

  if (track === 'lofi-rain') {
    const src = audioCtx.createBufferSource();
    src.buffer = makeNoiseBuffer(audioCtx, 3, false);
    src.loop = true;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 240;
    const g = audioCtx.createGain();
    g.gain.value = 0.85;
    src.connect(hp).connect(lp).connect(g).connect(masterGain);
    src.start();
    activeNodes.push(src, hp, lp, g);
    return;
  }

  if (track === 'fireplace') {
    const src = audioCtx.createBufferSource();
    src.buffer = makeNoiseBuffer(audioCtx, 3, true);
    src.loop = true;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;
    const g = audioCtx.createGain();
    g.gain.value = 1.1;
    src.connect(lp).connect(g).connect(masterGain);
    src.start();
    activeNodes.push(src, lp, g);

    // Subtle tiny crackle pops
    loopTimers.push(
      window.setInterval(() => {
        if (!ctx || !masterGain || currentSynthTrack !== 'fireplace') return;
        if (Math.random() > 0.42) return;
        const now = ctx.currentTime;
        const popBuf = makeNoiseBuffer(ctx, 0.025, false);
        const pop = ctx.createBufferSource();
        pop.buffer = popBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800 + Math.random() * 2400;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.18 + Math.random() * 0.14, now + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
        pop.connect(bp).connect(env).connect(masterGain);
        pop.start(now);
        pop.stop(now + 0.03);
      }, 280)
    );
    return;
  }

  if (track === 'breeze') {
    const src = audioCtx.createBufferSource();
    src.buffer = makeNoiseBuffer(audioCtx, 4, true);
    src.loop = true;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 480;
    bp.Q.value = 0.7;
    const lfo = audioCtx.createOscillator();
    lfo.frequency.value = 0.12;
    const lfoGain = audioCtx.createGain();
    lfoGain.gain.value = 190;
    lfo.connect(lfoGain).connect(bp.frequency);
    const g = audioCtx.createGain();
    g.gain.value = 0.65;
    src.connect(bp).connect(g).connect(masterGain);
    src.start();
    lfo.start();
    activeNodes.push(src, bp, lfo, lfoGain, g);

    // Sparse delicate chime tones
    const chimes = [783.99, 880, 1046.5, 1174.66, 1318.5];
    loopTimers.push(
      window.setInterval(() => {
        if (!ctx || !masterGain || currentSynthTrack !== 'breeze') return;
        if (Math.random() > 0.45) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = chimes[Math.floor(Math.random() * chimes.length)];
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.exponentialRampToValueAtTime(0.14, now + 0.03);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);
        osc.connect(env).connect(masterGain);
        osc.start(now);
        osc.stop(now + 2.9);
      }, 2200)
    );
  }
}

function reconcilePlayback() {
  const shouldPlay = !callActive && state.track !== 'off' && (voiceBookPlaying || state.previewing);
  if (!shouldPlay) {
    fadeOutSynth();
    if (customAudioEl && !customAudioEl.paused) {
      fadeCustomVolume(customAudioEl, 0, 380, () => {
        if (!voiceBookPlaying && !state.previewing || callActive || state.track !== 'custom') {
          try { customAudioEl?.pause(); } catch {}
        }
      });
    } else {
      clearCustomFade();
    }
    if (state.playing) emit({ playing: false });
    return;
  }

  if (state.track === 'custom') {
    fadeOutSynth();
    const token = ++customBlobToken;
    void ensureCustomSourceLoaded(token).then(el => {
      if (token !== customBlobToken) return;
      if (!el) return;
      if (callActive || state.track !== 'custom' || (!voiceBookPlaying && !state.previewing)) return;
      safeSetCustomVolume(el, el.paused ? 0.001 : el.volume);
      const startFade = () => {
        if (token !== customBlobToken) return;
        emit({ playing: true, customError: null });
        fadeCustomVolume(el, state.volume, 420);
      };
      if (el.paused) {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(startFade).catch(() => {
            if (token !== customBlobToken) return;
            emit({
              playing: false,
              previewing: false,
              customError: 'Tap Preview or Play again to allow audio playback.',
            });
          });
        } else {
          startFade();
        }
      } else {
        startFade();
      }
    });
    return;
  }

  // Built-in synth track: ensure custom HTMLAudioElement stops cleanly
  customBlobToken += 1;
  if (customAudioEl && !customAudioEl.paused) {
    fadeCustomVolume(customAudioEl, 0, 260, () => {
      if (state.track !== 'custom') {
        try { customAudioEl?.pause(); } catch {}
      }
    });
  }

  const audioCtx = ensureContext();
  if (!audioCtx || !masterGain) return;
  if (synthFadeTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(synthFadeTimer);
    synthFadeTimer = null;
  }
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
  if (currentSynthTrack !== state.track) {
    startSynth(state.track);
  }
  const now = audioCtx.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
  masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, state.volume), now + 0.55);
  if (!state.playing) emit({ playing: true });
}

export function setDiaryAmbienceTrack(track: DiaryAmbienceTrackId) {
  let safe: DiaryAmbienceTrackId = 'off';
  if (track === 'custom' && state.customTrack) safe = 'custom';
  else if (VALID_BUILTIN_TRACKS.has(track)) safe = track as DiaryAmbienceBuiltinTrackId;
  savePrefs(safe, state.volume, state.customTrack);
  emit({
    track: safe,
    customError: null,
    ...(safe === 'off' ? { previewing: false } : {}),
  });
  reconcilePlayback();
}

export function setDiaryAmbienceVolume(volume: number) {
  const safe = clampVolume(volume);
  savePrefs(state.track, safe, state.customTrack);
  emit({ volume: safe });
  if (state.playing) {
    if (state.track === 'custom' && customAudioEl && !customAudioEl.paused) {
      clearCustomFade();
      safeSetCustomVolume(customAudioEl, safe);
    } else if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, safe), now + 0.12);
    }
  }
}

export async function setDiaryCustomAudioFile(file: File): Promise<boolean> {
  if (!file) return false;
  if (!isSupportedLocalAudioFile(file)) {
    emit({ customError: 'Please choose an MP3, M4A, AAC, WAV, OGG, or FLAC audio file.' });
    return false;
  }
  if (!file.size) {
    emit({ customError: 'That audio file is empty.' });
    return false;
  }
  if (file.size > MAX_CUSTOM_AUDIO_BYTES) {
    emit({ customError: `Keep local audio under ${Math.round(MAX_CUSTOM_AUDIO_BYTES / (1024 * 1024))} MB for smooth playback on phones.` });
    return false;
  }

  emit({ customBusy: true, customError: null });
  try {
    // Copy bytes into an owned Blob so Android content-URI handles stay readable across sessions.
    const mime = file.type && file.type.startsWith('audio/') ? file.type : 'audio/mpeg';
    const ownedBlob = typeof file.arrayBuffer === 'function'
      ? new Blob([await file.arrayBuffer()], { type: mime })
      : file;
    await saveCustomBlob(ownedBlob);
    const meta: DiaryCustomAudioMeta = {
      name: (file.name || 'Local track.mp3').trim().slice(0, 120),
      mime,
      size: ownedBlob.size || file.size,
      addedAt: new Date().toISOString(),
    };
    customBlobToken += 1;
    stopCustomAudioImmediate();
    revokeCustomObjectUrl();
    if (customAudioEl) {
      customAudioEl.removeAttribute('src');
      customAudioEl.load();
    }
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const el = ensureCustomAudio();
      if (el) {
        const url = URL.createObjectURL(ownedBlob);
        customObjectUrl = url;
        el.src = url;
        el.loop = true;
      }
    }
    savePrefs('custom', state.volume, meta);
    emit({ customTrack: meta, track: 'custom', customBusy: false, customError: null, previewing: false });
    reconcilePlayback();
    return true;
  } catch (err) {
    const msg = err instanceof Error && err.message ? err.message : 'Could not save audio file on this device.';
    emit({ customBusy: false, customError: msg });
    return false;
  }
}

export async function removeDiaryCustomAudio(): Promise<void> {
  customBlobToken += 1;
  stopCustomAudioImmediate();
  revokeCustomObjectUrl();
  if (customAudioEl) {
    customAudioEl.removeAttribute('src');
    try { customAudioEl.load(); } catch {}
  }
  await deleteCustomBlob();
  const nextTrack: DiaryAmbienceTrackId = state.track === 'custom' ? 'off' : state.track;
  savePrefs(nextTrack, state.volume, null);
  emit({
    customTrack: null,
    track: nextTrack,
    customError: null,
    ...(nextTrack === 'off' ? { previewing: false, playing: false } : {}),
  });
  reconcilePlayback();
}

export function clearDiaryAmbienceError() {
  if (state.customError) emit({ customError: null });
}

export function toggleDiaryAmbiencePreview() {
  if (state.track === 'off') return;
  if (state.track === 'custom' && !state.customTrack) return;
  callActive = false;
  emit({ previewing: !state.previewing, customError: null });
  reconcilePlayback();
}

export function syncDiaryAmbienceToVoiceBook(isPlaying: boolean) {
  if (isPlaying) callActive = false;
  voiceBookPlaying = isPlaying;
  reconcilePlayback();
}

export function stopDiaryAmbiencePreview() {
  if (!state.previewing) return;
  emit({ previewing: false });
  reconcilePlayback();
}
