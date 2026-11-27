import { auth } from '../firebase';
import type { Exam, ExamAttempt, ExamFolder, Question, User } from '../types';
import { getMeaningfulQuestionText, getQuestionImageSrc, resolveQuestionType } from './imageCompress';

export interface SupabaseExamSyncResult {
  examId: string;
  syncedCount: number;
  totalCount: number;
  failedCount: number;
  firstError?: string;
}

let cachedSupabaseEnabled: boolean | null = null;
let healthCheckInFlight: Promise<boolean> | null = null;

/**
 * Checks once per session whether /api/cloud-sync is configured with Supabase on the server.
 * When true, all cloud reads/writes bypass Firestore completely (zero Firestore daily quota usage!).
 */
export async function isSupabaseCloudEnabled(): Promise<boolean> {
  if (cachedSupabaseEnabled !== null) return cachedSupabaseEnabled;
  if (healthCheckInFlight) return healthCheckInFlight;

  healthCheckInFlight = (async () => {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
      const res = await fetch('/api/cloud-sync?action=health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {})
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) {
        cachedSupabaseEnabled = false;
        return false;
      }
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) {
        cachedSupabaseEnabled = false;
        return false;
      }
      const json = JSON.parse(text);
      cachedSupabaseEnabled = Boolean(json && json.configured === true && json.provider === 'supabase');
      return cachedSupabaseEnabled;
    } catch {
      cachedSupabaseEnabled = false;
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
    Accept: 'application/json'
  };
  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // handled by server auth check
    }
  }
  return headers;
}

async function parseApiJson(res: Response): Promise<any> {
  const text = await res.text().catch(() => '');
  if (!text || text.trim().startsWith('<')) {
    return { success: false, error: `HTTP ${res.status}` };
  }
  try {
    return JSON.parse(text);
  } catch {
    return { success: false, error: `Invalid server response (${res.status})` };
  }
}

export async function supabaseSyncFolder(folder: ExamFolder): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'sync-folder', folder })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Folder sync failed (${res.status})`);
  }
}

export async function supabaseDeleteFolder(folderId: string): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'delete-folder', folderId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Folder delete failed (${res.status})`);
  }
}

export async function supabaseSyncExamAndQuestions(
  exam: Exam,
  resolvedQuestions: Question[],
  safeExamId: string,
  safeQuestionIds: string[],
  isPublic: boolean,
  examPosMarks: number,
  normalizedNeg: number
): Promise<SupabaseExamSyncResult> {
  const headers = await getAdminAuthHeaders();

  // 1. Upsert exam metadata + prune removed questions
  const examRes = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'sync-exam',
      exam: {
        ...exam,
        id: safeExamId,
        positiveMarks: examPosMarks,
        negativeMarks: normalizedNeg,
        isPublic
      },
      questionIds: safeQuestionIds,
      pruneOrphans: true
    })
  });
  const examJson = await parseApiJson(examRes);
  if (!examRes.ok || !examJson.success) {
    throw new Error(examJson.error || `Exam sync failed (${examRes.status})`);
  }

  // 2. Upload questions + images in small batches of 5 (stays well under Vercel's 4.5MB request limit)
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

  const BATCH_SIZE = 3;
  const batches: any[][] = [];
  for (let i = 0; i < preparedQuestions.length; i += BATCH_SIZE) {
    batches.push(preparedQuestions.slice(i, i + BATCH_SIZE));
  }

  let syncedCount = 0;
  let failedCount = 0;
  let firstError: string | undefined;

  // Run 3 batches concurrently (keeps each payload well under Vercel's 4.5MB limit while syncing 50 Qs in ~3s)
  for (let b = 0; b < batches.length; b += 3) {
    const pair = batches.slice(b, b + 3);
    const results = await Promise.allSettled(
      pair.map(async batch => {
        const res = await fetch('/api/cloud-sync', {
          method: 'POST',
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
        const json = await parseApiJson(res);
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Batch sync failed (${res.status})`);
        }
        return {
          synced: Number(json.syncedCount) || batch.length,
          failed: Number(json.failedCount) || 0
        };
      })
    );

    results.forEach((r, idx) => {
      if (r.status === 'fulfilled') {
        syncedCount += r.value.synced;
        failedCount += r.value.failed;
      } else {
        failedCount += pair[idx].length;
        if (!firstError) {
          firstError = r.reason instanceof Error ? r.reason.message : String(r.reason);
        }
      }
    });
  }

  return {
    examId: safeExamId,
    syncedCount,
    totalCount: resolvedQuestions.length,
    failedCount,
    firstError
  };
}

export async function supabaseDeleteExam(examId: string): Promise<void> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'delete-exam', examId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Exam delete failed (${res.status})`);
  }
}

export async function supabaseFetchExam(examCodeOrId: string): Promise<Exam | null> {
  const headers = auth.currentUser ? await getAdminAuthHeaders() : { Accept: 'application/json' };
  const res = await fetch(
    `/api/cloud-sync?action=exam&code=${encodeURIComponent(examCodeOrId.trim())}`,
    { method: 'GET', headers }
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
    headers,
    body: JSON.stringify({ action: 'delete-attempt', attemptId })
  });
  const json = await parseApiJson(res);
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Attempt delete failed (${res.status})`);
  }
}

export async function supabaseFetchAdminState(): Promise<{
  folders: ExamFolder[];
  exams: Exam[];
  questions: Question[];
  registrations: User[];
  attempts: ExamAttempt[];
  catalog: Record<string, any[]>;
  workspace: Record<string, { items?: any[]; securityConfig?: Record<string, any> }>;
} | null> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/cloud-sync?action=admin-state', {
    method: 'GET',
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
    catalog: {},
    workspace: {}
  };
}
