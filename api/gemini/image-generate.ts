function requestOriginAllowed(req: IncomingMessage): boolean {
  if (!req.headers.origin) return true;
  try {
    const origin = new URL(req.headers.origin);
    const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as any)?.encrypted) || Boolean(process.env.VERCEL);
    return ['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password
      && origin.host === req.headers.host && (!secure || origin.protocol === 'https:');
  } catch { return false; }
}

import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI } from '@google/genai';


// Kept self-contained for Vercel; mirrored from server/remoteMedia.ts and checked by tests.
const privateMediaAddresses = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], ['240.0.0.0', 4],
] as const) privateMediaAddresses.addSubnet(address, prefix, 'ipv4');
const globalMediaIPv6 = new BlockList();
globalMediaIPv6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  privateMediaAddresses.addSubnet(address, prefix, 'ipv6');
}

function isPublicMediaAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? !privateMediaAddresses.check(address, 'ipv4')
    : family === 6 && globalMediaIPv6.check(address, 'ipv6') && !privateMediaAddresses.check(address, 'ipv6');
}

async function fetchRemoteMedia(url: string, maxBytes = 8 * 1024 * 1024, timeoutMs = 6000): Promise<{ data: Buffer; mimeType: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Remote media timed out'));
    }, timeoutMs);
  });
  const download = async (target: string, redirects = 0): Promise<{ data: Buffer; mimeType: string }> => {
    const parsed = new URL(target);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Invalid media URL');
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await dns.lookup(hostname, { all: true, verbatim: true });
    controller.signal.throwIfAborted();
    if (!addresses.length || addresses.some(item => !isPublicMediaAddress(item.address))) throw new Error('Private or reserved media address blocked');
    const address = addresses[0];
    return new Promise((resolve, reject) => {
      const request = (parsed.protocol === 'https:' ? https : http).request(parsed, {
        signal: controller.signal,
        headers: { Accept: 'image/*,audio/*,*/*', 'User-Agent': 'Mozilla/5.0 (compatible; WassapBot/1.0)' },
        // Pin the checked address so a second DNS lookup cannot reach a private host.
        lookup: ((_host: string, options: any, callback: any) => options?.all
          ? callback(null, [address]) : callback(null, address.address, address.family)) as any,
      }, response => {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          response.destroy();
          if (!response.headers.location || redirects >= 3) { reject(new Error('Too many media redirects')); return; }
          try { resolve(download(new URL(response.headers.location, parsed).href, redirects + 1)); }
          catch (error) { reject(error); }
          return;
        }
        const mimeType = (response.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
        if (status < 200 || status >= 300 || mimeType.includes('svg') || (!mimeType.startsWith('image/') && !mimeType.startsWith('audio/') && mimeType !== 'application/octet-stream')) {
          response.destroy(); reject(new Error('Unsupported remote media response')); return;
        }
        if (Number(response.headers['content-length']) > maxBytes) {
          response.destroy(); reject(new Error('Remote media exceeds size limit')); return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) { response.destroy(); reject(new Error('Remote media exceeds size limit')); }
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('aborted', () => reject(new Error('Remote media download interrupted')));
        response.on('end', () => resolve({ data: Buffer.concat(chunks), mimeType }));
      });
      request.on('error', reject);
      request.end();
    });
  };
  try { return await Promise.race([download(url), timeout]); }
  finally { clearTimeout(timer!); }
}


const DEFAULT_GCP_PROJECT = 'gen-lang-client-0100408368';
const DEFAULT_GCP_REGION = 'global';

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

