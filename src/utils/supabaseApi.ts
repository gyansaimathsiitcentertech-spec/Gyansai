import { auth } from '../firebase';
import type { Exam, ExamAttempt, ExamFolder, Question, User } from '../types';
import { getMeaningfulQuestionText, getQuestionImageSrc, resolveQuestionType } from './imageCompress';

export interface SupabaseExamSyncResult {
  examId: string;
  syncedCount: number;
  totalCount: number;
  failedCount: number;
  firstError?: string;
  uploadedImageUrls?: Record<string, string>;
}

let cachedSupabaseEnabled: boolean | null = null;
let cachedFalseUntil = 0;
let healthCheckInFlight: Promise<boolean> | null = null;

// Held strictly in JS memory (never localStorage/sessionStorage); paired with server HttpOnly cookie for persistence
let inMemoryCloudSessionToken: string | null = null;
let inMemoryCloudSessionEmail: string | null = null;
let hasHttpOnlyCloudSession = false;

export function isCloudSessionActive(): boolean {
  return Boolean(inMemoryCloudSessionToken || hasHttpOnlyCloudSession);
}

export function getCloudSessionEmail(): string | null {
  return inMemoryCloudSessionEmail;
}

export function setInMemoryCloudSession(token: string | null, email: string | null, cookieActive = true): void {
  inMemoryCloudSessionToken = token;
  inMemoryCloudSessionEmail = email;
  hasHttpOnlyCloudSession = Boolean(cookieActive && (token || email));
}

export function clearInMemoryCloudSession(): void {
  inMemoryCloudSessionToken = null;
  inMemoryCloudSessionEmail = null;
  hasHttpOnlyCloudSession = false;
}

function isVercelHosted(): boolean {
  if (typeof window === 'undefined') return false;
  return (window.location.hostname || '').toLowerCase().endsWith('.vercel.app');
}

/**
 * Checks whether /api/cloud-sync is configured with Supabase on the server.
 * When true, all cloud reads/writes bypass Firestore completely (zero Firestore daily quota usage!).
 * Uses ?fast=1 with a generous timeout + retry and NEVER permanently caches false on transient timeouts/cold starts.
 */
export async function isSupabaseCloudEnabled(): Promise<boolean> {
  if (cachedSupabaseEnabled === true) return true;
  if (cachedSupabaseEnabled === false && Date.now() < cachedFalseUntil) return false;
  if (healthCheckInFlight) return healthCheckInFlight;

  healthCheckInFlight = (async () => {
    const attemptHealth = async (timeoutMs: number): Promise<'enabled' | 'disabled' | 'transient'> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetch('/api/cloud-sync?action=health&fast=1', {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
          ...(controller ? { signal: controller.signal } : {})
        });
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          // 404/405 means static/non-Vercel host without /api/cloud-sync
          if (res.status === 404 || res.status === 405) return 'disabled';
          return 'transient';
        }
        const text = await res.text();
        if (!text || text.trim().startsWith('<')) {
          return 'disabled';
        }
        const json = JSON.parse(text);
        if (json && json.configured === true && json.provider === 'supabase') {
          return 'enabled';
        }
        if (json && json.configured === false) {
          return 'disabled';
        }
        return 'transient';
      } catch {
        if (timer) clearTimeout(timer);
        return 'transient';
      }
    };

    try {
      let status = await attemptHealth(12000);
      if (status === 'transient') {
        await new Promise(resolve => setTimeout(resolve, 400));
        status = await attemptHealth(12000);
      }

      if (status === 'enabled') {
        cachedSupabaseEnabled = true;
        return true;
      }
      if (status === 'disabled') {
        cachedSupabaseEnabled = false;
        cachedFalseUntil = Date.now() + 30_000;
        return false;
      }
      // Transient cold-start/network error on Vercel: prefer Supabase proxy instead of falling back to quota-exhausted Firestore
      if (isVercelHosted()) {
        return true;
      }
      cachedSupabaseEnabled = null;
      return false;
    } finally {
      healthCheckInFlight = null;
    }
  })();

  return healthCheckInFlight;
}

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest'
  };
  if (inMemoryCloudSessionToken) {
    headers.Authorization = `Bearer ${inMemoryCloudSessionToken}`;
    return headers;
  }
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // handled by server auth check or HttpOnly cookie
    }
  }
  return headers;
}

