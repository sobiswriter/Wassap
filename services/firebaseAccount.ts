import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { AppSettings, Chat, UserProfile } from '../types';

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  databaseId: string;
}

export interface BackupPayload {
  chats: Chat[];
  settings?: AppSettings;
  userProfile?: UserProfile;
  exportedAt?: string;
}

export interface BackupSummary {
  chatCount: number;
  messageCount: number;
  personaCount: number;
  totalBytes: number;
}

export interface PrimaryCloudBackupMeta extends BackupSummary {
  updatedAt: string;
  exportedAt: string;
  chunkCount: number;
  deviceLabel?: string;
}

export interface FirestoreCloudSlotMeta extends BackupSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  chunkCount: number;
}

export interface SignedInAccountInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudAccountOverview {
  accountUnlocked: boolean;
  account: SignedInAccountInfo | null;
  primaryBackup: PrimaryCloudBackupMeta | null;
  slots: FirestoreCloudSlotMeta[];
}

const DEFAULT_MAX_CHUNK_BYTES = 450_000;
const encoder = new TextEncoder();

export function summarizeBackupPayload(payload: { chats?: Chat[] }): Omit<BackupSummary, 'totalBytes'> {
  const chats = Array.isArray(payload.chats) ? payload.chats : [];
  const chatCount = chats.length;
  const messageCount = chats.reduce((acc, c) => acc + (Array.isArray(c.messages) ? c.messages.length : 0), 0);
  const personaCount = chats.filter(c => !c.isGroup).length;
  return { chatCount, messageCount, personaCount };
}

export function sanitizeBackupPayload(payload: BackupPayload): {
  serialized: string;
  summary: BackupSummary;
  exportedAt: string;
} {
  const exportedAt = payload.exportedAt || new Date().toISOString();
  const cleanChats: Chat[] = (Array.isArray(payload.chats) ? payload.chats : []).map(c => ({
    ...c,
    status: (c.status && c.status !== 'offline' ? 'offline' : c.status) as Chat['status'],
    messages: (Array.isArray(c.messages) ? c.messages : []).map(m => {
      if (m.mediaId && m.image && m.image.length > 500) {
        const { image, ...rest } = m;
        return rest;
      }
      return m;
    }),
  }));

  const normalizedPayload: BackupPayload = {
    chats: cleanChats,
    settings: payload.settings,
    userProfile: payload.userProfile,
    exportedAt,
  };

  const serialized = JSON.stringify(normalizedPayload);
  const counts = summarizeBackupPayload(normalizedPayload);
  return {
    serialized,
    exportedAt,
    summary: {
      ...counts,
      totalBytes: encoder.encode(serialized).byteLength,
    },
  };
}

/**
 * Splits serialized JSON into UTF-8 byte-bounded chunks so arbitrary-size
 * backups fit cleanly under Firestore's 1 MiB per-document limit.
 */
export function chunkBackupJson(serialized: string, maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES): string[] {
  if (!serialized) return [''];
  if (encoder.encode(serialized).byteLength <= maxChunkBytes) {
    return [serialized];
  }

  const chunks: string[] = [];
  let startIdx = 0;

  while (startIdx < serialized.length) {
    // Estimate upper char bound (at least 1 UTF-8 byte per UTF-16 code unit, surrogate pairs handled carefully)
    let endIdx = Math.min(serialized.length, startIdx + maxChunkBytes);
    // Walk back cleanly inside UTF-16 surrogate pairs so we never split a surrogate pair
    if (endIdx < serialized.length) {
      const code = serialized.charCodeAt(endIdx - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        endIdx -= 1;
      }
    }

    let slice = serialized.slice(startIdx, endIdx);
    while (encoder.encode(slice).byteLength > maxChunkBytes && endIdx > startIdx + 1) {
      const overshootRatio = maxChunkBytes / encoder.encode(slice).byteLength;
      endIdx = Math.max(startIdx + 1, startIdx + Math.floor((endIdx - startIdx) * overshootRatio * 0.95));
      if (endIdx < serialized.length) {
        const code = serialized.charCodeAt(endIdx - 1);
        if (code >= 0xd800 && code <= 0xdbff && endIdx > startIdx + 1) {
          endIdx -= 1;
        }
      }
      slice = serialized.slice(startIdx, endIdx);
    }

    chunks.push(slice);
    startIdx = endIdx;
  }

  return chunks;
}

