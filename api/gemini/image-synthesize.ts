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

const EVERYDAY_PHOTO_ACTIVITIES = [
  "Brewing pour-over coffee or tea at the kitchen counter with a ceramic mug",
  "Curled up on a couch reading a paperback book under warm ambient lamp light",
  "Sitting at a table with over-ear headphones on, listening to music",
  "Sketching or writing in a journal with a pen in a cozy room",
  "Watering an indoor potted plant near a window",
  "Petting a cat or dog sitting beside them on the rug",
  "Holding a warm ceramic mug with both hands, looking out the window",
  "Sipping an iced matcha or bubble tea through a straw",
  "Enjoying a warm croissant or pastry at a small cafe table",
  "Eating noodles or a snack bowl at a casual kitchen counter",
  "Peeling an orange or fruit at the dining table with a half-smile",
  "Opening the fridge slightly mid-snack search under cool kitchen interior light",
  "Sitting cross-legged on the floor organizing notebooks by a low bedside lamp",
  "Working at a study desk with open notebook, pens, and laptop",
  "Reviewing handwritten notes with highlighters spread out",
  "Walking down a convenience store or market aisle holding a shopping basket",
  "Sitting cross-legged on the lawn in a park with sunglasses",
  "Leaning casually against a balcony or terrace railing taking in the breeze",
  "Taking a casual mirror selfie in an elevator or hallway mirror with their phone",
  "Propping phone against a mug on the table for a relaxed front-camera shot",
  "Checking a phone notification with an amused smile while leaning back on the couch",
  "Snapping a quick spontaneous front-camera selfie with messy casual hair",
];

function getSuggestedActivitiesSample(count: number = 7): string[] {
  const shuffled = [...EVERYDAY_PHOTO_ACTIVITIES].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, count);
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

