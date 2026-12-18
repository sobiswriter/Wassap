import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { Models } from '@google/genai';
import {
  synthesizeImageContextAndCaption,
  generatePersonaImage,
} from '../services/geminiService';
import {
  handleVertexImageSynthesis,
  handleVertexImageGeneration,
} from '../server/vertexHandler';
import imageSynthesizeHandler from '../api/gemini/image-synthesize';
import imageGenerateHandler from '../api/gemini/image-generate';
import {
  DEFAULT_IMAGE_MODEL,
} from '../constants';
import {
  PHOTO_SCENE_CONTINUITY_MAX_GAP_MS,
  parseImageCommandFlags,
  findLatestGeneratedPhotoMessage,
  findPendingAtcInHistory,
  formatLastSceneContextPrompt,
  resolveImageMimeAndBase64,
  downscaleReferenceImageDataUrl,
  resolvePhotoContinuityPlan,
} from '../utils/imageContinuity';
import { parsePersonaBackup } from '../utils/personaBackup';
import type { LastGeneratedImageContext, Message } from '../types';

async function endpoint(handler: Function, body: any, expectedStatus = 200) {
  const old = process.env.VERTEX_PASSCODE;
  process.env.VERTEX_PASSCODE = 'synthetic-passkey';
  let result: any;
  let status = 200;
  const res = {
    setHeader() {},
    status(code: number) { status = code; return res; },
    json(data: any) { result = data; },
    end(data: string) { result = JSON.parse(data); },
    set statusCode(code: number) { status = code; },
  };
  try {
    await handler({
      method: 'POST',
      url: '/api/gemini/image',
      headers: { 'x-vertex-passcode': 'synthetic-passkey' },
      body,
    }, res);
  } finally {
    if (old === undefined) delete process.env.VERTEX_PASSCODE;
    else process.env.VERTEX_PASSCODE = old;
  }
  assert.equal(status, expectedStatus, JSON.stringify(result));
  return result;
}

test('parseImageCommandFlags extracts @img, @atc, @me and @rem while keeping natural grammar', () => {
  const inlineBoth = parseImageCommandFlags('@atc @img wear this red dress at the cafe');
  assert.equal(inlineBoth.isImageRequest, true);
  assert.equal(inlineBoth.hasAtcTag, true);
  assert.equal(inlineBoth.hasMeTag, false);
  assert.equal(inlineBoth.cleanedText, 'wear this red dress at the cafe');

  const twoStepAtc = parseImageCommandFlags('@atc');
  assert.equal(twoStepAtc.isImageRequest, false);
  assert.equal(twoStepAtc.hasAtcTag, true);
  assert.equal(twoStepAtc.cleanedText, '');

  const withMePreposition = parseImageCommandFlags('@img selfie with @me on the couch');
  assert.equal(withMePreposition.isImageRequest, true);
  assert.equal(withMePreposition.hasMeTag, true);
  assert.equal(withMePreposition.cleanedText, 'selfie with me on the couch');

  const withMeStandalone = parseImageCommandFlags('@img @me golden hour');
  assert.equal(withMeStandalone.isImageRequest, true);
  assert.equal(withMeStandalone.hasMeTag, true);
  assert.equal(withMeStandalone.cleanedText, 'golden hour');

  const eventIgnored = parseImageCommandFlags('@img @atc @me', true);
  assert.equal(eventIgnored.isImageRequest, false);
  assert.equal(eventIgnored.hasAtcTag, false);
  assert.equal(eventIgnored.hasMeTag, false);
});

test('history helpers locate previous AI photo cleanly and expire 1-shot @atc after AI photo', () => {
  const baseMsg: Omit<Message, 'id' | 'text' | 'sender'> = {
    timestamp: '10:00',
    attachment: undefined,
  };

  // Empty history -> safe first generation (undefined)
  assert.equal(findLatestGeneratedPhotoMessage([]), undefined);
  assert.equal(findPendingAtcInHistory([]), undefined);

  // Two-step @atc armed before any AI photo
  const beforeGeneration: Message[] = [
    { ...baseMsg, id: 'm1', sender: 'me', text: 'Reference photo', isAtcReference: true, atcMediaId: 'media-dress', attachment: { name: 'dress.jpg', data: '', type: 'image', mediaId: 'media-dress' } },
    { ...baseMsg, id: 'm2', sender: 'other', text: 'Ooh cute dress!' },
    { ...baseMsg, id: 'm3', sender: 'me', text: 'Send a photo', isImageRequest: true },
  ];
  const pendingAtc = findPendingAtcInHistory(beforeGeneration);
  assert.ok(pendingAtc);
  assert.equal(pendingAtc?.mediaId, 'media-dress');
  assert.equal(pendingAtc?.caption, undefined);

  // After AI generates photo m4, earlier @atc m1 is considered consumed!
  const afterGeneration: Message[] = [
    ...beforeGeneration,
    { ...baseMsg, id: 'm4', sender: 'other', text: 'Wearing it now!', mediaId: 'media-ai-1', attachment: { name: 'Photo', data: '', type: 'image', mediaId: 'media-ai-1' } },
  ];
  assert.equal(findPendingAtcInHistory(afterGeneration), undefined);
  assert.equal(findLatestGeneratedPhotoMessage(afterGeneration)?.id, 'm4');
  // Excluding m4 during retry restores awareness cleanly
  assert.equal(findLatestGeneratedPhotoMessage(afterGeneration, ['m4']), undefined);
  assert.equal(findPendingAtcInHistory(afterGeneration, ['m4'])?.mediaId, 'media-dress');
});

