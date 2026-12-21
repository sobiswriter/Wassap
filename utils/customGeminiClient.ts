import { GoogleGenAI } from '@google/genai';
import type { AppSettings, VertexCustomLocation } from '../types';

export type CustomKeyConfig = Pick<AppSettings, 'vertexCustomProjectId' | 'vertexCustomLocation'>;

const SAFE_GCP_PROJECT_RE = /^(?:[a-z][a-z0-9-]{4,61}[a-z0-9]|\d{6,20})$/i;
const VERTEX_EXPRESS_URL_RE = /^https:\/\/aiplatform\.googleapis\.com\/(v1(?:beta1)?)\/publishers\/google\/models\/(.+)$/;

export function isVertexPlatformApiKey(apiKey?: string): boolean {
  return typeof apiKey === 'string' && apiKey.trim().startsWith('AQ.');
}

export function normalizeVertexCustomLocation(location?: string): VertexCustomLocation {
  return location === 'global' || location === 'us' ? location : 'express';
}

export function sanitizeVertexProjectId(projectId?: string): string {
  const trimmed = typeof projectId === 'string' ? projectId.trim() : '';
  return SAFE_GCP_PROJECT_RE.test(trimmed) ? trimmed : '';
}

export function resolveVertexEndpointUrl(
  rawUrl: string,
  config?: CustomKeyConfig
): string {
  const location = normalizeVertexCustomLocation(config?.vertexCustomLocation);
  const projectId = sanitizeVertexProjectId(config?.vertexCustomProjectId);
  if (location === 'express' || !projectId) {
    return rawUrl;
  }
  const match = rawUrl.match(VERTEX_EXPRESS_URL_RE);
  if (!match) return rawUrl;
  const [, apiVersion, rest] = match;
  const host = location === 'us' ? 'aiplatform.us.rep.googleapis.com' : 'aiplatform.googleapis.com';
  return `https://${host}/${apiVersion}/projects/${encodeURIComponent(projectId)}/locations/${location}/publishers/google/models/${rest}`;
}

export function createCustomGenAI(apiKey: string, config?: CustomKeyConfig): GoogleGenAI {
  const trimmedKey = apiKey.trim();
  if (!isVertexPlatformApiKey(trimmedKey)) {
    return new GoogleGenAI({ apiKey: trimmedKey });
  }

  const location = normalizeVertexCustomLocation(config?.vertexCustomLocation);
  const projectId = sanitizeVertexProjectId(config?.vertexCustomProjectId);

  if (location === 'express' || !projectId) {
    return new GoogleGenAI({ vertexai: true, apiKey: trimmedKey });
  }

  const routedFetch: typeof fetch = (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const targetUrl = resolveVertexEndpointUrl(rawUrl, config);
    if (targetUrl === rawUrl) {
      return globalThis.fetch(input, init);
    }
    if (typeof input === 'string' || input instanceof URL) {
      return globalThis.fetch(targetUrl, init);
    }
    return globalThis.fetch(new Request(targetUrl, input), init);
  };

  return new GoogleGenAI({
    vertexai: true,
    apiKey: trimmedKey,
    httpOptions: { fetch: routedFetch },
  });
}

export function extractApiErrorMessage(error: any): string {
  const raw = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
      return parsed.error.message.trim();
    }
  } catch {}
  return raw;
}

export function describeCustomKeyError(error: any, isVertexKey: boolean): string {
  const status = error?.status ?? error?.statusCode;
  const detail = extractApiErrorMessage(error);
  const lower = detail.toLowerCase();

  if (status === 404 || lower.includes('not_found') || lower.includes('was not found')) {
    if (isVertexKey) {
      return detail
        ? `Vertex AI model not available in this endpoint/region (404): ${detail}`
        : 'Vertex AI model not available in this endpoint/region (404). Try Global or US Multi-Region with a Project ID.';
    }
    return detail ? `Model not found (404): ${detail}` : 'Model not found (404).';
  }

  if (status === 403 || lower.includes('permission_denied')) {
    if (
      lower.includes('eligible paid billing account') ||
      lower.includes('supported region') ||
      lower.includes('blocked') ||
      lower.includes('billing')
    ) {
      return `${isVertexKey ? 'Vertex AI' : 'Gemini API'} permission denied (403): ${detail}`;
    }
    return detail
      ? `${isVertexKey ? 'Vertex AI' : 'Gemini API'} access denied (403): ${detail}`
      : 'Permission denied (403). Please check your API key and project permissions.';
  }

  if (status === 401 || lower.includes('api key not valid') || lower.includes('unauthenticated')) {
    return detail
      ? `Invalid ${isVertexKey ? 'Vertex AI' : 'Gemini'} API key (401): ${detail}`
      : 'Invalid API Key. Please check your settings.';
  }

  return detail || 'Request failed. Please check your API key and endpoint settings.';
}
