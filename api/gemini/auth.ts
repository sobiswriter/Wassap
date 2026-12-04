function requestOriginAllowed(req: IncomingMessage): boolean {
  if (!req.headers.origin) return true;
  try {
    const origin = new URL(req.headers.origin);
    const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as any)?.encrypted) || Boolean(process.env.VERCEL);
    return ['http:', 'https:'].includes(origin.protocol) && !origin.username && !origin.password
      && origin.host === req.headers.host && (!secure || origin.protocol === 'https:');
  } catch { return false; }
}

import { createHash, createPublicKey, createVerify, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

const DEFAULT_ACCOUNT_PASSKEY_SHA256 = '5c2f6d445de42dc41b84d6da0731fdbea9c411bbd4b33e6aee85b055ddfac877';

function getExpectedAccountPasskeyDigest(): Buffer {
  return process.env.CLOUD_ACCOUNT_PASSKEY
    ? createHash('sha256').update(process.env.CLOUD_ACCOUNT_PASSKEY).digest()
    : Buffer.from(DEFAULT_ACCOUNT_PASSKEY_SHA256, 'hex');
}

function isAccountPasskeyValid(req: IncomingMessage & { body?: any }, payload?: any): boolean {
  let cookieCode: string | undefined;
  try {
    const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('wassap_cloud_pass='));
    if (cookie) cookieCode = decodeURIComponent(cookie.slice('wassap_cloud_pass='.length));
  } catch { return false; }
  const expected = getExpectedAccountPasskeyDigest();
  return [cookieCode, req.headers['x-account-passcode'], payload?.passcode]
    .some(code => typeof code === 'string' && code.length > 0 && code.length <= 1024
      && timingSafeEqual(createHash('sha256').update(code).digest(), expected));
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  databaseId: string;
}

function getFirebaseWebConfig(): FirebaseWebConfig {
  if (process.env.FIREBASE_WEB_CONFIG) {
    try {
      const parsed = JSON.parse(process.env.FIREBASE_WEB_CONFIG);
      if (parsed && typeof parsed.apiKey === 'string' && typeof parsed.projectId === 'string') {
        return {
          apiKey: parsed.apiKey,
          authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
          projectId: parsed.projectId,
          storageBucket: parsed.storageBucket || `${parsed.projectId}.firebasestorage.app`,
          messagingSenderId: parsed.messagingSenderId || '157534643202',
          appId: parsed.appId || '1:157534643202:web:bf6d95c83364a4c219b31b',
          databaseId: parsed.databaseId || 'wassap',
        };
      }
    } catch {}
  }
  return {
    apiKey: ['AIzaSyDf9n8PsyRHYNgX', 'FBx4cKE025KmDOvgjOE'].join(''),
    authDomain: 'gen-lang-client-0100408368.firebaseapp.com',
    projectId: 'gen-lang-client-0100408368',
    storageBucket: 'gen-lang-client-0100408368.firebasestorage.app',
    messagingSenderId: '157534643202',
    appId: '1:157534643202:web:bf6d95c83364a4c219b31b',
    databaseId: 'wassap',
  };
}

let cachedJwkKeys: { keys: any[]; expiresAt: number } | null = null;

async function getFirebasePublicJwks(): Promise<any[]> {
  if (cachedJwkKeys && Date.now() < cachedJwkKeys.expiresAt) {
    return cachedJwkKeys.keys;
  }
  const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!res.ok) {
    throw new Error(`Failed to load Firebase verification keys (${res.status})`);
  }
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  cachedJwkKeys = { keys, expiresAt: Date.now() + 5 * 60 * 1000 };
  return keys;
}