function extractErrorText(rawError: unknown, fallback: string): string {
  if (!rawError) return fallback;
  if (typeof rawError === 'string') {
    const trimmed = rawError.trim();
    return trimmed && trimmed !== '[object Object]' ? trimmed : fallback;
  }
  if (typeof rawError === 'object') {
    const obj = rawError as Record<string, unknown>;
    const msg =
      (typeof obj.message === 'string' && obj.message.trim()) ||
      (typeof obj.error === 'string' && obj.error.trim()) ||
      (typeof obj.detail === 'string' && obj.detail.trim()) ||
      '';
    const code = typeof obj.code === 'string' ? obj.code.trim() : '';
    if (msg) return code ? `${code}: ${msg}` : msg;
    if (code) return code;
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== '{}') return serialized.slice(0, 220);
    } catch {
      // fall through
    }
  }
  return fallback;
}

async function parseApiJson(res: Response): Promise<any> {
  const text = await res.text().catch(() => '');
  const fallback =
    res.status === 413
      ? 'Upload batch exceeded server size limit (HTTP 413). Retrying in smaller batches...'
      : `HTTP ${res.status}`;
  if (!text || text.trim().startsWith('<')) {
    return { success: false, error: fallback };
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !parsed.success && parsed.error !== undefined) {
      return {
        ...parsed,
        error: extractErrorText(parsed.error, fallback)
      };
    }
    return parsed;
  } catch {
    return { success: false, error: text.slice(0, 220) || fallback };
  }
}

export interface CloudSessionStatus {
  authenticated: boolean;
  email?: string;
  authMethod?: 'google' | 'session';
  passwordConfigured: boolean;
  needsPasswordClaim: boolean;
  tableReady: boolean;
}

export async function supabaseCheckSessionStatus(): Promise<CloudSessionStatus | null> {
  if (!(await isSupabaseCloudEnabled())) return null;
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync?action=session-status', {
      method: 'GET',
      credentials: 'include',
      headers
    });
    if (!res.ok) return null;
    const json = await parseApiJson(res);
    if (!json || !json.success) return null;
    if (json.authenticated) {
      setInMemoryCloudSession(
        typeof json.token === 'string' ? json.token : inMemoryCloudSessionToken,
        typeof json.email === 'string' ? json.email : inMemoryCloudSessionEmail,
        true
      );
    }
    return {
      authenticated: Boolean(json.authenticated),
      email: typeof json.email === 'string' ? json.email : undefined,
      authMethod: json.authMethod === 'google' || json.authMethod === 'session' ? json.authMethod : undefined,
      passwordConfigured: Boolean(json.passwordConfigured),
      needsPasswordClaim: Boolean(json.needsPasswordClaim),
      tableReady: Boolean(json.tableReady)
    };
  } catch {
    return null;
  }
}

export async function supabaseAdminPasswordLogin(password: string): Promise<{
  success: boolean;
  email?: string;
  needsSetup?: boolean;
  tableReady?: boolean;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) {
    return { success: false, error: 'Cloud backend not configured.' };
  }
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: JSON.stringify({ action: 'admin-password-login', password })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success) {
    setInMemoryCloudSession(json.token || null, json.email || null, true);
    return { success: true, email: json.email };
  }
  return {
    success: false,
    needsSetup: Boolean(json.needsSetup),
    tableReady: Boolean(json.tableReady),
    error: extractErrorText(json.error, 'Cloud password verification failed.')
  };
}

export async function supabaseClaimAdminPasscode(password: string): Promise<{
  success: boolean;
  email?: string;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) {
    return { success: false, error: 'Cloud backend not configured.' };
  }
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: JSON.stringify({ action: 'claim-admin-passcode', password })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success) {
    setInMemoryCloudSession(json.token || null, json.email || null, true);
    return { success: true, email: json.email };
  }
  return {
    success: false,
    error: extractErrorText(json.error, 'Unable to claim Cloud Sync passcode.')
  };
}

export async function supabaseExchangeGoogleSession(): Promise<boolean> {
  if (!(await isSupabaseCloudEnabled())) return false;
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ action: 'exchange-google-session' })
    });
    const json = await parseApiJson(res);
    if (res.ok && json.success) {
      setInMemoryCloudSession(json.token || null, json.email || null, true);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function supabaseMintDeviceLink(ttlHours = 24): Promise<{
  success: boolean;
  pairToken?: string;
  expiresAt?: string;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) {
    return { success: false, error: 'Cloud backend not active on this host.' };
  }
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'mint-device-link', ttlHours })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success && json.pairToken) {
    return { success: true, pairToken: json.pairToken, expiresAt: json.expiresAt };
  }
  return {
    success: false,
    error: extractErrorText(json.error, 'Failed to generate device sync link.')
  };
}

