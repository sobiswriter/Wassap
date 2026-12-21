import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  isVertexPlatformApiKey,
  sanitizeVertexProjectId,
  resolveVertexEndpointUrl,
  describeCustomKeyError,
} from '../utils/customGeminiClient';
import { getGeminiResponse, testCustomApiKey } from '../services/geminiService';

test('Vertex AI platform key helpers detect AQ. keys and build safe URLs', () => {
  assert.equal(isVertexPlatformApiKey('AQ.fixture-key'), true);
  assert.equal(isVertexPlatformApiKey('  AQ.fixture-key  '), true);
  assert.equal(isVertexPlatformApiKey('AIzaFixtureKey'), false);
  assert.equal(isVertexPlatformApiKey(''), false);

  assert.equal(sanitizeVertexProjectId('gen-lang-client-0100408368'), 'gen-lang-client-0100408368');
  assert.equal(sanitizeVertexProjectId('157534643202'), '157534643202');
  assert.equal(sanitizeVertexProjectId('bad/project?id=1'), '');
  assert.equal(sanitizeVertexProjectId('../other'), '');

  const expressUrl = 'https://aiplatform.googleapis.com/v1beta1/publishers/google/models/gemini-4-hydrogen:generateContent';
  assert.equal(resolveVertexEndpointUrl(expressUrl, { vertexCustomLocation: 'express', vertexCustomProjectId: 'my-proj-123' }), expressUrl);
  assert.equal(
    resolveVertexEndpointUrl(expressUrl, { vertexCustomLocation: 'global', vertexCustomProjectId: 'my-proj-123' }),
    'https://aiplatform.googleapis.com/v1beta1/projects/my-proj-123/locations/global/publishers/google/models/gemini-4-hydrogen:generateContent'
  );
  assert.equal(
    resolveVertexEndpointUrl(expressUrl, { vertexCustomLocation: 'us', vertexCustomProjectId: 'my-proj-123' }),
    'https://aiplatform.us.rep.googleapis.com/v1beta1/projects/my-proj-123/locations/us/publishers/google/models/gemini-4-hydrogen:generateContent'
  );
  assert.equal(
    resolveVertexEndpointUrl(expressUrl, { vertexCustomLocation: 'global', vertexCustomProjectId: 'bad/id' }),
    expressUrl
  );
});

test('describeCustomKeyError preserves real 403 billing and 404 region errors', () => {
  const billingErr = {
    status: 403,
    message: JSON.stringify({
      error: {
        code: 403,
        message: 'Access requires an eligible paid billing account in a supported region, subject to our terms and policies.',
        status: 'PERMISSION_DENIED',
      },
    }),
  };
  const billingText = describeCustomKeyError(billingErr, true);
  assert.match(billingText, /Vertex AI permission denied \(403\)/);
  assert.match(billingText, /eligible paid billing account/);

  const notFoundErr = { status: 404, message: 'Publisher model was not found in asia-southeast1.' };
  const notFoundText = describeCustomKeyError(notFoundErr, true);
  assert.match(notFoundText, /404/);
  assert.match(notFoundText, /asia-southeast1/);
});

