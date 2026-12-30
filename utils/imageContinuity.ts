import type {
  LastGeneratedImageContext,
  Message,
  PendingAtcReference,
  SessionMemoryState
} from '../types';
import { getLocalDateKey } from './dates';
import { buildPersonaPhotoPrompt } from './photoPrompt';

export const PHOTO_SCENE_CONTINUITY_MAX_GAP_MS = 4 * 60 * 60 * 1000; // 4 hours
export const PHOTO_SCENE_CONTINUITY_MAX_MESSAGES = 20;

export interface ParsedImageCommandFlags {
  isImageRequest: boolean;
  isMemoryRecall: boolean;
  hasAtcTag: boolean;
  hasMeTag: boolean;
  cleanedText: string;
}

/**
 * Parse inline @img/@image, @atc, @me, and @rem chat tags without corrupting normal prose.
 */
export function parseImageCommandFlags(
  rawText: string,
  isEvent = false
): ParsedImageCommandFlags {
  const text = String(rawText || '');
  if (isEvent) {
    return {
      isImageRequest: false,
      isMemoryRecall: false,
      hasAtcTag: false,
      hasMeTag: false,
      cleanedText: text
    };
  }

  const isImageRequest = /@(img|image)\b/i.test(text);
  const hasAtcTag = /@atc\b/i.test(text);
  const hasMeTag = /@me\b/i.test(text);
  const isMemoryRecall = !isImageRequest && /[@\\\/]rem\b/i.test(text);

  let cleanedText = text;
  if (isImageRequest) {
    cleanedText = cleanedText.replace(/@(img|image)\b/gi, '');
  } else if (isMemoryRecall) {
    cleanedText = cleanedText.replace(/[@\\\/]rem\b/gi, '');
  }
  if (hasAtcTag) {
    cleanedText = cleanedText.replace(/@atc\b/gi, '');
  }
  if (hasMeTag) {
    // Keep natural prepositional grammar when someone writes "with @me" or "next to @me"
    cleanedText = cleanedText
      .replace(/\b(with|for|of|beside|around|near|to)\s+@me\b/gi, '$1 me')
      .replace(/@me\b/gi, '');
  }

  cleanedText = cleanedText.replace(/\s{2,}/g, ' ').trim();

  return {
    isImageRequest,
    isMemoryRecall,
    hasAtcTag,
    hasMeTag,
    cleanedText
  };
}

/**
 * Extract MIME type and raw base64 payload from either a data URL or bare base64 string.
 */
export function resolveImageMimeAndBase64(
  input?: string | null,
  fallbackMime = 'image/jpeg'
): { mimeType: string; data: string } | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) return null;
    const mimeType = match[1]?.trim() || fallbackMime;
    const data = match[2]?.trim();
    if (!data || !mimeType.startsWith('image/')) return null;
    return { mimeType, data };
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('blob:')) {
    return null;
  }

  return { mimeType: fallbackMime, data: trimmed };
}

/**
 * Locate the most recent successfully generated persona photo before any excluded IDs.
 */
export function findLatestGeneratedPhotoMessage(
  messages: Message[] | undefined,
  excludeIds?: Set<string> | string[]
): Message | undefined {
  if (!Array.isArray(messages) || messages.length === 0) return undefined;
  const excluded =
    excludeIds instanceof Set
      ? excludeIds
      : Array.isArray(excludeIds)
        ? new Set(excludeIds)
        : undefined;

  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.isDeleted || m.isEvent || m.status === 'failed') continue;
    if (excluded?.has(m.id)) continue;
    if (m.sender !== 'other') continue;

    const isPhoto = m.attachment?.type === 'image' || Boolean(m.image);
    const hasPayload = Boolean(m.mediaId || m.attachment?.mediaId || m.image || m.attachment?.data);
    if (isPhoto && hasPayload) {
      return m;
    }
  }
  return undefined;
}