export async function supabaseRedeemDeviceLink(pairToken: string): Promise<{
  success: boolean;
  email?: string;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) {
    return { success: false, error: 'Cloud backend not active on this host.' };
  }
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: JSON.stringify({ action: 'redeem-device-link', pairToken })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success) {
    setInMemoryCloudSession(json.token || null, json.email || null, true);
    return { success: true, email: json.email };
  }
  return {
    success: false,
    error: extractErrorText(json.error, 'Device sync link is invalid or expired.')
  };
}

export async function supabaseUpdateAdminPasscode(password: string): Promise<{
  success: boolean;
  persistedInCloud?: boolean;
  note?: string;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) return { success: false };
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'update-admin-passcode', password })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success) {
    return { success: true, persistedInCloud: Boolean(json.persistedInCloud), note: json.note };
  }
  return { success: false, error: extractErrorText(json.error, 'Failed to update Cloud Sync passcode.') };
}

export async function supabaseRevokeAllDevices(): Promise<{
  success: boolean;
  revokedAcrossDevices?: boolean;
  error?: string;
}> {
  if (!(await isSupabaseCloudEnabled())) return { success: false, error: 'Cloud backend not active.' };
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'revoke-device-sessions' })
  });
  const json = await parseApiJson(res);
  if (res.ok && json.success) {
    if (json.token) {
      setInMemoryCloudSession(json.token, inMemoryCloudSessionEmail, true);
    }
    return { success: true, revokedAcrossDevices: Boolean(json.revokedAcrossDevices) };
  }
  return { success: false, error: extractErrorText(json.error, 'Failed to revoke devices.') };
}

export async function supabaseAdminLogout(): Promise<void> {
  clearInMemoryCloudSession();
  try {
    await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ action: 'admin-logout' })
    });
  } catch {
    // ignore network errors on logout
  }
}

export async function supabaseSyncPortalConfig(key: string, payload: unknown): Promise<void> {
  if (!(await isSupabaseCloudEnabled())) return;
  const headers = await getAdminAuthHeaders();
  await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'sync-portal-config', key, payload })
  }).catch(() => {});
}

export async function supabaseFetchPublicPortalConfig(): Promise<Record<string, any> | null> {
  if (!(await isSupabaseCloudEnabled())) return null;
  try {
    const res = await fetch('/api/cloud-sync?action=public-portal', {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const json = await parseApiJson(res);
    return json && json.success && json.data && typeof json.data === 'object' ? json.data : null;
  } catch {
    return null;
  }
}

export async function supabaseSyncFolder(folder: ExamFolder): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'sync-folder', folder })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(extractErrorText(json.error, `Folder sync failed (${res.status})`));
  }
}

export async function supabaseDeleteFolder(folderId: string): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'delete-folder', folderId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(extractErrorText(json.error, `Folder delete failed (${res.status})`));
  }
}