test('parsePersonaBackup validates and preserves Phase 2 continuity state', () => {
  const valid = parsePersonaBackup({
    name: 'Nadia',
    lastGeneratedImageMediaId: 'media-99',
    lastGeneratedImageContext: {
      outfit: 'cream knit sweater',
      setting: 'corner booth at cozy cafe',
      lighting: 'warm afternoon sunlight',
      mode: 'candid',
      mediaId: 'media-99',
      updatedAt: '2026-12-16T10:00:00.000Z',
    },
    pendingAtcReference: {
      mediaId: 'media-atc-1',
      caption: 'wear this jacket',
      messageId: 'm12',
      createdAt: '2026-12-16T10:05:00.000Z',
    },
  });
  assert.equal(valid.lastGeneratedImageMediaId, 'media-99');
  assert.equal(valid.lastGeneratedImageContext?.setting, 'corner booth at cozy cafe');
  assert.equal(valid.pendingAtcReference?.caption, 'wear this jacket');

  assert.throws(() => parsePersonaBackup({
    name: 'Nadia',
    lastGeneratedImageContext: {
      mode: 'invalid-mode',
      updatedAt: '2026-12-16T10:00:00.000Z',
    },
  }));
});

test('synthesizer routes inject continuity, @atc, and @me instructions and enforce non-POV when @me active', async () => {
  const prompts: string[] = [];
  const upstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    prompts.push(args.contents[0].parts[0].text);
    // Intentionally return mode: 'pov' so we can verify @me guard coerces to 'selfie'
    return {
      text: JSON.stringify({
        mode: 'pov',
        user_wants_posed: true,
        caption: 'Look at us in this cozy corner!',
        action_and_setting: 'standing together by the rain-streaked cafe window wearing the red coat',
        continuity: {
          outfit: 'red wool coat over black turtleneck',
          setting: 'corner cafe window seat',
          lighting: 'warm overcast indoor glow',
        },
      }),
    };
  });

  const lastScene: LastGeneratedImageContext = {
    outfit: 'cream cardigan',
    setting: 'corner booth cafe',
    lighting: 'warm afternoon glow',
    mode: 'candid',
    updatedAt: '2026-12-16T09:00:00.000Z',
  };
  const continuityOptions = {
    lastGeneratedImageContext: lastScene,
    atcReference: { caption: 'wear this red coat' },
    meReference: { name: 'Alex' },
  };

  try {
    const studioRes = await synthesizeImageContextAndCaption(
      { name: 'Maya', role: 'Friend' },
      'together wearing this coat',
      [],
      undefined,
      { aiProvider: 'studio', apiKey: 'synthetic' } as any,
      '2026-12-16 14:00',
      continuityOptions
    );
    const vertexRes = await handleVertexImageSynthesis({
      persona: { name: 'Maya', role: 'Friend' },
      userPrompt: 'together wearing this coat',
      continuityOptions,
    });
    const endpointRes = await endpoint(imageSynthesizeHandler, {
      persona: { name: 'Maya', role: 'Friend' },
      userPrompt: 'together wearing this coat',
      continuityOptions,
    });

    assert.equal(studioRes.result?.mode, 'selfie');
    assert.equal(vertexRes.result?.mode, 'selfie');
    assert.equal(endpointRes.result?.mode, 'selfie');
    assert.equal(studioRes.result?.continuity?.outfit, 'red wool coat over black turtleneck');
    assert.equal(vertexRes.result?.continuity?.setting, 'corner cafe window seat');
    assert.equal(endpointRes.result?.continuity?.lighting, 'warm overcast indoor glow');

    assert.equal(prompts.length, 3);
    for (const p of prompts) {
      assert.ok(p.includes('VISUAL SCENE CONTINUITY'), 'Expected continuity section');
      assert.ok(p.includes('corner booth cafe'), 'Expected prior setting');
      assert.ok(p.includes('TEMPORARY @atc IMAGE REFERENCE ACTIVE'), 'Expected @atc section');
      assert.ok(p.includes('wear this red coat'), 'Expected @atc caption');
      assert.ok(p.includes('COMPANION FRAMING (@me ACTIVE)'), 'Expected @me section');
      assert.ok(p.includes('Alex'), 'Expected companion name');
    }
  } finally {
    upstream.mock.restore();
  }
});

