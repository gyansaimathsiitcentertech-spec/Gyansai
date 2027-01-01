/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { PortalProvider, usePortal } from './context/PortalContext';
import { Sidebar } from './components/common/Sidebar';
import { ShareExamModal } from './components/common/ShareExamModal';
import { CreateFolderModal } from './components/common/CreateFolderModal';
import { CreateQuestionModal } from './components/common/CreateQuestionModal';
import { ViewQuestionsModal } from './components/common/ViewQuestionsModal';
import { QuickJoinModal } from './components/public/QuickJoinModal';
import { AuthModal } from './components/public/AuthModal';
import { AdminLoginModal } from './components/common/AdminLoginModal';
import { SharedExamLanding } from './components/public/SharedExamLanding';
import { LandingPage } from './components/public/LandingPage';
import { LoginView } from './components/public/LoginView';
import { OnlineExamInterface } from './components/exam/OnlineExamInterface';
import { ToastContainer } from './components/common/ToastContainer';
import { InstituteLogo } from './components/common/InstituteLogo';
import { WebsiteStorageLockScreen } from './components/common/WebsiteStorageLockScreen';
import { HiddenWebsiteLockModal } from './components/admin/HiddenWebsiteLockModal';
import {
  PORTAL_LOCK_EVENT,
  PortalLockState,
  readLocalPortalLockState,
  subscribeToLivePortalLock,
  syncPortalLockStateFromCloud
} from './utils/portalLock';
import { Lock, Eye, EyeOff, AlertTriangle } from 'lucide-react';
import { ADMIN_EMAIL } from './firebase';

// Admin Views
import { AdminDashboard } from './components/admin/AdminDashboard';
import { StudentsView } from './components/admin/StudentsView';
import { TeachersView } from './components/admin/TeachersView';
import { BatchesView } from './components/admin/BatchesView';
import { QuestionBankView } from './components/admin/QuestionBankView';
import { ExamManagementView } from './components/admin/ExamManagementView';
import { CreateExamView } from './components/admin/CreateExamView';
import { AttendanceView } from './components/admin/AttendanceView';
import { StudyMaterialView } from './components/admin/StudyMaterialView';
import { NotificationsView } from './components/admin/NotificationsView';
import { ResultsRecordingView } from './components/admin/ResultsRecordingView';
import { EvaluationView } from './components/admin/EvaluationView';
import { PaymentsView } from './components/admin/PaymentsView';
import { CoursesView } from './components/admin/CoursesView';
import { TestSeriesView } from './components/admin/TestSeriesView';
import { InstituteSettingsView } from './components/admin/InstituteSettingsView';
import { CloudStorageView } from './components/admin/CloudStorageView';

// Student Views
import { StudentDashboard } from './components/student/StudentDashboard';
import { StudentExamsView } from './components/student/StudentExamsView';
import { StudentCoursesView } from './components/student/StudentCoursesView';
import { StudentTestSeriesView } from './components/student/StudentTestSeriesView';
import { StudentPurchasesView } from './components/student/StudentPurchasesView';
import { StudentProfileView } from './components/student/StudentProfileView';

