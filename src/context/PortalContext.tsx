import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  User,
  Batch,
  Teacher,
  Question,
  ExamFolder,
  Exam,
  ExamAttempt,
  AttendanceRecord,
  StudyMaterial,
  NotificationItem,
  Course,
  TestSeries,
  PaymentTransaction,
  InstituteSettings
} from '../types';
import {
  INITIAL_INSTITUTE_SETTINGS,
  INITIAL_USERS,
  INITIAL_BATCHES,
  INITIAL_TEACHERS,
  INITIAL_QUESTIONS,
  INITIAL_EXAM_FOLDERS,
  INITIAL_EXAMS,
  INITIAL_ATTEMPTS,
  INITIAL_ATTENDANCE,
  INITIAL_STUDY_MATERIAL,
  INITIAL_NOTIFICATIONS,
  INITIAL_COURSES,
  INITIAL_TEST_SERIES,
  INITIAL_PAYMENTS
} from '../data/initialData';
import { decodeExamFromUrl, resolveExamQuestions } from '../utils/examShare';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleProvider, ADMIN_EMAIL } from '../firebase';
import {
  syncFolderToFirestore,
  deleteFolderFromFirestore,
  syncExamAndQuestionsToFirestore,
  deleteExamFromFirestore,
  fetchExamWithQuestionsFromFirestore,
  fetchAllPublicExamsFromFirestore,
  submitPublicRegistrationToFirestore,
  submitAttemptToFirestore,
  deleteAttemptFromFirestore,
  syncPortalSettingsToFirestore,
  syncPortalCatalogToFirestore,
  fetchAdminCloudState,
  isVerifiedAdminSignedIn,
  classifyFirestoreSyncError,
  sanitizeFirestoreId,
  type ExamSyncResult
} from '../utils/firestoreSync';
import {
  isSupabaseCloudEnabled,
  supabaseCheckSessionStatus,
  supabaseAdminPasswordLogin,
  supabaseClaimAdminPasscode,
  supabaseExchangeGoogleSession,
  supabaseMintDeviceLink,
  supabaseRedeemDeviceLink,
  supabaseUpdateAdminPasscode,
  supabaseRevokeAllDevices,
  supabaseAdminLogout,
  supabaseFetchPublicPortalConfig
} from '../utils/supabaseApi';
import {
  getQuestionImageSrc,
  normalizeQuestionImageUrl,
  resolveQuestionType,
  isPlaceholderQuestionText,
  isLocalBackendApiAvailable
} from '../utils/imageCompress';
import { loadFromIndexedDb, saveToIndexedDb, clearIndexedDb } from '../utils/localDb';
import { getAutoFolderMeta, isSystemOrLegacyFolderId } from '../utils/examFolders';
import { sortQuestionsBySequenceIfNumbered } from '../utils/questionDate';

function stripControlChars(val: unknown): string {
  if (val === undefined || val === null) return '';
  return String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function sanitizeQuestionRecord(q: Question): Question {
  const cleanOpt = (opt: any) =>
    opt && typeof opt === 'object'
      ? {
          ...opt,
          ...(typeof opt.id === 'string' ? { id: stripControlChars(opt.id) } : {}),
          ...(typeof opt.label === 'string' ? { label: stripControlChars(opt.label) } : {}),
          ...(typeof opt.text === 'string' ? { text: stripControlChars(opt.text) } : {})
        }
      : opt;

  return {
    ...q,
    ...(typeof q.code === 'string' ? { code: stripControlChars(q.code) } : {}),
    ...(typeof q.subject === 'string' ? { subject: stripControlChars(q.subject) } : {}),
    ...(typeof q.chapter === 'string' ? { chapter: stripControlChars(q.chapter) } : {}),
    ...(typeof q.topic === 'string' ? { topic: stripControlChars(q.topic) } : {}),
    ...(typeof q.questionText === 'string' ? { questionText: stripControlChars(q.questionText) } : {}),
    ...(typeof q.formulaNote === 'string' ? { formulaNote: stripControlChars(q.formulaNote) } : {}),
    ...(typeof q.explanation === 'string' ? { explanation: stripControlChars(q.explanation) } : {}),
    ...(typeof q.correctAnswer === 'string' ? { correctAnswer: stripControlChars(q.correctAnswer) } : {}),
    ...(typeof q.folderName === 'string' ? { folderName: stripControlChars(q.folderName) } : {}),
    ...(typeof q.tag === 'string' ? { tag: stripControlChars(q.tag) } : {}),
    ...(typeof q.difficulty === 'string' ? { difficulty: stripControlChars(q.difficulty) } : {}),
    ...(typeof q.targetClass === 'string' ? { targetClass: stripControlChars(q.targetClass) } : {}),
    ...(Array.isArray(q.options) ? { options: q.options.map(cleanOpt) } : {})
  } as Question;
}

function mergeQuestionRecord(incoming: Question, existing?: Question): Question {
  const incomingImg =
    normalizeQuestionImageUrl(incoming.questionImageUrl) ||
    normalizeQuestionImageUrl(incoming.imageUrl);
  const existingImg =
    normalizeQuestionImageUrl(existing?.questionImageUrl) ||
    normalizeQuestionImageUrl(existing?.imageUrl);
  const mergedPath =
    normalizeQuestionImageUrl(incoming.questionImagePath) ||
    normalizeQuestionImageUrl(existing?.questionImagePath) ||
    (incomingImg && !incomingImg.startsWith('data:') ? incomingImg : '') ||
    (existingImg && !existingImg.startsWith('data:') ? existingImg : '') ||
    undefined;
  // Prefer permanent https:// CDN image URLs (tiny & fast everywhere), then inline DataURLs, then any path
  const mergedImg =
    (incomingImg && incomingImg.startsWith('https://'))
      ? incomingImg
      : (existingImg && existingImg.startsWith('https://'))
      ? existingImg
      : (incomingImg && incomingImg.startsWith('data:'))
      ? incomingImg
      : (existingImg && existingImg.startsWith('data:'))
      ? existingImg
      : (incomingImg || existingImg || mergedPath || undefined);

  const candidate: Question = {
    ...(existing || {}),
    ...incoming,
    questionImageUrl: mergedImg,
    imageUrl: mergedImg,
    questionImagePath: mergedPath
  };
  const resolvedType = resolveQuestionType(candidate);
  const rawText = (incoming.questionText !== undefined ? incoming.questionText : existing?.questionText) || '';
  const cleanedText = resolvedType === 'image' && isPlaceholderQuestionText(rawText) ? '' : rawText;

  return sanitizeQuestionRecord({
    ...candidate,
    chapter: incoming.chapter || existing?.chapter || incoming.topic || existing?.topic,
    marks: incoming.marks ?? incoming.marksPositive ?? existing?.marks ?? existing?.marksPositive ?? 4,
    negativeMarks: incoming.negativeMarks ?? incoming.marksNegative ?? existing?.negativeMarks ?? existing?.marksNegative ?? -1,
    questionType: resolvedType,
    questionText: cleanedText
  });
}

function mergeQuestionArrays(primary?: Question[], secondary?: Question[]): Question[] | undefined {
  const listA = Array.isArray(primary) ? primary : [];
  const listB = Array.isArray(secondary) ? secondary : [];
  if (listA.length === 0 && listB.length === 0) return undefined;
  const base = listA.length > 0 ? listA : listB;
  const altMap = new Map<string, Question>();
  (listA.length > 0 ? listB : listA).forEach(q => {
    if (q?.id) altMap.set(q.id, q);
    if (q?.code) altMap.set(q.code, q);
  });
  return base.map(q => mergeQuestionRecord(q, altMap.get(q.id) || altMap.get(q.code)));
}

export type PortalMode = 'landing' | 'login' | 'admin' | 'student' | 'public_exam' | 'taking_exam';

interface ToastInfo {
  id: string;
  message: string;
  type: 'success' | 'info' | 'error';
}

interface PortalContextType {
  currentUser: User;
  setCurrentUser: (user: User) => void;
  portalMode: PortalMode;
  setPortalMode: (mode: PortalMode) => void;
  isAdminAuthenticated: boolean;
  firebaseAdminEmail: string | null;
  isCloudSyncing: boolean;
  cloudSessionMeta: {
    passwordConfigured: boolean;
    needsPasswordClaim: boolean;
    tableReady: boolean;
    authMethod?: 'google' | 'session';
  };
  adminLoginModalOpen: boolean;
  setAdminLoginModalOpen: (open: boolean) => void;
  loginAdmin: (
    password: string,
    emailOrUsername?: string
  ) => Promise<{ success: boolean; error?: string; cloudConnected?: boolean; needsSetup?: boolean }>;
  signInAdminWithGoogle: () => Promise<{ success: boolean; error?: string; popupUnavailable?: boolean }>;
  generateDeviceSyncLink: (ttlHours?: number) => Promise<{ success: boolean; url?: string; expiresAt?: string; error?: string }>;
  claimCloudPasscode: (password: string) => Promise<{ success: boolean; error?: string }>;
  revokeOtherDevices: () => Promise<{ success: boolean; error?: string }>;
  unlinkThisDevice: () => void;
  syncAllExamsToCloud: () => Promise<void>;
  syncSingleExamToCloud: (examObj: Exam, options?: { notifySuccess?: boolean }) => Promise<ExamSyncResult | null>;
  logoutAdmin: () => void;
  requestAdminAccess: () => void;

  activeAdminTab: string;
  setActiveAdminTab: (tab: string) => void;
  activeStudentTab: string;
  setActiveStudentTab: (tab: string) => void;

  activeExamIdForCBT: string | null;
  setActiveExamIdForCBT: (examId: string | null) => void;
  activeExamIdForShare: string | null;
  setActiveExamIdForShare: (examId: string | null) => void;
  activePublicExamId: string | null;
  setActivePublicExamId: (examId: string | null) => void;
  isResolvingExamRoute: boolean;
  examRouteError: string | null;
  retryResolveExamRoute: () => void;
  activeExamForQuestionsModal: Exam | null;
  setActiveExamForQuestionsModal: (exam: Exam | null) => void;
  selectedAttemptForResult: ExamAttempt | null;
  setSelectedAttemptForResult: (attempt: ExamAttempt | null) => void;

  createFolderModalOpen: boolean;
  setCreateFolderModalOpen: (open: boolean) => void;
  createQuestionModalOpen: boolean;
  setCreateQuestionModalOpen: (open: boolean) => void;
  activeTargetExamIdForQuestion: string | null;
  setActiveTargetExamIdForQuestion: (id: string | null) => void;
  activeTargetFolderIdForQuestion: string | null;
  setActiveTargetFolderIdForQuestion: (id: string | null) => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  authModalTab: 'login' | 'signup';
  setAuthModalTab: (tab: 'login' | 'signup') => void;
  quickJoinModalOpen: boolean;
  setQuickJoinModalOpen: (open: boolean) => void;

  settings: InstituteSettings;
  updateSettings: (newSettings: Partial<InstituteSettings>) => void;

  users: User[];
  addUser: (user: Omit<User, 'id'>) => User;
  updateUser: (id: string, data: Partial<User>) => void;
  deleteUser: (id: string) => void;

  batches: Batch[];
  addBatch: (batch: Omit<Batch, 'id'>) => void;
  updateBatch: (id: string, data: Partial<Batch>) => void;
  deleteBatch: (id: string) => void;

  teachers: Teacher[];
  addTeacher: (teacher: Omit<Teacher, 'id'>) => void;
  updateTeacher: (id: string, data: Partial<Teacher>) => void;
  deleteTeacher: (id: string) => void;

  questions: Question[];
  addQuestion: (q: Omit<Question, 'id' | 'createdAt'>) => Question;
  addQuestionsBatch: (qs: Omit<Question, 'id' | 'createdAt'>[]) => Question[];
  updateQuestion: (id: string, data: Partial<Question>) => void;
  deleteQuestion: (id: string) => void;
  deleteQuestionsBulk: (ids: string[]) => number;
  importQuestions: (newQuestions: Question[]) => void;

  folders: ExamFolder[];
  addFolder: (f: Omit<ExamFolder, 'id' | 'createdAt' | 'examCount'>) => ExamFolder;
  updateFolder: (id: string, data: Partial<ExamFolder>) => void;
  deleteFolder: (id: string) => void;

  exams: Exam[];
  addExam: (e: Omit<Exam, 'id' | 'createdAt'>) => Exam;
  updateExam: (id: string, data: Partial<Exam>) => void;
  attachQuestionToExam: (q: Question, examId: string) => void;
  attachQuestionsToExam: (
    qs: Question[],
    examId: string,
    onProgress?: (done: number, total: number) => void
  ) => Promise<ExamSyncResult | null>;
  deleteExam: (id: string) => void;

  attempts: ExamAttempt[];
  recordAttempt: (att: Omit<ExamAttempt, 'id'>) => ExamAttempt;
  updateAttempt: (id: string, data: Partial<ExamAttempt>) => void;
  deleteAttempt: (id: string) => void;

  attendance: AttendanceRecord[];
  saveAttendance: (batchId: string, date: string, records: AttendanceRecord['records']) => void;

  studyMaterials: StudyMaterial[];
  addStudyMaterial: (mat: Omit<StudyMaterial, 'id' | 'uploadedAt' | 'downloadCount'>) => void;
  deleteStudyMaterial: (id: string) => void;

  notifications: NotificationItem[];
  addNotification: (notif: Omit<NotificationItem, 'id' | 'createdAt'>) => void;
  deleteNotification: (id: string) => void;

  courses: Course[];
  addCourse: (course: Omit<Course, 'id' | 'enrolledCount'>) => void;
  updateCourse: (id: string, data: Partial<Course>) => void;
  deleteCourse: (id: string) => void;

  testSeries: TestSeries[];
  addTestSeries: (ts: Omit<TestSeries, 'id' | 'enrolledCount'>) => void;
  updateTestSeries: (id: string, data: Partial<TestSeries>) => void;
  deleteTestSeries: (id: string) => void;

  payments: PaymentTransaction[];
  setPayments: React.Dispatch<React.SetStateAction<PaymentTransaction[]>>;
  addPayment: (p: Omit<PaymentTransaction, 'id' | 'receiptNo' | 'date'>) => PaymentTransaction;
  verifyPayment: (id: string) => void;
  deletePayment: (id: string) => void;
  togglePaymentStatus: (id: string, reason?: string) => void;
  clearRejectedPayments: () => void;
  resetPaymentsToDefault: () => void;

  toasts: ToastInfo[];
  showToast: (message: string, type?: 'success' | 'info' | 'error') => void;
  removeToast: (id: string) => void;

  startExamForStudent: (examId: string, studentOverride?: User) => void;
  registerQuickJoinStudent: (data: {
    name: string;
    phone: string;
    targetClass: string;
    collegeName: string;
    rollNo?: string;
    username?: string;
    password?: string;
    examId?: string;
    examTitle?: string;
    email?: string;
  }) => User;
  quickJoinAndStartExam: (
    name: string,
    phone: string,
    targetClassOrEmail: string,
    collegeNameOrTargetExam?: string,
    customRollNoOrExamCode?: string,
    examCodeOrIdParam?: string,
    optionalEmailParam?: string
  ) => void;
  resetAllToDefault: () => void;
}

const STORAGE_PREFIX = 'gyansai_test_portal_v1_';
const DELETED_PREFIX = `${STORAGE_PREFIX}deleted_`;

function getDeletedIds(collection: string): Set<string> {
  try {
    const stored = localStorage.getItem(DELETED_PREFIX + collection);
    const ids: unknown = stored ? JSON.parse(stored) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch (error) {
    console.error(`Error loading deleted ${collection} records:`, error);
    return new Set();
  }
}

function markDeleted(collection: string, ...ids: string[]): void {
  const deleted = getDeletedIds(collection);
  ids.filter(Boolean).forEach(id => deleted.add(id));
  try {
    localStorage.setItem(DELETED_PREFIX + collection, JSON.stringify(Array.from(deleted)));
  } catch (error) {
    console.error(`Error saving deleted ${collection} records:`, error);
  }
}

function filterDeleted<T extends { id?: string; code?: string }>(collection: string, records: T[]): T[] {
  const deleted = getDeletedIds(collection);
  return records.filter(record =>
    (!record.id || !deleted.has(record.id)) &&
    (!record.code || !deleted.has(record.code))
  );
}

function loadFromStorage<T>(key: string, defaultValue: T): T {
  try {
    const item = localStorage.getItem(STORAGE_PREFIX + key);
    return item ? JSON.parse(item) : defaultValue;
  } catch (err) {
    console.error(`Error loading ${key} from storage:`, err);
    return defaultValue;
  }
}

function stripHeavyDataUrlsForQuota<T>(key: string, value: T): T {
  const slimQuestion = (q: any) => {
    if (!q || typeof q !== 'object') return q;
    const normPath = normalizeQuestionImageUrl(q.questionImagePath) || undefined;
    const rawImg = normalizeQuestionImageUrl(q.questionImageUrl) || normalizeQuestionImageUrl(q.imageUrl);
    // Strip heavy inline base64 DataURLs (>24KB) from localStorage fallback so all question IDs & metadata persist reliably;
    // full-resolution base64 images remain persisted in IndexedDB and Firestore.
    const keepUrl = rawImg && (!rawImg.startsWith('data:') || rawImg.length <= 24000)
      ? rawImg
      : (normPath || undefined);
    return {
      ...q,
      questionType: resolveQuestionType({ ...q, questionImageUrl: keepUrl || rawImg, questionImagePath: normPath }),
      questionImageUrl: keepUrl,
      imageUrl: undefined,
      questionImagePath: normPath
    };
  };

  if (key === 'questions' && Array.isArray(value)) {
    return value.map(slimQuestion) as unknown as T;
  }
  if (key === 'exams' && Array.isArray(value)) {
    return value.map((ex: any) => ({
      ...ex,
      questions: Array.isArray(ex?.questions) ? ex.questions.map(slimQuestion) : ex?.questions
    })) as unknown as T;
  }
  return value;
}

function readAdminAuthCookie(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    return document.cookie.split(';').some(c => c.trim() === 'gyansai_admin_auth=1');
  } catch {
    return false;
  }
}

function readAdminAuthFlag(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const ss = sessionStorage.getItem(STORAGE_PREFIX + 'admin_auth');
    if (ss === 'true') return true;
    const ls = localStorage.getItem(STORAGE_PREFIX + 'admin_auth');
    if (ls === 'true') return true;
    return readAdminAuthCookie();
  } catch {
    return readAdminAuthCookie();
  }
}