export function reassembleBackupChunks(chunks: Array<{ index: number; data: string }>): BackupPayload {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('Backup contains no data chunks.');
  }
  const ordered = [...chunks].sort((a, b) => a.index - b.index);
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].index !== i || typeof ordered[i].data !== 'string') {
      throw new Error(`Backup data is incomplete (missing chunk ${i}).`);
    }
  }
  const combined = ordered.map(c => c.data).join('');
  const parsed = JSON.parse(combined);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.chats)) {
    throw new Error('Restored backup payload is invalid.');
  }
  return parsed as BackupPayload;
}

let cachedRuntime: {
  config: FirebaseClientConfig;
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  googleProvider: GoogleAuthProvider;
} | null = null;

function getRuntime(config?: FirebaseClientConfig) {
  if (cachedRuntime) {
    return cachedRuntime;
  }
  if (!config) {
    throw new Error('Cloud account configuration is locked or unavailable.');
  }
  const appName = `wassap-${config.projectId}`;
  const existing = getApps().find(a => a.name === appName);
  const app = existing || initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    storageBucket: config.storageBucket,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  }, appName);
  const auth = getAuth(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
  const db = getFirestore(app, config.databaseId || 'wassap');
  const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  cachedRuntime = { config, app, auth, db, googleProvider };
  return cachedRuntime;
}

function formatFirebaseError(err: any): string {
  const code = err?.code || '';
  if (code === 'auth/popup-closed-by-user') return 'Google sign-in popup was closed before completing.';
  if (code === 'auth/cancelled-popup-request') return 'Another Google sign-in window is already open.';
  if (code === 'auth/popup-blocked') return 'Popup was blocked by your browser. Please allow popups for this site and try again.';
  if (code === 'auth/unauthorized-domain') return `Domain "${window.location.hostname}" is not authorized in Firebase Authentication.`;
  if (code === 'auth/internal-error') return 'Google sign-in helper failed to initialize (blocked script/iframe or network interruption). Refresh and try again.';
  if (code === 'auth/network-request-failed') return 'Network error contacting Google Authentication. Check your connection.';
  if (code === 'permission-denied') return 'Firestore denied access. Ensure this Google account was created with the account passkey.';
  return err?.message || 'Unexpected Firebase cloud account error.';
}

async function fetchAccountOverviewFromFirestore(
  db: Firestore,
  user: User
): Promise<{
  account: SignedInAccountInfo | null;
  primaryBackup: PrimaryCloudBackupMeta | null;
  slots: FirestoreCloudSlotMeta[];
}> {
  const accountSnap = await getDoc(doc(db, 'accounts', user.uid));
  if (!accountSnap.exists() || accountSnap.data()?.accountActive !== true) {
    return { account: null, primaryBackup: null, slots: [] };
  }

  const accData = accountSnap.data();
  const account: SignedInAccountInfo = {
    uid: user.uid,
    email: accData.email || user.email || '',
    displayName: accData.displayName || user.displayName || 'Google User',
    photoURL: accData.photoURL || user.photoURL || '',
    createdAt: accData.createdAt || new Date().toISOString(),
    updatedAt: accData.updatedAt || new Date().toISOString(),
  };

  let primaryBackup: PrimaryCloudBackupMeta | null = null;
  const primarySnap = await getDoc(doc(db, 'accounts', user.uid, 'sync', 'primary'));
  if (primarySnap.exists()) {
    const p = primarySnap.data();
    primaryBackup = {
      chatCount: p.chatCount || 0,
      messageCount: p.messageCount || 0,
      personaCount: p.personaCount || 0,
      totalBytes: p.totalBytes || 0,
      chunkCount: p.chunkCount || 1,
      updatedAt: p.updatedAt || p.exportedAt || new Date().toISOString(),
      exportedAt: p.exportedAt || p.updatedAt || new Date().toISOString(),
      deviceLabel: p.deviceLabel,
    };
  }

  const slotsQuery = query(collection(db, 'accounts', user.uid, 'slots'), orderBy('updatedAt', 'desc'));
  const slotsSnap = await getDocs(slotsQuery);
  const slots: FirestoreCloudSlotMeta[] = slotsSnap.docs.map(d => {
    const s = d.data();
    return {
      id: d.id,
      title: s.title || 'Saved Slot',
      createdAt: s.createdAt || s.updatedAt || new Date().toISOString(),
      updatedAt: s.updatedAt || s.createdAt || new Date().toISOString(),
      chatCount: s.chatCount || 0,
      messageCount: s.messageCount || 0,
      personaCount: s.personaCount || 0,
      totalBytes: s.totalBytes || 0,
      chunkCount: s.chunkCount || 1,
    };
  });

  return { account, primaryBackup, slots };
}

