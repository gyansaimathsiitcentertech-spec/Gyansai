import React, { useState, useRef, useMemo, useEffect } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  Upload,
  FolderPlus,
  Plus,
  Edit2,
  Trash2,
  X,
  Check,
  Folder,
  Zap,
  CheckCircle2,
  Loader2,
  KeyRound,
  Calendar,
  AlertTriangle,
  Layers
} from 'lucide-react';
import { Question } from '../../types';
import { PdfImportModal } from './PdfImportModal';
import { sortQuestionsNewestFirst } from '../../utils/questionDate';
import {
  processQuestionImageUpload,
  processQuestionImagesBatch,
  parseBulkAnswerKeys,
  normalizeExamTag,
  matchesQuestionCategoryFilter,
  getQuestionImageSrc,
  getMeaningfulQuestionText,
  resolveQuestionType
} from '../../utils/imageCompress';

interface BulkImageItem {
  id: string;
  fileName: string;
  imageUrl: string;
  imagePath?: string;
  correctAnswer: 'A' | 'B' | 'C' | 'D';
  topic: string;
}

interface BulkDeleteRequest {
  ids: string[];
  label: string;
}

const getTodayKey = (offsetDays = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getQuestionDateKey = (q: Question): string => {
  const raw = (q.createdAt || '').trim();
  if (raw) {
    const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) return isoMatch[1];
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      const d = new Date(parsed);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }
  const idMatch = (q.id || '').match(/^q-(\d{13})-/);
  if (idMatch) {
    const d = new Date(Number(idMatch[1]));
    if (!Number.isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }
  return 'unknown';
};

const formatDateKeyLabel = (dateKey: string): string => {
  if (dateKey === 'unknown') return 'Earlier / Undated';
  const today = getTodayKey(0);
  const yesterday = getTodayKey(-1);
  const [y, m, d] = dateKey.split('-').map(Number);
  const parsed = new Date(y, (m || 1) - 1, d || 1);
  const formatted = parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  if (dateKey === today) return `Today (${formatted})`;
  if (dateKey === yesterday) return `Yesterday (${formatted})`;
  return formatted;
};

export const QuestionBankView: React.FC = () => {
  const {
    questions,
    folders,
    exams,
    addQuestion,
    addQuestionsBatch,
    updateQuestion,
    deleteQuestion,
    deleteQuestionsBulk,
    attachQuestionsToExam,
    setActiveTargetExamIdForQuestion,
    setActiveTargetFolderIdForQuestion,
    setCreateFolderModalOpen,
    setCreateQuestionModalOpen,
    showToast
  } = usePortal();

  const [subjectFilter, setSubjectFilter] = useState('All');
  const [diffFilter, setDiffFilter] = useState('All');
  const [folderFilter, setFolderFilter] = useState('All folders');
  const [classFilter, setClassFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [groupByDate, setGroupByDate] = useState<boolean>(true);
  const [searchText, setSearchText] = useState('');

  // Multi-select & Bulk Delete state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState<BulkDeleteRequest | null>(null);

  // Modals state
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);

  // Bulk Images Modal state
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkItems, setBulkItems] = useState<BulkImageItem[]>([]);
  const [bulkTargetClass, setBulkTargetClass] = useState<'11th' | '12th' | 'Repeater' | 'Foundation'>('11th');
  const [bulkTargetExamId, setBulkTargetExamId] = useState<string>('');
  const [bulkAnswerKeyInput, setBulkAnswerKeyInput] = useState('');
  const [isCompressingBulk, setIsCompressingBulk] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);

  // Real PDF Import Modal state
  const [pdfImportModalOpen, setPdfImportModalOpen] = useState(false);
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null);

  // Quick Assign Modal state
  const [quickAssignModalOpen, setQuickAssignModalOpen] = useState(false);
  const [quickAssignExamId, setQuickAssignExamId] = useState<string>('');
  const [quickAssignSelectedIds, setQuickAssignSelectedIds] = useState<string[]>([]);

  const pdfInputRef = useRef<HTMLInputElement>(null);
  const bulkFileInputRef = useRef<HTMLInputElement>(null);

  const handlePdfImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPendingPdfFile(file);
    setPdfImportModalOpen(true);
    if (pdfInputRef.current) pdfInputRef.current.value = '';
  };

  const handleDelete = (q: Question) => {
    deleteQuestion(q.id);
    setSelectedIds(prev => prev.filter(id => id !== q.id));
  };

  useEffect(() => {
    const validIds = new Set(questions.map(q => q.id));
    setSelectedIds(prev => {
      const next = prev.filter(id => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [questions]);

  const toggleSelectQuestion = (id: string) => {
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  const handleConfirmBulkDelete = () => {
    if (!bulkDeleteConfirm || bulkDeleteConfirm.ids.length === 0) {
      setBulkDeleteConfirm(null);
      return;
    }
    const deletedSet = new Set(bulkDeleteConfirm.ids);
    deleteQuestionsBulk(bulkDeleteConfirm.ids);
    setSelectedIds(prev => prev.filter(id => !deletedSet.has(id)));
    setBulkDeleteConfirm(null);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQuestion) return;
    const resolvedImg = getQuestionImageSrc(editingQuestion);
    const trimmedText = (editingQuestion.questionText || '').trim();
    if (!trimmedText && !resolvedImg) {
      showToast('Please provide question text or attach a question image.', 'error');
      return;
    }
    const nextQType: 'image' | 'text' = resolvedImg ? (editingQuestion.questionType || 'image') : 'text';
    const isNum = editingQuestion.type === 'numerical';
    const cleanAnswer = (editingQuestion.correctAnswer || '').trim();
    const nextOptions = isNum
      ? []
      : editingQuestion.options && editingQuestion.options.length > 0
      ? editingQuestion.options
      : [
          { id: 'opt-1', label: 'A', text: 'Option A' },
          { id: 'opt-2', label: 'B', text: 'Option B' },
          { id: 'opt-3', label: 'C', text: 'Option C' },
          { id: 'opt-4', label: 'D', text: 'Option D' }
        ];
    updateQuestion(editingQuestion.id, {
      type: editingQuestion.type || 'single_choice',
      questionType: nextQType,
      questionText: trimmedText,
      subject: editingQuestion.subject,
      chapter: editingQuestion.chapter || editingQuestion.topic,
      topic: editingQuestion.topic,
      targetClass: editingQuestion.targetClass,
      options: nextOptions,
      correctAnswer: cleanAnswer,
      marks: editingQuestion.marksPositive,
      negativeMarks: editingQuestion.marksNegative,
      marksPositive: editingQuestion.marksPositive,
      marksNegative: editingQuestion.marksNegative,
      questionImageUrl: resolvedImg || undefined,
      imageUrl: resolvedImg || undefined,
      questionImagePath: editingQuestion.questionImagePath
    });
    showToast('Question updated successfully.');
    setEditingQuestion(null);
  };

  const handleBulkFilesSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setIsCompressingBulk(true);
    setBulkProgress({ done: 0, total: files.length });
    try {
      const processed = await processQuestionImagesBatch(
        files,
        { examId: bulkTargetExamId || undefined },
        (done, total) => setBulkProgress({ done, total })
      );
      const nextItems: BulkImageItem[] = processed.map(({ file, processed: img }, idx) => ({
        id: `bulk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        imageUrl: img.questionImageUrl,
        imagePath: img.questionImagePath || img.serverImageUrl,
        correctAnswer: 'A',
        topic: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || `Question ${idx + 1}`
      }));
      setBulkItems(prev => [...prev, ...nextItems]);
      showToast(`Prepared ${nextItems.length} question image(s) in order!`);
    } catch (err) {
      console.error('Bulk image upload failed:', err);
      showToast('Some images could not be processed.', 'error');
    } finally {
      setIsCompressingBulk(false);
      setBulkProgress(null);
      if (bulkFileInputRef.current) bulkFileInputRef.current.value = '';
    }
  };

  const handleApplyBulkKeys = () => {
    const parsed = parseBulkAnswerKeys(bulkAnswerKeyInput, bulkItems.length);
    if (parsed.length === 0) {
      showToast('Paste answer keys like A,B,C,D or 1.A 2.B 3.C', 'error');
      return;
    }
    setBulkItems(prev =>
      prev.map((item, idx) =>
        parsed[idx] ? { ...item, correctAnswer: parsed[idx] as 'A' | 'B' | 'C' | 'D' } : item
      )
    );
    showToast(`Applied ${parsed.length} answer key(s) in sequence!`);
  };

  const handleSaveBulkImages = () => {
    if (bulkItems.length === 0) {
      showToast('Please select at least one question image.', 'error');
      return;
    }
    const targetExam = exams.find(e => e.id === bulkTargetExamId);
    const resolvedClass = targetExam?.targetClass || bulkTargetClass;
    const posMarks = targetExam?.positiveMarks || 4;
    const negMarks = targetExam?.negativeMarks !== undefined ? targetExam.negativeMarks : -1;
    const resolvedTag = normalizeExamTag(targetExam?.examCategory || 'JEE Mains');

    const createdQuestions: Question[] = addQuestionsBatch(
      bulkItems.map((item, idx) => ({
        examId: targetExam?.id,
        code: `IMG-Q${questions.length + idx + 1}-${Math.floor(100 + Math.random() * 900)}`,
        subject: 'Mathematics',
        chapter: targetExam?.folderName || item.topic || 'Visual Mathematics Problem',
        topic: item.topic || targetExam?.folderName || 'Visual Mathematics Problem',
        type: 'single_choice' as const,
        questionType: 'image' as const,
        difficulty: 'Moderate' as const,
        targetClass: resolvedClass as any,
        folderId: targetExam?.folderId,
        folderName: targetExam?.folderName,
        tag: resolvedTag,
        year: `[${new Date().getFullYear()}]`,
        questionText: '',
        questionImageUrl: item.imageUrl,
        questionImagePath: item.imagePath,
        imageUrl: item.imageUrl,
        options: [
          { id: 'opt-1', label: 'A', text: 'Option A' },
          { id: 'opt-2', label: 'B', text: 'Option B' },
          { id: 'opt-3', label: 'C', text: 'Option C' },
          { id: 'opt-4', label: 'D', text: 'Option D' }
        ],
        correctAnswer: item.correctAnswer,
        marks: posMarks,
        negativeMarks: negMarks,
        marksPositive: posMarks,
        marksNegative: negMarks,
        explanation: `Official answer key: Option ${item.correctAnswer}.`
      }))
    );

    if (targetExam && createdQuestions.length > 0) {
      attachQuestionsToExam(createdQuestions, targetExam.id);
    }

    showToast(
      targetExam
        ? `Uploaded ${bulkItems.length} image question(s) & syncing directly to "${targetExam.title}" (${resolvedTag})!`
        : `Uploaded ${bulkItems.length} image question(s) to Class ${resolvedClass} Question Bank!`
    );
    setBulkItems([]);
    setBulkAnswerKeyInput('');
    setBulkModalOpen(false);
  };

  const handleOpenQuickAssign = () => {
    const defaultExamId = exams[0]?.id || '';
    setQuickAssignExamId(defaultExamId);
    setQuickAssignSelectedIds(filteredQuestions.map(q => q.id));
    setQuickAssignModalOpen(true);
  };

  const handleExecuteQuickAssign = () => {
    const targetExam = exams.find(e => e.id === quickAssignExamId);
    if (!targetExam) {
      showToast('Please select a target exam.', 'error');
      return;
    }
    if (quickAssignSelectedIds.length === 0) {
      showToast('Please select at least one question to assign.', 'error');
      return;
    }
    const chosenQuestions = quickAssignSelectedIds
      .map(qId => questions.find(q => q.id === qId))
      .filter(Boolean) as Question[];
    if (chosenQuestions.length > 0) {
      attachQuestionsToExam(chosenQuestions, targetExam.id);
    }
    showToast(`Assigned ${chosenQuestions.length} question(s) directly to "${targetExam.title}"!`);
    setQuickAssignModalOpen(false);
  };

  // Upload date breakdown (newest first) across all questions
  const uploadDateSummary = useMemo(() => {
    const counts = new Map<string, number>();
    questions.forEach(q => {
      const key = getQuestionDateKey(q);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([dateKey, count]) => ({ dateKey, count, label: formatDateKeyLabel(dateKey) }))
      .sort((a, b) => {
        if (a.dateKey === 'unknown') return 1;
        if (b.dateKey === 'unknown') return -1;
        return b.dateKey.localeCompare(a.dateKey);
      });
  }, [questions]);

  const todayKey = getTodayKey(0);
  const yesterdayKey = getTodayKey(-1);
  const last7Key = getTodayKey(-6);
  const last30Key = getTodayKey(-29);

  // Filtered list with real folderFilter, classFilter, and date-wise upload filter support
  const selectedFolderObj = folders.find(f => f.name === folderFilter);
  const folderExamQuestionIds = new Set<string>();
  if (folderFilter !== 'All folders') {
    exams
      .filter(ex => ex.folderName === folderFilter || (selectedFolderObj && ex.folderId === selectedFolderObj.id))
      .forEach(ex => {
        (ex.questions || []).forEach(eq => folderExamQuestionIds.add(eq.id));
        (ex.sections || []).forEach(sec => (sec.questionIds || []).forEach(qid => folderExamQuestionIds.add(qid)));
      });
  }

  const filteredQuestions = sortQuestionsNewestFirst(questions.filter(q => {
    const matchSubject = subjectFilter === 'All' || q.subject === subjectFilter;
    const matchDiff = diffFilter === 'All' || q.difficulty === diffFilter;
    const matchFolder = folderFilter === 'All folders' ||
      q.folderName === folderFilter ||
      (selectedFolderObj && q.folderId === selectedFolderObj.id) ||
      folderExamQuestionIds.has(q.id);
    const matchClass = matchesQuestionCategoryFilter(q, classFilter);
    const qDateKey = getQuestionDateKey(q);
    let matchDate = true;
    if (dateFilter === 'today') {
      matchDate = qDateKey === todayKey;
    } else if (dateFilter === 'yesterday') {
      matchDate = qDateKey === yesterdayKey;
    } else if (dateFilter === 'last7') {
      matchDate = qDateKey !== 'unknown' && qDateKey >= last7Key && qDateKey <= todayKey;
    } else if (dateFilter === 'last30') {
      matchDate = qDateKey !== 'unknown' && qDateKey >= last30Key && qDateKey <= todayKey;
    } else if (dateFilter === 'custom') {
      if (dateFrom && (qDateKey === 'unknown' || qDateKey < dateFrom)) matchDate = false;
      if (dateTo && (qDateKey === 'unknown' || qDateKey > dateTo)) matchDate = false;
    } else if (dateFilter !== 'all') {
      matchDate = qDateKey === dateFilter;
    }

    const matchText = !searchText.trim() ||
      q.questionText.toLowerCase().includes(searchText.toLowerCase()) ||
      q.topic.toLowerCase().includes(searchText.toLowerCase()) ||
      q.code.toLowerCase().includes(searchText.toLowerCase()) ||
      (q.folderName && q.folderName.toLowerCase().includes(searchText.toLowerCase()));
    return matchSubject && matchDiff && matchFolder && matchClass && matchDate && matchText;
  }));

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, Question[]>();
    filteredQuestions.forEach(q => {
      const key = getQuestionDateKey(q);
      const list = groups.get(key) || [];
      list.push(q);
      groups.set(key, list);
    });
    return Array.from(groups.entries())
      .map(([dateKey, items]) => ({
        dateKey,
        label: formatDateKeyLabel(dateKey),
        items
      }))
      .sort((a, b) => {
        if (a.dateKey === 'unknown') return 1;
        if (b.dateKey === 'unknown') return -1;
        return b.dateKey.localeCompare(a.dateKey);
      });
  }, [filteredQuestions]);

  const filteredIds = filteredQuestions.map(q => q.id);
  const selectedInViewCount = filteredIds.filter(id => selectedIds.includes(id)).length;
  const allFilteredSelected = filteredIds.length > 0 && selectedInViewCount === filteredIds.length;

  const handleToggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedIds(prev => prev.filter(id => !filteredSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleToggleSelectDateGroup = (items: Question[]) => {
    const ids = items.map(q => q.id);
    const allPicked = ids.length > 0 && ids.every(id => selectedIds.includes(id));
    if (allPicked) {
      const groupSet = new Set(ids);
      setSelectedIds(prev => prev.filter(id => !groupSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...ids])));
    }
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header & 6 Action Buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-mono font-medium tracking-widest text-gray-400 uppercase mb-1">
            // REPOSITORY
          </div>
          <h1 className="text-2xl font-extrabold text-gray-950 tracking-tight">
            Question Bank
          </h1>
          <p className="text-xs text-gray-500 font-mono mt-1">
            {questions.length} questions stored permanently &bull; Showing {filteredQuestions.length} matching
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            ref={pdfInputRef}
            onChange={handlePdfImport}
            accept=".pdf,application/pdf"
            className="hidden"
          />

          <button
            type="button"
            onClick={() => pdfInputRef.current?.click()}
            className="px-3 py-1.5 bg-white border border-gray-300 rounded text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center space-x-1 cursor-pointer shadow-2xs"
          >
            <Upload className="w-3.5 h-3.5 text-gray-500" />
            <span>Import PDF</span>
          </button>

          <button
            type="button"
            onClick={() => setCreateFolderModalOpen(true)}
            className="px-3.5 py-1.5 bg-[#0B192C] hover:bg-slate-900 text-white rounded text-xs font-medium flex items-center space-x-1.5 cursor-pointer shadow-2xs transition"
          >
            <FolderPlus className="w-3.5 h-3.5 text-blue-400" />
            <span>Create Exam Folder</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBulkTargetExamId(exams[0]?.id || '');
              setBulkTargetClass(classFilter !== 'All' && classFilter !== 'CET' ? (classFilter as any) : '11th');
              setBulkModalOpen(true);
            }}
            className="px-3 py-1.5 bg-white border border-gray-300 rounded text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center space-x-1 cursor-pointer shadow-2xs"
          >
            <Upload className="w-3.5 h-3.5 text-gray-500" />
            <span>Bulk Images</span>
          </button>

          <button
            type="button"
            onClick={handleOpenQuickAssign}
            className="px-3 py-1.5 bg-white border border-gray-300 rounded text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center space-x-1 cursor-pointer shadow-2xs"
          >
            <Zap className="w-3.5 h-3.5 text-gray-500" />
            <span>Quick Assign</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTargetExamIdForQuestion(null);
              setActiveTargetFolderIdForQuestion(selectedFolderObj?.id || null);
              setCreateQuestionModalOpen(true);
            }}
            className="px-3.5 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded text-xs flex items-center space-x-1 cursor-pointer shadow-2xs transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Question</span>
          </button>
        </div>
      </div>

      {/* Filter Row */}
      <div className="bg-white border border-gray-200 rounded p-4 flex flex-wrap items-end gap-3 shadow-2xs">
        {/* Class / Exam Tag Filter */}
        <div className="min-w-[140px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1">
            Class / Exam Tag
          </label>
          <select
            value={classFilter}
            onChange={e => setClassFilter(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
          >
            <option value="All">All Classes &amp; Tags</option>
            <option value="11th">Class 11th</option>
            <option value="12th">Class 12th</option>
            <option value="MHT-CET">MHT-CET</option>
            <option value="JEE Mains">JEE Mains</option>
            <option value="JEE Advanced">JEE Advanced</option>
            <option value="NEET">NEET</option>
            <option value="Repeater">Repeater</option>
            <option value="Foundation">Foundation</option>
          </select>
        </div>

        {/* Subject */}
        <div className="min-w-[130px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1">
            Subject
          </label>
          <select
            value={subjectFilter}
            onChange={e => setSubjectFilter(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
          >
            <option value="All">All</option>
            <option value="Mathematics">Mathematics</option>
            <option value="Physics">Physics</option>
            <option value="Chemistry">Chemistry</option>
          </select>
        </div>

        {/* Difficulty */}
        <div className="min-w-[130px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1">
            Difficulty
          </label>
          <select
            value={diffFilter}
            onChange={e => setDiffFilter(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
          >
            <option value="All">All</option>
            <option value="Easy">Easy</option>
            <option value="Moderate">Moderate</option>
            <option value="Advanced IIT">Advanced IIT</option>
          </select>
        </div>

        {/* Test Folder */}
        <div className="min-w-[160px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1 flex items-center space-x-1">
            <Folder className="w-3 h-3 text-gray-400" />
            <span>Test Folder</span>
          </label>
          <select
            value={folderFilter}
            onChange={e => setFolderFilter(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
          >
            <option value="All folders">All folders</option>
            {folders.map(f => (
              <option key={f.id} value={f.name}>{f.name}</option>
            ))}
          </select>
        </div>

        {/* Upload Date Filter */}
        <div className="min-w-[165px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1 flex items-center space-x-1">
            <Calendar className="w-3 h-3 text-[#002FA7]" />
            <span>Upload Date</span>
          </label>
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
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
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
        </div>

        {dateFilter === 'custom' && (
          <>
            <div className="min-w-[135px]">
              <label className="block text-[11px] font-medium text-gray-600 mb-1">
                From Date
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                className="w-full px-2.5 py-2 border border-gray-300 rounded text-base sm:text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
              />
            </div>
            <div className="min-w-[135px]">
              <label className="block text-[11px] font-medium text-gray-600 mb-1">
                To Date
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                className="w-full px-2.5 py-2 border border-gray-300 rounded text-base sm:text-xs bg-white text-gray-800 focus:outline-none focus:border-blue-600"
              />
            </div>
          </>
        )}

        {/* Search */}
        <div className="flex-1 min-w-[200px]">
          <label className="block text-[11px] font-medium text-gray-600 mb-1">
            Search
          </label>
          <input
            type="text"
            placeholder="Search text, topic, code, or folder..."
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded text-xs focus:outline-none focus:border-blue-600"
          />
        </div>

        {/* Reset / Apply Button */}
        <div>
          <button
            type="button"
            onClick={() => {
              setSubjectFilter('All');
              setDiffFilter('All');
              setFolderFilter('All folders');
              setClassFilter('All');
              setDateFilter('all');
              setDateFrom('');
              setDateTo('');
              setSearchText('');
              setSelectedIds([]);
              showToast('Filters reset.');
            }}
            className="px-4 py-2 bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 rounded text-xs font-medium cursor-pointer"
          >
            Reset
          </button>
        </div>

        {/* Quick Uploaded Date Chips Strip */}
        {uploadDateSummary.length > 0 && (
          <div className="w-full pt-3 mt-1 border-t border-gray-100 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="text-[11px] font-semibold text-gray-500 whitespace-nowrap shrink-0 flex items-center gap-1 mr-1">
              <Calendar className="w-3 h-3 text-gray-400" />
              <span>Uploaded on:</span>
            </span>

            <button
              type="button"
              onClick={() => {
                setDateFilter('all');
                setDateFrom('');
                setDateTo('');
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                dateFilter === 'all'
                  ? 'bg-[#002FA7] text-white border-[#002FA7]'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              All Dates ({questions.length})
            </button>

            {uploadDateSummary.slice(0, 10).map(item => (
              <button
                key={item.dateKey}
                type="button"
                onClick={() => {
                  setDateFilter(item.dateKey);
                  setDateFrom('');
                  setDateTo('');
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                  dateFilter === item.dateKey
                    ? 'bg-[#002FA7] text-white border-[#002FA7]'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {item.label} <span className={dateFilter === item.dateKey ? 'text-blue-200' : 'text-gray-400'}>({item.count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bulk Selection & View Mode Bar */}
      {filteredQuestions.length > 0 && (
        <div
          className={`rounded-lg border px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition ${
            selectedIds.length > 0
              ? 'bg-blue-50/80 border-[#002FA7]/35'
              : 'bg-white border-gray-200'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none touch-manipulation">
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={handleToggleSelectAllFiltered}
                className="w-4 h-4 rounded border-gray-300 text-[#002FA7] focus:ring-[#002FA7] cursor-pointer"
              />
              <span className="text-xs font-semibold text-gray-800">
                Select All Matching ({filteredQuestions.length})
              </span>
            </label>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#002FA7] text-white font-mono text-[11px] font-bold">
                  {selectedIds.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs font-semibold text-gray-600 hover:text-gray-900 underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setQuickAssignExamId(exams[0]?.id || '');
                    setQuickAssignSelectedIds(selectedIds);
                    setQuickAssignModalOpen(true);
                  }}
                  className="px-3 py-1.5 bg-white border border-[#002FA7]/30 hover:bg-blue-50 text-[#002FA7] font-semibold rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition touch-manipulation"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Assign Selected ({selectedIds.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setBulkDeleteConfirm({
                      ids: selectedIds,
                      label:
                        selectedIds.length === 1
                          ? '1 selected question'
                          : `${selectedIds.length} selected questions`
                    })
                  }
                  className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-md text-xs inline-flex items-center gap-1.5 cursor-pointer transition shadow-2xs touch-manipulation"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected ({selectedIds.length})</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setGroupByDate(prev => !prev)}
              className={`px-3 py-1.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition touch-manipulation ${
                groupByDate
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
              }`}
              title="Toggle date-wise grouped view"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{groupByDate ? 'Grouped by Date' : 'Flat List'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Question Cards List - Date-wise Grouped or Flat, Selectable & Bulk Deletable */}
      {filteredQuestions.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded p-12 text-center text-gray-500">
          No questions found matching your filter.
        </div>
      ) : (
        (() => {
          const renderQuestionCard = (q: Question, idx: number) => {
            const isSelected = selectedIds.includes(q.id);
            const dateKey = getQuestionDateKey(q);
            return (
              <div
                key={q.id}
                className={`bg-white border rounded-sm p-5 space-y-4 shadow-2xs transition ${
                  isSelected
                    ? 'border-[#002FA7] ring-1 ring-[#002FA7]/20 bg-blue-50/15'
                    : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                {/* Top row tags & actions */}
                <div className="flex items-start sm:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <label
                      className="inline-flex items-center cursor-pointer mr-0.5 touch-manipulation"
                      title="Select question for bulk action"
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectQuestion(q.id)}
                        className="w-4 h-4 rounded border-gray-300 text-[#002FA7] focus:ring-[#002FA7] cursor-pointer"
                      />
                    </label>

                    <span className="px-2.5 py-0.5 bg-gray-100 text-gray-700 border border-gray-200 rounded font-mono text-[11px]">
                      {q.subject}
                    </span>

                    <span className="px-2 py-0.5 bg-[#002FA7] text-white font-mono text-[11px] font-bold rounded flex items-center space-x-1">
                      <span className="w-2 h-2 bg-blue-300 rounded-2xs inline-block"></span>
                      <span>{q.tag || 'JEE'}</span>
                    </span>

                    {q.targetClass && (
                      <span className="px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-bold rounded">
                        Class {q.targetClass}
                      </span>
                    )}

                    {q.folderName && (
                      <span className="px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 font-mono text-[11px] rounded flex items-center space-x-1">
                        <Folder className="w-3 h-3" />
                        <span>{q.folderName}</span>
                      </span>
                    )}

                    <span className="px-2 py-0.5 bg-gray-100 text-gray-600 font-mono text-[11px] rounded border border-gray-200">
                      {q.difficulty}
                    </span>

                    <span className="px-2 py-0.5 bg-gray-100 text-gray-600 font-mono text-[11px] rounded border border-gray-200">
                      +{q.marksPositive} / {q.marksNegative === 0 ? '0' : `-${Math.abs(q.marksNegative)}`}
                    </span>

                    <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[11px] rounded inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-amber-600" />
                      <span>{formatDateKeyLabel(dateKey)}</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => setEditingQuestion(q)}
                      className={`px-2 py-0.5 font-mono text-[11px] font-bold rounded border cursor-pointer transition touch-manipulation ${
                        q.correctAnswer && q.correctAnswer.trim()
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                      }`}
                      title="Click to set or edit the correct answer"
                    >
                      {q.correctAnswer && q.correctAnswer.trim()
                        ? `Ans: ${q.correctAnswer}`
                        : 'Set Answer'}
                    </button>
                  </div>

                  {/* Edit & Delete Icons */}
                  <div className="flex items-center space-x-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingQuestion(q)}
                      className="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                      title="Edit question"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(q)}
                      className="text-red-400 hover:text-red-600 cursor-pointer p-1"
                      title="Delete question"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Question Math Text & Original Image */}
                <div className="p-4 bg-gray-50/70 border border-gray-200 rounded text-gray-900 space-y-3 font-serif text-sm">
                  {getMeaningfulQuestionText(q) ? (
                    <div className="leading-relaxed">
                      <span className="font-sans font-bold text-gray-600 mr-2 text-xs">Q{idx + 1}.</span>
                      {getMeaningfulQuestionText(q)}
                      {q.year && <span className="font-mono text-xs text-gray-500 ml-2 font-bold">{q.year}</span>}
                    </div>
                  ) : (
                    <div className="font-sans flex items-center space-x-2 text-xs">
                      <span className="font-bold text-gray-700">Q{idx + 1}.</span>
                      <span className="px-2 py-0.5 bg-blue-50 text-[#002FA7] border border-blue-200 rounded font-mono text-[10px] font-bold">
                        IMAGE QUESTION ({resolveQuestionType(q).toUpperCase()})
                      </span>
                      {q.year && <span className="font-mono text-xs text-gray-500 font-bold">{q.year}</span>}
                    </div>
                  )}

                  {/* Diagram/Image preview if available */}
                  {getQuestionImageSrc(q) && (
                    <div className="pt-2">
                      <img
                        src={getQuestionImageSrc(q)}
                        alt={`Question ${idx + 1} original diagram`}
                        className="max-h-72 max-w-full rounded border border-gray-300 bg-white object-contain p-1"
                      />
                    </div>
                  )}

                  {q.formulaNote && (
                    <div className="text-xs font-mono text-blue-800 bg-blue-50/80 p-2 rounded border border-blue-200">
                      💡 Formula: {q.formulaNote}
                    </div>
                  )}

                  {q.options && q.options.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs font-mono">
                      {q.options.map((opt, i) => (
                        <div
                          key={i}
                          className={`flex items-center space-x-2 p-1.5 rounded ${
                            opt.label === q.correctAnswer ? 'bg-green-50 border border-green-200 text-green-900 font-bold' : 'text-gray-800'
                          }`}
                        >
                          <span className="text-gray-500 font-bold">{opt.label}</span>
                          <span>{opt.text}</span>
                          {opt.label === q.correctAnswer && <Check className="w-3.5 h-3.5 text-green-600 ml-auto" />}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          };

          if (!groupByDate) {
            return (
              <div className="space-y-4">
                {filteredQuestions.map((q, idx) => renderQuestionCard(q, idx))}
              </div>
            );
          }

          return (
            <div className="space-y-6">
              {groupedByDate.map(group => {
                const groupIds = group.items.map(item => item.id);
                const selectedInGroup = groupIds.filter(id => selectedIds.includes(id)).length;
                const allGroupSelected = groupIds.length > 0 && selectedInGroup === groupIds.length;
                return (
                  <section key={group.dateKey} className="space-y-3">
                    {/* Date Group Header */}
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2.5 cursor-pointer select-none touch-manipulation">
                        <input
                          type="checkbox"
                          checked={allGroupSelected}
                          onChange={() => handleToggleSelectDateGroup(group.items)}
                          className="w-4 h-4 rounded border-gray-300 text-[#002FA7] focus:ring-[#002FA7] cursor-pointer"
                        />
                        <Calendar className="w-4 h-4 text-[#002FA7] shrink-0" />
                        <span className="text-xs font-bold text-slate-900">
                          {group.label}
                        </span>
                        <span className="text-xs font-mono text-slate-500">
                          ({group.items.length} question{group.items.length === 1 ? '' : 's'})
                        </span>
                        {selectedInGroup > 0 && (
                          <span className="px-2 py-0.5 rounded bg-blue-100 text-[#002FA7] font-mono text-[10px] font-bold">
                            {selectedInGroup} selected
                          </span>
                        )}
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleToggleSelectDateGroup(group.items)}
                          className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded text-[11px] font-semibold cursor-pointer transition touch-manipulation"
                        >
                          {allGroupSelected ? 'Unselect Date' : 'Select Date'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBulkDeleteConfirm({
                              ids: groupIds,
                              label: `all ${groupIds.length} question${groupIds.length === 1 ? '' : 's'} uploaded on ${group.label}`
                            })
                          }
                          className="px-2.5 py-1 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition touch-manipulation"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete Date ({groupIds.length})</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {group.items.map((q, idx) => renderQuestionCard(q, idx))}
                    </div>
                  </section>
                );
              })}
            </div>
          );
        })()
      )}

      {/* Bulk Images Upload Modal */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden font-sans text-xs">
            <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between bg-slate-50">
              <h3 className="font-bold text-sm text-gray-900">Bulk Upload Question Images &amp; Assign to Exam</h3>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-blue-50/70 p-3 rounded border border-blue-200">
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 mb-1">
                    Assign Directly to Exam Paper
                  </label>
                  <select
                    value={bulkTargetExamId}
                    onChange={e => {
                      setBulkTargetExamId(e.target.value);
                      const found = exams.find(ex => ex.id === e.target.value);
                      if (found?.targetClass) setBulkTargetClass(found.targetClass as any);
                    }}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded bg-white text-xs"
                  >
                    <option value="">-- Question Bank Only --</option>
                    {exams.map(ex => (
                      <option key={ex.id} value={ex.id}>
                        {ex.title} ({ex.code}) — Class {ex.targetClass || '11th'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-700 mb-1">
                    Target Class
                  </label>
                  <select
                    value={bulkTargetClass}
                    onChange={e => setBulkTargetClass(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 border border-gray-300 rounded bg-white text-xs"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater / Dropper</option>
                    <option value="Foundation">Foundation</option>
                  </select>
                </div>
              </div>

              <input
                type="file"
                ref={bulkFileInputRef}
                multiple
                accept="image/*"
                className="hidden"
                onChange={e => handleBulkFilesSelected(e.target.files)}
              />
              <div
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  handleBulkFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => !isCompressingBulk && bulkFileInputRef.current?.click()}
                className="w-full py-6 border-2 border-dashed border-blue-300 hover:border-[#002FA7] bg-blue-50/30 rounded-lg text-center cursor-pointer transition flex flex-col items-center space-y-1"
              >
                {isCompressingBulk ? (
                  <>
                    <Loader2 className="w-6 h-6 text-[#002FA7] animate-spin" />
                    <span className="font-bold text-[#002FA7]">
                      Processing {bulkProgress ? `${bulkProgress.done} / ${bulkProgress.total}` : '...'} images in parallel...
                    </span>
                  </>
                ) : (
                  <>
                    <Upload className="w-6 h-6 text-[#002FA7]" />
                    <span className="font-bold text-[#002FA7]">
                      Drop or Click to Select Multiple Question Images (10–100 PNG, JPG)
                    </span>
                    <span className="text-[11px] text-gray-500">
                      Sorted automatically in numeric filename order (1.png, 2.png, ... 50.png) &bull; Instant batch attach
                    </span>
                  </>
                )}
              </div>

              {bulkItems.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 bg-slate-50 p-2.5 rounded border border-slate-200">
                    <KeyRound className="w-4 h-4 text-[#002FA7] shrink-0" />
                    <input
                      type="text"
                      value={bulkAnswerKeyInput}
                      onChange={e => setBulkAnswerKeyInput(e.target.value)}
                      placeholder="Quick Answer Keys: paste A,B,C,D... or 1.A 2.B 3.C"
                      className="flex-1 px-2.5 py-1.5 border border-gray-300 rounded text-xs font-mono bg-white"
                    />
                    <button
                      type="button"
                      onClick={handleApplyBulkKeys}
                      className="px-3 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-bold rounded text-xs cursor-pointer shrink-0"
                    >
                      Apply Keys
                    </button>
                  </div>
                  {bulkItems.map((item, idx) => (
                    <div key={item.id} className="p-3 border border-gray-200 rounded bg-slate-50 flex items-center gap-3">
                      <img src={item.imageUrl} alt={item.fileName} className="w-20 h-16 object-contain bg-white border border-gray-300 rounded p-0.5 shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <input
                          type="text"
                          value={item.topic}
                          onChange={e => setBulkItems(prev => prev.map((it, i) => i === idx ? { ...it, topic: e.target.value } : it))}
                          className="w-full px-2 py-1 border border-gray-300 rounded bg-white text-xs"
                          placeholder="Topic / Name"
                        />
                        <div className="flex items-center space-x-2">
                          <span className="text-[11px] font-bold text-gray-600">Correct Key:</span>
                          {(['A', 'B', 'C', 'D'] as const).map(opt => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setBulkItems(prev => prev.map((it, i) => i === idx ? { ...it, correctAnswer: opt } : it))}
                              className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                                item.correctAnswer === opt ? 'bg-emerald-600 text-white' : 'bg-white border border-gray-300 text-gray-700'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBulkItems(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-red-500 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-gray-200 bg-slate-50 flex items-center justify-end space-x-2">
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveBulkImages}
                disabled={bulkItems.length === 0 || isCompressingBulk}
                className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 disabled:opacity-50 text-white font-bold rounded flex items-center space-x-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Upload &amp; Attach ({bulkItems.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Assign Modal */}
      {quickAssignModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl max-w-xl w-full max-h-[85vh] flex flex-col overflow-hidden font-sans text-xs">
            <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between bg-slate-50">
              <h3 className="font-bold text-sm text-gray-900">Quick Assign Questions to Exam Paper</h3>
              <button
                type="button"
                onClick={() => setQuickAssignModalOpen(false)}
                className="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="block text-[11px] font-bold text-gray-700 mb-1">
                  Select Target Exam
                </label>
                <select
                  value={quickAssignExamId}
                  onChange={e => setQuickAssignExamId(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded bg-white text-xs"
                >
                  {exams.map(ex => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.code}) — Class {ex.targetClass || '11th'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5 max-h-64 overflow-y-auto border border-gray-200 rounded p-2">
                {filteredQuestions.map(q => {
                  const checked = quickAssignSelectedIds.includes(q.id);
                  return (
                    <label key={q.id} className="flex items-start space-x-2 p-2 rounded hover:bg-slate-50 cursor-pointer border-b border-gray-100 last:border-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setQuickAssignSelectedIds(prev => checked ? prev.filter(id => id !== q.id) : [...prev, q.id])}
                        className="mt-0.5"
                      />
                      <div className="flex-1">
                        <div className="font-bold text-gray-800">[{q.code}] {q.topic} {q.targetClass ? `• Class ${q.targetClass}` : ''}</div>
                        <div className="text-gray-600 line-clamp-1">
                          {getMeaningfulQuestionText(q) || `[Image Question: ${q.topic || q.code}]`}
                        </div>
                      </div>
                      {getQuestionImageSrc(q) && <span className="text-[10px] font-mono bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">IMG</span>}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-gray-200 bg-slate-50 flex items-center justify-end space-x-2">
              <button
                type="button"
                onClick={() => setQuickAssignModalOpen(false)}
                className="px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteQuickAssign}
                className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-bold rounded cursor-pointer"
              >
                Assign {quickAssignSelectedIds.length} Questions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Question Modal */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-md border border-gray-200 shadow-2xl max-w-lg w-full p-6 space-y-4 font-sans text-xs">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <h3 className="font-bold text-sm text-gray-900">Edit Question ({editingQuestion.code})</h3>
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3 max-h-[75vh] overflow-y-auto pr-1">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Question Text {getQuestionImageSrc(editingQuestion) ? '(optional for image-based questions)' : '*'}
                </label>
                <textarea
                  rows={3}
                  required={!getQuestionImageSrc(editingQuestion)}
                  value={editingQuestion.questionText}
                  onChange={e => setEditingQuestion({ ...editingQuestion, questionText: e.target.value })}
                  placeholder={getQuestionImageSrc(editingQuestion) ? 'Leave blank for image-only question' : 'Enter question text'}
                  className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 font-serif"
                />
              </div>

              {/* Edit / Attach Question Image */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Question Image (Original PNG / JPG / WebP)
                </label>
                {getQuestionImageSrc(editingQuestion) ? (
                  <div className="p-2.5 border border-gray-200 rounded bg-slate-50 flex items-center justify-between gap-3">
                    <img
                      src={getQuestionImageSrc(editingQuestion)}
                      alt="Question preview"
                      className="max-h-24 max-w-[160px] object-contain bg-white border border-gray-300 rounded p-0.5"
                    />
                    <div className="flex items-center space-x-2">
                      <label className="px-2.5 py-1 bg-white border border-blue-300 text-[#002FA7] rounded text-xs font-semibold cursor-pointer hover:bg-blue-50">
                        Replace Image
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async e => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            try {
                              const processed = await processQuestionImageUpload(f, {
                                examId: editingQuestion.examId,
                                questionId: editingQuestion.id
                              });
                              setEditingQuestion({
                                ...editingQuestion,
                                questionType: 'image',
                                questionImageUrl: processed.questionImageUrl,
                                imageUrl: processed.questionImageUrl,
                                questionImagePath: processed.questionImagePath || processed.serverImageUrl
                              });
                              showToast('Updated question image attached.');
                            } catch {
                              showToast('Failed to read image file.', 'error');
                            }
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setEditingQuestion({
                          ...editingQuestion,
                          questionType: 'text',
                          questionImageUrl: undefined,
                          imageUrl: undefined,
                          questionImagePath: undefined
                        })}
                        className="px-2.5 py-1 text-red-600 border border-red-200 rounded hover:bg-red-50 text-xs cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="block border border-dashed border-gray-300 rounded p-3 text-center bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs text-[#002FA7] font-semibold">
                    + Attach Question Image (PNG / JPG / WebP)
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async e => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const processed = await processQuestionImageUpload(f, {
                            examId: editingQuestion.examId,
                            questionId: editingQuestion.id
                          });
                          setEditingQuestion({
                            ...editingQuestion,
                            questionType: 'image',
                            questionImageUrl: processed.questionImageUrl,
                            imageUrl: processed.questionImageUrl,
                            questionImagePath: processed.questionImagePath || processed.serverImageUrl
                          });
                          showToast('Original question image attached.');
                        } catch {
                          showToast('Failed to read image file.', 'error');
                        }
                      }}
                    />
                  </label>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Subject
                  </label>
                  <select
                    value={editingQuestion.subject}
                    onChange={e => setEditingQuestion({ ...editingQuestion, subject: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 bg-white"
                  >
                    <option value="Mathematics">Mathematics</option>
                    <option value="Physics">Physics</option>
                    <option value="Chemistry">Chemistry</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Target Class
                  </label>
                  <select
                    value={editingQuestion.targetClass || '11th'}
                    onChange={e => setEditingQuestion({ ...editingQuestion, targetClass: e.target.value as any })}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 bg-white"
                  >
                    <option value="11th">11th</option>
                    <option value="12th">12th</option>
                    <option value="Repeater">Repeater</option>
                    <option value="Foundation">Foundation</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Topic
                  </label>
                  <input
                    type="text"
                    value={editingQuestion.topic}
                    onChange={e => setEditingQuestion({ ...editingQuestion, topic: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900"
                  />
                </div>
              </div>

              {/* Question Type & Correct Answer Editor */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Question Type &amp; Correct Answer
                  </span>
                  <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingQuestion({
                          ...editingQuestion,
                          type: 'single_choice',
                          correctAnswer: /^[A-D]$/.test(editingQuestion.correctAnswer || '')
                            ? editingQuestion.correctAnswer
                            : ''
                        })
                      }
                      className={`px-2.5 py-0.5 rounded text-[11px] font-bold cursor-pointer transition ${
                        editingQuestion.type !== 'numerical'
                          ? 'bg-[#002FA7] text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      MCQ (A–D)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingQuestion({
                          ...editingQuestion,
                          type: 'numerical',
                          correctAnswer: /^-?\d/.test(editingQuestion.correctAnswer || '')
                            ? editingQuestion.correctAnswer
                            : ''
                        })
                      }
                      className={`px-2.5 py-0.5 rounded text-[11px] font-bold cursor-pointer transition ${
                        editingQuestion.type === 'numerical'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600'
                      }`}
                    >
                      Integer / Numerical
                    </button>
                  </div>
                </div>

                {editingQuestion.type === 'numerical' ? (
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editingQuestion.correctAnswer || ''}
                    onChange={e =>
                      setEditingQuestion({ ...editingQuestion, correctAnswer: e.target.value })
                    }
                    placeholder="Enter correct integer / numerical answer (e.g. 1120)"
                    className="w-full px-3 py-2 border border-slate-300 rounded bg-white font-mono font-bold text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  />
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {(['A', 'B', 'C', 'D'] as const).map(opt => {
                      const active = editingQuestion.correctAnswer === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setEditingQuestion({
                              ...editingQuestion,
                              correctAnswer: active ? '' : opt
                            })
                          }
                          className={`w-10 h-8 rounded-md font-mono font-bold text-xs border cursor-pointer transition ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                    <span className="text-[11px] text-slate-500">
                      {editingQuestion.correctAnswer
                        ? `Selected: ${editingQuestion.correctAnswer}`
                        : 'Click an option to set the correct answer'}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="px-3 py-1.5 border border-gray-300 rounded text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setBulkDeleteConfirm(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white border border-slate-200 rounded-xl shadow-2xl max-w-md w-full p-5 sm:p-6 space-y-4 font-sans text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-base font-bold text-slate-900">
                  Confirm Bulk Delete
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <strong className="text-slate-900">{bulkDeleteConfirm.label}</strong>{' '}
                  from the Question Bank? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setBulkDeleteConfirm(null)}
                className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg cursor-pointer transition touch-manipulation"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBulkDelete}
                className="w-full sm:w-auto px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition touch-manipulation"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Yes, Delete {bulkDeleteConfirm.ids.length}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <PdfImportModal
        isOpen={pdfImportModalOpen}
        onClose={() => {
          setPdfImportModalOpen(false);
          setPendingPdfFile(null);
        }}
        defaultTargetClass={classFilter !== 'All' && classFilter !== 'CET' ? classFilter : '11th'}
        initialFile={pendingPdfFile}
      />
    </div>
  );
};