/**
 * Find an unconsumed 1-shot @atc reference in chat history prior to any newer AI generated photo.
 */
export function findPendingAtcInHistory(
  messages: Message[] | undefined,
  excludeIds?: Set<string> | string[]
): PendingAtcReference | undefined {
  if (!Array.isArray(messages) || messages.length === 0) return undefined;
  const excluded =
    excludeIds instanceof Set
      ? excludeIds
      : Array.isArray(excludeIds)
        ? new Set(excludeIds)
        : undefined;

  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.isDeleted || m.isEvent || m.status === 'failed') continue;
    if (excluded?.has(m.id)) continue;

    // A newer successful AI photo means any earlier 1-shot @atc was already consumed
    if (
      m.sender === 'other' &&
      (m.attachment?.type === 'image' || Boolean(m.image)) &&
      (m.mediaId || m.attachment?.mediaId || m.image || m.attachment?.data)
    ) {
      return undefined;
    }

    if (m.sender === 'me' && m.isAtcReference) {
      const mediaId =
        m.atcMediaId ||
        m.mediaId ||
        (m.attachment?.mediaId ? m.attachment.mediaId : undefined);
      const url = m.image || (m.attachment?.type === 'image' && m.attachment.data ? m.attachment.data : undefined);
      const resolvedMime = resolveImageMimeAndBase64(url)?.mimeType || 'image/jpeg';
      const cleanedCaption = m.text?.trim();
      if (mediaId || url) {
        return {
          mediaId,
          url,
          mimeType: resolvedMime,
          caption: cleanedCaption && cleanedCaption !== 'Reference photo' && cleanedCaption !== 'Send a photo'
            ? cleanedCaption
            : undefined,
          messageId: m.id,
          createdAt: m.timestampEpoch
            ? new Date(m.timestampEpoch).toISOString()
            : new Date().toISOString()
        };
      }
    }
  }
  return undefined;
}

/**
 * Compact textual summary of established visual continuity for synthesizer/generator prompts.
 */
export function formatLastSceneContextPrompt(
  ctx?: LastGeneratedImageContext | null
): string {
  if (!ctx) return '';
  const parts: string[] = [];
  if (ctx.mode) parts.push(`Mode: ${ctx.mode}`);
  if (ctx.setting?.trim()) parts.push(`Setting: ${ctx.setting.trim()}`);
  if (ctx.outfit?.trim()) parts.push(`Outfit: ${ctx.outfit.trim()}`);
  if (ctx.lighting?.trim()) parts.push(`Lighting: ${ctx.lighting.trim()}`);
  if (ctx.pose?.trim()) parts.push(`Pose: ${ctx.pose.trim()}`);
  if (ctx.caption?.trim()) parts.push(`Prior caption: ${ctx.caption.trim()}`);
  return parts.join(' | ');
}

/**
 * Downscale a data URL in the browser so multi-image JSON requests stay well within
 * Vercel Hobby's 4.5 MB payload ceiling. No-ops safely in Node/test environments.
 */
export async function downscaleReferenceImageDataUrl(
  dataUrl: string,
  maxDim = 896,
  quality = 0.84
): Promise<string> {
  if (
    !dataUrl ||
    typeof dataUrl !== 'string' ||
    !dataUrl.startsWith('data:image/') ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return dataUrl;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const timer = setTimeout(() => finish(dataUrl), 4000);
    const img = new Image();
    img.onload = () => {
      clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          finish(dataUrl);
          return;
        }
        // Keep compact payloads untouched if already small in pixels and byte size
        if (w <= maxDim && h <= maxDim && dataUrl.length <= 360_000) {
          finish(dataUrl);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        finish(compressed && compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        finish(dataUrl);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(dataUrl);
    };
    img.src = dataUrl;
  });
}

