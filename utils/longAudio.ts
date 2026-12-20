export const DIRECT_FAST_PASS_BASE64_CHARS = 1_100_000;
export const DIRECT_AUDIO_MAX_BASE64_CHARS = 1_950_000;
export const DIRECT_AUDIO_MAX_SECONDS = 90; // <= 1.5 minutes stays 100% in-house ($0 transcription)
export const MAX_INLINE_HISTORY_MEDIA_CHARS = 2_100_000;
export const TRANSCRIBE_CHUNK_SECONDS = 35;
export const MAX_TRANSCRIBE_CHUNKS = 24; // ~14 minutes at 35s/chunk
export const SONG_HIGHLIGHT_SECONDS = 18;
export const MAX_UPLOAD_AUDIO_BYTES = 45 * 1024 * 1024;
export const TARGET_TRANSCRIBE_SAMPLE_RATE = 16000;

export function selectInHouseDirectSampleRate(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 45) return 16000;
  if (durationSec <= 65) return 11025;
  return 8000;
}

export interface AudioChunkSegment {
  dataUrl: string;
  mimeType: string;
  startSec: number;
  endSec: number;
}

export interface PreparedAudioPlan {
  mode: 'direct' | 'transcribe' | 'too-large';
  durationSec?: number;
  isMusic: boolean;
  audioDataUrl?: string;
  chunks?: AudioChunkSegment[];
  songHighlightDataUrl?: string;
  error?: string;
}

export function parseAudioDataUrl(dataUrl?: string): { mimeType: string; base64: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:')) return null;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx <= 5) return null;
  const header = trimmed.slice(5, commaIdx);
  const base64 = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!base64) return null;
  const mimeType = header.split(';')[0].trim() || 'audio/webm';
  return { mimeType, base64 };
}

export function estimateAudioBase64Bytes(dataUrl?: string): number {
  const parsed = parseAudioDataUrl(dataUrl);
  const b64Len = parsed ? parsed.base64.length : (dataUrl?.length || 0);
  return Math.floor((b64Len * 3) / 4);
}

export function formatAudioClock(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '';
  const rounded = Math.max(0, Math.round(seconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function isLikelyMusicOrSongAttachment(fileName?: string, textHint?: string): boolean {
  const cleanName = (fileName || '').trim();
  const isUploadedAudioFile = Boolean(cleanName) && !/^Voice Note(?:\s*\(\+\s*System Sound\))?$/i.test(cleanName);
  const songKeywordPattern = /\b(song|track|music|sing|singing|lyrics|melody|guitar|piano|beat|album|acoustic|remix|instrumental|cover|chorus|listen\s+to\s+this)\b/i;
  if (songKeywordPattern.test(cleanName) || songKeywordPattern.test(textHint || '')) {
    return true;
  }
  if (isUploadedAudioFile && /\.(mp3|m4a|flac|aac|ogg|wav|opus)$/i.test(cleanName)) {
    return true;
  }
  return false;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x4000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize) as unknown as number[]));
  }
  return btoa(parts.join(''));
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const parsed = parseAudioDataUrl(dataUrl);
  const b64 = parsed ? parsed.base64 : dataUrl;
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function encodeMonoPcm16ToWavDataUrl(samples: Float32Array, sampleRate = TARGET_TRANSCRIBE_SAMPLE_RATE): string {
  const pcmByteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + pcmByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true);  // Linear PCM
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmByteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return `data:audio/wav;base64,${uint8ToBase64(new Uint8Array(buffer))}`;
}

export function sliceMonoSamplesIntoWavChunks(
  samples: Float32Array,
  sampleRate: number,
  chunkSeconds = TRANSCRIBE_CHUNK_SECONDS,
  maxChunks = MAX_TRANSCRIBE_CHUNKS
): AudioChunkSegment[] {
  if (!samples.length || sampleRate <= 0) return [];
  const totalSamples = samples.length;
  const minSamplesPerChunk = Math.max(1, Math.floor(chunkSeconds * sampleRate));
  const rawTotalChunks = Math.ceil(totalSamples / minSamplesPerChunk);

  // If audio exceeds maxChunks * chunkSeconds, expand chunk window proportionally up to maxChunks (capped at 45s/chunk so WAV base64 stays < 2.0MB).
  const safeMaxSecondsPerChunk = 45;
  const effectiveChunkSec = rawTotalChunks > maxChunks
    ? Math.min(safeMaxSecondsPerChunk, Math.ceil(totalSamples / sampleRate / maxChunks))
    : chunkSeconds;
  const samplesPerChunk = Math.max(1, Math.floor(effectiveChunkSec * sampleRate));

  const segments: AudioChunkSegment[] = [];
  for (let start = 0; start < totalSamples && segments.length < maxChunks; start += samplesPerChunk) {
    const end = Math.min(totalSamples, start + samplesPerChunk);
    const slice = samples.subarray(start, end);
    if (segments.length > 0 && slice.length < Math.floor(0.25 * sampleRate)) {
      break;
    }
    segments.push({
      dataUrl: encodeMonoPcm16ToWavDataUrl(slice, sampleRate),
      mimeType: 'audio/wav',
      startSec: Math.round((start / sampleRate) * 10) / 10,
      endSec: Math.round((end / sampleRate) * 10) / 10,
    });
  }
  return segments;
}

