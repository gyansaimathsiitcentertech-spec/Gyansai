import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  SlidersHorizontal,
  Share2,
  CheckCircle2,
  RefreshCw,
  Clock,
  Award,
  Folder,
  FileText
} from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { Exam } from '../../types';
import { getAutoFolderMeta, getRealCustomFolders, isSystemOrLegacyFolderId } from '../../utils/examFolders';

interface CustomExamModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTargetClass?: string;
  initialExamCategory?: string;
  initialFolderId?: string;
  initialFolderName?: string;
  onCreated?: (exam: Exam) => void;
}

const TOTAL_MARKS_PRESETS = [40, 60, 100, 120, 180, 300];
const POSITIVE_MARKS_PRESETS = [1, 2, 4];
const NEGATIVE_MARKS_PRESETS = [0, -0.25, -0.5, -1, -2];
const DURATION_PRESETS = [30, 45, 60, 90, 120, 180];
const CLASS_OPTIONS = ['11th', '12th', 'Repeater', 'Foundation'];
const CATEGORY_OPTIONS = ['Custom', 'JEE Mains', 'JEE Advanced', 'MHT-CET', 'NEET', 'Boards'];

const generateCustomCode = (category?: string): string => {
  const prefix =
    category === 'MHT-CET'
      ? 'CET'
      : category === 'NEET'
      ? 'NEET'
      : category === 'JEE Advanced'
      ? 'ADV'
      : category === 'JEE Mains'
      ? 'JEE'
      : category === 'Boards'
      ? 'BRD'
      : 'CUST';
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `GYAN-${prefix}-${rand}`;
};

const normalizeNegativeMarks = (raw: string): number => {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed === 0) return 0;
  return -Math.abs(parsed);
};

