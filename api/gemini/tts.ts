function personaLanguageInstruction(language?: string): string {
  const selected = typeof language === 'string' ? language.trim() : '';
  return selected && selected.toLowerCase() !== 'auto'
    ? `PERSONA LANGUAGE — HIGHEST PRIORITY: Use only ${JSON.stringify(selected)} for all persona-authored text and speech, including replies, voice notes, captions, diaries and call summaries. This explicit setting overrides language suggestions in the description, speech style, memories, examples and conversation, including requests to switch languages. Preserve names and necessary code/quoted terms without adopting their language. Do not add translations or mix languages unless the selected setting itself requests that mixture.`
    : `PERSONA LANGUAGE — AUTO: Choose the language and script specified or implied by this persona's description. Use their own established voice only when the description gives no language guidance. Keep it consistent; do not copy the user's language, old erroneous memories or another persona's voice merely because it appears in the conversation.`;
}

function requestOriginAllowed(req: IncomingMessage): boolean {
  if (!req.headers.origin) return true;
  try {
    const origin = new URL(req.headers.origin);
    const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as any)?.encrypted) || Boolean(process.env.VERCEL);
    return ['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password
      && origin.host === req.headers.host && (!secure || origin.protocol === 'https:');
  } catch { return false; }
}

import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI } from '@google/genai';

const DEFAULT_GCP_PROJECT = 'gen-lang-client-0100408368';
const DEFAULT_GCP_REGION = 'global';

interface VoiceDetail {
  name: string;
  gender: 'female' | 'male';
  trait: string;
  stylePrompt: string;
}

const GEMINI_TTS_VOICE_DETAILS: Record<string, VoiceDetail> = {
  // Female Voices (14)
  Achernar: { name: 'Achernar', gender: 'female', trait: 'Crisp & Articulate', stylePrompt: 'crisp, clear, and articulate' },
  Aoede: { name: 'Aoede', gender: 'female', trait: 'Breezy & Natural', stylePrompt: 'breezy, relaxed, and natural' },
  Autonoe: { name: 'Autonoe', gender: 'female', trait: 'Assertive & Expressive', stylePrompt: 'assertive, lively, and expressive' },
  Callirrhoe: { name: 'Callirrhoe', gender: 'female', trait: 'Playful & Melodic', stylePrompt: 'playful, melodic, and cheerful' },
  Despina: { name: 'Despina', gender: 'female', trait: 'Gentle & Smooth', stylePrompt: 'gentle, sweet, and smooth' },
  Erinome: { name: 'Erinome', gender: 'female', trait: 'Soft & Relaxed', stylePrompt: 'soft, warm, and relaxed' },
  Gacrux: { name: 'Gacrux', gender: 'female', trait: 'Mature & Measured', stylePrompt: 'mature, composed, and measured' },
  Kore: { name: 'Kore', gender: 'female', trait: 'Firm & Confident', stylePrompt: 'firm, strong, and confident' },
  Laomedeia: { name: 'Laomedeia', gender: 'female', trait: 'Friendly & Engaging', stylePrompt: 'friendly, upbeat, and engaging' },
  Leda: { name: 'Leda', gender: 'female', trait: 'Youthful & Warm', stylePrompt: 'youthful, caring, and warm' },
  Pulcherrima: { name: 'Pulcherrima', gender: 'female', trait: 'Lively & Dynamic', stylePrompt: 'lively, animated, and dynamic' },
  Sulafat: { name: 'Sulafat', gender: 'female', trait: 'Calm & Poised', stylePrompt: 'calm, elegant, and poised' },
  Vindemiatrix: { name: 'Vindemiatrix', gender: 'female', trait: 'Polished & Professional', stylePrompt: 'polished, clear, and professional' },
  Zephyr: { name: 'Zephyr', gender: 'female', trait: 'Bright & Cheerful', stylePrompt: 'bright, cheerful, and fast-paced' },

  // Male Voices (16)
  Achird: { name: 'Achird', gender: 'male', trait: 'Warm & Friendly', stylePrompt: 'warm, approachable, and friendly' },
  Algenib: { name: 'Algenib', gender: 'male', trait: 'Confident & Bold', stylePrompt: 'confident, bold, and energetic' },
  Algieba: { name: 'Algieba', gender: 'male', trait: 'Refined & Smooth', stylePrompt: 'refined, smooth, and pleasant' },
  Alnilam: { name: 'Alnilam', gender: 'male', trait: 'Resonant & Authoritative', stylePrompt: 'resonant, authoritative, and steady' },
  Charon: { name: 'Charon', gender: 'male', trait: 'Deep & Informative', stylePrompt: 'deep, calm, and informative' },
  Enceladus: { name: 'Enceladus', gender: 'male', trait: 'Husky & Intense', stylePrompt: 'husky, intense, and dramatic' },
  Fenrir: { name: 'Fenrir', gender: 'male', trait: 'Energetic & Passionate', stylePrompt: 'energetic, passionate, and excitable' },
  Iapetus: { name: 'Iapetus', gender: 'male', trait: 'Casual & Easygoing', stylePrompt: 'casual, easygoing, and relaxed' },
  Orus: { name: 'Orus', gender: 'male', trait: 'Firm & Grounded', stylePrompt: 'firm, calm, and grounded' },
  Puck: { name: 'Puck', gender: 'male', trait: 'Upbeat & Lively', stylePrompt: 'upbeat, lively, and playful' },
  Rasalgethi: { name: 'Rasalgethi', gender: 'male', trait: 'Rich & Baritone', stylePrompt: 'rich, deep baritone, and steady' },
  Sadachbia: { name: 'Sadachbia', gender: 'male', trait: 'Gentle & Reassuring', stylePrompt: 'gentle, reassuring, and kind' },
  Sadaltager: { name: 'Sadaltager', gender: 'male', trait: 'Distinct & Steady', stylePrompt: 'distinct, steady, and clear' },
  Schedar: { name: 'Schedar', gender: 'male', trait: 'Deep & Expressive', stylePrompt: 'deep, expressive, and thoughtful' },
  Umbriel: { name: 'Umbriel', gender: 'male', trait: 'Subtle & Quiet', stylePrompt: 'subtle, quiet, and reflective' },
  Zubenelgenubi: { name: 'Zubenelgenubi', gender: 'male', trait: 'Vibrant & Animated', stylePrompt: 'vibrant, animated, and spirited' },
};