export async function checkCloudAccountSession(): Promise<{
  ok: boolean;
  overview: CloudAccountOverview;
  error?: string;
}> {
  const res = await fetch('/api/gemini/backup?action=account-session', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.accountUnlocked || !data.firebaseConfig) {
    return {
      ok: true,
      overview: { accountUnlocked: false, account: null, primaryBackup: null, slots: [] },
    };
  }

  const { auth, db } = getRuntime(data.firebaseConfig as FirebaseClientConfig);
  await auth.authStateReady();

  // Complete any mobile redirect flow if one returned
  try {
    await getRedirectResult(auth);
  } catch {}

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      ok: true,
      overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
    };
  }

  try {
    const details = await fetchAccountOverviewFromFirestore(db, currentUser);
    if (!details.account) {
      await signOut(auth).catch(() => {});
      return {
        ok: true,
        overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
      };
    }
    return {
      ok: true,
      overview: { accountUnlocked: true, ...details },
    };
  } catch (err: any) {
    return {
      ok: false,
      overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
      error: formatFirebaseError(err),
    };
  }
}

export async function unlockCloudAccountWithPasskey(passcode: string): Promise<{
  ok: boolean;
  overview?: CloudAccountOverview;
  error?: string;
}> {
  const res = await fetch('/api/gemini/backup?action=unlock-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'unlock-account', passcode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.accountUnlocked || !data.firebaseConfig) {
    return {
      ok: false,
      error: data?.error || 'Incorrect account passkey.',
    };
  }

  const { auth, db } = getRuntime(data.firebaseConfig as FirebaseClientConfig);
  await auth.authStateReady();

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      ok: true,
      overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
    };
  }

  try {
    const details = await fetchAccountOverviewFromFirestore(db, currentUser);
    if (!details.account) {
      await signOut(auth).catch(() => {});
      return {
        ok: true,
        overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
      };
    }
    return {
      ok: true,
      overview: { accountUnlocked: true, ...details },
    };
  } catch {
    return {
      ok: true,
      overview: { accountUnlocked: true, account: null, primaryBackup: null, slots: [] },
    };
  }
}

export async function lockCloudAccount(): Promise<void> {
  if (cachedRuntime) {
    try {
      await signOut(cachedRuntime.auth);
    } catch {}
  }
  await fetch('/api/gemini/backup?action=lock-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'lock-account' }),
  }).catch(() => {});
}

export async function signOutGoogleCloudAccount(): Promise<void> {
  const { auth } = getRuntime();
  await signOut(auth);
}

/**
 * Signs in with Google via Firebase Authentication.
 * Requires the Google user to already have an enrolled `/accounts/{uid}` record in Firestore.
 * Must be called directly inside a user click handler so popup blockers do not fire.
 */
export async function signInExistingGoogleCloudAccount(): Promise<{
  ok: boolean;
  notRegistered?: boolean;
  email?: string;
  overview?: CloudAccountOverview;
  error?: string;
}> {
  const { auth, db, googleProvider } = getRuntime();
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    const details = await fetchAccountOverviewFromFirestore(db, cred.user);
    if (!details.account) {
      const email = cred.user.email || '';
      await signOut(auth).catch(() => {});
      return {
        ok: false,
        notRegistered: true,
        email,
        error: `No Wassap Cloud Account has been created for ${email || 'this Google account'} yet. Use "Create Account with Google" first.`,
      };
    }
    return {
      ok: true,
      overview: { accountUnlocked: true, ...details },
    };
  } catch (err: any) {
    if (err?.code === 'auth/popup-blocked') {
      try {
        await signInWithRedirect(auth, googleProvider);
      } catch {}
    }
    return { ok: false, error: formatFirebaseError(err) };
  }
}

