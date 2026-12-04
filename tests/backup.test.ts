import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import authHandler, { isAccountPasskeyValid } from '../api/gemini/auth';

function createMockReqRes(method: string, url: string, body?: any, cookie?: string, headers: Record<string, string> = {}) {
  const req: any = {
    method,
    url,
    headers: {
      host: 'localhost',
      origin: 'http://localhost',
      cookie: cookie || '',
      ...headers
    },
    body
  };

  let statusCode = 200;
  let responseData = '';
  const resHeaders: Record<string, string> = {};

  const res: any = {
    setHeader: (name: string, val: string) => { resHeaders[name.toLowerCase()] = val; },
    statusCode: 200,
    end: (data?: string) => {
      if (data) responseData = data;
    },
    status: (code: number) => {
      statusCode = code;
      res.statusCode = code;
      return res;
    },
    json: (obj: any) => {
      responseData = JSON.stringify(obj);
    }
  };

  return { req, res, getResult: () => ({ status: res.statusCode || statusCode, headers: resHeaders, data: responseData ? JSON.parse(responseData) : {} }) };
}

test('backup handler rejects requests with missing or invalid passcode', async () => {
  const { req, res, getResult } = createMockReqRes('GET', '/api/gemini/backup');
  await authHandler(req, res);
  const result = getResult();
  assert.equal(result.status, 401);
  assert.equal(result.data.code, 'LOCKED');
});

