import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore/lite';
import {
  collection as realtimeCollection,
  doc as realtimeDoc,
  getDoc as realtimeGetDoc,
  getDocs as realtimeGetDocs,
  setDoc as realtimeSetDoc,
  updateDoc as realtimeUpdateDoc,
  deleteDoc as realtimeDeleteDoc,
  serverTimestamp as realtimeServerTimestamp,
  query as realtimeQuery,
  where as realtimeWhere,
  onSnapshot
} from 'firebase/firestore';
import {
  auth,
  dbLite as db,
  db as realtimeDb,
  handleFirestoreError,
  OperationType,
  ADMIN_EMAIL,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID
} from '../firebase';
import {
  AttendanceRecord,
  Batch,
  Course,
  Exam,
  ExamAttempt,
  ExamFolder,
  InstituteSettings,
  NotificationItem,
  PaymentTransaction,
  Question,
  StudyMaterial,
  Teacher,
  TestSeries,
  User
} from '../types';
import {
  getMeaningfulQuestionText,
  getQuestionImageSrc,
  normalizeQuestionImageUrl,
  resolveQuestionType
} from './imageCompress';
import {
  isSupabaseCloudEnabled,
  isCloudSessionActive,
  supabaseSyncFolder,
  supabaseDeleteFolder,
  supabaseSyncExamAndQuestions,
  supabaseDeleteExam,
  supabaseFetchExam,
  supabaseFetchPublicExams,
  supabaseSubmitRegistration,
  supabaseSubmitAttempt,
  supabaseDeleteAttempt,
  supabaseFetchAdminState,
  supabaseSyncPortalConfig
} from './supabaseApi';

const SAFE_FIRESTORE_IMAGE_CHARS = 760000;

export interface ExamSyncResult {
  examId: string;
  syncedCount: number;
  totalCount: number;
  failedCount: number;
  firstError?: string;
  uploadedImageUrls?: Record<string, string>;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

export function isFirebaseGoogleAdminSignedIn(): boolean {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  return (user.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

export function isVerifiedAdminSignedIn(): boolean {
  return isCloudSessionActive() || isFirebaseGoogleAdminSignedIn();
}

function clampString(val: unknown, max: number): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .slice(0, max);
}

function safeInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback === 0 ? 0 : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(n)));
  // Normalize IEEE-754 -0 to +0: Firestore serializes -0 as doubleValue (-0.0), which fails `is int` security rules!
  return clamped === 0 ? 0 : clamped;
}

function toIsoDateString(val: unknown): string {
  try {
    if (val instanceof Timestamp) return val.toDate().toISOString().split('T')[0];
    if (val && typeof (val as any).toDate === 'function') {
      return (val as any).toDate().toISOString().split('T')[0];
    }
  } catch {
    // fallback
  }
  return new Date().toISOString().split('T')[0];
}

function toIsoTimestampString(val: unknown): string {
  try {
    if (val instanceof Timestamp) return val.toDate().toISOString();
    if (val && typeof (val as any).toDate === 'function') {
      return (val as any).toDate().toISOString();
    }
  } catch {
    // fallback
  }
  return new Date().toISOString();
}

function isFormattedFirestoreError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message || '';
  return msg.startsWith('{') && msg.includes('"operationType"') && msg.includes('"authInfo"');
}

export interface SyncErrorClassification {
  kind: 'quota' | 'permission' | 'auth' | 'network' | 'size' | 'unknown';
  fatal: boolean;
  rawMessage: string;
  userMessage: string;
}

export function classifyFirestoreSyncError(error: unknown): SyncErrorClassification {
  let rawMessage = error instanceof Error ? error.message : String(error || '');
  try {
    if (rawMessage.startsWith('{')) {
      const parsed = JSON.parse(rawMessage);
      if (parsed && typeof parsed.error === 'string') {
        rawMessage = parsed.error;
      }
    }
  } catch {
    // keep original message
  }
  const lower = rawMessage.toLowerCase();

  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded') || lower.includes('quota limit')) {
    return {
      kind: 'quota',
      fatal: true,
      rawMessage,
      userMessage: `Firestore free daily quota reached. Quota resets tomorrow, or upgrade database "${FIRESTORE_DATABASE_ID}" in Firebase Console (project ${FIREBASE_PROJECT_ID}).`
    };
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return {
      kind: 'permission',
      fatal: true,
      rawMessage,
      userMessage: `Cloud sync permission denied. Ensure you are signed in with ${ADMIN_EMAIL} and Firestore rules are deployed.`
    };
  }
  if (lower.includes('unauthenticated') || lower.includes('unauthorized-domain') || lower.includes('auth/')) {
    return {
      kind: 'auth',
      fatal: true,
      rawMessage,
      userMessage: 'Cloud sync authentication expired or domain is not authorized in Firebase Console → Authentication → Authorized domains.'
    };
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('client is offline') ||
    lower.includes('could not reach cloud firestore') ||
    lower.includes('network') ||
    lower.includes('failed to fetch')
  ) {
    return {
      kind: 'network',
      fatal: true,
      rawMessage,
      userMessage: 'Cannot reach Cloud Firestore right now. Check your internet connection or firewall and retry.'
    };
  }
  if (lower.includes('exceeds maximum size') || lower.includes('longer than')) {
    return {
      kind: 'size',
      fatal: false,
      rawMessage,
      userMessage: 'One or more uploaded images exceeded Firestore’s 1 MB document limit. Please compress or re-upload smaller images.'
    };
  }
  return {
    kind: 'unknown',
    fatal: false,
    rawMessage,
    userMessage: rawMessage || 'Cloud sync failed. Please retry.'
  };
}

