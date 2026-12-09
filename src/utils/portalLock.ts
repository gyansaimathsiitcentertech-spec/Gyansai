import { loadFromIndexedDb, saveToIndexedDb } from './localDb';
import {
  isSupabaseCloudEnabled,
  supabaseFetchPortalLockStatus,
  supabaseSetPortalLock,
  supabaseUnlockPortal
} from './supabaseApi';

export interface PortalLockState {
  locked: boolean;
  title: string;
  message: string;
  supportContact: string;
  storageUsedLabel: string;
  updatedAt: number;
}

export const PORTAL_LOCK_EVENT = 'gyansai-portal-lock-changed';
const LOCAL_LOCK_STATE_KEY = 'gyansai_portal_lock_state_v1';
const LOCAL_LOCK_SECRET_KEY = 'gyansai_portal_lock_secret_v1';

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
  try {
    localStorage.setItem(LOCAL_LOCK_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  saveToIndexedDb(LOCAL_LOCK_STATE_KEY, state).catch(() => {});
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

async function verifyLocalUnlockKey(key: string): Promise<boolean> {
  try {
    const raw =
      localStorage.getItem(LOCAL_LOCK_SECRET_KEY) ||
      (await loadFromIndexedDb<string>(LOCAL_LOCK_SECRET_KEY).catch(() => null));
    if (!raw || typeof raw !== 'string') return false;
    const parts = raw.split('$');
    if (parts.length !== 3 || parts[0] !== 'sha256') return false;
    const expected = await sha256Hex(`gyansai-lock-v1:${parts[1]}:${key.trim()}`);
    if (expected.length !== parts[2].length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) {
      diff |= expected.charCodeAt(i) ^ parts[2].charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export function hasLocalUnlockKeyConfigured(): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_LOCK_SECRET_KEY);
    return Boolean(raw && raw.startsWith('sha256$'));
  } catch {
    return false;
  }
}

async function persistLocalUnlockKeyHash(key: string): Promise<void> {
  const hashed = await hashLocalUnlockKey(key);
  try {
    localStorage.setItem(LOCAL_LOCK_SECRET_KEY, hashed);
  } catch {
    // ignore
  }
  saveToIndexedDb(LOCAL_LOCK_SECRET_KEY, hashed).catch(() => {});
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

  return { state: best, hasUnlockKey };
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

  // Require at least one configured unlock key before locking so the portal can always be unlocked
  if (params.locked && !cleanedKey && !alreadyHasLocalKey && !sbEnabled) {
    return {
      success: false,
      syncedToCloud: false,
      error: 'Please enter or generate a Renewal Unlock Key before locking the website.'
    };
  }

  let syncedToCloud = false;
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
    } else if (params.locked && !cleanedKey && !alreadyHasLocalKey) {
      return {
        success: false,
        syncedToCloud: false,
        error: res.error || 'Please enter or generate a Renewal Unlock Key before locking the website.'
      };
    }
  }

  if (cleanedKey) {
    await persistLocalUnlockKeyHash(cleanedKey);
  }

  const nextState: PortalLockState = {
    locked: Boolean(params.locked),
    title: params.title.trim().slice(0, 160) || DEFAULT_PORTAL_LOCK_STATE.title,
    message: params.message.trim().slice(0, 600) || DEFAULT_PORTAL_LOCK_STATE.message,
    supportContact: params.supportContact.trim().slice(0, 200) || DEFAULT_PORTAL_LOCK_STATE.supportContact,
    storageUsedLabel: params.storageUsedLabel.trim().slice(0, 80) || DEFAULT_PORTAL_LOCK_STATE.storageUsedLabel,
    updatedAt: Date.now()
  };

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

  const sbEnabled = await isSupabaseCloudEnabled();
  if (sbEnabled) {
    const serverRes = await supabaseUnlockPortal(cleaned);
    if (serverRes.success) {
      const current = readLocalPortalLockState();
      const unlocked: PortalLockState = {
        ...current,
        ...(serverRes.state ? normalizeLockState(serverRes.state) || {} : {}),
        locked: false,
        updatedAt: Date.now()
      };
      persistLocalPortalLockState(unlocked);
      return { success: true };
    }
    // If local hash matches (e.g., locked locally before server synced), still allow local unlock
    const localMatched = await verifyLocalUnlockKey(cleaned);
    if (localMatched) {
      const current = readLocalPortalLockState();
      persistLocalPortalLockState({ ...current, locked: false, updatedAt: Date.now() });
      return { success: true };
    }
    return { success: false, error: serverRes.error || 'Invalid Renewal Unlock Key.' };
  }

  const localMatched = await verifyLocalUnlockKey(cleaned);
  if (!localMatched) {
    return { success: false, error: 'Invalid Renewal Unlock Key. Please check the key and try again.' };
  }

  const current = readLocalPortalLockState();
  persistLocalPortalLockState({
    ...current,
    locked: false,
    updatedAt: Date.now()
  });
  return { success: true };
}
