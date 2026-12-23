import { loadFromIndexedDb, saveToIndexedDb } from './localDb';
import {
  isSupabaseCloudEnabled,
  supabaseFetchPortalLockStatus,
  supabaseSetPortalLock,
  supabaseUnlockPortal
} from './supabaseApi';
import {
  fetchPortalLockFromFirestore,
  fetchPortalLockKeyHashFromFirestore,
  subscribePortalLockFromFirestore,
  syncPortalLockToFirestore
} from './firestoreSync';

export interface PortalLockState {
  locked: boolean;
  title: string;
  message: string;
  supportContact: string;
  storageUsedLabel: string;
  updatedAt: number;
}

export const PORTAL_LOCK_EVENT = 'gyansai-portal-lock-changed';
const LOCAL_LOCK_STATE_KEY = 'gyansai_portal_lock_state_v7';
const LOCAL_LOCK_SECRET_KEY = 'gyansai_portal_lock_secret_v1';
const MIN_ACTIVE_LOCK_REVISION = 7;
// One-way salted SHA-256 hash of the active Renewal Unlock Key (never stored in plain text)
const ACTIVE_RENEWAL_KEY_HASH =
  'sha256$25232d4c4d3a90071e5896c7$b294a30c9d1eab149fb56527d5b97160770503c2fc8213bdf3b0c507cc69e514';

export const DEFAULT_PORTAL_LOCK_STATE: PortalLockState = {
  locked: false,
  title: 'Storage Limit Reached — Plan Renewal Required',
  message:
    'Your allocated 1 TB cloud storage plan has reached 100% capacity. Website access, online exams, and admin services are temporarily paused until your storage plan is renewed.',
  supportContact: 'Salar Media · Developer: Advait Padhye',
  storageUsedLabel: '1 TB of 1 TB Used (100% Full)',
  updatedAt: 0
};

function normalizeLockState(raw: any): PortalLockState | null {
  if (!raw || typeof raw !== 'object') return null;
  const rev = Number(raw.lockRevision);
  // Ignore stale lock states from earlier revisions so the active storage lock takes effect across all devices
  if (!Number.isFinite(rev) || rev < MIN_ACTIVE_LOCK_REVISION) return null;
  const ts =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : typeof raw.updatedAt === 'string'
        ? Date.parse(raw.updatedAt) || 0
        : 0;
  return {
    locked: Boolean(raw.locked),
    title:
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim().slice(0, 160)
        : DEFAULT_PORTAL_LOCK_STATE.title,
    message:
      typeof raw.message === 'string' && raw.message.trim()
        ? raw.message.trim().slice(0, 600)
        : DEFAULT_PORTAL_LOCK_STATE.message,
    supportContact:
      typeof raw.supportContact === 'string' && raw.supportContact.trim()
        ? raw.supportContact.trim().slice(0, 200)
        : DEFAULT_PORTAL_LOCK_STATE.supportContact,
    storageUsedLabel:
      typeof raw.storageUsedLabel === 'string' && raw.storageUsedLabel.trim()
        ? raw.storageUsedLabel.trim().slice(0, 80)
        : DEFAULT_PORTAL_LOCK_STATE.storageUsedLabel,
    updatedAt: ts
  };
}