/**
 * Registers a Google user as a Wassap Cloud Account in Firestore after server-side
 * passkey verification (`authorize-create`). Never overwrites existing cloud or local data.
 */
export async function createGoogleCloudAccount(): Promise<{
  ok: boolean;
  alreadyExists?: boolean;
  overview?: CloudAccountOverview;
  error?: string;
}> {
  const { auth, db, googleProvider } = getRuntime();
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    const user = cred.user;

    // Check if an account already exists first so we never clobber existing backups
    const existingDetails = await fetchAccountOverviewFromFirestore(db, user);
    if (existingDetails.account) {
      return {
        ok: true,
        alreadyExists: true,
        overview: { accountUnlocked: true, ...existingDetails },
      };
    }

    const idToken = await user.getIdToken(true);
    const authRes = await fetch('/api/gemini/backup?action=authorize-create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'authorize-create', idToken }),
    });
    const authData = await authRes.json().catch(() => ({}));
    if (!authRes.ok || !authData.enrollmentProof) {
      await signOut(auth).catch(() => {});
      return {
        ok: false,
        error: authData?.error || 'Could not verify account passkey for account creation.',
      };
    }

    const nowIso = new Date().toISOString();
    const accountDoc: SignedInAccountInfo & { enrollmentProof: string; accountActive: boolean } = {
      uid: user.uid,
      email: authData.email || user.email || '',
      displayName: authData.name || user.displayName || 'Google User',
      photoURL: authData.picture || user.photoURL || '',
      enrollmentProof: authData.enrollmentProof,
      accountActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'accounts', user.uid), accountDoc);
    await batch.commit();

    return {
      ok: true,
      alreadyExists: false,
      overview: {
        accountUnlocked: true,
        account: {
          uid: accountDoc.uid,
          email: accountDoc.email,
          displayName: accountDoc.displayName,
          photoURL: accountDoc.photoURL,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        primaryBackup: null,
        slots: [],
      },
    };
  } catch (err: any) {
    if (err?.code === 'auth/popup-blocked') {
      try {
        await signInWithRedirect(auth, googleProvider);
      } catch {}
    }
    return { ok: false, error: formatFirebaseError(err) };
  }
}

async function writeChunkedDocument(
  db: Firestore,
  docRef: ReturnType<typeof doc>,
  chunksCollectionRef: ReturnType<typeof collection>,
  headerData: Record<string, any>,
  chunks: string[]
) {
  const existingChunks = await getDocs(chunksCollectionRef);
  const existingIds = new Set(existingChunks.docs.map(d => d.id));
  const neededIds = new Set(chunks.map((_, i) => `c_${i}`));

  type WriteOp =
    | { kind: 'set'; ref: any; data: Record<string, any> }
    | { kind: 'delete'; ref: any };

  const ops: WriteOp[] = [];
  for (let i = 0; i < chunks.length; i++) {
    ops.push({
      kind: 'set',
      ref: doc(chunksCollectionRef, `c_${i}`),
      data: { index: i, data: chunks[i] },
    });
  }
  for (const oldId of existingIds) {
    if (!neededIds.has(oldId)) {
      ops.push({ kind: 'delete', ref: doc(chunksCollectionRef, oldId) });
    }
  }
  ops.push({ kind: 'set', ref: docRef, data: headerData });

  // Commit in <=400-op Firestore batches (chunks + header always commit last)
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      if (op.kind === 'set') batch.set(op.ref, op.data);
      else batch.delete(op.ref);
    }
    await batch.commit();
  }
}

async function readChunkedPayload(
  chunksCollectionRef: ReturnType<typeof collection>
): Promise<BackupPayload> {
  const snap = await getDocs(chunksCollectionRef);
  const chunkRows = snap.docs.map(d => {
    const val = d.data();
    return { index: Number(val.index), data: String(val.data || '') };
  });
  return reassembleBackupChunks(chunkRows);
}