test('all image generation routes order multi-image inlineData parts deterministically ([persona, last, atc, me])', async () => {
  const requests: any[] = [];
  const upstream = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    requests.push(args);
    return {
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'OUT_B64' } }] } }],
    };
  });

  const PERSONA_B64 = 'UEVSU09OQV9BVkFUQVI=';
  const LAST_B64 = 'TEFTVF9HRU5FUkFURUQ=';
  const ATC_B64 = 'QVRDX0ZBU0hJT05fUkVG';
  const ME_B64 = 'VVNFUl9NRV9BVkFUQVI=';

  const payload = {
    mode: 'candid' as const,
    is_persona_subject: true,
    user_wants_posed: false,
    action_and_setting: 'posing together at the cafe window wearing the @atc coat',
    userRequest: 'photo together with me in that coat',
    avatarBase64: PERSONA_B64,
    avatarMimeType: 'image/png',
    lastGeneratedImageBase64: LAST_B64,
    lastGeneratedImageMimeType: 'image/jpeg',
    atcImageBase64: ATC_B64,
    atcImageMimeType: 'image/webp',
    atcCaption: 'wear this red wool coat',
    userAvatarBase64: ME_B64,
    userAvatarMimeType: 'image/jpeg',
    userName: 'Alex',
    lastSceneContext: {
      setting: 'corner booth at cozy cafe',
      outfit: 'cream sweater',
      lighting: 'warm glow',
      updatedAt: '2026-12-16T09:00:00.000Z',
    },
    personaName: 'Maya',
  };

  try {
    const studioRes = await generatePersonaImage({
      ...payload,
      settings: { aiProvider: 'studio', apiKey: 'synthetic' } as any,
    });
    const vertexRes = await handleVertexImageGeneration(payload);
    const endpointRes = await endpoint(imageGenerateHandler, payload);

    assert.ok(studioRes.ok);
    assert.ok(vertexRes.ok);
    assert.ok(endpointRes.imageData);

    assert.equal(requests.length, 3);
    for (const req of requests) {
      const parts = req.contents[0].parts;
      assert.equal(parts.length, 5, 'Expected 4 inlineData images + 1 prompt text part');
      assert.equal(parts[0].inlineData.data, PERSONA_B64);
      assert.equal(parts[1].inlineData.data, LAST_B64);
      assert.equal(parts[2].inlineData.data, ATC_B64);
      assert.equal(parts[3].inlineData.data, ME_B64);
      const textPart: string = parts[4].text;
      assert.ok(textPart.includes('[Image 1] Primary Persona Identity (Maya)'));
      assert.ok(textPart.includes('[Image 2] Most Recent Scene Continuity'));
      assert.ok(textPart.includes('[Image 3] Temporary @atc Reference'));
      assert.ok(textPart.includes('wear this red wool coat'));
      assert.ok(textPart.includes('[Image 4] Companion / User Identity (@me) (Alex)'));
      assert.ok(textPart.includes('corner booth at cozy cafe'));
    }
    assert.equal(requests[1].contents[0].parts[4].text, requests[0].contents[0].parts[4].text);
    assert.equal(requests[2].contents[0].parts[4].text, requests[0].contents[0].parts[4].text);
  } finally {
    upstream.mock.restore();
  }
});

test('imageContinuity utility helpers validate MIME/base64, format scene summaries, and safe-noop downscale in Node', async () => {
  const parsed = resolveImageMimeAndBase64('data:image/webp;base64,QUJD');
  assert.deepEqual(parsed, { mimeType: 'image/webp', data: 'QUJD' });
  assert.equal(resolveImageMimeAndBase64('https://example.com/photo.jpg'), null);
  assert.equal(resolveImageMimeAndBase64('data:text/plain;base64,QUJD'), null);

  const summary = formatLastSceneContextPrompt({
    mode: 'selfie',
    setting: 'rooftop terrace',
    outfit: 'black leather jacket',
    lighting: 'sunset amber',
    updatedAt: '2026-12-16T18:00:00.000Z',
  });
  assert.ok(summary.includes('Mode: selfie'));
  assert.ok(summary.includes('Setting: rooftop terrace'));
  assert.ok(summary.includes('Outfit: black leather jacket'));

  const sampleDataUrl = 'data:image/jpeg;base64,QUJD';
  assert.equal(await downscaleReferenceImageDataUrl(sampleDataUrl), sampleDataUrl);
});

