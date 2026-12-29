import statusHandler from '../api/gemini/status';
import authHandler, { isPasscodeValid, requestOriginAllowed } from '../api/gemini/auth';
export { isPasscodeValid };
import type { IncomingMessage, ServerResponse } from 'http';
import { 
  handleVertexChat, 
  handleVertexAudioTranscribe,
  handleVertexActivityBlueprint,
  handleVertexCuratorSuggest,
  handleVertexMovieBeatSheet,
  handleVertexDiary, 
  handleVertexTTS, 
  handleVertexImageSynthesis, 
  handleVertexImageGeneration, 
  handleVertexImageExcuse 
} from './vertexHandler';
import voicesHandler from '../api/gemini/voices';
import { handleLiveRequest } from '../api/gemini/live';

export async function parseJsonBody<T = any>(req: IncomingMessage & { body?: any }): Promise<T> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') {
      return req.body as T;
    }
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

export function sendJson(res: ServerResponse & { status?: (code: number) => any; json?: (data: any) => any }, statusCode: number, data: any) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode).json(data);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export async function handleGeminiApiMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void
) {
  const url = req.url?.split('?')[0] || '';
  if (url.startsWith('/api/gemini/') && !requestOriginAllowed(req)) { sendJson(res, 403, { error: 'Invalid origin' }); return; }
  if (url.startsWith('/api/gemini/')) res.setHeader('Cache-Control', 'no-store');

  if (url === '/api/gemini/auth') { await authHandler(req, res); return; }
  if (url === '/api/gemini/live') { await handleLiveRequest(req, res); return; }

  if (req.method === 'POST' && (url === '/api/gemini/generate' || url === '/api/gemini/chat')) {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      if (payload?.action === 'transcribe') {
        const result = await handleVertexAudioTranscribe(payload);
        if (result.ok) {
          sendJson(res, 200, { ok: true, transcript: result.transcript, model: result.model });
        } else {
          sendJson(res, 500, { ok: false, error: result.error });
        }
        return;
      }

      if (payload?.action === 'activity-blueprint') {
        const result = await handleVertexActivityBlueprint(payload);
        if (result.ok) {
          sendJson(res, 200, { ok: true, rawText: result.rawText, grounded: result.grounded, model: result.model });
        } else {
          sendJson(res, 500, { ok: false, error: result.error });
        }
        return;
      }

      if (payload?.action === 'curator-suggest') {
        const result = await handleVertexCuratorSuggest(payload);
        if (result.ok) {
          sendJson(res, 200, { ok: true, rawText: result.rawText, model: result.model });
        } else {
          sendJson(res, 500, { ok: false, error: result.error });
        }
        return;
      }

      if (payload?.action === 'movie-beatsheet') {
        const result = await handleVertexMovieBeatSheet(payload);
        if (result.ok) {
          sendJson(res, 200, { ok: true, rawText: result.rawText, grounded: result.grounded, model: result.model });
        } else {
          sendJson(res, 500, { ok: false, error: result.error });
        }
        return;
      }

      const result = await handleVertexChat(payload);
      if (result.ok) {
        sendJson(res, 200, { text: result.text });
      } else {
        sendJson(res, 500, { error: result.error });
      }
    } catch (err: any) {
      console.error('[API Error /generate]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (req.method === 'POST' && url === '/api/gemini/diary') {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      const result = await handleVertexDiary(payload);
      if (result.ok) {
        sendJson(res, 200, { text: result.text });
      } else {
        sendJson(res, 500, { error: result.error });
      }
    } catch (err: any) {
      console.error('[API Error /diary]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (req.method === 'POST' && url === '/api/gemini/tts') {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      const result = await handleVertexTTS(payload);
      if (result.ok) {
        sendJson(res, 200, { audioData: result.audioData, mimeType: result.mimeType });
      } else {
        sendJson(res, 500, { error: result.error });
      }
    } catch (err: any) {
      console.error('[API Error /tts]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (url.startsWith('/api/gemini/voices')) {
    await voicesHandler(req, res);
    return;
  }

  if (req.method === 'POST' && url === '/api/gemini/image-synthesize') {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      const result = await handleVertexImageSynthesis(payload);
      if (result.ok) {
        sendJson(res, 200, { result: result.result });
      } else {
        sendJson(res, 500, { error: result.error });
      }
    } catch (err: any) {
      console.error('[API Error /image-synthesize]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (req.method === 'POST' && url === '/api/gemini/image-generate') {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      const result = await handleVertexImageGeneration(payload);
      if (result.ok) {
        sendJson(res, 200, { imageData: result.imageData });
      } else {
        sendJson(res, 500, { error: result.error, blocked: result.blocked });
      }
    } catch (err: any) {
      console.error('[API Error /image-generate]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (req.method === 'POST' && url === '/api/gemini/image-excuse') {
    try {
      const payload = await parseJsonBody(req);
      if (!isPasscodeValid(req, payload)) {
        sendJson(res, 401, {
          error: "Built-in Cloud (Vertex AI) is locked behind password protection. Please enter the passcode in Settings.",
          code: "LOCKED"
        });
        return;
      }

      const result = await handleVertexImageExcuse(payload);
      if (result.ok) {
        sendJson(res, 200, { text: result.text });
      } else {
        sendJson(res, 500, { error: result.error });
      }
    } catch (err: any) {
      console.error('[API Error /image-excuse]:', err);
      sendJson(res, err?.statusCode === 413 ? 413 : 400, { error: err.message || 'Invalid request body' });
    }
    return;
  }

  if (url === '/api/gemini/status') { await statusHandler(req, res); return; }
  if (url.startsWith('/api/gemini/backup') || url.startsWith('/api/gemini/auth')) { await authHandler(req, res); return; }

  if (url === '/api/giphy/search') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-giphy-key');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      const parsedUrl = new URL(req.url || '', 'http://localhost');
      const q = (parsedUrl.searchParams.get('q') || '').trim();
      const type = (parsedUrl.searchParams.get('type') || 'gifs').toLowerCase();
      const limit = Math.min(parseInt(parsedUrl.searchParams.get('limit') || '24', 10) || 24, 50);
      const key = (
        parsedUrl.searchParams.get('apiKey') ||
        (req.headers['x-giphy-key'] as string) ||
        process.env.GIPHY_API_KEY ||
        process.env.VITE_GIPHY_API_KEY ||
        ''
      ).trim();

      if (!key) {
        sendJson(res, 400, {
          ok: false,
          error: 'NO_KEY',
          message: 'No GIPHY API key configured. Enter a key in Settings or environment variables.',
        });
        return;
      }

      const endpointType = type === 'stickers' ? 'stickers' : 'gifs';
      const baseUrl = q
        ? `https://api.giphy.com/v1/${endpointType}/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&limit=${limit}&rating=g`
        : `https://api.giphy.com/v1/${endpointType}/trending?api_key=${encodeURIComponent(key)}&limit=${limit}&rating=g`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      const giphyRes = await fetch(baseUrl, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (!giphyRes.ok) {
        const errData = await giphyRes.json().catch(() => ({}));
        sendJson(res, giphyRes.status, {
          ok: false,
          error: errData?.meta?.msg || 'GIPHY API request failed',
          status: giphyRes.status,
        });
        return;
      }

      const json = await giphyRes.json();
      const items = (json.data || []).map((item: any) => ({
        id: item.id,
        name: item.title?.replace(/ GIF$/i, '').trim() || (type === 'stickers' ? 'Sticker' : 'GIF'),
        category: 'trending',
        url: item.images?.fixed_height?.url || item.images?.original?.url || item.images?.downsized?.url || item.url,
        previewUrl: item.images?.fixed_height_small?.url || item.images?.fixed_height?.url,
        tags: [item.title || 'giphy', type],
      }));

      sendJson(res, 200, { ok: true, data: items });
    } catch (err: any) {
      console.error('[API Error /giphy/search]:', err);
      sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
    }
    return;
  }

  next();
}