function buildImageSynthesisContinuityBlock(continuityOptions: any): string {
  if (!continuityOptions || typeof continuityOptions !== 'object') return '';
  const sections: string[] = [];
  if (continuityOptions.sessionLocation?.trim() || continuityOptions.sessionCompany?.trim()) {
    const loc = continuityOptions.sessionLocation?.trim() ? `Location: ${continuityOptions.sessionLocation.trim()}` : '';
    const comp = continuityOptions.sessionCompany?.trim() ? `Company: ${continuityOptions.sessionCompany.trim()}` : '';
    sections.push(
      `CURRENT ACTIVE SCENE (SESSION WORKING MEMORY):
${[loc, comp].filter(Boolean).join(' | ')}
Align setting and social company with this current scene unless the user explicitly asks for another place.`
    );
  }
  const lastSummary = formatLastSceneContextPrompt(continuityOptions.lastGeneratedImageContext);
  if (lastSummary) {
    const poseGuard = continuityOptions.previousPose?.trim()
      ? `\nPose & angle diversity rule: Last shot was "${continuityOptions.previousPose.trim()}". Choose a distinctly fresh camera angle and body posture (avoid repeating the exact same crop or hand-on-chin pose unless the user asked for it).`
      : '';
    const outfitGuard = continuityOptions.lockedOutfit?.trim()
      ? `\nMANDATORY OUTFIT LOCK: Keep "${continuityOptions.lockedOutfit.trim()}" verbatim (exact color, knit/fabric, neckline) inside BOTH "action_and_setting" and "continuity.outfit" unless the user or @atc explicitly changed clothes.`
      : '';
    const settingRule = continuityOptions.locationChangedSincePhoto
      ? 'Location shifted recently: place the persona in the NEW current setting (do NOT reuse the old room/background), while carrying forward any locked same-day outfit unless changed.'
      : 'Maintain strong visual continuity with this established scene (same room/location, background, lighting, and outfit) UNLESS the user\'s current request, recent conversation, or an attached @atc reference explicitly indicates a change of outfit, location, time, or activity.';
    sections.push(
      `VISUAL SCENE CONTINUITY (FROM PREVIOUS GENERATED PHOTO):
${lastSummary}
${settingRule}${outfitGuard}${poseGuard}`
    );
  }
  if (continuityOptions.atcReference) {
    const cap = typeof continuityOptions.atcReference.caption === 'string' ? continuityOptions.atcReference.caption.trim() : '';
    const atcNote = cap ? `"${cap}"` : '(no extra caption — apply the garment/object/pose/reference shown in the @atc image to the persona naturally)';
    sections.push(
      `TEMPORARY @atc IMAGE REFERENCE ACTIVE (1-SHOT OVERRIDE):
The user attached/armed a temporary reference image for THIS generation with instruction: ${atcNote}.
Incorporate the requested garment, accessory, item, pose, or visual detail from the @atc reference directly into "action_and_setting" (e.g. specify clearly that the persona is wearing or using what the user attached). Keep "mode" as "selfie" or "candid" (NOT "pov") whenever the persona is wearing/posing with the referenced item.`
    );
  }
  if (continuityOptions.meReference) {
    const companion = typeof continuityOptions.meReference.name === 'string' && continuityOptions.meReference.name.trim()
      ? continuityOptions.meReference.name.trim()
      : 'the user';
    sections.push(
      `COMPANION FRAMING (@me ACTIVE):
The user explicitly requested to appear TOGETHER WITH the persona in this photo (@me: ${companion}).
You MUST choose "mode": "selfie" or "candid" (NEVER "pov") and explicitly depict both the persona and ${companion} together in the same frame in "action_and_setting" (plus mirror that shared moment in "caption").`
    );
  }
  return sections.length > 0 ? `\n${sections.join('\n\n')}\n` : '';
}

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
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

    const { persona, userPrompt, messageHistory, settings, continuityOptions } = payload;
    const clientTimeContext = payload.clientTimeContext || settings?.clientTimeContext;
    const ai = getVertexClient();
    const sampledActivities = getSuggestedActivitiesSample(7);

    const historySnippet = (messageHistory || [])
      .slice(-14)
      .map((m: any) => `${m.sender === 'me' ? 'User' : (m.senderName || persona?.name || 'Persona')}: ${m.text || ''}`)
      .join('\n');

    const moodDesc = persona?.humaneSettings?.enabled && persona?.humaneSettings?.moodSliderEnabled
      ? `Persona Mood Value (0-100): ${persona.humaneSettings.moodValue}`
      : 'Persona Mood: Natural and conversational';

    const timeContextPrompt = clientTimeContext
      ? `\nCURRENT SYSTEM DATE & TIME CONTEXT:\n${clientTimeContext}\nCRITICAL LIGHTING & TIME RULE: Use this clock only when the user did not specify another time, lighting or photo style. If it is late at night or evening, use realistic indoor room lighting, bedside/desk lamp illumination, or cozy dim ambiance (never bright sunlight). If daytime, use natural room daylight or outdoor daylight.\n`
      : '';

    const continuityBlock = buildImageSynthesisContinuityBlock(continuityOptions);

    const synthesisPrompt = `You are a Context & Caption Synthesizer for an authentic, smartphone-style photo exchange in a messaging app.
The persona who will send the photo is:
Name: ${persona?.name || 'Friend'}
About: ${persona?.about || 'N/A'}
Role: ${persona?.role || 'N/A'}
Speech Style: ${persona?.speechStyle || 'Casual WhatsApp texting'}
${personaLanguageInstruction(persona?.language)}
System Guidelines: ${persona?.systemInstruction || 'N/A'}
${moodDesc}
${timeContextPrompt}${continuityBlock}
Recent Chat History:
${historySnippet || '(No prior messages)'}

User Request / Current Prompt:
"${userPrompt || 'Send me a photo'}"

TASK:
Determine what kind of photo the persona should send, following this strict PRIORITY HIERARCHY:

NATURAL ACTIVITY & POSE DIVERSITY:
Ensure natural variety in the persona's actions, posture, and setting. A persona checking a phone or taking a mirror selfie is a natural everyday option, but they should also engage in diverse real-life activities (drinking coffee, snacking, reading, writing, relaxing outdoors). Choose an authentic action that fits their mood, persona, and time of day.
Here is a fresh sample of everyday activity ideas for inspiration (pick one, blend them, or adapt naturally):
${sampledActivities.map(a => `- ${a}`).join('\n')}

1. USER QUERY FIRST (HIGHEST PRIORITY):
   If the user asks for something specific (e.g., "show me what you're eating", "send a pic of your dog", "show me your outfit", "send a selfie", "mirror selfie"), follow their exact instruction above everything else!

2. RECENT HISTORY (SECONDARY):
   If the user's request is generic (e.g., "send a photo", "send me a photo", "send an @image", "@img", "photo please", "send one", or "show me you"), inspect the recent conversation history. If the chat naturally mentions a current activity, food, drink, or place, align the photo to that ongoing conversation!

3. DIVERSE EVERYDAY VARIETY (FALLBACK):
   If no specific activity was recently discussed or requested, choose a believable everyday human activity suited to their persona, role, and current time of day from the inspiration list above or similar realistic everyday moments.

OUTPUT REQUIREMENTS:
1. "mode": "selfie" | "candid" | "pov"
   - "selfie": User specifically asks to see her/him, front-facing camera selfie, face, mirror selfie, or outfit where they hold the camera.
   - "candid": Third-person snapshot of the persona (e.g., taken quickly on a phone camera by someone else across the room, friend, or propped phone).
   - "pov": Food, objects, views, surroundings, pets, scenery, laptop, desk (first-person POV snapshot, NO person subject).
2. "caption": string
   - A realistic, in-character text comment matching the persona's tone, current mood, speech style, and photo context (e.g. 'Excuse the messy hair haha, literally just woke up', 'Look what just arrived!', 'Having this right now, send me yours too!').
   - NEVER sound robotic or assistant-like. Keep it casual like a real WhatsApp message.
3. "action_and_setting": string
   - Preserve explicit camera viewpoint (including mirror selfies), photo style, pose, lighting and requested time. Professional photoshoots are valid when requested; casual phone realism is only the default.
   - Include concrete garment wording (exact color + knit/fabric + neckline/cut) inside action_and_setting whenever the persona is visible, and shift camera angle/body posture across consecutive shots rather than repeating identical static poses or hand-on-chin framing.
4. "user_wants_posed": boolean
   - If the user explicitly asks for a specific pose (e.g., 'look at the camera', 'smile', 'pose nicely', 'stand straight', 'pose for me', 'just a simple of u standing and posing'), set user_wants_posed: true and reflect that exact request in action_and_setting.
   - Otherwise, default user_wants_posed: false.
5. "continuity": { "outfit": string, "setting": string, "lighting": string, "pose": string }
   - "outfit": Hyper-specific garment description (exact color + fabric/texture + cut, e.g. "pastel lilac chunky wool knit crew-neck sweater and dark jeans" — never vague words like "cozy top"). If outfit continuity is active, keep this exact descriptor unchanged.
   - "setting", "lighting", "pose": concise phrases summarizing the location, light source, and camera angle/body pose.

Return ONLY a valid JSON object with keys "mode", "user_wants_posed", "caption", "action_and_setting", and "continuity".`;

    const maxRetries = 2;
    let responseText = "{}";

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        const normalizedSelected = settings?.selectedModel === 'gemini-helium' ? 'gemini-4-hydrogen' : settings?.selectedModel;
        let modelToUse = (normalizedSelected && ['gemini-3.8-flash', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-carbon'].includes(normalizedSelected)) ? normalizedSelected : 'gemini-3.8-flash';
        if (attempt > 1) {
          modelToUse = 'gemini-3.8-flash';
        }

        const response = await ai.models.generateContent({
          model: modelToUse,
          contents: [{ role: 'user', parts: [{ text: synthesisPrompt }] }],
          config: {
            responseMimeType: "application/json",
          },
        });

        responseText = response.text || "{}";
        if (responseText && responseText.trim() !== "{}") {
          break;
        }

        if (attempt <= maxRetries) {
          await new Promise(r => setTimeout(r, 1000 * attempt));
          continue;
        }
      } catch (err: any) {
        console.warn(`[Image Synthesize Attempt ${attempt}/${maxRetries + 1} Error]:`, err?.message || err);
        if (attempt <= maxRetries) {
          const delay = attempt === 1 ? 1200 : 2500;
          await new Promise(r => setTimeout(r, delay + Math.random() * 400));
          continue;
        }
        throw err;
      }
    }

    let parsed: any;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      const match = responseText.match(/\{[\s\S]*\}/);
      if (match) {
        parsed = JSON.parse(match[0]);
      } else {
        throw new Error("Failed to parse JSON response from synthesizer");
      }
    }

    let mode = (parsed.mode === 'selfie' || parsed.mode === 'candid' || parsed.mode === 'pov')
      ? parsed.mode
      : (parsed.is_persona_subject ? 'selfie' : 'pov');
    if (continuityOptions?.meReference && mode === 'pov') {
      mode = 'selfie';
    }
    const user_wants_posed = Boolean(parsed.user_wants_posed);
    const continuity = parsed.continuity && typeof parsed.continuity === 'object'
      ? {
          outfit: typeof parsed.continuity.outfit === 'string' ? parsed.continuity.outfit.trim() || undefined : undefined,
          setting: typeof parsed.continuity.setting === 'string' ? parsed.continuity.setting.trim() || undefined : undefined,
          lighting: typeof parsed.continuity.lighting === 'string' ? parsed.continuity.lighting.trim() || undefined : undefined,
          pose: typeof parsed.continuity.pose === 'string' ? parsed.continuity.pose.trim() || undefined : undefined,
        }
      : undefined;

    sendJson(res, 200, {
      result: {
        mode,
        is_persona_subject: mode !== 'pov',
        user_wants_posed,
        caption: parsed.caption || '📷',
        action_and_setting: parsed.action_and_setting || "sitting on the living room couch",
        continuity,
      }
    });
  } catch (error: any) {
    console.error("[Vertex AI Image Synthesis Error]:", error);
    sendJson(res, error?.statusCode === 413 ? 413 : 500, {
      error: `Synthesis failed: ${error?.message || String(error)}`
    });
  }
}
