import { useSyncExternalStore } from 'react';

// Synthesized cozy background ambience for Diary Studio (100% offline, zero copyright/bundle bloat).
// Syncs smoothly with Voice Book playback and also supports standalone previewing inside the studio.

export type DiaryAmbienceTrackId =
  | 'off'
  | 'music-box'
  | 'lofi-rain'
  | 'cozy-piano'
  | 'fireplace'
  | 'breeze';

export interface DiaryAmbienceTrackMeta {
  id: DiaryAmbienceTrackId;
  label: string;
  desc: string;
}

export const DIARY_AMBIENCE_TRACKS: DiaryAmbienceTrackMeta[] = [
  { id: 'off', label: 'Off', desc: 'No background music' },
  { id: 'music-box', label: 'Music Box', desc: 'Gentle twinkling lullaby' },
  { id: 'lofi-rain', label: 'Soft Rain', desc: 'Warm rain on window glass' },
  { id: 'cozy-piano', label: 'Evening Keys', desc: 'Slow dreamy warm chords' },
  { id: 'fireplace', label: 'Warm Hearth', desc: 'Soft hearth & tiny crackles' },
  { id: 'breeze', label: 'Night Breeze', desc: 'Airy shimmer & wind chimes' },
];

export interface DiaryAmbienceState {
  track: DiaryAmbienceTrackId;
  volume: number; // 0..0.6
  previewing: boolean;
  playing: boolean;
}

const PREFS_KEY = 'wassap_diary_ambience_prefs';
const VALID_TRACKS = new Set<string>(DIARY_AMBIENCE_TRACKS.map(t => t.id));
const MAX_VOLUME = 0.6;
const DEFAULT_VOLUME = 0.28;

function clampVolume(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_VOLUME;
  return Math.max(0, Math.min(MAX_VOLUME, Math.round(v * 100) / 100));
}

function loadPrefs(): { track: DiaryAmbienceTrackId; volume: number } {
  try {
    if (typeof localStorage === 'undefined') return { track: 'off', volume: DEFAULT_VOLUME };
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const track = VALID_TRACKS.has(raw?.track) ? (raw.track as DiaryAmbienceTrackId) : 'off';
    const volume = clampVolume(typeof raw?.volume === 'number' ? raw.volume : DEFAULT_VOLUME);
    return { track, volume };
  } catch {
    return { track: 'off', volume: DEFAULT_VOLUME };
  }
}

function savePrefs(track: DiaryAmbienceTrackId, volume: number) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ track, volume }));
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// Singleton state + Web Audio synthesizer
// ---------------------------------------------------------------------------

const init = loadPrefs();
let state: DiaryAmbienceState = {
  track: init.track,
  volume: init.volume,
  previewing: false,
  playing: false,
};

let voiceBookPlaying = false;
let callActive = false;
let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let loopTimers: number[] = [];
let activeNodes: AudioNode[] = [];
let currentSynthTrack: DiaryAmbienceTrackId = 'off';
let callListenerBound = false;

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

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!callListenerBound) {
    callListenerBound = true;
    window.addEventListener('wassap:call-start', () => {
      callActive = true;
      emit({ previewing: false });
      reconcilePlayback();
    });
  }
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

function startSynth(track: DiaryAmbienceTrackId) {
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
    if (ctx && masterGain) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      window.setTimeout(() => {
        if (!voiceBookPlaying && !state.previewing) clearSynth();
      }, 450);
    } else {
      clearSynth();
    }
    if (state.playing) emit({ playing: false });
    return;
  }

  const audioCtx = ensureContext();
  if (!audioCtx || !masterGain) return;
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
  const safe = VALID_TRACKS.has(track) ? track : 'off';
  savePrefs(safe, state.volume);
  emit({ track: safe, ...(safe === 'off' ? { previewing: false } : {}) });
  reconcilePlayback();
}

export function setDiaryAmbienceVolume(volume: number) {
  const safe = clampVolume(volume);
  savePrefs(state.track, safe);
  emit({ volume: safe });
  if (state.playing && ctx && masterGain) {
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
    masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, safe), now + 0.12);
  }
}

export function toggleDiaryAmbiencePreview() {
  if (state.track === 'off') return;
  callActive = false;
  emit({ previewing: !state.previewing });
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