function writeAdminAuthFlag(isAuth: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(STORAGE_PREFIX + 'admin_auth', isAuth ? 'true' : 'false');
    }
  } catch {}
  try {
    if (typeof document !== 'undefined') {
      if (isAuth) {
        document.cookie = 'gyansai_admin_auth=1; path=/; max-age=604800; SameSite=Lax';
      } else {
        document.cookie = 'gyansai_admin_auth=0; path=/; max-age=0; SameSite=Lax';
      }
    }
  } catch {}
  saveToStorage('admin_auth', isAuth);
}

const ADMIN_PANEL_LOCKED_KEY = STORAGE_PREFIX + 'admin_panel_locked';

function readAdminConsoleLocked(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return (
      sessionStorage.getItem(ADMIN_PANEL_LOCKED_KEY) === 'true' ||
      localStorage.getItem(ADMIN_PANEL_LOCKED_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

function writeAdminConsoleLocked(locked: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      if (locked) {
        sessionStorage.setItem(ADMIN_PANEL_LOCKED_KEY, 'true');
        localStorage.setItem(ADMIN_PANEL_LOCKED_KEY, 'true');
      } else {
        sessionStorage.removeItem(ADMIN_PANEL_LOCKED_KEY);
        localStorage.removeItem(ADMIN_PANEL_LOCKED_KEY);
      }
    }
  } catch {}
}

function readSavedPortalMode(): PortalMode | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = sessionStorage.getItem(STORAGE_PREFIX + 'portal_mode') || localStorage.getItem(STORAGE_PREFIX + 'portal_mode');
    if (raw === 'admin' || raw === 'student' || raw === 'landing' || raw === 'login') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedPortalMode(mode: PortalMode): void {
  if (mode === 'taking_exam' || mode === 'public_exam') return;
  try {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(STORAGE_PREFIX + 'portal_mode', mode);
    }
  } catch {}
  try {
    localStorage.setItem(STORAGE_PREFIX + 'portal_mode', mode);
  } catch {}
}

function readSavedAdminTab(): string {
  try {
    if (typeof window === 'undefined') return 'Dashboard';
    return sessionStorage.getItem(STORAGE_PREFIX + 'active_admin_tab') ||
      localStorage.getItem(STORAGE_PREFIX + 'active_admin_tab') ||
      'Dashboard';
  } catch {
    return 'Dashboard';
  }
}

function writeSavedAdminTab(tab: string): void {
  try {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(STORAGE_PREFIX + 'active_admin_tab', tab);
    }
  } catch {}
  try {
    localStorage.setItem(STORAGE_PREFIX + 'active_admin_tab', tab);
  } catch {}
}

function saveToStorage<T>(key: string, value: T, options?: { skipIdb?: boolean }): void {
  if (!options?.skipIdb && (key === 'questions' || key === 'exams')) {
    saveToIndexedDb(key, value).catch(() => {});
  }
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch (err) {
    if (key === 'questions' || key === 'exams') {
      try {
        const slim = stripHeavyDataUrlsForQuota(key, value);
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(slim));
        return;
      } catch {
        // Still over 5MB quota -> IndexedDB holds full state cleanly
      }
    } else {
      // Small critical key (like admin_auth or settings) hit QuotaExceededError because heavy image arrays filled localStorage.
      // Slim cached questions/exams in localStorage (IndexedDB keeps full-res data) and retry saving the small key.
      try {
        const cachedQs = localStorage.getItem(STORAGE_PREFIX + 'questions');
        if (cachedQs && cachedQs.length > 500000) {
          localStorage.setItem(STORAGE_PREFIX + 'questions', JSON.stringify(stripHeavyDataUrlsForQuota('questions', JSON.parse(cachedQs))));
        }
        const cachedExams = localStorage.getItem(STORAGE_PREFIX + 'exams');
        if (cachedExams && cachedExams.length > 500000) {
          localStorage.setItem(STORAGE_PREFIX + 'exams', JSON.stringify(stripHeavyDataUrlsForQuota('exams', JSON.parse(cachedExams))));
        }
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
        return;
      } catch {
        // Ignore if still full
      }
    }
    console.warn(`[STORAGE WARNING] Could not persist full ${key} payload in localStorage (exceeds quota); IndexedDB & cloud/server store remain active:`, err);
  }
}

