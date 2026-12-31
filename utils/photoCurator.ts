import type { CuratorFramingMode, CuratorSuggestion } from '../types';

export type { CuratorFramingMode };

export const CURATOR_MAX_REFS = 4;

export const CURATOR_FRAMING_OPTIONS: Array<{
  id: CuratorFramingMode;
  label: string;
}> = [
  { id: 'solo', label: 'Solo' },
  { id: 'selfie', label: 'Selfie' },
  { id: 'candid', label: 'Candid' },
];

export function resolveCuratorFramingMode(
  framingMode?: CuratorFramingMode,
  userInFrame?: boolean
): CuratorFramingMode {
  if (framingMode === 'solo' || framingMode === 'selfie' || framingMode === 'candid') {
    return framingMode;
  }
  return userInFrame ? 'selfie' : 'solo';
}

export type CuratorRefRole = 'scene' | 'persona' | 'chain' | 'outfit' | 'extra';
export type CuratorAspectRatio = '1:1' | '3:4' | '4:3' | '4:5' | '9:16' | '16:9';
export type CuratorAspectChoice = 'auto' | CuratorAspectRatio;

export const CURATOR_ASPECT_OPTIONS: Array<{
  id: CuratorAspectChoice;
  label: string;
  desc: string;
  ratio?: number;
}> = [
  { id: 'auto', label: 'Auto', desc: 'Match raw photo' },
  { id: '3:4', label: '3:4', desc: 'Portrait', ratio: 3 / 4 },
  { id: '4:5', label: '4:5', desc: 'Tall Portrait', ratio: 4 / 5 },
  { id: '9:16', label: '9:16', desc: 'Full Vertical', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', desc: 'Square', ratio: 1 },
  { id: '4:3', label: '4:3', desc: 'Landscape', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', desc: 'Wide', ratio: 16 / 9 },
];

/**
 * Matches a photo's real pixel dimensions to the closest supported generation aspect ratio
 * using symmetric log-space ratio distance.
 */
export function pickClosestCuratorAspectRatio(width: number, height: number): CuratorAspectRatio {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '3:4';
  }
  const actualLog = Math.log(width / height);
  let best: CuratorAspectRatio = '3:4';
  let bestDist = Infinity;
  for (const opt of CURATOR_ASPECT_OPTIONS) {
    if (opt.id === 'auto' || !opt.ratio) continue;
    const dist = Math.abs(actualLog - Math.log(opt.ratio));
    if (dist < bestDist) {
      bestDist = dist;
      best = opt.id;
    }
  }
  return best;
}

export interface CuratorRefSlot {
  role: CuratorRefRole;
  dataUrl: string;
  label?: string;
}

/**
 * Strictly assemble up to 4 reference images with the real user photo anchored at [Image 1].
 * - If includePersona is false, returns only [scene] (persona is never added unless opted in).
 * - From Shot #2 onward, chainPreviousImage is prioritized beside the persona avatar lock so
 *   face, hair, outfit, and vibe stay consistent across consecutive shots in a batch.
 */
export function buildCuratorReferenceStack(input: {
  sceneImage: string;
  personaAvatar?: string;
  chainPreviousImage?: string;
  outfitImage?: string;
  extraImage?: string;
  includePersona: boolean;
  chainEnabled?: boolean;
}): CuratorRefSlot[] {
  const slots: CuratorRefSlot[] = [];
  if (input.sceneImage?.trim()) {
    slots.push({ role: 'scene', dataUrl: input.sceneImage.trim(), label: 'Real user photo anchor' });
  }
  if (!input.includePersona) {
    return slots.slice(0, CURATOR_MAX_REFS);
  }
  if (input.personaAvatar?.trim()) {
    slots.push({ role: 'persona', dataUrl: input.personaAvatar.trim(), label: 'Persona identity lock' });
  }
  if (input.chainEnabled !== false && input.chainPreviousImage?.trim()) {
    slots.push({
      role: 'chain',
      dataUrl: input.chainPreviousImage.trim(),
      label: 'Previous curated shot continuity',
    });
  }
  if (input.outfitImage?.trim() && slots.length < CURATOR_MAX_REFS) {
    slots.push({
      role: 'outfit',
      dataUrl: input.outfitImage.trim(),
      label: 'Outfit reference',
    });
  }
  if (input.extraImage?.trim() && slots.length < CURATOR_MAX_REFS) {
    slots.push({
      role: 'extra',
      dataUrl: input.extraImage.trim(),
      label: 'Extra context reference',
    });
  }
  return slots.slice(0, CURATOR_MAX_REFS);
}

/**
 * Build a crisp Nano Banana 3 compositing prompt anchored to [Image 1] real smartphone photo.
 */
export function buildCuratorPrompt(input: {
  personaName: string;
  slots: CuratorRefSlot[];
  userInFrame: boolean;
  framingMode?: CuratorFramingMode;
  placementText?: string;
  outfitText?: string;
  lightingMood?: string;
  caption?: string;
  location?: string;
  aspectRatio?: CuratorAspectRatio;
}): string {
  const name = input.personaName?.trim() || 'the persona';
  const effectiveMode = resolveCuratorFramingMode(input.framingMode, input.userInFrame);
  const sceneIdx = input.slots.findIndex((s) => s.role === 'scene') + 1;
  const personaIdx = input.slots.findIndex((s) => s.role === 'persona') + 1;
  const chainIdx = input.slots.findIndex((s) => s.role === 'chain') + 1;
  const outfitIdx = input.slots.findIndex((s) => s.role === 'outfit') + 1;
  const extraIdx = input.slots.findIndex((s) => s.role === 'extra') + 1;

  const lines: string[] = [
    `Edit and composite [Image ${sceneIdx || 1}] into one natural, unedited candid smartphone photograph.`,
    `REAL-PHOTO ANCHOR [Image ${sceneIdx || 1}]: Keep the exact real location, perspective, lens distortion, camera grain, ambient color temperature, background objects, and shadows from [Image ${sceneIdx || 1}] intact. Do NOT repaint it into polished stock photography or studio lighting.`,
  ];

  if (effectiveMode === 'selfie') {
    lines.push(
      `USER ALREADY IN FRAME (CRITICAL): Preserve the existing person(s) already visible in [Image ${sceneIdx || 1}] completely unchanged — exact same face, expression, skin tone, hair, pose, clothing, and position. Do NOT replace, morph, beautify, or duplicate them. Naturally place ${name} beside or slightly behind them sharing the exact same lighting, shadow falloff, and camera depth of field.`
    );
  } else if (effectiveMode === 'candid') {
    lines.push(
      `CANDID BACKGROUND PLACEMENT (CRITICAL): Do NOT add the user, photographer, or any other extra person into the frame — place ONLY ${name} naturally in the mid-ground or background of [Image ${sceneIdx || 1}], never close-up or centered in the foreground. Scale ${name} accurately to the scene's perspective, vanishing point, and surrounding objects at that deeper distance. Keep ${name} genuinely candid and unposed (caught in the moment — looking slightly away, walking, browsing, sitting, or taking in the surroundings rather than posing directly at the camera), with grounded contact shadows, ambient color falloff, and slightly softer natural camera depth-of-field matching that exact background distance.`
    );
  } else {
    lines.push(
      `SUBJECT INTEGRATION: Place ${name} naturally into the real scene from [Image ${sceneIdx || 1}] with believable scale, grounded contact shadows on floor/surfaces, matching rim light, and candid relaxed posture — like a real friend took the photo on a phone.`
    );
  }

  if (personaIdx > 0) {
    lines.push(
      `IDENTITY LOCK [Image ${personaIdx}]: ${name}'s face, facial proportions, eyes, eyebrows, smile, skin tone, and hair identity MUST strictly match [Image ${personaIdx}].`
    );
  }

  if (chainIdx > 0) {
    const outfitClause = outfitIdx > 0
      ? `however prioritize the outfit/garments shown in [Image ${outfitIdx}] if different.`
      : `keep the EXACT same outfit, hairstyle, jewelry, bag, and consistent appearance as [Image ${chainIdx}] so consecutive trip photos belong to the same outing — capture a fresh natural pose/angle matching [Image ${sceneIdx || 1}] rather than copy-pasting [Image ${chainIdx}]'s pose.`;
    lines.push(
      `CONTINUITY LOCK [Image ${chainIdx}]: This is a consecutive shot from the same outing; ${outfitClause}`
    );
  }

  if (outfitIdx > 0) {
    lines.push(
      `OUTFIT REFERENCE [Image ${outfitIdx}]: Dress ${name} in the exact clothing/styling shown in [Image ${outfitIdx}] (adapted naturally to pose, creases, and lighting in [Image ${sceneIdx || 1}]).`
    );
  } else if (input.outfitText?.trim()) {
    lines.push(`OUTFIT: Dress ${name} in ${input.outfitText.trim()}.`);
  }

  if (extraIdx > 0) {
    lines.push(
      `EXTRA CONTEXT [Image ${extraIdx}]: Incorporate the visual detail, prop, or vibe from [Image ${extraIdx}] organically where appropriate.`
    );
  }

  if (input.placementText?.trim()) {
    lines.push(`PLACEMENT & POSE: ${input.placementText.trim()}.`);
  } else if (effectiveMode === 'candid') {
    lines.push(`PLACEMENT & POSE: Placed organically off-center in the background/mid-ground of the scene, relaxed and unposed, not looking straight at the camera.`);
  }
  if (input.lightingMood?.trim()) {
    lines.push(`LIGHTING & COLOR MATCH: ${input.lightingMood.trim()}.`);
  }
  if (input.location?.trim()) {
    lines.push(`LOCATION CONTEXT: ${input.location.trim()}.`);
  }
  if (input.caption?.trim()) {
    lines.push(`MOMENT VIBE: ${input.caption.trim()}.`);
  }

  if (input.aspectRatio) {
    lines.push(
      `ASPECT RATIO & FRAMING: Output strictly in ${input.aspectRatio} aspect ratio matching the exact orientation, camera framing, and edges of [Image ${sceneIdx || 1}] — do NOT crop, rotate, pad, letterbox, or change portrait/landscape orientation.`
    );
  }

  lines.push(
    `AMATEUR PHONE REALISM: Keep realistic unretouched skin pores, stray hairs, natural fabric wrinkles, mild lens grain, and subtle uneven natural light. Avoid glossy AI smoothing, plastic skin, excessive bokeh, or floating/cutout edges.`
  );

  return lines.join('\n');
}

export function buildFallbackCuratorSuggestion(
  personaName: string,
  userInFrameGuess = false,
  location?: string,
  framingMode?: CuratorFramingMode
): CuratorSuggestion {
  const place = location?.trim() || 'this spot';
  const mode = resolveCuratorFramingMode(framingMode, userInFrameGuess);
  if (mode === 'candid') {
    return {
      personAlreadyInFrame: false,
      lightingMood: 'Natural ambient light matching the background depth',
      cameraAngle: 'Handheld eye-level candid framing',
      suggestedPlacement: 'Tucked naturally in the mid-ground/background, unposed and looking away',
      suggestedOutfit: 'Effortless casual outfit matching the weather and vibe',
      suggestedCaption: location?.trim() ? `Caught in the moment at ${location.trim()}` : 'Candid moment',
      personaNote: `Ooh just drop me somewhere in the background of ${place} doing my thing — super candid like you caught me off guard.`,
      mood: 'warm',
    };
  }
  return {
    personAlreadyInFrame: userInFrameGuess,
    lightingMood: 'Natural ambient light matching the scene',
    cameraAngle: 'Handheld eye-level phone framing',
    suggestedPlacement: userInFrameGuess
      ? 'Standing right beside you with a relaxed candid smile'
      : 'Framed naturally slightly off-center, looking toward the camera',
    suggestedOutfit: 'Effortless casual outfit matching the weather and vibe',
    suggestedCaption: location?.trim() ? `Saved moment from ${location.trim()}` : 'One to keep',
    personaNote: userInFrameGuess
      ? `Ooh keep that exact framing — put me right next to you smiling like we totally nailed the shot at ${place}.`
      : `That spot looks so good! Drop me right into ${place} in something comfy and candid.`,
    mood: 'warm',
  };
}

export function parseCuratorSuggestionJson(
  rawText: string,
  fallback: CuratorSuggestion
): CuratorSuggestion {
  const text = String(rawText || '').trim();
  if (!text) return fallback;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last <= first) return fallback;
  const clean = (v: unknown, max: number, fb: string) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
    return s || fb;
  };
  try {
    const parsed = JSON.parse(candidate.slice(first, last + 1));
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      personAlreadyInFrame:
        typeof (parsed as any).personAlreadyInFrame === 'boolean'
          ? (parsed as any).personAlreadyInFrame
          : fallback.personAlreadyInFrame,
      lightingMood: clean((parsed as any).lightingMood, 140, fallback.lightingMood),
      cameraAngle: clean((parsed as any).cameraAngle, 120, fallback.cameraAngle),
      suggestedPlacement: clean((parsed as any).suggestedPlacement, 200, fallback.suggestedPlacement),
      suggestedOutfit: clean((parsed as any).suggestedOutfit, 180, fallback.suggestedOutfit),
      suggestedCaption: clean((parsed as any).suggestedCaption, 140, fallback.suggestedCaption),
      personaNote: clean((parsed as any).personaNote, 260, fallback.personaNote),
      mood: clean((parsed as any).mood, 30, fallback.mood),
    };
  } catch {
    return fallback;
  }
}

