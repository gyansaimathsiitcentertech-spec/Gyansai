import React, { useMemo, useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import { Course } from '../../types';
import { X, CheckCircle, Play, FileText, Lock } from 'lucide-react';
import { resolveExamClassFolder, resolveExamStreamFolder } from '../../utils/examFolders';

export const StudentCoursesView: React.FC = () => {
  const {
    courses,
    exams,
    payments,
    settings,
    currentUser,
    addPayment,
    startExamForStudent,
    showToast
  } = usePortal();
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [utrNumber, setUtrNumber] = useState('');

  const publishedCourses = courses.filter(c => c.status !== 'Draft');
  const examById = useMemo(() => new Map(exams.map(e => [e.id, e])), [exams]);

  const isCourseUnlocked = (course: Course) => {
    if (!course.price || course.price <= 0) return true;
    return payments.some(
      p =>
        (p.status === 'Verified' || p.status === 'SUCCESS') &&
        (p.itemName === course.title || p.item === course.title) &&
        (!currentUser?.email || !p.studentEmail || p.studentEmail.toLowerCase() === currentUser.email.toLowerCase())
    );
  };

  const handleConfirmPurchase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse) return;
    if (!utrNumber.trim()) {
      showToast('Please enter your UPI UTR / Reference number.', 'error');
      return;
    }
    addPayment({
      studentId: currentUser?.id,
      studentName: currentUser?.name || 'Student',
      studentEmail: currentUser?.email || 'student@gyansai.in',
      itemName: selectedCourse.title,
      item: selectedCourse.title,
      itemType: 'Course',
      amount: selectedCourse.price,
      transactionId: utrNumber.trim(),
      utr: utrNumber.trim(),
      paymentMode: 'UPI',
      status: 'Pending'
    });
    setUtrNumber('');
    setSelectedCourse(null);
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header */}
      <div>
        <p className="text-xs font-medium text-slate-500 mb-1">
          Learning
        </p>
        <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
          Courses
        </h1>
        <p className="text-xs text-slate-500 mt-1 tabular-nums">
          {publishedCourses.length} published {publishedCourses.length === 1 ? 'course' : 'courses'} available
        </p>
      </div>

      {/* Live Courses Grid */}
      {publishedCourses.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-500">
          No published courses available right now. Check back soon.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {publishedCourses.map(course => {
            const assignedExams = (course.examIds || [])
              .map(id => examById.get(id))
              .filter((e): e is NonNullable<typeof e> => Boolean(e));
            const unlocked = isCourseUnlocked(course);

            return (
              <div
                key={course.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="h-44 bg-slate-100 border-b border-slate-200 relative overflow-hidden">
                    <img
                      src={
                        course.thumbnailUrl ||
                        'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?auto=format&fit=crop&w=600&q=80'
                      }
                      alt={course.title}
                      className="w-full h-full object-cover opacity-95"
                    />
                  </div>

                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 uppercase">
                        {course.targetClass ? `Class ${course.targetClass} · ` : ''}
                        {course.subject || course.category || 'Mathematics'}
                      </span>
                      {unlocked && (
                        <span className="text-[11px] font-semibold text-emerald-700">
                          Unlocked
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-slate-950">
                        {course.title}
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-relaxed line-clamp-2 mt-1">
                        {(course.description || course.subtitle || '').replace(/^##\s*/, '')}
                      </p>
                    </div>

                    {/* Assigned Exams inside Course */}
                    {assignedExams.length > 0 && (
                      <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-700 tabular-nums">
                          Included Exams ({assignedExams.length})
                        </div>
                        <div className="space-y-1.5">
                          {assignedExams.map(ex => (
                            <div
                              key={ex.id}
                              className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded px-2.5 py-1.5"
                            >
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-slate-900 truncate flex items-center gap-1.5">
                                  <FileText className="w-3 h-3 text-[#002FA7] shrink-0" />
                                  <span className="truncate">{ex.title}</span>
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                                  {resolveExamClassFolder(ex)}/{resolveExamStreamFolder(ex)} · {ex.durationMinutes || 60}m
                                </div>
                              </div>

                              {unlocked ? (
                                <button
                                  type="button"
                                  onClick={() => startExamForStudent(ex.id)}
                                  className="px-2 py-1 bg-[#002FA7] hover:bg-blue-800 text-white rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  <Play className="w-2.5 h-2.5" />
                                  <span>Start</span>
                                </button>
                              ) : (
                                <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between">
                  <span className="font-bold font-mono text-sm text-slate-900 tabular-nums">
                    {course.price > 0 ? `₹${course.price}` : 'Free'}
                  </span>

                  {unlocked ? (
                    <span className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold rounded text-xs">
                      Enrolled
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setUtrNumber('');
                        setSelectedCourse(course);
                      }}
                      className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md cursor-pointer transition"
                    >
                      Buy ₹{course.price}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Manual UPI Checkout Modal using live Admin InstituteSettings */}
      {selectedCourse && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[10px] font-mono uppercase text-slate-400">UPI / BANK CHECKOUT</div>
                <h3 className="text-sm font-bold text-slate-950">{selectedCourse.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCourse(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded p-4 space-y-2 text-xs">
              <div className="flex justify-between font-bold text-slate-900">
                <span>Amount Payable:</span>
                <span className="font-mono text-[#002FA7]">₹{selectedCourse.price}</span>
              </div>
              {settings?.upiId && (
                <div className="flex justify-between text-slate-700">
                  <span>UPI ID:</span>
                  <span className="font-mono font-semibold">{settings.upiId}</span>
                </div>
              )}
              {settings?.bankName && (
                <div className="flex justify-between text-slate-600">
                  <span>Bank:</span>
                  <span>{settings.bankName}</span>
                </div>
              )}
              {settings?.accountNo && (
                <div className="flex justify-between text-slate-600">
                  <span>Account / IFSC:</span>
                  <span className="font-mono">{settings.accountNo} / {settings.ifsc}</span>
                </div>
              )}
              {settings?.upiQrCodeUrl && (
                <div className="pt-2 flex justify-center">
                  <img
                    src={settings.upiQrCodeUrl}
                    alt="Institute UPI QR"
                    className="w-40 h-40 object-contain border border-slate-200 rounded bg-white p-1"
                  />
                </div>
              )}
            </div>

            <form onSubmit={handleConfirmPurchase} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Enter 12-digit UPI UTR / Transaction Reference *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., 432198765432"
                  value={utrNumber}
                  onChange={e => setUtrNumber(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded text-xs font-mono focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedCourse(null)}
                  className="px-4 py-2 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded flex items-center space-x-1.5 cursor-pointer"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>Submit Payment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