export async function supabaseSyncExamAndQuestions(
  exam: Exam,
  resolvedQuestions: Question[],
  safeExamId: string,
  safeQuestionIds: string[],
  isPublic: boolean,
  examPosMarks: number,
  normalizedNeg: number,
  onProgress?: (done: number, total: number) => void
): Promise<SupabaseExamSyncResult> {
  const headers = await getAdminAuthHeaders();

  // 1. Upsert exam METADATA ONLY (never include exam.questions base64 arrays — keeps POST < 2 KB and prevents Vercel 413!)
  const examMetaPayload = {
    id: safeExamId,
    code: exam.code || safeExamId,
    title: exam.title,
    folderId: exam.folderId || '',
    folderName: exam.folderName || '',
    targetClass: exam.targetClass || '11th',
    examCategory: exam.examCategory || 'JEE Mains',
    durationMinutes: exam.durationMinutes,
    totalMarks: exam.totalMarks,
    positiveMarks: examPosMarks,
    negativeMarks: normalizedNeg,
    passPercentage: exam.passPercentage,
    status: exam.status,
    isPublic,
    instructions: Array.isArray(exam.instructions) ? exam.instructions.slice(0, 10) : []
  };

  const examRes = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      action: 'sync-exam',
      exam: examMetaPayload,
      questionIds: safeQuestionIds,
      pruneOrphans: true
    })
  });
  const examJson = await parseApiJson(examRes);
  if (!examRes.ok || !examJson.success) {
    throw new Error(extractErrorText(examJson.error, `Exam sync failed (${examRes.status})`));
  }

  // 2. Pack questions into byte-safe batches (max 1.5 MB or 3 image questions per POST, always safely under Vercel's 4.5 MB limit)
  const preparedQuestions = resolvedQuestions.map((q, idx) => {
    const rawImageSrc = getQuestionImageSrc(q);
    const qType = resolveQuestionType(q);
    const meaningfulText = getMeaningfulQuestionText(q);
    const cleanText = qType === 'image' ? meaningfulText : (meaningfulText || q.questionText || '');
    return {
      id: safeQuestionIds[idx],
      orderIndex: idx,
      code: q.code || safeQuestionIds[idx],
      subject: q.subject || 'Mathematics',
      chapter: q.chapter || q.topic || 'General',
      topic: q.topic || q.chapter || 'General',
      type: q.type || 'single_choice',
      questionType: qType,
      difficulty: q.difficulty || 'Moderate',
      targetClass: q.targetClass || exam.targetClass || '11th',
      folderId: q.folderId || exam.folderId || '',
      folderName: q.folderName || exam.folderName || '',
      tag: q.tag || exam.examCategory || 'JEE Mains',
      questionText: cleanText || (rawImageSrc ? '' : `Question ${idx + 1}`),
      questionImageUrl: rawImageSrc || '',
      questionImagePath: q.questionImagePath || '',
      formulaNote: q.formulaNote || '',
      options: Array.isArray(q.options) ? q.options : [],
      correctAnswer: q.correctAnswer || 'A',
      marks: q.marks ?? q.marksPositive ?? examPosMarks,
      negativeMarks: q.negativeMarks ?? q.marksNegative ?? normalizedNeg,
      explanation: q.explanation || ''
    };
  });

  const MAX_BATCH_BYTES = 1_500_000;
  const MAX_INLINE_IMAGE_BATCH_COUNT = 3;
  const MAX_LIGHT_BATCH_COUNT = 12;
  const batches: any[][] = [];
  let currentBatch: any[] = [];
  let currentBytes = 0;
  let currentHasInlineImage = false;

  for (const item of preparedQuestions) {
    const isInlineDataUrl = typeof item.questionImageUrl === 'string' && item.questionImageUrl.startsWith('data:');
    const estBytes = (item.questionImageUrl?.length || 0) + 1500;
    const maxCount = currentHasInlineImage || isInlineDataUrl ? MAX_INLINE_IMAGE_BATCH_COUNT : MAX_LIGHT_BATCH_COUNT;
    if (
      currentBatch.length > 0 &&
      (currentBatch.length >= maxCount || currentBytes + estBytes > MAX_BATCH_BYTES)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      currentBytes = 0;
      currentHasInlineImage = false;
    }
    currentBatch.push(item);
    currentBytes += estBytes;
    if (isInlineDataUrl) currentHasInlineImage = true;
  }
  if (currentBatch.length > 0) {
    batches.push(currentBatch);
  }

  let syncedCount = 0;
  let failedCount = 0;
  let processedSoFar = 0;
  let firstError: string | undefined;
  const uploadedImageUrls: Record<string, string> = {};
  const totalCount = resolvedQuestions.length;

  const postBatch = async (
    batch: any[]
  ): Promise<{ synced: number; failed: number; urls: Record<string, string> }> => {
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        action: 'sync-question-batch',
        examId: safeExamId,
        isPublic,
        positiveMarks: examPosMarks,
        negativeMarks: normalizedNeg,
        questions: batch
      })
    });
    if (res.status === 413 && batch.length > 1) {
      // Automatically split and upload 1-by-1 if a batch ever hits HTTP 413
      let subSynced = 0;
      let subFailed = 0;
      const subUrls: Record<string, string> = {};
      for (const singleItem of batch) {
        const singleRes = await postBatch([singleItem]);
        subSynced += singleRes.synced;
        subFailed += singleRes.failed;
        Object.assign(subUrls, singleRes.urls);
      }
      return { synced: subSynced, failed: subFailed, urls: subUrls };
    }
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      throw new Error(extractErrorText(json.error, `Batch sync failed (${res.status})`));
    }
    return {
      synced: Number(json.syncedCount) || batch.length,
      failed: Number(json.failedCount) || 0,
      urls: (json.uploadedImageUrls && typeof json.uploadedImageUrls === 'object'
        ? json.uploadedImageUrls
        : {}) as Record<string, string>
    };
  };

  onProgress?.(0, totalCount);

  // Run 3 batches concurrently for fast, reliable 50-image cloud sync
  for (let b = 0; b < batches.length; b += 3) {
    const group = batches.slice(b, b + 3);
    const results = await Promise.allSettled(group.map(batch => postBatch(batch)));

    results.forEach((r, idx) => {
      processedSoFar += group[idx].length;
      if (r.status === 'fulfilled') {
        syncedCount += r.value.synced;
        failedCount += r.value.failed;
        Object.assign(uploadedImageUrls, r.value.urls);
      } else {
        failedCount += group[idx].length;
        if (!firstError) {
          firstError = extractErrorText(
            r.reason instanceof Error ? r.reason.message : r.reason,
            'Batch upload failed'
          );
        }
      }
    });
    onProgress?.(Math.min(processedSoFar, totalCount), totalCount);
  }

  return {
    examId: safeExamId,
    syncedCount,
    totalCount,
    failedCount,
    firstError,
    uploadedImageUrls
  };
}