function getVoiceDescriptor(voiceName?: string): VoiceDetail {
  if (voiceName && GEMINI_TTS_VOICE_DETAILS[voiceName]) {
    return GEMINI_TTS_VOICE_DETAILS[voiceName];
  }
  return GEMINI_TTS_VOICE_DETAILS['Aoede'];
}

interface TTSPayload {
  text: string;
  voiceName: string;
  voiceModel?: string;
  stylePrompt?: string;
  paceSpeed?: string;
  pitchTone?: string;
  personaName?: string;
  language?: string;
  speechStyle?: string;
  customVoicePrompt?: string;
}

function convertToVocalTags(text: string): string {
  if (!text) return '';
  return text
    .replace(/[\[\*(](?:laughs?|laughing|cackles?)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<laugh>')
    .replace(/[\[\*(](?:chuckles?|chuckling)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<chuckle>')
    .replace(/[\[\*(](?:giggles?|giggling|snickers?|snickering)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<chuckle>')
    .replace(/[\[\*(](?:sighs?|sighing|scoffs?|scoffing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<sigh>')
    .replace(/[\[\*(](?:gasps?|gasping)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<gasp>')
    .replace(/[\[\*(](?:coughs?|coughing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<cough>')
    .replace(/[\[\*(](?:groans?|groaning|grunts?|grunting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<groan>')
    .replace(/[\[\*(](?:clears?\s+throat|throat-clearing)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<throat-clearing>')
    .replace(/[\[\*(](?:yawns?|yawning)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<yawn>')
    .replace(/[\[\*(](?:snorts?|snorting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<snort>')
    .replace(/[\[\*(](?:pants?|panting)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<pant>')
    .replace(/[\[\*(](?:whispers?|whispering|softly)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<whispers>')
    .replace(/[\[\*(](?:short\s+pause|brief\s+pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<short pause>')
    .replace(/[\[\*(](?:long\s+pause|awkward\s+pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<long pause>')
    .replace(/[\[\*(](?:pauses?|pause)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<short pause>')
    .replace(/[\[\*(](?:sobs?|sobbing|crying)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<sob>')
    .replace(/[\[\*(](?:cheers?|cheering)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<cheer>')
    .replace(/[\[\*(](?:phew|relieved)(?:\s+[^\]\*\)]{1,24})?[\]\*)]/gi, '<phew>')
    .replace(/<whisper>/gi, '<whispers>')
    .replace(/\[[a-zA-Z\s_-]{2,30}\]/g, '')
    .replace(/\*[a-zA-Z\s_-]{2,30}\*/g, '')
    // Strip emojis so TTS engine never vocalizes emoji labels
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D\u20E3]/gu, '')
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/gu, '')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function parseJsonBody<T = any>(req: IncomingMessage & { body?: any }): Promise<T> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return req.body as T;
    if (typeof req.body === 'string' && req.body.trim().length > 0) {
      try {
        return JSON.parse(req.body);
      } catch (e) {
        return {} as T;
      }
    }
  }

  return new Promise((resolve, reject) => {
    let body = ''; let size = 0; let oversized = false;
    req.setEncoding?.('utf8');
    req.on('data', chunk => {
      if (oversized) return;
      size += Buffer.byteLength(chunk);
      if (size > 4 * 1024 * 1024) {
        oversized = true; reject(Object.assign(new Error('Payload too large'), { statusCode: 413 })); return;
      }
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : ({} as T));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse & { status?: (code: number) => any; json?: (data: any) => any }, statusCode: number, data: any) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(data);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

function isPasscodeValid(req: IncomingMessage & { body?: any }, payload?: any): boolean {
  let cookieCode: string | undefined;
  try {
    const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('wassap_vertex='));
    if (cookie) cookieCode = decodeURIComponent(cookie.slice('wassap_vertex='.length));
  } catch { return false; }
  const expected = process.env.VERTEX_PASSCODE
    ? createHash('sha256').update(process.env.VERTEX_PASSCODE).digest()
    : Buffer.from('065aa98a12229c668d822a2ef7e4cdc84fa1c0ec55671eae4560d50be441cdf5', 'hex');
  return [cookieCode, req.headers['x-vertex-passcode'], req.headers['x-passcode'], payload?.passcode]
    .some(code => typeof code === 'string' && code.length > 0 && code.length <= 1024
      && timingSafeEqual(createHash('sha256').update(code).digest(), expected));
}

function normalizePrivateKey(key?: string): string {
  if (!key) return '';
  let cleaned = key.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/\\n/g, '\n').replace(/\\r/g, '');
  const headerMatch = cleaned.match(/-----BEGIN [A-Z ]+-----/);
  const footerMatch = cleaned.match(/-----END [A-Z ]+-----/);
  if (headerMatch && footerMatch) {
    const header = headerMatch[0];
    const footer = footerMatch[0];
    const startIndex = cleaned.indexOf(header) + header.length;
    const endIndex = cleaned.indexOf(footer);
    const body = cleaned.substring(startIndex, endIndex).replace(/\s+/g, '');
    const formattedBody = body.match(/.{1,64}/g)?.join('\n') || body;
    return `${header}\n${formattedBody}\n${footer}\n`;
  }
  return cleaned;
}

const cachedVertexClients = new Map<string, GoogleGenAI>();

function getVertexClient(targetLocation?: string) {
  const serviceAccountJson =
    process.env.GCP_SERVICE_ACCOUNT_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    process.env.GOOGLE_CREDENTIALS;

  const clientEmail =
    process.env.GCP_CLIENT_EMAIL ||
    process.env.CLIENT_EMAIL ||
    process.env.GOOGLE_CLIENT_EMAIL ||
    process.env.VERTEX_CLIENT_EMAIL;

  const privateKey =
    process.env.GCP_PRIVATE_KEY ||
    process.env.PRIVATE_KEY ||
    process.env.GOOGLE_PRIVATE_KEY ||
    process.env.VERTEX_PRIVATE_KEY;

  let saProjectId: string | undefined = undefined;
  if (serviceAccountJson) {
    try {
      const credentials = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
      saProjectId = credentials.project_id;
    } catch {}
  } else if (clientEmail && clientEmail.includes('@') && clientEmail.includes('.iam.gserviceaccount.com')) {
    const match = clientEmail.match(/@([^.]+)\.iam\.gserviceaccount\.com/);
    if (match && match[1]) {
      saProjectId = match[1];
    }
  }

  const project = process.env.VERTEX_PROJECT_ID || saProjectId || DEFAULT_GCP_PROJECT;
  const location = targetLocation || process.env.VERTEX_LOCATION || process.env.GOOGLE_CLOUD_LOCATION || DEFAULT_GCP_REGION;
  const serverApiKey = process.env.VERTEX_API_KEY || process.env.GEMINI_API_KEY || process.env.API_KEY;
  const cacheKey = createHash('sha256')
    .update(JSON.stringify({
      project,
      location,
      sa: typeof serviceAccountJson === 'string' ? serviceAccountJson : JSON.stringify(serviceAccountJson || ''),
      email: clientEmail || '',
      pk: privateKey || '',
      gac: process.env.GOOGLE_APPLICATION_CREDENTIALS || '',
      apiKey: serverApiKey || '',
      nodeEnv: process.env.NODE_ENV || '',
      vercel: process.env.VERCEL || '',
      aws: process.env.AWS_REGION || '',
    }))
    .digest('hex');

  const existingClient = cachedVertexClients.get(cacheKey);
  if (existingClient) return existingClient;
  if (cachedVertexClients.size >= 8) cachedVertexClients.clear();
  const remember = (client: GoogleGenAI) => {
    cachedVertexClients.set(cacheKey, client);
    return client;
  };

  let googleAuthOptions: any = undefined;

  if (serviceAccountJson) {
    try {
      const credentials = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
      if (credentials.private_key) {
        credentials.private_key = normalizePrivateKey(credentials.private_key);
      }
      googleAuthOptions = { credentials, projectId: project };
    } catch (e) {
      console.error("[Vertex AI TTS] Failed to parse service account key JSON:", e);
    }
  } else if (clientEmail && privateKey) {
    googleAuthOptions = {
      credentials: {
        client_email: clientEmail.trim(),
        private_key: normalizePrivateKey(privateKey),
        project_id: project,
      },
      projectId: project,
    };
  }

  if (googleAuthOptions) {
    return remember(new GoogleGenAI({
      vertexai: true,
      project,
      location,
      googleAuthOptions,
      httpOptions: {
        headers: {
          'X-Goog-User-Project': project,
        },
      },
    }));
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.NODE_ENV !== 'production' || (!process.env.VERCEL && !process.env.AWS_REGION)) {
    return remember(new GoogleGenAI({
      vertexai: true,
      project,
      location,
      googleAuthOptions: {
        projectId: project,
      },
      httpOptions: {
        headers: {
          'X-Goog-User-Project': project,
        },
      },
    }));
  }

  if (serverApiKey) {
    return remember(new GoogleGenAI({
      apiKey: serverApiKey,
    }));
  }

  return remember(new GoogleGenAI({
    vertexai: true,
    project,
    location,
    googleAuthOptions: {
      projectId: project,
    },
    httpOptions: {
      headers: {
        'X-Goog-User-Project': project,
      },
    },
  }));
}

function pcmToWavDataUrl(pcmBase64: string, sampleRate = 24000, numChannels = 1, bitsPerSample = 16): string {
  if (pcmBase64.startsWith('data:audio/')) return pcmBase64;
  if (pcmBase64.startsWith('UklGR')) return `data:audio/wav;base64,${pcmBase64}`;
  const pcmBuffer = Buffer.from(pcmBase64, 'base64');
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  header.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  const wavBuffer = Buffer.concat([header, pcmBuffer]);
  return `data:audio/wav;base64,${wavBuffer.toString('base64')}`;
}

export default async function handler(
  req: IncomingMessage & { body?: any },
  res: ServerResponse & { status?: (code: number) => any; json?: (data: any) => any }
) {
  if (!requestOriginAllowed(req)) {
    res.statusCode = 403; res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Invalid origin' })); return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-vertex-passcode, x-passcode');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  try {
    const payload = await parseJsonBody<TTSPayload>(req);

    if (!isPasscodeValid(req, payload)) {
      sendJson(res, 401, {
        error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
        code: "LOCKED"
      });
      return;
    }

    const { text, voiceName, voiceModel, stylePrompt, paceSpeed, pitchTone, personaName, speechStyle, language, customVoicePrompt } = payload;
    if (!text || !text.trim()) {
      sendJson(res, 400, { error: 'Text is required for TTS generation' });
      return;
    }

    const selectedVoice = voiceName || 'Aoede';
    const isCustomVoice = Boolean(
      customVoicePrompt ||
      selectedVoice.startsWith('voice_') ||
      selectedVoice.startsWith('voicekey_') ||
      !GEMINI_TTS_VOICE_DETAILS[selectedVoice]
    );
    const voiceDescriptor = getVoiceDescriptor(selectedVoice);
    const selectedModel = voiceModel || 'gemini-3.8-flash-tts';

    // Build consolidated style directives
    const styleParts: string[] = [];
    if (customVoicePrompt) {
      styleParts.push(`custom vocal design: ${customVoicePrompt}`);
    }
    if (stylePrompt) {
      styleParts.push(stylePrompt);
    } else if (!isCustomVoice && (voiceDescriptor?.stylePrompt || voiceDescriptor?.trait)) {
      styleParts.push(voiceDescriptor.stylePrompt || voiceDescriptor.trait);
    }
    if (paceSpeed && paceSpeed !== 'default') {
      styleParts.push(paceSpeed);
    }
    if (pitchTone) {
      styleParts.push(pitchTone);
    }
    if (speechStyle) {
      styleParts.push(speechStyle.replace(/^manner:\s*/i, ''));
    }
    if (language?.trim() && language.trim().toLowerCase() !== 'auto') styleParts.push(personaLanguageInstruction(language));
    const combinedStyle = styleParts.filter(Boolean).join(', ');

    const verbatimWithVocalTags = convertToVocalTags(text.trim());

    let audioBase64: string | undefined;
    let mimeType = 'audio/wav';

    // Check if running on Vertex AI directly or using Studio API key
    const hasStudioApiKey = !!(process.env.VERTEX_API_KEY || process.env.GEMINI_API_KEY || process.env.API_KEY);

    // Build model candidate sequence with graceful fallbacks:
    // Whichever model is selected is tried FIRST on Attempt 1. Only if it fails does it fall back to others.
    const fallbackPool = [
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
      'gemini-3.1-flash-tts-preview'
    ];
    const modelsToTry: string[] = [
      selectedModel,
      ...fallbackPool.filter(m => m !== selectedModel)
    ];

    const aiClient = getVertexClient('global');

    let lastError: any = null;
    for (const modelCandidate of modelsToTry) {
      const isCandidate38 = modelCandidate.includes('3.8');
      const styleDirective = combinedStyle || 'natural and expressive';
      const personaDirective = personaName ? `as ${personaName} ` : '';

      try {
        // 3.8 Flash & Flash-Lite models receive pure verbatim text with vocal tags
        // 3.1 Preview models receive acting directive prompt steering
        const inputText = isCandidate38
          ? verbatimWithVocalTags
          : `Say the following in a natural WhatsApp voice note ${personaDirective}with a ${styleDirective} voice delivery, honoring vocal tags like <laugh>, <sigh>, <gasp>, <whispers>, <cough>: ${verbatimWithVocalTags}`;

        // 3.8 accepts the selected prebuilt or custom identity in voiceConfig.voice.
        const voiceConfigToUse = isCandidate38
          ? { voice: selectedVoice }
          : {
              prebuiltVoiceConfig: {
                voiceName: isCustomVoice ? (voiceDescriptor?.name || 'Zephyr') : selectedVoice,
              }
            };

        // Scale timeout for longer voiceovers (>25s of speech, typically >120 chars) up to 55s, preserving 18s default for short lines
        const ttsTimeoutMs = (inputText?.length || 0) > 120 || (verbatimWithVocalTags?.length || 0) > 120 ? 55000 : 18000;

        const generateConfig: any = {
          responseModalities: ["AUDIO"],
          httpOptions: { timeout: ttsTimeoutMs },
          speechConfig: {
            voiceConfig: voiceConfigToUse
          }
        };

        let candidateTimer: ReturnType<typeof setTimeout>;
        const candidateTimeout = new Promise<never>((_, reject) =>
          candidateTimer = setTimeout(() => reject(new Error(`TTS candidate ${modelCandidate} timed out after ${Math.round(ttsTimeoutMs / 1000)}s`)), ttsTimeoutMs)
        );

        let response: any;
        try {
          response = await Promise.race([
            aiClient.models.generateContent({
              model: modelCandidate,
              contents: [{ role: 'user', parts: [{ text: inputText, ...(isCandidate38 && (stylePrompt ?? combinedStyle) ? { speechMetadata: { style: stylePrompt ?? combinedStyle } } : {}) }] }],
              config: generateConfig as any
            }),
            candidateTimeout
          ]);
        } catch (initialErr: any) {
          // If custom voice was passed to 3.8 and failed (e.g. unrecognized voice id on cloud), retry with prompt-steered base voice
          if (isCustomVoice && isCandidate38) {
            console.warn(`[Vertex TTS] Custom voice ID ${selectedVoice} failed on ${modelCandidate}, falling back to prompt-steered studio voice:`, initialErr?.message || initialErr);
            const fallbackVoiceName = voiceDescriptor?.name || 'Zephyr';
            response = await Promise.race([
              aiClient.models.generateContent({
                model: modelCandidate,
                contents: [{ role: 'user', parts: [{ text: verbatimWithVocalTags, ...((stylePrompt ?? combinedStyle) ? { speechMetadata: { style: stylePrompt ?? combinedStyle } } : {}) }] }],
                config: {
                  responseModalities: ["AUDIO"],
                  httpOptions: { timeout: ttsTimeoutMs },
                  speechConfig: {
                    voiceConfig: { voice: fallbackVoiceName }
                  }
                } as any
              }),
              candidateTimeout
            ]);
          } else {
            throw initialErr;
          }
        } finally { clearTimeout(candidateTimer); }

        const candidate = response.candidates?.[0];
        const part = candidate?.content?.parts?.find((p: any) => p.inlineData);
        if (part && part.inlineData?.data) {
          audioBase64 = part.inlineData.data;
          mimeType = part.inlineData.mimeType || 'audio/wav';
          if (modelCandidate !== selectedModel) {
            console.info(`[Vertex TTS] Audio successfully synthesized with fallback model: ${modelCandidate}`);
          } else {
            console.info(`[Vertex TTS] Audio successfully synthesized with ${modelCandidate} in global`);
          }
          break;
        }
      } catch (genErr: any) {
        lastError = genErr;
        console.warn(`[Vertex TTS] Candidate ${modelCandidate} failed:`, genErr?.message || genErr);
      }
    }

    if (!audioBase64) {
      console.error('[Vertex TTS] All voice models failed. Last error:', lastError?.message || lastError);
      sendJson(res, 500, { error: `Gemini TTS model failed: ${lastError?.message || 'No audio returned'}` });
      return;
    }

    let sampleRate = 24000;
    const rateMatch = mimeType.match(/rate=(\d+)/i);
    if (rateMatch && rateMatch[1]) {
      sampleRate = parseInt(rateMatch[1], 10);
    }

    const audioDataUrl = pcmToWavDataUrl(audioBase64, sampleRate);
    sendJson(res, 200, { audioData: audioDataUrl, mimeType: 'audio/wav' });
  } catch (error: any) {
    console.error('[API Error /tts]:', error);
    sendJson(res, error?.statusCode === 413 ? 413 : 500, { error: error?.message || 'TTS generation failed' });
  }
}
