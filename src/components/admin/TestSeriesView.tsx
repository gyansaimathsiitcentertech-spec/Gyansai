import React, { useMemo, useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  Plus,
  Share2,
  Edit2,
  Trash2,
  X,
  ListChecks,
  FileText,
  ExternalLink
} from 'lucide-react';
import { TestSeries } from '../../types';
import { ExamAssignmentPicker } from './ExamAssignmentPicker';
import {
  type ClassFolderKey,
  type StreamFolderKey,
  normalizeClassFolder,
  resolveExamClassFolder,
  resolveExamStreamFolder
} from '../../utils/examFolders';

export const TestSeriesView: React.FC = () => {
  const {
    testSeries,
    exams,
    addTestSeries,
    updateTestSeries,
    deleteTestSeries,
    setActiveAdminTab,
    showToast
  } = usePortal();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<TestSeries | null>(null);
  const [assigningSeries, setAssigningSeries] = useState<TestSeries | null>(null);
  const [draftAssignedIds, setDraftAssignedIds] = useState<string[]>([]);

  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newPrice, setNewPrice] = useState('99');
  const [newExamsCount, setNewExamsCount] = useState('5');
  const [newTargetClass, setNewTargetClass] = useState<ClassFolderKey>('12th');
  const [newCategory, setNewCategory] = useState<'IIT-JEE' | 'MHT-CET' | 'NEET' | 'Chapterwise'>('IIT-JEE');
  const [newExamIds, setNewExamIds] = useState<string[]>([]);

  const examById = useMemo(() => new Map(exams.map(e => [e.id, e])), [exams]);

  const getValidAssignedExams = (ts: TestSeries) =>
    (ts.examIds || []).map(id => examById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));

  const mapCategoryToStream = (cat?: string): 'All' | StreamFolderKey => {
    const val = (cat || '').toLowerCase();
    if (val.includes('cet')) return 'MHT-CET';
    if (val.includes('neet')) return 'NEET';
    if (val.includes('jee')) return 'JEE';
    return 'All';
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const plannedCount = parseInt(newExamsCount, 10) || 0;
    const effectiveCount = newExamIds.length > 0 ? Math.max(plannedCount, newExamIds.length) : (plannedCount || 5);

    addTestSeries({
      title: newTitle.trim(),
      subtitle: newSubtitle.trim() || 'Comprehensive mock assessments for entrance examinations.',
      description: newSubtitle.trim() || 'Full-length mocks + chapter tests with All India Ranking.',
      price: parseInt(newPrice, 10) || 0,
      testsCount: effectiveCount,
      testCount: effectiveCount,
      validity: '1 Year',
      category: newCategory,
      targetClass: newTargetClass,
      features: ['All India Rank prediction', 'Real NTA Exam CBT UI', 'Detailed solution analysis'],
      examIds: newExamIds,
      status: 'Active'
    });

    setModalOpen(false);
    setNewExamIds([]);
    showToast(
      `Test series "${newTitle.trim()}" created${newExamIds.length > 0 ? ` with ${newExamIds.length} assigned exam(s)` : ''}.`
    );
  };

  const handleDelete = (ts: TestSeries) => {
    deleteTestSeries(ts.id);
    showToast(`Test series "${ts.title}" removed permanently.`);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSeries) return;
    const validIds = (editingSeries.examIds || []).filter(id => examById.has(id));
    const effectiveCount =
      validIds.length > 0
        ? Math.max(editingSeries.testsCount || 0, validIds.length)
        : editingSeries.testsCount || 1;
    updateTestSeries(editingSeries.id, {
      title: editingSeries.title,
      subtitle: editingSeries.subtitle,
      description: editingSeries.subtitle,
      price: editingSeries.price,
      category: editingSeries.category,
      targetClass: editingSeries.targetClass,
      examIds: validIds,
      testsCount: effectiveCount,
      testCount: effectiveCount
    });
    showToast(`Test series "${editingSeries.title}" updated (${validIds.length} assigned exams).`);
    setEditingSeries(null);
  };

  const handleOpenAssignModal = (ts: TestSeries) => {
    const validExisting = (ts.examIds || []).filter(id => examById.has(id));
    setDraftAssignedIds(validExisting);
    setAssigningSeries(ts);
  };

  const handleSaveAssignedExams = () => {
    if (!assigningSeries) return;
    const validIds = draftAssignedIds.filter(id => examById.has(id));
    const nextCount = validIds.length > 0 ? validIds.length : (assigningSeries.testsCount || 0);
    updateTestSeries(assigningSeries.id, {
      examIds: validIds,
      testsCount: nextCount,
      testCount: nextCount
    });
    showToast(`Assigned ${validIds.length} exam(s) to "${assigningSeries.title}".`);
    setAssigningSeries(null);
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            Storefront
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Test Series
          </h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {testSeries.length} published {testSeries.length === 1 ? 'package' : 'packages'} · Assign exams by Class 11th / 12th &amp; JEE / MHT-CET
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewTitle('');
            setNewSubtitle('');
            setNewPrice('99');
            setNewExamsCount('5');
            setNewTargetClass('12th');
            setNewCategory('IIT-JEE');
            setNewExamIds([]);
            setModalOpen(true);
          }}
          className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Test Series</span>
        </button>
      </div>

      {/* Cards Grid */}
      {testSeries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-500">
          No test series available. Click &quot;New Test Series&quot; to create one and assign exams.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {testSeries.map(ts => {
            const assignedExams = getValidAssignedExams(ts);
            const displayClass = ts.targetClass ? normalizeClassFolder(ts.targetClass, ts.title) : null;

            return (
              <div
                key={ts.id}
                className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 flex flex-col justify-between hover:border-slate-300 transition"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 font-mono text-[10px] font-bold rounded ${
                          ts.status === 'Archived'
                            ? 'bg-slate-200 text-slate-700'
                            : 'bg-[#002FA7] text-white'
                        }`}
                      >
                        {ts.status === 'Archived' ? 'ARCHIVED' : 'LIVE'}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500">
                        {displayClass ? `Class ${displayClass} · ` : ''}
                        {ts.category || 'IIT-JEE'}
                      </span>
                    </div>

                    <span className="text-sm font-bold font-mono text-slate-950 tabular-nums">
                      ₹{ts.price}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-slate-950">
                      {ts.title}
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed mt-1 line-clamp-2">
                      {ts.subtitle || ts.description}
                    </p>
                  </div>

                  {/* Assigned Exams Preview */}
                  <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 tabular-nums">
                        Assigned Exams ({assignedExams.length})
                      </span>
                      {ts.testsCount > assignedExams.length && (
                        <span className="text-slate-400 tabular-nums">
                          Target: {ts.testsCount} mocks
                        </span>
                      )}
                    </div>

                    {assignedExams.length === 0 ? (
                      <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        No exams linked yet. Click &quot;Assign Exams&quot; below to add papers.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {assignedExams.slice(0, 3).map(ex => (
                          <div
                            key={ex.id}
                            className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 border border-slate-200/80 rounded px-2 py-1"
                          >
                            <span className="font-medium text-slate-800 truncate flex items-center gap-1.5">
                              <FileText className="w-3 h-3 text-[#002FA7] shrink-0" />
                              <span className="truncate">{ex.title}</span>
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 shrink-0">
                              {resolveExamClassFolder(ex)}/{resolveExamStreamFolder(ex)}
                            </span>
                          </div>
                        ))}
                        {assignedExams.length > 3 && (
                          <div className="text-[11px] text-[#002FA7] font-semibold pl-1 tabular-nums">
                            +{assignedExams.length - 3} more assigned {assignedExams.length - 3 === 1 ? 'exam' : 'exams'}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Actions Row */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenAssignModal(ts)}
                    className="flex-1 py-1.5 px-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#002FA7] font-semibold text-xs rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                  >
                    <ListChecks className="w-3.5 h-3.5 shrink-0" />
                    <span>Assign Exams ({assignedExams.length})</span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(window.location.origin + `?series=${ts.id}`);
                        showToast('Test series link copied!');
                      }}
                      className="p-1.5 border border-slate-200 rounded text-slate-600 hover:bg-slate-50 cursor-pointer"
                      title="Share link"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingSeries(ts)}
                      className="p-1.5 border border-slate-200 rounded text-slate-600 hover:bg-slate-50 cursor-pointer"
                      title="Edit test series"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(ts)}
                      className="p-1.5 border border-slate-200 rounded text-red-500 hover:bg-red-50 cursor-pointer"
                      title="Delete package"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dedicated Assign Exams Modal */}
      {assigningSeries && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-slate-950 truncate">
                  Assign Exams to &quot;{assigningSeries.title}&quot;
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Filter by Class 11th / 12th &amp; JEE / MHT-CET / NEET and select exams to include in this Test Series.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssigningSeries(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              <ExamAssignmentPicker
                exams={exams}
                selectedExamIds={draftAssignedIds}
                onChange={setDraftAssignedIds}
                defaultClassFilter={
                  assigningSeries.targetClass
                    ? normalizeClassFolder(assigningSeries.targetClass, assigningSeries.title)
                    : 'All'
                }
                defaultStreamFilter={mapCategoryToStream(assigningSeries.category)}
                maxHeightClass="max-h-80"
              />

              {exams.length === 0 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAssigningSeries(null);
                      setActiveAdminTab('Create Exam');
                    }}
                    className="px-3.5 py-2 bg-[#002FA7] text-white rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Go to Create Exam</span>
                  </button>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setAssigningSeries(null);
                  setActiveAdminTab('Create Exam');
                }}
                className="text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer"
              >
                + Create a new exam first
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAssigningSeries(null)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-100 cursor-pointer font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAssignedExams}
                  className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white rounded-md font-semibold cursor-pointer"
                >
                  Save Assigned Exams ({draftAssignedIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Test Series Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-sm text-slate-950">Create New Test Series</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAdd} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Test Series Title *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 11th JEE Mains Full Test Series"
                  value={newTitle}
                  onChange={e => setNewTitle(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Class
                  </label>
                  <select
                    value={newTargetClass}
                    onChange={e => setNewTargetClass(e.target.value as ClassFolderKey)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value as any)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="IIT-JEE">IIT-JEE</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                    <option value="Chapterwise">Chapterwise</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={newPrice}
                    onChange={e => setNewPrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Planned Mocks
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={newExamsCount}
                    onChange={e => setNewExamsCount(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Subtitle / Description
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. 25 Full-length mocks + chapter tests with All India Ranking."
                  value={newSubtitle}
                  onChange={e => setNewSubtitle(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assign Exams to this Test Series
                </label>
                <ExamAssignmentPicker
                  exams={exams}
                  selectedExamIds={newExamIds}
                  onChange={setNewExamIds}
                  maxHeightClass="max-h-48"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white rounded-md font-semibold cursor-pointer"
                >
                  Save Test Series
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Test Series Modal */}
      {editingSeries && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-sm text-slate-950">Edit Test Series</h3>
              <button
                type="button"
                onClick={() => setEditingSeries(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={editingSeries.title}
                  onChange={e => setEditingSeries({ ...editingSeries, title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Class
                  </label>
                  <select
                    value={editingSeries.targetClass ? normalizeClassFolder(editingSeries.targetClass, editingSeries.title) : '12th'}
                    onChange={e => setEditingSeries({ ...editingSeries, targetClass: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={editingSeries.category || 'IIT-JEE'}
                    onChange={e => setEditingSeries({ ...editingSeries, category: e.target.value as any })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="IIT-JEE">IIT-JEE</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                    <option value="Chapterwise">Chapterwise</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={editingSeries.price}
                    onChange={e => setEditingSeries({ ...editingSeries, price: parseInt(e.target.value, 10) || 0 })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Number of Mocks
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={editingSeries.testsCount || editingSeries.testCount || 1}
                    onChange={e =>
                      setEditingSeries({
                        ...editingSeries,
                        testsCount: parseInt(e.target.value, 10) || 1,
                        testCount: parseInt(e.target.value, 10) || 1
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Subtitle
                </label>
                <textarea
                  rows={2}
                  value={editingSeries.subtitle || ''}
                  onChange={e => setEditingSeries({ ...editingSeries, subtitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned Exams
                </label>
                <ExamAssignmentPicker
                  exams={exams}
                  selectedExamIds={(editingSeries.examIds || []).filter(id => examById.has(id))}
                  onChange={nextIds => setEditingSeries({ ...editingSeries, examIds: nextIds })}
                  maxHeightClass="max-h-48"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSeries(null)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white rounded-md font-semibold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