export async function supabaseDeleteExam(examId: string): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'delete-exam', examId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(extractErrorText(json.error, `Exam delete failed (${res.status})`));
  }
}

export async function supabaseFetchExam(examCodeOrId: string): Promise<Exam | null> {
  const headers = (auth.currentUser || isCloudSessionActive())
    ? await getAdminAuthHeaders()
    : { Accept: 'application/json' };
  const res = await fetch(
    `/api/cloud-sync?action=exam&code=${encodeURIComponent(examCodeOrId.trim())}`,
    { method: 'GET', credentials: 'include', headers }
  );
  if (!res.ok) return null;
  const json = await parseApiJson(res);
  return json && json.success && json.data ? (json.data as Exam) : null;
}

export async function supabaseFetchPublicExams(): Promise<Exam[]> {
  const res = await fetch('/api/cloud-sync?action=public-exams', {
    method: 'GET',
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) return [];
  const json = await parseApiJson(res);
  return json && json.success && Array.isArray(json.data) ? (json.data as Exam[]) : [];
}

export async function supabaseSubmitRegistration(student: {
  id: string;
  name: string;
  phone: string;
  targetClass: string;
  collegeName: string;
  rollNo?: string;
  examId?: string;
  examTitle?: string;
}): Promise<void> {
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'register', student })
  });
  if (!res.ok) {
    const json = await parseApiJson(res);
    console.warn('Supabase registration warning:', json.error || res.status);
  }
}

export async function supabaseSubmitAttempt(attempt: ExamAttempt): Promise<void> {
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'attempt', attempt })
  });
  if (!res.ok) {
    const json = await parseApiJson(res);
    console.warn('Supabase attempt submit warning:', json.error || res.status);
  }
}

export async function supabaseDeleteAttempt(attemptId: string): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ action: 'delete-attempt', attemptId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(extractErrorText(json.error, `Attempt delete failed (${res.status})`));
  }
}

export async function supabaseFetchAdminState(): Promise<{
  folders: ExamFolder[];
  exams: Exam[];
  questions: Question[];
  registrations: User[];
  attempts: ExamAttempt[];
  settings?: Record<string, any>;
  catalog: Record<string, any[]>;
  workspace: Record<string, { items?: any[]; securityConfig?: Record<string, any> }>;
} | null> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync?action=admin-state', {
    method: 'GET',
    credentials: 'include',
    headers
  });
  if (!res.ok) return null;
  const json = await parseApiJson(res);
  if (!json || !json.success || !json.data) return null;
  return {
    folders: Array.isArray(json.data.folders) ? json.data.folders : [],
    exams: Array.isArray(json.data.exams) ? json.data.exams : [],
    questions: Array.isArray(json.data.questions) ? json.data.questions : [],
    registrations: Array.isArray(json.data.registrations) ? json.data.registrations : [],
    attempts: Array.isArray(json.data.attempts) ? json.data.attempts : [],
    settings: json.data.settings && typeof json.data.settings === 'object' ? json.data.settings : undefined,
    catalog: json.data.catalog && typeof json.data.catalog === 'object' ? json.data.catalog : {},
    workspace: {}
  };
}

