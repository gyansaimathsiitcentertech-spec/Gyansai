import React, { useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  LayoutGrid,
  Users,
  GraduationCap,
  Layers,
  HelpCircle,
  FileText,
  CalendarCheck,
  BookOpen,
  Bell,
  BarChart3,
  CheckSquare,
  CreditCard,
  BookMarked,
  Award,
  Settings,
  User,
  LogOut,
  Menu,
  X,
  ChevronRight,
  Link2,
  HardDrive
} from 'lucide-react';
import { InstituteLogo } from './InstituteLogo';
import { copyTextToClipboard } from '../../utils/examShare';

export const Sidebar: React.FC = () => {
  const {
    settings,
    portalMode,
    setPortalMode,
    activeAdminTab,
    setActiveAdminTab,
    activeStudentTab,
    setActiveStudentTab,
    currentUser,
    firebaseAdminEmail,
    isCloudSyncing,
    signInAdminWithGoogle,
    generateDeviceSyncLink,
    syncAllExamsToCloud,
    showToast,
    logoutAdmin,
    requestAdminAccess
  } = usePortal();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [pairingLoading, setPairingLoading] = useState(false);

  const handleCopyDeviceLink = async () => {
    if (pairingLoading) return;
    setPairingLoading(true);
    try {
      const res = await generateDeviceSyncLink(24);
      if (res.success && res.url) {
        await copyTextToClipboard(res.url);
        showToast('1-Click Device Sync Link copied! Open it on any phone/PC to sync without Google login.');
      } else {
        showToast(res.error || 'Could not generate Device Sync Link.', 'error');
      }
    } finally {
      setPairingLoading(false);
    }
  };

  // Admin Items
  const adminItems = [
    { id: 'Dashboard', label: 'Dashboard', icon: LayoutGrid },
    { id: 'Students', label: 'Students', icon: Users },
    { id: 'Teachers', label: 'Teachers', icon: GraduationCap },
    { id: 'Batches', label: 'Batches', icon: Layers },
    { id: 'Question Bank', label: 'Question Bank', icon: HelpCircle },
    { id: 'Exams', label: 'Exams', icon: FileText },
    { id: 'Attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'Study Material', label: 'Study Material', icon: BookOpen },
    { id: 'Notifications', label: 'Notifications', icon: Bell },
    { id: 'Results & Recording', label: 'Results & Recording', icon: BarChart3 },
    { id: 'Evaluation', label: 'Evaluation', icon: CheckSquare },
    { id: 'Payments', label: 'Payments', icon: CreditCard },
    { id: 'Courses', label: 'Courses', icon: BookMarked },
    { id: 'Test Series', label: 'Test Series', icon: Award },
    { id: 'Cloud Storage', label: 'Cloud Storage', icon: HardDrive },
    { id: 'Settings', label: 'Settings', icon: Settings }
  ];

  // Student Items
  const studentItems = [
    { id: 'Dashboard', label: 'Dashboard', icon: LayoutGrid },
    { id: 'Exams', label: 'Exams', icon: FileText },
    { id: 'Courses', label: 'Courses', icon: BookMarked },
    { id: 'Test Series', label: 'Test Series', icon: Award },
    { id: 'My Purchases', label: 'My Purchases', icon: CreditCard },
    { id: 'Profile', label: 'Profile', icon: User }
  ];

  const currentItems = portalMode === 'admin' ? adminItems : studentItems;
  const currentActiveTab = portalMode === 'admin' ? activeAdminTab : activeStudentTab;

  const isCurrentActive = (id: string) => {
    if (portalMode === 'admin') {
      if (id === 'Exams' && (activeAdminTab === 'Exams' || activeAdminTab === 'Exam Management' || activeAdminTab === 'Create Exam')) return true;
      if (id === 'Settings' && (activeAdminTab === 'Settings' || activeAdminTab === 'Institute Settings')) return true;
      return activeAdminTab === id;
    }
    return activeStudentTab === id;
  };

  const handleItemClick = (id: string) => {
    if (portalMode === 'admin') {
      if (id === 'Exams') {
        setActiveAdminTab('Exam Management');
      } else if (id === 'Settings') {
        setActiveAdminTab('Institute Settings');
      } else {
        setActiveAdminTab(id);
      }
    } else {
      setActiveStudentTab(id);
    }
    setMobileDrawerOpen(false);
  };

  const renderNavList = () => (
    <div className="flex-1 py-3 px-3 space-y-1 overflow-y-auto">
      {currentItems.map(item => {
        const active = isCurrentActive(item.id);
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleItemClick(item.id)}
            className={`w-full flex items-center justify-between px-3 py-2.5 sm:py-2 rounded-lg text-xs font-medium transition cursor-pointer text-left ${
              active
                ? 'bg-[#002FA7] text-white font-semibold'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
            }`}
          >
            <div className="flex items-center space-x-2.5 truncate">
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-500'}`} />
              <span className="truncate">{item.label}</span>
            </div>
            {active && <ChevronRight className="w-3.5 h-3.5 text-blue-200 shrink-0" />}
          </button>
        );
      })}
    </div>
  );

  const renderFooter = () => (
    <div className="p-3.5 border-t border-slate-200 bg-white space-y-2.5">
      {portalMode === 'admin' && firebaseAdminEmail && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => syncAllExamsToCloud()}
            disabled={isCloudSyncing}
            className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-semibold flex items-center justify-between cursor-pointer transition"
            title={`Auto-Sync active (${firebaseAdminEmail}) — click to push latest updates to cloud`}
          >
            <span className="truncate">{isCloudSyncing ? 'Syncing Cloud...' : 'Cloud Sync Ready'}</span>
            <span className="text-[10px] font-mono text-emerald-700 shrink-0 ml-1">ON</span>
          </button>
          <button
            type="button"
            onClick={handleCopyDeviceLink}
            disabled={pairingLoading}
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-slate-700 hover:text-[#002FA7] text-[11px] font-semibold flex items-center justify-between cursor-pointer transition disabled:opacity-60"
            title="Copy a 1-click link to activate Cloud Sync on another laptop or phone with zero Google login"
          >
            <span className="truncate">{pairingLoading ? 'Creating Link...' : 'Pair Another Device'}</span>
            <Link2 className="w-3.5 h-3.5 shrink-0 ml-1" />
          </button>
        </div>
      )}

      <div className="space-y-0.5">
        <div className="text-xs font-semibold text-slate-800 truncate">
          {portalMode === 'admin' ? (firebaseAdminEmail || 'gyansaimathsiitcentertech@gmail.com') : (currentUser?.email || currentUser?.name || 'student')}
        </div>
        <div className="text-[10px] font-mono text-slate-400 tracking-wider uppercase">
          {portalMode === 'admin' ? 'SUPER_ADMIN' : 'STUDENT'}
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          setMobileDrawerOpen(false);
          if (portalMode === 'admin') {
            logoutAdmin();
          } else {
            setPortalMode('landing');
          }
        }}
        className="w-full py-2 px-3 rounded-lg border border-slate-200 hover:bg-red-50 hover:border-red-200 text-xs text-red-600 flex items-center justify-center space-x-1.5 font-semibold cursor-pointer transition"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span>Sign Out</span>
      </button>

      {/* Quick portal role switcher */}
      <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
        <span>Portal View</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setMobileDrawerOpen(false);
              requestAdminAccess();
            }}
            className={`px-2 py-0.5 rounded-md cursor-pointer font-medium transition ${portalMode === 'admin' ? 'bg-blue-50 text-[#002FA7] font-semibold' : 'hover:text-slate-700'}`}
          >
            Admin
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileDrawerOpen(false);
              setPortalMode('student');
            }}
            className={`px-2 py-0.5 rounded-md cursor-pointer font-medium transition ${portalMode === 'student' ? 'bg-blue-50 text-[#002FA7] font-semibold' : 'hover:text-slate-700'}`}
          >
            Student
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* 1. MOBILE TOP NAVIGATION BAR */}
      <div className="md:hidden sticky top-0 z-30 bg-white border-b border-gray-200 px-3.5 py-2.5 flex items-center justify-between shadow-2xs">
        <div className="flex items-center space-x-2.5 overflow-hidden">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="p-1.5 rounded border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 cursor-pointer active:scale-95 transition"
            aria-label="Open portal navigation menu"
          >
            <Menu className="w-5 h-5 text-[#002FA7]" />
          </button>

          <div
            onClick={() => setPortalMode('landing')}
            className="flex items-center space-x-2 cursor-pointer select-none truncate"
          >
            <InstituteLogo
              className="w-7 h-7 rounded shrink-0 shadow-2xs"
              imgClassName="w-7 h-7 object-contain rounded"
              fallbackType="grid"
            />
            <div className="truncate">
              <span className="text-xs font-extrabold text-gray-950 block truncate leading-tight">
                {settings?.instituteName || 'Gyansai'}
              </span>
              <span className="text-[8.5px] font-mono text-[#002FA7] font-bold uppercase tracking-[0.1em] block leading-tight truncate">
                POWERED BY SALAR MEDIA · DEV: ADVAIT PADHYE
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-1.5 shrink-0">
          <button
            type="button"
            onClick={portalMode === 'admin' ? () => setPortalMode('student') : requestAdminAccess}
            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#002FA7] font-semibold text-[11px] rounded border border-blue-200 transition cursor-pointer whitespace-nowrap"
          >
            {portalMode === 'admin' ? 'Student' : 'Admin'}
          </button>
        </div>
      </div>

      {/* 2. MOBILE SLIDE-OUT DRAWER OVERLAY */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-2xs transition-opacity animate-in fade-in"
            onClick={() => setMobileDrawerOpen(false)}
          />

          <aside className="relative w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col z-10 animate-in slide-in-from-left duration-200">
            <div className="p-4 border-b border-gray-200 flex items-center justify-between bg-slate-50">
              <div
                onClick={() => {
                  setMobileDrawerOpen(false);
                  setPortalMode('landing');
                }}
                className="flex items-center space-x-2.5 cursor-pointer"
              >
                <InstituteLogo
                  className="w-8 h-8 rounded shrink-0 shadow-2xs"
                  imgClassName="w-8 h-8 object-contain rounded"
                  fallbackType="grid"
                />
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-gray-950 leading-tight truncate">
                    {settings?.instituteName || 'Gyansai Maths'}
                  </div>
                  <div className="text-[9px] font-mono tracking-[0.12em] text-[#002FA7] font-bold uppercase leading-tight mt-0.5">
                    POWERED BY SALAR MEDIA
                  </div>
                  <div className="text-[8.5px] font-mono tracking-wider text-slate-500 uppercase leading-tight">
                    DEV: ADVAIT PADHYE
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1 rounded text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {renderNavList()}
            {renderFooter()}
          </aside>
        </div>
      )}

      {/* 3. DESKTOP PERMANENT SIDEBAR */}
      <aside className="hidden md:flex w-60 bg-white border-r border-slate-200 flex-col shrink-0 h-screen select-none sticky top-0">
        <div
          onClick={() => setPortalMode('landing')}
          className="p-4 flex items-center space-x-2.5 border-b border-gray-100 cursor-pointer hover:bg-gray-50/50 transition"
        >
          <InstituteLogo
            className="w-8 h-8 rounded shrink-0 shadow-2xs"
            imgClassName="w-8 h-8 object-contain rounded"
            fallbackType="grid"
          />
          <div className="overflow-hidden">
            <div className="text-sm font-bold text-gray-950 leading-tight truncate">
              {settings?.instituteName || 'Gyansai'}
            </div>
            <div className="text-[8.5px] font-mono font-bold tracking-[0.1em] text-[#002FA7] uppercase leading-tight mt-1 truncate">
              POWERED BY SALAR MEDIA
            </div>
            <div className="text-[8px] font-mono tracking-wider text-gray-500 uppercase leading-tight mt-0.5 truncate">
              DEV: ADVAIT PADHYE
            </div>
          </div>
        </div>

        {renderNavList()}
        {renderFooter()}
      </aside>
    </>
  );
};
