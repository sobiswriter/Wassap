// Optional paper-turn rustle for Diary Studio (diaryNotebookMeta.soundEffects). Synthesized with Web Audio:
// a short band-passed noise burst, so there are no audio files to load or miss offline.

export interface PaperRustle {
  play(): void;
  dispose(): void;
}

type AudioContextCtor = typeof AudioContext;

export function createPaperRustle(): PaperRustle {
  let context: AudioContext | null = null;
  let noise: AudioBuffer | null = null;
  let disposed = false;

  const ensure = (): AudioContext | null => {
    if (disposed) return null;
    if (context) return context;
    const Ctor: AudioContextCtor | undefined = typeof window !== 'undefined'
      ? (window.AudioContext || (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext)
      : undefined;
    if (!Ctor) return null;
    try {
      context = new Ctor();
    } catch {
      return null;
    }
    const length = Math.round(context.sampleRate * 0.09);
    noise = context.createBuffer(1, length, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return context;
  };

  return {
    play() {
      if (typeof document !== 'undefined' && document.hidden) return;
      const ctx = ensure();
      if (!ctx || !noise) return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.playbackRate.value = 0.9 + Math.random() * 0.2;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2200;
      filter.Q.value = 0.8;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start(now);
      source.stop(now + 0.1);
    },
    dispose() {
      disposed = true;
      const ctx = context;
      context = null;
      noise = null;
      if (ctx) void ctx.close().catch(() => {});
    },
  };
}