test('resolvePhotoContinuityPlan enforces 4-hour gap reset, same-day location outfit carry-over, and Nano Banana 3 fallback-only behavior', async () => {
  const baseTime = Date.parse('2026-12-18T10:00:00.000Z');
  const prevMsg: Message = {
    id: 'img-1',
    sender: 'other',
    text: 'lying in bed with coffee',
    date: '2026-12-18',
    timestamp: '10:00',
    timestampEpoch: baseTime,
    attachment: { name: 'Photo', data: 'data:image/jpeg;base64,ABC', type: 'image' },
  };
  const lastScene: LastGeneratedImageContext = {
    outfit: 'pastel lilac chunky knit crew-neck sweater',
    setting: 'bedroom bed with wooden headboard',
    lighting: 'morning bedroom lamp light',
    pose: 'propped against beige pillows',
    mode: 'selfie',
    updatedAt: '2026-12-18T10:00:00.000Z',
  };

  // 1. Back-to-back within 4 hours in same room -> keep [Image 2] pixels + outfit lock
  const backToBack = resolvePhotoContinuityPlan({
    messages: [prevMsg, { id: 'u-1', sender: 'me', text: 'send another one', timestamp: '10:15', date: '2026-12-18' }],
    prevPhotoMsg: prevMsg,
    lastSceneContext: lastScene,
    nowEpoch: baseTime + 20 * 60 * 1000,
    todayDate: '2026-12-18',
    userRequest: 'send another pic looking cute',
  });
  assert.equal(backToBack.attachLastSceneImage, true);
  assert.equal(backToBack.expiredByTimeGap, false);
  assert.equal(backToBack.lockedOutfit, 'pastel lilac chunky knit crew-neck sweater');

  // 2. Location change within 4h window -> drop old bedroom [Image 2] pixels, retain text outfit lock
  const movedToCafe = resolvePhotoContinuityPlan({
    messages: [prevMsg, { id: 'u-2', sender: 'me', text: 'did you reach the cafe?', timestamp: '11:30', date: '2026-12-18' }],
    prevPhotoMsg: prevMsg,
    lastSceneContext: lastScene,
    sessionMemory: {
      todayDate: '2026-12-18',
      currentLocation: 'Campus Cafe',
      currentCompany: 'Alone',
      todayTimeline: ['Went to Campus Cafe'],
    },
    nowEpoch: baseTime + 90 * 60 * 1000,
    todayDate: '2026-12-18',
    userRequest: 'show me your coffee table at the cafe',
  });
  assert.equal(movedToCafe.attachLastSceneImage, false, 'Must withhold bedroom pixels after location shift');
  assert.equal(movedToCafe.locationChanged, true);
  assert.equal(movedToCafe.carryOutfitTextOnly, true);
  assert.equal(movedToCafe.lockedOutfit, 'pastel lilac chunky knit crew-neck sweater');

  // 3. After > 4 hours -> full reset (no [Image 2] and no stale outfit lock)
  const afterFourHours = resolvePhotoContinuityPlan({
    messages: [prevMsg],
    prevPhotoMsg: prevMsg,
    lastSceneContext: lastScene,
    nowEpoch: baseTime + PHOTO_SCENE_CONTINUITY_MAX_GAP_MS + 60_000,
    todayDate: '2026-12-18',
    userRequest: 'send a photo',
  });
  assert.equal(afterFourHours.attachLastSceneImage, false);
  assert.equal(afterFourHours.expiredByTimeGap, true);
  assert.equal(afterFourHours.lockedOutfit, undefined);

  // 4. Default model is Nano Banana 3 and only drops down if primary call fails
  assert.equal(DEFAULT_IMAGE_MODEL, 'gemini-nano-banana-3');
  const triedModels: string[] = [];
  let calls = 0;
  const fallbackMock = mock.method(Models.prototype as any, 'generateContentInternal', async (args: any) => {
    triedModels.push(args.model);
    calls++;
    if (calls === 1) throw new Error('503 Nano Banana 3 temporarily busy');
    return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'RECOVERED' } }] } }] };
  });
  try {
    const recovered = await generatePersonaImage({
      mode: 'selfie',
      is_persona_subject: true,
      action_and_setting: 'smiling at cafe',
      avatarBase64: 'AAAA',
      avatarMimeType: 'image/jpeg',
      settings: { aiProvider: 'studio', apiKey: 'synthetic' } as any,
    });
    assert.equal(recovered.ok, true);
    assert.deepEqual(triedModels, ['gemini-nano-banana-3', 'gemini-nano-banana-2.1']);
  } finally {
    fallbackMock.mock.restore();
  }
});
