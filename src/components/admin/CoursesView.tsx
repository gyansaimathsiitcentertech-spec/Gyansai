import React, { useMemo, useRef, useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  Plus,
  Edit2,
  Trash2,
  X,
  Upload,
  ListChecks,
  FileText,
  ExternalLink
} from 'lucide-react';
import { Course } from '../../types';
import { ExamAssignmentPicker } from './ExamAssignmentPicker';
import {
  type ClassFolderKey,
  type StreamFolderKey,
  normalizeClassFolder,
  resolveExamClassFolder,
  resolveExamStreamFolder
} from '../../utils/examFolders';

export const CoursesView: React.FC = () => {
  const {
    courses,
    exams,
    addCourse,
    updateCourse,
    deleteCourse,
    setActiveAdminTab,
    showToast
  } = usePortal();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [assigningCourse, setAssigningCourse] = useState<Course | null>(null);
  const [draftAssignedIds, setDraftAssignedIds] = useState<string[]>([]);

  const [newTitle, setNewTitle] = useState('');
  const [newPrice, setNewPrice] = useState('149');
  const [newSubject, setNewSubject] = useState('MATHEMATICS');
  const [newTargetClass, setNewTargetClass] = useState<ClassFolderKey>('12th');
  const [newCategory, setNewCategory] = useState<'JEE Main' | 'JEE Advanced' | 'MHT-CET' | 'NEET' | 'Class 11/12'>('MHT-CET');
  const [newDescription, setNewDescription] = useState(
    'Prepare smarter with curated video lectures, chapterwise DPPs, and full-length CBT practice exams.'
  );
  const [newThumbnail, setNewThumbnail] = useState(
    'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?auto=format&fit=crop&w=600&q=80'
  );
  const [newExamIds, setNewExamIds] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const examById = useMemo(() => new Map(exams.map(e => [e.id, e])), [exams]);

  const getValidAssignedExams = (course: Course) =>
    (course.examIds || []).map(id => examById.get(id)).filter((e): e is NonNullable<typeof e> => Boolean(e));

  const mapCategoryToStream = (cat?: string): 'All' | StreamFolderKey => {
    const val = (cat || '').toLowerCase();
    if (val.includes('cet')) return 'MHT-CET';
    if (val.includes('neet')) return 'NEET';
    if (val.includes('jee')) return 'JEE';
    return 'All';
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setNewThumbnail(reader.result);
        showToast('Thumbnail uploaded.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddCourse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    addCourse({
      title: newTitle.trim(),
      subtitle: newTitle.trim(),
      subject: newSubject.trim() || 'MATHEMATICS',
      description: newDescription,
      instructor: 'Prof. Taterao Kendre (KT Sir)',
      price: parseInt(newPrice, 10) || 0,
      duration: '6 Months',
      features: ['200+ Video Lectures', 'Chapterwise DPPs', 'Mock Tests included'],
      category: newCategory,
      targetClass: newTargetClass,
      examIds: newExamIds,
      status: 'Published',
      thumbnailUrl: newThumbnail
    });

    setModalOpen(false);
    setNewExamIds([]);
    showToast(
      `Course "${newTitle.trim()}" created${newExamIds.length > 0 ? ` with ${newExamIds.length} assigned exam(s)` : ''}.`
    );
  };

  const handleDelete = (course: Course) => {
    deleteCourse(course.id);
    showToast(`Course "${course.title}" removed permanently.`);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse) return;
    const validIds = (editingCourse.examIds || []).filter(id => examById.has(id));
    updateCourse(editingCourse.id, {
      title: editingCourse.title,
      price: editingCourse.price,
      description: editingCourse.description,
      subject: editingCourse.subject,
      category: editingCourse.category,
      targetClass: editingCourse.targetClass,
      examIds: validIds
    });
    showToast(`Course "${editingCourse.title}" updated (${validIds.length} assigned exams).`);
    setEditingCourse(null);
  };

  const handleOpenAssignModal = (course: Course) => {
    const validExisting = (course.examIds || []).filter(id => examById.has(id));
    setDraftAssignedIds(validExisting);
    setAssigningCourse(course);
  };

  const handleSaveAssignedExams = () => {
    if (!assigningCourse) return;
    const validIds = draftAssignedIds.filter(id => examById.has(id));
    updateCourse(assigningCourse.id, {
      examIds: validIds
    });
    showToast(`Assigned ${validIds.length} exam(s) to "${assigningCourse.title}".`);
    setAssigningCourse(null);
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            Learning
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Course Management
          </h1>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {courses.length} active {courses.length === 1 ? 'course' : 'courses'} · Assign Class 11th / 12th JEE &amp; MHT-CET exams to any course
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewTitle('');
            setNewPrice('149');
            setNewSubject('MATHEMATICS');
            setNewTargetClass('12th');
            setNewCategory('MHT-CET');
            setNewExamIds([]);
            setModalOpen(true);
          }}
          className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Course</span>
        </button>
      </div>

      {/* Grid of Course Cards */}
      {courses.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-slate-500">
          No courses available. Click &quot;New Course&quot; to create one and assign exams.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {courses.map(course => {
            const assignedExams = getValidAssignedExams(course);
            const displayClass = course.targetClass ? normalizeClassFolder(course.targetClass, course.title) : null;

            return (
              <div
                key={course.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col justify-between hover:border-slate-300 transition"
              >
                <div>
                  {/* Course image box */}
                  <div className="h-44 bg-slate-100 border-b border-slate-200 overflow-hidden relative">
                    <img
                      src={
                        course.thumbnailUrl ||
                        'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?auto=format&fit=crop&w=600&q=80'
                      }
                      alt={course.title}
                      className="w-full h-full object-cover"
                    />
                    {course.subject && (
                      <span className="absolute top-3 left-3 px-2 py-0.5 bg-slate-950/75 backdrop-blur-xs text-white font-mono text-[10px] tracking-wider uppercase rounded">
                        {course.subject}
                      </span>
                    )}
                  </div>

                  {/* Card Body */}
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 font-mono text-[10px] font-bold rounded ${
                            course.status === 'Draft'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-[#002FA7] text-white'
                          }`}
                        >
                          {course.status === 'Draft' ? 'DRAFT' : 'LIVE'}
                        </span>
                        <span className="text-slate-500 text-[11px] tabular-nums">
                          {displayClass ? `Class ${displayClass} · ` : ''}
                          {course.enrolledCount || 0} enrolled
                        </span>
                      </div>

                      <span className="text-sm font-bold font-mono text-slate-950 tabular-nums">
                        ₹{course.price}
                      </span>
                    </div>

                    <h3 className="text-sm font-bold text-slate-950">
                      {course.title}
                    </h3>

                    {course.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {course.description.replace(/^##\s*/, '')}
                      </p>
                    )}

                    {/* Assigned Exams Section */}
                    <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-700 tabular-nums">
                        Assigned Exams ({assignedExams.length})
                      </div>

                      {assignedExams.length === 0 ? (
                        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                          No exams assigned yet. Click &quot;Assign Exams&quot; to attach tests.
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
                </div>

                {/* Bottom Actions */}
                <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenAssignModal(course)}
                    className="flex-1 py-1.5 px-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#002FA7] font-semibold text-xs rounded-md flex items-center justify-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                  >
                    <ListChecks className="w-3.5 h-3.5 shrink-0" />
                    <span>Assign Exams ({assignedExams.length})</span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingCourse(course)}
                      className="px-2.5 py-1.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 flex items-center gap-1 text-xs cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3 text-slate-500" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(course)}
                      className="text-red-500 hover:text-red-700 p-1.5 cursor-pointer transition hover:bg-red-50 rounded border border-slate-200"
                      title="Delete Course"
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
      {assigningCourse && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-slate-950 truncate">
                  Assign Exams to &quot;{assigningCourse.title}&quot;
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Filter by Class 11th / 12th &amp; JEE / MHT-CET / NEET and select exams to attach to this course.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssigningCourse(null)}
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
                  assigningCourse.targetClass
                    ? normalizeClassFolder(assigningCourse.targetClass, assigningCourse.title)
                    : 'All'
                }
                defaultStreamFilter={mapCategoryToStream(assigningCourse.category)}
                maxHeightClass="max-h-80"
              />

              {exams.length === 0 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAssigningCourse(null);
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
                  setAssigningCourse(null);
                  setActiveAdminTab('Create Exam');
                }}
                className="text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer"
              >
                + Create a new exam first
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAssigningCourse(null)}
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

      {/* New Course Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-sm text-slate-950">Create New Course</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddCourse} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Course Title *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 12th MHT-CET Mathematics Full Course"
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
                    Track
                  </label>
                  <select
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value as any)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="JEE Main">JEE Main</option>
                    <option value="JEE Advanced">JEE Advanced</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                    <option value="Class 11/12">Class 11/12</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subject Tag
                  </label>
                  <input
                    type="text"
                    value={newSubject}
                    onChange={e => setNewSubject(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs font-mono uppercase"
                  />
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
              </div>

              {/* Course Thumbnail Upload */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Course Thumbnail Image
                </label>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleImageUpload}
                  accept="image/*"
                  className="hidden"
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border border-dashed border-slate-300 rounded-md p-2.5 flex items-center justify-between hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <img
                      src={newThumbnail}
                      alt="Thumbnail preview"
                      className="w-12 h-8 object-cover rounded border"
                    />
                    <span className="text-slate-600 text-xs">Click to upload custom image</span>
                  </div>
                  <Upload className="w-4 h-4 text-[#002FA7]" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newDescription}
                  onChange={e => setNewDescription(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assign Exams to this Course
                </label>
                <ExamAssignmentPicker
                  exams={exams}
                  selectedExamIds={newExamIds}
                  onChange={setNewExamIds}
                  maxHeightClass="max-h-44"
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
                  Save Course
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Course Modal */}
      {editingCourse && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-xl w-full p-6 space-y-4 my-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-sm text-slate-950">Edit Course</h3>
              <button
                type="button"
                onClick={() => setEditingCourse(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Course Title
                </label>
                <input
                  type="text"
                  required
                  value={editingCourse.title}
                  onChange={e => setEditingCourse({ ...editingCourse, title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Class
                  </label>
                  <select
                    value={editingCourse.targetClass ? normalizeClassFolder(editingCourse.targetClass, editingCourse.title) : '12th'}
                    onChange={e => setEditingCourse({ ...editingCourse, targetClass: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Track
                  </label>
                  <select
                    value={editingCourse.category || 'MHT-CET'}
                    onChange={e => setEditingCourse({ ...editingCourse, category: e.target.value as any })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="JEE Main">JEE Main</option>
                    <option value="JEE Advanced">JEE Advanced</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                    <option value="Class 11/12">Class 11/12</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subject Tag
                  </label>
                  <input
                    type="text"
                    value={editingCourse.subject || 'MATHEMATICS'}
                    onChange={e => setEditingCourse({ ...editingCourse, subject: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={editingCourse.price}
                    onChange={e => setEditingCourse({ ...editingCourse, price: parseInt(e.target.value, 10) || 0 })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={editingCourse.description || ''}
                  onChange={e => setEditingCourse({ ...editingCourse, description: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned Exams
                </label>
                <ExamAssignmentPicker
                  exams={exams}
                  selectedExamIds={(editingCourse.examIds || []).filter(id => examById.has(id))}
                  onChange={nextIds => setEditingCourse({ ...editingCourse, examIds: nextIds })}
                  maxHeightClass="max-h-48"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCourse(null)}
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
