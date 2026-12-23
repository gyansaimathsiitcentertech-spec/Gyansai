import React, { useState, useEffect, useMemo } from 'react';
import { usePortal } from '../../context/PortalContext';
import { ADMIN_EMAIL } from '../../firebase';
import {
  Users,
  FileText,
  BookOpen,
  Award,
  Activity,
  Pause,
  Play,
  RotateCw,
  CheckCircle,
  AlertTriangle,
  CreditCard,
  Clock,
  Copy,
  Check,
  Share2,
  Database,
  ArrowRight,
  SlidersHorizontal
} from 'lucide-react';
import { Exam, ExamAttempt } from '../../types';
import { copyTextToClipboard, generateExamShareUrl, resolveExamQuestions } from '../../utils/examShare';
import { CustomExamModal } from './CustomExamModal';

export const AdminDashboard: React.FC = () => {
  const {
    exams,
    questions,
    courses,
    attempts,
    users,
    payments,
    firebaseAdminEmail,
    isCloudSyncing,
    syncAllExamsToCloud,
    syncSingleExamToCloud,
    signInAdminWithGoogle,
    setActiveExamIdForShare,
    setActiveAdminTab,
    setSelectedAttemptForResult,
    showToast
  } = usePortal();

  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [lastSyncTime, setLastSyncTime] = useState<string>(() =>
    new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  );
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [linkingCloud, setLinkingCloud] = useState<boolean>(false);
  const [copiedExamId, setCopiedExamId] = useState<string | null>(null);
  const [showCustomExamModal, setShowCustomExamModal] = useState<boolean>(false);

  const [revenueTimeframe, setRevenueTimeframe] = useState<7 | 14 | 30>(14);
  const [hoveredPoint, setHoveredPoint] = useState<{ date: string; amount: number; count: number } | null>(null);
  const [selectedMonitoringStudent, setSelectedMonitoringStudent] = useState<{
    id: string;
    student: string;
    exam: string;
    started: string;
    tabSwitches: string;
    status: string;
  } | null>(null);

  // Realtime auto-refresh timestamp ticker
  useEffect(() => {
    if (isPaused) return;
    const timer = setInterval(() => {
      setLastSyncTime(
        new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
      );
    }, 10000);
    return () => clearInterval(timer);
  }, [isPaused]);

  // Real-time KPI metrics
  const totalStudents = useMemo(
    () => users.filter(u => u.role === 'student').length,
    [users]
  );

  const totalExams = useMemo(() => exams.length, [exams]);

  const publishedExamsList = useMemo(
    () =>
      exams.filter(
        e => e.status === 'Live' || e.status === 'Active' || e.status === 'Published'
      ),
    [exams]
  );

  const totalCourses = useMemo(() => courses.length, [courses]);
  const totalAttempts = useMemo(() => attempts.length, [attempts]);

  const liveAttempts = useMemo(
    () => attempts.filter(a => a.status === 'In Progress').length,
    [attempts]
  );

  const totalRevenue = useMemo(
    () =>
      payments
        .filter(
          p =>
            p.status === 'Verified' ||
            p.status === 'SUCCESS' ||
            (p.status as string) === 'Success' ||
            (p.status as string) === 'Successful'
        )
        .reduce((sum, p) => sum + (p.amount || 0), 0),
    [payments]
  );

  // Revenue chart data (7D / 14D / 30D)
  const revenueChartData = useMemo(() => {
    const days: { date: string; displayDate: string; amount: number; count: number }[] = [];
    const now = new Date();
    const verifiedPaymentMap: Record<string, { amount: number; count: number }> = {};

    payments
      .filter(
        p =>
          p.status === 'Verified' ||
          p.status === 'SUCCESS' ||
          (p.status as string) === 'Success' ||
          (p.status as string) === 'Successful'
      )
      .forEach(p => {
        const dateVal = p.date || p.submitted;
        if (dateVal) {
          const dateStr = dateVal.split('T')[0].split(' ')[0];
          if (dateStr) {
            if (!verifiedPaymentMap[dateStr]) {
              verifiedPaymentMap[dateStr] = { amount: 0, count: 0 };
            }
            verifiedPaymentMap[dateStr].amount += p.amount || 0;
            verifiedPaymentMap[dateStr].count += 1;
          }
        }
      });

    for (let i = revenueTimeframe - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const isoDate = d.toISOString().split('T')[0];
      const recorded = verifiedPaymentMap[isoDate];
      days.push({
        date: isoDate,
        displayDate: isoDate.slice(5),
        amount: recorded ? recorded.amount : 0,
        count: recorded ? recorded.count : 0
      });
    }

    return days;
  }, [payments, revenueTimeframe]);

  const maxChartVal = useMemo(() => {
    const maxVal = Math.max(...revenueChartData.map(d => d.amount), 0);
    if (maxVal === 0) return 1000;
    if (maxVal <= 1000) return 1000;
    if (maxVal <= 5000) return Math.ceil(maxVal / 1000) * 1000;
    if (maxVal <= 20000) return Math.ceil(maxVal / 5000) * 5000;
    return Math.ceil(maxVal / 10000) * 10000;
  }, [revenueChartData]);

  const hasAnyRevenueInTimeframe = useMemo(
    () => revenueChartData.some(d => d.amount > 0),
    [revenueChartData]
  );

  const chartPointsString = useMemo(() => {
    if (!hasAnyRevenueInTimeframe) return '';
    return revenueChartData
      .map((d, i) => {
        const x = (i / (revenueChartData.length - 1)) * 100;
        const y = 92 - (d.amount / maxChartVal) * 80;
        return `${x},${y}`;
      })
      .join(' ');
  }, [revenueChartData, maxChartVal, hasAnyRevenueInTimeframe]);

  const chartAreaString = useMemo(() => {
    if (!hasAnyRevenueInTimeframe) return '';
    const pts = revenueChartData.map((d, i) => {
      const x = (i / (revenueChartData.length - 1)) * 100;
      const y = 92 - (d.amount / maxChartVal) * 80;
      return `${x},${y}`;
    });
    return `0,95 ${pts.join(' ')} 100,95`;
  }, [revenueChartData, maxChartVal, hasAnyRevenueInTimeframe]);

  // Recent student submissions & attempts
  const recentActivities = useMemo(() => {
    const list: { id: string; title: string; subtitle: string; time: string; scoreLabel?: string; attempt?: ExamAttempt }[] = [];

    attempts.forEach(att => {
      if (att.submittedAt) {
        list.push({
          id: 'sub-' + att.id,
          title: att.studentName,
          subtitle: `Submitted ${att.examTitle}`,
          scoreLabel: `${att.totalScore}/${att.maxScore || 100}`,
          time: att.submittedAt.replace('T', ' ').slice(0, 16),
          attempt: att
        });
      } else if (att.startedAt) {
        list.push({
          id: 'start-' + att.id,
          title: att.studentName,
          subtitle: `Started ${att.examTitle}`,
          time: att.startedAt.replace('T', ' ').slice(0, 16),
          attempt: att
        });
      }
    });

    list.sort((a, b) => (b.time > a.time ? 1 : -1));
    return list.slice(0, 6);
  }, [attempts]);

  // Live exam monitoring rows
  const liveMonitoringList = useMemo(() => {
    const live = attempts.filter(a => a.status === 'In Progress');
    if (live.length > 0) {
      return live.map(a => ({
        id: a.id,
        student: a.studentName,
        exam: a.examTitle,
        started: a.startedAt ? a.startedAt.split('T')[1]?.slice(0, 8) || '00:00:00' : '00:00:00',
        tabSwitches: '0/5',
        status: 'In Exam'
      }));
    }

    return attempts.slice(0, 6).map(a => ({
      id: a.id,
      student: a.studentName,
      exam: a.examTitle,
      started: a.startedAt ? a.startedAt.split('T')[1]?.slice(0, 8) || '10:00:00' : '10:00:00',
      tabSwitches: a.incorrectCount > 0 ? `${a.incorrectCount}/5` : '0/5',
      status: a.status
    }));
  }, [attempts]);

  // Average scores per exam
  const examScoreAverages = useMemo(() => {
    const stats: Record<string, { title: string; totalScore: number; count: number; maxScore: number }> = {};

    attempts.forEach(a => {
      if (!stats[a.examId]) {
        stats[a.examId] = {
          title: a.examTitle || 'Exam Assessment',
          totalScore: 0,
          count: 0,
          maxScore: a.maxScore || 100
        };
      }
      stats[a.examId].totalScore += a.totalScore;
      stats[a.examId].count += 1;
    });

    return Object.values(stats)
      .map(s => {
        const avg = s.count > 0 ? s.totalScore / s.count : 0;
        const pct = s.maxScore > 0 ? Math.round((avg / s.maxScore) * 100) : 0;
        return {
          name: s.title,
          avgScore: `${pct}%`,
          attempts: s.count
        };
      })
      .slice(0, 4);
  }, [attempts]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (firebaseAdminEmail) {
        await syncAllExamsToCloud();
      }
      setLastSyncTime(
        new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
      );
      showToast(
        `Dashboard refreshed (${totalStudents} students, ${totalExams} exams, ₹${totalRevenue.toLocaleString()} revenue).`
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleTogglePause = () => {
    setIsPaused(prev => {
      const next = !prev;
      showToast(next ? 'Auto-refresh paused.' : 'Auto-refresh resumed.');
      return next;
    });
  };

  const handleLinkCloudDevice = async () => {
    if (linkingCloud) return;
    setLinkingCloud(true);
    try {
      const res = await signInAdminWithGoogle();
      if (!res.success && res.error) {
        showToast(res.error, 'error');
      } else {
        setLastSyncTime(
          new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
        );
      }
    } finally {
      setLinkingCloud(false);
    }
  };

  const handleCopyDashboardExamLink = async (ex: Exam) => {
    const resolvedQs = resolveExamQuestions(ex, questions);
    const cbtUrl = generateExamShareUrl(ex, resolvedQs, undefined, 'cbt');
    const payloadExam = { ...ex, questions: resolvedQs };

    try {
      fetch('/api/sync-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadExam)
      }).catch(() => {});
    } catch {}

    if (firebaseAdminEmail) {
      syncSingleExamToCloud(payloadExam).catch(() => {});
    }

    await copyTextToClipboard(cbtUrl);

    setCopiedExamId(ex.id);
    showToast(`CBT link copied: /?cbt=${encodeURIComponent(ex.code || ex.id)} (${resolvedQs.length} Qs)`);
    setTimeout(() => {
      setCopiedExamId(prev => (prev === ex.id ? null : prev));
    }, 2500);
  };

  return (
    <div className="space-y-5 font-sans">
      {/* 1. Control Room Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
              Control Room
            </h1>
            <span className="text-xs font-mono font-semibold text-emerald-700 tracking-wide">
              LIVE
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            {firebaseAdminEmail ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-700">
                <Database className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Cloud Sync Connected</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-700">
                <Database className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Cloud Auth Required</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Last sync: {lastSyncTime}</span>
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>
              Auto-refresh: {isPaused ? 'Paused' : 'Active (Realtime)'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowCustomExamModal(true)}
            className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 touch-manipulation"
            title="Create a custom exam with custom title and marks"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Custom Exam</span>
          </button>

          <button
            type="button"
            onClick={handleTogglePause}
            className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            {isPaused ? (
              <Play className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Pause className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing || isCloudSyncing}
            className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-60"
            title="Synchronize and refresh latest portal statistics"
          >
            <RotateCw
              className={`w-3.5 h-3.5 ${isRefreshing || isCloudSyncing ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* 2. Contextual Cloud Authorization Callout (only shown before one-time link) */}
      {!firebaseAdminEmail && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-xs font-bold text-amber-950">
                Cloud Sync Waiting for One-Time Authorization
              </h2>
              <p className="text-xs text-amber-900/90 leading-relaxed">
                Click{' '}
                <button
                  type="button"
                  onClick={handleLinkCloudDevice}
                  disabled={linkingCloud}
                  className="font-bold underline hover:text-amber-950 cursor-pointer"
                >
                  Link This Device (One-Time)
                </button>{' '}
                in the top banner and authorize once with{' '}
                <span className="font-mono font-semibold">{ADMIN_EMAIL}</span> (or unlock using your Cloud Sync Passcode) to sync live Students, Exams, Attempts, and Payments across all devices automatically.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 3. Top 6 KPI Metric Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <button
          type="button"
          onClick={() => setActiveAdminTab('Students')}
          className="bg-white border border-slate-200/90 hover:border-blue-300 rounded-xl p-4 text-left transition cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Total Students</span>
            <Users className="w-4 h-4 text-blue-600 shrink-0" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {totalStudents}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('Exam Management')}
          className="bg-white border border-slate-200/90 hover:border-blue-300 rounded-xl p-4 text-left transition cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Total Exams</span>
            <FileText className="w-4 h-4 text-[#002FA7] shrink-0" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {totalExams}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('Courses')}
          className="bg-white border border-slate-200/90 hover:border-blue-300 rounded-xl p-4 text-left transition cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Courses</span>
            <BookOpen className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {totalCourses}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('Results & Recording')}
          className="bg-white border border-slate-200/90 hover:border-blue-300 rounded-xl p-4 text-left transition cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Attempts</span>
            <Award className="w-4 h-4 text-amber-600 shrink-0" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {totalAttempts}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('Payments')}
          className="bg-white border border-slate-200/90 hover:border-blue-300 rounded-xl p-4 text-left transition cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Revenue</span>
            <span className="text-sm font-bold text-emerald-600 leading-none shrink-0">₹</span>
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            ₹{totalRevenue.toLocaleString()}
          </div>
        </button>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 truncate">Live Now</span>
            <Activity className="w-4 h-4 text-rose-600 shrink-0" />
          </div>
          <div className="mt-2.5 text-2xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {liveAttempts}
          </div>
        </div>
      </div>

      {/* 4. Live Examination Quick Links */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              Live Examination Quick Links
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Published LIVE CBT examinations ready for student access
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setShowCustomExamModal(true)}
              className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Custom Exam</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveAdminTab('Exam Management')}
              className="text-xs font-semibold text-[#002FA7] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Manage All Exams</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {publishedExamsList.length === 0 ? (
          <div className="py-7 px-4 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 space-y-3">
            <p className="text-xs text-slate-500">
              No live examinations published right now. Create or publish an examination from the Exams module.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setShowCustomExamModal(true)}
                className="px-4 py-2 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap touch-manipulation"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Custom Exam</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveAdminTab('Create Exam')}
                className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white text-xs font-semibold rounded-lg cursor-pointer transition whitespace-nowrap"
              >
                Create Exam
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border-t border-slate-100">
            {publishedExamsList.slice(0, 6).map(ex => {
              const qCount = resolveExamQuestions(ex, questions).length;
              const isCopied = copiedExamId === ex.id;
              return (
                <div
                  key={ex.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-900 truncate" title={ex.title}>
                      {ex.title}
                    </h3>
                    <div className="text-xs text-slate-500 font-mono tabular-nums truncate">
                      <span>{ex.code}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span>Class {ex.targetClass || '11th'}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span>{qCount} Questions</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-semibold text-[#002FA7]">{ex.totalMarks || (qCount * (ex.positiveMarks ?? 4))} Marks</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span>{ex.durationMinutes || 60} mins</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyDashboardExamLink(ex)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
                        isCopied
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#002FA7] hover:bg-blue-800 text-white'
                      }`}
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{isCopied ? 'Copied' : 'Copy Link'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveExamIdForShare(ex.id)}
                      className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
                      title="Open WhatsApp, Overview Link & QR Share Modal"
                    >
                      <Share2 className="w-3.5 h-3.5 text-slate-500" />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 5. Revenue Analytics + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Revenue Analytics */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">
                Revenue Analytics
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verified UTR payment approvals over time
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hoveredPoint && (
                <span className="text-xs font-mono tabular-nums text-slate-700">
                  {hoveredPoint.date}: <strong>₹{hoveredPoint.amount.toLocaleString()}</strong>
                </span>
              )}
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                {([7, 14, 30] as const).map(days => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setRevenueTimeframe(days)}
                    className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold cursor-pointer transition whitespace-nowrap shrink-0 ${
                      revenueTimeframe === days
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {days}D
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="h-60 relative pt-2 flex flex-col justify-between select-none">
            <div className="absolute left-0 top-0 bottom-7 w-12 flex flex-col justify-between text-[11px] font-mono tabular-nums text-slate-400 text-right pr-2">
              <span>₹{(maxChartVal / 1000).toFixed(0)}k</span>
              <span>₹{((maxChartVal * 0.75) / 1000).toFixed(0)}k</span>
              <span>₹{((maxChartVal * 0.5) / 1000).toFixed(0)}k</span>
              <span>₹{((maxChartVal * 0.25) / 1000).toFixed(0)}k</span>
              <span>₹0</span>
            </div>

            <div className="ml-14 h-full relative border-b border-slate-200">
              <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
                <div className="border-b border-slate-100 w-full h-0" />
                <div className="border-b border-slate-100 w-full h-0" />
                <div className="border-b border-slate-100 w-full h-0" />
                <div className="border-b border-slate-100 w-full h-0" />
                <div className="border-b border-slate-200 w-full h-0" />
              </div>

              {hasAnyRevenueInTimeframe ? (
                <>
                  <svg
                    className="w-full h-full overflow-visible"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                  >
                    <defs>
                      <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#002FA7" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#002FA7" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>
                    <polygon fill="url(#revenueGrad)" points={chartAreaString} />
                    <polyline
                      fill="none"
                      stroke="#002FA7"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                      points={chartPointsString}
                    />
                  </svg>

                  {revenueChartData.map((d, i) => {
                    const leftPercent = (i / (revenueChartData.length - 1)) * 100;
                    const topPercent = 92 - (d.amount / maxChartVal) * 80;
                    const hasValue = d.amount > 0;
                    return (
                      <div
                        key={d.date}
                        style={{ left: `${leftPercent}%`, top: `${topPercent}%` }}
                        onMouseEnter={() => setHoveredPoint(d)}
                        onMouseLeave={() => setHoveredPoint(null)}
                        className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer p-2 z-10 group"
                      >
                        <div
                          className={`w-2.5 h-2.5 rounded-full border-2 transition-transform ${
                            hasValue
                              ? 'border-[#002FA7] bg-white group-hover:scale-125'
                              : 'border-transparent bg-transparent hover:bg-slate-200'
                          }`}
                        />
                      </div>
                    );
                  })}
                </>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-slate-400 text-xs space-y-1.5">
                  <CreditCard className="w-5 h-5 text-slate-300" />
                  <span>No verified payments recorded in the last {revenueTimeframe} days</span>
                </div>
              )}
            </div>

            <div className="ml-14 pt-2 flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>{revenueChartData[0]?.displayDate}</span>
              <span>
                {revenueChartData[Math.floor(revenueChartData.length / 2)]?.displayDate}
              </span>
              <span>{revenueChartData[revenueChartData.length - 1]?.displayDate}</span>
            </div>
          </div>
        </section>

        {/* Right: Recent Activity */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col">
          <div className="flex items-start justify-between gap-2 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">
                Recent Activity
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Student submissions &amp; live attempts
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveAdminTab('Results & Recording')}
              className="text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              View All
            </button>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-64">
            {recentActivities.length === 0 ? (
              <div className="h-full min-h-[160px] flex items-center justify-center text-xs text-slate-400 text-center px-4">
                No recent student submissions recorded yet.
              </div>
            ) : (
              recentActivities.map(log => (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => {
                    if (log.attempt) {
                      setSelectedAttemptForResult(log.attempt);
                      setActiveAdminTab('Results & Recording');
                    }
                  }}
                  className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50/80 px-1.5 rounded-lg transition cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {log.title}
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {log.subtitle}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    {log.scoreLabel && (
                      <div className="text-xs font-bold text-slate-900">
                        {log.scoreLabel}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400">
                      {log.time}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* 6. Secondary Row: Average Score & Live Exam Monitoring */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Average Score (Recent Exams) */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">
                Average Score by Exam
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Class performance across evaluated submissions
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveAdminTab('Evaluation')}
              className="text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              Detailed Analytics →
            </button>
          </div>

          {examScoreAverages.length === 0 ? (
            <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-xs text-slate-400">
              No evaluated exam scores to display yet.
            </div>
          ) : (
            <div className="space-y-4">
              {examScoreAverages.map((ex, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-semibold text-slate-800 truncate">{ex.name}</span>
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                      <span className="text-slate-400 text-[11px]">{ex.attempts} attempts</span>
                      <span className="font-bold text-slate-900">{ex.avgScore}</span>
                    </div>
                  </div>
                  <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#002FA7] rounded-full transition-all duration-300"
                      style={{ width: ex.avgScore }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 text-xs font-mono tabular-nums text-slate-500 flex items-center justify-between">
            <span>Evaluated Submissions: {attempts.length}</span>
            <span>Verified Payments: {payments.filter(p => p.status === 'Verified' || p.status === 'SUCCESS').length}</span>
          </div>
        </section>

        {/* Right: Live Exam Monitoring */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 sm:px-6 border-b border-slate-100 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">
                Live Exam Monitoring
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Active test sessions and recent candidate logs
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums font-semibold text-[#002FA7] whitespace-nowrap shrink-0">
              {liveAttempts} active
            </span>
          </div>

          <div className="overflow-x-auto flex-1">
            {liveMonitoringList.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-xs">
                No active candidate sessions currently in progress.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-[11px] font-semibold text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-5 py-2.5">Student</th>
                    <th className="px-4 py-2.5">Exam</th>
                    <th className="px-4 py-2.5">Started</th>
                    <th className="px-4 py-2.5 text-right">Tab Switches</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {liveMonitoringList.map(row => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedMonitoringStudent(row)}
                      className="hover:bg-slate-50 transition cursor-pointer"
                    >
                      <td className="px-5 py-3 font-medium text-slate-900">{row.student}</td>
                      <td className="px-4 py-3 text-slate-600 truncate max-w-[180px]">{row.exam}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-500">{row.started}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-right">
                        <span
                          className={
                            row.tabSwitches.startsWith('0')
                              ? 'text-slate-600'
                              : 'text-amber-700 font-semibold'
                          }
                        >
                          {row.tabSwitches}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Live Proctor Detail Modal */}
      {selectedMonitoringStudent && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4 font-sans text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-bold text-sm text-slate-900">
                Session Details: {selectedMonitoringStudent.student}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedMonitoringStudent(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer font-bold px-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5 font-mono text-xs divide-y divide-slate-100">
              <div className="flex justify-between pt-1">
                <span className="text-slate-500">Exam</span>
                <span className="font-semibold text-slate-900">{selectedMonitoringStudent.exam}</span>
              </div>
              <div className="flex justify-between pt-2.5">
                <span className="text-slate-500">Started At</span>
                <span className="text-slate-800 tabular-nums">{selectedMonitoringStudent.started}</span>
              </div>
              <div className="flex justify-between pt-2.5">
                <span className="text-slate-500">Tab Switches</span>
                <span className="font-semibold text-amber-700 tabular-nums">
                  {selectedMonitoringStudent.tabSwitches}
                </span>
              </div>
              <div className="flex justify-between pt-2.5">
                <span className="text-slate-500">Proctoring Status</span>
                <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Focused</span>
                </span>
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  showToast(
                    `Warning alert broadcast to ${selectedMonitoringStudent.student}: "Please return focus to exam screen."`
                  );
                  setSelectedMonitoringStudent(null);
                }}
                className="px-3.5 py-2 border border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1.5 transition"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Issue Warning</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedMonitoringStudent(null)}
                className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded-lg cursor-pointer transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <CustomExamModal
        isOpen={showCustomExamModal}
        onClose={() => setShowCustomExamModal(false)}
      />
    </div>
  );
};
