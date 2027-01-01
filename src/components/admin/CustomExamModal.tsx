import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  FolderPlus,
  Folder,
  FileText,
  Users,
  Plus,
  Search,
  Share2,
  RefreshCw,
  Check,
  Calendar
} from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { Exam, ExamFolder } from '../../types';
import {
  getAutoFolderMeta,
  getRealCustomFolders,
  isSystemOrLegacyFolderId,
  normalizeClassFolder,
  normalizeStreamFolder
} from '../../utils/examFolders';
import { getMeaningfulQuestionText, getQuestionImageSrc, resolveQuestionType } from '../../utils/imageCompress';
import {
  getQuestionDateKey,
  formatDateKeyLabel,
  getUploadDateSummary,
  matchesQuestionDateFilter,
  sortQuestionsBySequenceIfNumbered,
  sortQuestionsNewestFirst
} from '../../utils/questionDate';
import { QuestionPickerPagination } from './QuestionPickerPagination';

interface CustomExamModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTargetClass?: string;
  initialExamCategory?: string;
  initialFolderId?: string;
  initialFolderName?: string;
  onCreated?: (exam: Exam, folder?: ExamFolder, openQuestionsAfter?: boolean) => void;
}

type ModalTab = 'info' | 'questions' | 'students';

interface ExamTagPreset {
  tag: string;
  label: string;
  pos: number;
  neg: number; // stored as positive magnitude for UI input
}

const EXAM_TAG_PRESETS: ExamTagPreset[] = [
  { tag: 'JEE Mains', label: 'JEE Mains (+4/−1)', pos: 4, neg: 1 },
  { tag: 'JEE Advanced', label: 'JEE Advanced (+4/−1)', pos: 4, neg: 1 },
  { tag: 'MHT-CET', label: 'MHT-CET (+2/−0)', pos: 2, neg: 0 },
  { tag: 'NEET', label: 'NEET (+4/−1)', pos: 4, neg: 1 },
  { tag: 'Foundation', label: 'Foundation (+4/−0)', pos: 4, neg: 0 }
];

const CLASS_OPTIONS = [
  { value: '11th', label: 'Class 11th' },
  { value: '12th', label: 'Class 12th' },
  { value: 'Repeater', label: 'Repeater / Dropper' },
  { value: 'Foundation', label: 'Foundation' }
];

const SUBJECT_OPTIONS = [
  'Mathematics',
  'Combined PCM',
  'Combined PCMB',
  'Physics',
  'Chemistry'
];

const generateExamCode = (): string => {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `GYAN-${num}`;
};