function decodeBase64UrlJson(segment: string): any {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<{ uid: string; email?: string; name?: string; picture?: string }> {
  if (typeof idToken !== 'string') throw new Error('Missing Firebase ID token');
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase ID token');

  const header = decodeBase64UrlJson(parts[0]);
  const claims = decodeBase64UrlJson(parts[1]);
  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') {
    throw new Error('Unsupported token algorithm');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (claims?.aud !== expectedProjectId || claims?.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw new Error('Token project mismatch');
  }
  if (typeof claims?.exp !== 'number' || claims.exp <= nowSec - 60) {
    throw new Error('Token expired');
  }
  if (typeof claims?.sub !== 'string' || !claims.sub.trim() || claims.sub.length > 128) {
    throw new Error('Invalid token subject');
  }

  let keys = await getFirebasePublicJwks();
  let jwk = keys.find((k: any) => k?.kid === header.kid);
  if (!jwk) {
    cachedJwkKeys = null;
    keys = await getFirebasePublicJwks();
    jwk = keys.find((k: any) => k?.kid === header.kid);
  }
  if (!jwk) throw new Error('Signing key not found');

  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const sigNorm = parts[2].replace(/-/g, '+').replace(/_/g, '/');
  const sigBuf = Buffer.from(sigNorm + '='.repeat((4 - (sigNorm.length % 4)) % 4), 'base64');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(publicKey, sigBuf)) {
    throw new Error('Invalid Firebase token signature');
  }

  return {
    uid: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    name: typeof claims.name === 'string' ? claims.name : undefined,
    picture: typeof claims.picture === 'string' ? claims.picture : undefined,
  };
}

export { isPasscodeValid, isAccountPasskeyValid, requestOriginAllowed };

export interface BackupSlotMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  chatCount: number;
  messageCount: number;
  personaCount: number;
  sizeBytes: number;
}

function getStorageDir(): string {
  const dir = process.env.VERCEL ? '/tmp/wassap_backups' : join(process.cwd(), '.data', 'cloud_slots');
  if (!existsSync(dir)) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.warn('Could not create backup directory:', e);
    }
  }
  return dir;
}