export async function savePrimaryAccountBackup(payload: BackupPayload): Promise<{
  ok: boolean;
  meta?: PrimaryCloudBackupMeta;
  error?: string;
}> {
  const { auth, db } = getRuntime();
  const user = auth.currentUser;
  if (!user) return { ok: false, error: 'Not signed in with Google.' };

  try {
    const { serialized, summary, exportedAt } = sanitizeBackupPayload(payload);
    const chunks = chunkBackupJson(serialized);
    const updatedAt = new Date().toISOString();
    const meta: PrimaryCloudBackupMeta = {
      ...summary,
      exportedAt,
      updatedAt,
      chunkCount: chunks.length,
      deviceLabel: typeof navigator !== 'undefined' ? navigator.platform || 'Web' : 'Web',
    };

    const primaryDoc = doc(db, 'accounts', user.uid, 'sync', 'primary');
    const chunksCol = collection(db, 'accounts', user.uid, 'sync', 'primary', 'chunks');
    await writeChunkedDocument(db, primaryDoc, chunksCol, meta, chunks);
    return { ok: true, meta };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseError(err) };
  }
}

export async function restorePrimaryAccountBackup(): Promise<{
  ok: boolean;
  payload?: BackupPayload;
  meta?: PrimaryCloudBackupMeta;
  error?: string;
}> {
  const { auth, db } = getRuntime();
  const user = auth.currentUser;
  if (!user) return { ok: false, error: 'Not signed in with Google.' };

  try {
    const primaryDoc = doc(db, 'accounts', user.uid, 'sync', 'primary');
    const primarySnap = await getDoc(primaryDoc);
    if (!primarySnap.exists()) {
      return { ok: false, error: 'No primary cloud backup saved on this Google account yet.' };
    }
    const p = primarySnap.data();
    const chunksCol = collection(db, 'accounts', user.uid, 'sync', 'primary', 'chunks');
    const payload = await readChunkedPayload(chunksCol);
    return {
      ok: true,
      payload,
      meta: {
        chatCount: p.chatCount || 0,
        messageCount: p.messageCount || 0,
        personaCount: p.personaCount || 0,
        totalBytes: p.totalBytes || 0,
        chunkCount: p.chunkCount || 1,
        exportedAt: p.exportedAt || p.updatedAt,
        updatedAt: p.updatedAt || p.exportedAt,
        deviceLabel: p.deviceLabel,
      },
    };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseError(err) };
  }
}

export async function saveNamedSlotToFirestore(
  title: string,
  payload: BackupPayload
): Promise<{
  ok: boolean;
  slot?: FirestoreCloudSlotMeta;
  error?: string;
}> {
  const { auth, db } = getRuntime();
  const user = auth.currentUser;
  if (!user) return { ok: false, error: 'Not signed in with Google.' };

  try {
    const { serialized, summary, exportedAt } = sanitizeBackupPayload(payload);
    const chunks = chunkBackupJson(serialized);
    const slotId = `slot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    const meta: FirestoreCloudSlotMeta = {
      id: slotId,
      title: (title || 'Progress Save').trim().slice(0, 80),
      createdAt: nowIso,
      updatedAt: exportedAt || nowIso,
      chunkCount: chunks.length,
      ...summary,
    };

    const slotDoc = doc(db, 'accounts', user.uid, 'slots', slotId);
    const chunksCol = collection(db, 'accounts', user.uid, 'slots', slotId, 'chunks');
    await writeChunkedDocument(db, slotDoc, chunksCol, meta, chunks);
    return { ok: true, slot: meta };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseError(err) };
  }
}

export async function restoreNamedSlotFromFirestore(slotId: string): Promise<{
  ok: boolean;
  payload?: BackupPayload;
  error?: string;
}> {
  const { auth, db } = getRuntime();
  const user = auth.currentUser;
  if (!user) return { ok: false, error: 'Not signed in with Google.' };

  try {
    const chunksCol = collection(db, 'accounts', user.uid, 'slots', slotId, 'chunks');
    const payload = await readChunkedPayload(chunksCol);
    return { ok: true, payload };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseError(err) };
  }
}

export async function deleteNamedSlotFromFirestore(slotId: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  const { auth, db } = getRuntime();
  const user = auth.currentUser;
  if (!user) return { ok: false, error: 'Not signed in with Google.' };

  try {
    const chunksCol = collection(db, 'accounts', user.uid, 'slots', slotId, 'chunks');
    const snap = await getDocs(chunksCol);
    const ops = snap.docs.map(d => d.ref);
    const batch = writeBatch(db);
    for (const ref of ops) batch.delete(ref);
    batch.delete(doc(db, 'accounts', user.uid, 'slots', slotId));
    await batch.commit();
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: formatFirebaseError(err) };
  }
}