export interface CloudStorageFile {
  id: string;
  name: string;
  folder: string;
  category: 'Images' | 'Documents' | 'Media' | 'Archives' | string;
  mimeType: string;
  sizeBytes: number;
  storageBucket: string;
  objectPath: string;
  publicUrl: string;
  uploadedBy?: string;
  createdAt: string;
  isLocalOnly?: boolean;
}

export interface CloudStorageOverview {
  quotaGb: number;
  quotaBytes: number;
  appliedUsedGb?: number;
  vaultLabel?: string;
  maxFileMb?: number;
  hasSavedPlanConfig?: boolean;
  configUpdatedAt?: string | null;
  usedBytes: number;
  vaultBytes: number;
  examImagesBytes: number;
  examImagesCount: number;
  bucketName: string;
  tableReady: boolean;
  files: CloudStorageFile[];
}

export async function supabaseFetchStorageOverview(): Promise<CloudStorageOverview | null> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync?action=storage-overview', {
      method: 'GET',
      credentials: 'include',
      headers
    });
    if (!res.ok) return null;
    const json = await parseApiJson(res);
    if (!json || !json.success || !json.data) return null;
    return json.data as CloudStorageOverview;
  } catch {
    return null;
  }
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export async function supabaseUploadVaultFile(
  file: File,
  folder: string,
  onProgress?: (pct: number) => void
): Promise<{ success: boolean; file?: CloudStorageFile; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const mimeType = (file.type || 'application/octet-stream').toLowerCase();
    onProgress?.(10);

    // 1. Request server-signed direct upload URL (bypasses Vercel 4.5 MB payload cap for large PDFs/videos up to 500 MB)
    const signRes = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        action: 'storage-sign-upload',
        fileName: file.name,
        folder,
        mimeType,
        sizeBytes: file.size
      })
    });
    const signJson = await parseApiJson(signRes);

    if (signRes.ok && signJson.success && signJson.signedUploadUrl) {
      onProgress?.(35);
      // Upload directly to Supabase Storage signed upload URL via PUT
      const putHeaders: Record<string, string> = {
        'Content-Type': mimeType,
        'x-upsert': 'true'
      };
      if (signJson.token) {
        putHeaders['Authorization'] = `Bearer ${signJson.token}`;
      }
      const uploadRes = await fetch(signJson.signedUploadUrl, {
        method: 'PUT',
        headers: putHeaders,
        body: file
      });

      if (uploadRes.ok) {
        onProgress?.(80);
        const regRes = await fetch('/api/cloud-sync', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            action: 'storage-register-file',
            fileId: signJson.fileId,
            fileName: file.name,
            folder,
            mimeType,
            sizeBytes: file.size,
            objectPath: signJson.objectPath
          })
        });
        const regJson = await parseApiJson(regRes);
        onProgress?.(100);
        if (regRes.ok && regJson.success && regJson.file) {
          return { success: true, file: regJson.file as CloudStorageFile };
        }
        return {
          success: true,
          file: {
            id: signJson.fileId,
            name: signJson.displayName || file.name,
            folder: signJson.folder || folder,
            category: signJson.category || 'Documents',
            mimeType,
            sizeBytes: file.size,
            storageBucket: signJson.bucketName || 'admin-vault',
            objectPath: signJson.objectPath,
            publicUrl: signJson.publicUrl,
            createdAt: new Date().toISOString()
          }
        };
      }
    }

    // 2. Fallback for small files <= 3 MB via server proxy
    if (file.size <= 3 * 1024 * 1024) {
      onProgress?.(45);
      const dataUrl = await readFileAsBase64(file);
      const directRes = await fetch('/api/cloud-sync', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          action: 'storage-upload-small',
          fileName: file.name,
          folder,
          mimeType,
          base64Data: dataUrl
        })
      });
      const directJson = await parseApiJson(directRes);
      onProgress?.(100);
      if (directRes.ok && directJson.success && directJson.file) {
        return { success: true, file: directJson.file as CloudStorageFile };
      }
      return {
        success: false,
        error: extractErrorText(directJson.error || signJson.error, `Upload failed (${directRes.status})`)
      };
    }

    return {
      success: false,
      error: extractErrorText(signJson.error, 'Could not upload file to Cloud Storage. Re-run supabase-schema.sql.')
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error while uploading file.' };
  }
}