test('foreground chat routes AQ. Vertex Platform keys properly and reports 403/404 truthfully', async () => {
  const calls: { url: string; key: string | null }[] = [];
  let mode: 'ok' | '403' | '404' = 'ok';

  const fetchMock = mock.method(globalThis, 'fetch', async (input: any, init?: RequestInit) => {
    const url = String(input?.url || input);
    const headers = new Headers(init?.headers || input?.headers);
    calls.push({ url, key: headers.get('x-goog-api-key') });

    if (mode === '403') {
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'Access requires an eligible paid billing account in a supported region, subject to our terms and policies.',
            status: 'PERMISSION_DENIED',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (mode === '404') {
      return new Response(
        JSON.stringify({
          error: { code: 404, message: 'Model not found in region.', status: 'NOT_FOUND' },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Vertex key ok' }] }, finishReason: 'STOP' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const controller = new AbortController();
  try {
    const base = { theme: 'dark' as const, shareUserInfo: true, aiProvider: 'studio' as const, apiKey: 'AQ.fixture-vertex-key', selectedModel: 'gemini-4-hydrogen' };

    assert.equal(await getGeminiResponse({ name: 'Test' }, [{ text: 'Hi', sender: 'me' }], undefined, undefined, base, undefined, undefined, undefined, controller.signal), 'Vertex key ok');
    assert.equal(calls.at(-1)!.url, 'https://aiplatform.googleapis.com/v1beta1/publishers/google/models/gemini-4-hydrogen:generateContent');
    assert.equal(calls.at(-1)!.key, 'AQ.fixture-vertex-key');

    assert.equal(
      await getGeminiResponse({ name: 'Test' }, [{ text: 'Hi', sender: 'me' }], undefined, undefined, {
        ...base,
        vertexCustomLocation: 'global',
        vertexCustomProjectId: 'fixture-proj-123',
      }, undefined, undefined, undefined, controller.signal),
      'Vertex key ok'
    );
    assert.equal(calls.at(-1)!.url, 'https://aiplatform.googleapis.com/v1beta1/projects/fixture-proj-123/locations/global/publishers/google/models/gemini-4-hydrogen:generateContent');

    assert.equal(
      await getGeminiResponse({ name: 'Test' }, [{ text: 'Hi', sender: 'me' }], undefined, undefined, {
        ...base,
        vertexCustomLocation: 'us',
        vertexCustomProjectId: 'fixture-proj-123',
      }, undefined, undefined, undefined, controller.signal),
      'Vertex key ok'
    );
    assert.equal(calls.at(-1)!.url, 'https://aiplatform.us.rep.googleapis.com/v1beta1/projects/fixture-proj-123/locations/us/publishers/google/models/gemini-4-hydrogen:generateContent');

    mode = '403';
    const reply403 = await getGeminiResponse({ name: 'Test' }, [{ text: 'Hi', sender: 'me' }], undefined, undefined, base, undefined, undefined, undefined, controller.signal);
    assert.match(reply403, /eligible paid billing account/);
    assert.doesNotMatch(reply403, /^Invalid API Key/);

    mode = '404';
    const reply404 = await getGeminiResponse({ name: 'Test' }, [{ text: 'Hi', sender: 'me' }], undefined, undefined, base, undefined, undefined, undefined, controller.signal);
    assert.match(reply404, /404/);

    const missingProject = await testCustomApiKey({ ...base, vertexCustomLocation: 'global', vertexCustomProjectId: '' });
    assert.equal(missingProject.ok, false);
    assert.match(missingProject.message, /GCP Project ID/);

    mode = 'ok';
    const okResult = await testCustomApiKey({ ...base, vertexCustomLocation: 'us', vertexCustomProjectId: 'fixture-proj-123' });
    assert.equal(okResult.ok, true);
    assert.match(okResult.message, /HTTP 200/);
  } finally {
    controller.abort();
    fetchMock.mock.restore();
  }
});

test('service worker routes AQ. custom keys to Vertex AI with x-goog-api-key', async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const context: any = {
    self: { addEventListener() {} }, console, URL, Date, Math, Promise, AbortController, setTimeout, clearTimeout,
    fetch: async (url: string, options: any) => {
      calls.push({ url, headers: options?.headers || {} });
      return { json: async () => ({ candidates: [{ content: { parts: [{ text: 'SW Vertex reply' }] } }] }) };
    },
  };
  runInNewContext(readFileSync('public/sw.js', 'utf8') + '\nglobalThis.replyForTest = generateSWPersonaReply;', context);

  assert.equal(
    await context.replyForTest({
      provider: 'studio',
      customApiKey: 'AQ.fixture-vertex-key',
      model: 'gemini-3.8-flash',
      chatName: 'Persona',
    }, [], undefined, 'hello'),
    'SW Vertex reply'
  );
  assert.equal(calls.at(-1)!.url, 'https://aiplatform.googleapis.com/v1beta1/publishers/google/models/gemini-3.8-flash:generateContent');
  assert.equal(calls.at(-1)!.headers['x-goog-api-key'], 'AQ.fixture-vertex-key');

  assert.equal(
    await context.replyForTest({
      provider: 'studio',
      customApiKey: 'AQ.fixture-vertex-key',
      vertexCustomLocation: 'us',
      vertexCustomProjectId: 'fixture-proj-123',
      model: 'gemini-helium',
      chatName: 'Persona',
    }, [], undefined, 'hello'),
    'SW Vertex reply'
  );
  assert.equal(calls.at(-1)!.url, 'https://aiplatform.us.rep.googleapis.com/v1beta1/projects/fixture-proj-123/locations/us/publishers/google/models/gemini-4-hydrogen:generateContent');
});
