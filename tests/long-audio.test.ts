import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import {
  buildCachedAudioTranscriptText,
  DIRECT_AUDIO_MAX_SECONDS,
  encodeMonoPcm16ToWavDataUrl,
  extractSongHighlightSnippet,
  isLikelyMusicOrSongAttachment,
  prepareAudioForTransmission,
  selectInHouseDirectSampleRate,
  sliceMonoSamplesIntoWavChunks,
} from '../utils/longAudio';
import { getGeminiResponse, sanitizeHistoryForVertex, transcribeLongAudio } from '../services/geminiService';
import { handleVertexAudioTranscribe } from '../server/vertexHandler';
import generateHandler from '../api/gemini/generate';

test('isLikelyMusicOrSongAttachment distinguishes recorded voice notes from shared songs cleanly', () => {
  assert.equal(isLikelyMusicOrSongAttachment('Voice Note', ''), false);
  assert.equal(isLikelyMusicOrSongAttachment('Voice Note (+ System Sound)', ''), false);
  assert.equal(isLikelyMusicOrSongAttachment('Voice Note', 'listen to me singing this song'), true);
  assert.equal(isLikelyMusicOrSongAttachment('late_night_drive.mp3', ''), true);
  assert.equal(isLikelyMusicOrSongAttachment('acoustic_cover.m4a', ''), true);
});

test('WAV encoder, chunker, and song highlight scanner slice long audio safely under payload caps', () => {
  const sampleRate = 16000;
  // 80 seconds total: first 20s silent, 25s-45s energetic chorus/song, rest soft tail
  const samples = new Float32Array(sampleRate * 80);
  for (let i = sampleRate * 24; i < sampleRate * 46; i++) {
    samples[i] = Math.sin(i * 0.1) * 0.7;
  }
  const chunks = sliceMonoSamplesIntoWavChunks(samples, sampleRate, 35, 24);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].startSec, 0);
  assert.equal(chunks[0].endSec, 35);
  assert.equal(chunks[1].startSec, 35);
  assert.equal(chunks[2].startSec, 70);
  assert.equal(chunks[2].endSec, 80);
  assert.ok(chunks[0].dataUrl.startsWith('data:audio/wav;base64,UklGR'));

  const single = encodeMonoPcm16ToWavDataUrl(samples.subarray(0, 1600), sampleRate);
  assert.ok(single.startsWith('data:audio/wav;base64,UklGR'));

  const highlight = extractSongHighlightSnippet(samples, sampleRate, 18);
  assert.ok(highlight.startSec >= 16 && highlight.startSec <= 32, `Expected loud highlight window, got start=${highlight.startSec}`);
  assert.ok(highlight.dataUrl.length < 900_000);

  const formatted = buildCachedAudioTranscriptText({
    fileName: 'acoustic_cover.mp3',
    durationSec: 80,
    transcript: 'Running down the hill tonight',
    isMusic: true,
  });
  assert.match(formatted, /Shared Song "acoustic_cover\.mp3" \(1:20\)/);
  assert.match(formatted, /Running down the hill tonight/);

  // Verify <= 1.5 min (90s) in-house sample-rate selector keeps compressed mono WAV safely under 2.0MB base64
  assert.equal(DIRECT_AUDIO_MAX_SECONDS, 90);
  assert.equal(selectInHouseDirectSampleRate(40), 16000);
  assert.equal(selectInHouseDirectSampleRate(60), 11025);
  assert.equal(selectInHouseDirectSampleRate(88), 8000);
  const direct88 = encodeMonoPcm16ToWavDataUrl(new Float32Array(8000 * 88), selectInHouseDirectSampleRate(88));
  assert.ok(direct88.length <= 1_950_000, `88s in-house WAV base64 should stay compact (<1.95MB), got ${direct88.length}`);
});