const AdminAccessGate: React.FC = () => {
  const { loginAdmin, signInAdminWithGoogle, setPortalMode } = usePortal();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [googleLoading, setGoogleLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setErrorMsg('Please enter administrator password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginAdmin(password.trim());
      if (!res.success) {
        setErrorMsg(res.error || 'Incorrect admin password.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setGoogleLoading(true);
    try {
      const res = await signInAdminWithGoogle();
      if (!res.success && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center py-12 px-4">
      <div className="max-w-md w-full bg-white border border-gray-200 rounded-sm p-8 shadow-xs text-center animate-in fade-in">
        <InstituteLogo
          className="w-14 h-14 mx-auto mb-4 rounded-xl border border-gray-200 shadow-xs"
          imgClassName="max-h-14 max-w-14 object-contain rounded-xl"
          fallbackType="grid"
        />
        <div className="text-[10px] font-mono tracking-widest text-[#002FA7] uppercase font-bold">
          // ACCESS CONTROL
        </div>
        <h2 className="text-xl font-extrabold text-gray-950 mt-1 mb-2">Admin Console Locked</h2>
        <p className="text-xs text-gray-500 mb-6 leading-relaxed">
          Unlock once with your Master Admin Password or Google — Cloud Sync stays connected automatically on this device.
        </p>

        <div className="mb-4">
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={googleLoading}
            className="w-full py-2.5 px-4 bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 font-semibold text-xs rounded transition flex items-center justify-center space-x-2 cursor-pointer shadow-2xs disabled:opacity-60"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            <span>{googleLoading ? 'Connecting Cloud Sync...' : 'Sign in with Google (Auto Cloud Sync)'}</span>
          </button>

          <div className="relative my-4">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-gray-200" />
            </div>
            <div className="relative flex justify-center text-[10px] uppercase">
              <span className="bg-white px-2 text-gray-400 font-mono">or master password</span>
            </div>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="space-y-4 text-left">
          {errorMsg && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-semibold text-gray-700">
                Master Admin Password
              </label>
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoFocus
                placeholder="Enter password"
                value={password}
                onChange={e => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                className="w-full pl-3 pr-10 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-[#002FA7]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded transition cursor-pointer shadow-2xs disabled:opacity-60"
          >
            {submitting ? 'Verifying & Syncing...' : 'Unlock Admin Console'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() => setPortalMode('student')}
            className="text-gray-500 hover:text-gray-900 font-medium cursor-pointer"
          >
            ← Student Portal
          </button>
          <button
            type="button"
            onClick={() => setPortalMode('landing')}
            className="text-gray-500 hover:text-gray-900 font-medium cursor-pointer"
          >
            Homepage
          </button>
        </div>
      </div>
    </div>
  );
};

const PortalMainContent: React.FC = () => {
  const {
    portalMode,
    activeAdminTab,
    activeStudentTab,
    isAdminAuthenticated,
    firebaseAdminEmail,
    cloudSessionMeta,
    loginAdmin,
    claimCloudPasscode,
    signInAdminWithGoogle,
    showToast
  } = usePortal();

  const [linkingTopBanner, setLinkingTopBanner] = useState(false);
  const [showBannerPasscode, setShowBannerPasscode] = useState(false);
  const [bannerPasscode, setBannerPasscode] = useState('');
  const [submittingBannerPasscode, setSubmittingBannerPasscode] = useState(false);
  const [portalLock, setPortalLock] = useState<PortalLockState>(() => readLocalPortalLockState());
  const [websiteLockModalOpen, setWebsiteLockModalOpen] = useState(false);
  const footerTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

  const handleSecretFooterTap = () => {
    if (portalMode !== 'admin' || !isAdminAuthenticated) return;
    const now = Date.now();
    if (now - footerTapRef.current.lastAt > 1600) {
      footerTapRef.current = { count: 1, lastAt: now };
      return;
    }
    const nextCount = footerTapRef.current.count + 1;
    footerTapRef.current = { count: nextCount, lastAt: now };
    if (nextCount >= 5) {
      footerTapRef.current = { count: 0, lastAt: 0 };
      setWebsiteLockModalOpen(true);
    }
  };

  useEffect(() => {
    let active = true;
    const refreshLockFromCloud = () => {
      syncPortalLockStateFromCloud()
        .then(({ state }) => {
          if (active) setPortalLock(state);
        })
        .catch(() => {});
    };
    refreshLockFromCloud();

    const onLockChanged = (e: Event) => {
      const detail = (e as CustomEvent<PortalLockState>).detail;
      if (detail && typeof detail === 'object') {
        setPortalLock(detail);
      } else {
        setPortalLock(readLocalPortalLockState());
      }
    };
    const onOpenHiddenLockModal = () => {
      if (isAdminAuthenticated) setWebsiteLockModalOpen(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isAdminAuthenticated && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setWebsiteLockModalOpen(true);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshLockFromCloud();
      }
    };

    const unsubLiveLock = subscribeToLivePortalLock(nextState => {
      if (active) setPortalLock(nextState);
    });

    window.addEventListener(PORTAL_LOCK_EVENT, onLockChanged);
    window.addEventListener('gyansai-open-website-lock-modal', onOpenHiddenLockModal);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('focus', refreshLockFromCloud);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      unsubLiveLock();
      window.removeEventListener(PORTAL_LOCK_EVENT, onLockChanged);
      window.removeEventListener('gyansai-open-website-lock-modal', onOpenHiddenLockModal);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('focus', refreshLockFromCloud);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isAdminAuthenticated]);

  const handleOneTimeDeviceLink = async () => {
    if (linkingTopBanner) return;
    setLinkingTopBanner(true);
    try {
      const res = await signInAdminWithGoogle();
      if (!res.success) {
        if (res.popupUnavailable) {
          setShowBannerPasscode(true);
        }
        if (res.error) {
          showToast(res.error, 'error');
        }
      }
    } finally {
      setLinkingTopBanner(false);
    }
  };

  const handleBannerPasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = bannerPasscode.trim();
    if (!trimmed) {
      showToast('Please enter your Cloud Sync Passcode or Admin Password.', 'error');
      return;
    }
    if (cloudSessionMeta?.needsPasswordClaim && trimmed.length < 6) {
      showToast('New Cloud Sync Passcode must be at least 6 characters.', 'error');
      return;
    }
    setSubmittingBannerPasscode(true);
    try {
      if (cloudSessionMeta?.needsPasswordClaim) {
        const res = await claimCloudPasscode(trimmed);
        if (res.success) {
          setBannerPasscode('');
          setShowBannerPasscode(false);
        } else if (res.error) {
          showToast(res.error, 'error');
        }
        return;
      }

      const res = await loginAdmin(trimmed);
      if (!res.success) {
        if (res.error) {
          showToast(res.error, 'error');
        }
        return;
      }
      if (res.cloudConnected) {
        setBannerPasscode('');
        setShowBannerPasscode(false);
        return;
      }

      const isPreviewHost =
        typeof window !== 'undefined' &&
        (window.location.hostname.includes('ais-dev-') ||
          window.location.hostname.includes('ais-pre-') ||
          window.location.hostname === 'localhost');

      if (isPreviewHost) {
        showToast(
          'This preview window cannot connect directly to your Vercel Cloud Sync backend. Open gyansaipp.vercel.app in a regular browser tab to sign in with Google or passcode.',
          'error'
        );
      } else if (res.needsSetup) {
        showToast(
          'Server passcode is not set yet. Set ADMIN_PASSCODE in Vercel, run supabase-schema.sql in Supabase to enable passcode claim, or link once with Google.',
          'error'
        );
      } else {
        showToast(
          'Password accepted locally, but Cloud Sync is not connected yet. Open gyansaipp.vercel.app in a normal browser tab to link Google once or configure ADMIN_PASSCODE.',
          'error'
        );
      }
    } finally {
      setSubmittingBannerPasscode(false);
    }
  };

  // 0. Full-Website Out-of-Storage Renewal Lock Screen (locks Homepage, Student Portal, Exams & Admin Console)
  if (portalLock.locked) {
    return (
      <>
        <WebsiteStorageLockScreen
          lockState={portalLock}
          onUnlocked={() => setPortalLock(readLocalPortalLockState())}
        />
        <ToastContainer />
      </>
    );
  }

  // 1. Fullscreen Online Exam CBT mode (Zero Share UI / Modal)
  if (portalMode === 'taking_exam') {
    return (
      <>
        <OnlineExamInterface />
        <ToastContainer />
      </>
    );
  }

  // 2. Shared Exam Public Landing page (Screenshot 488)
  if (portalMode === 'public_exam') {
    return (
      <>
        <SharedExamLanding />
        <QuickJoinModal />
        <AuthModal />
        <AdminLoginModal />
        <ToastContainer />
      </>
    );
  }

  // 3. Public Marketing Landing Page (Screenshots 459 - 463)
  if (portalMode === 'landing') {
    return (
      <>
        <LandingPage />
        <AuthModal />
        <AdminLoginModal />
        <ToastContainer />
      </>
    );
  }

  // 4. Split-screen Login Page (Screenshot 464)
  if (portalMode === 'login') {
    return (
      <>
        <LoginView />
        <ToastContainer />
      </>
    );
  }

  // 5. Admin Views switch
  const renderAdminView = () => {
    if (!isAdminAuthenticated) {
      return <AdminAccessGate />;
    }

    switch (activeAdminTab) {
      case 'Dashboard':
        return <AdminDashboard />;
      case 'Students':
        return <StudentsView />;
      case 'Teachers':
        return <TeachersView />;
      case 'Batches':
        return <BatchesView />;
      case 'Question Bank':
        return <QuestionBankView />;
      case 'Exams':
      case 'Exam Management':
        return <ExamManagementView />;
      case 'Create Exam':
        return <CreateExamView />;
      case 'Attendance':
        return <AttendanceView />;
      case 'Study Material':
        return <StudyMaterialView />;
      case 'Notifications':
        return <NotificationsView />;
      case 'Results & Recording':
        return <ResultsRecordingView />;
      case 'Evaluation':
        return <EvaluationView />;
      case 'Payments':
        return <PaymentsView />;
      case 'Courses':
        return <CoursesView />;
      case 'Test Series':
        return <TestSeriesView />;
      case 'Cloud Storage':
        return <CloudStorageView />;
      case 'Settings':
      case 'Institute Settings':
        return <InstituteSettingsView />;
      default:
        return <AdminDashboard />;
    }
  };

  // 6. Student Views switch
  const renderStudentView = () => {
    switch (activeStudentTab) {
      case 'Dashboard':
        return <StudentDashboard />;
      case 'Exams':
        return <StudentExamsView />;
      case 'Courses':
        return <StudentCoursesView />;
      case 'Test Series':
        return <StudentTestSeriesView />;
      case 'My Purchases':
        return <StudentPurchasesView />;
      case 'Profile':
        return <StudentProfileView />;
      default:
        return <StudentDashboard />;
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col md:flex-row overflow-x-hidden font-sans">
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0 bg-[#F8FAFC]">
        {/* Top Full-Width One-Time Cloud Sync Linking Banner (Admin only when not yet linked) */}
        {portalMode === 'admin' && isAdminAuthenticated && !firebaseAdminEmail && (
          <div className="w-full bg-amber-50/90 border-b border-amber-200 px-4 sm:px-6 lg:px-8 py-3">
            <div className="max-w-7xl mx-auto flex flex-col items-start gap-2.5">
              <div className="flex items-start gap-2 text-xs text-amber-950 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Cloud Sync requires one-time authorization to sync Students, Exams, Attempts, and Payments. Link{' '}
                  <strong className="font-mono font-semibold">{ADMIN_EMAIL}</strong> once to permanently connect this device to the cloud.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOneTimeDeviceLink}
                  disabled={linkingTopBanner}
                  className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white text-xs font-semibold rounded-lg transition cursor-pointer whitespace-nowrap disabled:opacity-60"
                >
                  {linkingTopBanner ? 'Linking This Device...' : 'Link This Device (One-Time)'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowBannerPasscode(prev => !prev)}
                  className="px-3.5 py-1.5 bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-950 text-xs font-semibold rounded-lg transition cursor-pointer whitespace-nowrap"
                >
                  {showBannerPasscode ? 'Hide Passcode' : 'Use Cloud Passcode'}
                </button>
              </div>
              {showBannerPasscode && (
                <form
                  onSubmit={handleBannerPasscodeSubmit}
                  className="w-full max-w-md flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1"
                >
                  <input
                    type="password"
                    autoComplete="current-password"
                    placeholder={
                      cloudSessionMeta?.needsPasswordClaim
                        ? 'Create Cloud Sync Passcode (min 6 chars)'
                        : 'Enter Cloud Sync Passcode / Admin Password'
                    }
                    value={bannerPasscode}
                    onChange={e => setBannerPasscode(e.target.value)}
                    className="flex-1 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  />
                  <button
                    type="submit"
                    disabled={submittingBannerPasscode}
                    className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {submittingBannerPasscode ? 'Connecting...' : 'Connect Sync'}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-3.5 sm:p-6 lg:p-8 w-full max-w-full flex flex-col">
          <div className="max-w-7xl mx-auto w-full flex-1">
            {portalMode === 'admin' ? renderAdminView() : renderStudentView()}
          </div>
          <footer className="max-w-7xl mx-auto w-full mt-10 pt-4 border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>© 2026 Gyansai Maths IIT Center</span>
            <span>
              Project made by{' '}
              <strong
                onClick={handleSecretFooterTap}
                className="font-semibold text-slate-600 select-none touch-manipulation"
              >
                Salar Media
              </strong>{' '}
              · Developer: <strong className="font-semibold text-slate-600">Advait Padhye</strong>
            </span>
          </footer>
        </main>
      </div>

      {/* Global Modals */}
      {isAdminAuthenticated && portalMode === 'admin' && (
        <>
          <ShareExamModal />
          <CreateFolderModal />
          <CreateQuestionModal />
          <ViewQuestionsModal />
          <HiddenWebsiteLockModal
            open={websiteLockModalOpen}
            onClose={() => setWebsiteLockModalOpen(false)}
          />
        </>
      )}
      <QuickJoinModal />
      <AuthModal />
      <AdminLoginModal />
      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <PortalProvider>
      <PortalMainContent />
    </PortalProvider>
  );
}