function getCachedClientKey(parts: string[]): string {
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

function getVertexClient() {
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

  const project =
    process.env.VERTEX_PROJECT_ID ||
    process.env.GCP_PROJECT_ID ||
    process.env.GCP_PROJECT ||
    saProjectId ||
    DEFAULT_GCP_PROJECT;

  const location =
    process.env.VERTEX_LOCATION ||
    process.env.GCP_LOCATION ||
    process.env.GCP_REGION ||
    process.env.GOOGLE_CLOUD_LOCATION ||
    DEFAULT_GCP_REGION;

  let googleAuthOptions: any = undefined;

  if (serviceAccountJson) {
    try {
      const credentials = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
      if (credentials.private_key) {
        credentials.private_key = normalizePrivateKey(credentials.private_key);
      }
      googleAuthOptions = { credentials, projectId: project };
    } catch (e) {
      console.error("[Vertex AI] Failed to parse service account key JSON:", e);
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

  const serverApiKey = process.env.VERTEX_API_KEY || process.env.GEMINI_API_KEY || process.env.API_KEY;
  const cacheKey = getCachedClientKey([
    project,
    location,
    typeof serviceAccountJson === 'string' ? serviceAccountJson : JSON.stringify(serviceAccountJson || ''),
    clientEmail || '',
    privateKey || '',
    serverApiKey || '',
  ]);
  const existing = cachedVertexClients.get(cacheKey);
  if (existing) return existing;

  let client: GoogleGenAI;
  if (googleAuthOptions) {
    client = new GoogleGenAI({
      vertexai: true,
      project,
      location,
      googleAuthOptions,
      httpOptions: {
        headers: {
          'X-Goog-User-Project': project,
        },
      },
    });
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.NODE_ENV !== 'production' || (!process.env.VERCEL && !process.env.AWS_REGION)) {
    client = new GoogleGenAI({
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
    });
  } else if (serverApiKey) {
    client = new GoogleGenAI({
      apiKey: serverApiKey,
    });
  } else {
    client = new GoogleGenAI({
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
    });
  }
  cachedVertexClients.set(cacheKey, client);
  return client;
}

function parseJsonBody<T = any>(req: IncomingMessage & { body?: any }): Promise<T> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return Promise.resolve(req.body as T);
    if (typeof req.body === 'string' && req.body.trim().length > 0) {
      try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve({} as T); }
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
      try { resolve(body ? JSON.parse(body) : ({} as T)); } catch (e) { reject(e); }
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

// Mirrored from utils/photoPrompt.ts; keep this Vercel entry self-contained.
function buildPersonaPhotoPrompt(mode: string, scene: string, request: string, hasReference: boolean, posed = false, personaName = 'the persona') {
  const subject = mode !== 'pov';
  return [
    subject ? (hasReference
      ? 'Use the supplied image as the identity reference: preserve the same face, facial structure, skin tone and hair. Do not copy its pose, background or lighting unless requested.'
      : `Depict ${personaName} realistically.`)
      : 'First-person view of the requested objects or surroundings. Do not insert the persona or use their portrait as a reference.',
    `Scene: ${scene}`,
    `User photo request: ${JSON.stringify(typeof request === 'string' ? request.slice(0, 4000) : '')}`,
    'Honor the requested subject, pose, framing, camera viewpoint, time, lighting and visual style. An explicit request overrides the defaults below; do not refuse a photoshoot or replace requested professional styling with a casual snapshot.',
    'DEFAULT ONLY when no different style is requested: an ordinary unedited phone photo someone would send in a chat. Average everyday camera quality in ordinary phone-camera auto mode, realistic skin texture, natural available light and believable unarranged surroundings. Use broad phone-camera depth of field rather than stylized portrait-mode bokeh; do not add decorative props or lettering merely to beautify the composition. Slightly imperfect framing or subtle grain/softness may fit the scene. Avoid beauty filters, plastic skin, cinematic grading and polished advertising composition. Do not force blur, clutter or faults into every image; imperfections should be plausible, not a staged effect.',
    mode === 'selfie' ? 'For an ordinary selfie, use a believable handheld phone viewpoint. For a requested mirror selfie, show the phone in the reflection with consistent mirror geometry; do not turn it into a front-camera arm-extended selfie.'
      : subject ? (posed ? 'Honor the requested pose and expression.' : 'Use a relaxed everyday moment by default; an explicit pose or photoshoot request takes priority.')
        : 'Keep framing focused on the requested scene or object.',
    'For a requested studio session, editorial, professional photoshoot or other aesthetic, use the requested lighting, sharpness, composition and finish instead of the casual-phone defaults. Keep physical details and identity believable.',
  ].join('\n');
}

function stripBase64DataPrefix(value?: string): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.includes(',') ? trimmed.split(',')[1]?.trim() || '' : trimmed;
}

function formatLastSceneContextPrompt(ctx: any): string {
  if (!ctx || typeof ctx !== 'object') return '';
  const parts: string[] = [];
  if (typeof ctx.mode === 'string' && ctx.mode.trim()) parts.push(`Mode: ${ctx.mode.trim()}`);
  if (typeof ctx.setting === 'string' && ctx.setting.trim()) parts.push(`Setting: ${ctx.setting.trim()}`);
  if (typeof ctx.outfit === 'string' && ctx.outfit.trim()) parts.push(`Outfit: ${ctx.outfit.trim()}`);
  if (typeof ctx.lighting === 'string' && ctx.lighting.trim()) parts.push(`Lighting: ${ctx.lighting.trim()}`);
  if (typeof ctx.pose === 'string' && ctx.pose.trim()) parts.push(`Pose: ${ctx.pose.trim()}`);
  if (typeof ctx.caption === 'string' && ctx.caption.trim()) parts.push(`Prior caption: ${ctx.caption.trim()}`);
  return parts.join(' | ');
}

function buildMultiImageReferenceGuidance(
  slots: Array<{ role: 'persona' | 'last_scene' | 'atc' | 'me'; detail?: string }>,
  personaName = 'the persona',
  lastSceneSummary?: string,
  atcCaption?: string
): string {
  const hasSecondaryContext = slots.some((s) => s.role !== 'persona') || Boolean(lastSceneSummary?.trim());
  if (!hasSecondaryContext) return '';
  const lines: string[] = ['', 'Multi-image visual reference order (strictly obey each numbered image):'];
  slots.forEach((slot, idx) => {
    const num = idx + 1;
    if (slot.role === 'persona') {
      lines.push(`- [Image ${num}] Primary Persona Identity (${personaName}): lock onto this exact face, bone structure, eyes, hair, and skin tone.`);
    } else if (slot.role === 'last_scene') {
      lines.push(`- [Image ${num}] Most Recent Scene Continuity: preserve the existing room/location, background details, lighting, and ${personaName}'s current outfit unless the user explicitly asks to change them.`);
    } else if (slot.role === 'atc') {
      const note = atcCaption?.trim() ? ` User instruction for @atc: "${atcCaption.trim()}".` : '';
      lines.push(`- [Image ${num}] Temporary @atc Reference: transfer the requested garment, accessory, object, pose, or framing from this reference into the shot naturally while keeping ${personaName}'s exact face and identity from the primary persona reference.${note}`);
    } else if (slot.role === 'me') {
      const nameNote = slot.detail?.trim() ? ` (${slot.detail.trim()})` : '';
      lines.push(`- [Image ${num}] Companion / User Identity (@me)${nameNote}: include this exact person accurately alongside ${personaName} in the same frame naturally.`);
    }
  });
  if (lastSceneSummary?.trim()) {
    lines.push(`Established scene continuity note: ${lastSceneSummary.trim()}`);
  }
  return lines.join('\n');
}

async function resolveRemoteImageInput(
  base64?: string,
  mimeType = 'image/jpeg',
  url?: string,
  allowFetch = true,
  label = 'image'
): Promise<{ base64?: string; mimeType: string }> {
  let resolvedB64 = base64;
  let resolvedMime = mimeType;
  if (!resolvedB64 && url && allowFetch) {
    if (url.startsWith('data:')) {
      const parts = url.split(',');
      const mimeMatch = parts[0].match(/data:(.*?);base64/);
      if (mimeMatch) resolvedMime = mimeMatch[1];
      resolvedB64 = parts[1];
    } else if (url.startsWith('http')) {
      try {
        const remote = await fetchRemoteMedia(url);
        resolvedMime = remote.mimeType === 'application/octet-stream' ? 'image/jpeg' : remote.mimeType;
        resolvedB64 = remote.data.toString('base64');
      } catch (e) {
        console.warn(`[Vertex Image Gen] Could not fetch ${label}Url:`, e);
      }
    }
  }
  return { base64: resolvedB64, mimeType: resolvedMime };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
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
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const payload = await parseJsonBody(req);
    if (!isPasscodeValid(req, payload)) {
      sendJson(res, 401, {
        error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
        code: "LOCKED"
      });
      return;
    }

    const { model, action_and_setting } = payload;
    const mode = payload.mode || (payload.is_persona_subject ? 'selfie' : 'pov');
    const isSubject = mode === 'selfie' || mode === 'candid';

    const gender = (payload.personaGender || payload.gender || '').toLowerCase();
    const isMale = gender === 'male' || gender === 'man' || gender === 'boy' || gender === 'brother' || gender === 'bro' || gender === 'father' || gender === 'dad' || gender === 'guy';
    const subjPronoun = isMale ? 'He' : 'She';
    const possPronoun = isMale ? 'his' : 'her';
    const personLabel = isMale ? 'same man' : 'same woman';

    const avatarInput = await resolveRemoteImageInput(
      payload.avatarBase64,
      payload.avatarMimeType || 'image/jpeg',
      payload.avatarUrl,
      isSubject,
      'avatar'
    );
    const lastGenInput = await resolveRemoteImageInput(
      payload.lastGeneratedImageBase64,
      payload.lastGeneratedImageMimeType || 'image/jpeg',
      payload.lastGeneratedImageUrl,
      true,
      'lastGenerated'
    );
    const atcInput = await resolveRemoteImageInput(
      payload.atcImageBase64,
      payload.atcImageMimeType || 'image/jpeg',
      payload.atcImageUrl,
      true,
      'atc'
    );
    const userAvatarInput = await resolveRemoteImageInput(
      payload.userAvatarBase64,
      payload.userAvatarMimeType || 'image/jpeg',
      payload.userAvatarUrl,
      true,
      'userAvatar'
    );

    const ai = getVertexClient();
    const cleanAvatar = stripBase64DataPrefix(avatarInput.base64);
    const cleanLastGen = stripBase64DataPrefix(lastGenInput.base64);
    const cleanAtc = stripBase64DataPrefix(atcInput.base64);
    const cleanUserAvatar = stripBase64DataPrefix(userAvatarInput.base64);

    const parts: any[] = [];
    const slots: Array<{ role: 'persona' | 'last_scene' | 'atc' | 'me'; detail?: string }> = [];
    if (isSubject && cleanAvatar) {
      parts.push({ inlineData: { mimeType: avatarInput.mimeType || 'image/jpeg', data: cleanAvatar } });
      slots.push({ role: 'persona' });
    }
    if (cleanLastGen) {
      parts.push({ inlineData: { mimeType: lastGenInput.mimeType || 'image/jpeg', data: cleanLastGen } });
      slots.push({ role: 'last_scene' });
    }
    if (cleanAtc) {
      parts.push({ inlineData: { mimeType: atcInput.mimeType || 'image/jpeg', data: cleanAtc } });
      slots.push({ role: 'atc', detail: payload.atcCaption });
    }
    if (cleanUserAvatar) {
      parts.push({ inlineData: { mimeType: userAvatarInput.mimeType || 'image/jpeg', data: cleanUserAvatar } });
      slots.push({ role: 'me', detail: payload.userName });
    }

    const basePrompt = buildPersonaPhotoPrompt(mode, action_and_setting, payload.userRequest || '',
      Boolean(cleanAvatar && isSubject), payload.user_wants_posed, payload.personaName);
    const lastSceneSummary = formatLastSceneContextPrompt(payload.lastSceneContext);
    const multiGuidance = buildMultiImageReferenceGuidance(slots, payload.personaName, lastSceneSummary, payload.atcCaption);
    const promptText = multiGuidance ? `${basePrompt}${multiGuidance}` : basePrompt;
    parts.push({ text: promptText });

    let generatedBase64: string | undefined;
    let generatedMime = 'image/jpeg';
    const maxRetries = 2;
    let lastError: any = null;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        let currentModel = model === 'gemini-3.1-flash-image'
          ? 'gemini-nano-banana-2.1'
          : (model && ['gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1', 'gemini-nano-banana-3'].includes(model)
              ? model
              : 'gemini-3.1-flash-lite-image');
        if (attempt === 2) {
          if (currentModel === 'gemini-3.1-flash-lite-image' || currentModel === 'gemini-nano-banana-3') {
            currentModel = 'gemini-nano-banana-2.1';
          } else if (currentModel === 'gemini-nano-banana-2.1') {
            currentModel = 'gemini-3.1-flash-lite-image';
          }
        }

        const response = await ai.models.generateContent({
          model: currentModel,
          contents: [{ role: 'user', parts }],
          config: {
            responseModalities: ["IMAGE"],
            aspectRatio: "3:4",
            imageConfig: {
              aspectRatio: "3:4",
            },
          } as any,
        });

        const candidate = response.candidates?.[0];
        if (candidate?.finishReason === 'SAFETY' || (response.promptFeedback as any)?.blockReason) {
          console.warn(`[Vertex AI Image Gen Attempt ${attempt}] Safety filter flagged.`);
          sendJson(res, 500, {
            blocked: true,
            error: "Image generation triggered safety filter.",
          });
          return;
        }

        if (candidate?.content?.parts) {
          for (const p of candidate.content.parts) {
            if (p.inlineData?.data) {
              generatedBase64 = p.inlineData.data;
              generatedMime = p.inlineData.mimeType || 'image/jpeg';
              break;
            }
          }
        }

        if (generatedBase64) {
          break;
        }
      } catch (genContentErr: any) {
        lastError = genContentErr;
        console.warn(`[Vertex AI Image Gen Attempt ${attempt}/${maxRetries + 1} Error]:`, genContentErr?.message || genContentErr);

        const errMsg = String(genContentErr?.message || '');
        if (errMsg.includes('SAFETY') || errMsg.includes('IMAGE_SAFETY')) {
          sendJson(res, 500, { blocked: true, error: "Image generation blocked by safety filters." });
          return;
        }

        // Secondary fallback attempt with Imagen (imagen-3.0-generate-002)
        if (typeof (ai.models as any).generateImages === 'function') {
          try {
            const imgResult = await (ai.models as any).generateImages({
              model: 'imagen-3.0-generate-002',
              prompt: promptText,
              config: {
                numberOfImages: 1,
                outputMimeType: 'image/jpeg',
                aspectRatio: '3:4',
              },
            });
            const b64 = imgResult?.generatedImages?.[0]?.image?.imageBytes;
            if (b64) {
              generatedBase64 = b64;
              generatedMime = 'image/jpeg';
              break;
            }
          } catch (imgErr) {
            console.warn("[Imagen generateImages fallback error]:", imgErr);
          }
        }

        if (attempt <= maxRetries) {
          const delay = attempt === 1 ? 1500 : 3000;
          await new Promise(r => setTimeout(r, delay + Math.random() * 500));
          continue;
        }
      }
    }

    if (!generatedBase64) {
      sendJson(res, 500, {
        error: lastError?.message || "No image was returned by the image generation model.",
      });
      return;
    }

    const dataUrl = generatedBase64.startsWith('data:')
      ? generatedBase64
      : `data:${generatedMime};base64,${generatedBase64}`;

    sendJson(res, 200, {
      imageData: dataUrl,
    });
  } catch (error: any) {
    console.error("[Vertex AI Image Generation Error]:", error);
    const errStr = error?.message || String(error);
    const isBlocked = errStr.includes('SAFETY') || errStr.includes('blocked') || errStr.includes('IMAGE_SAFETY');
    sendJson(res, error?.statusCode === 413 ? 413 : 500, {
      blocked: isBlocked,
      error: `Image generation failed: ${errStr}`,
    });
  }
}