export async function supabaseDeleteVaultFile(fileId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ action: 'storage-delete', fileId })
    });
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      return { success: false, error: extractErrorText(json.error, `Delete failed (${res.status})`) };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to delete file.' };
  }
}

export async function supabaseUpdateStorageConfig(config: {
  quotaGb: number;
  appliedUsedGb?: number;
  vaultLabel?: string;
  maxFileMb?: number;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        action: 'storage-update-config',
        quotaGb: config.quotaGb,
        appliedUsedGb: Number.isFinite(Number(config.appliedUsedGb)) ? Number(config.appliedUsedGb) : 0,
        vaultLabel: config.vaultLabel || '',
        maxFileMb: config.maxFileMb || 500
      })
    });
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      return { success: false, error: extractErrorText(json.error, `Update failed (${res.status})`) };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update storage settings.' };
  }
}

export async function supabaseRenameVaultFile(
  fileId: string,
  fileName: string,
  folder: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        action: 'storage-rename-file',
        fileId,
        fileName,
        folder
      })
    });
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      return { success: false, error: extractErrorText(json.error, `Rename failed (${res.status})`) };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to rename file.' };
  }
}

export interface CloudPortalLockState {
  locked: boolean;
  lockRevision?: number;
  title?: string;
  message?: string;
  supportContact?: string;
  storageUsedLabel?: string;
  updatedAt?: string | null;
}

export async function supabaseFetchPortalLockStatus(): Promise<{
  hasSavedState: boolean;
  hasUnlockKey: boolean;
  state: CloudPortalLockState;
} | null> {
  if (!(await isSupabaseCloudEnabled())) return null;
  try {
    const res = await fetch('/api/cloud-sync?action=portal-lock-status', {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const json = await parseApiJson(res);
    if (!json || !json.success || !json.data) return null;
    return {
      hasSavedState: Boolean(json.hasSavedState),
      hasUnlockKey: Boolean(json.hasUnlockKey),
      state: {
        locked: Boolean(json.data.locked),
        lockRevision: typeof json.data.lockRevision === 'number' ? json.data.lockRevision : undefined,
        title: typeof json.data.title === 'string' ? json.data.title : undefined,
        message: typeof json.data.message === 'string' ? json.data.message : undefined,
        supportContact: typeof json.data.supportContact === 'string' ? json.data.supportContact : undefined,
        storageUsedLabel: typeof json.data.storageUsedLabel === 'string' ? json.data.storageUsedLabel : undefined,
        updatedAt: typeof json.data.updatedAt === 'string' ? json.data.updatedAt : null
      }
    };
  } catch {
    return null;
  }
}

export async function supabaseSetPortalLock(params: {
  locked: boolean;
  title?: string;
  message?: string;
  supportContact?: string;
  storageUsedLabel?: string;
  unlockKey?: string;
}): Promise<{ success: boolean; state?: CloudPortalLockState; hasUnlockKey?: boolean; error?: string }> {
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        action: 'set-portal-lock',
        locked: Boolean(params.locked),
        title: params.title || '',
        message: params.message || '',
        supportContact: params.supportContact || '',
        storageUsedLabel: params.storageUsedLabel || '',
        ...(params.unlockKey ? { unlockKey: params.unlockKey } : {})
      })
    });
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      return { success: false, error: extractErrorText(json.error, `Lock update failed (${res.status})`) };
    }
    return {
      success: true,
      hasUnlockKey: Boolean(json.hasUnlockKey),
      state: json.state as CloudPortalLockState | undefined
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update website lock status.' };
  }
}

export async function supabaseUnlockPortal(unlockKey: string): Promise<{
  success: boolean;
  state?: CloudPortalLockState;
  error?: string;
}> {
  try {
    const res = await fetch('/api/cloud-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'unlock-portal',
        unlockKey: unlockKey.trim()
      })
    });
    const json = await parseApiJson(res);
    if (!res.ok || !json.success) {
      return { success: false, error: extractErrorText(json.error, 'Invalid renewal unlock key.') };
    }
    return { success: true, state: json.state as CloudPortalLockState | undefined };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Unable to verify unlock key right now.' };
  }
}