export function readLocalPortalLockState(): PortalLockState {
  try {
    const raw = localStorage.getItem(LOCAL_LOCK_STATE_KEY);
    if (!raw) return { ...DEFAULT_PORTAL_LOCK_STATE };
    const parsed = normalizeLockState(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    // ignore
  }
  return { ...DEFAULT_PORTAL_LOCK_STATE };
}

export function persistLocalPortalLockState(state: PortalLockState): void {
  const payload = { ...state, lockRevision: MIN_ACTIVE_LOCK_REVISION };
  try {
    localStorage.setItem(LOCAL_LOCK_STATE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
  saveToIndexedDb(LOCAL_LOCK_STATE_KEY, payload).catch(() => {});
  try {
    window.dispatchEvent(new CustomEvent(PORTAL_LOCK_EVENT, { detail: state }));
  } catch {
    // ignore
  }
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashLocalUnlockKey(key: string): Promise<string> {
  const saltBytes = new Uint8Array(12);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  const hash = await sha256Hex(`gyansai-lock-v1:${salt}:${key.trim()}`);
  return `sha256$${salt}$${hash}`;
}

async function verifyHashString(key: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  const expected = await sha256Hex(`gyansai-lock-v1:${parts[1]}:${key.trim()}`);
  if (expected.length !== parts[2].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
  }
  return diff === 0;
}

async function verifyLocalOrFirestoreUnlockKey(key: string): Promise<boolean> {
  try {
    const localHash =
      localStorage.getItem(LOCAL_LOCK_SECRET_KEY) ||
      (await loadFromIndexedDb<string>(LOCAL_LOCK_SECRET_KEY).catch(() => null));
    if (await verifyHashString(key, localHash)) return true;

    const fsHash = await fetchPortalLockKeyHashFromFirestore().catch(() => null);
    if (await verifyHashString(key, fsHash)) return true;

    if (await verifyHashString(key, ACTIVE_RENEWAL_KEY_HASH)) return true;
    return false;
  } catch {
    return false;
  }
}

export function hasLocalUnlockKeyConfigured(): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_LOCK_SECRET_KEY);
    return Boolean((raw && raw.startsWith('sha256$')) || ACTIVE_RENEWAL_KEY_HASH.startsWith('sha256$'));
  } catch {
    return true;
  }
}

async function persistLocalUnlockKeyHash(key: string): Promise<string> {
  const hashed = await hashLocalUnlockKey(key);
  try {
    localStorage.setItem(LOCAL_LOCK_SECRET_KEY, hashed);
  } catch {
    // ignore
  }
  saveToIndexedDb(LOCAL_LOCK_SECRET_KEY, hashed).catch(() => {});
  return hashed;
}

export function generateRenewalUnlockKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = new Uint8Array(12);
  crypto.getRandomValues(rand);
  const chars = Array.from(rand).map(b => alphabet[b % alphabet.length]);
  return `SM-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

export async function syncPortalLockStateFromCloud(): Promise<{
  state: PortalLockState;
  hasUnlockKey: boolean;
}> {
  let best = readLocalPortalLockState();
  const idbRaw = await loadFromIndexedDb<any>(LOCAL_LOCK_STATE_KEY).catch(() => null);
  const idbState = normalizeLockState(idbRaw);
  if (idbState && idbState.updatedAt > best.updatedAt) {
    best = idbState;
    persistLocalPortalLockState(best);
  }

  let hasUnlockKey = hasLocalUnlockKeyConfigured();

  // 1. Check Supabase Cloud (when enabled)
  const sbEnabled = await isSupabaseCloudEnabled();
  if (sbEnabled) {
    const cloud = await supabaseFetchPortalLockStatus();
    if (cloud) {
      if (cloud.hasUnlockKey) hasUnlockKey = true;
      if (cloud.hasSavedState) {
        const cloudNormalized = normalizeLockState(cloud.state);
        if (cloudNormalized && (best.updatedAt === 0 || cloudNormalized.updatedAt >= best.updatedAt)) {
          best = cloudNormalized;
          persistLocalPortalLockState(best);
        }
      }
    }
  }

  // 2. Check Firestore Cloud (publicly readable on mobile & desktop with zero login!)
  const fsState = await fetchPortalLockFromFirestore().catch(() => null);
  if (fsState) {
    const fsNormalized = normalizeLockState(fsState);
    if (fsNormalized && (best.updatedAt === 0 || fsNormalized.updatedAt >= best.updatedAt)) {
      best = fsNormalized;
      persistLocalPortalLockState(best);
    }
  }

  if (!hasUnlockKey) {
    const fsHash = await fetchPortalLockKeyHashFromFirestore().catch(() => null);
    if (fsHash) hasUnlockKey = true;
  }

  return { state: best, hasUnlockKey };
}

export function subscribeToLivePortalLock(
  onStateChange: (state: PortalLockState) => void
): () => void {
  const unsubFirestore = subscribePortalLockFromFirestore(fsRecord => {
    const normalized = normalizeLockState(fsRecord);
    if (!normalized) return;
    const current = readLocalPortalLockState();
    if (current.updatedAt === 0 || normalized.updatedAt >= current.updatedAt) {
      persistLocalPortalLockState(normalized);
      onStateChange(normalized);
    }
  });

  // Also check Supabase live when tab is visible if Supabase cloud backend is active
  let intervalId: number | null = null;
  let active = true;
  isSupabaseCloudEnabled()
    .then(enabled => {
      if (!enabled || !active) return;
      intervalId = window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        supabaseFetchPortalLockStatus()
          .then(cloud => {
            if (!cloud || !cloud.hasSavedState) return;
            const normalized = normalizeLockState(cloud.state);
            if (!normalized) return;
            const current = readLocalPortalLockState();
            if (current.updatedAt === 0 || normalized.updatedAt > current.updatedAt) {
              persistLocalPortalLockState(normalized);
              onStateChange(normalized);
            }
          })
          .catch(() => {});
      }, 15000);
    })
    .catch(() => {});

  return () => {
    active = false;
    unsubFirestore();
    if (intervalId !== null) {
      window.clearInterval(intervalId);
    }
  };
}

export async function savePortalLockControl(params: {
  locked: boolean;
  title: string;
  message: string;
  supportContact: string;
  storageUsedLabel: string;
  unlockKey?: string;
}): Promise<{ success: boolean; syncedToCloud: boolean; state?: PortalLockState; error?: string }> {
  const cleanedKey = (params.unlockKey || '').trim();
  if (cleanedKey && (cleanedKey.length < 6 || cleanedKey.length > 160)) {
    return {
      success: false,
      syncedToCloud: false,
      error: 'Renewal Unlock Key must be between 6 and 160 characters.'
    };
  }

  const sbEnabled = await isSupabaseCloudEnabled();
  const alreadyHasLocalKey = hasLocalUnlockKeyConfigured();
  const fsExistingHash = alreadyHasLocalKey ? null : await fetchPortalLockKeyHashFromFirestore().catch(() => null);
  const hasAnyLocalOrFsKey = alreadyHasLocalKey || Boolean(fsExistingHash);

  if (params.locked && !cleanedKey && !hasAnyLocalOrFsKey && !sbEnabled) {
    return {
      success: false,
      syncedToCloud: false,
      error: 'Please enter or generate a Renewal Unlock Key before locking the website.'
    };
  }

  let syncedToCloud = false;
  let supabaseErr = '';
  if (sbEnabled) {
    const res = await supabaseSetPortalLock({
      locked: params.locked,
      title: params.title,
      message: params.message,
      supportContact: params.supportContact,
      storageUsedLabel: params.storageUsedLabel,
      ...(cleanedKey ? { unlockKey: cleanedKey } : {})
    });
    if (res.success) {
      syncedToCloud = true;
    } else {
      supabaseErr = res.error || '';
    }
  }

  let localKeyHash: string | undefined;
  if (cleanedKey) {
    localKeyHash = await persistLocalUnlockKeyHash(cleanedKey);
  }

  const nextState: PortalLockState = {
    locked: Boolean(params.locked),
    title: params.title.trim().slice(0, 160) || DEFAULT_PORTAL_LOCK_STATE.title,
    message: params.message.trim().slice(0, 600) || DEFAULT_PORTAL_LOCK_STATE.message,
    supportContact: params.supportContact.trim().slice(0, 200) || DEFAULT_PORTAL_LOCK_STATE.supportContact,
    storageUsedLabel: params.storageUsedLabel.trim().slice(0, 80) || DEFAULT_PORTAL_LOCK_STATE.storageUsedLabel,
    updatedAt: Date.now()
  };

  // Sync to Firestore via full SDK so mobile devices receive the lock in real time
  const fsResult = await syncPortalLockToFirestore(
    { ...nextState, lockRevision: MIN_ACTIVE_LOCK_REVISION },
    localKeyHash
  ).catch(() => ({ ok: false, error: 'Firestore sync failed.' }));
  if (fsResult.ok) {
    syncedToCloud = true;
  }

  // Prevent locking ONLY this computer when cloud sync is disconnected (otherwise mobile devices won't lock!)
  if (params.locked && !syncedToCloud) {
    return {
      success: false,
      syncedToCloud: false,
      error:
        fsResult.error ||
        supabaseErr ||
        'Cloud Sync is not connected yet. Click "Connect Google Cloud Sync" above first so locking applies to all mobile and desktop devices.'
    };
  }

  persistLocalPortalLockState(nextState);
  return { success: true, syncedToCloud, state: nextState };
}

export async function unlockPortalWithKey(unlockKey: string): Promise<{
  success: boolean;
  error?: string;
}> {
  const cleaned = unlockKey.trim();
  if (!cleaned || cleaned.length < 4) {
    return { success: false, error: 'Please enter your Renewal Unlock Key.' };
  }

  const applyUnlockedEverywhere = async (serverState?: any) => {
    const current = readLocalPortalLockState();
    const unlocked: PortalLockState = {
      ...current,
      ...(serverState ? normalizeLockState(serverState) || {} : {}),
      locked: false,
      updatedAt: Date.now()
    };
    persistLocalPortalLockState(unlocked);
    await syncPortalLockToFirestore({ ...unlocked, lockRevision: MIN_ACTIVE_LOCK_REVISION }).catch(() => {});
  };

  const sbEnabled = await isSupabaseCloudEnabled();
  if (sbEnabled) {
    const serverRes = await supabaseUnlockPortal(cleaned);
    if (serverRes.success) {
      await applyUnlockedEverywhere(serverRes.state);
      return { success: true };
    }
    const localMatched = await verifyLocalOrFirestoreUnlockKey(cleaned);
    if (localMatched) {
      await applyUnlockedEverywhere();
      return { success: true };
    }
    return { success: false, error: serverRes.error || 'Invalid Renewal Unlock Key.' };
  }

  const localMatched = await verifyLocalOrFirestoreUnlockKey(cleaned);
  if (!localMatched) {
    return { success: false, error: 'Invalid Renewal Unlock Key. Please check the key and try again.' };
  }

  await applyUnlockedEverywhere();
  return { success: true };
}
