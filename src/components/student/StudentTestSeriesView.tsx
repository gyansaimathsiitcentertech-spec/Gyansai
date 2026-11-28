import React, { useMemo, useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import { TestSeries } from '../../types';
import { X, CheckCircle, Play, FileText, Lock } from 'lucide-react';
import { resolveExamClassFolder, resolveExamStreamFolder } from '../../utils/examFolders';

export const StudentTestSeriesView: React.FC = () => {
  const {
    testSeries,
    exams,
    payments,
    settings,
    currentUser,
    addPayment,
    startExamForStudent,
    showToast
  } = usePortal();
  const [selectedSeries, setSelectedSeries] = useState<TestSeries | null>(null);
  const [utrNumber, setUtrNumber] = useState('');

  const activeSeries = testSeries.filter(ts => ts.status !== 'Archived');
  const examById = useMemo(() => new Map(exams.map(e => [e.id, e])), [exams]);

  const isSeriesUnlocked = (ts: TestSeries) => {
    if (!ts.price || ts.price <= 0) return true;
    return payments.some(
      p =>
        (p.status === 'Verified' || p.status === 'SUCCESS') &&
        (p.itemName === ts.title || p.item === ts.title) &&
        (!currentUser?.email || !p.studentEmail || p.studentEmail.toLowerCase() === currentUser.email.toLowerCase())
    );
  };

  const handleConfirmPurchase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeries) return;
    if (!utrNumber.trim()) {
      showToast('Please enter your UPI UTR / Reference number.', 'error');
      return;
    }
    addPayment({
      studentId: currentUser?.id,
      studentName: currentUser?.name || 'Student',
      studentEmail: currentUser?.email || 'student@gyansai.in',
      itemName: selectedSeries.title,
      item: selectedSeries.title,
      itemType: 'Test Series',
      amount: selectedSeries.price,
      transactionId: utrNumber.trim(),
      utr: utrNumber.trim(),
      paymentMode: 'UPI',
      status: 'Pending'
    });
    setUtrNumber('');
    setSelectedSeries(null);
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header */}
      <div>
        <p className="text-xs font-medium text-slate-500 mb-1">
          Marketplace
        </p>
        <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
          Test Series
        </h1>
        <p className="text-xs text-slate-500 mt-1 tabular-nums">
          Compete with All-India ranks · {activeSeries.length} active {activeSeries.length === 1 ? 'series' : 'series'}
        </p>
      </div>

      {/* Live Test Series Grid */}
      {activeSeries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-500">
          No active test series available right now.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {activeSeries.map(ts => {
            const assignedExams = (ts.examIds || [])
              .map(id => examById.get(id))
              .filter((e): e is NonNullable<typeof e> => Boolean(e));
            const unlocked = isSeriesUnlocked(ts);

            return (
              <div
                key={ts.id}
                className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500">
                      {ts.targetClass ? `Class ${ts.targetClass} · ` : ''}
                      {ts.category || 'Test Series'}
                    </span>
                    {unlocked && (
                      <span className="text-[11px] font-semibold text-emerald-700">
                        Unlocked
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-slate-950">
                      {ts.title}
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed mt-1">
                      {ts.description || ts.subtitle}
                    </p>
                  </div>

                  {/* Included / Assigned Exams */}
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

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <div className="text-base font-bold font-mono text-slate-950 tabular-nums">
                      {ts.price > 0 ? `₹${ts.price}` : 'Free'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {assignedExams.length > 0 ? assignedExams.length : (ts.testCount ?? ts.testsCount ?? 0)} mocks
                    </div>
                  </div>

                  {unlocked ? (
                    <span className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold rounded text-xs">
                      Enrolled
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setUtrNumber('');
                        setSelectedSeries(ts);
                      }}
                      className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded-md cursor-pointer transition"
                    >
                      Buy now
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer Note */}
      <div className="pt-2 text-xs text-slate-500 leading-relaxed">
        Payment is manual via UPI/bank transfer. After submitting your UTR, admin verifies &amp; unlocks within <span className="font-semibold text-slate-800">1 hour</span>.
      </div>

      {/* UPI Checkout Modal */}
      {selectedSeries && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[10px] font-mono uppercase text-slate-400">UPI / BANK CHECKOUT</div>
                <h3 className="text-sm font-bold text-slate-950">{selectedSeries.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSeries(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded p-4 space-y-2 text-xs">
              <div className="flex justify-between font-bold text-slate-900">
                <span>Amount Payable:</span>
                <span className="font-mono text-[#002FA7]">₹{selectedSeries.price}</span>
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
                  onClick={() => setSelectedSeries(null)}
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