const PLACE_BUCKETS: Array<{ bucket: string; pattern: RegExp }> = [
  { bucket: 'bedroom_home', pattern: /\b(bed|bedroom|pillow|blanket|quilt|headboard|couch|sofa|living\s*room|kitchen|apartment|flat|hostel|dorm|room|home|balcony|bathroom)\b/i },
  { bucket: 'cafe', pattern: /\b(cafe|coffee\s*shop|espresso|latte|barista|bistro)\b/i },
  { bucket: 'campus', pattern: /\b(college|campus|university|classroom|lecture\s*hall|canteen|library)\b/i },
  { bucket: 'outdoor', pattern: /\b(park|street|sidewalk|outside|outdoors|garden|lawn|beach|rooftop|market|mall)\b/i },
  { bucket: 'gym', pattern: /\b(gym|workout|treadmill|weights)\b/i },
  { bucket: 'transit', pattern: /\b(car|cab|uber|taxi|bus|train|metro|subway|airport|station)\b/i },
  { bucket: 'office', pattern: /\b(office|cubicle|conference\s*room|workspace)\b/i },
  { bucket: 'restaurant', pattern: /\b(restaurant|diner|food\s*court|eatery|stall|dinner\s*table)\b/i },
];

const MOVEMENT_SIGNAL_PATTERN = /\b(went\s+to|headed\s+(?:to|over\s+to)|arrived\s+at|reached|just\s+got\s+(?:to|here)|here\s+at|now\s+(?:at|in)|walked\s+(?:to|into|outside)|stepped\s+out|came\s+to|left\s+home|outside\s+at|moved\s+to)\b/i;
const OUTFIT_CHANGE_SIGNAL_PATTERN = /\b(changed\s+(?:into|my\s+(?:clothes|outfit|top|dress))|put\s+on\s+(?:a|an|my|this|that)|wearing\s+(?:a\s+new|something\s+else)|wear\s+(?:this|that)|slip(?:ped)?\s+into|new\s+(?:outfit|dress|hoodie|sweater|top|shirt))\b/i;

function extractPlaceBucket(text?: string): string | undefined {
  if (!text) return undefined;
  for (const item of PLACE_BUCKETS) {
    if (item.pattern.test(text)) return item.bucket;
  }
  return undefined;
}

export interface PhotoContinuityPlan {
  attachLastSceneImage: boolean;
  carryOutfitTextOnly: boolean;
  expiredByTimeGap: boolean;
  locationChanged: boolean;
  outfitChanged: boolean;
  lockedOutfit?: string;
  sceneForSynthesizer?: LastGeneratedImageContext;
  sceneForGenerator?: LastGeneratedImageContext;
}