test('sanitizeHistoryForVertex enforces cumulative inline byte budget and preserves cached transcripts', () => {
  const bigAudio1 = `data:audio/webm;base64,${'A'.repeat(1_800_000)}`;
  const bigAudio2 = `data:audio/webm;base64,${'B'.repeat(1_800_000)}`;
  const sanitized = sanitizeHistoryForVertex([
    { sender: 'me', text: '', audio: bigAudio1, audioTranscript: '[Voice Note (1:10) Transcript]: Earlier note' },
    { sender: 'other', text: 'Heard you!' },
    { sender: 'me', text: '', audio: bigAudio2, audioTranscript: '[Voice Note (1:15) Transcript]: Latest note' },
  ]);

  assert.equal(sanitized[0].audio, '[ATTACHED]', 'Older huge audio must drop binary data to avoid 413');
  assert.equal(sanitized[0].audioTranscript, '[Voice Note (1:10) Transcript]: Earlier note');
  assert.equal(sanitized[2].audio, bigAudio2, 'Newest audio under single-slot limit stays intact');
});

test('transcribeLongAudio uses gemini-transcribe-1 first, stitches chunks, and falls back to gemini-3.8-flash cleanly', async () => {
  const usedModels: string[] = [];
  let failTranscribe1 = false;
  const upstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    usedModels.push(args.model);
    if (failTranscribe1 && args.model === 'gemini-transcribe-1') {
      throw new Error('Synthetic unsupported transcribe region');
    }
    return { text: `Chunk line from ${args.model}` };
  });

  const prevCred = process.env.GCP_CLIENT_EMAIL;
  const prevKey = process.env.GCP_PRIVATE_KEY;
  const prevPass = process.env.VERTEX_PASSCODE;
  process.env.GCP_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
  process.env.GCP_PRIVATE_KEY = 'synthetic-key';
  process.env.VERTEX_PASSCODE = 'synthetic-pass';

  try {
    // 1. Direct local Vertex handler
    const directRes = await handleVertexAudioTranscribe({
      audio: 'data:audio/wav;base64,UklGRgAA',
      mimeType: 'audio/wav',
      chunkIndex: 0,
      totalChunks: 2,
      isMusic: true,
    });
    assert.equal(directRes.ok, true);
    assert.equal(directRes.model, 'gemini-transcribe-1');

    // 2. Fallback to gemini-3.8-flash when gemini-transcribe-1 fails
    failTranscribe1 = true;
    const fallbackRes = await handleVertexAudioTranscribe({
      audio: 'data:audio/wav;base64,UklGRgAA',
      mimeType: 'audio/wav',
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.model, 'gemini-3.8-flash');
    assert.deepEqual(usedModels.slice(-2), ['gemini-transcribe-1', 'gemini-3.8-flash']);

    // 3. Standalone Vercel /api/gemini/generate action: 'transcribe'
    failTranscribe1 = false;
    let bodyOut = '';
    const mockRes: any = {
      statusCode: 200,
      setHeader() {},
      end(str: string) { bodyOut = str; },
    };
    await generateHandler({
      method: 'POST',
      headers: { host: 'wassap.test', origin: 'https://wassap.test', cookie: 'wassap_vertex=synthetic-pass' },
      body: { action: 'transcribe', audio: 'data:audio/wav;base64,UklGRgAA', mimeType: 'audio/wav', isMusic: false },
    } as any, mockRes);
    assert.equal(mockRes.statusCode, 200);
    assert.equal(JSON.parse(bodyOut).ok, true);
    assert.equal(JSON.parse(bodyOut).model, 'gemini-transcribe-1');

    // 4. Studio SDK multi-chunk stitching + transient retry recovery via transcribeLongAudio
    let studioTransient = 0;
    upstream.mock.restore();
    const studioUpstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
      usedModels.push(args.model);
      if (studioTransient === 0) {
        studioTransient++;
        const err: any = new Error('429 RESOURCE_EXHAUSTED transient rate limit');
        err.status = 429;
        throw err;
      }
      return { text: `Chunk line from ${args.model}` };
    });
    const stitched = await transcribeLongAudio({
      chunks: [
        { dataUrl: 'data:audio/wav;base64,UklGRgAA', mimeType: 'audio/wav', startSec: 0, endSec: 35 },
        { dataUrl: 'data:audio/wav;base64,UklGRgAA', mimeType: 'audio/wav', startSec: 35, endSec: 70 },
      ],
      isMusic: true,
      settings: { aiProvider: 'studio', apiKey: 'synthetic-key', theme: 'light', shareUserInfo: true },
    });
    studioUpstream.mock.restore();
    assert.equal(stitched.ok, true);
    assert.match(stitched.transcript || '', /\[0:00\]/);
    assert.match(stitched.transcript || '', /\[0:35\]/);

    // 5. Long 20-minute chunk cap keeps each WAV chunk strictly under 45s (< 2MB base64)
    const twentyMinSamples = new Float32Array(16000 * 1200);
    const twentyMinChunks = sliceMonoSamplesIntoWavChunks(twentyMinSamples, 16000);
    assert.equal(twentyMinChunks.length, 24);
    assert.ok(twentyMinChunks.every(c => (c.endSec - c.startSec) <= 45 && c.dataUrl.length < 2_000_000));
  } finally {
    try { upstream.mock.restore(); } catch {}
    if (prevCred === undefined) delete process.env.GCP_CLIENT_EMAIL; else process.env.GCP_CLIENT_EMAIL = prevCred;
    if (prevKey === undefined) delete process.env.GCP_PRIVATE_KEY; else process.env.GCP_PRIVATE_KEY = prevKey;
    if (prevPass === undefined) delete process.env.VERTEX_PASSCODE; else process.env.VERTEX_PASSCODE = prevPass;
  }
});

