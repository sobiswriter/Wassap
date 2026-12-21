import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { readFileSync } from 'node:fs';
import { Models } from '@google/genai';
import { GoogleAuth } from 'google-auth-library';
import { DEFAULT_DIARY_MODEL } from '../constants';
import { buildDiaryHistoryAndPrompt, getGeminiDiaryEntry } from '../services/geminiService';
import { handleVertexDiary, handleVertexTTS } from '../server/vertexHandler';
import diaryHandler from '../api/gemini/diary';
import ttsHandler from '../api/gemini/tts';
import voicesHandler from '../api/gemini/voices';
import { cleanSpokenTranscript, convertToGeminiVocalTags } from '../utils/audio';
import { collectChatSharedMedia, isSafeMediaOrLinkUrl, buildDefaultAvatarDataUrl } from '../utils/chatMedia';
import { selectPersonaVoice } from '../utils/voiceSelection';
import type { Chat, PersonaVoiceSettings } from '../types';

const audioOk = { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAAAA==' } }] } }] };

async function callEndpoint(handler: Function, body: any, url = '/api/gemini/diary') {
  const prevPasscode = process.env.VERTEX_PASSCODE;
  process.env.VERTEX_PASSCODE = 'synthetic-passkey';
  let status = 200;
  let result: any;
  const res = {
    setHeader() {},
    status(code: number) { status = code; return res; },
    json(data: any) { result = data; },
    end(data: string) { result = data ? JSON.parse(data) : {}; },
    set statusCode(code: number) { status = code; },
  };
  try {
    await handler({ method: 'POST', url, headers: { 'x-vertex-passcode': 'synthetic-passkey' }, body }, res);
  } finally {
    if (prevPasscode === undefined) delete process.env.VERTEX_PASSCODE;
    else process.env.VERTEX_PASSCODE = prevPasscode;
  }
  return { status, result };
}

test('1A: non-voice_ replicated Cloud IDs treat as custom voice, fall back cleanly, and preserve real codec mimeType in /api/gemini/voices', async () => {
  const ttsCalls: any[] = [];
  const upstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    ttsCalls.push(args);
    if (args.model.includes('3.8')) {
      throw new Error('Synthetic 3.8 custom replica error');
    }
    return audioOk;
  });

  try {
    const res = await handleVertexTTS({
      text: 'Testing replicated voice fallback',
      voiceName: 'cloud-replica-uuid-991',
      voiceModel: 'gemini-3.8-flash-tts',
      personaName: 'Maya',
    });
    assert.equal(res.ok, true);
    assert.equal(ttsCalls[0].config.speechConfig.voiceConfig.voice, 'cloud-replica-uuid-991');
    const previewCall = ttsCalls.find(c => c.model === 'gemini-3.1-flash-tts-preview');
    assert.ok(previewCall, 'Expected fallback to gemini-3.1-flash-tts-preview');
    assert.equal(previewCall.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');

    // Replicate endpoint extracts real MIME type from `;codecs=opus` data URI and reuses cached token across warm calls
    let authClientCalls = 0;
    const googleAuthMock = mock.method(GoogleAuth.prototype, 'getClient', async () => {
      authClientCalls += 1;
      return {
        quotaProjectId: undefined,
        credentials: { expiry_date: Date.now() + 3600_000 },
        getAccessToken: async () => ({ token: 'synthetic-token-warm' }),
      } as any;
    });
    const postedBodies: any[] = [];
    const fetchMock = mock.method(globalThis, 'fetch', async (_url: any, init?: RequestInit) => {
      postedBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(JSON.stringify({ id: 'replica-warm-123', key: 'k-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      const r1 = await callEndpoint(voicesHandler, {
        action: 'replicate',
        displayName: 'Warm Voice',
        sourceAudio: 'data:audio/webm;codecs=opus;base64,UklGRg==',
        consentAudio: 'data:audio/wav;base64,UklGRg==',
        store: true,
      }, '/api/gemini/voices');
      assert.equal(r1.status, 200);
      assert.equal(r1.result.id, 'replica-warm-123');
      assert.equal(postedBodies[0].voice.replicated.sourceAudio.mimeType, 'audio/webm');
      assert.equal(postedBodies[0].voice.replicated.sourceAudio.data, 'UklGRg==');
      assert.equal(postedBodies[0].voice.replicated.consentAudio.mimeType, 'audio/wav');

      const r2 = await callEndpoint(voicesHandler, {
        action: 'replicate',
        displayName: 'Warm Voice 2',
        sourceAudio: 'data:audio/wav;base64,UklGRg==',
        consentAudio: 'data:audio/wav;base64,UklGRg==',
        store: true,
      }, '/api/gemini/voices');
      assert.equal(r2.status, 200);
      assert.equal(authClientCalls, 1, 'Expected warm GoogleAuth client & access token cache hit on repeated call');
    } finally {
      googleAuthMock.mock.restore();
      fetchMock.mock.restore();
    }
  } finally {
    upstream.mock.restore();
  }

  // Ensure selectPersonaVoice favors Voice Replication cleanly when enableVoiceDesign is false
  const repSelected = selectPersonaVoice({
    voiceName: 'Aoede',
    frequency: 'always',
    voiceForVoice: true,
    enableVoiceDesign: false,
    designedVoiceId: 'voice_old_design',
    enableVoiceReplication: true,
    replicatedVoiceId: 'cloud-replica-uuid-991',
  } as PersonaVoiceSettings);
  assert.equal(repSelected.id, 'cloud-replica-uuid-991');
  assert.equal(repSelected.custom, true);

  // Verify standalone ttsHandler parses safely without error
  assert.ok(typeof ttsHandler === 'function');
});

test('1B: outgoing voice caption moves into RLI dropdown & vocal tag modifiers match transcript cleaner', () => {
  assert.equal(cleanSpokenTranscript('Wait (laughs softly) no way!'), 'Wait no way!');
  assert.equal(convertToGeminiVocalTags('Wait (laughs softly) no way!'), 'Wait <laugh> no way!');
  assert.equal(convertToGeminiVocalTags('[sighs quietly] okay fine.'), '<sigh> okay fine.');

  // Verify ChatWindow passes only audioTranscript for outgoing (isMe) messages, passes text as RLI, and hides open voice text
  const chatWindowSrc = readFileSync('components/ChatWindow.tsx', 'utf8');
  assert.match(chatWindowSrc, /transcript=\{isMe \? message\.audioTranscript : \(message\.audioTranscript \|\| message\.text\)\}/);
  assert.match(chatWindowSrc, /rli=\{isMe \? message\.text : undefined\}/);
  assert.match(chatWindowSrc, /const isVoiceBubble = message\.attachment\?\.type === 'audio' \|\| hasVoice;/);

  const playerSrc = readFileSync('components/VoiceNotePlayer.tsx', 'utf8');
  assert.match(playerSrc, />RLI</);
  assert.match(playerSrc, /Role play instructions/);
});

test('1C: diaries & recollections use gemini-4-hydrogen, extend context windows, fallback cleanly, and batch large multi-day logs for Vercel Hobby', async () => {
  assert.equal(DEFAULT_DIARY_MODEL, 'gemini-4-hydrogen');

  // >100 messages in a single day of a multi-day range are now retained up to 400/day
  const denseDays = Array.from({ length: 160 }, (_, idx) => ({
    sender: idx % 2 === 0 ? 'me' : 'other',
    text: `Day1 line ${idx} - unique-marker-${idx}`,
    date: '2026-11-01',
    timestamp: '10:00',
  })).concat([
    { sender: 'me', text: 'Day2 unique marker', date: '2026-11-02', timestamp: '11:00' },
  ]);
  const built = buildDiaryHistoryAndPrompt({ name: 'Maya' }, denseDays, '2026-11-01', '2026-11-02');
  assert.ok(built.prompt.includes('unique-marker-120'), 'Multi-day prompt should preserve >100 messages per day cleanly');

  const diaryCalls: any[] = [];
  let failHydrogenOnce = false;
  const upstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    diaryCalls.push(args);
    if (failHydrogenOnce && args.model === 'gemini-4-hydrogen') {
      throw new Error('Synthetic Hydrogen capacity error');
    }
    return { text: `Entry via ${args.model}` };
  });

  try {
    const persona = { id: 'maya', name: 'Maya' };
    const sampleHistory = [{ sender: 'me', text: 'Walked by the lake', date: '2026-11-01' }];

    // Studio direct path uses gemini-4-hydrogen with 32k output, MEDIUM thinkingLevel, and 120s timeout
    const studioText = await getGeminiDiaryEntry(persona, sampleHistory, '2026-11-01', '2026-11-01', {
      aiProvider: 'studio',
      apiKey: 'synthetic-key',
      selectedModel: 'gemini-3.8-flash',
    } as any);
    assert.equal(studioText, 'Entry via gemini-4-hydrogen');
    assert.equal(diaryCalls[0].model, 'gemini-4-hydrogen');
    assert.equal(diaryCalls[0].config.maxOutputTokens, 32768);
    assert.equal(diaryCalls[0].config.thinkingConfig?.thinkingLevel, 'MEDIUM');
    assert.equal(diaryCalls[0].config.httpOptions.timeout, 120000);

    // Local Vertex and Standalone Vercel /api/gemini/diary paths both use gemini-4-hydrogen with Vercel-safe budget (>24s)
    const vertexLocal = await handleVertexDiary({ persona, messageHistory: sampleHistory, startDate: '2026-11-01', endDate: '2026-11-01' });
    assert.equal(vertexLocal.text, 'Entry via gemini-4-hydrogen');
    assert.equal(diaryCalls[1].model, 'gemini-4-hydrogen');
    assert.equal(diaryCalls[1].config.thinkingConfig?.thinkingLevel, 'MEDIUM');
    assert.ok(diaryCalls[1].config.httpOptions.timeout >= 48000, 'Expected diary timeout well above old 24s cap');

    const endpointRes = await callEndpoint(diaryHandler, { persona, messageHistory: sampleHistory, startDate: '2026-11-01', endDate: '2026-11-01' });
    assert.equal(endpointRes.status, 200);
    assert.equal(endpointRes.result.text, 'Entry via gemini-4-hydrogen');

    // Fallback to gemini-3.8-flash if Hydrogen errors
    failHydrogenOnce = true;
    const fallbackRes = await callEndpoint(diaryHandler, { persona, messageHistory: sampleHistory, startDate: '2026-11-01', endDate: '2026-11-01' });
    assert.equal(fallbackRes.status, 200);
    assert.equal(fallbackRes.result.text, 'Entry via gemini-3.8-flash');
    failHydrogenOnce = false;
  } finally {
    upstream.mock.restore();
  }

  // Multi-batch chronological chapter stitching triggers automatically on >150k char multi-day Vertex requests
  const hugeHistory = Array.from({ length: 12 }, (_, dayIdx) => ({
    sender: 'me',
    text: 'A'.repeat(16000) + ` DAY_${dayIdx + 1}`,
    date: `2026-11-${String(dayIdx + 1).padStart(2, '0')}`,
  }));
  const chapterPayloads: any[] = [];
  const progressSteps: string[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (_url: any, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body || '{}'));
    chapterPayloads.push(parsed);
    return new Response(JSON.stringify({ text: `Synthesized batch ${chapterPayloads.length}` }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  try {
    const stitched = await getGeminiDiaryEntry(
      { name: 'Maya' },
      hugeHistory,
      '2026-11-01',
      '2026-11-12',
      { aiProvider: 'vertex', isVertexUnlocked: true } as any,
      undefined,
      status => progressSteps.push(status)
    );
    assert.ok(chapterPayloads.length >= 3, `Expected multi-batch chapters + final weave, got ${chapterPayloads.length}`);
    assert.equal(stitched, `Synthesized batch ${chapterPayloads.length}`);
    assert.ok(chapterPayloads.at(-1).messageHistory.every((m: any) => m.isEvent === true));
    assert.ok(progressSteps.some(s => s.includes('Synthesizing chapter')));
  } finally {
    fetchMock.mock.restore();
  }
});

test('1D: shared media extractor keeps images, videos, docs, stickers/GIFs only and excludes voice notes and links', () => {
  const sampleChat: Chat = {
    id: 'c1',
    name: 'Maya',
    avatar: 'https://example.com/a.jpg',
    lastMessage: '',
    lastMessageTime: '12:00',
    messages: [
      { id: 'm1', sender: 'me', text: 'Check https://example.com/guide, and https://wassap.test/docs.', timestamp: '10:00', date: '2026-12-01', timestampEpoch: 100 },
      { id: 'm2', sender: 'other', text: '', timestamp: '10:01', date: '2026-12-01', timestampEpoch: 200, mediaId: 'img-1', attachment: { name: 'beach.jpg', data: 'data:image/png;base64,AA==', type: 'image' } },
      { id: 'm3', sender: 'other', text: '', timestamp: '10:02', date: '2026-12-01', timestampEpoch: 300, attachment: { name: 'clip.mp4', data: '', type: 'video', mediaId: 'vid-1' } },
      { id: 'm4', sender: 'me', text: '', timestamp: '10:03', date: '2026-12-01', timestampEpoch: 400, attachment: { name: 'notes.pdf', data: 'data:application/pdf;base64,AA==', type: 'document', size: 2048 } },
      { id: 'm5', sender: 'other', text: '', timestamp: '10:04', date: '2026-12-01', timestampEpoch: 500, isSticker: true, image: 'data:image/png;base64,ST==', attachment: { name: 'Happy', data: '', type: 'image' } },
      { id: 'm6', sender: 'me', text: 'Deleted photo', timestamp: '10:05', date: '2026-12-01', timestampEpoch: 600, isDeleted: true, image: 'data:image/png;base64,NOPE==' },
      { id: 'm7', sender: 'me', text: '', timestamp: '10:06', date: '2026-12-01', timestampEpoch: 700, isGif: true, image: 'https://media.giphy.com/test.gif' },
      { id: 'm8', sender: 'other', text: 'Hey sleepyhead', timestamp: '10:07', date: '2026-12-01', timestampEpoch: 750, mediaId: 'aud-1', attachment: { name: 'Voice Note', data: '', type: 'audio', duration: 9 } },
      { id: 'm9', sender: 'me', text: '*whispering*', timestamp: '10:08', date: '2026-12-01', timestampEpoch: 800, voiceMediaId: 'aud-2', mediaId: 'aud-2', voiceAttachment: { name: 'Voice Note', data: '', type: 'audio', duration: 6 } },
      { id: 'm10', sender: 'me', text: 'Photo + voice', timestamp: '10:09', date: '2026-12-01', timestampEpoch: 900, mediaId: 'img-paired', voiceMediaId: 'aud-3', attachment: { name: 'paired.jpg', data: '', type: 'image', mediaId: 'img-paired' }, voiceAttachment: { name: 'Voice Note', data: '', type: 'audio', duration: 5 } },
    ],
  };

  const summary = collectChatSharedMedia(sampleChat);
  assert.equal(summary.media.length, 3, 'Expected 2 photos (including paired photo) + 1 video, zero voice notes');
  assert.equal(summary.media[0].mediaId, 'img-paired', 'Expected newest paired photo first');
  assert.equal(summary.media[1].isVideo, true);
  assert.equal(summary.docs.length, 1);
  assert.equal(summary.docs[0].fileName, 'notes.pdf');
  assert.equal(summary.stickers.length, 2, 'Expected 1 sticker + 1 GIF');
  assert.equal(summary.totalCount, 6);

  assert.equal(isSafeMediaOrLinkUrl('https://example.com/pic.png'), true);
  assert.equal(isSafeMediaOrLinkUrl('javascript:alert(1)'), false);
  assert.ok(buildDefaultAvatarDataUrl('Maya').startsWith('data:image/svg+xml;utf8,'));
});