export function resolvePhotoContinuityPlan(params: {
  messages: Message[];
  prevPhotoMsg?: Message;
  lastSceneContext?: LastGeneratedImageContext;
  sessionMemory?: SessionMemoryState;
  nowEpoch: number;
  todayDate: string;
  userRequest?: string;
  hasAtcReference?: boolean;
  atcCaption?: string;
}): PhotoContinuityPlan {
  const {
    messages,
    prevPhotoMsg,
    lastSceneContext,
    sessionMemory,
    nowEpoch,
    todayDate,
    userRequest = '',
    hasAtcReference = false,
    atcCaption = '',
  } = params;

  if (!prevPhotoMsg || !lastSceneContext) {
    return {
      attachLastSceneImage: false,
      carryOutfitTextOnly: false,
      expiredByTimeGap: !prevPhotoMsg,
      locationChanged: false,
      outfitChanged: Boolean(hasAtcReference),
    };
  }

  const prevIdx = messages.findIndex(m => m.id === prevPhotoMsg.id);
  const sincePrevMsgs = prevIdx >= 0
    ? messages.slice(prevIdx + 1).filter(m => !m.isDeleted && !m.call && !m.isEvent)
    : [];
  const prevEpoch = typeof prevPhotoMsg.timestampEpoch === 'number'
    ? prevPhotoMsg.timestampEpoch
    : Date.parse(lastSceneContext.updatedAt || '');
  const prevDate = prevPhotoMsg.date || (Number.isFinite(prevEpoch) ? getLocalDateKey(new Date(prevEpoch)) : undefined);
  const sameDay = !prevDate || prevDate === todayDate;
  const elapsedMs = Number.isFinite(prevEpoch) ? Math.max(0, nowEpoch - prevEpoch) : 0;

  const expiredByTimeGap =
    !sameDay ||
    (Number.isFinite(prevEpoch) && elapsedMs > PHOTO_SCENE_CONTINUITY_MAX_GAP_MS) ||
    sincePrevMsgs.length > PHOTO_SCENE_CONTINUITY_MAX_MESSAGES;

  if (expiredByTimeGap) {
    return {
      attachLastSceneImage: false,
      carryOutfitTextOnly: false,
      expiredByTimeGap: true,
      locationChanged: true,
      outfitChanged: true,
    };
  }

  const prevSettingBucket = extractPlaceBucket(lastSceneContext.setting);
  const sessionLocValid = sessionMemory?.todayDate === todayDate && Boolean(sessionMemory.currentLocation?.trim());
  const sessionLocText = sessionLocValid ? sessionMemory!.currentLocation.trim() : '';
  const sessionBucket = extractPlaceBucket(sessionLocText);
  const recentCombinedText = [...sincePrevMsgs.slice(-10).map(m => m.text || ''), userRequest].join('\n');
  const explicitRequestBucket = extractPlaceBucket(userRequest);
  const recentMoveMention = MOVEMENT_SIGNAL_PATTERN.test(recentCombinedText);
  const recentMoveBucket = extractPlaceBucket(recentCombinedText);

  const locationChanged = Boolean(
    (explicitRequestBucket && prevSettingBucket && explicitRequestBucket !== prevSettingBucket) ||
    (sessionBucket && prevSettingBucket && sessionBucket !== prevSettingBucket) ||
    (recentMoveMention && recentMoveBucket && (!prevSettingBucket || recentMoveBucket !== prevSettingBucket))
  );

  const outfitChanged = Boolean(
    hasAtcReference ||
    OUTFIT_CHANGE_SIGNAL_PATTERN.test(`${recentCombinedText} ${atcCaption}`)
  );

  const lockedOutfit = !outfitChanged && lastSceneContext.outfit?.trim()
    ? lastSceneContext.outfit.trim()
    : undefined;

  if (locationChanged) {
    // Location shifted within the 4h window: drop old room pixels so furniture doesn't bleed,
    // but retain exact lockedOutfit text so clothing stays consistent across the new location.
    return {
      attachLastSceneImage: false,
      carryOutfitTextOnly: Boolean(lockedOutfit),
      expiredByTimeGap: false,
      locationChanged: true,
      outfitChanged,
      lockedOutfit,
      sceneForSynthesizer: lockedOutfit
        ? {
            outfit: lockedOutfit,
            setting: sessionLocText || undefined,
            pose: lastSceneContext.pose,
            updatedAt: lastSceneContext.updatedAt,
          }
        : undefined,
      sceneForGenerator: lockedOutfit
        ? {
            outfit: lockedOutfit,
            setting: sessionLocText || undefined,
            updatedAt: lastSceneContext.updatedAt,
          }
        : undefined,
    };
  }

  // Same room / continuous moment within 4h window
  return {
    attachLastSceneImage: true,
    carryOutfitTextOnly: false,
    expiredByTimeGap: false,
    locationChanged: false,
    outfitChanged,
    lockedOutfit,
    sceneForSynthesizer: lastSceneContext,
    sceneForGenerator: {
      ...lastSceneContext,
      ...(lockedOutfit ? { outfit: lockedOutfit } : {}),
    },
  };
}

export interface MultiImageSlotDescriptor {
  role: 'persona' | 'last_scene' | 'atc' | 'me' | 'room';
  detail?: string;
}