const parseNegativeMagnitude = (raw: string): number => {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed === 0) return 0;
  return Math.abs(parsed);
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
  const {
    folders,
    questions,
    batches,
    users,
    addFolder,
    addExam,
    setActiveExamIdForShare,
    showToast
  } = usePortal();

  const customFolders = useMemo(() => getRealCustomFolders(folders), [folders]);

  const [activeTab, setActiveTab] = useState<ModalTab>('info');
  const [folderName, setFolderName] = useState('');
  const [examName, setExamName] = useState('');
  const [targetClass, setTargetClass] = useState('11th');
  const [selectedTag, setSelectedTag] = useState('JEE Mains');
  const [isCustomTagMode, setIsCustomTagMode] = useState(false);
  const [customTagInput, setCustomTagInput] = useState('');
  const [positiveMarks, setPositiveMarks] = useState('4');
  const [negativeMarksInput, setNegativeMarksInput] = useState('1');
  const [subject, setSubject] = useState('Mathematics');
  const [passingMarks, setPassingMarks] = useState('0');
  const [durationMinutes, setDurationMinutes] = useState('180');
  const [isPublish, setIsPublish] = useState(true);
  const [webcamEnabled, setWebcamEnabled] = useState(true);
  const [randomizeQuestions, setRandomizeQuestions] = useState(false);
  const [examCode, setExamCode] = useState(generateExamCode);
  const [instructionsText, setInstructionsText] = useState('');
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionDateFilter, setQuestionDateFilter] = useState('all');
  const [questionDateFrom, setQuestionDateFrom] = useState('');
  const [questionDateTo, setQuestionDateTo] = useState('');
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(20);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const validClass =
      initialTargetClass && CLASS_OPTIONS.some(c => c.value === initialTargetClass)
        ? initialTargetClass
        : '11th';
    const preset = EXAM_TAG_PRESETS.find(
      p => p.tag.toLowerCase() === (initialExamCategory || '').toLowerCase()
    );

    setActiveTab('info');
    setFolderName(initialFolderName || '');
    setExamName('');
    setTargetClass(validClass);

    if (preset) {
      setSelectedTag(preset.tag);
      setIsCustomTagMode(false);
      setCustomTagInput('');
      setPositiveMarks(String(preset.pos));
      setNegativeMarksInput(String(preset.neg));
    } else if (initialExamCategory && initialExamCategory.trim()) {
      setSelectedTag('__custom__');
      setIsCustomTagMode(true);
      setCustomTagInput(initialExamCategory.trim());
      setPositiveMarks('4');
      setNegativeMarksInput('1');
    } else {
      setSelectedTag('JEE Mains');
      setIsCustomTagMode(false);
      setCustomTagInput('');
      setPositiveMarks('4');
      setNegativeMarksInput('1');
    }

    setSubject('Mathematics');
    setPassingMarks('0');
    setDurationMinutes(preset?.tag === 'MHT-CET' ? '90' : '180');
    setIsPublish(true);
    setWebcamEnabled(true);
    setRandomizeQuestions(false);
    setExamCode(generateExamCode());
    setInstructionsText('');
    setSelectedQuestionIds([]);
    setQuestionSearch('');
    setQuestionDateFilter('all');
    setQuestionDateFrom('');
    setQuestionDateTo('');
    setSelectedBatchIds([]);
    setError(null);
  }, [isOpen, initialTargetClass, initialExamCategory, initialFolderName, initialFolderId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const classLabel =
    CLASS_OPTIONS.find(c => c.value === targetClass)?.label || `Class ${targetClass}`;

  const uploadDateSummary = useMemo(() => getUploadDateSummary(questions), [questions]);

  const filteredQuestions = useMemo(() => {
    const term = questionSearch.trim().toLowerCase();
    const matched = questions.filter(q => {
      if (!matchesQuestionDateFilter(q, questionDateFilter, questionDateFrom, questionDateTo)) {
        return false;
      }
      if (!term) return true;
      return (
        (q.code || '').toLowerCase().includes(term) ||
        (q.topic || '').toLowerCase().includes(term) ||
        (q.subject || '').toLowerCase().includes(term) ||
        (q.questionText || '').toLowerCase().includes(term)
      );
    });
    return sortQuestionsNewestFirst(matched);
  }, [questions, questionSearch, questionDateFilter, questionDateFrom, questionDateTo]);

  useEffect(() => {
    setQuestionPage(1);
  }, [questionSearch, questionDateFilter, questionDateFrom, questionDateTo, questionPageSize]);

  const questionTotalPages = Math.max(1, Math.ceil(filteredQuestions.length / questionPageSize));
  const safeQuestionPage = Math.min(questionPage, questionTotalPages);
  const paginatedQuestions = useMemo(() => {
    const start = (safeQuestionPage - 1) * questionPageSize;
    return filteredQuestions.slice(start, start + questionPageSize);
  }, [filteredQuestions, safeQuestionPage, questionPageSize]);

  const filteredQIds = filteredQuestions.map(q => q.id);
  const allFilteredQSelected =
    filteredQIds.length > 0 && filteredQIds.every(id => selectedQuestionIds.includes(id));

  const handleToggleAllFilteredQuestions = () => {
    if (allFilteredQSelected) {
      const fSet = new Set(filteredQIds);
      setSelectedQuestionIds(prev => prev.filter(id => !fSet.has(id)));
    } else {
      setSelectedQuestionIds(prev => Array.from(new Set([...prev, ...filteredQIds])));
    }
  };

  const matchingStudents = useMemo(() => {
    return users.filter(u => {
      if (u.role !== 'student') return false;
      if (selectedBatchIds.length > 0 && u.batchId && selectedBatchIds.includes(u.batchId)) {
        return true;
      }
      const haystack = `${u.batchName || ''} ${u.targetExam || ''} ${u.collegeName || ''}`.toLowerCase();
      return haystack.includes(targetClass.toLowerCase());
    });
  }, [users, selectedBatchIds, targetClass]);

  if (!isOpen) return null;

  const parsedPos = Math.max(0.25, Number(positiveMarks) || 4);
  const negMag = parseNegativeMagnitude(negativeMarksInput);
  const negStored = negMag === 0 ? 0 : -negMag;
  const negBadgeLabel = negMag === 0 ? '0' : `-${negMag}`;
  const effectiveTag = isCustomTagMode
    ? customTagInput.trim() || 'Custom'
    : selectedTag;
  const estimatedTotalMarks =
    selectedQuestionIds.length > 0
      ? Math.round(selectedQuestionIds.length * parsedPos * 100) / 100
      : Math.round(parsedPos * 25 * 100) / 100;

  const handleSelectPreset = (preset: ExamTagPreset) => {
    setIsCustomTagMode(false);
    setSelectedTag(preset.tag);
    setPositiveMarks(String(preset.pos));
    setNegativeMarksInput(String(preset.neg));
    if (preset.tag === 'MHT-CET') {
      setDurationMinutes('90');
    } else if (durationMinutes === '90') {
      setDurationMinutes('180');
    }
  };

  const handleToggleCustomTag = () => {
    setIsCustomTagMode(true);
    setSelectedTag('__custom__');
  };

  const handleToggleQuestion = (id: string) => {
    setSelectedQuestionIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  const handleToggleBatch = (batchId: string) => {
    setSelectedBatchIds(prev =>
      prev.includes(batchId) ? prev.filter(id => id !== batchId) : [...prev, batchId]
    );
  };

  const handleSubmit = (openShareAfter: boolean) => {
    const cleanFolder = folderName.trim();
    const cleanExam = examName.trim();

    if (!cleanFolder) {
      setActiveTab('info');
      setError('Please enter a Folder Name.');
      return;
    }
    if (!cleanExam) {
      setActiveTab('info');
      setError('Please enter an Exam Name.');
      return;
    }
    if (isCustomTagMode && !customTagInput.trim()) {
      setActiveTab('info');
      setError('Please enter your custom exam name/tag.');
      return;
    }

    const rawPos = Number(positiveMarks);
    if (!Number.isFinite(rawPos) || rawPos <= 0) {
      setActiveTab('info');
      setError('Correct Marks (+) must be greater than 0.');
      return;
    }

    const rawDuration = Number(durationMinutes);
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
      setActiveTab('info');
      setError('Duration (mins) must be greater than 0.');
      return;
    }

    setError(null);

    const normalizedClass = normalizeClassFolder(targetClass, `${cleanFolder} ${cleanExam}`);
    const normalizedStream = normalizeStreamFolder(effectiveTag, `${cleanFolder} ${cleanExam}`);
    const autoMeta = getAutoFolderMeta({
      targetClass: normalizedClass,
      examCategory: effectiveTag,
      title: cleanExam,
      folderName: cleanFolder
    });

    // Reuse an existing custom folder if name matches (or came from active context), otherwise create one
    let resolvedFolder: ExamFolder | undefined =
      initialFolderId &&
      !isSystemOrLegacyFolderId(initialFolderId) &&
      initialFolderName?.trim().toLowerCase() === cleanFolder.toLowerCase()
        ? customFolders.find(f => f.id === initialFolderId)
        : customFolders.find(f => f.name.trim().toLowerCase() === cleanFolder.toLowerCase());

    if (!resolvedFolder) {
      resolvedFolder = addFolder({
        name: cleanFolder,
        description: `${classLabel} · ${effectiveTag} (${subject})`,
        category: effectiveTag,
        targetClass: normalizedClass,
        color: normalizedClass === '12th' ? 'indigo' : 'blue'
      });
    }

    const cleanCode = (examCode.trim() || generateExamCode())
      .toUpperCase()
      .replace(/\s+/g, '-');

    const selectedQuestionObjects = sortQuestionsBySequenceIfNumbered(
      questions
        .filter(q => selectedQuestionIds.includes(q.id))
        .map(q => {
          const imgSrc = getQuestionImageSrc(q);
          return {
            ...q,
            questionType: resolveQuestionType(q),
            questionImageUrl: imgSrc || undefined,
            imageUrl: imgSrc || undefined
          };
        })
    );

    const totalMarksValue =
      selectedQuestionObjects.length > 0
        ? Math.round(selectedQuestionObjects.length * rawPos * 100) / 100
        : Math.round(rawPos * 25 * 100) / 100;

    const rawPassMarks = Math.max(0, Number(passingMarks) || 0);
    const computedPassPct =
      rawPassMarks > 0 && totalMarksValue > 0
        ? Math.min(100, Math.round((rawPassMarks / totalMarksValue) * 100))
        : 35;

    const customInstructions = instructionsText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    const defaultInstructions = [
      `Marking Scheme: +${rawPos} for correct answer, ${negStored} for incorrect response.`,
      `Duration: ${Math.round(rawDuration)} minutes | Passing marks: ${rawPassMarks}.`,
      'No negative marks for unattempted questions.',
      'Use Save & Next after selecting each option to record your response.'
    ];

    const created = addExam({
      title: cleanExam,
      code: cleanCode,
      folderId: resolvedFolder.id || autoMeta.folderId,
      folderName: resolvedFolder.name || cleanFolder,
      batchIds: selectedBatchIds,
      durationMinutes: Math.round(rawDuration),
      totalMarks: totalMarksValue,
      positiveMarks: Math.round(rawPos * 100) / 100,
      negativeMarks: Math.round(negStored * 100) / 100,
      sections: [
        {
          id: 'sec-' + Date.now(),
          name: `${subject} Section`,
          subject,
          questionIds: selectedQuestionObjects.map(q => q.id),
          instructions: `+${rawPos} for correct answer, ${negStored} for wrong response.`
        }
      ],
      questions: selectedQuestionObjects,
      startTime: new Date().toISOString().slice(0, 16),
      endTime: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
      status: isPublish ? 'Live' : 'Draft',
      isPublic: true,
      publicAccessUrl: `/?cbt=${encodeURIComponent(cleanCode)}`,
      instructions: customInstructions.length > 0 ? customInstructions : defaultInstructions,
      passPercentage: computedPassPct,
      targetClass: normalizedClass,
      examCategory: effectiveTag,
      webcamEnabled,
      randomizeQuestions
    });

    try {
      sessionStorage.setItem(
        'gyansai_open_exam_folder',
        JSON.stringify({
          classFolder: normalizedClass,
          streamFolder: normalizedStream,
          customFolderId: resolvedFolder.id
        })
      );
    } catch {
      // ignore sessionStorage failures
    }

    const shouldOpenAddQuestions = !openShareAfter && selectedQuestionIds.length === 0;
    onClose();

    if (openShareAfter) {
      setActiveExamIdForShare(created.id);
      showToast(`"${created.title}" created inside ${resolvedFolder.name} & ready to share!`);
    } else if (onCreated) {
      onCreated(created, resolvedFolder, shouldOpenAddQuestions);
    } else if (shouldOpenAddQuestions) {
      showToast(`Folder "${resolvedFolder.name}" & exam "${created.title}" created! Add questions from Exam Management.`);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-exam-folder-title"
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-[680px] max-h-[92dvh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderPlus className="w-5 h-5 text-[#002FA7] shrink-0" />
            <h2
              id="create-exam-folder-title"
              className="text-lg font-bold text-slate-900 tracking-tight truncate"
            >
              Create Exam Folder*
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition touch-manipulation"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 sm:px-6 border-b border-slate-200 flex items-center gap-5 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 touch-manipulation ${
              activeTab === 'info'
                ? 'border-[#002FA7] text-[#002FA7]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Folder className="w-3.5 h-3.5" />
            <span>Folder Info</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 touch-manipulation ${
              activeTab === 'questions'
                ? 'border-[#002FA7] text-[#002FA7]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Questions ({selectedQuestionIds.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('students')}
            className={`py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 transition cursor-pointer whitespace-nowrap shrink-0 touch-manipulation ${
              activeTab === 'students'
                ? 'border-[#002FA7] text-[#002FA7]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Students ({classLabel})</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="px-5 sm:px-6 py-5 overflow-y-auto flex-1">
          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* TAB 1: FOLDER INFO */}
          {activeTab === 'info' && (
            <div className="space-y-5">
              {/* Row 1: Folder Name & Exam Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-folder-name"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Folder Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="cef-folder-name"
                    type="text"
                    list="existing-custom-folders-list"
                    autoFocus
                    value={folderName}
                    onChange={e => {
                      setFolderName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. 11th Maths Mock Paper 1"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
                  />
                  {customFolders.length > 0 && (
                    <datalist id="existing-custom-folders-list">
                      {customFolders.map(f => (
                        <option key={f.id} value={f.name} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-exam-name"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Exam Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="cef-exam-name"
                    type="text"
                    value={examName}
                    onChange={e => {
                      setExamName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="e.g. Class 11th Mock Test"
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15 transition"
                  />
                </div>
              </div>

              {/* Row 2: Class / Section & Exam Tag / Custom Exam Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-class-section"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Class / Section
                  </label>
                  <select
                    id="cef-class-section"
                    value={targetClass}
                    onChange={e => setTargetClass(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  >
                    {CLASS_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-800">
                    Exam Tag / Custom Exam Name
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {EXAM_TAG_PRESETS.map(preset => {
                      const isActive = !isCustomTagMode && selectedTag === preset.tag;
                      return (
                        <button
                          key={preset.tag}
                          type="button"
                          onClick={() => handleSelectPreset(preset)}
                          className={`px-2.5 py-2 rounded-lg text-[11px] font-semibold border cursor-pointer transition text-center leading-tight touch-manipulation ${
                            isActive
                              ? 'bg-[#002FA7] text-white border-[#002FA7] shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={handleToggleCustomTag}
                      className={`px-2.5 py-2 rounded-lg text-[11px] font-semibold border border-dashed cursor-pointer transition inline-flex items-center justify-center gap-1 leading-tight touch-manipulation ${
                        isCustomTagMode
                          ? 'bg-blue-50 text-[#002FA7] border-[#002FA7]'
                          : 'bg-white text-[#002FA7] border-blue-300 hover:bg-blue-50/70'
                      }`}
                    >
                      <Plus className="w-3 h-3 shrink-0" />
                      <span>Custom Exam</span>
                    </button>
                  </div>

                  {isCustomTagMode && (
                    <div className="pt-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={customTagInput}
                        onChange={e => {
                          setCustomTagInput(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Type custom exam name (e.g. Boards, Chapter Test)"
                        className="w-full px-3 py-2 border border-[#002FA7]/50 rounded-lg bg-blue-50/40 text-base sm:text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] focus:ring-2 focus:ring-[#002FA7]/15"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Custom Marking Scheme Box */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Custom Marking Scheme (Default per Question)
                  </span>
                  <span className="text-xs font-mono font-bold text-[#002FA7] tabular-nums shrink-0">
                    +{parsedPos} / {negBadgeLabel}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="cef-pos-marks"
                      className="block text-[11px] font-medium text-slate-600"
                    >
                      Correct Marks (+)
                    </label>
                    <input
                      id="cef-pos-marks"
                      type="number"
                      min="0.25"
                      step="any"
                      inputMode="decimal"
                      value={positiveMarks}
                      onChange={e => setPositiveMarks(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="cef-neg-marks"
                      className="block text-[11px] font-medium text-slate-600"
                    >
                      Negative Marks (−, 0 for none)
                    </label>
                    <input
                      id="cef-neg-marks"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      value={negativeMarksInput}
                      onChange={e => setNegativeMarksInput(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                    />
                  </div>
                </div>
              </div>

              {/* Row 3: Subject, Passing marks, Duration (mins) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-subject"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Subject
                  </label>
                  <select
                    id="cef-subject"
                    value={subject}
                    onChange={e => setSubject(e.target.value)}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  >
                    {SUBJECT_OPTIONS.map(sub => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-passing-marks"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Passing marks
                  </label>
                  <input
                    id="cef-passing-marks"
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={passingMarks}
                    onChange={e => setPassingMarks(e.target.value)}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cef-duration"
                    className="block text-xs font-bold text-slate-800"
                  >
                    Duration (mins)
                  </label>
                  <input
                    id="cef-duration"
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={durationMinutes}
                    onChange={e => setDurationMinutes(e.target.value)}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  />
                </div>
              </div>

              {/* Row 4: Toggle Switches + Code Badge */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none touch-manipulation">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isPublish}
                      onClick={() => setIsPublish(prev => !prev)}
                      className={`w-9 h-5 rounded-full transition relative cursor-pointer ${
                        isPublish ? 'bg-[#002FA7]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow-2xs absolute top-0.5 transition-all ${
                          isPublish ? 'left-[18px]' : 'left-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs font-bold text-slate-800">Publish</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none touch-manipulation">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={webcamEnabled}
                      onClick={() => setWebcamEnabled(prev => !prev)}
                      className={`w-9 h-5 rounded-full transition relative cursor-pointer ${
                        webcamEnabled ? 'bg-[#002FA7]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow-2xs absolute top-0.5 transition-all ${
                          webcamEnabled ? 'left-[18px]' : 'left-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs font-bold text-slate-800">Webcam</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none touch-manipulation">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={randomizeQuestions}
                      onClick={() => setRandomizeQuestions(prev => !prev)}
                      className={`w-9 h-5 rounded-full transition relative cursor-pointer ${
                        randomizeQuestions ? 'bg-[#002FA7]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow-2xs absolute top-0.5 transition-all ${
                          randomizeQuestions ? 'left-[18px]' : 'left-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs font-bold text-slate-800">Randomize</span>
                  </label>
                </div>

                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-500">Code:</span>
                  <input
                    type="text"
                    value={examCode}
                    onChange={e => setExamCode(e.target.value.toUpperCase())}
                    aria-label="Exam code"
                    className="w-28 px-2.5 py-1 border border-slate-300 rounded-md bg-slate-50 text-xs font-mono font-bold text-[#002FA7] focus:outline-none focus:border-[#002FA7]"
                  />
                  <button
                    type="button"
                    onClick={() => setExamCode(generateExamCode())}
                    title="Regenerate code"
                    className="p-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 cursor-pointer touch-manipulation"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Instructions */}
              <div className="space-y-1.5">
                <label
                  htmlFor="cef-instructions"
                  className="block text-xs font-bold text-slate-800"
                >
                  Instructions
                </label>
                <textarea
                  id="cef-instructions"
                  rows={2}
                  value={instructionsText}
                  onChange={e => setInstructionsText(e.target.value)}
                  placeholder="Optional exam instructions (leave blank to auto-generate from your marking scheme and duration)"
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-lg text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#002FA7] resize-none"
                />
              </div>
            </div>
          )}

          {/* TAB 2: QUESTIONS */}
          {activeTab === 'questions' && (
            <div className="space-y-3">
              {/* Search + Date Dropdown + Select All */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={questionSearch}
                    onChange={e => setQuestionSearch(e.target.value)}
                    placeholder="Search topic, code, or text..."
                    className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs focus:outline-none focus:border-[#002FA7]"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 text-[#002FA7] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={questionDateFilter}
                      onChange={e => {
                        const val = e.target.value;
                        setQuestionDateFilter(val);
                        if (val !== 'custom') {
                          setQuestionDateFrom('');
                          setQuestionDateTo('');
                        }
                      }}
                      aria-label="Filter questions by upload date"
                      className="pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-800 focus:outline-none focus:border-[#002FA7]"
                    >
                      <option value="all">All Dates ({questions.length})</option>
                      <option value="today">Today</option>
                      <option value="yesterday">Yesterday</option>
                      <option value="last7">Last 7 Days</option>
                      <option value="last30">Last 30 Days</option>
                      <option value="custom">Custom Range...</option>
                      {uploadDateSummary.length > 0 && (
                        <optgroup label="Exact Uploaded Dates">
                          {uploadDateSummary.map(item => (
                            <option key={item.dateKey} value={item.dateKey}>
                              {item.label} ({item.count})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleAllFilteredQuestions}
                    disabled={filteredQuestions.length === 0}
                    className={`px-3 py-2 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition disabled:opacity-50 touch-manipulation ${
                      allFilteredQSelected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-blue-50 text-[#002FA7] border-[#002FA7]/30 hover:bg-blue-100'
                    }`}
                  >
                    {allFilteredQSelected
                      ? 'Unselect All'
                      : `Select All (${filteredQuestions.length})`}
                  </button>
                </div>
              </div>

              {/* Optional Custom Date Range */}
              {questionDateFilter === 'custom' && (
                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">From Date</label>
                    <input
                      type="date"
                      value={questionDateFrom}
                      onChange={e => setQuestionDateFrom(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-base sm:text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">To Date</label>
                    <input
                      type="date"
                      value={questionDateTo}
                      onChange={e => setQuestionDateTo(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-base sm:text-xs"
                    />
                  </div>
                </div>
              )}

              {/* Quick Uploaded Date Chips + Selected Counter */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1 border-b border-slate-100">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setQuestionDateFilter('all');
                      setQuestionDateFrom('');
                      setQuestionDateTo('');
                    }}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                      questionDateFilter === 'all'
                        ? 'bg-[#002FA7] text-white border-[#002FA7]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    All ({questions.length})
                  </button>
                  {uploadDateSummary.slice(0, 8).map(item => (
                    <button
                      key={item.dateKey}
                      type="button"
                      onClick={() => {
                        setQuestionDateFilter(item.dateKey);
                        setQuestionDateFrom('');
                        setQuestionDateTo('');
                      }}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                        questionDateFilter === item.dateKey
                          ? 'bg-[#002FA7] text-white border-[#002FA7]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {item.label} <span className={questionDateFilter === item.dateKey ? 'text-blue-200' : 'text-slate-400'}>({item.count})</span>
                    </button>
                  ))}
                </div>

                <div className="text-[11px] font-mono text-slate-600 shrink-0 tabular-nums flex items-center gap-2">
                  <span>
                    Selected: <strong className="text-[#002FA7]">{selectedQuestionIds.length}</strong> Qs
                    <span className="mx-1 text-slate-300">·</span>
                    <strong className="text-emerald-700">{estimatedTotalMarks}</strong> Marks
                  </span>
                  {selectedQuestionIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedQuestionIds([])}
                      className="text-red-600 hover:underline font-semibold cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {filteredQuestions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                  No questions match this date or search filter.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="space-y-2 max-h-[340px] overflow-y-auto overscroll-contain pr-1.5 border border-slate-200 rounded-lg p-2 bg-slate-50/40">
                    {paginatedQuestions.map(q => {
                      const checked = selectedQuestionIds.includes(q.id);
                      const meaningful = getMeaningfulQuestionText(q);
                      const dateLabel = formatDateKeyLabel(getQuestionDateKey(q));
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => handleToggleQuestion(q.id)}
                          className={`w-full text-left p-3 rounded-lg border flex items-start gap-3 cursor-pointer transition touch-manipulation ${
                            checked
                              ? 'bg-blue-50/70 border-[#002FA7]/40'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                              checked
                                ? 'bg-[#002FA7] border-[#002FA7] text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="font-mono font-bold text-[#002FA7]">{q.code}</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-slate-600 font-medium">{q.subject}</span>
                              {q.topic && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="text-slate-500 truncate">{q.topic}</span>
                                </>
                              )}
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] inline-flex items-center gap-0.5">
                                <Calendar className="w-2.5 h-2.5 text-amber-600" />
                                {dateLabel}
                              </span>
                            </div>
                            <div className="text-xs text-slate-800 line-clamp-2">
                              {meaningful || 'Image Question'}
                            </div>
                          </div>
                          <span className="text-[11px] font-mono font-bold text-emerald-700 shrink-0">
                            +{parsedPos}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <QuestionPickerPagination
                    totalItems={filteredQuestions.length}
                    currentPage={safeQuestionPage}
                    pageSize={questionPageSize}
                    onPageChange={setQuestionPage}
                    onPageSizeChange={setQuestionPageSize}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: STUDENTS */}
          {activeTab === 'students' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Access for {classLabel} Students
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Leave all batches unchecked to allow any student with the shared link to join.
                  </p>
                </div>
                <span className="text-xs font-mono font-bold text-[#002FA7] shrink-0">
                  {matchingStudents.length} Students
                </span>
              </div>

              {batches.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-800">Assign Specific Batches (Optional)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {batches.map(batch => {
                      const active = selectedBatchIds.includes(batch.id);
                      return (
                        <button
                          key={batch.id}
                          type="button"
                          onClick={() => handleToggleBatch(batch.id)}
                          className={`p-3 rounded-lg border text-left flex items-center justify-between gap-2 cursor-pointer transition touch-manipulation ${
                            active
                              ? 'bg-blue-50/70 border-[#002FA7] text-[#002FA7]'
                              : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{batch.name}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {batch.targetExam} · {batch.studentCount} students
                            </div>
                          </div>
                          <div
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              active
                                ? 'bg-[#002FA7] border-[#002FA7] text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {active && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {matchingStudents.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-800">Matching Students Preview</div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-44 overflow-y-auto">
                    {matchingStudents.slice(0, 20).map(student => (
                      <div key={student.id} className="px-3 py-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 truncate">{student.name}</span>
                        <span className="text-[11px] font-mono text-slate-500 shrink-0">
                          {student.rollNo || student.batchName || classLabel}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-white flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer transition touch-manipulation"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => handleSubmit(true)}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition touch-manipulation"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Create &amp; Share</span>
          </button>

          <button
            type="button"
            onClick={() => handleSubmit(false)}
            className="w-full sm:w-auto px-5 py-2.5 sm:py-2 bg-[#002FA7] hover:bg-blue-800 text-white text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition shadow-xs touch-manipulation"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>
              {selectedQuestionIds.length > 0
                ? `Create Folder & Exam (${selectedQuestionIds.length} Qs)`
                : 'Create Folder → Add Questions'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
