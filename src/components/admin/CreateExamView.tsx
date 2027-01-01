import React, { useState, useMemo, useEffect } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  PlusCircle,
  CheckCircle,
  HelpCircle,
  Clock,
  Layers,
  Award,
  ArrowRight,
  ArrowLeft,
  Trash2,
  Calendar,
  RefreshCw,
  Search,
  Filter,
  Link as LinkIcon,
  Sparkles,
  Plus,
  FolderCheck
} from 'lucide-react';
import {
  getQuestionDateKey,
  formatDateKeyLabel,
  getUploadDateSummary,
  matchesQuestionDateFilter,
  sortQuestionsBySequenceIfNumbered,
  sortQuestionsNewestFirst
} from '../../utils/questionDate';
import { QuestionPickerPagination } from './QuestionPickerPagination';
import { ExamSection } from '../../types';
import {
  getQuestionImageSrc,
  getMeaningfulQuestionText,
  resolveQuestionType,
  isLocalBackendApiAvailable,
  matchesQuestionCategoryFilter,
  normalizeExamTag
} from '../../utils/imageCompress';
import {
  detectClassFromText,
  detectExamTagFromText,
  getAutoFolderMeta,
  getRealCustomFolders
} from '../../utils/examFolders';

export const CreateExamView: React.FC = () => {
  const {
    folders,
    batches,
    questions,
    testSeries,
    courses,
    addExam,
    updateTestSeries,
    updateCourse,
    setActiveAdminTab,
    setActiveExamIdForShare,
    showToast
  } = usePortal();

  const prefillFolderContext = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('gyansai_prefill_exam_folder');
      if (!raw) return null;
      sessionStorage.removeItem('gyansai_prefill_exam_folder');
      return JSON.parse(raw) as {
        targetClass?: string;
        examCategory?: string;
        folderId?: string;
        folderName?: string;
      };
    } catch {
      return null;
    }
  }, []);

  const initialClass: '11th' | '12th' | 'Repeater / Dropper' =
    prefillFolderContext?.targetClass === '12th'
      ? '12th'
      : prefillFolderContext?.targetClass === 'Repeater'
      ? 'Repeater / Dropper'
      : '11th';

  const initialCategory: string =
    prefillFolderContext?.examCategory?.trim() || 'JEE Mains';

  const [title, setTitle] = useState('');
  const [code, setCode] = useState(`GYAN-IIT-${Math.floor(1000 + Math.random() * 9000)}`);
  const [customFolderId, setCustomFolderId] = useState(prefillFolderContext?.folderId || '');
  const [targetClass, setTargetClass] = useState<'11th' | '12th' | 'Repeater / Dropper'>(initialClass);
  const [examCategory, setExamCategory] = useState<string>(initialCategory);
  const [isCustomExamMode, setIsCustomExamMode] = useState<boolean>(
    !['JEE Mains', 'JEE Advanced', 'MHT-CET', 'NEET', 'Foundation'].includes(initialCategory)
  );
  const [customExamName, setCustomExamName] = useState<string>(
    !['JEE Mains', 'JEE Advanced', 'MHT-CET', 'NEET', 'Foundation'].includes(initialCategory)
      ? initialCategory
      : ''
  );
  const [hasManualClassOverride, setHasManualClassOverride] = useState(Boolean(prefillFolderContext?.targetClass));
  const [hasManualTagOverride, setHasManualTagOverride] = useState(Boolean(prefillFolderContext?.examCategory));
  const [durationMinutes, setDurationMinutes] = useState(initialCategory === 'MHT-CET' ? 90 : 180);
  const [positiveMarks, setPositiveMarks] = useState(initialCategory === 'MHT-CET' ? 2 : 4);
  const [negativeMarks, setNegativeMarks] = useState(initialCategory === 'MHT-CET' ? 0 : -1);
  const [passPercentage, setPassPercentage] = useState(40);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(['batch-1']);
  const [selectedTestSeriesIds, setSelectedTestSeriesIds] = useState<string[]>([]);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  const [isPublic, setIsPublic] = useState(true);

  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(() => {
    const clsKey = initialClass.includes('12') ? '12th' : '11th';
    const matching = questions.filter(q => q.targetClass === clsKey || q.tag?.includes(clsKey));
    return (matching.length > 0 ? matching : questions).slice(0, 8).map(q => q.id);
  });
  const [questionSearch, setQuestionSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('All');
  const [classFilter, setClassFilter] = useState<'All' | '11th' | '12th' | 'CET'>(
    initialCategory === 'MHT-CET' ? 'CET' : initialClass.includes('12') ? '12th' : '11th'
  );
  const [dateFilter, setDateFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerPageSize, setPickerPageSize] = useState(20);

  const realCustomFolders = useMemo(() => getRealCustomFolders(folders), [folders]);

  const autoFolderMeta = useMemo(
    () =>
      getAutoFolderMeta({
        targetClass,
        examCategory,
        title
      }),
    [targetClass, examCategory, title]
  );

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    if (!hasManualClassOverride) {
      const detectedCls = detectClassFromText(nextTitle);
      if (detectedCls) {
        const mappedCls: '11th' | '12th' | 'Repeater / Dropper' =
          detectedCls === '12th' ? '12th' : detectedCls === 'Repeater' ? 'Repeater / Dropper' : '11th';
        if (mappedCls !== targetClass) {
          setTargetClass(mappedCls);
          setClassFilter(mappedCls === '12th' ? '12th' : '11th');
        }
      }
    }
    if (!hasManualTagOverride) {
      const detectedTag = detectExamTagFromText(nextTitle);
      if (detectedTag && detectedTag !== examCategory) {
        setExamCategory(detectedTag);
        if (detectedTag === 'MHT-CET') {
          setPositiveMarks(2);
          setNegativeMarks(0);
          setDurationMinutes(90);
          setClassFilter('CET');
        } else {
          setPositiveMarks(4);
          setNegativeMarks(-1);
          setDurationMinutes(180);
        }
      }
    }
  };

  const handleTargetClassChange = (newClass: '11th' | '12th' | 'Repeater / Dropper') => {
    setHasManualClassOverride(true);
    setTargetClass(newClass);
    const is12th = newClass.includes('12');
    const math = questions.filter(q => (q.subject || '').toLowerCase() === 'mathematics');
    const matches = math.filter(q => is12th ? q.targetClass === '12th' || q.tag?.includes('12th') : q.targetClass === '11th' || q.tag?.includes('11th'));
    const picked = (matches.length > 0 ? matches : math).slice(0, 8).map(q => q.id);
    setSelectedQuestionIds(picked);
    setClassFilter(is12th ? '12th' : '11th');
    showToast(`Switched to Class ${newClass} Mathematics questions (${picked.length} questions selected).`);
  };

  const handleToggleQuestion = (id: string) => {
    setSelectedQuestionIds(prev =>
      prev.includes(id) ? prev.filter(qId => qId !== id) : [...prev, id]
    );
  };

  const handleExamCategoryChange = (tag: string) => {
    setHasManualTagOverride(true);
    setIsCustomExamMode(false);
    setExamCategory(tag);
    if (tag === 'MHT-CET') {
      setPositiveMarks(2);
      setNegativeMarks(0);
      setDurationMinutes(90);
    } else if (tag === 'Foundation') {
      setPositiveMarks(4);
      setNegativeMarks(0);
    } else {
      setPositiveMarks(4);
      setNegativeMarks(-1);
    }
  };

  const uploadDateSummary = useMemo(() => getUploadDateSummary(questions), [questions]);

  const filteredQuestions = useMemo(() => {
    const matched = questions.filter(q => {
      const matchSub = subjectFilter === 'All' || q.subject === subjectFilter;
      const term = questionSearch.toLowerCase().trim();
      const matchTerm = !term ||
        q.questionText.toLowerCase().includes(term) ||
        q.code.toLowerCase().includes(term) ||
        q.topic.toLowerCase().includes(term);
      const matchClass = matchesQuestionCategoryFilter(q, classFilter);
      const matchDate = matchesQuestionDateFilter(q, dateFilter, dateFrom, dateTo);
      return matchSub && matchTerm && matchClass && matchDate;
    });
    return sortQuestionsNewestFirst(matched);
  }, [questions, subjectFilter, questionSearch, classFilter, dateFilter, dateFrom, dateTo]);

  useEffect(() => {
    setPickerPage(1);
  }, [subjectFilter, questionSearch, classFilter, dateFilter, dateFrom, dateTo, pickerPageSize]);

  const pickerTotalPages = Math.max(1, Math.ceil(filteredQuestions.length / pickerPageSize));
  const safePickerPage = Math.min(pickerPage, pickerTotalPages);
  const paginatedQuestions = useMemo(() => {
    const start = (safePickerPage - 1) * pickerPageSize;
    return filteredQuestions.slice(start, start + pickerPageSize);
  }, [filteredQuestions, safePickerPage, pickerPageSize]);

  const allFilteredSelected =
    filteredQuestions.length > 0 &&
    filteredQuestions.every(q => selectedQuestionIds.includes(q.id));

  const handleSelectAllFiltered = () => {
    const filteredIds = filteredQuestions.map(q => q.id);
    if (filteredIds.length === 0) return;
    if (allFilteredSelected) {
      setSelectedQuestionIds(prev => prev.filter(id => !filteredIds.includes(id)));
      showToast(`Unselected ${filteredIds.length} filtered question${filteredIds.length === 1 ? '' : 's'}.`);
    } else {
      setSelectedQuestionIds(prev => Array.from(new Set([...prev, ...filteredIds])));
      showToast(`Selected all ${filteredIds.length} matching question${filteredIds.length === 1 ? '' : 's'}!`);
    }
  };

  const handleAutoSelectClass = (cls: string) => {
    const is12th = cls.includes('12');
    const math = questions.filter(q => (q.subject || '').toLowerCase() === 'mathematics');
    let matches = math.filter(q => matchesQuestionCategoryFilter(q, is12th ? '12th' : '11th'));
    if (matches.length === 0) matches = math;
    const picked = matches.slice(0, 8).map(q => q.id);
    setSelectedQuestionIds(prev => Array.from(new Set([...prev, ...picked])));
    showToast(`Selected ${picked.length} Mathematics questions for Class ${cls}.`);
  };

  const handleAutoSelectTopics = () => {
    const relevant = questions.filter(q => {
      const topic = (q.topic || '').toLowerCase();
      const text = (q.questionText || '').toLowerCase();
      return topic.includes('integration') || topic.includes('trigonometry') || text.includes('int') || text.includes('sin') || text.includes('cos');
    });
    const picked = relevant.map(q => q.id);
    setSelectedQuestionIds(prev => Array.from(new Set([...prev, ...picked])));
    showToast(`Selected ${picked.length} Calculus & Trigonometry questions.`);
  };

  const totalCalculatedMarks = selectedQuestionIds.length * positiveMarks;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please provide an examination title', 'error');
      return;
    }
    if (selectedQuestionIds.length === 0) {
      showToast('Please select at least 1 question for the examination', 'error');
      return;
    }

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

    const sections: ExamSection[] = [
      {
        id: 'sec-1',
        name: 'Mathematics Section',
        subject: 'Mathematics',
        questionIds: selectedQuestionObjects.map(q => q.id),
        instructions: `+${positiveMarks} for correct answer, ${negativeMarks} for wrong response.`
      }
    ];

    const origin = typeof window !== 'undefined'
      ? window.location.origin
      : 'https://gyansai-exam-portal.vercel.app';
    const examSlug = code.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    const shareUrl = `${origin}/?exam=${examSlug}`;

    const matchedCustomFolder = customFolderId
      ? realCustomFolders.find(f => f.id === customFolderId)
      : undefined;

    const createdExam = addExam({
      title: title.trim(),
      code: code.trim(),
      folderId: matchedCustomFolder?.id || autoFolderMeta.folderId,
      folderName: matchedCustomFolder?.name || autoFolderMeta.folderName,
      batchIds: selectedBatchIds,
      durationMinutes: Number(durationMinutes),
      totalMarks: totalCalculatedMarks,
      positiveMarks: Number(positiveMarks),
      negativeMarks: Number(negativeMarks) === 0 ? 0 : -Math.abs(Number(negativeMarks)),
      targetClass: autoFolderMeta.classFolder,
      examCategory: isCustomExamMode
        ? (customExamName.trim() || 'Custom')
        : normalizeExamTag(examCategory),
      sections,
      questions: selectedQuestionObjects,
      startTime: new Date().toISOString().split('T')[0],
      endTime: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().split('T')[0],
      status: 'Live',
      isPublic,
      publicAccessUrl: shareUrl,
      instructions: [
        'Each question has four options out of which ONLY ONE is correct, or numerical value entry.',
        `For each question, +${positiveMarks} will be awarded for correct and ${negativeMarks} deducted for incorrect response.`,
        'Use question palette on the right to navigate between questions.',
        'Do not refresh or navigate away from the test tab during examination.'
      ],
      passPercentage: Number(passPercentage)
    });

    // Attach newly created exam to any selected Test Series and/or Courses
    selectedTestSeriesIds.forEach(tsId => {
      const ts = testSeries.find(item => item.id === tsId);
      if (!ts) return;
      const nextIds = Array.from(new Set([...(ts.examIds || []), createdExam.id]));
      const nextCount = Math.max(ts.testsCount || 0, nextIds.length);
      updateTestSeries(ts.id, {
        examIds: nextIds,
        testsCount: nextCount,
        testCount: nextCount
      });
    });

    selectedCourseIds.forEach(courseId => {
      const crs = courses.find(item => item.id === courseId);
      if (!crs) return;
      const nextIds = Array.from(new Set([...(crs.examIds || []), createdExam.id]));
      updateCourse(crs.id, {
        examIds: nextIds
      });
    });

    // Sync exam to local Express server only when running on local dev/AI Studio backend
    if (isLocalBackendApiAvailable()) {
      try {
        fetch('/api/sync-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...createdExam,
            questions: selectedQuestionObjects
          })
        }).catch(() => {});
      } catch {}
    }

    // Open the exact auto-assigned folder in Exam Management so admin sees it immediately
    try {
      sessionStorage.setItem(
        'gyansai_open_exam_folder',
        JSON.stringify({
          classFolder: autoFolderMeta.classFolder,
          streamFolder: autoFolderMeta.streamFolder,
          customFolderId: matchedCustomFolder?.id || ''
        })
      );
    } catch {
      // ignore sessionStorage failures
    }

    // Immediately present the unique exam link and share controls
    setActiveExamIdForShare(createdExam.id);
    setActiveAdminTab('Exam Management');
    showToast(
      `Exam "${createdExam.title}" auto-assigned to ${matchedCustomFolder ? matchedCustomFolder.name : autoFolderMeta.folderName}.`
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 text-xs font-sans">
      <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-2xs flex items-center justify-between">
        <div>
          <p className="text-xs font-medium text-[#002FA7] mb-0.5">
            Assessment Builder
          </p>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Create Online Examination (CBT)
          </h2>
          <p className="text-xs text-slate-500">
            Exams automatically file into the matching Class &amp; JEE / MHT-CET / NEET folder
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveAdminTab('Exam Management')}
          className="px-3 py-1.5 border border-slate-300 rounded font-semibold text-slate-700 hover:bg-slate-50 flex items-center space-x-1 cursor-pointer transition shadow-2xs"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Exams</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Step 1: Exam Details */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-2xs p-5 space-y-4">
          <h3 className="font-bold text-slate-900 uppercase text-xs border-b border-slate-100 pb-2">
            1. Examination Basic Information
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Examination Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. 11th JEE Mock Test 1 or 12th MHT-CET Full Paper"
                value={title}
                onChange={e => handleTitleChange(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-slate-900 focus:outline-none focus:border-[#002FA7]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-bold text-slate-600 uppercase">
                  Unique Exam Code
                </label>
                <button
                  type="button"
                  onClick={() => setCode(`GYAN-IIT-${Math.floor(1000 + Math.random() * 9000)}`)}
                  className="text-[10px] text-blue-700 hover:text-blue-900 font-semibold flex items-center space-x-1 cursor-pointer"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  <span>Randomize</span>
                </button>
              </div>
              <input
                type="text"
                required
                value={code}
                onChange={e => setCode(e.target.value.toUpperCase().replace(/\s+/g, '-'))}
                className="w-full px-3 py-2 border border-slate-300 rounded text-slate-900 font-mono font-bold focus:outline-none focus:border-[#002FA7]"
              />
              <div className="mt-1 flex items-center space-x-1 text-[10px] text-slate-500 font-mono truncate">
                <LinkIcon className="w-2.5 h-2.5 text-blue-600 shrink-0" />
                <span className="truncate">/?exam={code.trim() || 'CODE'}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Target Class / Level
              </label>
              <select
                value={targetClass}
                onChange={e => handleTargetClassChange(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-slate-900 bg-white"
              >
                <option value="11th">Class 11th</option>
                <option value="12th">Class 12th</option>
                <option value="Repeater / Dropper">Repeater / Dropper</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Auto-Assigned Folder
              </label>
              {realCustomFolders.length > 0 ? (
                <select
                  value={customFolderId}
                  onChange={e => setCustomFolderId(e.target.value)}
                  className="w-full px-3 py-2 border border-blue-300 rounded text-[#002FA7] font-semibold bg-blue-50/60"
                >
                  <option value="">Auto: {autoFolderMeta.folderName}</option>
                  {realCustomFolders.map(f => (
                    <option key={f.id} value={f.id}>
                      Custom: {f.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="w-full px-3 py-2 border border-blue-200 rounded bg-blue-50/70 text-[#002FA7] font-semibold flex items-center gap-1.5 truncate">
                  <FolderCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{autoFolderMeta.folderName}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Duration (Minutes)
              </label>
              <input
                type="number"
                min="10"
                max="360"
                value={durationMinutes}
                onChange={e => setDurationMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded text-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1">
                Qualifying Cut-off %
              </label>
              <input
                type="number"
                min="1"
                max="100"
                value={passPercentage}
                onChange={e => setPassPercentage(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded text-slate-900"
              />
            </div>
          </div>

          <div className="pt-1 space-y-2">
            <label className="block text-[11px] font-bold text-slate-600 uppercase">
              Exam Tag / Custom Exam Name
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {([
                { tag: 'JEE Mains', label: 'JEE Mains (+4/−1)' },
                { tag: 'JEE Advanced', label: 'JEE Advanced (+4/−1)' },
                { tag: 'MHT-CET', label: 'MHT-CET (+2/−0)' },
                { tag: 'NEET', label: 'NEET (+4/−1)' },
                { tag: 'Foundation', label: 'Foundation (+4/−0)' }
              ]).map(opt => (
                <button
                  key={opt.tag}
                  type="button"
                  onClick={() => handleExamCategoryChange(opt.tag)}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition border ${
                    !isCustomExamMode && examCategory === opt.tag
                      ? 'bg-[#002FA7] text-white border-[#002FA7] shadow-2xs'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  setHasManualTagOverride(true);
                  setIsCustomExamMode(true);
                }}
                className={`px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer transition border border-dashed inline-flex items-center justify-center gap-1 ${
                  isCustomExamMode
                    ? 'bg-blue-50 text-[#002FA7] border-[#002FA7]'
                    : 'bg-white text-[#002FA7] border-blue-300 hover:bg-blue-50/70'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Custom Exam</span>
              </button>
            </div>

            {isCustomExamMode && (
              <input
                type="text"
                placeholder="Type custom exam name / tag (e.g. Boards, Chapter Test, Grand Test)"
                value={customExamName}
                onChange={e => {
                  setCustomExamName(e.target.value);
                  setExamCategory(e.target.value.trim() || 'Custom');
                }}
                className="w-full px-3 py-2 border border-[#002FA7]/50 rounded-lg bg-blue-50/40 text-slate-900 font-medium focus:outline-none focus:border-[#002FA7]"
              />
            )}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Custom Marking Scheme (Default per Question)
              </span>
              <span className="text-xs font-mono font-bold text-[#002FA7] tabular-nums">
                +{positiveMarks} / {Number(negativeMarks) === 0 ? '0' : -Math.abs(Number(negativeMarks))}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Correct Marks (+)
                </label>
                <input
                  type="number"
                  min="0.25"
                  step="any"
                  value={positiveMarks}
                  onChange={e => setPositiveMarks(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono font-bold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Negative Marks (−, 0 for none)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={Math.abs(Number(negativeMarks) || 0)}
                  onChange={e => {
                    const mag = Math.abs(Number(e.target.value) || 0);
                    setNegativeMarks(mag === 0 ? 0 : -mag);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono font-bold text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>
            </div>
          </div>

          {/* Optional: Also Assign to Test Series & Courses */}
          {(testSeries.length > 0 || courses.length > 0) && (
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {testSeries.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1.5">
                    Assign to Test Series (Optional)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {testSeries.map(ts => {
                      const active = selectedTestSeriesIds.includes(ts.id);
                      return (
                        <button
                          key={ts.id}
                          type="button"
                          onClick={() =>
                            setSelectedTestSeriesIds(prev =>
                              prev.includes(ts.id) ? prev.filter(id => id !== ts.id) : [...prev, ts.id]
                            )
                          }
                          className={`px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer transition border ${
                            active
                              ? 'bg-[#002FA7] text-white border-[#002FA7]'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}{ts.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {courses.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 uppercase mb-1.5">
                    Assign to Courses (Optional)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {courses.map(crs => {
                      const active = selectedCourseIds.includes(crs.id);
                      return (
                        <button
                          key={crs.id}
                          type="button"
                          onClick={() =>
                            setSelectedCourseIds(prev =>
                              prev.includes(crs.id) ? prev.filter(id => id !== crs.id) : [...prev, crs.id]
                            )
                          }
                          className={`px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer transition border ${
                            active
                              ? 'bg-[#002FA7] text-white border-[#002FA7]'
                              : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}{crs.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Dedicated Question Selector */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-2xs p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
            <div>
              <h3 className="font-bold text-slate-900 uppercase text-xs">
                2. Select Dedicated Questions from Question Bank
              </h3>
              <p className="text-[11px] text-slate-500">
                Selected: <strong className="text-[#002FA7] font-mono text-sm">{selectedQuestionIds.length} Questions</strong> &bull; Total Marks: <strong className="text-emerald-700 font-mono text-sm">{totalCalculatedMarks} Marks</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleAutoSelectClass(targetClass)}
                className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#002FA7] border border-blue-200 font-semibold rounded text-[11px] flex items-center space-x-1 cursor-pointer"
                title={`Auto-select 8 questions for Class ${targetClass}`}
              >
                <Sparkles className="w-3 h-3 text-blue-600" />
                <span>Auto-Pick Class {targetClass} Math (8 Qs)</span>
              </button>

              <button
                type="button"
                onClick={handleAutoSelectTopics}
                className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-semibold rounded text-[11px] flex items-center space-x-1 cursor-pointer"
                title="Auto-select Calculus & Trigonometry questions"
              >
                <Sparkles className="w-3 h-3 text-indigo-600" />
                <span>Calculus & Trig</span>
              </button>

              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded text-[11px] cursor-pointer"
              >
                {filteredQuestions.every(q => selectedQuestionIds.includes(q.id)) && filteredQuestions.length > 0
                  ? 'Deselect Filtered'
                  : `Select Filtered (${filteredQuestions.length})`}
              </button>
              {selectedQuestionIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedQuestionIds([])}
                  className="px-2.5 py-1 border border-red-200 text-red-600 hover:bg-red-50 font-semibold rounded text-[11px] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Search & Subject filter toolbar */}
          <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-2.5 rounded border border-slate-200">
            <div className="flex-1 min-w-[200px] relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search questions by topic, code, or question text..."
                value={questionSearch}
                onChange={e => setQuestionSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded text-xs bg-white"
              />
            </div>

            <div className="flex items-center space-x-1.5">
              <span className="text-[11px] text-slate-500 font-semibold">Subject:</span>
              <select
                value={subjectFilter}
                onChange={e => setSubjectFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
              >
                <option value="All">All Subjects</option>
                <option value="Mathematics">Mathematics</option>
                <option value="Physics">Physics</option>
                <option value="Chemistry">Chemistry</option>
              </select>
            </div>

            {/* Class Filter Tabs */}
            <div className="w-full pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-600 mr-1">Class Filter:</span>
              <button
                type="button"
                onClick={() => setClassFilter('All')}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                  classFilter === 'All'
                    ? 'bg-[#002FA7] text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All ({questions.length})
              </button>
              <button
                type="button"
                onClick={() => setClassFilter('11th')}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                  classFilter === '11th'
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                Class 11th Math ({questions.filter(q => matchesQuestionCategoryFilter(q, '11th')).length})
              </button>
              <button
                type="button"
                onClick={() => setClassFilter('12th')}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                  classFilter === '12th'
                    ? 'bg-purple-700 text-white shadow-2xs'
                    : 'bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100'
                }`}
              >
                Class 12th Math ({questions.filter(q => matchesQuestionCategoryFilter(q, '12th')).length})
              </button>
              <button
                type="button"
                onClick={() => setClassFilter('CET')}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                  classFilter === 'CET'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                }`}
              >
                MHT-CET Math ({questions.filter(q => matchesQuestionCategoryFilter(q, 'CET')).length})
              </button>
            </div>

            {/* Upload Date Filter Bar */}
            <div className="w-full pt-2 border-t border-slate-200 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#002FA7]" />
                  <span>Upload Date:</span>
                </span>
                <select
                  value={dateFilter}
                  onChange={e => {
                    const val = e.target.value;
                    setDateFilter(val);
                    if (val !== 'custom') {
                      setDateFrom('');
                      setDateTo('');
                    }
                  }}
                  className="px-2.5 py-1 border border-slate-300 rounded text-xs bg-white font-medium text-slate-800 focus:outline-none focus:border-[#002FA7]"
                >
                  <option value="all">All Dates ({questions.length})</option>
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="last7">Last 7 Days</option>
                  <option value="last30">Last 30 Days</option>
                  <option value="custom">Custom Date Range...</option>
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

                {dateFilter === 'custom' && (
                  <>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={e => setDateFrom(e.target.value)}
                      className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                      aria-label="From date"
                    />
                    <span className="text-slate-400 text-[11px]">to</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={e => setDateTo(e.target.value)}
                      className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                      aria-label="To date"
                    />
                  </>
                )}

                {dateFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilter('all');
                      setDateFrom('');
                      setDateTo('');
                    }}
                    className="text-[11px] font-semibold text-[#002FA7] hover:underline cursor-pointer"
                  >
                    Reset Date
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  disabled={filteredQuestions.length === 0}
                  className={`sm:ml-auto px-3 py-1 rounded text-[11px] font-bold border whitespace-nowrap cursor-pointer transition disabled:opacity-50 ${
                    allFilteredSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-blue-50 text-[#002FA7] border-[#002FA7]/30 hover:bg-blue-100'
                  }`}
                >
                  {allFilteredSelected
                    ? `Unselect All (${filteredQuestions.length})`
                    : dateFilter !== 'all'
                    ? `Select All on Date (${filteredQuestions.length})`
                    : `Select All Filtered (${filteredQuestions.length})`}
                </button>
              </div>

              {uploadDateSummary.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {uploadDateSummary.slice(0, 8).map(item => (
                    <button
                      key={item.dateKey}
                      type="button"
                      onClick={() => {
                        setDateFilter(item.dateKey);
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                        dateFilter === item.dateKey
                          ? 'bg-[#002FA7] text-white border-[#002FA7]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {item.label} <span className={dateFilter === item.dateKey ? 'text-blue-200' : 'text-slate-400'}>({item.count})</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Scrollable Question List */}
          <div className="space-y-2 max-h-[420px] overflow-y-auto overscroll-contain pr-1.5 border border-slate-200 rounded-lg p-2 bg-slate-50/40">
            {filteredQuestions.length === 0 ? (
              <div className="p-8 text-center text-slate-400 font-mono">
                No questions found matching search.
              </div>
            ) : (
              paginatedQuestions.map(q => {
                const isChecked = selectedQuestionIds.includes(q.id);
                return (
                  <div
                    key={q.id}
                    onClick={() => handleToggleQuestion(q.id)}
                    className={`p-3 rounded border flex items-start space-x-3 cursor-pointer transition ${
                      isChecked
                        ? 'bg-blue-50/70 border-blue-300 text-slate-900 shadow-2xs'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {}} // handled by parent div
                      className="mt-1 rounded text-[#002FA7] focus:ring-0"
                    />
                    <div className="flex-1 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-[#002FA7]">{q.code}</span>
                        <span className="px-1.5 py-0.2 rounded bg-slate-100 text-[10px] text-slate-600 font-semibold">
                          {q.subject} &bull; {q.topic}
                        </span>
                        <span className="text-[10px] font-bold text-slate-400">
                          ({q.difficulty})
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] inline-flex items-center gap-0.5">
                          <Calendar className="w-2.5 h-2.5 text-amber-600" />
                          {formatDateKeyLabel(getQuestionDateKey(q))}
                        </span>
                      </div>
                      {getMeaningfulQuestionText(q) ? (
                        <p className="text-slate-800 font-medium mt-1 leading-snug line-clamp-2">
                          {getMeaningfulQuestionText(q)}
                        </p>
                      ) : (
                        <div className="mt-1">
                          <span className="px-2 py-0.5 bg-blue-50 text-[#002FA7] border border-blue-200 rounded font-mono text-[10px] font-bold">
                            ORIGINAL IMAGE QUESTION
                          </span>
                        </div>
                      )}
                      {getQuestionImageSrc(q) && (
                        <div className="pt-1.5">
                          <img
                            src={getQuestionImageSrc(q)}
                            alt="Question diagram"
                            className="max-h-28 max-w-xs rounded border border-slate-200 bg-white p-1 object-contain"
                          />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center space-x-2 shrink-0">
                      <span className="text-emerald-700 font-bold text-[11px] font-mono">
                        +{q.marksPositive}
                      </span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center space-x-1 ${
                        isChecked
                          ? 'bg-emerald-600 text-white'
                          : 'bg-blue-50 text-[#002FA7] border border-blue-200'
                      }`}>
                        {isChecked ? (
                          <span>✓ Added</span>
                        ) : (
                          <>
                            <Plus className="w-3 h-3 stroke-[3]" />
                            <span>Add</span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <QuestionPickerPagination
            totalItems={filteredQuestions.length}
            currentPage={safePickerPage}
            pageSize={pickerPageSize}
            onPageChange={setPickerPage}
            onPageSizeChange={setPickerPageSize}
          />
        </div>

        {/* Submit */}
        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-xs text-slate-500 font-medium">
            Test paper will be isolated to this exam and immediately available via CBT link.
          </span>
          <button
            type="submit"
            className="px-6 py-2.5 bg-[#002FA7] hover:bg-blue-800 text-white font-bold rounded shadow-xs text-xs uppercase tracking-wider cursor-pointer transition"
          >
            Publish Online Examination
          </button>
        </div>
      </form>
    </div>
  );
};