export function buildMultiImageReferenceGuidance(
  slots: MultiImageSlotDescriptor[],
  personaName = 'the persona',
  lastSceneSummary?: string,
  atcCaption?: string,
  lockedOutfit?: string,
  lastPose?: string
): string {
  const hasSecondaryContext =
    slots.some((s) => s.role !== 'persona') ||
    Boolean(lastSceneSummary?.trim()) ||
    Boolean(lockedOutfit?.trim());
  if (!hasSecondaryContext) return '';

  const hasAtc = slots.some((s) => s.role === 'atc');
  const lines: string[] = [
    '',
    'Multi-image visual reference roles (strictly isolate each numbered image — never blend roles):'
  ];

  slots.forEach((slot, idx) => {
    const num = idx + 1;
    if (slot.role === 'persona') {
      lines.push(
        `- [Image ${num}] Primary Persona Identity (${personaName}): IDENTITY ANCHOR ONLY — lock strictly onto her/his exact face geometry, eyes, eyebrows, nose, lips, hairline, and complexion from [Image ${num}]. Ignore [Image ${num}]'s outfit, pose, camera angle, and background.`
      );
    } else if (slot.role === 'last_scene') {
      const outfitClause = lockedOutfit?.trim()
        ? ` Preserve the EXACT garment (${lockedOutfit.trim()} — exact color, wool/fabric texture, and neckline, never drift to another shade or cut)`
        : ` Keep ${personaName}'s current outfit consistent unless changed`;
      lines.push(
        hasAtc
          ? `- [Image ${num}] Most Recent Scene Continuity: ROOM & LIGHTING REFERENCE ONLY (apply the outfit/item from [Image ${slots.findIndex(s => s.role === 'atc') + 1}] @atc instead of [Image ${num}]'s clothing). Keep the physical room decor and ambient lighting, BUT capture a brand-new handheld angle and fresh framing rather than pixel-cloning [Image ${num}].`
          : `- [Image ${num}] Most Recent Scene Continuity:${outfitClause} AND stay in the same physical room/lighting as [Image ${num}]. STRICT ANTI-CLONE REFRAMING RULE: Capture a fresh handheld photograph taken moments later from a noticeably shifted camera angle, distance, and body posture${lastPose?.trim() ? ` (change away from "${lastPose.trim()}")` : ''} — NEVER freeze or trace [Image ${num}]'s exact pixel crop or blanket/pillow creases.`
      );
    } else if (slot.role === 'atc') {
      const note = atcCaption?.trim()
        ? ` User instruction for @atc: "${atcCaption.trim()}".`
        : '';
      lines.push(
        `- [Image ${num}] Temporary @atc Reference: OVERRIDE & TRANSFER the garment, object, pose, or framing from [Image ${num}] cleanly onto ${personaName} while locking facial identity strictly to [Image 1].${note}`
      );
    } else if (slot.role === 'me') {
      const nameNote = slot.detail?.trim() ? ` (${slot.detail.trim()})` : '';
      lines.push(
        `- [Image ${num}] Companion / User Identity (@me)${nameNote}: include this exact person accurately alongside ${personaName} in the same handheld frame.`
      );
    } else if (slot.role === 'room') {
      const roomName = slot.detail?.trim() || 'shared home room';
      lines.push(
        `- [Image ${num}] Real Home Room Reference (${roomName}): ENVIRONMENT & LIGHTING ANCHOR ONLY — match the real walls, furniture, layout, and ambient lighting of this actual room while keeping ${personaName}'s face strictly locked to [Image 1]. Capture a fresh handheld angle inside this room rather than copying [Image ${num}]'s exact pixel crop.`
      );
    }
  });

  if (lockedOutfit?.trim() && !slots.some((s) => s.role === 'last_scene')) {
    lines.push(
      `- Wardrobe Continuity Lock: ${personaName} is still wearing the exact outfit from earlier today ("${lockedOutfit.trim()}"). Keep the exact garment color, knit/fabric, and cut while generating a completely fresh background for the new scene (do NOT copy any bedroom or room background from [Image 1]).`
    );
  }

  if (lastSceneSummary?.trim()) {
    lines.push(`Established scene continuity note: ${lastSceneSummary.trim()}`);
  }

  return lines.join('\n');
}