test('backup handler allows authorized access with passcode header and saves/retrieves slots', async () => {
  // Use default expected passcode hash or env
  const validPasscode = 'SOBI5959';
  process.env.VERTEX_PASSCODE = validPasscode;

  try {
    // 1. List slots
    const { req: listReq, res: listRes, getResult: getListResult } = createMockReqRes(
      'GET',
      '/api/gemini/backup',
      undefined,
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(listReq, listRes);
    const listResult = getListResult();
    assert.equal(listResult.status, 200);
    assert.equal(listResult.data.ok, true);
    assert.ok(Array.isArray(listResult.data.slots));

    // 2. Save a test slot
    const testSlotId = `test_slot_${Date.now()}`;
    const testPayload = {
      chats: [{ id: 'test-chat-1', name: 'Test Persona', messages: [{ id: 'm1', text: 'Hi', sender: 'me' }] }]
    };

    const { req: saveReq, res: saveRes, getResult: getSaveResult } = createMockReqRes(
      'POST',
      '/api/gemini/backup',
      {
        action: 'save',
        slotId: testSlotId,
        title: 'Automated Test Slot',
        payload: testPayload
      },
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(saveReq, saveRes);
    const saveResult = getSaveResult();
    assert.equal(saveResult.status, 200);
    assert.equal(saveResult.data.ok, true);
    assert.equal(saveResult.data.slot.id, testSlotId);
    assert.equal(saveResult.data.slot.chatCount, 1);
    assert.equal(saveResult.data.slot.messageCount, 1);

    // 3. Restore the test slot
    const { req: restoreReq, res: restoreRes, getResult: getRestoreResult } = createMockReqRes(
      'GET',
      `/api/gemini/backup?id=${testSlotId}`,
      undefined,
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(restoreReq, restoreRes);
    const restoreResult = getRestoreResult();
    assert.equal(restoreResult.status, 200);
    assert.equal(restoreResult.data.ok, true);
    assert.equal(restoreResult.data.slot.id, testSlotId);
    assert.equal(restoreResult.data.slot.payload.chats[0].name, 'Test Persona');

    // 4. Delete the test slot
    const { req: deleteReq, res: deleteRes, getResult: getDeleteResult } = createMockReqRes(
      'DELETE',
      `/api/gemini/backup?id=${testSlotId}`,
      undefined,
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(deleteReq, deleteRes);
    const deleteResult = getDeleteResult();
    assert.equal(deleteResult.status, 200);
    assert.equal(deleteResult.data.ok, true);

    // 5. Verify path traversal / invalid slot ID rejection
    const { req: invalidReq, res: invalidRes, getResult: getInvalidResult } = createMockReqRes(
      'GET',
      '/api/gemini/backup?id=////',
      undefined,
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(invalidReq, invalidRes);
    assert.equal(getInvalidResult().status, 400);

    const { req: missingReq, res: missingRes, getResult: getMissingResult } = createMockReqRes(
      'GET',
      '/api/gemini/backup?id=nonexistent_slot_12345',
      undefined,
      undefined,
      { 'x-vertex-passcode': validPasscode }
    );
    await authHandler(missingReq, missingRes);
    assert.equal(getMissingResult().status, 404);
  } finally {
    delete process.env.VERTEX_PASSCODE;
  }
});

test('cloud account session/unlock/authorize-create enforces account passkey separately and verifies Firebase RS256 ID tokens', async () => {
  const prevVertex = process.env.VERTEX_PASSCODE;
  const prevCloudPass = process.env.CLOUD_ACCOUNT_PASSKEY;
  process.env.VERTEX_PASSCODE = 'vertex-only-passkey';
  delete process.env.CLOUD_ACCOUNT_PASSKEY;

  try {
    // 1. Default session is locked and must NOT expose firebaseConfig
    const sessionLocked = createMockReqRes('GET', '/api/gemini/backup?action=account-session');
    await authHandler(sessionLocked.req, sessionLocked.res);
    assert.equal(sessionLocked.getResult().status, 200);
    assert.equal(sessionLocked.getResult().data.accountUnlocked, false);
    assert.equal(sessionLocked.getResult().data.firebaseConfig, undefined);

    // 2. Vertex member passcode must NOT unlock Google Cloud Account (strictly separated)
    const wrongUnlock = createMockReqRes('POST', '/api/gemini/backup?action=unlock-account', {
      action: 'unlock-account',
      passcode: 'vertex-only-passkey',
    });
    await authHandler(wrongUnlock.req, wrongUnlock.res);
    assert.equal(wrongUnlock.getResult().status, 401);

    // 3. Account passkey unlocks via HttpOnly cookie and returns firebaseConfig for database 'wassap'
    const okUnlock = createMockReqRes(
      'POST',
      '/api/gemini/backup?action=unlock-account',
      { action: 'unlock-account', passcode: 'Nessobi2020' },
      undefined,
      { 'x-forwarded-proto': 'https', host: 'wassap.test', origin: 'https://wassap.test' }
    );
    await authHandler(okUnlock.req, okUnlock.res);
    const unlockedRes = okUnlock.getResult();
    assert.equal(unlockedRes.status, 200);
    assert.equal(unlockedRes.data.accountUnlocked, true);
    assert.equal(unlockedRes.data.firebaseConfig.databaseId, 'wassap');
    assert.equal(unlockedRes.data.firebaseConfig.projectId, 'gen-lang-client-0100408368');
    const cookieHeader = String(unlockedRes.headers['set-cookie'] || '');
    assert.match(cookieHeader, /wassap_cloud_pass=/);
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Strict/);
    const cookiePair = cookieHeader.split(';')[0];

    // 4. Re-checking session with HttpOnly cookie stays unlocked
    const sessionUnlocked = createMockReqRes('GET', '/api/gemini/backup?action=account-session', undefined, cookiePair);
    await authHandler(sessionUnlocked.req, sessionUnlocked.res);
    assert.equal(sessionUnlocked.getResult().status, 200);
    assert.equal(sessionUnlocked.getResult().data.accountUnlocked, true);
    assert.equal(isAccountPasskeyValid({ headers: { cookie: cookiePair } } as any), true);

    // 5. authorize-create verifies RSA-2048 signed Firebase ID token and returns Firestore enrollmentProof
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as any;
    const kid = 'test-firebase-kid-1';
    const uid = 'google_uid_987';
    const nowSec = Math.floor(Date.now() / 1000);
    const encodeSeg = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const headerSeg = encodeSeg({ alg: 'RS256', kid, typ: 'JWT' });
    const claimsSeg = encodeSeg({
      aud: 'gen-lang-client-0100408368',
      iss: 'https://securetoken.google.com/gen-lang-client-0100408368',
      sub: uid,
      email: 'tester@example.com',
      name: 'Test User',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    });
    const signer = createSign('RSA-SHA256');
    signer.update(`${headerSeg}.${claimsSeg}`);
    signer.end();
    const sigSeg = signer.sign(privateKey).toString('base64url');
    const validIdToken = `${headerSeg}.${claimsSeg}.${sigSeg}`;

    const fetchMock = mock.method(globalThis, 'fetch', async () =>
      new Response(JSON.stringify({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    try {
      // Locked request without passkey cookie fails 401
      const lockedCreate = createMockReqRes('POST', '/api/gemini/backup?action=authorize-create', {
        action: 'authorize-create',
        idToken: validIdToken,
      });
      await authHandler(lockedCreate.req, lockedCreate.res);
      assert.equal(lockedCreate.getResult().status, 401);

      // Unlocked request with valid Google ID token returns deterministic enrollmentProof matching Firestore Rules
      const okCreate = createMockReqRes(
        'POST',
        '/api/gemini/backup?action=authorize-create',
        { action: 'authorize-create', idToken: validIdToken },
        cookiePair
      );
      await authHandler(okCreate.req, okCreate.res);
      const createRes = okCreate.getResult();
      assert.equal(createRes.status, 200);
      assert.equal(createRes.data.uid, uid);
      assert.equal(createRes.data.email, 'tester@example.com');
      const expectedPassHash = createHash('sha256').update('Nessobi2020').digest('hex');
      const expectedProof = createHash('sha256').update(`${uid}:${expectedPassHash}`).digest('hex');
      assert.equal(createRes.data.enrollmentProof, expectedProof);
    } finally {
      fetchMock.mock.restore();
    }

    // 6. Lock clears cookie
    const lockCall = createMockReqRes('POST', '/api/gemini/backup?action=lock-account', { action: 'lock-account' }, cookiePair);
    await authHandler(lockCall.req, lockCall.res);
    assert.equal(lockCall.getResult().status, 200);
    assert.match(String(lockCall.getResult().headers['set-cookie'] || ''), /Max-Age=0/);
  } finally {
    if (prevVertex === undefined) delete process.env.VERTEX_PASSCODE;
    else process.env.VERTEX_PASSCODE = prevVertex;
    if (prevCloudPass === undefined) delete process.env.CLOUD_ACCOUNT_PASSKEY;
    else process.env.CLOUD_ACCOUNT_PASSKEY = prevCloudPass;
  }
});