test('prepareAudioForTransmission takes zero-cost direct path for short audio (even with "song" caption or forceTranscribe) and recovers from 413 via cached transcript', async () => {
  const shortPlan = await prepareAudioForTransmission({
    audioDataUrl: `data:audio/webm;base64,${'A'.repeat(200_000)}`,
    fileName: 'Voice Note',
  });
  assert.equal(shortPlan.mode, 'direct');

  // 39s recorded voice note mentioning "song" in RLI caption must STAY direct ($0 transcription) even if forceTranscribe is passed
  const shortSongCaptionPlan = await prepareAudioForTransmission({
    audioDataUrl: `data:audio/webm;base64,${'A'.repeat(350_000)}`,
    fileName: 'Voice Note',
    textHint: 'Gives u a lil space and then vibes with the song',
    durationSecHint: 39,
    forceTranscribe: true,
  });
  assert.equal(shortSongCaptionPlan.mode, 'direct', 'Voice notes <= 90s must never invoke transcription model');

  // Simulate Vertex returning 413 when raw binary media is present, then succeeding cleanly once binary stripped to cached transcript
  const calls: any[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (_input: any, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    calls.push(body);
    const hasRawAudio = body.messageHistory?.some((m: any) => typeof m.audio === 'string' && m.audio.startsWith('data:'));
    if (hasRawAudio) {
      return new Response(JSON.stringify({ error: 'Payload too large' }), { status: 413, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ text: 'Loved hearing your whole song!' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  try {
    const reply = await getGeminiResponse(
      { name: 'Maya' },
      [{
        sender: 'me',
        text: '',
        audio: `data:audio/wav;base64,${'C'.repeat(2_000_000)}`,
        audioTranscript: '[Shared Song "song.mp3" (3:20) Full Transcript & Audio Notes]: Dancing under streetlights',
      } as any],
      undefined,
      undefined,
      { aiProvider: 'vertex', isVertexUnlocked: true, theme: 'light', shareUserInfo: true }
    );
    assert.equal(reply, 'Loved hearing your whole song!');
    assert.equal(calls.length, 3, 'Should step through 413 stage 1 media trim and stage 2 transcript fallback');
    assert.equal(calls[2].messageHistory[0].audio, '[ATTACHED]');
    assert.ok(String(calls[2].messageHistory[0].audioTranscript || '').includes('Dancing under streetlights'));
  } finally {
    fetchMock.mock.restore();
  }
});