export function extractSongHighlightSnippet(
  samples: Float32Array,
  sampleRate: number,
  maxSeconds = SONG_HIGHLIGHT_SECONDS
): AudioChunkSegment {
  const windowSamples = Math.min(samples.length, Math.max(1, Math.floor(maxSeconds * sampleRate)));
  if (samples.length <= windowSamples) {
    return {
      dataUrl: encodeMonoPcm16ToWavDataUrl(samples, sampleRate),
      mimeType: 'audio/wav',
      startSec: 0,
      endSec: Math.round((samples.length / sampleRate) * 10) / 10,
    };
  }

  // Pick the most energetic window after any quiet intro so AI hears the vocals/chorus/instruments directly.
  const step = Math.max(1, Math.floor(4 * sampleRate));
  let bestStart = Math.min(samples.length - windowSamples, Math.floor(samples.length * 0.2));
  let bestEnergy = -1;
  for (let start = 0; start <= samples.length - windowSamples; start += step) {
    let energy = 0;
    const stride = 64;
    for (let i = start; i < start + windowSamples; i += stride) {
      const s = samples[i];
      energy += s * s;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = start;
    }
  }

  const end = bestStart + windowSamples;
  return {
    dataUrl: encodeMonoPcm16ToWavDataUrl(samples.subarray(bestStart, end), sampleRate),
    mimeType: 'audio/wav',
    startSec: Math.round((bestStart / sampleRate) * 10) / 10,
    endSec: Math.round((end / sampleRate) * 10) / 10,
  };
}

export function buildCachedAudioTranscriptText(params: {
  fileName?: string;
  durationSec?: number;
  transcript: string;
  isMusic?: boolean;
}): string {
  const cleanTranscript = (params.transcript || '').trim();
  if (!cleanTranscript) return '';
  const clock = formatAudioClock(params.durationSec);
  const durTag = clock ? ` (${clock})` : '';
  const cleanName = (params.fileName || '').trim();
  const isCustomFile = Boolean(cleanName) && !/^Voice Note(?:\s*\(\+\s*System Sound\))?$/i.test(cleanName);
  if (params.isMusic || isCustomFile) {
    const label = isCustomFile ? `"${cleanName}"` : 'Audio';
    return `[Shared ${params.isMusic ? 'Song' : 'Audio'} ${label}${durTag} Full Transcript & Audio Notes]: ${cleanTranscript}`;
  }
  return `[Voice Note${durTag} Transcript]: ${cleanTranscript}`;
}

const NATIVE_GEMINI_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
]);