async function safeParseJsonResponse(res: Response): Promise<any | null> {
  try {
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function hasExamRouteInLocation(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.toLowerCase();
    const search = window.location.search.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    return Boolean(
      search.includes('cbt=') ||
      search.includes('mode=cbt') ||
      search.includes('exam=') ||
      search.includes('share=') ||
      search.includes('test=') ||
      search.includes('d=') ||
      search.includes('examdata=') ||
      path.includes('/cbt') ||
      path.includes('/exam') ||
      path.includes('/share') ||
      path.includes('/test') ||
      hash.includes('/cbt') ||
      hash.includes('/exam') ||
      hash.includes('cbt=') ||
      hash.includes('exam=') ||
      hash.includes('d=')
    );
  } catch {
    return false;
  }
}

const PortalContext = createContext<PortalContextType | undefined>(undefined);

export const PortalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<InstituteSettings>(() =>
    loadFromStorage('settings', INITIAL_INSTITUTE_SETTINGS)
  );
  const [users, setUsers] = useState<User[]>(() => filterDeleted('users', loadFromStorage('users', INITIAL_USERS)));
  const [currentUser, setCurrentUser] = useState<User>(() => {
    try {
      const savedStudent = sessionStorage.getItem('cbt_active_student');
      if (savedStudent) {
        return JSON.parse(savedStudent);
      }
    } catch {}
    const storedUsers = loadFromStorage('users', INITIAL_USERS);
    if (readAdminAuthFlag()) {
      const adminUser = storedUsers.find(u => u.role === 'admin') || INITIAL_USERS[0];
      return adminUser;
    }
    return storedUsers[0] || INITIAL_USERS[0];
  });
  const [batches, setBatches] = useState<Batch[]>(() => filterDeleted('batches', loadFromStorage('batches', INITIAL_BATCHES)));
  const [teachers, setTeachers] = useState<Teacher[]>(() => filterDeleted('teachers', loadFromStorage('teachers', INITIAL_TEACHERS)));
  const [questions, setQuestions] = useState<Question[]>(() => filterDeleted('questions', loadFromStorage('questions', INITIAL_QUESTIONS)));
  const [folders, setFolders] = useState<ExamFolder[]>(() => filterDeleted('folders', loadFromStorage('folders', INITIAL_EXAM_FOLDERS)));
  const [exams, setExams] = useState<Exam[]>(() => filterDeleted('exams', loadFromStorage('exams', INITIAL_EXAMS)));
  const [attempts, setAttempts] = useState<ExamAttempt[]>(() => filterDeleted('attempts', loadFromStorage('attempts', INITIAL_ATTEMPTS)));
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(() => filterDeleted('attendance', loadFromStorage('attendance', INITIAL_ATTENDANCE)));
  const [studyMaterials, setStudyMaterials] = useState<StudyMaterial[]>(() => filterDeleted('studyMaterials', loadFromStorage('studyMaterials', INITIAL_STUDY_MATERIAL)));
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => filterDeleted('notifications', loadFromStorage('notifications', INITIAL_NOTIFICATIONS)));
  const [courses, setCourses] = useState<Course[]>(() => filterDeleted('courses', loadFromStorage('courses', INITIAL_COURSES)));
  const [testSeries, setTestSeries] = useState<TestSeries[]>(() => filterDeleted('testSeries', loadFromStorage('testSeries', INITIAL_TEST_SERIES)));
  const [payments, setPayments] = useState<PaymentTransaction[]>(() => {
    try {
      const approvals = localStorage.getItem('gyansai_payment_approvals_v1');
      if (approvals) {
        const parsed = JSON.parse(approvals);
        if (Array.isArray(parsed) && parsed.length > 0) return filterDeleted('payments', parsed);
      }
    } catch {}
    return filterDeleted('payments', loadFromStorage('payments', INITIAL_PAYMENTS));
  });
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() =>
    readAdminAuthFlag()
  );
  const [firebaseAdminEmail, setFirebaseAdminEmail] = useState<string | null>(null);
  const [isCloudSyncing, setIsCloudSyncing] = useState<boolean>(false);
  const [cloudSessionMeta, setCloudSessionMeta] = useState<{
    passwordConfigured: boolean;
    needsPasswordClaim: boolean;
    tableReady: boolean;
    authMethod?: 'google' | 'session';
  }>({
    passwordConfigured: false,
    needsPasswordClaim: false,
    tableReady: false
  });
  const [adminLoginModalOpen, setAdminLoginModalOpen] = useState<boolean>(false);

  const [portalModeState, setPortalModeState] = useState<PortalMode>(() => {
    try {
      const hasSession = typeof window !== 'undefined' && sessionStorage.getItem('cbt_active_taking_exam') && sessionStorage.getItem('cbt_active_student');
      if (hasSession) {
        return 'taking_exam';
      }
      const path = window.location.pathname.toLowerCase();
      if (hasExamRouteInLocation()) {
        return 'public_exam';
      }
      const isAuth = readAdminAuthFlag();
      const savedMode = readSavedPortalMode();
      if (path.includes('/admin')) {
        return isAuth ? 'admin' : 'landing';
      }
      if (path.includes('/login') || path.includes('/auth')) return 'login';
      if (path.includes('/app') || path.includes('/student')) {
        return isAuth && savedMode === 'admin' ? 'admin' : 'student';
      }
      if (isAuth && savedMode === 'admin') {
        return 'admin';
      }
      return 'landing';
    } catch {
      return 'landing';
    }
  });

  const portalMode = portalModeState;

  const setPortalMode = (mode: PortalMode) => {
    if (mode === 'admin' && !isAdminAuthenticated) {
      setAdminLoginModalOpen(true);
      return;
    }
    if (mode !== 'admin') {
      setActiveExamIdForShare(null);
    }
    portalModeRef.current = mode;
    setPortalModeState(mode);
    writeSavedPortalMode(mode);
    try {
      if (mode === 'landing') {
        window.history.pushState({}, '', '/');
      } else if (mode === 'student') {
        window.history.pushState({}, '', '/student');
      } else if (mode === 'login') {
        window.history.pushState({}, '', '/login');
      } else if (mode === 'admin') {
        window.history.pushState({}, '', '/admin');
      }
    } catch {
      // ignore
    }
  };
  const [activeAdminTab, setActiveAdminTabState] = useState<string>(() => readSavedAdminTab());
  const setActiveAdminTab = (tab: string) => {
    setActiveAdminTabState(tab);
    writeSavedAdminTab(tab);
  };
  const [activeStudentTab, setActiveStudentTab] = useState<string>('Dashboard');

  const [activeExamIdForCBT, setActiveExamIdForCBT] = useState<string | null>(() => {
    try {
      if (typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);
        const cbtVal = urlParams.get('cbt');
        if (cbtVal && cbtVal !== 'true' && cbtVal !== '1') {
          return cbtVal;
        }
        if (cbtVal === 'true' || cbtVal === '1' || urlParams.get('mode') === 'cbt') {
          const matched = urlParams.get('exam') || urlParams.get('test') || null;
          if (matched) return matched;
        }
      }
      return sessionStorage.getItem('cbt_active_taking_exam') || null;
    } catch {
      return null;
    }
  });
  const [activeExamIdForShare, setActiveExamIdForShare] = useState<string | null>(null);
  const [activePublicExamId, setActivePublicExamId] = useState<string | null>(() => {
    try {
      const path = window.location.pathname;
      if (path.toLowerCase().includes('/exam/')) {
        const parts = path.split(/\/exam\//i);
        if (parts[1]) {
          const raw = decodeURIComponent(parts[1].split('/')[0].split('?')[0]);
          if (raw) return raw;
        }
      }
      const urlParams = new URLSearchParams(window.location.search);
      return urlParams.get('cbt') || urlParams.get('exam') || urlParams.get('test') || urlParams.get('share') || null;
    } catch {
      return null;
    }
  });
  const [isResolvingExamRoute, setIsResolvingExamRoute] = useState<boolean>(() => hasExamRouteInLocation());
  const [examRouteError, setExamRouteError] = useState<string | null>(null);
  const [routeRetryTick, setRouteRetryTick] = useState<number>(0);

  const retryResolveExamRoute = () => {
    setIsResolvingExamRoute(true);
    setExamRouteError(null);
    setRouteRetryTick(prev => prev + 1);
  };

  const [activeExamForQuestionsModal, setActiveExamForQuestionsModal] = useState<Exam | null>(null);
  const [selectedAttemptForResult, setSelectedAttemptForResult] = useState<ExamAttempt | null>(null);

  const [createFolderModalOpen, setCreateFolderModalOpen] = useState<boolean>(false);
  const [createQuestionModalOpen, setCreateQuestionModalOpen] = useState<boolean>(false);
  const [activeTargetExamIdForQuestion, setActiveTargetExamIdForQuestion] = useState<string | null>(null);
  const [activeTargetFolderIdForQuestion, setActiveTargetFolderIdForQuestion] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authModalTab, setAuthModalTab] = useState<'login' | 'signup'>('login');
  const [quickJoinModalOpen, setQuickJoinModalOpen] = useState<boolean>(false);

  const [toasts, setToasts] = useState<ToastInfo[]>([]);

  // Synchronized refs so resolveUrlRoute can read fresh state without triggering re-renders
  const portalModeRef = useRef(portalModeState);
  useEffect(() => { portalModeRef.current = portalModeState; }, [portalModeState]);

  useEffect(() => {
    if (portalModeState !== 'admin' || !isAdminAuthenticated || currentUser?.role !== 'admin') {
      setActiveExamIdForShare(null);
    }
  }, [portalModeState, isAdminAuthenticated, currentUser?.role]);

  const examsRef = useRef(exams);
  useEffect(() => { examsRef.current = exams; }, [exams]);

  const questionsRef = useRef(questions);
  useEffect(() => { questionsRef.current = questions; }, [questions]);

  const foldersRef = useRef(folders);
  useEffect(() => { foldersRef.current = folders; }, [folders]);

  const idbHydrationPromiseRef = useRef<Promise<void> | null>(null);
  const idbHydratedRef = useRef<boolean>(false);

  const ensureIdbHydrated = (): Promise<void> => {
    if (idbHydrationPromiseRef.current) return idbHydrationPromiseRef.current;
    idbHydrationPromiseRef.current = (async () => {
      try {
        const [idbQuestions, idbExams] = await Promise.all([
          loadFromIndexedDb<Question[]>('questions').catch(() => null),
          loadFromIndexedDb<Exam[]>('exams').catch(() => null)
        ]);
        if (Array.isArray(idbQuestions) && idbQuestions.length > 0) {
          const map = new Map(questionsRef.current.map(q => [q.id, q]));
          filterDeleted('questions', idbQuestions).forEach(iq => {
            if (iq && iq.id) {
              const existing = map.get(iq.id);
              map.set(iq.id, existing ? mergeQuestionRecord(existing, iq) : iq);
            }
          });
          const mergedQs = Array.from(map.values());
          questionsRef.current = mergedQs;
          setQuestions(mergedQs);
        }
        if (Array.isArray(idbExams) && idbExams.length > 0) {
          const nextExams = [...examsRef.current];
          filterDeleted('exams', idbExams).forEach(ie => {
            if (!ie || !ie.id) return;
            const idx = nextExams.findIndex(
              e => e.id.toLowerCase() === ie.id.toLowerCase() || (ie.code && e.code.toLowerCase() === ie.code.toLowerCase())
            );
            if (idx >= 0) {
              const cur = nextExams[idx];
              nextExams[idx] = {
                ...ie,
                ...cur,
                questions: mergeQuestionArrays(cur.questions, ie.questions) || cur.questions || ie.questions
              };
            } else {
              nextExams.push(ie);
            }
          });
          examsRef.current = nextExams;
          setExams(nextExams);
        }
      } catch {
        // IndexedDB optional in private mode
      } finally {
        idbHydratedRef.current = true;
      }
    })();
    return idbHydrationPromiseRef.current;
  };

  /**
   * Replaces heavy inline base64 DataURLs with permanent lightweight Supabase Storage HTTPS CDN URLs
   * returned by /api/cloud-sync so localStorage never hits quota or strips question images on refresh.
   */
  const applyUploadedImageUrls = (urls?: Record<string, string>) => {
    if (!urls || Object.keys(urls).length === 0) return;
    const patchQuestion = (q: Question): Question => {
      const safeId = sanitizeFirestoreId(q.id, 'q');
      const cdnUrl = urls[q.id] || urls[safeId];
      if (!cdnUrl || !cdnUrl.startsWith('http')) return q;
      return {
        ...q,
        questionType: 'image',
        questionImageUrl: cdnUrl,
        imageUrl: cdnUrl,
        questionImagePath: cdnUrl
      };
    };

    const nextQs = questionsRef.current.map(patchQuestion);
    questionsRef.current = nextQs;
    saveToStorage('questions', nextQs);
    setQuestions(nextQs);

    const nextExs = examsRef.current.map(ex => ({
      ...ex,
      questions: Array.isArray(ex.questions) ? ex.questions.map(patchQuestion) : ex.questions
    }));
    examsRef.current = nextExs;
    saveToStorage('exams', nextExs);
    setExams(nextExs);
  };

  const syncAllExamsToCloud = async () => {
    if (!isVerifiedAdminSignedIn()) {
      showToast('Please connect Google Cloud Sync first so student mobile links work across devices.', 'error');
      return;
    }
    setIsCloudSyncing(true);
    let failedCount = 0;
    let fatalMessage: string | null = null;
    try {
      await ensureIdbHydrated();
      for (const f of foldersRef.current) {
        try {
          await syncFolderToFirestore(f);
        } catch (err) {
          const info = classifyFirestoreSyncError(err);
          failedCount++;
          console.warn('Folder sync error:', info.kind, info.rawMessage);
          if (info.fatal) {
            fatalMessage = info.userMessage;
            break;
          }
        }
      }

      if (!fatalMessage) {
        for (const ex of examsRef.current) {
          const resolvedQs = resolveExamQuestions(ex, questionsRef.current).map(sanitizeQuestionRecord);
          const enrichedExam: Exam = { ...ex, questions: resolvedQs };
          try {
            const syncRes = await syncExamAndQuestionsToFirestore(enrichedExam, questionsRef.current.map(sanitizeQuestionRecord));
            applyUploadedImageUrls(syncRes.uploadedImageUrls);
          } catch (err) {
            const info = classifyFirestoreSyncError(err);
            failedCount++;
            console.warn('Exam sync error:', ex.code, info.kind, info.rawMessage);
            if (info.fatal) {
              fatalMessage = info.userMessage;
              break;
            }
          }
        }
      }

      if (fatalMessage) {
        showToast(fatalMessage, 'error');
      } else if (failedCount > 0) {
        showToast(`Cloud sync finished with ${failedCount} warning(s). Check oversized images or retry.`, 'error');
      } else {
        showToast('All exams & uploaded question images synced to Cloud!');
      }
    } finally {
      setIsCloudSyncing(false);
    }
  };

  const syncSingleExamToCloud = async (
    examObj: Exam,
    options?: { notifySuccess?: boolean }
  ): Promise<ExamSyncResult | null> => {
    if (!isVerifiedAdminSignedIn()) return null;
    setIsCloudSyncing(true);
    try {
      await ensureIdbHydrated();
      const resolvedQs = resolveExamQuestions(examObj, questionsRef.current).map(sanitizeQuestionRecord);
      const enrichedExam: Exam = { ...examObj, questions: resolvedQs };
      const result = await syncExamAndQuestionsToFirestore(enrichedExam, questionsRef.current.map(sanitizeQuestionRecord));
      applyUploadedImageUrls(result.uploadedImageUrls);
      if (result.failedCount > 0) {
        showToast(
          `Synced ${result.syncedCount}/${result.totalCount} questions to Cloud (${result.failedCount} failed: ${result.firstError || 'check image size'}).`,
          'error'
        );
      } else if (options?.notifySuccess) {
        showToast(
          `Cloud Sync verified: "${examObj.title}" (${result.syncedCount}/${result.totalCount} questions) is LIVE on public links!`
        );
      }
      return result;
    } catch (err) {
      const info = classifyFirestoreSyncError(err);
      console.warn('Single exam sync warning:', info.kind, info.rawMessage);
      showToast(info.userMessage || 'Cloud sync warning: some exam data may need retry.', 'error');
      return null;
    } finally {
      setIsCloudSyncing(false);
    }
  };

  const cloudHydrateInFlightRef = useRef<Promise<void> | null>(null);

  const hydrateAndSyncAdminCloud = async () => {
    if (!isVerifiedAdminSignedIn()) return;
    if (cloudHydrateInFlightRef.current) return cloudHydrateInFlightRef.current;

    const run = (async () => {
      setIsCloudSyncing(true);
      try {
        // Always hydrate full-resolution local images from IndexedDB BEFORE merging cloud state or saving back to storage!
        await ensureIdbHydrated();
        const cloudState = await fetchAdminCloudState();
        if (cloudState) {
          if (cloudState.settings && typeof cloudState.settings === 'object') {
            setSettings(prev => {
              const merged = { ...prev, ...cloudState.settings };
              saveToStorage('settings', merged);
              return merged;
            });
          }
          if (cloudState.catalog) {
            if (Array.isArray(cloudState.catalog.courses) && cloudState.catalog.courses.length > 0) {
              const filtered = filterDeleted('courses', cloudState.catalog.courses);
              setCourses(filtered);
              saveToStorage('courses', filtered);
            }
            if (Array.isArray(cloudState.catalog.test_series) && cloudState.catalog.test_series.length > 0) {
              const filtered = filterDeleted('testSeries', cloudState.catalog.test_series);
              setTestSeries(filtered);
              saveToStorage('testSeries', filtered);
            }
            if (Array.isArray(cloudState.catalog.batches) && cloudState.catalog.batches.length > 0) {
              const filtered = filterDeleted('batches', cloudState.catalog.batches);
              setBatches(filtered);
              saveToStorage('batches', filtered);
            }
            if (Array.isArray(cloudState.catalog.study_materials) && cloudState.catalog.study_materials.length > 0) {
              const filtered = filterDeleted('studyMaterials', cloudState.catalog.study_materials);
              setStudyMaterials(filtered);
              saveToStorage('studyMaterials', filtered);
            }
            if (Array.isArray(cloudState.catalog.notifications) && cloudState.catalog.notifications.length > 0) {
              const filtered = filterDeleted('notifications', cloudState.catalog.notifications);
              setNotifications(filtered);
              saveToStorage('notifications', filtered);
            }
          }
          if (cloudState.folders.length > 0) {
            setFolders(prev => {
              const map = new Map(prev.map(f => [f.id, f]));
              cloudState.folders.forEach(cf => {
                if (!getDeletedIds('folders').has(cf.id)) {
                  map.set(cf.id, { ...cf, ...(map.get(cf.id) || {}) });
                }
              });
              const merged = Array.from(map.values());
              saveToStorage('folders', merged);
              return merged;
            });
          }
          if (cloudState.questions.length > 0) {
            setQuestions(prev => {
              const map = new Map(prev.map(q => [q.id, q]));
              cloudState.questions.forEach(cq => {
                if (getDeletedIds('questions').has(cq.id)) return;
                const ex = map.get(cq.id);
                map.set(cq.id, ex ? mergeQuestionRecord(ex, cq) : cq);
              });
              const merged = Array.from(map.values());
              saveToStorage('questions', merged);
              return merged;
            });
          }
          if (cloudState.exams.length > 0) {
            setExams(prev => {
              const next = [...prev];
              cloudState.exams.forEach(ce => {
                if (getDeletedIds('exams').has(ce.id)) return;
                const idx = next.findIndex(
                  e => e.id.toLowerCase() === ce.id.toLowerCase() || e.code.toLowerCase() === ce.code.toLowerCase()
                );
                if (idx >= 0) {
                  const existing = next[idx];
                  const cloudHasQs = ce.questions && ce.questions.length > 0;
                  next[idx] = {
                    ...ce,
                    ...existing,
                    questions: cloudHasQs
                      ? mergeQuestionArrays(existing.questions, ce.questions)
                      : existing.questions,
                    sections: existing.sections?.length ? existing.sections : ce.sections
                  };
                } else {
                  next.unshift(ce);
                }
              });
              saveToStorage('exams', next);
              return next;
            });
          }
          if (cloudState.registrations.length > 0) {
            setUsers(prev => {
              const map = new Map(prev.map(u => [u.id, u]));
              cloudState.registrations.forEach(reg => {
                if (getDeletedIds('users').has(reg.id)) return;
                const existingByPhone = prev.find(u => u.phone && reg.phone && u.phone.replace(/\D/g, '') === reg.phone.replace(/\D/g, ''));
                if (!existingByPhone) {
                  map.set(reg.id, reg);
                }
              });
              const merged = Array.from(map.values());
              saveToStorage('users', merged);
              return merged;
            });
          }
          if (cloudState.attempts.length > 0) {
            setAttempts(prev => {
              const map = new Map(prev.map(a => [a.id, a]));
              cloudState.attempts.forEach(ca => {
                if (getDeletedIds('attempts').has(ca.id)) return;
                if (!map.has(ca.id)) map.set(ca.id, ca);
              });
              const merged = Array.from(map.values());
              saveToStorage('attempts', merged);
              return merged;
            });
          }
        }

        // Push ONLY local folders & exams not yet present in Cloud (avoids unnecessary read/write amplification)
        const existingCloudFolderIds = new Set(
          (cloudState?.folders || []).map(f => sanitizeFirestoreId(f.id, 'folder').toLowerCase())
        );
        const existingCloudExamQCounts = new Map<string, number>();
        (cloudState?.exams || []).forEach(ce => {
          const count = ce.questions?.length || 0;
          if (ce.id) existingCloudExamQCounts.set(sanitizeFirestoreId(ce.id, 'exam').toLowerCase(), count);
          if (ce.code) existingCloudExamQCounts.set(ce.code.toLowerCase().trim(), count);
        });

        let abortedBgSync = false;
        for (const f of foldersRef.current) {
          const safeFolderKey = sanitizeFirestoreId(f.id, 'folder').toLowerCase();
          if (existingCloudFolderIds.has(safeFolderKey)) continue;
          try {
            await syncFolderToFirestore(f);
          } catch (err) {
            const info = classifyFirestoreSyncError(err);
            if (info.fatal) {
              abortedBgSync = true;
              showToast(info.userMessage, 'error');
              break;
            }
          }
        }

        if (!abortedBgSync) {
          for (const ex of examsRef.current) {
            const safeExamKey = sanitizeFirestoreId(ex.id, 'exam').toLowerCase();
            const codeKey = (ex.code || '').toLowerCase().trim();
            const resolvedQs = resolveExamQuestions(ex, questionsRef.current);
            const cloudCount =
              existingCloudExamQCounts.get(safeExamKey) ??
              (codeKey ? existingCloudExamQCounts.get(codeKey) : undefined);
            if (cloudCount !== undefined && (cloudCount > 0 || resolvedQs.length === 0)) {
              continue;
            }
            try {
              const bgRes = await syncExamAndQuestionsToFirestore({ ...ex, questions: resolvedQs }, questionsRef.current);
              applyUploadedImageUrls(bgRes.uploadedImageUrls);
            } catch (err) {
              const info = classifyFirestoreSyncError(err);
              if (info.fatal) {
                showToast(info.userMessage, 'error');
                break;
              }
            }
          }
        }
      } catch (err) {
        const info = classifyFirestoreSyncError(err);
        console.warn('Cloud sync load error:', info.kind, info.rawMessage);
        if (info.kind === 'quota' || info.kind === 'permission') {
          showToast(info.userMessage, 'error');
        }
      } finally {
        setIsCloudSyncing(false);
        cloudHydrateInFlightRef.current = null;
      }
    })();

    cloudHydrateInFlightRef.current = run;
    return run;
  };

  // Auto-restore persistent 30-day device Cloud Sync session (HttpOnly cookie) OR redeem 1-click ?cloudpair= link on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams(window.location.search);
          const pairToken = params.get('cloudpair');
          if (pairToken) {
            // Immediately strip pairing token from URL bar so it never lingers in browser history
            params.delete('cloudpair');
            const cleanQuery = params.toString();
            const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
            try {
              window.history.replaceState({}, '', cleanUrl);
            } catch {}

            const redeemed = await supabaseRedeemDeviceLink(pairToken);
            if (cancelled) return;
            if (redeemed.success) {
              const email = redeemed.email || ADMIN_EMAIL;
              setFirebaseAdminEmail(email);
              setCloudSessionMeta(prev => ({ ...prev, authMethod: 'session' }));
              enterAdminConsole(false);
              showToast('Device paired! One-Time Cloud Sync is active on this device — no Google login needed.');
              hydrateAndSyncAdminCloud().catch(() => {});
              return;
            } else if (redeemed.error) {
              showToast(redeemed.error, 'error');
            }
          }
        }

        const status = await supabaseCheckSessionStatus();
        if (cancelled || !status) return;
        setCloudSessionMeta({
          passwordConfigured: status.passwordConfigured,
          needsPasswordClaim: status.needsPasswordClaim,
          tableReady: status.tableReady,
          authMethod: status.authMethod
        });
        if (status.authenticated) {
          const email = status.email || ADMIN_EMAIL;
          // Always preserve the One-Time Device Cloud Link status on this device
          setFirebaseAdminEmail(email);
          const panelLocked = readAdminConsoleLocked();
          if (!panelLocked) {
            setIsAdminAuthenticated(true);
            writeAdminAuthFlag(true);
            if (typeof window !== 'undefined' && !hasExamRouteInLocation() && !sessionStorage.getItem('cbt_active_taking_exam')) {
              const pathLower = window.location.pathname.toLowerCase();
              const savedMode = readSavedPortalMode();
              if (pathLower.includes('/admin') || savedMode === 'admin') {
                const adminUser = INITIAL_USERS.find(u => u.role === 'admin') || INITIAL_USERS[0];
                setCurrentUser(prev => (prev?.role === 'admin' ? prev : adminUser));
                if (portalModeRef.current !== 'admin') {
                  portalModeRef.current = 'admin';
                  setPortalModeState('admin');
                  writeSavedPortalMode('admin');
                }
              }
            }
            hydrateAndSyncAdminCloud().catch(() => {});
          }
        }
      } catch {
        // Non-fatal fallback
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Monitor Firebase Auth state for admin cloud sync & session recovery after refresh
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && fbUser.emailVerified && fbUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
        // Keep the One-Time Device Cloud Link alive even if Admin Panel was signed out / locked
        setFirebaseAdminEmail(fbUser.email);
        // Exchange Google token for a persistent 30-day HttpOnly server session so future visits need zero login
        supabaseExchangeGoogleSession().catch(() => {});
        const panelLocked = readAdminConsoleLocked();
        if (!panelLocked) {
          setIsAdminAuthenticated(true);
          writeAdminAuthFlag(true);
          if (typeof window !== 'undefined' && !hasExamRouteInLocation() && !sessionStorage.getItem('cbt_active_taking_exam')) {
            const pathLower = window.location.pathname.toLowerCase();
            const savedMode = readSavedPortalMode();
            if (pathLower.includes('/admin') || savedMode === 'admin') {
              const adminUser = INITIAL_USERS.find(u => u.role === 'admin') || INITIAL_USERS[0];
              setCurrentUser(prev => (prev?.role === 'admin' ? prev : adminUser));
              if (portalModeRef.current !== 'admin') {
                portalModeRef.current = 'admin';
                setPortalModeState('admin');
                writeSavedPortalMode('admin');
              }
            }
          }
          await hydrateAndSyncAdminCloud();
        }
      } else if (!isVerifiedAdminSignedIn()) {
        setFirebaseAdminEmail(null);
      }
    });
    return () => unsub();
  }, []);

  // Check URL pathname & query parameters on mount, popstate, and manual retry for direct shared exam landing
  useEffect(() => {
    const resolveUrlRoute = async () => {
      const expectingExam = hasExamRouteInLocation() || Boolean(typeof window !== 'undefined' && sessionStorage.getItem('cbt_active_taking_exam'));
      if (expectingExam) {
        setIsResolvingExamRoute(true);
        setExamRouteError(null);
      }

      try {
        // Helper to fetch and merge remote exam from BOTH Firestore + /api/sync-exam
        const hydrateRemoteExam = async (lookupKey: string): Promise<Exam | null> => {
          try {
            const apiPromise = isLocalBackendApiAvailable()
              ? fetch(`/api/sync-exam?code=${encodeURIComponent(lookupKey)}`).then(async res => {
                  const json = await safeParseJsonResponse(res);
                  return json && json.success && json.data ? (json.data as Exam) : null;
                })
              : Promise.resolve(null);

            const [cloudResult, apiResult] = await Promise.allSettled([
              fetchExamWithQuestionsFromFirestore(lookupKey),
              apiPromise
            ]);

            const cloudExam = cloudResult.status === 'fulfilled' ? cloudResult.value : null;
            const apiExam = apiResult.status === 'fulfilled' ? apiResult.value : null;
            const availableExams = filterDeleted('exams', [cloudExam, apiExam].filter((exam): exam is Exam => Boolean(exam)));
            const availableCloudExam = cloudExam && availableExams.includes(cloudExam) ? cloudExam : null;
            const availableApiExam = apiExam && availableExams.includes(apiExam) ? apiExam : null;

            if (!availableCloudExam && !availableApiExam) return null;

            const baseExam = availableCloudExam && (!availableApiExam || (availableCloudExam.questions && availableCloudExam.questions.length > 0))
              ? availableCloudExam
              : (availableApiExam || availableCloudExam)!;
            const altExam = baseExam === availableCloudExam ? availableApiExam : availableCloudExam;

            const mergedQs = mergeQuestionArrays(baseExam.questions, altExam?.questions);
            return {
              ...(altExam || {}),
              ...baseExam,
              questions: mergedQs,
              sections: (baseExam.sections && baseExam.sections.length > 0 && baseExam.sections.some(s => (s.questionIds || []).length > 0))
                ? baseExam.sections
                : altExam?.sections || baseExam.sections
            };
          } catch (e) {
            console.warn('[SYNC FETCH ERROR]', e);
            return null;
          }
        };

        // If candidate is actively taking an examination in CBT mode (e.g. page refresh!),
        // keep them in taking_exam AND re-hydrate latest question images from BOTH URL token (?d=) and remote stores!
        if (typeof window !== 'undefined' && sessionStorage.getItem('cbt_active_taking_exam')) {
          const takingId = sessionStorage.getItem('cbt_active_taking_exam');
          if (takingId) {
            setActiveExamIdForShare(null);
            setActiveExamIdForCBT(takingId);
            setPortalModeState('taking_exam');
            const decodedReload = decodeExamFromUrl();
            const refreshedExam = await hydrateRemoteExam(takingId);
            const urlMatchesTaking = Boolean(
              decodedReload?.exam &&
              (decodedReload.exam.id.toLowerCase() === takingId.toLowerCase() ||
               decodedReload.exam.code.toLowerCase() === takingId.toLowerCase())
            );
            const combinedReloadQuestions = mergeQuestionArrays(
              refreshedExam?.questions,
              urlMatchesTaking ? decodedReload?.customQuestions : undefined
            );

            if (combinedReloadQuestions && combinedReloadQuestions.length > 0) {
              const qMap = new Map(questionsRef.current.map(q => [q.id, q]));
              combinedReloadQuestions.forEach(q => {
                if (q?.id) qMap.set(q.id, mergeQuestionRecord(q, qMap.get(q.id)));
              });
              const updatedQs = Array.from(qMap.values());
              questionsRef.current = updatedQs;
              saveToStorage('questions', updatedQs);
              setQuestions(updatedQs);
            }

            const baseReloadExam = refreshedExam || (urlMatchesTaking ? decodedReload?.exam : null);
            if (baseReloadExam) {
              const nextExams = [...examsRef.current];
              const idx = nextExams.findIndex(
                e => e.id.toLowerCase() === baseReloadExam.id.toLowerCase() ||
                     e.code.toLowerCase() === baseReloadExam.code.toLowerCase()
              );
              if (idx >= 0) {
                const existing = nextExams[idx];
                nextExams[idx] = {
                  ...existing,
                  ...baseReloadExam,
                  questions: mergeQuestionArrays(combinedReloadQuestions || baseReloadExam.questions, existing.questions)
                };
              } else {
                nextExams.unshift({
                  ...baseReloadExam,
                  questions: combinedReloadQuestions || baseReloadExam.questions
                });
              }
              examsRef.current = nextExams;
              saveToStorage('exams', nextExams);
              setExams(nextExams);
            }
          } else {
            setPortalModeState('taking_exam');
          }
          return;
        }

        // 1. Check if the URL has a self-hydrating exam payload (?d= or #?d=)
        const decoded = decodeExamFromUrl();
        if (decoded && decoded.exam) {
          setActiveExamIdForShare(null);
          // Immediately hydrate decoded exam & embedded images before network round-trip
          if (decoded.customQuestions && decoded.customQuestions.length > 0) {
            const immediateMap = new Map(questionsRef.current.map(q => [q.id, q]));
            decoded.customQuestions.forEach(q => {
              if (q?.id) immediateMap.set(q.id, mergeQuestionRecord(q, immediateMap.get(q.id)));
            });
            const immediateQs = Array.from(immediateMap.values());
            questionsRef.current = immediateQs;
            saveToStorage('questions', immediateQs);
            setQuestions(immediateQs);
          }

          const immediateExamList = [...examsRef.current];
          const immIdx = immediateExamList.findIndex(
            e => e.id.toLowerCase() === decoded.exam.id.toLowerCase() ||
                 e.code.toLowerCase() === decoded.exam.code.toLowerCase()
          );
          if (immIdx >= 0) {
            immediateExamList[immIdx] = {
              ...immediateExamList[immIdx],
              ...decoded.exam,
              questions: mergeQuestionArrays(decoded.customQuestions, immediateExamList[immIdx].questions)
            };
          } else {
            immediateExamList.unshift(decoded.exam);
          }
          examsRef.current = immediateExamList;
          saveToStorage('exams', immediateExamList);
          setExams(immediateExamList);

          const inActiveExamNow =
            portalModeRef.current === 'taking_exam' ||
            (typeof window !== 'undefined' && Boolean(sessionStorage.getItem('cbt_active_taking_exam')));

          if (!inActiveExamNow) {
            setActivePublicExamId(decoded.exam.id);
            setActiveExamIdForCBT(decoded.exam.id);
            setPortalModeState('public_exam');
          }

          const remoteFromSlug = await hydrateRemoteExam(decoded.exam.code || decoded.exam.id);
          const localMatch = examsRef.current.find(
            e => e.id.toLowerCase() === decoded.exam.id.toLowerCase() ||
                 e.code.toLowerCase() === decoded.exam.code.toLowerCase()
          );

          const mergedQuestions =
            mergeQuestionArrays(
              mergeQuestionArrays(remoteFromSlug?.questions, localMatch?.questions),
              decoded.customQuestions
            ) || decoded.customQuestions;

          if (mergedQuestions && mergedQuestions.length > 0) {
            const map = new Map(questionsRef.current.map(q => [q.id, q]));
            mergedQuestions.forEach(q => {
              if (q?.id) map.set(q.id, mergeQuestionRecord(q, map.get(q.id)));
            });
            const updated = Array.from(map.values());
            questionsRef.current = updated;
            saveToStorage('questions', updated);
            setQuestions(updated);
          }

          const finalDecodedExam: Exam = {
            ...(localMatch || {}),
            ...decoded.exam,
            ...(remoteFromSlug || {}),
            questions: mergedQuestions.length > 0
              ? mergedQuestions
              : (remoteFromSlug?.questions || localMatch?.questions || decoded.exam.questions),
            sections: (remoteFromSlug?.sections && remoteFromSlug.sections.some(s => (s.questionIds || []).length > 0))
              ? remoteFromSlug.sections
              : (decoded.exam.sections && decoded.exam.sections.some(s => (s.questionIds || []).length > 0))
              ? decoded.exam.sections
              : localMatch?.sections || decoded.exam.sections
          };

          const updatedExams = [...examsRef.current];
          const finalIdx = updatedExams.findIndex(
            e => e.id.toLowerCase() === finalDecodedExam.id.toLowerCase() ||
                 e.code.toLowerCase() === finalDecodedExam.code.toLowerCase()
          );
          if (finalIdx >= 0) {
            updatedExams[finalIdx] = {
              ...updatedExams[finalIdx],
              ...finalDecodedExam,
              questions: mergeQuestionArrays(finalDecodedExam.questions, updatedExams[finalIdx].questions)
            };
          } else {
            updatedExams.unshift(finalDecodedExam);
          }
          examsRef.current = updatedExams;
          saveToStorage('exams', updatedExams);
          setExams(updatedExams);

          const inActiveExam =
            portalModeRef.current === 'taking_exam' ||
            (typeof window !== 'undefined' && Boolean(sessionStorage.getItem('cbt_active_taking_exam')));

          if (!inActiveExam) {
            setActivePublicExamId(finalDecodedExam.id);
            setActiveExamIdForCBT(finalDecodedExam.id);
            setPortalModeState('public_exam');
          }
          return;
        }

        const currentExams = examsRef.current;
        const currentQuestions = questionsRef.current;

        const path = window.location.pathname;
        const search = window.location.search;
        let examParam: string | null = null;

        const urlParams = new URLSearchParams(search);
        const cbtParam = urlParams.get('cbt');
        if (cbtParam !== null && cbtParam !== '') {
          if (cbtParam !== 'true' && cbtParam !== '1') {
            examParam = cbtParam;
          } else {
            examParam = urlParams.get('exam') || urlParams.get('test') || urlParams.get('share');
          }
        } else if (urlParams.get('mode') === 'cbt') {
          examParam = urlParams.get('exam') || urlParams.get('test') || urlParams.get('share');
        } else if (path.toLowerCase().includes('/cbt/')) {
          const parts = path.split(/\/cbt\//i);
          if (parts[1]) {
            examParam = decodeURIComponent(parts[1].split('/')[0].split('?')[0]);
          }
        }

        if (!examParam && path.toLowerCase().includes('/exam/')) {
          const parts = path.split(/\/exam\//i);
          if (parts[1]) {
            examParam = decodeURIComponent(parts[1].split('/')[0].split('?')[0]);
          }
        }
        if (!examParam) {
          examParam = urlParams.get('exam') || urlParams.get('test') || urlParams.get('share');
        }
        if (!examParam && window.location.hash) {
          try {
            const hash = window.location.hash;
            if (hash.toLowerCase().includes('/cbt/')) {
              const parts = hash.split(/\/cbt\//i);
              if (parts[1]) examParam = decodeURIComponent(parts[1].split('/')[0].split('?')[0]);
            } else if (hash.toLowerCase().includes('/exam/')) {
              const parts = hash.split(/\/exam\//i);
              if (parts[1]) examParam = decodeURIComponent(parts[1].split('/')[0].split('?')[0]);
            } else if (hash.includes('?')) {
              const hashParams = new URLSearchParams(hash.split('?')[1]);
              const hCbt = hashParams.get('cbt');
              if (hCbt !== null && hCbt !== '') {
                examParam = (hCbt !== 'true' && hCbt !== '1') ? hCbt : (hashParams.get('exam') || hashParams.get('test'));
              } else {
                examParam = hashParams.get('exam') || hashParams.get('test') || hashParams.get('share');
              }
            }
          } catch {}
        }

        if (examParam) {
          const [remoteExam, idbExamsRaw, idbQuestionsRaw] = await Promise.all([
            hydrateRemoteExam(examParam),
            loadFromIndexedDb<Exam[]>('exams').catch(() => null),
            loadFromIndexedDb<Question[]>('questions').catch(() => null)
          ]);

          const idbExams = Array.isArray(idbExamsRaw) ? filterDeleted('exams', idbExamsRaw) : [];
          const idbQuestions = Array.isArray(idbQuestionsRaw) ? filterDeleted('questions', idbQuestionsRaw) : [];
          const latestQuestions = (() => {
            const qMap = new Map((questionsRef.current.length > 0 ? questionsRef.current : currentQuestions).map(q => [q.id, q]));
            idbQuestions.forEach(iq => {
              if (iq?.id) qMap.set(iq.id, mergeQuestionRecord(iq, qMap.get(iq.id)));
            });
            return Array.from(qMap.values());
          })();
          if (idbQuestions.length > 0) {
            questionsRef.current = latestQuestions;
            setQuestions(latestQuestions);
          }

          const latestExams = examsRef.current.length > 0 ? examsRef.current : currentExams;
          const matchInList = (list: Exam[]) =>
            list.find(
              e => e.id.toLowerCase() === examParam!.toLowerCase() ||
                   e.code.toLowerCase() === examParam!.toLowerCase()
            );
          const idbLocalMatch = matchInList(idbExams);
          const stateLocalMatch = matchInList(latestExams);
          const foundLocal = idbLocalMatch && stateLocalMatch
            ? {
                ...stateLocalMatch,
                ...idbLocalMatch,
                questions: mergeQuestionArrays(idbLocalMatch.questions, stateLocalMatch.questions) || idbLocalMatch.questions || stateLocalMatch.questions,
                sections: (idbLocalMatch.sections && idbLocalMatch.sections.some(s => (s.questionIds || []).length > 0))
                  ? idbLocalMatch.sections
                  : stateLocalMatch.sections
              }
            : (idbLocalMatch || stateLocalMatch);

          const urlCls = urlParams.get('cls');
          const urlCat = urlParams.get('cat');
          const urlTitle = urlParams.get('title');
          const urlDur = Number(urlParams.get('dur'));
          const urlQ = urlParams.get('q');

          if (remoteExam) {
            const combinedRemoteQuestions =
              mergeQuestionArrays(remoteExam.questions, foundLocal?.questions) ||
              remoteExam.questions ||
              foundLocal?.questions ||
              [];

            console.log('[EXAM IDENTIFIER] Remote teacher exam retrieved:', {
              id: remoteExam.id,
              code: remoteExam.code,
              title: remoteExam.title,
              targetClass: remoteExam.targetClass,
              questionsCount: combinedRemoteQuestions.length
            });

            setActiveExamIdForShare(null);
            if (combinedRemoteQuestions.length > 0) {
              const map = new Map(questionsRef.current.map(q => [q.id, q]));
              combinedRemoteQuestions.forEach((q: Question) => {
                if (q && q.id) map.set(q.id, mergeQuestionRecord(q, map.get(q.id)));
              });
              const updatedQs = Array.from(map.values());
              questionsRef.current = updatedQs;
              saveToStorage('questions', updatedQs);
              setQuestions(updatedQs);
            }

            const mergedSections =
              remoteExam.sections && remoteExam.sections.some(s => (s.questionIds || []).length > 0)
                ? remoteExam.sections
                : foundLocal?.sections && foundLocal.sections.some(s => (s.questionIds || []).length > 0)
                ? foundLocal.sections
                : remoteExam.sections;

            const updatedExamsList = [...examsRef.current];
            const idx = updatedExamsList.findIndex(
              e => e.id.toLowerCase() === remoteExam.id.toLowerCase() ||
                   e.code.toLowerCase() === remoteExam.code.toLowerCase()
            );
            if (idx >= 0) {
              const existing = updatedExamsList[idx];
              updatedExamsList[idx] = {
                ...existing,
                ...remoteExam,
                questions: mergeQuestionArrays(combinedRemoteQuestions, existing.questions) || combinedRemoteQuestions,
                sections:
                  mergedSections && mergedSections.some(s => (s.questionIds || []).length > 0)
                    ? mergedSections
                    : existing.sections
              };
            } else {
              updatedExamsList.unshift({
                ...remoteExam,
                questions: combinedRemoteQuestions,
                sections: mergedSections
              });
            }
            examsRef.current = updatedExamsList;
            saveToStorage('exams', updatedExamsList);
            setExams(updatedExamsList);

            const inActiveExam =
              portalModeRef.current === 'taking_exam' ||
              (typeof window !== 'undefined' && Boolean(sessionStorage.getItem('cbt_active_taking_exam')));

            if (!inActiveExam) {
              setActivePublicExamId(remoteExam.id);
              setActiveExamIdForCBT(remoteExam.id);
              setPortalModeState('public_exam');
            }
            return;
          }

          if (foundLocal) {
            const resolvedLocal: Exam = { ...foundLocal };
            const hasExistingQuestions = Array.isArray(resolvedLocal.questions) && resolvedLocal.questions.length > 0;
            if (urlCls) resolvedLocal.targetClass = urlCls;
            if (urlCat) resolvedLocal.examCategory = urlCat;
            if (urlTitle) resolvedLocal.title = decodeURIComponent(urlTitle);
            if (urlDur) resolvedLocal.durationMinutes = urlDur;
            if (urlQ && !hasExistingQuestions) {
              const qIds = urlQ.split(',').filter(Boolean);
              const matchedQs = qIds.map(id => latestQuestions.find(q => q.id === id || q.code === id)).filter(Boolean) as Question[];
              if (matchedQs.length > 0) {
                resolvedLocal.questions = matchedQs;
                resolvedLocal.sections = [{
                  id: 'sec-1',
                  name: `Mathematics Section (Class ${urlCls || resolvedLocal.targetClass || '11th'})`,
                  subject: 'Mathematics',
                  questionIds: matchedQs.map(q => q.id)
                }];
                resolvedLocal.totalMarks = matchedQs.length * (resolvedLocal.positiveMarks || 4);
              }
            }

            setExams(prev => {
              const next = [...prev];
              const idx = next.findIndex(
                e => e.id.toLowerCase() === resolvedLocal.id.toLowerCase() ||
                     e.code.toLowerCase() === resolvedLocal.code.toLowerCase()
              );
              if (idx >= 0) {
                const existing = next[idx];
                next[idx] = {
                  ...existing,
                  ...resolvedLocal,
                  questions: mergeQuestionArrays(resolvedLocal.questions, existing.questions) || resolvedLocal.questions || existing.questions,
                  sections:
                    resolvedLocal.sections && resolvedLocal.sections.some(s => (s.questionIds || []).length > 0)
                      ? resolvedLocal.sections
                      : existing.sections
                };
              } else {
                next.unshift(resolvedLocal);
              }
              examsRef.current = next;
              return next;
            });

            const inActiveExam =
              portalModeRef.current === 'taking_exam' ||
              (typeof window !== 'undefined' && Boolean(sessionStorage.getItem('cbt_active_taking_exam')));

            if (!inActiveExam) {
              setActivePublicExamId(foundLocal.id);
              setActiveExamIdForCBT(foundLocal.id);
              setPortalModeState('public_exam');
            }
            return;
          }

          // Neither remoteExam nor local exam was found:
          // Only materialize if explicit URL question IDs actually match stored questions; NEVER invent random INITIAL_QUESTIONS!
          const explicitIds = urlQ ? urlQ.split(',').filter(Boolean) : [];
          const explicitMatchedQs = explicitIds
            .map(id => latestQuestions.find(q => q.id === id || q.code === id))
            .filter(Boolean) as Question[];

          if (explicitMatchedQs.length > 0) {
            const cleanCode = examParam.trim();
            const targetClass = urlCls || '11th';
            const targetCategory = urlCat || 'JEE';
            const dynamicTitle = urlTitle ? decodeURIComponent(urlTitle) : cleanCode;
            const rebuiltExam: Exam = {
              id: cleanCode,
              title: dynamicTitle,
              code: cleanCode,
              folderId: targetClass.includes('12') ? 'folder-12th' : 'folder-11th',
              folderName: `Class ${targetClass} Mathematics`,
              batchIds: [],
              durationMinutes: urlDur || 60,
              totalMarks: explicitMatchedQs.length * 4,
              positiveMarks: 4,
              negativeMarks: -1,
              passPercentage: 40,
              targetClass,
              examCategory: targetCategory,
              sections: [
                {
                  id: 'sec-1',
                  name: `Mathematics Section (Class ${targetClass})`,
                  subject: 'Mathematics',
                  questionIds: explicitMatchedQs.map(q => q.id),
                  instructions: '+4 for correct answer, -1 for wrong response.'
                }
              ],
              questions: explicitMatchedQs,
              startTime: new Date().toISOString().slice(0, 16),
              endTime: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().slice(0, 16),
              status: 'Live',
              isPublic: true,
              publicAccessUrl: window.location.href,
              instructions: [
                'Each question has four options with only ONE correct answer.',
                'Marking: +4 marks for correct response, -1 mark for wrong response.'
              ],
              createdAt: new Date().toISOString()
            };
            setExams(prev => [rebuiltExam, ...prev]);
            setActivePublicExamId(rebuiltExam.id);
            setActiveExamIdForCBT(rebuiltExam.id);
            setPortalModeState('public_exam');
            return;
          }

          // Honest missing/unsynced exam error — NEVER silently substitute exams[0] ("www") or random questions!
          console.warn('[EXAM ROUTE NOT FOUND] Requested exam could not be resolved remotely or locally:', examParam);
          setExamRouteError(
            `Examination "${examParam}" could not be loaded on this device yet. If your teacher just created it, ask them to connect Google Cloud Sync or click Share again so the paper syncs to the cloud.`
          );
          setActivePublicExamId(examParam);
          setActiveExamIdForCBT(examParam);
          setPortalModeState('public_exam');
        } else if (path.toLowerCase().includes('/login')) {
          setPortalModeState('login');
        } else if (path.toLowerCase().includes('/student') || path.toLowerCase().includes('/app')) {
          const isAuth = readAdminAuthFlag();
          const savedMode = readSavedPortalMode();
          if (isAuth && savedMode === 'admin') {
            portalModeRef.current = 'admin';
            setPortalModeState('admin');
          } else {
            setPortalModeState('student');
          }
        } else if (path.toLowerCase().includes('/admin')) {
          const isAuth = readAdminAuthFlag();
          setPortalModeState(isAuth ? 'admin' : 'landing');
        } else if (readAdminAuthFlag() && readSavedPortalMode() === 'admin') {
          portalModeRef.current = 'admin';
          setPortalModeState('admin');
        }
      } catch (err) {
        console.error('Error resolving URL route:', err);
        setExamRouteError('Unable to load examination details. Please check your connection and retry.');
      } finally {
        setIsResolvingExamRoute(false);
      }
    };

    resolveUrlRoute();
    window.addEventListener('popstate', resolveUrlRoute);
    return () => window.removeEventListener('popstate', resolveUrlRoute);
  }, [routeRetryTick]);

  // Sync to localStorage
  useEffect(() => { saveToStorage('settings', settings); }, [settings]);
  useEffect(() => { saveToStorage('users', users); }, [users]);
  useEffect(() => { saveToStorage('batches', batches); }, [batches]);
  useEffect(() => { saveToStorage('teachers', teachers); }, [teachers]);
  useEffect(() => { saveToStorage('questions', questions, { skipIdb: !idbHydratedRef.current }); }, [questions]);
  useEffect(() => { saveToStorage('folders', folders); }, [folders]);
  useEffect(() => { saveToStorage('exams', exams, { skipIdb: !idbHydratedRef.current }); }, [exams]);
  useEffect(() => { saveToStorage('attempts', attempts); }, [attempts]);
  useEffect(() => { saveToStorage('attendance', attendance); }, [attendance]);
  useEffect(() => { saveToStorage('studyMaterials', studyMaterials); }, [studyMaterials]);
  useEffect(() => { saveToStorage('notifications', notifications); }, [notifications]);
  useEffect(() => { saveToStorage('courses', courses); }, [courses]);
  useEffect(() => { saveToStorage('testSeries', testSeries); }, [testSeries]);
  useEffect(() => {
    saveToStorage('payments', payments);
    try {
      localStorage.setItem('gyansai_payment_approvals_v1', JSON.stringify(payments));
    } catch {}
  }, [payments]);
  useEffect(() => { writeAdminAuthFlag(isAdminAuthenticated); }, [isAdminAuthenticated]);

  // Synchronize persisted students, IndexedDB full-res images, backend disk store, and public Firestore exams on mount
  useEffect(() => {
    const mergeRemoteExamsAndQuestions = (remoteExams: Exam[]) => {
      if (!Array.isArray(remoteExams) || remoteExams.length === 0) return;
      remoteExams = filterDeleted('exams', remoteExams);
      if (remoteExams.length === 0) return;
      const allRemoteQs: Question[] = [];
      remoteExams.forEach((ex: Exam) => {
        if (Array.isArray(ex?.questions)) {
          filterDeleted('questions', ex.questions).forEach((q: Question) => {
            if (q && q.id) allRemoteQs.push(q);
          });
        }
      });
      if (allRemoteQs.length > 0) {
        setQuestions(prev => {
          const map = new Map(prev.map(q => [q.id, q]));
          allRemoteQs.forEach(q => {
            const existing = map.get(q.id);
            map.set(q.id, existing ? mergeQuestionRecord(existing, q) : q);
          });
          const mergedQs = Array.from(map.values());
          questionsRef.current = mergedQs;
          saveToStorage('questions', mergedQs);
          return mergedQs;
        });
      }

      setExams(prev => {
        const next = [...prev];
        remoteExams.forEach((ex: Exam) => {
          if (getDeletedIds('exams').has(ex.id)) return;
          if (!ex || (!ex.id && !ex.code)) return;
          const idx = next.findIndex(
            item =>
              (ex.id && item.id.toLowerCase() === ex.id.toLowerCase()) ||
              (ex.code && item.code.toLowerCase() === ex.code.toLowerCase())
          );
          if (idx >= 0) {
            const existing = next[idx];
            next[idx] = {
              ...ex,
              ...existing,
              questions: mergeQuestionArrays(existing.questions, ex.questions) || existing.questions,
              sections: (existing.sections && existing.sections.length > 0 && existing.sections.some(s => (s.questionIds || []).length > 0))
                ? existing.sections
                : ex.sections
            };
          } else {
            next.unshift(ex);
          }
        });
        examsRef.current = next;
        saveToStorage('exams', next);
        return next;
      });
    };

    // 0. Hydrate full-resolution images & exams from IndexedDB (bypasses 5MB localStorage limit)
    ensureIdbHydrated();

    // 1. Sync remote students & exams from local Express backend ONLY when running on dev/node host
    if (isLocalBackendApiAvailable()) {
      fetch('/api/sync-student')
        .then(res => safeParseJsonResponse(res))
        .then(json => {
          if (json && json.success && Array.isArray(json.data) && json.data.length > 0) {
            setUsers(prev => {
              const map = new Map(prev.map(u => [u.id, u]));
              json.data.forEach((stu: User) => {
                if (stu && stu.id && !getDeletedIds('users').has(stu.id)) {
                  map.set(stu.id, { ...stu, ...(map.get(stu.id) || {}) });
                }
              });
              const merged = Array.from(map.values());
              saveToStorage('users', merged);
              return merged;
            });
          }
        })
        .catch(() => {});

      fetch('/api/sync-exam')
        .then(res => safeParseJsonResponse(res))
        .then(json => {
          if (json && json.success && Array.isArray(json.data) && json.data.length > 0) {
            mergeRemoteExamsAndQuestions(json.data);
          }
        })
        .catch(() => {});
    }

    // 3. Hydrate public exams & synced portal catalog/settings from Cloud with ZERO login required
    if (!hasExamRouteInLocation()) {
      fetchAllPublicExamsFromFirestore()
        .then(publicExams => {
          if (publicExams.length > 0) {
            mergeRemoteExamsAndQuestions(publicExams);
          }
        })
        .catch(() => {});

      supabaseFetchPublicPortalConfig()
        .then(pubCfg => {
          if (!pubCfg) return;
          if (pubCfg.portal_settings && typeof pubCfg.portal_settings === 'object') {
            setSettings(prev => {
              const merged = { ...prev, ...pubCfg.portal_settings };
              saveToStorage('settings', merged);
              return merged;
            });
          }
          if (Array.isArray(pubCfg.courses) && pubCfg.courses.length > 0) {
            const next = filterDeleted('courses', pubCfg.courses);
            setCourses(next);
            saveToStorage('courses', next);
          }
          if (Array.isArray(pubCfg.test_series) && pubCfg.test_series.length > 0) {
            const next = filterDeleted('testSeries', pubCfg.test_series);
            setTestSeries(next);
            saveToStorage('testSeries', next);
          }
          if (Array.isArray(pubCfg.batches) && pubCfg.batches.length > 0) {
            const next = filterDeleted('batches', pubCfg.batches);
            setBatches(next);
            saveToStorage('batches', next);
          }
          if (Array.isArray(pubCfg.study_materials) && pubCfg.study_materials.length > 0) {
            const next = filterDeleted('studyMaterials', pubCfg.study_materials);
            setStudyMaterials(next);
            saveToStorage('studyMaterials', next);
          }
          if (Array.isArray(pubCfg.notifications) && pubCfg.notifications.length > 0) {
            const next = filterDeleted('notifications', pubCfg.notifications);
            setNotifications(next);
            saveToStorage('notifications', next);
          }
        })
        .catch(() => {});
    }
  }, []);

  // Dynamically sync browser tab favicon with custom logo/favicon
  useEffect(() => {
    try {
      const fav = settings?.faviconUrl || settings?.logoUrl;
      if (fav) {
        let link = document.querySelector("link[rel*='icon']") as HTMLLinkElement | null;
        if (!link) {
          link = document.createElement('link');
          link.rel = 'shortcut icon';
          document.head.appendChild(link);
        }
        link.href = fav;
      }
    } catch {
      // ignore in SSR / environments without document
    }
  }, [settings?.faviconUrl, settings?.logoUrl]);

  const showToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    const rawMsg: unknown = message;
    let safeMessage = 'Operation completed.';
    if (typeof rawMsg === 'string') {
      safeMessage = rawMsg.trim() === '[object Object]' ? 'Cloud sync error occurred. Please retry.' : rawMsg;
    } else if (rawMsg && typeof rawMsg === 'object') {
      const obj = rawMsg as Record<string, unknown>;
      safeMessage =
        (typeof obj.message === 'string' && obj.message) ||
        (typeof obj.error === 'string' && obj.error) ||
        'Cloud sync error occurred. Please retry.';
    } else if (rawMsg !== undefined && rawMsg !== null) {
      safeMessage = String(rawMsg);
    }
    const id = 'toast-' + Math.random().toString(36).substring(2, 9);
    setToasts(prev => {
      if (prev.some(t => t.type === type && t.message === safeMessage)) {
        return prev;
      }
      return [...prev.slice(-3), { id, message: safeMessage, type }];
    });
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  };

  const removeToast = (id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  const updateSettings = (newSettings: Partial<InstituteSettings>) => {
    setSettings(prev => {
      const next = { ...prev, ...newSettings };
      if (isVerifiedAdminSignedIn()) {
        syncPortalSettingsToFirestore(next).catch(() => {});
        if (newSettings.adminPassword && newSettings.adminPassword.trim().length >= 6) {
          supabaseUpdateAdminPasscode(newSettings.adminPassword.trim())
            .then(res => {
              if (res.persistedInCloud) {
                setCloudSessionMeta(m => ({ ...m, passwordConfigured: true, needsPasswordClaim: false }));
              }
            })
            .catch(() => {});
        }
      }
      return next;
    });
    showToast('Institute settings saved successfully!');
  };

  const addUser = (userData: Omit<User, 'id'>): User => {
    const newUser: User = {
      ...userData,
      id: 'usr-' + Date.now(),
      joinedDate: new Date().toISOString().split('T')[0]
    };
    setUsers(prev => [newUser, ...prev]);
    showToast(`User ${newUser.name} added successfully.`);
    return newUser;
  };

  const updateUser = (id: string, data: Partial<User>) => {
    setUsers(prev => prev.map(u => u.id === id ? { ...u, ...data } : u));
    if (currentUser.id === id) {
      setCurrentUser(prev => ({ ...prev, ...data }));
    }
    showToast('User record updated.');
  };

  const deleteUser = (id: string) => {
    const targetUser = users.find(u => u.id === id);
    markDeleted('users', id);
    setUsers(prev => {
      const next = prev.filter(u => u.id !== id);
      saveToStorage('users', next);
      return next;
    });
    if (targetUser) {
      setAttempts(prev => {
        const removed = prev.filter(a => a.studentId === id || a.studentName.toLowerCase() === targetUser.name.toLowerCase());
        markDeleted('attempts', ...removed.map(a => a.id));
        const next = prev.filter(a => a.studentId !== id && a.studentName.toLowerCase() !== targetUser.name.toLowerCase());
        saveToStorage('attempts', next);
        return next;
      });
    }
    showToast(`Student ${targetUser?.name || ''} deleted.`);
  };

  const addBatch = (batchData: Omit<Batch, 'id'>) => {
    const newBatch: Batch = {
      ...batchData,
      id: 'batch-' + Date.now()
    };
    setBatches(prev => [newBatch, ...prev]);
    showToast(`Batch "${newBatch.name}" created successfully.`);
  };

  const updateBatch = (id: string, data: Partial<Batch>) => {
    setBatches(prev => prev.map(b => b.id === id ? { ...b, ...data } : b));
    showToast('Batch updated.');
  };

  const deleteBatch = (id: string) => {
    markDeleted('batches', id);
    setBatches(prev => prev.filter(b => b.id !== id));
    showToast('Batch deleted.');
  };

  const addTeacher = (teacherData: Omit<Teacher, 'id'>) => {
    const newTeacher: Teacher = {
      ...teacherData,
      id: 'teacher-' + Date.now()
    };
    setTeachers(prev => [newTeacher, ...prev]);
    showToast(`Faculty "${newTeacher.name}" added successfully.`);
  };

  const updateTeacher = (id: string, data: Partial<Teacher>) => {
    setTeachers(prev => prev.map(t => t.id === id ? { ...t, ...data } : t));
    showToast('Faculty updated.');
  };

  const deleteTeacher = (id: string) => {
    markDeleted('teachers', id);
    setTeachers(prev => prev.filter(t => t.id !== id));
    showToast('Faculty removed.');
  };

  const buildNormalizedQuestion = (
    qData: Omit<Question, 'id' | 'createdAt'>,
    indexOffset = 0
  ): Question => {
    const resolvedImg = getQuestionImageSrc(qData) || undefined;
    const resolvedPath = normalizeQuestionImageUrl(qData.questionImagePath) || undefined;
    const resolvedQType = resolveQuestionType({
      ...qData,
      questionImageUrl: resolvedImg,
      imageUrl: resolvedImg,
      questionImagePath: resolvedPath
    });
    const posMarks = qData.marks ?? qData.marksPositive ?? 4;
    const rawNeg =
      qData.negativeMarks !== undefined
        ? Number(qData.negativeMarks)
        : qData.marksNegative !== undefined
        ? Number(qData.marksNegative)
        : -1;
    const negMarks = !Number.isFinite(rawNeg) ? -1 : rawNeg === 0 ? 0 : rawNeg;
    return sanitizeQuestionRecord({
      ...qData,
      id: `q-${Date.now()}-${indexOffset}-${Math.random().toString(36).substring(2, 6)}`,
      chapter: qData.chapter || qData.topic,
      marks: posMarks,
      negativeMarks: negMarks,
      marksPositive: posMarks,
      marksNegative: negMarks,
      questionType: resolvedQType,
      questionText: resolvedQType === 'image' && isPlaceholderQuestionText(qData.questionText) ? '' : (qData.questionText || ''),
      questionImageUrl: resolvedImg,
      imageUrl: resolvedImg,
      ...(resolvedPath ? { questionImagePath: resolvedPath } : {}),
      createdAt: new Date().toISOString().split('T')[0]
    });
  };

  const addQuestion = (qData: Omit<Question, 'id' | 'createdAt'>): Question => {
    const newQ = buildNormalizedQuestion(qData, 0);
    const nextQuestions = [newQ, ...questionsRef.current];
    questionsRef.current = nextQuestions;
    saveToStorage('questions', nextQuestions);
    setQuestions(nextQuestions);
    showToast(`Question ${newQ.code} added to Question Bank.`);
    return newQ;
  };

  const addQuestionsBatch = (qsData: Omit<Question, 'id' | 'createdAt'>[]): Question[] => {
    if (!qsData || qsData.length === 0) return [];
    const createdList = qsData.map((qData, idx) => buildNormalizedQuestion(qData, idx));
    const nextQuestions = [...createdList, ...questionsRef.current];
    questionsRef.current = nextQuestions;
    saveToStorage('questions', nextQuestions);
    setQuestions(nextQuestions);
    return createdList;
  };

  const updateQuestion = (id: string, data: Partial<Question>) => {
    const applyQUpdate = (q: Question): Question => {
      const mergedRaw: Question = { ...q, ...data };
      const resolvedImg =
        data.questionImageUrl === undefined && data.imageUrl === undefined
          ? getQuestionImageSrc(q) || undefined
          : (getQuestionImageSrc(data) || undefined);
      const resolvedPath =
        data.questionImagePath === undefined
          ? normalizeQuestionImageUrl(q.questionImagePath) || undefined
          : normalizeQuestionImageUrl(data.questionImagePath) || undefined;
      const qType = data.questionType || resolveQuestionType({
        ...mergedRaw,
        questionImageUrl: resolvedImg,
        imageUrl: resolvedImg,
        questionImagePath: resolvedPath
      });
      return sanitizeQuestionRecord({
        ...mergedRaw,
        chapter: mergedRaw.chapter || mergedRaw.topic,
        marks: mergedRaw.marks ?? mergedRaw.marksPositive ?? 4,
        negativeMarks: mergedRaw.negativeMarks ?? mergedRaw.marksNegative ?? -1,
        questionType: qType,
        questionImageUrl: resolvedImg,
        imageUrl: resolvedImg,
        questionImagePath: resolvedPath
      });
    };

    const nextQuestions = questionsRef.current.map(q => (q.id === id ? applyQUpdate(q) : q));
    questionsRef.current = nextQuestions;
    saveToStorage('questions', nextQuestions);
    setQuestions(nextQuestions);

    const syncedExams: Exam[] = [];
    const nextExams = examsRef.current.map(ex => {
      if (!ex.questions || !ex.questions.some(q => q.id === id)) return ex;
      const updatedEx: Exam = {
        ...ex,
        questions: ex.questions.map(q => (q.id === id ? applyQUpdate(q) : q))
      };
      syncedExams.push(updatedEx);
      return updatedEx;
    });
    examsRef.current = nextExams;
    saveToStorage('exams', nextExams);
    setExams(nextExams);

    syncedExams.forEach(updatedEx => {
      if (isLocalBackendApiAvailable()) {
        try {
          fetch('/api/sync-exam', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatedEx)
          }).catch(() => {});
        } catch {}
      }
      syncExamAndQuestionsToFirestore(updatedEx, updatedEx.questions || nextQuestions).catch(() => {});
    });

    showToast('Question updated.');
  };

  const deleteQuestion = (id: string) => {
    const targetQuestion = questionsRef.current.find(q => q.id === id);
    markDeleted('questions', id, targetQuestion?.code || '');
    const next = questionsRef.current.filter(q => q.id !== id);
    questionsRef.current = next;
    saveToStorage('questions', next);
    setQuestions(next);
    showToast('Question deleted.');
  };

  const deleteQuestionsBulk = (ids: string[]): number => {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;
    const idSet = new Set(uniqueIds);
    const toRemove = questionsRef.current.filter(q => idSet.has(q.id));
    if (toRemove.length === 0) return 0;
    const tombstoneIds: string[] = [];
    toRemove.forEach(q => {
      if (q.id) tombstoneIds.push(q.id);
      if (q.code) tombstoneIds.push(q.code);
    });
    markDeleted('questions', ...tombstoneIds);
    const next = questionsRef.current.filter(q => !idSet.has(q.id));
    questionsRef.current = next;
    saveToStorage('questions', next);
    setQuestions(next);
    showToast(`Deleted ${toRemove.length} question${toRemove.length === 1 ? '' : 's'} from Question Bank.`);
    return toRemove.length;
  };

  const importQuestions = (newQuestions: Question[]) => {
    setQuestions(prev => {
      const next = [...newQuestions, ...prev];
      saveToStorage('questions', next);
      return next;
    });
    showToast(`${newQuestions.length} questions imported successfully!`);
  };

  const addFolder = (fData: Omit<ExamFolder, 'id' | 'createdAt' | 'examCount'>): ExamFolder => {
    const newFolder: ExamFolder = {
      ...fData,
      id: 'folder-' + Date.now(),
      examCount: 0,
      createdAt: new Date().toISOString().split('T')[0]
    };
    setFolders(prev => {
      const next = [newFolder, ...prev];
      saveToStorage('folders', next);
      return next;
    });
    syncFolderToFirestore(newFolder).catch(() => {});
    showToast(`Exam folder "${newFolder.name}" created.`);
    return newFolder;
  };

  const updateFolder = (id: string, data: Partial<ExamFolder>) => {
    setFolders(prev => prev.map(f => {
      if (f.id === id) {
        const updated = { ...f, ...data };
        syncFolderToFirestore(updated).catch(() => {});
        return updated;
      }
      return f;
    }));
    showToast('Folder updated.');
  };

  const deleteFolder = (id: string) => {
    markDeleted('folders', id);
    const next = foldersRef.current.filter(f => f.id !== id);
    foldersRef.current = next;
    saveToStorage('folders', next);
    setFolders(next);
    deleteFolderFromFirestore(id).catch(err => {
      const info = classifyFirestoreSyncError(err);
      showToast(info.userMessage || 'Folder deleted locally, but cloud deletion failed.', 'error');
    });
    showToast('Folder deleted.');
  };

  const addExam = (eData: Omit<Exam, 'id' | 'createdAt'>): Exam => {
    const newExamId = 'exam-' + Date.now();
    const currentQs = questionsRef.current;
    let finalQuestions = eData.questions || [];
    if (finalQuestions.length === 0 && eData.sections && eData.sections.length > 0) {
      const qIds = eData.sections.flatMap(s => s.questionIds || []);
      finalQuestions = currentQs.filter(q => qIds.includes(q.id) || qIds.includes(q.code));
    }
    finalQuestions = finalQuestions.map(q =>
      mergeQuestionRecord(
        { ...q, examId: newExamId },
        currentQs.find(bq => bq.id === q.id || bq.code === q.code)
      )
    );

    const autoMeta = getAutoFolderMeta({
      targetClass: eData.targetClass,
      examCategory: eData.examCategory,
      title: eData.title,
      folderName: eData.folderName
    });
    const hasExplicitCustomFolder =
      Boolean(eData.folderId) && !isSystemOrLegacyFolderId(eData.folderId);

    const newExam: Exam = {
      ...eData,
      targetClass: eData.targetClass || autoMeta.classFolder,
      examCategory: eData.examCategory || autoMeta.examCategory,
      folderId: hasExplicitCustomFolder ? eData.folderId : autoMeta.folderId,
      folderName: hasExplicitCustomFolder
        ? (eData.folderName || autoMeta.folderName)
        : autoMeta.folderName,
      questions: finalQuestions,
      id: newExamId,
      createdAt: new Date().toISOString().split('T')[0]
    };
    const nextExams = [newExam, ...examsRef.current];
    examsRef.current = nextExams;
    saveToStorage('exams', nextExams);
    setExams(nextExams);

    if (newExam.folderId) {
      setFolders(prev => prev.map(f => f.id === newExam.folderId ? { ...f, examCount: f.examCount + 1 } : f));
    }
    if (isLocalBackendApiAvailable()) {
      try {
        fetch('/api/sync-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newExam)
        }).catch(() => {});
      } catch {}
    }
    if (isVerifiedAdminSignedIn()) {
      setIsCloudSyncing(true);
      syncExamAndQuestionsToFirestore(newExam, [...currentQs, ...finalQuestions])
        .then(res => {
          applyUploadedImageUrls(res.uploadedImageUrls);
          if (res.failedCount > 0) {
            showToast(
              `Cloud sync warning: ${res.syncedCount}/${res.totalCount} questions synced (${res.failedCount} failed).`,
              'error'
            );
          } else if (res.totalCount > 0) {
            showToast(`✓ Cloud Synced: All ${res.syncedCount}/${res.totalCount} questions & images are LIVE!`);
          }
        })
        .catch(err => {
          const info = classifyFirestoreSyncError(err);
          console.warn('addExam cloud sync error:', info.kind, info.rawMessage);
          if (info.fatal) showToast(info.userMessage, 'error');
        })
        .finally(() => setIsCloudSyncing(false));
    }
    showToast(`Exam "${newExam.title}" created successfully!`);
    return newExam;
  };

  const attachQuestionsToExam = async (
    qsToAttach: Question[],
    examId: string,
    onProgress?: (done: number, total: number) => void
  ): Promise<ExamSyncResult | null> => {
    if (!qsToAttach || qsToAttach.length === 0) return null;
    let updatedTargetExam: Exam | null = null;
    const nextExams = examsRef.current.map(e => {
      if (e.id.toLowerCase() !== examId.toLowerCase() && e.code.toLowerCase() !== examId.toLowerCase()) {
        return e;
      }
      const existingQs: Question[] = Array.isArray(e.questions) ? e.questions.map(sanitizeQuestionRecord) : [];
      qsToAttach.forEach(q => {
        const bankMatch = questionsRef.current.find(bq => bq.id === q.id || (q.code && bq.code === q.code));
        const enrichedQ = sanitizeQuestionRecord(mergeQuestionRecord({ ...q, examId: e.id }, bankMatch));
        const existingQIdx = existingQs.findIndex(item => item.id === enrichedQ.id || (enrichedQ.code && item.code === enrichedQ.code));
        if (existingQIdx >= 0) {
          existingQs[existingQIdx] = enrichedQ;
        } else {
          existingQs.push(enrichedQ);
        }
      });

      const orderedQs = sortQuestionsBySequenceIfNumbered(existingQs);
      const existingSecIds = (e.sections && e.sections.length > 0)
        ? e.sections.flatMap(s => s.questionIds || [])
        : [];
      const mergedIds = Array.from(new Set([...orderedQs.map(item => item.id), ...existingSecIds]));

      const posMarks = e.positiveMarks || 4;
      const rawNeg = e.negativeMarks !== undefined ? Number(e.negativeMarks) : -1;
      const negMarks = !Number.isFinite(rawNeg) ? -1 : rawNeg === 0 ? 0 : (rawNeg > 0 ? -rawNeg : rawNeg);

      updatedTargetExam = {
        ...e,
        questions: orderedQs,
        sections: [
          {
            id: (e.sections && e.sections[0]?.id) || 'sec-1',
            name: (e.sections && e.sections[0]?.name) || `Mathematics Section (Class ${e.targetClass || '11th'})`,
            subject: 'Mathematics',
            questionIds: mergedIds,
            instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
          }
        ],
        totalMarks: mergedIds.length * posMarks
      };
      return updatedTargetExam;
    });

    examsRef.current = nextExams;
    saveToStorage('exams', nextExams);
    setExams(nextExams);

    if (updatedTargetExam) {
      const syncedExam: Exam = updatedTargetExam;
      if (isLocalBackendApiAvailable()) {
        try {
          fetch('/api/sync-exam', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(syncedExam)
          }).catch(() => {});
        } catch {}
      }
      if (isVerifiedAdminSignedIn()) {
        setIsCloudSyncing(true);
        try {
          const res = await syncExamAndQuestionsToFirestore(
            syncedExam,
            [...questionsRef.current, ...(syncedExam.questions || [])].map(sanitizeQuestionRecord),
            onProgress
          );
          applyUploadedImageUrls(res.uploadedImageUrls);
          if (res.failedCount > 0) {
            showToast(
              `Cloud sync partial: ${res.syncedCount}/${res.totalCount} questions synced (${res.failedCount} failed).`,
              'error'
            );
          } else if (res.totalCount > 0) {
            showToast(`✓ Cloud Synced: ${res.syncedCount}/${res.totalCount} questions live for "${syncedExam.title}"!`);
          }
          return res;
        } catch (err) {
          const info = classifyFirestoreSyncError(err);
          console.warn('attachQuestionsToExam cloud sync error:', info.kind, info.rawMessage);
          showToast(info.userMessage || 'Cloud sync failed. Click Sync Cloud to retry.', 'error');
          return null;
        } finally {
          setIsCloudSyncing(false);
        }
      }
    }
    return null;
  };

  const attachQuestionToExam = (q: Question, examId: string) => {
    attachQuestionsToExam([q], examId);
  };

  const updateExam = (id: string, data: Partial<Exam>) => {
    let updatedExamObj: Exam | null = null;
    const currentQs = questionsRef.current;
    const nextExams = examsRef.current.map(e => {
      if (e.id !== id) return e;
      const updated: Exam = { ...e, ...data };
      if (data.status !== undefined && data.isPublic === undefined) {
        updated.isPublic = data.status === 'Live' || data.status === 'Active' || data.status === 'Published';
      }
      if (data.targetClass !== undefined || data.examCategory !== undefined) {
        const autoMeta = getAutoFolderMeta({
          targetClass: updated.targetClass,
          examCategory: updated.examCategory,
          title: updated.title,
          folderName: updated.folderName
        });
        const explicitCustomProvided =
          data.folderId !== undefined && !isSystemOrLegacyFolderId(data.folderId);
        if (!explicitCustomProvided && isSystemOrLegacyFolderId(updated.folderId)) {
          updated.folderId = autoMeta.folderId;
          updated.folderName = autoMeta.folderName;
        }
      }
      if (data.sections && (!data.questions || data.questions.length === 0)) {
        const qIds = data.sections.flatMap(s => s.questionIds || []);
        const attached = qIds.map(qId => {
          const bankQ = currentQs.find(q => q.id === qId || q.code === qId);
          const embeddedQ = e.questions?.find(q => q.id === qId || q.code === qId);
          return bankQ || embeddedQ ? mergeQuestionRecord(embeddedQ || bankQ!, bankQ) : null;
        }).filter(Boolean) as Question[];
        if (attached.length > 0) {
          updated.questions = attached;
        } else if (qIds.length === 0) {
          updated.questions = [];
        }
      }
      updatedExamObj = updated;
      return updated;
    });

    examsRef.current = nextExams;
    saveToStorage('exams', nextExams);
    setExams(nextExams);

    if (updatedExamObj) {
      const targetExam: Exam = updatedExamObj;
      if (isLocalBackendApiAvailable()) {
        try {
          fetch('/api/sync-exam', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(targetExam)
          }).catch(() => {});
        } catch {}
      }
      if (isVerifiedAdminSignedIn()) {
        setIsCloudSyncing(true);
        syncExamAndQuestionsToFirestore(targetExam, [...currentQs, ...(targetExam.questions || [])])
          .then(res => {
            applyUploadedImageUrls(res.uploadedImageUrls);
            if (res.failedCount > 0) {
              showToast(
                `Cloud sync partial: ${res.syncedCount}/${res.totalCount} questions synced (${res.failedCount} failed).`,
                'error'
              );
            } else if (data.questions || data.sections) {
              showToast(`✓ Cloud Synced: ${res.syncedCount}/${res.totalCount} questions live on public links!`);
            }
          })
          .catch(err => {
            const info = classifyFirestoreSyncError(err);
            console.warn('updateExam cloud sync error:', info.kind, info.rawMessage);
            if (info.fatal) showToast(info.userMessage, 'error');
          })
          .finally(() => setIsCloudSyncing(false));
      }
    }
    showToast('Exam updated.');
  };

  const deleteExam = (id: string) => {
    const targetExam = examsRef.current.find(e => e.id === id);
    markDeleted('exams', id, targetExam?.code || '');
    const next = examsRef.current.filter(e => e.id !== id);
    examsRef.current = next;
    saveToStorage('exams', next);
    setExams(next);
    deleteExamFromFirestore(id).catch(err => {
      const info = classifyFirestoreSyncError(err);
      showToast(info.userMessage || 'Exam deleted locally, but cloud deletion failed.', 'error');
    });
    showToast('Exam deleted.');
  };

  const recordAttempt = (attData: Omit<ExamAttempt, 'id'>): ExamAttempt => {
    const newAtt: ExamAttempt = {
      ...attData,
      id: 'att-' + Date.now()
    };
    setAttempts(prev => [newAtt, ...prev]);
    submitAttemptToFirestore(newAtt).catch(() => {});
    showToast(`Exam submitted! Score: ${newAtt.totalScore}/${newAtt.maxScore}`);
    return newAtt;
  };

  const updateAttempt = (id: string, data: Partial<ExamAttempt>) => {
    setAttempts(prev => prev.map(a => a.id === id ? { ...a, ...data } : a));
    showToast('Submission updated.');
  };

  const deleteAttempt = (id: string) => {
    markDeleted('attempts', id);
    setAttempts(prev => prev.filter(a => a.id !== id));
    deleteAttemptFromFirestore(id).catch(() => {});
    showToast('Attempt record removed.');
  };

  const saveAttendance = (batchId: string, date: string, records: AttendanceRecord['records']) => {
    const newRec: AttendanceRecord = {
      id: 'att-rec-' + Date.now(),
      batchId,
      date,
      records
    };
    setAttendance(prev => {
      const filtered = prev.filter(r => !(r.batchId === batchId && r.date === date));
      return [newRec, ...filtered];
    });
    showToast(`Attendance marked for ${records.length} students on ${date}.`);
  };

  const addStudyMaterial = (matData: Omit<StudyMaterial, 'id' | 'uploadedAt' | 'downloadCount'>) => {
    const newMat: StudyMaterial = {
      ...matData,
      id: 'mat-' + Date.now(),
      uploadedAt: new Date().toISOString().split('T')[0],
      downloadCount: 0
    };
    setStudyMaterials(prev => {
      const next = [newMat, ...prev];
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('study_materials', next).catch(() => {});
      return next;
    });
    showToast(`Study material "${newMat.title}" uploaded.`);
  };

  const deleteStudyMaterial = (id: string) => {
    markDeleted('studyMaterials', id);
    setStudyMaterials(prev => {
      const next = prev.filter(m => m.id !== id);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('study_materials', next).catch(() => {});
      return next;
    });
    showToast('Study material deleted.');
  };

  const addNotification = (notifData: Omit<NotificationItem, 'id' | 'createdAt'>) => {
    const newNotif: NotificationItem = {
      ...notifData,
      id: 'notif-' + Date.now(),
      createdAt: new Date().toLocaleString()
    };
    setNotifications(prev => {
      const next = [newNotif, ...prev];
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('notifications', next).catch(() => {});
      return next;
    });
    showToast('Notification published to students.');
  };

  const deleteNotification = (id: string) => {
    markDeleted('notifications', id);
    setNotifications(prev => {
      const next = prev.filter(n => n.id !== id);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('notifications', next).catch(() => {});
      return next;
    });
    showToast('Notification removed.');
  };

  const addCourse = (courseData: Omit<Course, 'id' | 'enrolledCount'>) => {
    const newCourse: Course = {
      ...courseData,
      id: 'crs-' + Date.now(),
      enrolledCount: 0
    };
    setCourses(prev => {
      const next = [newCourse, ...prev];
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('courses', next).catch(() => {});
      return next;
    });
    showToast(`Course "${newCourse.title}" created.`);
  };

  const updateCourse = (id: string, data: Partial<Course>) => {
    setCourses(prev => {
      const next = prev.map(c => c.id === id ? { ...c, ...data } : c);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('courses', next).catch(() => {});
      return next;
    });
    showToast('Course updated.');
  };

  const deleteCourse = (id: string) => {
    markDeleted('courses', id);
    setCourses(prev => {
      const next = prev.filter(c => c.id !== id);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('courses', next).catch(() => {});
      return next;
    });
    showToast('Course deleted.');
  };

  const addTestSeries = (tsData: Omit<TestSeries, 'id' | 'enrolledCount'>) => {
    const newTS: TestSeries = {
      ...tsData,
      id: 'ts-' + Date.now(),
      enrolledCount: 0
    };
    setTestSeries(prev => {
      const next = [newTS, ...prev];
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('test_series', next).catch(() => {});
      return next;
    });
    showToast(`Test Series "${newTS.title}" created.`);
  };

  const updateTestSeries = (id: string, data: Partial<TestSeries>) => {
    setTestSeries(prev => {
      const next = prev.map(t => t.id === id ? { ...t, ...data } : t);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('test_series', next).catch(() => {});
      return next;
    });
    showToast('Test Series updated.');
  };

  const deleteTestSeries = (id: string) => {
    markDeleted('testSeries', id);
    setTestSeries(prev => {
      const next = prev.filter(t => t.id !== id);
      if (isVerifiedAdminSignedIn()) syncPortalCatalogToFirestore('test_series', next).catch(() => {});
      return next;
    });
    showToast('Test series deleted.');
  };

  const addPayment = (pData: Omit<PaymentTransaction, 'id' | 'receiptNo' | 'date'>): PaymentTransaction => {
    const receiptNo = `REC-GMI-2025-${(payments.length + 1).toString().padStart(3, '0')}`;
    const newPay: PaymentTransaction = {
      ...pData,
      id: 'pay-' + Date.now(),
      receiptNo,
      date: new Date().toLocaleString()
    };
    setPayments(prev => [newPay, ...prev]);
    showToast(`Payment of ₹${newPay.amount.toLocaleString()} recorded successfully!`);
    return newPay;
  };

  const verifyPayment = (id: string) => {
    setPayments(prev => prev.map(p => p.id === id ? { ...p, status: 'Verified' } : p));
    showToast('Payment verified successfully.');
  };

  const deletePayment = (id: string) => {
    markDeleted('payments', id);
    setPayments(prev => prev.filter(p => p.id !== id));
    showToast('Payment approval record deleted.');
  };

  const togglePaymentStatus = (id: string, reason?: string) => {
    setPayments(prev => prev.map(p => {
      if (p.id === id) {
        const isVerified = p.status === 'SUCCESS' || p.status === 'Verified' || p.status === 'Success';
        const nextStatus = isVerified ? 'REJECTED' : 'SUCCESS';
        return {
          ...p,
          status: nextStatus,
          actionTimestamp: nextStatus === 'SUCCESS' ? '✓ Verified' : '✕ Rejected',
          actionReason: nextStatus === 'SUCCESS' ? '' : (reason || 'Payment rejected by admin')
        };
      }
      return p;
    }));
    showToast('Payment status updated.');
  };

  const clearRejectedPayments = () => {
    const rejectedCount = payments.filter(p => p.status === 'REJECTED' || p.status === 'Failed').length;
    if (rejectedCount === 0) {
      showToast('No rejected payments to clear.');
      return;
    }
    markDeleted('payments', ...payments
      .filter(p => p.status === 'REJECTED' || p.status === 'Failed')
      .map(p => p.id));
    setPayments(prev => prev.filter(p => p.status !== 'REJECTED' && p.status !== 'Failed'));
    showToast(`Removed ${rejectedCount} rejected payment record(s).`);
  };

  const resetPaymentsToDefault = () => {
    setPayments(INITIAL_PAYMENTS);
    showToast('Reset payments ledger to default records.');
  };

  const startExamForStudent = (examId: string, studentOverride?: User) => {
    if (studentOverride) {
      setCurrentUser(studentOverride);
      try {
        sessionStorage.setItem('cbt_active_student', JSON.stringify(studentOverride));
      } catch {}
    }
    try {
      sessionStorage.setItem('cbt_active_taking_exam', examId);
    } catch {}
    setActiveExamIdForShare(null);
    setQuickJoinModalOpen(false);
    setActiveExamIdForCBT(examId);
    portalModeRef.current = 'taking_exam';
    setPortalModeState('taking_exam');
    try {
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch {}
  };

  const registerQuickJoinStudent = (data: {
    name: string;
    phone: string;
    targetClass: string;
    collegeName: string;
    rollNo?: string;
    username?: string;
    password?: string;
    examId?: string;
    examTitle?: string;
    email?: string;
  }): User => {
    setActiveExamIdForShare(null);
    const cleanPhone = (data.phone || '').trim().replace(/\D/g, '');
    const cleanName = (data.name || '').trim();
    const assignedRollNo = data.rollNo?.trim() || `GMI-QJ-${Math.floor(1000 + Math.random() * 9000)}`;
    const genUsername = data.username?.trim() || `g_${cleanPhone || Date.now().toString().slice(-6)}`;
    const genEmail = data.email?.trim() || `${cleanPhone || Date.now()}@quickjoin.gyansai.in`;
    const finalClass = data.targetClass.startsWith('Class') ? data.targetClass : `Class ${data.targetClass}`;

    let student = users.find(u =>
      (cleanPhone && u.phone && u.phone.replace(/\D/g, '') === cleanPhone) ||
      (u.username && u.username.toLowerCase() === genUsername.toLowerCase()) ||
      (genEmail && u.email && u.email.toLowerCase() === genEmail.toLowerCase())
    );

    let savedUser: User;
    if (student) {
      const updatedData: Partial<User> = {
        name: cleanName || student.name,
        phone: cleanPhone || student.phone,
        collegeName: (data.collegeName || '').trim() || student.collegeName,
        targetExam: `${finalClass} IIT-JEE / CET`,
        assignedExamId: data.examId || student.assignedExamId,
        assignedExamTitle: data.examTitle || student.assignedExamTitle,
        rollNo: data.rollNo?.trim() || student.rollNo || assignedRollNo,
        batchName: student.batchName || 'Quick Join Candidate'
      };
      savedUser = { ...student, ...updatedData };
      setUsers(prev => {
        const next = prev.map(u => u.id === student!.id ? savedUser : u);
        saveToStorage('users', next);
        return next;
      });
    } else {
      savedUser = {
        id: 'usr-' + Date.now(),
        name: cleanName,
        username: genUsername,
        password: data.password || 'gyansai123',
        email: genEmail,
        phone: cleanPhone,
        role: 'student',
        rollNo: assignedRollNo,
        targetExam: `${finalClass} IIT-JEE / CET`,
        collegeName: (data.collegeName || '').trim(),
        batchName: 'Quick Join Candidate',
        assignedExamId: data.examId,
        assignedExamTitle: data.examTitle,
        joinedDate: new Date().toISOString().split('T')[0]
      };
      setUsers(prev => {
        const next = [savedUser, ...prev];
        saveToStorage('users', next);
        return next;
      });
    }

    // Auto-sync student to server, disk storage, and Firestore for Admin Dashboard
    try {
      fetch('/api/sync-student', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedUser)
      }).catch(() => {});
    } catch {}
    submitPublicRegistrationToFirestore({
      id: savedUser.id,
      name: savedUser.name,
      phone: savedUser.phone || cleanPhone,
      targetClass: finalClass,
      collegeName: savedUser.collegeName || 'Open Candidate',
      rollNo: savedUser.rollNo,
      examId: data.examId,
      examTitle: data.examTitle
    }).catch(() => {});

    return savedUser;
  };

  const quickJoinAndStartExam = (
    name: string,
    phone: string,
    targetClassOrEmail: string,
    collegeNameOrTargetExam?: string,
    customRollNoOrExamCode?: string,
    examCodeOrIdParam?: string,
    optionalEmailParam?: string
  ) => {
    let targetClass = '11th';
    let collegeName = '';
    let customRollNo = '';
    let examCodeOrId = '';
    let email = '';

    if (examCodeOrIdParam !== undefined) {
      // Direct call: (name, phone, targetClass, collegeName, customRollNo, examCodeOrId, optionalEmail)
      targetClass = targetClassOrEmail || '11th';
      collegeName = collegeNameOrTargetExam || '';
      customRollNo = customRollNoOrExamCode || '';
      examCodeOrId = examCodeOrIdParam;
      email = optionalEmailParam || `${phone.replace(/\D/g, '') || Date.now()}@quickjoin.gyansai.in`;
    } else {
      // Legacy call: (name, phone, email, targetExam, examCodeOrId)
      email = targetClassOrEmail;
      targetClass = collegeNameOrTargetExam || '11th';
      examCodeOrId = customRollNoOrExamCode || '';
      collegeName = '';
    }

    const cleanPhone = phone.trim().replace(/\D/g, '');

    // Locate the exact target exam from code or ID first
    const allExams = examsRef.current.length > 0 ? examsRef.current : exams;
    const lookupShareId = examCodeOrId || activePublicExamId || activeExamIdForShare;
    const targetExamObj = lookupShareId
      ? allExams.find(
          e => e.id.toLowerCase() === lookupShareId.toLowerCase() ||
               e.code.toLowerCase() === lookupShareId.toLowerCase()
        )
      : allExams[0];

    if (!targetExamObj) {
      showToast('Assigned examination paper could not be loaded yet. Please retry.', 'error');
      return;
    }

    const student = registerQuickJoinStudent({
      name,
      phone: cleanPhone,
      targetClass,
      collegeName,
      rollNo: customRollNo,
      examId: targetExamObj.id,
      examTitle: targetExamObj.title,
      email
    });

    setActiveExamIdForShare(null);
    setCurrentUser(student);
    setQuickJoinModalOpen(false);
    startExamForStudent(targetExamObj.id, student);
  };

  const enterAdminConsole = (keepExistingTab = false) => {
    const adminUser = users.find(u => u.role === 'admin') || INITIAL_USERS[0];
    writeAdminConsoleLocked(false);
    setIsAdminAuthenticated(true);
    writeAdminAuthFlag(true);
    setCurrentUser(adminUser);
    setAdminLoginModalOpen(false);
    portalModeRef.current = 'admin';
    setPortalModeState('admin');
    writeSavedPortalMode('admin');
    if (!keepExistingTab) {
      setActiveAdminTab('Dashboard');
    }
    try {
      if (typeof window !== 'undefined' && !window.location.pathname.toLowerCase().includes('/admin')) {
        window.history.pushState({}, '', '/admin');
      }
    } catch {}
    return adminUser;
  };

  const restoreExistingDeviceCloudLink = async (): Promise<boolean> => {
    // 1. Check existing One-Time Firebase Google device link
    const fbUser = auth.currentUser;
    if (fbUser && fbUser.emailVerified && fbUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
      setFirebaseAdminEmail(fbUser.email);
      supabaseExchangeGoogleSession().catch(() => {});
      hydrateAndSyncAdminCloud().catch(() => {});
      return true;
    }
    // 2. Check existing One-Time 30-day server Cloud Sync session cookie
    if (await isSupabaseCloudEnabled()) {
      const status = await supabaseCheckSessionStatus().catch(() => null);
      if (status?.authenticated) {
        setFirebaseAdminEmail(status.email || ADMIN_EMAIL);
        hydrateAndSyncAdminCloud().catch(() => {});
        return true;
      }
    }
    if (isVerifiedAdminSignedIn()) {
      setFirebaseAdminEmail(prev => prev || ADMIN_EMAIL);
      hydrateAndSyncAdminCloud().catch(() => {});
      return true;
    }
    return false;
  };

  const loginAdmin = async (
    password: string,
    _emailOrUsername?: string
  ): Promise<{ success: boolean; error?: string; cloudConnected?: boolean; needsSetup?: boolean }> => {
    const trimmed = password.trim();
    const expectedPassword = (settings.adminPassword || 'admin123').trim();

    // 1. Try server-verified password login first so Cloud Sync connects automatically with ZERO Google sign-in!
    if (await isSupabaseCloudEnabled()) {
      const serverRes = await supabaseAdminPasswordLogin(trimmed);
      if (serverRes.success) {
        const email = serverRes.email || ADMIN_EMAIL;
        setFirebaseAdminEmail(email);
        setCloudSessionMeta(prev => ({ ...prev, passwordConfigured: true, needsPasswordClaim: false, authMethod: 'session' }));
        const adminUser = enterAdminConsole(false);
        hydrateAndSyncAdminCloud().catch(() => {});
        showToast(`Admin unlocked & Cloud Sync connected automatically! Welcome, ${adminUser.name}.`);
        return { success: true, cloudConnected: true };
      }
      // If server passcode IS configured and rejected the submitted password, do not allow fallback bypass
      if (!serverRes.needsSetup) {
        return {
          success: false,
          error: serverRes.error || 'Invalid administrator password. Please check your credentials.'
        };
      }
      // Server passcode not set yet: allow local password unlock and preserve any existing One-Time Device Cloud Link
      if (trimmed === expectedPassword) {
        const adminUser = enterAdminConsole(false);
        const alreadyLinked = await restoreExistingDeviceCloudLink();
        showToast(
          alreadyLinked
            ? `Welcome back, ${adminUser.name}! One-Time Cloud Sync is still active on this device.`
            : `Welcome, ${adminUser.name}! Link this device once or set a Cloud Passcode in Settings to auto-sync.`
        );
        return { success: true, cloudConnected: alreadyLinked, needsSetup: !alreadyLinked };
      }
      return {
        success: false,
        error: 'Invalid administrator password. Please check your credentials.'
      };
    }

    // 2. Local / Firestore mode password login — automatically keeps existing One-Time Google Cloud link intact!
    if (trimmed === expectedPassword) {
      const adminUser = enterAdminConsole(false);
      const alreadyLinked = await restoreExistingDeviceCloudLink();
      showToast(
        alreadyLinked
          ? `Welcome back, ${adminUser.name}! One-Time Cloud Sync is active on this device.`
          : `Admin access granted. Welcome, ${adminUser.name}!`
      );
      return { success: true, cloudConnected: alreadyLinked };
    }
    return {
      success: false,
      error: 'Invalid administrator password. Please check your credentials.'
    };
  };

  const signInAdminWithGoogle = async (): Promise<{
    success: boolean;
    error?: string;
    popupUnavailable?: boolean;
  }> => {
    const popupUnavailableMsg =
      'Google Sign-In popups are unavailable in this browser/preview window. Use your Cloud Sync Passcode below (or open the live site in a regular browser tab) to connect.';

    if (typeof window === 'undefined' || typeof window.open !== 'function') {
      const alreadyLinked = await restoreExistingDeviceCloudLink().catch(() => false);
      if (alreadyLinked) {
        return { success: true };
      }
      return {
        success: false,
        popupUnavailable: true,
        error: popupUnavailableMsg
      };
    }

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const email = (result.user.email || '').toLowerCase();
      if (email !== ADMIN_EMAIL.toLowerCase()) {
        await signOut(auth);
        return {
          success: false,
          error: `Please sign in with the authorized faculty account (${ADMIN_EMAIL}).`
        };
      }
      setFirebaseAdminEmail(result.user.email);
      // Issue persistent 30-day HttpOnly session cookie so this device stays connected automatically
      await supabaseExchangeGoogleSession().catch(() => {});
      enterAdminConsole(false);
      showToast('One-Time Cloud Sync connected! This device will stay synced automatically.');
      return { success: true };
    } catch (err: any) {
      const code = String(err?.code || '');
      const rawMsg = String(err?.message || '');
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      if (/window\.open\s+is\s+not\s+a\s+function/i.test(rawMsg) || /open.*not a function/i.test(rawMsg)) {
        const alreadyLinked = await restoreExistingDeviceCloudLink().catch(() => false);
        if (alreadyLinked) {
          return { success: true };
        }
        return {
          success: false,
          popupUnavailable: true,
          error: popupUnavailableMsg
        };
      }
      if (code === 'auth/unauthorized-domain') {
        return {
          success: false,
          error: `Domain "${host}" is not authorized for Google Sign-In. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains.`
        };
      }
      if (code === 'auth/popup-blocked') {
        return {
          success: false,
          popupUnavailable: true,
          error: 'Google Sign-In popup was blocked by your browser. Allow popups or use your Cloud Sync Passcode instead.'
        };
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return {
          success: false,
          error: 'Google Sign-In window was closed before completing. Please click Connect Cloud Sync again.'
        };
      }
      if (code === 'auth/network-request-failed') {
        return {
          success: false,
          error: 'Network error connecting to Google Auth. Check your internet connection or firewall and try again.'
        };
      }
      return {
        success: false,
        error: rawMsg || 'Google Sign-In was cancelled or failed.'
      };
    }
  };

  const generateDeviceSyncLink = async (
    ttlHours = 24
  ): Promise<{ success: boolean; url?: string; expiresAt?: string; error?: string }> => {
    const res = await supabaseMintDeviceLink(ttlHours);
    if (!res.success || !res.pairToken) {
      return { success: false, error: res.error || 'Connect Cloud Sync first to generate a device link.' };
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = `${origin}/?cloudpair=${encodeURIComponent(res.pairToken)}`;
    return { success: true, url, expiresAt: res.expiresAt };
  };

  const claimCloudPasscode = async (password: string): Promise<{ success: boolean; error?: string }> => {
    const res = await supabaseClaimAdminPasscode(password);
    if (!res.success) {
      return { success: false, error: res.error || 'Could not set Cloud Sync passcode.' };
    }
    const email = res.email || ADMIN_EMAIL;
    setFirebaseAdminEmail(email);
    setCloudSessionMeta(prev => ({ ...prev, passwordConfigured: true, needsPasswordClaim: false, authMethod: 'session' }));
    setSettings(prev => ({ ...prev, adminPassword: password.trim() }));
    enterAdminConsole(true);
    hydrateAndSyncAdminCloud().catch(() => {});
    showToast('One-Time Cloud Sync passcode saved! Any admin device can now sync using this password (no Google login needed).');
    return { success: true };
  };

  const revokeOtherDevices = async (): Promise<{ success: boolean; error?: string }> => {
    const res = await supabaseRevokeAllDevices();
    if (!res.success) {
      return { success: false, error: res.error || 'Failed to revoke other devices.' };
    }
    showToast(
      res.revokedAcrossDevices
        ? 'All other paired devices have been signed out.'
        : 'Current session refreshed. Run supabase-schema.sql once to enable global device revocation.'
    );
    return { success: true };
  };

  const logoutAdmin = () => {
    // Lock & exit Admin Console while PRESERVING the One-Time Cloud Sync device link (Firebase Google + 30-day session cookie)
    // so logging back in NEVER breaks Cloud Sync or asks to re-link this device!
    writeAdminConsoleLocked(true);
    setIsAdminAuthenticated(false);
    writeAdminAuthFlag(false);
    writeSavedPortalMode('landing');
    const studentUser = users.find(u => u.role === 'student') || INITIAL_USERS[1];
    setCurrentUser(studentUser);
    portalModeRef.current = 'landing';
    setPortalModeState('landing');
    try {
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', '/');
      }
    } catch {}
    showToast(
      firebaseAdminEmail
        ? 'Signed out of Admin Console. One-Time Cloud Sync stays linked on this device.'
        : 'Signed out of Administrator Console.'
    );
  };

  const unlinkThisDevice = () => {
    // Explicitly removes the One-Time Cloud Sync link from this browser (use on shared/public computers)
    writeAdminConsoleLocked(true);
    setIsAdminAuthenticated(false);
    setFirebaseAdminEmail(null);
    writeAdminAuthFlag(false);
    writeSavedPortalMode('landing');
    supabaseAdminLogout().catch(() => {});
    signOut(auth).catch(() => {});
    const studentUser = users.find(u => u.role === 'student') || INITIAL_USERS[1];
    setCurrentUser(studentUser);
    portalModeRef.current = 'landing';
    setPortalModeState('landing');
    try {
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', '/');
      }
    } catch {}
    showToast('This device has been unlinked from Cloud Sync and signed out.');
  };

  const requestAdminAccess = () => {
    if (isAdminAuthenticated) {
      enterAdminConsole(true);
    } else {
      setAdminLoginModalOpen(true);
    }
  };

  const resetAllToDefault = () => {
    localStorage.clear();
    clearIndexedDb().catch(() => {});
    setSettings(INITIAL_INSTITUTE_SETTINGS);
    setUsers(INITIAL_USERS);
    setCurrentUser(INITIAL_USERS[1] || INITIAL_USERS[0]);
    setBatches(INITIAL_BATCHES);
    setTeachers(INITIAL_TEACHERS);
    setQuestions(INITIAL_QUESTIONS);
    setFolders(INITIAL_EXAM_FOLDERS);
    setExams(INITIAL_EXAMS);
    setAttempts(INITIAL_ATTEMPTS);
    setAttendance(INITIAL_ATTENDANCE);
    setStudyMaterials(INITIAL_STUDY_MATERIAL);
    setNotifications(INITIAL_NOTIFICATIONS);
    setCourses(INITIAL_COURSES);
    setTestSeries(INITIAL_TEST_SERIES);
    setPayments(INITIAL_PAYMENTS);
    setIsAdminAuthenticated(false);
    setAdminLoginModalOpen(false);
    setPortalModeState('landing');
    setActiveAdminTab('Dashboard');
    showToast('All data reset to initial Gyansai Maths IIT Center state.');
  };

  return (
    <PortalContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        portalMode,
        setPortalMode,
        isAdminAuthenticated,
        firebaseAdminEmail,
        isCloudSyncing,
        cloudSessionMeta,
        adminLoginModalOpen,
        setAdminLoginModalOpen,
        loginAdmin,
        signInAdminWithGoogle,
        generateDeviceSyncLink,
        claimCloudPasscode,
        revokeOtherDevices,
        unlinkThisDevice,
        syncAllExamsToCloud,
        syncSingleExamToCloud,
        logoutAdmin,
        requestAdminAccess,
        activeAdminTab,
        setActiveAdminTab,
        activeStudentTab,
        setActiveStudentTab,
        activeExamIdForCBT,
        setActiveExamIdForCBT,
        activeExamIdForShare,
        setActiveExamIdForShare,
        activePublicExamId,
        setActivePublicExamId,
        isResolvingExamRoute,
        examRouteError,
        retryResolveExamRoute,
        activeExamForQuestionsModal,
        setActiveExamForQuestionsModal,
        selectedAttemptForResult,
        setSelectedAttemptForResult,
        createFolderModalOpen,
        setCreateFolderModalOpen,
        createQuestionModalOpen,
        setCreateQuestionModalOpen,
        activeTargetExamIdForQuestion,
        setActiveTargetExamIdForQuestion,
        activeTargetFolderIdForQuestion,
        setActiveTargetFolderIdForQuestion,
        authModalOpen,
        setAuthModalOpen,
        authModalTab,
        setAuthModalTab,
        quickJoinModalOpen,
        setQuickJoinModalOpen,
        settings,
        updateSettings,
        users,
        addUser,
        updateUser,
        deleteUser,
        batches,
        addBatch,
        updateBatch,
        deleteBatch,
        teachers,
        addTeacher,
        updateTeacher,
        deleteTeacher,
        questions,
        addQuestion,
        addQuestionsBatch,
        updateQuestion,
        deleteQuestion,
        deleteQuestionsBulk,
        importQuestions,
        folders,
        addFolder,
        updateFolder,
        deleteFolder,
        exams,
        addExam,
        updateExam,
        attachQuestionToExam,
        attachQuestionsToExam,
        deleteExam,
        attempts,
        recordAttempt,
        updateAttempt,
        deleteAttempt,
        attendance,
        saveAttendance,
        studyMaterials,
        addStudyMaterial,
        deleteStudyMaterial,
        notifications,
        addNotification,
        deleteNotification,
        courses,
        addCourse,
        updateCourse,
        deleteCourse,
        testSeries,
        addTestSeries,
        updateTestSeries,
        deleteTestSeries,
        payments,
        setPayments,
        addPayment,
        verifyPayment,
        deletePayment,
        togglePaymentStatus,
        clearRejectedPayments,
        resetPaymentsToDefault,
        toasts,
        showToast,
        removeToast,
        startExamForStudent,
        registerQuickJoinStudent,
        quickJoinAndStartExam,
        resetAllToDefault
      }}
    >
      {children}
    </PortalContext.Provider>
  );
};

export const usePortal = (): PortalContextType => {
  const context = useContext(PortalContext);
  if (!context) {
    throw new Error('usePortal must be used within a PortalProvider');
  }
  return context;
};