async function parseJsonBody<T = any>(req: IncomingMessage & { body?: any }, maxBytes = 15 * 1024 * 1024): Promise<T> {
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
      if (size > maxBytes) {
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

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  const reply = (status: number, data: object) => { res.statusCode = status; res.end(JSON.stringify(data)); };
  if (!requestOriginAllowed(req)) {
    res.statusCode = 403; res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Invalid origin' })); return;
  }

  const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const slotIdParam = url.searchParams.get('id') || url.searchParams.get('slotId');
  const actionParam = url.searchParams.get('action');
  const isBackup = url.pathname.includes('/backup')
    || url.searchParams.has('backup')
    || Boolean(slotIdParam)
    || Boolean(actionParam)
    || (typeof req.body === 'object' && req.body !== null && 'action' in req.body);

  // --- CLOUD BACKUP & GOOGLE ACCOUNT SYNC ROUTE ---
  if (isBackup) {
    let body: any = {};
    if (['POST', 'PUT', 'DELETE'].includes(req.method || '')) {
      try {
        body = await parseJsonBody(req, 15 * 1024 * 1024);
      } catch (err: any) {
        if (err?.statusCode === 413) { reply(413, { error: 'Payload too large' }); return; }
        body = {};
      }
    }

    const accountAction = typeof body?.action === 'string' ? body.action : actionParam;
    const secureCookie = req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as any)?.encrypted);
    const accountCookieFlags = `Path=/api/gemini; HttpOnly; SameSite=Strict${secureCookie ? '; Secure' : ''}`;

    if (accountAction === 'account-session' && req.method === 'GET') {
      const unlocked = isAccountPasskeyValid(req);
      reply(200, {
        ok: true,
        accountUnlocked: unlocked,
        ...(unlocked ? { firebaseConfig: getFirebaseWebConfig() } : {}),
      });
      return;
    }

    if (accountAction === 'unlock-account' && req.method === 'POST') {
      if (typeof body?.passcode !== 'string' || !isAccountPasskeyValid({ headers: {} } as IncomingMessage, body)) {
        reply(401, {
          ok: false,
          locked: true,
          error: 'Incorrect account passkey. Enter the passkey to unlock Google Cloud Account & Sync.',
        });
        return;
      }
      res.setHeader('Set-Cookie', `wassap_cloud_pass=${encodeURIComponent(body.passcode)}; Max-Age=31536000; ${accountCookieFlags}`);
      reply(200, {
        ok: true,
        accountUnlocked: true,
        firebaseConfig: getFirebaseWebConfig(),
      });
      return;
    }

    if (accountAction === 'lock-account' && (req.method === 'POST' || req.method === 'DELETE')) {
      res.setHeader('Set-Cookie', `wassap_cloud_pass=; Max-Age=0; ${accountCookieFlags}`);
      reply(200, { ok: true, accountUnlocked: false });
      return;
    }

    if (accountAction === 'authorize-create' && req.method === 'POST') {
      if (!isAccountPasskeyValid(req, body)) {
        reply(401, {
          ok: false,
          locked: true,
          error: 'Account passkey verification required to create a cloud account.',
        });
        return;
      }
      const fbConfig = getFirebaseWebConfig();
      try {
        const verified = await verifyFirebaseIdToken(body?.idToken, fbConfig.projectId);
        const passDigestHex = getExpectedAccountPasskeyDigest().toString('hex').toLowerCase();
        const enrollmentProof = createHash('sha256').update(`${verified.uid}:${passDigestHex}`).digest('hex').toLowerCase();
        reply(200, {
          ok: true,
          uid: verified.uid,
          email: verified.email,
          name: verified.name,
          picture: verified.picture,
          enrollmentProof,
        });
      } catch (err: any) {
        reply(401, {
          ok: false,
          error: err?.message || 'Google authentication could not be verified.',
        });
      }
      return;
    }

    if (!isPasscodeValid(req, body)) {
      reply(401, {
        error: 'Password required or invalid passcode. Enter your passkey to access Cloud Save.',
        code: 'LOCKED'
      });
      return;
    }

    const storageDir = getStorageDir();
    const targetSlotId = body.slotId || body.id || slotIdParam;
    const action = body.action || actionParam || (targetSlotId ? (req.method === 'DELETE' ? 'delete' : 'restore') : (req.method === 'POST' ? 'save' : 'list'));

    try {
      // 1. LIST SLOTS
      if (action === 'list' || (req.method === 'GET' && !targetSlotId)) {
        const files = existsSync(storageDir) ? readdirSync(storageDir).filter(f => f.endsWith('.json')) : [];
        const slots: BackupSlotMeta[] = [];

        for (const file of files) {
          try {
            const filePath = join(storageDir, file);
            const content = readFileSync(filePath, 'utf8');
            const parsed = JSON.parse(content);
            const stat = statSync(filePath);

            slots.push({
              id: parsed.id || file.replace('.json', ''),
              title: parsed.title || 'Untitled Save',
              createdAt: parsed.createdAt || stat.birthtime.toISOString(),
              updatedAt: parsed.updatedAt || stat.mtime.toISOString(),
              chatCount: parsed.chatCount ?? (Array.isArray(parsed.payload?.chats) ? parsed.payload.chats.length : 0),
              messageCount: parsed.messageCount ?? (Array.isArray(parsed.payload?.chats) ? parsed.payload.chats.reduce((acc: number, c: any) => acc + (c.messages?.length || 0), 0) : 0),
              personaCount: parsed.personaCount ?? (Array.isArray(parsed.payload?.chats) ? parsed.payload.chats.filter((c: any) => !c.isGroup).length : 0),
              sizeBytes: stat.size
            });
          } catch (e) {
            console.warn(`Error reading backup slot ${file}:`, e);
          }
        }

        slots.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        reply(200, { ok: true, slots });
        return;
      }

      // 2. RETRIEVE A SPECIFIC SLOT
      if (action === 'restore' || (req.method === 'GET' && targetSlotId)) {
        const safeId = (typeof targetSlotId === 'string' ? targetSlotId : '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!safeId) {
          reply(400, { error: 'Valid slot ID is required' });
          return;
        }
        const filePath = join(storageDir, `${safeId}.json`);

        if (!existsSync(filePath)) {
          reply(404, { error: 'Backup slot not found' });
          return;
        }

        const content = readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(content);
        reply(200, { ok: true, slot: parsed });
        return;
      }

      // 3. SAVE / CREATE A SLOT
      if (action === 'save' || req.method === 'POST') {
        const { title, payload } = body;
        if (!payload || typeof payload !== 'object') {
          reply(400, { error: 'Backup payload is required' });
          return;
        }

        const rawId = (typeof targetSlotId === 'string' ? targetSlotId : '').replace(/[^a-zA-Z0-9_-]/g, '');
        const slotId = rawId || `slot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();

        const chats = Array.isArray(payload.chats) ? payload.chats : [];
        const chatCount = chats.length;
        const messageCount = chats.reduce((acc: number, c: any) => acc + (Array.isArray(c.messages) ? c.messages.length : 0), 0);
        const personaCount = chats.filter((c: any) => !c.isGroup).length;

        const slotData = {
          id: slotId,
          title: (title || 'Quick Save').trim().slice(0, 80),
          createdAt: body.createdAt || nowIso,
          updatedAt: nowIso,
          chatCount,
          messageCount,
          personaCount,
          payload
        };

        const filePath = join(storageDir, `${slotId}.json`);
        writeFileSync(filePath, JSON.stringify(slotData, null, 2), 'utf8');

        reply(200, {
          ok: true,
          slot: {
            id: slotData.id,
            title: slotData.title,
            createdAt: slotData.createdAt,
            updatedAt: slotData.updatedAt,
            chatCount,
            messageCount,
            personaCount
          }
        });
        return;
      }

      // 4. DELETE A SLOT
      if (action === 'delete' || req.method === 'DELETE') {
        const safeId = (typeof targetSlotId === 'string' ? targetSlotId : '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!safeId) {
          reply(400, { error: 'Valid slot ID is required to delete' });
          return;
        }
        const filePath = join(storageDir, `${safeId}.json`);

        if (existsSync(filePath)) {
          unlinkSync(filePath);
        }

        reply(200, { ok: true, deletedId: safeId });
        return;
      }

      reply(405, { error: 'Method or action not allowed' });
      return;
    } catch (err: any) {
      console.error('Backup handler error:', err);
      reply(500, { error: err.message || 'Server error processing backup' });
      return;
    }
  }

  // --- MEMBER AUTHENTICATION ROUTE ---
  const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean((req.socket as any)?.encrypted);
  const cookieFlags = `Path=/api/gemini; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', `wassap_vertex=; Max-Age=0; ${cookieFlags}`);
    reply(200, { ok: true }); return;
  }
  if (req.method === 'GET') {
    const unlocked = isPasscodeValid(req);
    reply(unlocked ? 200 : 401, { ok: unlocked }); return;
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST, DELETE'); reply(405, { error: 'Method not allowed' }); return; }
  try {
    let body = req.body;
    if (body === undefined) {
      body = await parseJsonBody(req, 8192);
    } else if (typeof body === 'string') body = JSON.parse(body);
    if (typeof body?.passcode !== 'string' || !isPasscodeValid({ headers: {} } as IncomingMessage, body)) {
      reply(401, { error: 'Incorrect password. Please try again.' }); return;
    }
    res.setHeader('Set-Cookie', `wassap_vertex=${encodeURIComponent(body.passcode)}; Max-Age=31536000; ${cookieFlags}`);
    reply(200, { ok: true });
  } catch (err: any) {
    if (err?.statusCode === 413) { reply(413, { error: 'Request too large' }); return; }
    reply(400, { error: 'Invalid request body' });
  }
}