export interface SynthesisContinuityInput {
  lastSceneSummary?: string;
  lockedOutfit?: string;
  previousPose?: string;
  locationChangedSincePhoto?: boolean;
  sessionLocation?: string;
  sessionCompany?: string;
  atcReference?: { caption?: string } | null;
  meReference?: { name?: string } | null;
}

export function buildImageSynthesisContinuityBlock(input: SynthesisContinuityInput): string {
  const sections: string[] = [];

  if (input.sessionLocation?.trim() || input.sessionCompany?.trim()) {
    const loc = input.sessionLocation?.trim() ? `Location: ${input.sessionLocation.trim()}` : '';
    const comp = input.sessionCompany?.trim() ? `Company: ${input.sessionCompany.trim()}` : '';
    sections.push(
      `CURRENT ACTIVE SCENE (SESSION WORKING MEMORY):
${[loc, comp].filter(Boolean).join(' | ')}
Align setting and social company with this current scene unless the user explicitly asks for another place.`
    );
  }

  if (input.lastSceneSummary?.trim()) {
    const poseGuard = input.previousPose?.trim()
      ? `\nPose & angle diversity rule: Last shot was "${input.previousPose.trim()}". Choose a distinctly fresh camera angle and body posture (avoid repeating the exact same crop or hand-on-chin pose unless the user asked for it).`
      : '';
    const outfitGuard = input.lockedOutfit?.trim()
      ? `\nMANDATORY OUTFIT LOCK: Keep "${input.lockedOutfit.trim()}" verbatim (exact color, knit/fabric, neckline) inside BOTH "action_and_setting" and "continuity.outfit" unless the user or @atc explicitly changed clothes.`
      : '';
    const settingRule = input.locationChangedSincePhoto
      ? 'Location shifted recently: place the persona in the NEW current setting (do NOT reuse the old room/background), while carrying forward any locked same-day outfit unless changed.'
      : 'Maintain strong visual continuity with this established scene (same room/location, background, lighting, and outfit) UNLESS the user\'s current request, recent conversation, or an attached @atc reference explicitly indicates a change of outfit, location, time, or activity.';
    sections.push(
      `VISUAL SCENE CONTINUITY (FROM PREVIOUS GENERATED PHOTO):
${input.lastSceneSummary.trim()}
${settingRule}${outfitGuard}${poseGuard}`
    );
  }

  if (input.atcReference) {
    const atcNote = input.atcReference.caption?.trim()
      ? `"${input.atcReference.caption.trim()}"`
      : '(no extra caption — apply the garment/object/pose/reference shown in the @atc image to the persona naturally)';
    sections.push(
      `TEMPORARY @atc IMAGE REFERENCE ACTIVE (1-SHOT OVERRIDE):
The user attached/armed a temporary reference image for THIS generation with instruction: ${atcNote}.
Incorporate the requested garment, accessory, item, pose, or visual detail from the @atc reference directly into "action_and_setting" (e.g. specify clearly that the persona is wearing or using what the user attached). Keep "mode" as "selfie" or "candid" (NOT "pov") whenever the persona is wearing/posing with the referenced item.`
    );
  }

  if (input.meReference) {
    const companion = input.meReference.name?.trim() || 'the user';
    sections.push(
      `COMPANION FRAMING (@me ACTIVE):
The user explicitly requested to appear TOGETHER WITH the persona in this photo (@me: ${companion}).
You MUST choose "mode": "selfie" or "candid" (NEVER "pov") and explicitly depict both the persona and ${companion} together in the same frame in "action_and_setting" (plus mirror that shared moment in "caption").`
    );
  }

  return sections.length > 0 ? `\n${sections.join('\n\n')}\n` : '';
}