export function buildCuratorPrePassPrompt(input: {
  personaName: string;
  personaRole?: string;
  speechStyle?: string;
  location?: string;
  previousOutfit?: string;
  framingMode?: CuratorFramingMode;
  avoidPoses?: string[];
  rerollPose?: boolean;
}): string {
  const avoidList = (input.avoidPoses || []).map((p) => p.trim()).filter(Boolean).slice(-6);
  const framingInstruction =
    input.framingMode === 'candid'
      ? `FRAMING MODE (CANDID BACKGROUND): The user wants ONLY ${input.personaName} placed further back in the mid-ground or background (do NOT add the user). Suggest an unposed, off-camera-gaze candid background placement & pose.`
      : input.framingMode === 'selfie'
        ? `FRAMING MODE (SELFIE): The user is already in the photo; keep them unchanged and suggest placing ${input.personaName} beside or slightly behind them.`
        : '';
  return [
    `Inspect the uploaded photo and help plan a realistic, tasteful memory photo curation for ${input.personaName}${input.personaRole ? ` (${input.personaRole})` : ''}.`,
    input.speechStyle ? `Persona voice style for "personaNote": ${input.speechStyle}` : '',
    input.location ? `Location hint: ${input.location}` : '',
    input.previousOutfit ? `Outfit from previous shot in this trip (keep consistent if same outing!): ${input.previousOutfit}` : '',
    framingInstruction,
    input.rerollPose
      ? `POSE VARIATION REQUIRED: Suggest a FRESH, noticeably different natural pose, gesture, head angle, or placement for ${input.personaName} inside this same scene.`
      : '',
    avoidList.length > 0
      ? `DO NOT repeat these previously used poses: ${avoidList.map((p) => `"${p}"`).join(', ')}.`
      : '',
    `Analyze carefully:`,
    `1. Is a real human person already prominently visible in the photo (selfie/portrait)? Set personAlreadyInFrame true if so, false if empty scenery/place/food/room.`,
    `2. Describe actual lighting mood and camera angle briefly so a compositing model matches them.`,
    input.framingMode === 'candid'
      ? `3. Suggest a natural mid-ground/background candid placement & unposed posture for ${input.personaName} (never close-up or posing directly at the lens).`
      : `3. Suggest a natural placement & pose for ${input.personaName} (beside/slightly behind if personAlreadyInFrame is true).`,
    `4. Suggest a realistic outfit fitting the setting/weather (or matching previousOutfit if provided).`,
    `5. Suggest a short natural caption.`,
    `6. Write "personaNote" in FIRST PERSON as ${input.personaName} reacting warmly and telling the user how she'd pose/dress/fit into this shot (1-2 casual sentences, zero AI talk).`,
    `Return ONLY strict JSON (no markdown fences):`,
    `{"personAlreadyInFrame":false,"lightingMood":"...","cameraAngle":"...","suggestedPlacement":"...","suggestedOutfit":"...","suggestedCaption":"...","personaNote":"...","mood":"warm"}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export const CURATOR_QUICK_POSES: string[] = [
  'Candid laugh looking slightly away',
  'Relaxed leaning pose, warm smile',
  'Playful peace sign near cheek',
  'Looking back over shoulder candidly',
  'Hands in pockets, soft natural gaze',
  'Sitting casually holding a drink',
];

export const CURATOR_CANDID_POSES: string[] = [
  'Walking in background, glancing away',
  'Standing by railing taking in the view',
  'Seated at a far table, looking down',
  'Browsing casually off-center, unposed',
  'Leaning on a wall in the mid-ground',
  'Mid-step near corner, soft candid profile',
];