async function fitDataUrlForFirestore(dataUrl: string, maxChars = SAFE_FIRESTORE_IMAGE_CHARS): Promise<string | null> {
  if (dataUrl.length <= maxChars) return dataUrl;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;

  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 0;
        const srcH = img.naturalHeight || img.height || 0;
        if (!srcW || !srcH) {
          resolve(null);
          return;
        }
        const steps: Array<[number, number]> = [
          [1800, 2200],
          [1400, 1800],
          [1100, 1400],
          [850, 1100],
          [720, 960]
        ];
        for (const [maxW, maxH] of steps) {
          let w = srcW;
          let h = srcH;
          if (w > maxW) {
            h = Math.round((h * maxW) / w);
            w = maxW;
          }
          if (h > maxH) {
            w = Math.round((w * maxH) / h);
            h = maxH;
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          for (const q of [0.88, 0.78, 0.68, 0.56, 0.45]) {
            const candidate = canvas.toDataURL('image/jpeg', q);
            if (candidate.length <= maxChars) {
              resolve(candidate);
              return;
            }
          }
        }
        resolve(null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export async function syncFolderToFirestore(folder: ExamFolder): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseSyncFolder(folder);
    return;
  }
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return;
  const folderId = sanitizeFirestoreId(folder.id, 'folder');
  const path = `folders/${folderId}`;
  try {
    const ref = doc(db, 'folders', folderId);
    const snap = await getDoc(ref);
    const mutableFields: Record<string, any> = {
      name: clampString(folder.name, 160) || 'Untitled Folder',
      targetClass: clampString(folder.targetClass || folder.category, 40) || '11th',
      examCount: safeInt(folder.examCount, 0, 0, 10000),
      updatedAt: serverTimestamp()
    };
    if (folder.description) mutableFields.description = clampString(folder.description, 500);
    if (folder.color) mutableFields.color = clampString(folder.color, 40);

    const existingData = snap.exists() ? snap.data() : null;
    if (existingData && existingData.createdByUid === auth.currentUser.uid && existingData.createdAt) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        id: folderId,
        ...mutableFields,
        createdByUid: existingData?.createdByUid || auth.currentUser.uid,
        createdAt: existingData?.createdAt || serverTimestamp()
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFolderFromFirestore(folderId: string): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseDeleteFolder(folderId);
    return;
  }
  const safeId = sanitizeFirestoreId(folderId, 'folder');
  const path = `folders/${safeId}`;
  try {
    await deleteDoc(doc(db, 'folders', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const inFlightExamSyncs = new Map<string, Promise<ExamSyncResult>>();

export async function syncExamAndQuestionsToFirestore(
  exam: Exam,
  questionsList: Question[],
  onProgress?: (done: number, total: number) => void
): Promise<ExamSyncResult> {
  const fallbackId = sanitizeFirestoreId(exam.id, 'exam');
  if (!isVerifiedAdminSignedIn()) {
    return { examId: fallbackId, syncedCount: 0, totalCount: 0, failedCount: 0 };
  }

  // Serialize overlapping syncs for the same examId so Attach + Share modal never race on setDoc/updateDoc
  const prevInFlight = inFlightExamSyncs.get(fallbackId);
  const runPromise = (prevInFlight ? prevInFlight.catch(() => null) : Promise.resolve(null)).then(() =>
    executeExamAndQuestionsSync(exam, questionsList, fallbackId, onProgress)
  );
  inFlightExamSyncs.set(fallbackId, runPromise);
  try {
    return await runPromise;
  } finally {
    if (inFlightExamSyncs.get(fallbackId) === runPromise) {
      inFlightExamSyncs.delete(fallbackId);
    }
  }
}

async function executeExamAndQuestionsSync(
  exam: Exam,
  questionsList: Question[],
  fallbackId: string,
  onProgress?: (done: number, total: number) => void
): Promise<ExamSyncResult> {
  if (!isVerifiedAdminSignedIn()) {
    return { examId: fallbackId, syncedCount: 0, totalCount: 0, failedCount: 0 };
  }

  const examId = fallbackId;
  const examPath = `exams/${examId}`;

  // Resolve full question objects assigned to this exam in exact order, merging image fields cleanly
  const qMap = new Map<string, Question>();
  const bankById = new Map<string, Question>();
  const bankByCode = new Map<string, Question>();
  questionsList.forEach(bq => {
    if (bq?.id) bankById.set(bq.id, bq);
    if (bq?.code) bankByCode.set(bq.code, bq);
  });

  (exam.questions || []).forEach(eq => {
    if (!eq) return;
    const fromBank = (eq.id ? bankById.get(eq.id) : undefined) || (eq.code ? bankByCode.get(eq.code) : undefined);
    const resolvedImg = getQuestionImageSrc(eq) || getQuestionImageSrc(fromBank);
    const resolvedPath = eq.questionImagePath || fromBank?.questionImagePath;
    const merged: Question = {
      ...(fromBank || {}),
      ...eq,
      questionType: resolveQuestionType({ ...(fromBank || {}), ...eq, ...(resolvedImg ? { questionImageUrl: resolvedImg } : {}) }),
      ...(resolvedImg ? { questionImageUrl: resolvedImg, imageUrl: resolvedImg } : {}),
      ...(resolvedPath ? { questionImagePath: resolvedPath } : {})
    };
    qMap.set(eq.id, merged);
  });
  (exam.sections || []).forEach(sec => {
    (sec.questionIds || []).forEach(id => {
      if (!qMap.has(id)) {
        const fromBank = bankById.get(id) || bankByCode.get(id);
        if (fromBank) qMap.set(fromBank.id, fromBank);
      }
    });
  });

  const resolvedQuestions = Array.from(qMap.values()).slice(0, 200);
  const questionIds = resolvedQuestions.map((q, idx) => sanitizeFirestoreId(q.id, `q-${idx}`));
  const isLiveStatus = exam.status === 'Live' || exam.status === 'Active' || exam.status === 'Published';
  // Live/Active/Published exams are ALWAYS public so shared student links (/?exam= & /?cbt=) resolve their questions
  const isPublic = isLiveStatus ? true : exam.status !== 'Draft' && exam.isPublic !== false;

  const examPosMarks = safeInt(exam.positiveMarks, 4, 0, 100);
  const negMarksRaw = exam.negativeMarks !== undefined ? Number(exam.negativeMarks) : -1;
  const normalizedNeg = Number.isFinite(negMarksRaw)
    ? safeInt(negMarksRaw > 0 ? -Math.abs(negMarksRaw) : negMarksRaw, -1, -100, 0)
    : -1;

  // Prefer Free Supabase PostgreSQL + Storage backend when configured on server (no Firestore daily quota!)
  if (await isSupabaseCloudEnabled()) {
    return supabaseSyncExamAndQuestions(
      exam,
      resolvedQuestions,
      examId,
      questionIds,
      isPublic,
      examPosMarks,
      normalizedNeg,
      onProgress
    );
  }

  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) {
    return { examId, syncedCount: 0, totalCount: resolvedQuestions.length, failedCount: 0 };
  }
  const uid = auth.currentUser.uid;

  try {
    const examRef = doc(db, 'exams', examId);
    const existingSnap = await getDoc(examRef).catch(() => null);

    const mutableExamFields: Record<string, any> = {
      code: clampString(exam.code || examId, 80) || examId,
      codeLower: clampString((exam.code || examId).toLowerCase().trim(), 80) || examId.toLowerCase(),
      title: clampString(exam.title, 200) || 'Mathematics Examination',
      targetClass: clampString(exam.targetClass, 40) || '11th',
      durationMinutes: safeInt(exam.durationMinutes, 60, 1, 600),
      totalMarks: safeInt(
        resolvedQuestions.length > 0 ? resolvedQuestions.length * examPosMarks : exam.totalMarks || 0,
        0,
        0,
        10000
      ),
      positiveMarks: examPosMarks,
      negativeMarks: normalizedNeg,
      passPercentage: safeInt(exam.passPercentage, 35, 0, 100),
      status: ['Live', 'Draft', 'Scheduled', 'Completed', 'Active', 'Published'].includes(exam.status)
        ? exam.status
        : 'Live',
      isPublic,
      questionIds,
      updatedAt: serverTimestamp()
    };
    if (exam.folderId) mutableExamFields.folderId = clampString(exam.folderId, 128);
    if (exam.folderName) mutableExamFields.folderName = clampString(exam.folderName, 160);
    if (exam.examCategory) mutableExamFields.examCategory = clampString(exam.examCategory, 40);

    const existingExamData = existingSnap && existingSnap.exists() ? existingSnap.data() : null;
    if (existingExamData && existingExamData.createdByUid === uid && existingExamData.createdAt) {
      await updateDoc(examRef, mutableExamFields);
    } else {
      if (existingExamData && existingExamData.createdByUid !== uid) {
        await deleteDoc(examRef).catch(() => {});
      }
      await setDoc(examRef, {
        id: examId,
        ...mutableExamFields,
        createdByUid: uid,
        createdAt: serverTimestamp()
      });
    }

    // Fetch existing subcollection docs ONCE instead of N sequential getDoc round-trips
    const existingSubSnap = await getDocs(collection(db, 'exams', examId, 'questions')).catch(() => null);
    const existingQMap = new Map<string, Record<string, any>>();
    if (existingSubSnap) {
      existingSubSnap.docs.forEach(d => existingQMap.set(d.id, d.data()));
    }

    const desiredIds = new Set<string>(questionIds);
    let syncedCount = 0;
    let failedCount = 0;
    let firstError: string | undefined;

    const syncOneQuestion = async (q: Question, i: number): Promise<void> => {
      const qId = questionIds[i];
      const qRef = doc(db, 'exams', examId, 'questions', qId);

      const qPos = safeInt(q.marks ?? q.marksPositive ?? examPosMarks, examPosMarks, 0, 100);
      const qNegRaw =
        q.negativeMarks !== undefined
          ? Number(q.negativeMarks)
          : q.marksNegative !== undefined
          ? Number(q.marksNegative)
          : normalizedNeg;
      const qNegNorm = Number.isFinite(qNegRaw)
        ? safeInt(qNegRaw > 0 ? -Math.abs(qNegRaw) : qNegRaw, normalizedNeg, -100, 0)
        : normalizedNeg;

      const safeOptions = Array.isArray(q.options)
        ? q.options.slice(0, 6).map((opt, idx) => ({
            id: clampString(opt.id || `opt-${idx + 1}`, 40) || `opt-${idx + 1}`,
            label: clampString(opt.label || String.fromCharCode(65 + idx), 20) || String.fromCharCode(65 + idx),
            text: clampString(opt.text || '', 500)
          }))
        : [];

      const rawImageSrc = getQuestionImageSrc(q);
      const qType = resolveQuestionType(q);
      const meaningfulText = getMeaningfulQuestionText(q);
      const cleanText = qType === 'image' ? meaningfulText : (meaningfulText || q.questionText || '');

      const mutableQFields: Record<string, any> = {
        orderIndex: safeInt(i, 0, 0, 500),
        code: clampString(q.code || qId, 80) || qId,
        subject: clampString(q.subject || 'Mathematics', 80) || 'Mathematics',
        type: ['single_choice', 'multiple_choice', 'numerical', 'integer'].includes(q.type)
          ? q.type
          : 'single_choice',
        questionType: qType,
        questionText: clampString(cleanText, 4000),
        correctAnswer: clampString(q.correctAnswer || 'A', 64) || 'A',
        marks: qPos,
        negativeMarks: qNegNorm,
        marksPositive: qPos,
        marksNegative: qNegNorm,
        isPublic,
        options: safeOptions
      };

      const chapterVal = q.chapter || q.topic;
      if (chapterVal) {
        mutableQFields.chapter = clampString(chapterVal, 160);
        mutableQFields.topic = clampString(q.topic || chapterVal, 160);
      }
      if (q.difficulty) mutableQFields.difficulty = clampString(q.difficulty, 40);
      if (q.targetClass || exam.targetClass) mutableQFields.targetClass = clampString(q.targetClass || exam.targetClass, 40);
      if (q.folderId || exam.folderId) mutableQFields.folderId = clampString(q.folderId || exam.folderId, 128);
      if (q.folderName || exam.folderName) mutableQFields.folderName = clampString(q.folderName || exam.folderName, 160);
      const resolvedTag = q.tag || exam.examCategory;
      if (resolvedTag) mutableQFields.tag = clampString(resolvedTag, 40);
      if (q.questionImagePath) mutableQFields.questionImagePath = clampString(normalizeQuestionImageUrl(q.questionImagePath), 300);

      // Store questionImageUrl ONCE in Firestore doc (docToQuestion mirrors it back to both imageUrl & questionImageUrl)
      // so base64 payloads never double-count against Firestore's 1MB document ceiling.
      if (rawImageSrc) {
        if (rawImageSrc.length <= SAFE_FIRESTORE_IMAGE_CHARS) {
          mutableQFields.questionImageUrl = rawImageSrc;
        } else if (rawImageSrc.startsWith('data:')) {
          const fitted = await fitDataUrlForFirestore(rawImageSrc, SAFE_FIRESTORE_IMAGE_CHARS);
          if (fitted) {
            mutableQFields.questionImageUrl = fitted;
          } else if (q.questionImagePath) {
            mutableQFields.questionImageUrl = clampString(normalizeQuestionImageUrl(q.questionImagePath), 760000);
          } else {
            console.warn(`[FIRESTORE SYNC] Question ${qId} image exceeded safe 760KB limit (${rawImageSrc.length} chars).`);
          }
        } else if (rawImageSrc.length <= 760000) {
          mutableQFields.questionImageUrl = rawImageSrc;
        }
      }
      // Guarantee firestore.rules requirement: either questionText >= 1 or questionImageUrl >= 1
      if (!mutableQFields.questionImageUrl && !mutableQFields.questionText) {
        mutableQFields.questionText = `Question ${i + 1}`;
      }
      if (q.formulaNote) mutableQFields.formulaNote = clampString(q.formulaNote, 1000);
      if (q.explanation) mutableQFields.explanation = clampString(q.explanation, 3000);

      const existingQData = existingQMap.get(qId) || null;
      if (existingQData && existingQData.createdByUid === uid && existingQData.createdAt) {
        await updateDoc(qRef, mutableQFields);
      } else {
        if (existingQData && existingQData.createdByUid !== uid) {
          await deleteDoc(qRef).catch(() => {});
        }
        await setDoc(qRef, {
          id: qId,
          examId,
          ...mutableQFields,
          createdByUid: uid,
          createdAt: serverTimestamp()
        });
      }
    };

    // Write in parallel chunks of 8 — syncs 50 questions in ~2 seconds instead of 40+ seconds,
    // and isolates per-question errors so 1 bad image never aborts the other 49 questions!
    const CHUNK_SIZE = 8;
    for (let start = 0; start < resolvedQuestions.length; start += CHUNK_SIZE) {
      const slice = resolvedQuestions.slice(start, start + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        slice.map((q, offset) => syncOneQuestion(q, start + offset))
      );
      for (let k = 0; k < settled.length; k++) {
        const res = settled[k];
        if (res.status === 'fulfilled') {
          syncedCount++;
        } else {
          failedCount++;
          const info = classifyFirestoreSyncError(res.reason);
          if (!firstError) firstError = info.userMessage || info.rawMessage;
          console.warn(`[FIRESTORE SYNC] Question ${questionIds[start + k]} failed:`, info.kind, info.rawMessage);
          // Abort remaining chunks only on fatal auth/quota/permission/network outage
          if (info.fatal) {
            handleFirestoreError(res.reason, OperationType.WRITE, `exams/${examId}/questions/${questionIds[start + k]}`);
          }
        }
      }
    }

    // Remove any orphaned questions from this exam subcollection in parallel
    if (existingSubSnap) {
      const orphanDocs = existingSubSnap.docs.filter(d => !desiredIds.has(d.id));
      if (orphanDocs.length > 0) {
        await Promise.allSettled(
          orphanDocs.map(d => deleteDoc(doc(db, 'exams', examId, 'questions', d.id)))
        );
      }
    }

    return {
      examId,
      syncedCount,
      totalCount: resolvedQuestions.length,
      failedCount,
      firstError
    };
  } catch (error) {
    if (isFormattedFirestoreError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, examPath);
  }
}

export async function deleteExamFromFirestore(examId: string): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseDeleteExam(examId);
    return;
  }
  if (!isFirebaseGoogleAdminSignedIn()) return;
  const safeId = sanitizeFirestoreId(examId, 'exam');
  const path = `exams/${safeId}`;
  try {
    const subSnap = await getDocs(collection(db, 'exams', safeId, 'questions'));
    for (const d of subSnap.docs) {
      await deleteDoc(doc(db, 'exams', safeId, 'questions', d.id));
    }
    await deleteDoc(doc(db, 'exams', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function docToExam(data: Record<string, any>, examQuestions: Question[], fallbackDocId?: string): Exam {
  const createdStr = toIsoDateString(data.createdAt);

  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const resolvedId = data.id || fallbackDocId || 'exam';
  const slug = encodeURIComponent(data.code || resolvedId);
  const posMarks = data.positiveMarks !== undefined ? Number(data.positiveMarks) : 4;
  const negMarks = data.negativeMarks !== undefined ? Number(data.negativeMarks) : -1;

  return {
    id: resolvedId,
    title: data.title,
    code: data.code,
    folderId: data.folderId || 'folder-live',
    folderName: data.folderName || `Class ${data.targetClass || '11th'} Mathematics`,
    batchIds: [],
    targetClass: data.targetClass || '11th',
    examCategory: data.examCategory || 'JEE Mains',
    durationMinutes: Number(data.durationMinutes) || 60,
    totalMarks: Number(data.totalMarks) || examQuestions.length * posMarks || 0,
    positiveMarks: posMarks,
    negativeMarks: negMarks,
    passPercentage: Number(data.passPercentage) || 35,
    status: data.status || 'Live',
    isPublic: data.isPublic !== false,
    publicAccessUrl: data.publicAccessUrl || `${shareOrigin}/?cbt=${slug}`,
    questions: examQuestions,
    sections: [
      {
        id: 'sec-1',
        name: `Mathematics Section (Class ${data.targetClass || '11th'})`,
        subject: 'Mathematics',
        questionIds: examQuestions.map(q => q.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ],
    startTime: createdStr,
    endTime: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().split('T')[0],
    instructions: [
      'Each question has four options with only ONE correct answer.',
      `Marking: +${posMarks} marks for correct response, ${negMarks} mark for wrong response.`
    ],
    createdAt: createdStr
  };
}

function docToQuestion(data: Record<string, any>): Question {
  const createdStr = toIsoDateString(data.createdAt);

  const normPath = normalizeQuestionImageUrl(data.questionImagePath) || undefined;
  const resolvedImg =
    normalizeQuestionImageUrl(data.questionImageUrl) ||
    normalizeQuestionImageUrl(data.imageUrl) ||
    normPath ||
    undefined;
  const resolvedType = resolveQuestionType({
    questionType: data.questionType,
    questionText: data.questionText,
    questionImageUrl: resolvedImg,
    questionImagePath: normPath
  });
  const posMarks = Number(data.marks ?? data.marksPositive) || 4;
  const negMarks = data.negativeMarks !== undefined
    ? Number(data.negativeMarks)
    : data.marksNegative !== undefined
    ? Number(data.marksNegative)
    : -1;

  return {
    id: data.id,
    code: data.code,
    examId: data.examId,
    subject: data.subject || 'Mathematics',
    chapter: data.chapter || data.topic || 'General',
    topic: data.topic || data.chapter || 'General',
    type: data.type || 'single_choice',
    questionType: resolvedType,
    difficulty: data.difficulty || 'Moderate',
    targetClass: data.targetClass,
    folderId: data.folderId,
    folderName: data.folderName,
    tag: data.tag,
    questionText: resolvedType === 'image' ? getMeaningfulQuestionText({ questionType: resolvedType, questionText: data.questionText, questionImageUrl: resolvedImg }) : (data.questionText || ''),
    questionImageUrl: resolvedImg,
    questionImagePath: normPath,
    imageUrl: resolvedImg,
    formulaNote: data.formulaNote,
    options: Array.isArray(data.options) ? data.options : [],
    correctAnswer: data.correctAnswer || 'A',
    marks: posMarks,
    negativeMarks: negMarks,
    marksPositive: posMarks,
    marksNegative: negMarks,
    explanation: data.explanation || '',
    createdAt: createdStr
  };
}

export async function fetchAllPublicExamsFromFirestore(): Promise<Exam[]> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [];
    }
    if (await isSupabaseCloudEnabled()) {
      return await supabaseFetchPublicExams();
    }
    const examsQuery = isVerifiedAdminSignedIn()
      ? collection(db, 'exams')
      : query(collection(db, 'exams'), where('isPublic', '==', true));
    const examsSnap = await getDocs(examsQuery);
    const hydrated: Exam[] = [];

    for (const exDoc of examsSnap.docs) {
      try {
        const qsQuery = isVerifiedAdminSignedIn()
          ? collection(db, 'exams', exDoc.id, 'questions')
          : query(collection(db, 'exams', exDoc.id, 'questions'), where('isPublic', '==', true));
        const qsSnap = await getDocs(qsQuery);
        const loadedQs = qsSnap.docs
          .map(d => ({ order: Number(d.data().orderIndex ?? 0), q: docToQuestion(d.data()) }))
          .sort((a, b) => a.order - b.order)
          .map(item => item.q);
        hydrated.push(docToExam(exDoc.data(), loadedQs));
      } catch {
        // Skip locked subcollections cleanly
      }
    }

    return hydrated;
  } catch (error) {
    console.warn('Firestore public exams list fetch skipped/failed:', error);
    return [];
  }
}

export async function fetchExamWithQuestionsFromFirestore(examCodeOrId: string): Promise<Exam | null> {
  const cleanParam = (examCodeOrId || '').trim();
  if (!cleanParam) return null;

  try {
    if (await isSupabaseCloudEnabled()) {
      return await supabaseFetchExam(cleanParam);
    }
    let examData: Record<string, any> | null = null;
    let matchedDocId = '';
    const safeId = sanitizeFirestoreId(cleanParam, 'exam');
    const cleanLower = cleanParam.toLowerCase();
    const safeLower = safeId.toLowerCase();

    // 1. Direct ID lookup (1 read)
    try {
      const directSnap = await getDoc(doc(db, 'exams', safeId));
      if (directSnap.exists()) {
        examData = directSnap.data();
        matchedDocId = directSnap.id;
      }
    } catch {
      // Fall through to targeted query
    }

    // 2. Targeted codeLower lookup (1 read instead of full collection scan)
    if (!examData) {
      try {
        const targetedQuery = isVerifiedAdminSignedIn()
          ? query(collection(db, 'exams'), where('codeLower', '==', cleanLower), limit(1))
          : query(
              collection(db, 'exams'),
              where('isPublic', '==', true),
              where('codeLower', '==', cleanLower),
              limit(1)
            );
        const targetedSnap = await getDocs(targetedQuery);
        if (!targetedSnap.empty) {
          examData = targetedSnap.docs[0].data();
          matchedDocId = targetedSnap.docs[0].id;
        }
      } catch {
        // Fall through to single-field public exams list query
      }
    }

    // 3. Fallback single-field public exams list query (covers sanitized codes or index-free lookups)
    if (!examData) {
      const q = isVerifiedAdminSignedIn()
        ? collection(db, 'exams')
        : query(collection(db, 'exams'), where('isPublic', '==', true));
      const snap = await getDocs(q);
      const matchedDoc = snap.docs.find(d => {
        const data = d.data();
        const docId = String(data.id || d.id || '').toLowerCase();
        const docCodeLower = String(data.codeLower || data.code || '').toLowerCase();
        const docCodeSanitized = sanitizeFirestoreId(String(data.code || ''), 'exam').toLowerCase();
        return (
          docId === cleanLower ||
          docId === safeLower ||
          docCodeLower === cleanLower ||
          docCodeLower === safeLower ||
          docCodeSanitized === safeLower
        );
      });
      if (matchedDoc) {
        examData = matchedDoc.data();
        matchedDocId = matchedDoc.id;
      }
    }

    if (!examData) return null;

    const targetExamDocId = matchedDocId || examData.id;

    // Fetch public questions from subcollection (single-field index query via REST dbLite)
    let loadedQs: Question[] = [];
    try {
      const qsQuery = isVerifiedAdminSignedIn()
        ? collection(db, 'exams', targetExamDocId, 'questions')
        : query(collection(db, 'exams', targetExamDocId, 'questions'), where('isPublic', '==', true));

      const qsSnap = await getDocs(qsQuery);
      loadedQs = qsSnap.docs
        .map(d => ({ order: Number(d.data().orderIndex ?? 0), q: docToQuestion(d.data()) }))
        .sort((a, b) => a.order - b.order)
        .map(item => item.q);
    } catch (subErr) {
      console.warn('Firestore questions subcollection list query failed, attempting direct ID fallback:', subErr);
    }

    // Fallback: if subcollection list returned 0 docs but exam.questionIds has IDs, fetch each doc directly
    if (loadedQs.length === 0 && Array.isArray(examData.questionIds) && examData.questionIds.length > 0) {
      const ids: string[] = examData.questionIds
        .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
        .slice(0, 200);
      const fetched: Array<{ order: number; q: Question }> = [];
      const CHUNK = 10;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const snaps = await Promise.allSettled(
          slice.map(qId => getDoc(doc(db, 'exams', targetExamDocId, 'questions', sanitizeFirestoreId(qId, 'q'))))
        );
        snaps.forEach((res, offset) => {
          if (res.status === 'fulfilled' && res.value.exists()) {
            const d = res.value.data();
            fetched.push({ order: Number(d.orderIndex ?? i + offset), q: docToQuestion(d) });
          }
        });
      }
      loadedQs = fetched.sort((a, b) => a.order - b.order).map(item => item.q);
    }

    return docToExam(examData, loadedQs, targetExamDocId);
  } catch (error) {
    console.warn('Firestore public exam fetch failed:', error);
    return null;
  }
}

export async function submitPublicRegistrationToFirestore(student: {
  id: string;
  name: string;
  phone: string;
  targetClass: string;
  collegeName: string;
  rollNo?: string;
  examId?: string;
  examTitle?: string;
}): Promise<void> {
  if (!student.examId) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseSubmitRegistration(student);
    return;
  }
  const regId = sanitizeFirestoreId(`reg-${student.phone || Date.now()}-${student.examId}`, 'reg');
  const examId = sanitizeFirestoreId(student.examId, 'exam');
  const path = `public_registrations/${regId}`;
  try {
    // Only submit to Firestore if parent exam exists in Firestore
    const examExists = await getDoc(doc(db, 'exams', examId)).catch(() => null);
    if (!examExists || !examExists.exists()) return;

    const payload: Record<string, any> = {
      id: regId,
      name: clampString(student.name, 120) || 'Student',
      phone: clampString(student.phone.replace(/\D/g, '') || student.phone, 20) || '0000000000',
      targetClass: clampString(student.targetClass, 60) || '11th',
      collegeName: clampString(student.collegeName, 200) || 'Open Candidate',
      examId,
      submittedAt: serverTimestamp()
    };
    if (student.rollNo) payload.rollNo = clampString(student.rollNo, 60);
    if (student.examTitle) payload.examTitle = clampString(student.examTitle, 200);

    await setDoc(doc(db, 'public_registrations', regId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function submitAttemptToFirestore(attempt: ExamAttempt): Promise<void> {
  if (!attempt.examId) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseSubmitAttempt(attempt);
    return;
  }
  const attemptId = sanitizeFirestoreId(attempt.id, 'att');
  const examId = sanitizeFirestoreId(attempt.examId, 'exam');
  const path = `exam_attempts/${attemptId}`;
  try {
    const examExists = await getDoc(doc(db, 'exams', examId)).catch(() => null);
    if (!examExists || !examExists.exists()) return;

    const payload: Record<string, any> = {
      id: attemptId,
      examId,
      examTitle: clampString(attempt.examTitle, 200) || 'CBT Examination',
      studentName: clampString(attempt.studentName, 120) || 'Candidate',
      totalScore: Number(attempt.totalScore) || 0,
      maxScore: Math.max(0, Number(attempt.maxScore) || 0),
      correctCount: Math.max(0, Math.min(500, Math.floor(Number(attempt.correctCount) || 0))),
      incorrectCount: Math.max(0, Math.min(500, Math.floor(Number(attempt.incorrectCount) || 0))),
      unattemptedCount: Math.max(0, Math.min(500, Math.floor(Number(attempt.unattemptedCount) || 0))),
      status: attempt.status === 'Submitted' ? 'Submitted' : 'Evaluated',
      submittedAt: serverTimestamp()
    };
    if (attempt.examCode) payload.examCode = clampString(attempt.examCode, 80);
    if (attempt.studentId) payload.studentId = clampString(attempt.studentId, 128);
    if (attempt.studentRollNo) payload.studentRollNo = clampString(attempt.studentRollNo, 60);
    if (attempt.studentPhone) payload.studentPhone = clampString(attempt.studentPhone, 20);
    if (attempt.studentCollege) payload.studentCollege = clampString(attempt.studentCollege, 200);
    if (attempt.percentage !== undefined) payload.percentage = Number(attempt.percentage) || 0;
    if (attempt.accuracy !== undefined) payload.accuracy = Number(attempt.accuracy) || 0;
    if (attempt.timeTakenMinutes !== undefined) {
      payload.timeTakenMinutes = Math.max(0, Math.min(1000, Math.floor(Number(attempt.timeTakenMinutes) || 0)));
    }

    await setDoc(doc(db, 'exam_attempts', attemptId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export type PortalCatalogId =
  | 'courses'
  | 'test_series'
  | 'batches'
  | 'study_materials'
  | 'notifications'
  | 'teachers_public'
  | 'portal_lock';

export type AdminWorkspaceId =
  | 'students'
  | 'teachers_private'
  | 'attendance'
  | 'payments'
  | 'question_bank'
  | 'admin_security';

function stripUndefinedDeep(value: unknown, depth = 0): any {
  if (depth > 8 || value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .map(item => stripUndefinedDeep(item, depth + 1))
      .filter(item => item !== undefined);
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    const cleaned = stripUndefinedDeep(v, depth + 1);
    if (cleaned !== undefined) {
      out[k] = cleaned;
    }
  }
  return out;
}

async function fitOptionalImageField(raw: string | undefined, maxChars = 420000): Promise<string> {
  if (!raw) return '';
  if (!raw.startsWith('data:image/')) return clampString(raw, maxChars);
  if (raw.length <= maxChars) return raw;
  const fitted = await fitDataUrlForFirestore(raw, maxChars);
  return fitted || '';
}

export async function syncPortalSettingsToFirestore(settings: InstituteSettings): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    const { adminPassword: _stripPwd, ...publicSettings } = settings;
    await supabaseSyncPortalConfig('portal_settings', publicSettings);
    return;
  }
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return;
  const uid = auth.currentUser.uid;
  const path = 'portal_settings/main';

  try {
    const [logoUrl, heroImageUrl, faviconUrl, upiQrCodeUrl] = await Promise.all([
      fitOptionalImageField(settings.logoUrl, 420000),
      fitOptionalImageField(settings.heroImageUrl, 420000),
      fitOptionalImageField(settings.faviconUrl, 420000),
      fitOptionalImageField(settings.upiQrCodeUrl, 420000)
    ]);

    const mutableFields: Record<string, any> = {
      instituteName: clampString(settings.instituteName, 160) || 'Gyansai Maths IIT Center',
      tagline: clampString(settings.tagline, 240),
      storageTag: clampString(settings.storageTag, 80),
      directorName: clampString(settings.directorName, 120),
      directorDesignation: clampString(settings.directorDesignation, 160),
      email: clampString(settings.email, 160),
      phone: clampString(settings.phone, 40),
      whatsapp: clampString(settings.whatsapp, 40),
      address: clampString(settings.address, 500),
      city: clampString(settings.city, 80),
      state: clampString(settings.state, 80),
      pinCode: clampString(settings.pinCode, 20),
      website: clampString(settings.website, 300),
      academicYear: clampString(settings.academicYear, 40),
      defaultNegativeMarking: Number.isFinite(Number(settings.defaultNegativeMarking))
        ? Number(settings.defaultNegativeMarking)
        : -1,
      defaultPositiveMarking: Number.isFinite(Number(settings.defaultPositiveMarking))
        ? Number(settings.defaultPositiveMarking)
        : 4,
      defaultExamDurationMinutes: safeInt(settings.defaultExamDurationMinutes, 60, 1, 600),
      allowResultReviewImmediately: Boolean(settings.allowResultReviewImmediately),
      watermarkRollNumber: Boolean(settings.watermarkRollNumber),
      enforceFullScreenInExam: Boolean(settings.enforceFullScreenInExam),
      logoUrl,
      logoSizeW: clampString(settings.logoSizeW, 20),
      logoSizeH: clampString(settings.logoSizeH, 20),
      heroImageUrl,
      heroTitle: clampString(settings.heroTitle, 240),
      heroSubtitle: clampString(settings.heroSubtitle, 600),
      primaryCTA: clampString(settings.primaryCTA, 80),
      secondaryCTA: clampString(settings.secondaryCTA, 80),
      faviconUrl,
      primaryColor: clampString(settings.primaryColor, 32) || '#002FA7',
      upiId: clampString(settings.upiId, 120),
      bankName: clampString(settings.bankName, 160),
      accountNo: clampString(settings.accountNo, 60),
      ifsc: clampString(settings.ifsc, 40),
      upiQrCodeUrl,
      youtube: clampString(settings.youtube, 300),
      instagram: clampString(settings.instagram, 300),
      twitter: clampString(settings.twitter, 300),
      facebook: clampString(settings.facebook, 300),
      metaTitle: clampString(settings.metaTitle, 200),
      metaDescription: clampString(settings.metaDescription, 500),
      googleAnalyticsId: clampString(settings.googleAnalyticsId, 60),
      updatedAt: serverTimestamp()
    };

    const ref = doc(db, 'portal_settings', 'main');
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData?.createdByUid === uid) {
        await updateDoc(ref, mutableFields);
      } else {
        await deleteDoc(ref).catch(() => {});
        await setDoc(ref, {
          id: 'main',
          ...mutableFields,
          createdByUid: uid,
          createdAt: serverTimestamp()
        });
      }
    } else {
      await setDoc(ref, {
        id: 'main',
        ...mutableFields,
        createdByUid: uid,
        createdAt: serverTimestamp()
      });
    }

    // Store adminPassword strictly in admin-only workspace (never in public settings)
    if (settings.adminPassword) {
      await syncAdminWorkspaceToFirestore('admin_security', {
        securityConfig: { adminPassword: clampString(settings.adminPassword, 120) }
      }).catch(() => {});
    }
  } catch (error) {
    if (isFormattedFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncPortalCatalogToFirestore(
  catalogId: PortalCatalogId,
  rawItems: any[]
): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseSyncPortalConfig(catalogId, Array.isArray(rawItems) ? rawItems.slice(0, 100) : []);
    return;
  }
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return;
  const uid = auth.currentUser.uid;
  const path = `portal_catalog/${catalogId}`;

  try {
    let items = Array.isArray(rawItems) ? rawItems.slice(0, 100) : [];

    // Strip private PII from public faculty catalog and compress any oversized course thumbnails
    if (catalogId === 'teachers_public') {
      items = items.map((t: Teacher) => ({
        id: t.id,
        name: t.name,
        designation: t.designation || '',
        subject: t.subject || '',
        assignedBatchIds: Array.isArray(t.assignedBatchIds) ? t.assignedBatchIds : [],
        qualification: t.qualification || '',
        status: t.status || 'Active'
      }));
    } else if (catalogId === 'courses') {
      items = await Promise.all(
        items.map(async (c: Course) => {
          const thumb = await fitOptionalImageField(c.thumbnailUrl, 120000);
          return {
            ...c,
            ...(thumb ? { thumbnailUrl: thumb } : {})
          };
        })
      );
    }

    const cleanItems = stripUndefinedDeep(items) as Record<string, any>[];
    const ref = doc(db, 'portal_catalog', catalogId);
    const existingSnap = await getDoc(ref).catch(() => null);

    if (existingSnap && existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData?.createdByUid === uid) {
        await updateDoc(ref, {
          isPublic: true,
          items: cleanItems,
          updatedAt: serverTimestamp()
        });
      } else {
        await deleteDoc(ref).catch(() => {});
        await setDoc(ref, {
          id: catalogId,
          isPublic: true,
          items: cleanItems,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    } else {
      await setDoc(ref, {
        id: catalogId,
        isPublic: true,
        items: cleanItems,
        createdByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (error) {
    if (isFormattedFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAdminWorkspaceToFirestore(
  docId: AdminWorkspaceId,
  payload: { items?: any[]; securityConfig?: Record<string, any> }
): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) return;
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return;
  const uid = auth.currentUser.uid;
  const path = `admin_workspace/${docId}`;

  try {
    const mutable: Record<string, any> = {
      updatedAt: serverTimestamp()
    };
    if (payload.items !== undefined) {
      const bounded = Array.isArray(payload.items) ? payload.items.slice(0, 200) : [];
      // For question_bank, avoid blowing past 1MB doc limit by trimming inline base64 images > 40KB
      // (full exam question images are already stored individually under exams/{examId}/questions/{qId})
      const processed =
        docId === 'question_bank'
          ? bounded.map((q: Question) => {
              const copy: any = { ...q };
              if (typeof copy.questionImageUrl === 'string' && copy.questionImageUrl.startsWith('data:') && copy.questionImageUrl.length > 35000) {
                delete copy.questionImageUrl;
              }
              if (typeof copy.imageUrl === 'string' && copy.imageUrl.startsWith('data:') && copy.imageUrl.length > 35000) {
                delete copy.imageUrl;
              }
              return copy;
            })
          : bounded;
      mutable.items = stripUndefinedDeep(processed) || [];
    }
    if (payload.securityConfig !== undefined) {
      mutable.securityConfig = stripUndefinedDeep(payload.securityConfig) || {};
    }

    const ref = doc(db, 'admin_workspace', docId);
    const existingSnap = await getDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (
        payload.securityConfig !== undefined &&
        existingData?.securityConfig &&
        typeof existingData.securityConfig === 'object'
      ) {
        mutable.securityConfig = {
          ...existingData.securityConfig,
          ...(stripUndefinedDeep(payload.securityConfig) || {})
        };
      }
      if (existingData?.createdByUid === uid) {
        await updateDoc(ref, mutable);
      } else {
        await deleteDoc(ref).catch(() => {});
        await setDoc(ref, {
          id: docId,
          ...mutable,
          createdByUid: uid,
          createdAt: serverTimestamp()
        });
      }
    } else {
      await setDoc(ref, {
        id: docId,
        ...mutable,
        createdByUid: uid,
        createdAt: serverTimestamp()
      });
    }
  } catch (error) {
    if (isFormattedFirestoreError(error)) throw error;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAttemptFromFirestore(attemptId: string): Promise<void> {
  if (!isVerifiedAdminSignedIn()) return;
  if (await isSupabaseCloudEnabled()) {
    await supabaseDeleteAttempt(attemptId);
    return;
  }
  if (!isFirebaseGoogleAdminSignedIn()) return;
  const safeId = sanitizeFirestoreId(attemptId, 'att');
  const path = `exam_attempts/${safeId}`;
  try {
    await deleteDoc(doc(db, 'exam_attempts', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface PublicPortalSnapshotHandlers {
  onSettings: (settingsPatch: Partial<InstituteSettings>) => void;
  onCatalog: (catalogId: PortalCatalogId, items: any[]) => void;
  onPublicExamsChange?: (exams: Exam[]) => void;
}

/**
 * Subscribes in real time to public portal settings, public catalog collections
 * (courses, test series, batches, study materials, notifications, public faculty),
 * and public exams so any Admin edit reflects immediately across all browsers & devices.
 */
export function subscribePublicPortalChanges(handlers: PublicPortalSnapshotHandlers): () => void {
  const unsubs: Array<() => void> = [];

  try {
    unsubs.push(
      onSnapshot(
        realtimeDoc(realtimeDb, 'portal_settings', 'main'),
        snap => {
          if (!snap.exists()) return;
          const data = snap.data();
          const {
            id: _id,
            createdByUid: _uid,
            createdAt: _cAt,
            updatedAt: _uAt,
            ...settingsPatch
          } = data as Record<string, any>;
          handlers.onSettings(settingsPatch as Partial<InstituteSettings>);
        },
        err => {
          console.warn('portal_settings live listener warning:', err?.message || err);
        }
      )
    );
  } catch {
    // ignore listener setup errors
  }

  try {
    const catalogQuery = realtimeQuery(
      realtimeCollection(realtimeDb, 'portal_catalog'),
      realtimeWhere('isPublic', '==', true)
    );
    unsubs.push(
      onSnapshot(
        catalogQuery,
        snap => {
          snap.docs.forEach(d => {
            const data = d.data();
            const id = (data?.id || d.id) as PortalCatalogId;
            if (Array.isArray(data?.items)) {
              handlers.onCatalog(id, data.items);
            }
          });
        },
        err => {
          console.warn('portal_catalog live listener warning:', err?.message || err);
        }
      )
    );
  } catch {
    // ignore listener setup errors
  }

  if (handlers.onPublicExamsChange) {
    try {
      const publicExamsQuery = realtimeQuery(
        realtimeCollection(realtimeDb, 'exams'),
        realtimeWhere('isPublic', '==', true)
      );
      unsubs.push(
        onSnapshot(
          publicExamsQuery,
          snap => {
            const mapped = snap.docs.map(d => docToExam(d.data(), []));
            handlers.onPublicExamsChange?.(mapped);
          },
          err => {
            console.warn('public exams live listener warning:', err?.message || err);
          }
        )
      );
    } catch {
      // ignore listener setup errors
    }
  }

  return () => {
    unsubs.forEach(fn => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
  };
}

export async function fetchAdminCloudState(): Promise<{
  folders: ExamFolder[];
  exams: Exam[];
  questions: Question[];
  registrations: User[];
  attempts: ExamAttempt[];
  settings?: Partial<InstituteSettings>;
  catalog: Partial<Record<PortalCatalogId, any[]>>;
  workspace: Partial<Record<AdminWorkspaceId, { items?: any[]; securityConfig?: Record<string, any> }>>;
} | null> {
  if (!isVerifiedAdminSignedIn()) return null;

  if (await isSupabaseCloudEnabled()) {
    return await supabaseFetchAdminState();
  }
  if (!isFirebaseGoogleAdminSignedIn()) return null;

  try {
    const [
      foldersSnap,
      examsSnap,
      regsSnap,
      attemptsSnap,
      settingsSnap,
      catalogSnap,
      workspaceSnap
    ] = await Promise.all([
      getDocs(collection(db, 'folders')),
      getDocs(collection(db, 'exams')),
      getDocs(collection(db, 'public_registrations')),
      getDocs(collection(db, 'exam_attempts')),
      getDoc(doc(db, 'portal_settings', 'main')).catch(() => null),
      getDocs(collection(db, 'portal_catalog')).catch(() => null),
      getDocs(collection(db, 'admin_workspace')).catch(() => null)
    ]);

    const folders: ExamFolder[] = foldersSnap.docs.map(d => {
      const data = d.data();
      return {
        id: data.id,
        name: data.name,
        description: data.description || '',
        category: data.category || data.targetClass || 'JEE Main',
        targetClass: data.targetClass || '11th',
        color: data.color || 'blue',
        examCount: Number(data.examCount) || 0,
        createdAt: toIsoDateString(data.createdAt)
      };
    });

    const allQuestions: Question[] = [];
    const exams: Exam[] = [];
    for (const exDoc of examsSnap.docs) {
      const qsSnap = await getDocs(collection(db, 'exams', exDoc.id, 'questions'));
      const qs = qsSnap.docs
        .map(d => ({ order: Number(d.data().orderIndex ?? 0), q: docToQuestion(d.data()) }))
        .sort((a, b) => a.order - b.order)
        .map(item => item.q);
      qs.forEach(q => allQuestions.push(q));
      exams.push(docToExam(exDoc.data(), qs));
    }

    const registrations: User[] = regsSnap.docs.map(d => {
      const data = d.data();
      const joinedDate = toIsoDateString(data.submittedAt);
      return {
        id: data.id,
        name: data.name,
        username: `g_${(data.phone || '').replace(/\D/g, '')}`,
        password: '',
        email: `${(data.phone || 'student').replace(/\D/g, '')}@quickjoin.gyansai.in`,
        phone: data.phone,
        role: 'student',
        rollNo: data.rollNo || 'GMI-ONLINE',
        targetExam: `${data.targetClass || '11th'} IIT-JEE / CET`,
        collegeName: data.collegeName || 'Open Candidate',
        batchName: 'Quick Join Candidate',
        assignedExamId: data.examId,
        assignedExamTitle: data.examTitle,
        joinedDate
      };
    });

    const attempts: ExamAttempt[] = attemptsSnap.docs.map(d => {
      const data = d.data();
      const submittedAt = toIsoTimestampString(data.submittedAt);
      return {
        id: data.id,
        examId: data.examId,
        examTitle: data.examTitle,
        examCode: data.examCode,
        studentId: data.studentId || data.id,
        studentName: data.studentName,
        studentRollNo: data.studentRollNo || 'GMI-ONLINE',
        studentEmail:
          data.studentEmail ||
          (data.studentPhone ? `${String(data.studentPhone).replace(/\D/g, '')}@quickjoin.gyansai.in` : 'candidate@gyansai.in'),
        studentPhone: data.studentPhone || '',
        studentCollege: data.studentCollege || 'Open Candidate',
        isQuickJoin: true,
        answers: {},
        totalScore: Number(data.totalScore) || 0,
        maxScore: Number(data.maxScore) || 100,
        percentage: Number(data.percentage) || 0,
        accuracy: Number(data.accuracy) || 0,
        correctCount: Number(data.correctCount) || 0,
        incorrectCount: Number(data.incorrectCount) || 0,
        unattemptedCount: Number(data.unattemptedCount) || 0,
        rank: 1,
        totalParticipants: 1,
        startedAt: submittedAt,
        submittedAt,
        timeTakenMinutes: Number(data.timeTakenMinutes) || 1,
        status: 'Evaluated'
      };
    });

    let settings: Partial<InstituteSettings> | undefined;
    if (settingsSnap && settingsSnap.exists()) {
      const { id: _id, createdByUid: _uid, createdAt: _cAt, updatedAt: _uAt, ...rest } = settingsSnap.data() as Record<string, any>;
      settings = rest as Partial<InstituteSettings>;
    }

    const catalog: Partial<Record<PortalCatalogId, any[]>> = {};
    if (catalogSnap) {
      catalogSnap.docs.forEach(d => {
        const data = d.data();
        const key = (data?.id || d.id) as PortalCatalogId;
        if (Array.isArray(data?.items)) {
          catalog[key] = data.items;
        }
      });
    }

    const workspace: Partial<Record<AdminWorkspaceId, { items?: any[]; securityConfig?: Record<string, any> }>> = {};
    if (workspaceSnap) {
      workspaceSnap.docs.forEach(d => {
        const data = d.data();
        const key = (data?.id || d.id) as AdminWorkspaceId;
        workspace[key] = {
          ...(Array.isArray(data?.items) ? { items: data.items } : {}),
          ...(data?.securityConfig && typeof data.securityConfig === 'object'
            ? { securityConfig: data.securityConfig }
            : {})
        };
      });
    }

    if (workspace.admin_security?.securityConfig?.adminPassword) {
      settings = {
        ...(settings || {}),
        adminPassword: String(workspace.admin_security.securityConfig.adminPassword)
      };
    }

    return {
      folders,
      exams,
      questions: allQuestions,
      registrations,
      attempts,
      settings,
      catalog,
      workspace
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin-cloud-sync');
  }
}

export interface FirestoreStoragePlanConfig {
  quotaGb: number;
  appliedUsedGb: number;
  vaultLabel: string;
  updatedAt: number;
}

export async function syncStorageConfigToFirestore(
  config: FirestoreStoragePlanConfig
): Promise<boolean> {
  if (!isVerifiedAdminSignedIn()) return false;
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return false;
  try {
    const quotaGb = Math.max(1, Math.min(102400, Math.round(Number(config.quotaGb) || 1024)));
    const rawApplied = Number(config.appliedUsedGb);
    const appliedUsedGb = Number.isFinite(rawApplied)
      ? Math.max(0, Math.min(quotaGb, Math.round(rawApplied * 100) / 100))
      : 0;
    const vaultLabel = clampString(config.vaultLabel, 60);
    const updatedAt = Number.isFinite(config.updatedAt) ? config.updatedAt : Date.now();
    await syncAdminWorkspaceToFirestore('admin_security', {
      securityConfig: {
        storageConfig: {
          quotaGb,
          appliedUsedGb,
          vaultLabel,
          updatedAt
        }
      }
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchStorageConfigFromFirestore(): Promise<FirestoreStoragePlanConfig | null> {
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(db, 'admin_workspace', 'admin_security'));
    if (!snap.exists()) return null;
    const sc = snap.data()?.securityConfig?.storageConfig;
    if (!sc || typeof sc !== 'object') return null;
    const q = Number(sc.quotaGb);
    if (!Number.isFinite(q) || q < 1 || q > 102400) return null;
    const quotaGb = Math.round(q);
    const au = Number(sc.appliedUsedGb);
    const appliedUsedGb = Number.isFinite(au) && au >= 0 ? Math.min(quotaGb, Math.round(au * 100) / 100) : 0;
    const vaultLabel = typeof sc.vaultLabel === 'string' ? sc.vaultLabel.slice(0, 60) : '';
    const updatedAt = Number.isFinite(Number(sc.updatedAt)) ? Number(sc.updatedAt) : 0;
    return { quotaGb, appliedUsedGb, vaultLabel, updatedAt };
  } catch {
    return null;
  }
}

export interface FirestorePortalLockRecord {
  locked: boolean;
  lockRevision: number;
  title: string;
  message: string;
  supportContact: string;
  storageUsedLabel: string;
  updatedAt: number;
}

function parsePortalLockDocData(data: Record<string, any> | undefined): FirestorePortalLockRecord | null {
  if (!data) return null;
  const first = Array.isArray(data?.items) ? data.items[0] : null;
  if (!first || typeof first !== 'object') return null;
  const rev = Number(first.lockRevision);
  if (!Number.isFinite(rev) || rev < 7) return null;
  return {
    locked: Boolean(first.locked),
    lockRevision: rev,
    title: typeof first.title === 'string' ? first.title.slice(0, 160) : '',
    message: typeof first.message === 'string' ? first.message.slice(0, 600) : '',
    supportContact: typeof first.supportContact === 'string' ? first.supportContact.slice(0, 200) : '',
    storageUsedLabel: typeof first.storageUsedLabel === 'string' ? first.storageUsedLabel.slice(0, 80) : '',
    updatedAt: Number.isFinite(Number(first.updatedAt)) ? Number(first.updatedAt) : 0
  };
}

export async function syncPortalLockToFirestore(
  state: FirestorePortalLockRecord,
  unlockKeyHash?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) {
    return {
      ok: false,
      error: `Sign in with Google (${ADMIN_EMAIL}) first so Website Lock syncs to all mobile and desktop devices.`
    };
  }
  const uid = auth.currentUser.uid;
  try {
    const publicItem = {
      locked: Boolean(state.locked),
      lockRevision: Math.max(7, Math.round(Number(state.lockRevision) || 7)),
      title: clampString(state.title, 160),
      message: clampString(state.message, 600),
      supportContact: clampString(state.supportContact, 200),
      storageUsedLabel: clampString(state.storageUsedLabel, 80),
      updatedAt: Number.isFinite(state.updatedAt) ? state.updatedAt : Date.now()
    };

    const ref = realtimeDoc(realtimeDb, 'portal_catalog', 'portal_lock');
    const existingSnap = await realtimeGetDoc(ref).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData?.createdByUid === uid) {
        await realtimeUpdateDoc(ref, {
          isPublic: true,
          items: [publicItem],
          updatedAt: realtimeServerTimestamp()
        });
      } else {
        await realtimeDeleteDoc(ref).catch(() => {});
        await realtimeSetDoc(ref, {
          id: 'portal_lock',
          isPublic: true,
          items: [publicItem],
          createdByUid: uid,
          createdAt: realtimeServerTimestamp(),
          updatedAt: realtimeServerTimestamp()
        });
      }
    } else {
      await realtimeSetDoc(ref, {
        id: 'portal_lock',
        isPublic: true,
        items: [publicItem],
        createdByUid: uid,
        createdAt: realtimeServerTimestamp(),
        updatedAt: realtimeServerTimestamp()
      });
    }

    // Store salted unlock key hash strictly in admin-only workspace (never in public portal_catalog)
    if (unlockKeyHash && unlockKeyHash.startsWith('sha256$')) {
      const secRef = realtimeDoc(realtimeDb, 'admin_workspace', 'admin_security');
      const secSnap = await realtimeGetDoc(secRef).catch(() => null);
      const prevSec = secSnap && secSnap.exists() ? secSnap.data() : null;
      const mergedSecConfig = {
        ...(prevSec?.securityConfig && typeof prevSec.securityConfig === 'object' ? prevSec.securityConfig : {}),
        portalLockKeyHash: clampString(unlockKeyHash, 200),
        portalLockKeyUpdatedAt: Date.now()
      };
      if (prevSec && prevSec.createdByUid === uid) {
        await realtimeUpdateDoc(secRef, {
          securityConfig: mergedSecConfig,
          updatedAt: realtimeServerTimestamp()
        }).catch(() => {});
      } else {
        if (prevSec && prevSec.createdByUid !== uid) {
          await realtimeDeleteDoc(secRef).catch(() => {});
        }
        await realtimeSetDoc(secRef, {
          id: 'admin_security',
          securityConfig: mergedSecConfig,
          createdByUid: uid,
          createdAt: realtimeServerTimestamp(),
          updatedAt: realtimeServerTimestamp()
        }).catch(() => {});
      }
    }

    return { ok: true };
  } catch (error) {
    const info = classifyFirestoreSyncError(error);
    return { ok: false, error: info.userMessage || info.rawMessage || 'Could not sync website lock to cloud.' };
  }
}

export async function fetchPortalLockFromFirestore(): Promise<FirestorePortalLockRecord | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  try {
    // Query public portal_catalog list so non-existent portal_lock never triggers permission-denied on mobile
    const q = realtimeQuery(
      realtimeCollection(realtimeDb, 'portal_catalog'),
      realtimeWhere('isPublic', '==', true)
    );
    const snap = await realtimeGetDocs(q);
    const lockDoc = snap.docs.find(d => d.id === 'portal_lock' || d.data()?.id === 'portal_lock');
    if (!lockDoc) return null;
    return parsePortalLockDocData(lockDoc.data());
  } catch {
    return null;
  }
}

export function subscribePortalLockFromFirestore(
  onUpdate: (record: FirestorePortalLockRecord) => void
): () => void {
  try {
    const q = realtimeQuery(
      realtimeCollection(realtimeDb, 'portal_catalog'),
      realtimeWhere('isPublic', '==', true)
    );
    return onSnapshot(
      q,
      snap => {
        const lockDoc = snap.docs.find(d => d.id === 'portal_lock' || d.data()?.id === 'portal_lock');
        if (!lockDoc) return;
        const parsed = parsePortalLockDocData(lockDoc.data());
        if (parsed) {
          onUpdate(parsed);
        }
      },
      () => {
        // Silently ignore transient listener hiccups; focus/visibility sync handles recovery
      }
    );
  } catch {
    return () => {};
  }
}

export async function fetchPortalLockKeyHashFromFirestore(): Promise<string | null> {
  if (!isFirebaseGoogleAdminSignedIn() || !auth.currentUser) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const snap = await realtimeGetDoc(realtimeDoc(realtimeDb, 'admin_workspace', 'admin_security'));
    if (!snap.exists()) return null;
    const hash = snap.data()?.securityConfig?.portalLockKeyHash;
    return typeof hash === 'string' && hash.startsWith('sha256$') ? hash : null;
  } catch {
    return null;
  }
}