export interface AssembleImagePartsOptions {
  mode: string;
  action_and_setting: string;
  userRequest?: string;
  user_wants_posed?: boolean;
  personaName?: string;
  avatarBase64?: string;
  avatarMimeType?: string;
  lastGeneratedImageBase64?: string;
  lastGeneratedImageMimeType?: string;
  atcImageBase64?: string;
  atcImageMimeType?: string;
  atcCaption?: string;
  userAvatarBase64?: string;
  userAvatarMimeType?: string;
  userName?: string;
  roomImageBase64?: string;
  roomImageMimeType?: string;
  roomLabel?: string;
  lastSceneSummary?: string;
  lockedOutfit?: string;
  lastPose?: string;
}

function stripBase64DataPrefix(value?: string): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.includes(',') ? trimmed.split(',')[1]?.trim() || '' : trimmed;
}

export function assemblePersonaImageParts(options: AssembleImagePartsOptions): {
  parts: any[];
  promptText: string;
  slots: MultiImageSlotDescriptor[];
} {
  const {
    mode,
    action_and_setting,
    userRequest = '',
    user_wants_posed = false,
    personaName = 'the persona',
    avatarMimeType,
    lastGeneratedImageMimeType,
    atcImageMimeType,
    atcCaption,
    userAvatarMimeType,
    userName,
    lastSceneSummary
  } = options;

  const isSubject = mode === 'selfie' || mode === 'candid';
  const cleanAvatar = stripBase64DataPrefix(options.avatarBase64);
  const cleanLastGenerated = stripBase64DataPrefix(options.lastGeneratedImageBase64);
  const cleanAtc = stripBase64DataPrefix(options.atcImageBase64);
  const cleanUserAvatar = stripBase64DataPrefix(options.userAvatarBase64);
  const cleanRoom = stripBase64DataPrefix(options.roomImageBase64);
  const lockedOutfit = options.lockedOutfit;
  const lastPose = options.lastPose;

  const parts: any[] = [];
  const slots: MultiImageSlotDescriptor[] = [];

  if (isSubject && cleanAvatar) {
    parts.push({ inlineData: { mimeType: avatarMimeType || 'image/jpeg', data: cleanAvatar } });
    slots.push({ role: 'persona' });
  }
  if (cleanLastGenerated) {
    parts.push({ inlineData: { mimeType: lastGeneratedImageMimeType || 'image/jpeg', data: cleanLastGenerated } });
    slots.push({ role: 'last_scene' });
  }
  if (cleanAtc) {
    parts.push({ inlineData: { mimeType: atcImageMimeType || 'image/jpeg', data: cleanAtc } });
    slots.push({ role: 'atc', detail: atcCaption });
  }
  if (cleanUserAvatar) {
    parts.push({ inlineData: { mimeType: userAvatarMimeType || 'image/jpeg', data: cleanUserAvatar } });
    slots.push({ role: 'me', detail: userName });
  }
  if (cleanRoom && parts.length < 4) {
    parts.push({ inlineData: { mimeType: options.roomImageMimeType || 'image/jpeg', data: cleanRoom } });
    slots.push({ role: 'room', detail: options.roomLabel });
  }

  const basePrompt = buildPersonaPhotoPrompt(
    mode,
    action_and_setting,
    userRequest,
    Boolean(cleanAvatar && isSubject),
    user_wants_posed,
    personaName
  );
  const guidance = buildMultiImageReferenceGuidance(
    slots,
    personaName,
    lastSceneSummary,
    atcCaption,
    lockedOutfit,
    lastPose
  );
  const promptText = guidance ? `${basePrompt}${guidance}` : basePrompt;

  parts.push({ text: promptText });
  return { parts, promptText, slots };
}