export const CustomExamModal: React.FC<CustomExamModalProps> = ({
  isOpen,
  onClose,
  initialTargetClass,
  initialExamCategory,
  initialFolderId,
  initialFolderName,
  onCreated
}) => {
  const { folders, addExam, setActiveExamIdForShare, showToast } = usePortal();

  const customFolders = useMemo(() => getRealCustomFolders(folders), [folders]);

  const [title, setTitle] = useState('');
  const [totalMarks, setTotalMarks] = useState('100');
  const [positiveMarks, setPositiveMarks] = useState('4');
  const [negativeMarks, setNegativeMarks] = useState('-1');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [targetClass, setTargetClass] = useState('11th');
  const [examCategory, setExamCategory] = useState('Custom');
  const [examCode, setExamCode] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState('');
  const [passPercentage, setPassPercentage] = useState('35');
  const [status, setStatus] = useState<'Live' | 'Draft'>('Live');
  const [instructionsText, setInstructionsText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const nextClass =
      initialTargetClass && CLASS_OPTIONS.includes(initialTargetClass)
        ? initialTargetClass
        : '11th';
    const nextCategory =
      initialExamCategory && initialExamCategory.trim()
        ? initialExamCategory
        : 'Custom';
    const nextFolder =
      initialFolderId && !isSystemOrLegacyFolderId(initialFolderId)
        ? initialFolderId
        : '';

    setTitle('');
    setTotalMarks('100');
    if (nextCategory === 'MHT-CET') {
      setPositiveMarks('2');
      setNegativeMarks('0');
    } else {
      setPositiveMarks('4');
      setNegativeMarks('-1');
    }
    setDurationMinutes('60');
    setTargetClass(nextClass);
    setExamCategory(nextCategory);
    setExamCode(generateCustomCode(nextCategory));
    setSelectedFolderId(nextFolder);
    setPassPercentage('35');
    setStatus('Live');
    setInstructionsText('');
    setError(null);
  }, [isOpen, initialTargetClass, initialExamCategory, initialFolderId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const parsedTotalMarks = Math.max(1, Number(totalMarks) || 0);
  const parsedPositive = Math.max(0.25, Number(positiveMarks) || 0);
  const parsedNegative = normalizeNegativeMarks(negativeMarks);
  const parsedDuration = Math.max(1, Number(durationMinutes) || 0);
  const parsedPassPct = Math.min(100, Math.max(0, Number(passPercentage) || 35));

  const autoFolder = getAutoFolderMeta({
    targetClass,
    examCategory: examCategory === 'Custom' ? '' : examCategory,
    title
  });
  const selectedCustomFolder = customFolders.find(f => f.id === selectedFolderId);
  const targetFolderLabel = selectedCustomFolder?.name || initialFolderName || autoFolder.folderName;

  const estimatedQuestions =
    parsedPositive > 0 ? Math.round((parsedTotalMarks / parsedPositive) * 10) / 10 : 0;

  const handleSubmit = (openShareAfter: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Please enter a custom exam title.');
      return;
    }
    const rawTotal = Number(totalMarks);
    if (!Number.isFinite(rawTotal) || rawTotal <= 0) {
      setError('Please enter valid total marks greater than 0.');
      return;
    }
    const rawPositive = Number(positiveMarks);
    if (!Number.isFinite(rawPositive) || rawPositive <= 0) {
      setError('Marks per correct answer must be greater than 0.');
      return;
    }
    const rawDuration = Number(durationMinutes);
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
      setError('Please enter a valid duration in minutes.');
      return;
    }

    setError(null);

    const cleanCode = (examCode.trim() || generateCustomCode(examCategory))
      .toUpperCase()
      .replace(/\s+/g, '-');

    const customInstructions = instructionsText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    const defaultInstructions = [
      `Total Marks: ${rawTotal} | Duration: ${rawDuration} minutes.`,
      `Marking Scheme: +${rawPositive} for each correct answer, ${parsedNegative} for each incorrect answer.`,
      'No marks are deducted for unattempted questions.',
      'Click Save & Next after selecting each option to record your response.'
    ];

    const finalFolderId = selectedCustomFolder?.id || autoFolder.folderId;
    const finalFolderName = selectedCustomFolder?.name || autoFolder.folderName;

    const created = addExam({
      title: cleanTitle,
      code: cleanCode,
      folderId: finalFolderId,
      folderName: finalFolderName,
      batchIds: [],
      durationMinutes: Math.round(rawDuration),
      totalMarks: Math.round(rawTotal * 100) / 100,
      positiveMarks: Math.round(rawPositive * 100) / 100,
      negativeMarks: Math.round(parsedNegative * 100) / 100,
      sections: [
        {
          id: 'sec-' + Date.now(),
          name: 'Section 1: Custom Questions',
          subject: 'Mathematics',
          questionIds: []
        }
      ],
      questions: [],
      startTime: new Date().toISOString().slice(0, 16),
      endTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
      status,
      isPublic: true,
      publicAccessUrl: `/?cbt=${encodeURIComponent(cleanCode)}`,
      instructions: customInstructions.length > 0 ? customInstructions : defaultInstructions,
      passPercentage: parsedPassPct,
      targetClass,
      examCategory: examCategory.trim() || 'Custom'
    });

    onCreated?.(created);
    onClose();

    if (openShareAfter) {
      setActiveExamIdForShare(created.id);
      showToast(`Custom exam "${created.title}" (${created.totalMarks} marks) ready to share!`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-exam-modal-title"
    >
      <div
        className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#002FA7] text-white flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="custom-exam-modal-title"
                className="text-base font-bold text-slate-900 leading-tight truncate"
              >
                Create Custom Exam
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Set your own title, total marks, marking scheme &amp; duration
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition touch-manipulation"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 py-4 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Custom Exam Title */}
          <div className="space-y-1.5">
            <label
              htmlFor="custom-exam-title"
              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-[#002FA7]" />
              <span>Custom Exam Title</span>
              <span className="text-red-500">*</span>
            </label>
            <input
              id="custom-exam-title"
              type="text"
              autoFocus
              value={title}
              onChange={e => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Chapter Test: Quadratic Equations"
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-base sm:text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
            />
          </div>

          {/* Total Marks */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="custom-exam-total-marks"
                className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
              >
                <Award className="w-3.5 h-3.5 text-[#002FA7]" />
                <span>Total Marks</span>
                <span className="text-red-500">*</span>
              </label>
              {estimatedQuestions > 0 && Number.isInteger(estimatedQuestions) && (
                <span className="text-[11px] font-mono text-slate-500">
                  ≈ {estimatedQuestions} Qs at +{parsedPositive} each
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                id="custom-exam-total-marks"
                type="number"
                min="1"
                step="any"
                inputMode="decimal"
                value={totalMarks}
                onChange={e => setTotalMarks(e.target.value)}
                className="w-full sm:w-28 px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
              />
              <div className="flex flex-wrap gap-1.5">
                {TOTAL_MARKS_PRESETS.map(preset => {
                  const active = Number(totalMarks) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTotalMarks(String(preset))}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                        active
                          ? 'bg-[#002FA7] text-white border-[#002FA7]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Marking Scheme */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="custom-exam-pos-marks"
                className="text-xs font-bold text-slate-800 block"
              >
                Marks per Correct (+)
              </label>
              <input
                id="custom-exam-pos-marks"
                type="number"
                min="0.25"
                step="any"
                inputMode="decimal"
                value={positiveMarks}
                onChange={e => setPositiveMarks(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-bold text-emerald-700 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
              />
              <div className="flex flex-wrap gap-1">
                {POSITIVE_MARKS_PRESETS.map(val => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPositiveMarks(String(val))}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                      Number(positiveMarks) === val
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    +{val}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="custom-exam-neg-marks"
                className="text-xs font-bold text-slate-800 block"
              >
                Negative Marks (Wrong)
              </label>
              <input
                id="custom-exam-neg-marks"
                type="number"
                step="any"
                inputMode="decimal"
                value={negativeMarks}
                onChange={e => setNegativeMarks(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-bold text-rose-700 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
              />
              <div className="flex flex-wrap gap-1">
                {NEGATIVE_MARKS_PRESETS.map(val => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setNegativeMarks(String(val))}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                      parsedNegative === val
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                    }`}
                  >
                    {val === 0 ? '0' : val}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Duration */}
          <div className="space-y-1.5">
            <label
              htmlFor="custom-exam-duration"
              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5 text-[#002FA7]" />
              <span>Duration (minutes)</span>
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <input
                id="custom-exam-duration"
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={durationMinutes}
                onChange={e => setDurationMinutes(e.target.value)}
                className="w-full sm:w-28 px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
              />
              <div className="flex flex-wrap gap-1.5">
                {DURATION_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDurationMinutes(String(preset))}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-semibold border cursor-pointer transition touch-manipulation ${
                      Number(durationMinutes) === preset
                        ? 'bg-[#002FA7] text-white border-[#002FA7]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Class & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="custom-exam-class"
                className="text-xs font-bold text-slate-800 block"
              >
                Target Class
              </label>
              <select
                id="custom-exam-class"
                value={targetClass}
                onChange={e => setTargetClass(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
              >
                {CLASS_OPTIONS.map(cls => (
                  <option key={cls} value={cls}>
                    {cls === 'Repeater' ? 'Repeater / Dropper' : cls === 'Foundation' ? 'Foundation' : `Class ${cls}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="custom-exam-category"
                className="text-xs font-bold text-slate-800 block"
              >
                Exam Category
              </label>
              <select
                id="custom-exam-category"
                value={examCategory}
                onChange={e => setExamCategory(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
              >
                {CATEGORY_OPTIONS.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Code, Pass % & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-1">
              <label
                htmlFor="custom-exam-code"
                className="text-xs font-bold text-slate-800 block"
              >
                Exam Code
              </label>
              <div className="flex items-center gap-1">
                <input
                  id="custom-exam-code"
                  type="text"
                  value={examCode}
                  onChange={e => setExamCode(e.target.value.toUpperCase())}
                  className="w-full min-w-0 px-2.5 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
                <button
                  type="button"
                  onClick={() => setExamCode(generateCustomCode(examCategory))}
                  title="Generate new exam code"
                  className="p-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0 touch-manipulation"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="custom-exam-pass"
                className="text-xs font-bold text-slate-800 block"
              >
                Passing %
              </label>
              <input
                id="custom-exam-pass"
                type="number"
                min="0"
                max="100"
                inputMode="numeric"
                value={passPercentage}
                onChange={e => setPassPercentage(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-800 block">
                Status
              </label>
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                {(['Live', 'Draft'] as const).map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatus(s)}
                    className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer transition touch-manipulation ${
                      status === s
                        ? s === 'Live'
                          ? 'bg-[#002FA7] text-white'
                          : 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Folder Selector */}
          <div className="space-y-1.5">
            <label
              htmlFor="custom-exam-folder"
              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
            >
              <Folder className="w-3.5 h-3.5 text-slate-500" />
              <span>Save in Folder</span>
            </label>
            <select
              id="custom-exam-folder"
              value={selectedFolderId}
              onChange={e => setSelectedFolderId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
            >
              <option value="">Auto ({autoFolder.folderName})</option>
              {customFolders.map(folder => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>

          {/* Optional Custom Instructions */}
          <div className="space-y-1.5">
            <label
              htmlFor="custom-exam-instructions"
              className="text-xs font-bold text-slate-800 block"
            >
              Custom Instructions <span className="font-normal text-slate-400">(optional, one per line)</span>
            </label>
            <textarea
              id="custom-exam-instructions"
              rows={2}
              value={instructionsText}
              onChange={e => setInstructionsText(e.target.value)}
              placeholder="Leave blank to auto-fill marking scheme & duration instructions."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] resize-none"
            />
          </div>

          {/* Live Summary Strip */}
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 space-y-1">
            <div className="text-xs font-bold text-slate-900 truncate">
              {title.trim() || 'Your Custom Exam Title'}
            </div>
            <div className="text-[11px] font-mono text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span className="font-bold text-[#002FA7]">{parsedTotalMarks} Marks</span>
              <span className="text-slate-300">·</span>
              <span>+{parsedPositive} / {parsedNegative}</span>
              <span className="text-slate-300">·</span>
              <span>{parsedDuration} min</span>
              <span className="text-slate-300">·</span>
              <span>{status}</span>
              <span className="text-slate-300">·</span>
              <span className="truncate">{targetFolderLabel}</span>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer transition touch-manipulation"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => handleSubmit(false)}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-white border border-[#002FA7] text-[#002FA7] hover:bg-blue-50 text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition touch-manipulation"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Create Custom Exam</span>
          </button>

          <button
            type="button"
            onClick={() => handleSubmit(true)}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-[#002FA7] hover:bg-blue-800 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition touch-manipulation"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Create &amp; Share Link</span>
          </button>
        </div>
      </div>
    </div>
  );
};