async function decodeAndResampleForPlan(
  dataUrl: string,
  base64Len: number,
  mimeType: string,
  forceTranscribe?: boolean
): Promise<{
  samples: Float32Array | null;
  durationSec: number;
  sampleRate: number;
  keepOriginal?: boolean;
} | null> {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  if (!OfflineCtx && !AudioCtx) return null;

  let hardwareCtx: AudioContext | null = null;
  try {
    const arrBuf = dataUrlToArrayBuffer(dataUrl);
    let decoded: AudioBuffer | null = null;

    // Prefer OfflineAudioContext for decodeAudioData so we never wake Bluetooth SCO or fail in timer-triggered retries.
    if (OfflineCtx) {
      try {
        const probeOffline: OfflineAudioContext = new OfflineCtx(1, 1, TARGET_TRANSCRIBE_SAMPLE_RATE);
        decoded = await probeOffline.decodeAudioData(arrBuf.slice(0));
      } catch {
        decoded = null;
      }
    }
    if (!decoded && AudioCtx) {
      hardwareCtx = new AudioCtx();
      decoded = await hardwareCtx.decodeAudioData(arrBuf);
    }
    if (!decoded || !OfflineCtx) return null;

    const durationSec = decoded.duration || (decoded.length / Math.max(1, decoded.sampleRate));

    // Audio <= 1.5 min: keep compact original container untouched, or downsample once in-house to fit < 1.95 MB base64.
    if (
      !forceTranscribe &&
      durationSec <= DIRECT_AUDIO_MAX_SECONDS &&
      base64Len <= DIRECT_AUDIO_MAX_BASE64_CHARS &&
      NATIVE_GEMINI_AUDIO_MIMES.has(mimeType.toLowerCase())
    ) {
      return {
        samples: null,
        durationSec,
        sampleRate: 0,
        keepOriginal: true,
      };
    }

    const targetSampleRate = (!forceTranscribe && durationSec <= DIRECT_AUDIO_MAX_SECONDS)
      ? selectInHouseDirectSampleRate(durationSec)
      : TARGET_TRANSCRIBE_SAMPLE_RATE;

    const targetLength = Math.max(1, Math.ceil(durationSec * targetSampleRate));
    const offline: OfflineAudioContext = new OfflineCtx(1, targetLength, targetSampleRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return {
      samples: rendered.getChannelData(0),
      durationSec,
      sampleRate: targetSampleRate,
    };
  } catch {
    return null;
  } finally {
    if (hardwareCtx) {
      try { await hardwareCtx.close(); } catch {}
    }
  }
}

export async function prepareAudioForTransmission(options: {
  audioDataUrl: string;
  fileName?: string;
  textHint?: string;
  durationSecHint?: number;
  forceTranscribe?: boolean;
}): Promise<PreparedAudioPlan> {
  const { audioDataUrl, fileName, textHint, durationSecHint, forceTranscribe } = options;
  const parsed = parseAudioDataUrl(audioDataUrl);
  const mimeType = parsed?.mimeType || 'audio/webm';
  const cleanName = (fileName || '').trim();
  const isUploadedAudioFile = Boolean(cleanName) && !/^Voice Note(?:\s*\(\+\s*System Sound\))?$/i.test(cleanName);
  const isMusic = isLikelyMusicOrSongAttachment(fileName, textHint);
  const base64Len = parsed ? parsed.base64.length : audioDataUrl.length;
  const hasKnownShortDuration =
    typeof durationSecHint === 'number' &&
    Number.isFinite(durationSecHint) &&
    durationSecHint > 0 &&
    durationSecHint <= DIRECT_AUDIO_MAX_SECONDS;

  // Hard cost & latency guard: voice notes <= 1.5 min (90s) ALWAYS stay in-house ($0 transcription),
  // even when roleplay captions mention words like "song" or during automatic retry recovery.
  if (hasKnownShortDuration && base64Len <= DIRECT_FAST_PASS_BASE64_CHARS) {
    return {
      mode: 'direct',
      durationSec: durationSecHint,
      isMusic,
      audioDataUrl,
    };
  }

  // Fast native zero-decode path for compact voice notes (< ~35s-60s depending on bitrate)
  if (!forceTranscribe && (!isMusic || !isUploadedAudioFile) && base64Len <= DIRECT_FAST_PASS_BASE64_CHARS) {
    return {
      mode: 'direct',
      durationSec: durationSecHint,
      isMusic,
      audioDataUrl,
    };
  }

  const decodedPlan = await decodeAndResampleForPlan(
    audioDataUrl,
    base64Len,
    mimeType,
    hasKnownShortDuration ? false : forceTranscribe
  );
  if (decodedPlan) {
    const { samples, durationSec, sampleRate, keepOriginal } = decodedPlan;

    // <= 1.5 minutes (90s): always handle completely in-house with zero transcription API calls
    if (durationSec <= DIRECT_AUDIO_MAX_SECONDS && (!forceTranscribe || !isUploadedAudioFile)) {
      if (keepOriginal) {
        return {
          mode: 'direct',
          durationSec,
          isMusic,
          audioDataUrl,
        };
      }
      if (samples) {
        const directWavDataUrl = encodeMonoPcm16ToWavDataUrl(samples, sampleRate);
        if (directWavDataUrl.length <= 2_100_000) {
          return {
            mode: 'direct',
            durationSec,
            isMusic,
            audioDataUrl: directWavDataUrl,
          };
        }
      }
    }

    if (samples && (durationSec > DIRECT_AUDIO_MAX_SECONDS || (forceTranscribe && isUploadedAudioFile))) {
      const chunks = sliceMonoSamplesIntoWavChunks(samples, sampleRate);
      const songHighlight = isMusic ? extractSongHighlightSnippet(samples, sampleRate) : undefined;
      return {
        mode: 'transcribe',
        durationSec,
        isMusic,
        chunks,
        songHighlightDataUrl: songHighlight?.dataUrl,
      };
    }

    if (durationSec <= DIRECT_AUDIO_MAX_SECONDS) {
      return {
        mode: 'direct',
        durationSec,
        isMusic,
        audioDataUrl,
      };
    }
  }

  // Fallback when Web Audio decoding isn't available (e.g. Node unit tests or unsupported container)
  if (hasKnownShortDuration) {
    if (base64Len <= 2_100_000) {
      return {
        mode: 'direct',
        durationSec: durationSecHint,
        isMusic,
        audioDataUrl,
      };
    }
    return {
      mode: 'too-large',
      durationSec: durationSecHint,
      isMusic,
      error: 'This short voice note is too large to send directly without transcribing.',
    };
  }
  if (!forceTranscribe && base64Len <= 2_100_000) {
    return {
      mode: 'direct',
      durationSec: durationSecHint,
      isMusic,
      audioDataUrl,
    };
  }
  if (base64Len <= 3_400_000 && (!hasKnownShortDuration)) {
    return {
      mode: 'transcribe',
      durationSec: durationSecHint,
      isMusic,
      chunks: [{ dataUrl: audioDataUrl, mimeType, startSec: 0, endSec: 0 }],
    };
  }
  return {
    mode: 'too-large',
    isMusic,
    error: 'This audio file is too large for this browser to decode into chunks. Try an MP3, M4A, WAV, or WebM track.',
  };
}
