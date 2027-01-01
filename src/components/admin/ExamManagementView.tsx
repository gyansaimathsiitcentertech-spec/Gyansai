import React, { useState, useMemo, useEffect } from 'react';
import { usePortal } from '../../context/PortalContext';
import {
  Plus,
  Users,
  Edit2,
  Share2,
  Copy,
  BarChart3,
  Trash2,
  X,
  Play,
  Search,
  ListPlus,
  FileText,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  ExternalLink,
  Filter,
  Check,
  Eye,
  Upload,
  Image as ImageIcon,
  RefreshCw,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderCheck,
  ChevronRight,
  ArrowLeft,
  LayoutGrid,
  SlidersHorizontal,
  Calendar
} from 'lucide-react';
import { CustomExamModal } from './CustomExamModal';
import {
  getQuestionDateKey,
  formatDateKeyLabel,
  getUploadDateSummary,
  matchesQuestionDateFilter,
  sortQuestionsBySequenceIfNumbered,
  sortQuestionsNewestFirst
} from '../../utils/questionDate';
import { QuestionPickerPagination } from './QuestionPickerPagination';
import { Exam, ExamFolder, ExamSection, Question } from '../../types';
import { MathText } from '../../utils/mathRenderer';
import {
  processQuestionImageUpload,
  processQuestionImagesBatch,
  parseBulkAnswerKeys,
  matchesQuestionCategoryFilter,
  normalizeExamTag,
  isLocalBackendApiAvailable,
  getQuestionImageSrc,
  getMeaningfulQuestionText,
  resolveQuestionType
} from '../../utils/imageCompress';
import { copyTextToClipboard, generateExamShareUrl, resolveExamQuestions } from '../../utils/examShare';
import {
  CLASS_FOLDERS,
  STREAM_FOLDERS,
  type ClassFolderKey,
  type StreamFolderKey,
  normalizeClassFolder,
  normalizeStreamFolder,
  resolveExamClassFolder,
  resolveExamStreamFolder,
  getAutoFolderMeta,
  getRealCustomFolders
} from '../../utils/examFolders';

interface InlineBulkImageItem {
  id: string;
  fileName: string;
  imageUrl: string;
  imagePath?: string;
  topic: string;
  correctAnswer: 'A' | 'B' | 'C' | 'D';
}

export const ExamManagementView: React.FC = () => {
  const {
    exams,
    folders,
    questions,
    firebaseAdminEmail,
    isCloudSyncing,
    signInAdminWithGoogle,
    syncAllExamsToCloud,
    syncSingleExamToCloud,
    setActiveAdminTab,
    setActiveExamIdForShare,
    deleteExam,
    updateExam,
    addExam,
    addFolder,
    deleteFolder,
    addQuestion,
    addQuestionsBatch,
    startExamForStudent,
    showToast
  } = usePortal();

  const [viewMode, setViewMode] = useState<'folders' | 'all'>('folders');
  const [selectedClassFolder, setSelectedClassFolder] = useState<ClassFolderKey | null>(null);
  const [selectedStreamFolder, setSelectedStreamFolder] = useState<StreamFolderKey | null>(null);
  const [jeeSubFilter, setJeeSubFilter] = useState<'All' | 'JEE Mains' | 'JEE Advanced'>('All');
  const [selectedCustomFolderId, setSelectedCustomFolderId] = useState<string | null>(null);
  const [showCustomExamModal, setShowCustomExamModal] = useState(false);

  // Auto-open the exact folder when returning immediately after creating a new exam
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('gyansai_open_exam_folder');
      if (!raw) return;
      sessionStorage.removeItem('gyansai_open_exam_folder');
      const parsed = JSON.parse(raw) as {
        classFolder?: ClassFolderKey;
        streamFolder?: StreamFolderKey;
        customFolderId?: string;
      };
      if (parsed.classFolder) {
        setViewMode('folders');
        setSelectedClassFolder(parsed.classFolder);
        setSelectedStreamFolder(parsed.streamFolder || null);
        setSelectedCustomFolderId(parsed.customFolderId || null);
        setJeeSubFilter('All');
      }
    } catch {
      // ignore sessionStorage parse errors
    }
  }, []);

  // Optional custom subfolder modal
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderClass, setNewFolderClass] = useState<ClassFolderKey>('11th');
  const [newFolderStream, setNewFolderStream] = useState<StreamFolderKey>('JEE');
  const [newFolderDesc, setNewFolderDesc] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Live' | 'Draft'>('All');
  const [tagFilter, setTagFilter] = useState<'All' | 'JEE Mains' | 'JEE Advanced' | 'MHT-CET' | 'NEET'>('All');
  const [syncingExamId, setSyncingExamId] = useState<string | null>(null);
  const [editingExam, setEditingExam] = useState<Exam | null>(null);

  // Manage Questions Modal state
  const [managingQuestionsExam, setManagingQuestionsExam] = useState<Exam | null>(null);
  const [selectedQuestionIdsForModal, setSelectedQuestionIdsForModal] = useState<string[]>([]);
  const [modalTab, setModalTab] = useState<'assigned' | 'bank'>('assigned');
  const [bankSearch, setBankSearch] = useState('');
  const [bankSubject, setBankSubject] = useState('All');
  const [bankClassFilter, setBankClassFilter] = useState<'All' | '11th' | '12th' | 'CET'>('All');
  const [bankDateFilter, setBankDateFilter] = useState('all');
  const [bankDateFrom, setBankDateFrom] = useState('');
  const [bankDateTo, setBankDateTo] = useState('');
  const [bankPage, setBankPage] = useState(1);
  const [bankPageSize, setBankPageSize] = useState(20);

  // Inline Create & Attach Question state
  const [showCreateQuestionInline, setShowCreateQuestionInline] = useState(false);
  const [newQImage, setNewQImage] = useState('');
  const [newQImagePath, setNewQImagePath] = useState('');
  const [newQTopic, setNewQTopic] = useState('');
  const [newQDifficulty, setNewQDifficulty] = useState<'Easy' | 'Moderate' | 'Hard'>('Moderate');
  const [newQCorrectOpt, setNewQCorrectOpt] = useState('A');
  const [newQOptA, setNewQOptA] = useState('Option A');
  const [newQOptB, setNewQOptB] = useState('Option B');
  const [newQOptC, setNewQOptC] = useState('Option C');
  const [newQOptD, setNewQOptD] = useState('Option D');

  // Fast Bulk Multi-Image Upload inside Exam Modal
  const [showBulkUploadInline, setShowBulkUploadInline] = useState(false);
  const [bulkUploadItems, setBulkUploadItems] = useState<InlineBulkImageItem[]>([]);
  const [bulkProcessingProgress, setBulkProcessingProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkKeysInput, setBulkKeysInput] = useState('');
  const [isDraggingBulk, setIsDraggingBulk] = useState(false);

  const isExamLive = (e: Exam) => e.status === 'Live' || e.status === 'Active' || e.status === 'Published';

  const customFolders = useMemo(() => getRealCustomFolders(folders), [folders]);

  const activeCustomFolder: ExamFolder | null = useMemo(
    () => (selectedCustomFolderId ? customFolders.find(f => f.id === selectedCustomFolderId) || null : null),
    [customFolders, selectedCustomFolderId]
  );

  // Filter exams based on auto-assigned Class & Stream folder, search, status, and exam tag
  const filteredExams = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return exams.filter(e => {
      const matchesSearch =
        !q ||
        (e.title || '').toLowerCase().includes(q) ||
        (e.code || '').toLowerCase().includes(q) ||
        (e.examCategory || '').toLowerCase().includes(q) ||
        (e.folderName || '').toLowerCase().includes(q) ||
        (e.targetClass || '').toLowerCase().includes(q);
      const isLive = isExamLive(e);
      const matchesStatus = statusFilter === 'All' ? true : statusFilter === 'Live' ? isLive : !isLive;
      const normalizedTag = normalizeExamTag(e.examCategory);
      const matchesTag = tagFilter === 'All' || normalizedTag === tagFilter;

      if (viewMode === 'folders') {
        if (selectedCustomFolderId) {
          const matchesCustom =
            e.folderId === selectedCustomFolderId ||
            (activeCustomFolder?.name &&
              (e.folderName || '').toLowerCase() === activeCustomFolder.name.toLowerCase());
          if (!matchesCustom) return false;
        } else if (selectedClassFolder) {
          if (resolveExamClassFolder(e) !== selectedClassFolder) return false;
          if (selectedStreamFolder) {
            if (resolveExamStreamFolder(e) !== selectedStreamFolder) return false;
            if (selectedStreamFolder === 'JEE' && jeeSubFilter !== 'All' && normalizedTag !== jeeSubFilter) {
              return false;
            }
          }
        }
      }

      return matchesSearch && matchesStatus && matchesTag;
    });
  }, [
    exams,
    searchQuery,
    statusFilter,
    tagFilter,
    viewMode,
    selectedClassFolder,
    selectedStreamFolder,
    jeeSubFilter,
    selectedCustomFolderId,
    activeCustomFolder
  ]);

  const liveCount = exams.filter(isExamLive).length;

  const getExamsInClass = (cls: ClassFolderKey) =>
    exams.filter(e => resolveExamClassFolder(e) === cls);

  const getExamsInClassAndStream = (cls: ClassFolderKey, stream: StreamFolderKey) =>
    exams.filter(e => resolveExamClassFolder(e) === cls && resolveExamStreamFolder(e) === stream);

  const getExamsInCustomFolder = (folder: ExamFolder) =>
    exams.filter(
      e =>
        e.folderId === folder.id ||
        (folder.name && (e.folderName || '').toLowerCase() === folder.name.toLowerCase())
    );

  const customFoldersForActiveClass = useMemo(() => {
    if (!selectedClassFolder) return customFolders;
    return customFolders.filter(f => {
      const fCls = normalizeClassFolder(f.targetClass, f.name);
      if (fCls !== selectedClassFolder) return false;
      if (selectedStreamFolder) {
        return normalizeStreamFolder(f.category, f.name) === selectedStreamFolder;
      }
      return true;
    });
  }, [customFolders, selectedClassFolder, selectedStreamFolder]);

  const openCreateExamForActiveContext = () => {
    try {
      const streamDef = selectedStreamFolder
        ? STREAM_FOLDERS.find(s => s.key === selectedStreamFolder)
        : null;
      const prefill = {
        targetClass:
          selectedClassFolder ||
          (activeCustomFolder?.targetClass ? normalizeClassFolder(activeCustomFolder.targetClass) : ''),
        examCategory:
          streamDef?.defaultTag ||
          (activeCustomFolder?.category ? normalizeExamTag(activeCustomFolder.category) : ''),
        folderId: activeCustomFolder?.id || '',
        folderName: activeCustomFolder?.name || ''
      };
      if (prefill.targetClass || prefill.examCategory || prefill.folderId) {
        sessionStorage.setItem('gyansai_prefill_exam_folder', JSON.stringify(prefill));
      } else {
        sessionStorage.removeItem('gyansai_prefill_exam_folder');
      }
    } catch {
      // ignore sessionStorage failures
    }
    setActiveAdminTab('Create Exam');
  };

  const handleOpenNewFolderModal = () => {
    setNewFolderClass(selectedClassFolder || '11th');
    setNewFolderStream(selectedStreamFolder || 'JEE');
    setNewFolderName('');
    setNewFolderDesc('');
    setShowNewFolderModal(true);
  };

  const handleCreateCustomFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      showToast('Please enter a folder name.', 'error');
      return;
    }
    const streamDef = STREAM_FOLDERS.find(s => s.key === newFolderStream);
    const created = addFolder({
      name: trimmed,
      description: newFolderDesc.trim() || `Class ${newFolderClass} ${newFolderStream} folder`,
      category: streamDef?.defaultTag || 'JEE Mains',
      targetClass: newFolderClass,
      color: newFolderClass === '12th' ? 'indigo' : 'blue'
    });
    setShowNewFolderModal(false);
    setNewFolderName('');
    setNewFolderDesc('');
    setViewMode('folders');
    setSelectedClassFolder(newFolderClass);
    setSelectedStreamFolder(newFolderStream);
    setSelectedCustomFolderId(created.id);
  };

  const handleDeleteCustomFolder = (folder: ExamFolder) => {
    deleteFolder(folder.id);
    if (selectedCustomFolderId === folder.id) {
      setSelectedCustomFolderId(null);
    }
  };

  const handleClone = (exam: Exam) => {
    const resolvedQs = resolveExamQuestions(exam, questions);
    const clonedQuestions = resolvedQs.map(q => ({ ...q }));
    const clonedSections = (exam.sections && exam.sections.length > 0)
      ? exam.sections.map(s => ({ ...s, questionIds: [...(s.questionIds || [])] }))
      : (clonedQuestions.length > 0
        ? [{
            id: 'sec-1',
            name: `Mathematics Section (Class ${exam.targetClass || '11th'})`,
            subject: 'Mathematics',
            questionIds: clonedQuestions.map(q => q.id)
          }]
        : []);
    const cloned = addExam({
      title: `${exam.title} (Clone)`,
      code: `${exam.code}-COPY`,
      folderId: exam.folderId,
      folderName: exam.folderName,
      batchIds: exam.batchIds || [],
      durationMinutes: exam.durationMinutes,
      totalMarks: exam.totalMarks,
      positiveMarks: exam.positiveMarks,
      negativeMarks: exam.negativeMarks,
      sections: clonedSections,
      questions: clonedQuestions,
      startTime: exam.startTime,
      endTime: exam.endTime,
      status: 'Live',
      isPublic: exam.isPublic,
      publicAccessUrl: exam.publicAccessUrl,
      instructions: exam.instructions,
      passPercentage: exam.passPercentage,
      targetClass: exam.targetClass || '11th',
      examCategory: exam.examCategory || 'JEE'
    });
    showToast(`Exam cloned as "${cloned.title}".`);
  };

  const handleTogglePublish = (exam: Exam) => {
    const isLive = exam.status === 'Live' || exam.status === 'Active' || exam.status === 'Published';
    const nextStatus = isLive ? 'Draft' : 'Live';
    updateExam(exam.id, { status: nextStatus, isPublic: nextStatus !== 'Draft' });
    showToast(`Exam "${exam.title}" ${isLive ? 'unpublished (moved to Draft)' : 'published (now Live & Public)'}.`);
  };

  const handleDelete = (exam: Exam) => {
    deleteExam(exam.id);
    showToast(`Exam "${exam.title}" deleted.`);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExam) return;
    const posMarks = editingExam.positiveMarks ?? 4;
    const negMarks = editingExam.negativeMarks !== undefined ? editingExam.negativeMarks : -1;
    const resolvedQs = resolveExamQuestions(editingExam, questions);
    const updatedTotalMarks = resolvedQs.length > 0 ? resolvedQs.length * posMarks : editingExam.totalMarks;
    const autoMeta = getAutoFolderMeta({
      targetClass: editingExam.targetClass,
      examCategory: editingExam.examCategory,
      title: editingExam.title
    });
    const matchedCustom = customFolders.find(f => f.id === editingExam.folderId);
    updateExam(editingExam.id, {
      title: editingExam.title,
      durationMinutes: editingExam.durationMinutes,
      targetClass: autoMeta.classFolder,
      examCategory: normalizeExamTag(editingExam.examCategory),
      positiveMarks: posMarks,
      negativeMarks: negMarks,
      totalMarks: updatedTotalMarks,
      folderId: matchedCustom ? matchedCustom.id : autoMeta.folderId,
      folderName: matchedCustom ? matchedCustom.name : autoMeta.folderName
    });
    showToast(
      `Exam "${editingExam.title}" updated & filed in ${matchedCustom ? matchedCustom.name : autoMeta.folderName}.`
    );
    setEditingExam(null);
  };

  const handleOpenManageQuestions = (exam: Exam) => {
    setManagingQuestionsExam(exam);
    const fromSections = (exam.sections && exam.sections.length > 0)
      ? exam.sections.flatMap(s => s.questionIds || [])
      : [];
    const fromQuestions = (exam.questions && Array.isArray(exam.questions))
      ? exam.questions.map(q => q.id || q.code)
      : [];
    let existingIds = Array.from(new Set([...fromSections, ...fromQuestions])).filter(Boolean);

    const isCet = (exam.examCategory || '').toLowerCase().includes('cet') || (exam.title || '').toLowerCase().includes('cet');
    const is12th = !isCet && ((exam.targetClass || '').includes('12') || (exam.title || '').toLowerCase().includes('12'));
    const defaultClass = isCet ? 'CET' : (is12th ? '12th' : '11th');
    setBankClassFilter(defaultClass);
    setNewQTopic(exam.folderName || `${normalizeExamTag(exam.examCategory)} Mathematics`);
    setShowBulkUploadInline(false);
    setShowCreateQuestionInline(false);
    setBulkUploadItems([]);
    setBulkKeysInput('');

    // If 0 questions assigned yet, check if questions were uploaded directly into this exam's folder
    if (existingIds.length === 0) {
      const folderMatches = questions.filter(q =>
        (exam.folderId && q.folderId === exam.folderId) ||
        (exam.folderName && q.folderName === exam.folderName)
      );
      if (folderMatches.length > 0) {
        existingIds = folderMatches.map(q => q.id);
      }
    }

    setSelectedQuestionIdsForModal(existingIds);
    setModalTab('assigned');
    setBankSearch('');
    setBankSubject('All');
  };

  const handleBulkFilesForExam = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || !managingQuestionsExam) return;
    const total = Array.from(files).filter(f => f.type.startsWith('image/')).length;
    if (total === 0) {
      showToast('Please select valid PNG, JPG, JPEG, or WebP image files.', 'error');
      return;
    }
    setBulkProcessingProgress({ done: 0, total });
    try {
      const batchResults = await processQuestionImagesBatch(
        files,
        { examId: managingQuestionsExam.id },
        (done, t) => setBulkProcessingProgress({ done, total: t })
      );
      const examTag = normalizeExamTag(managingQuestionsExam.examCategory);
      const newItems: InlineBulkImageItem[] = batchResults.map(({ file, processed }, idx) => ({
        id: `ebulk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        imageUrl: processed.questionImageUrl,
        imagePath: processed.questionImagePath || processed.serverImageUrl,
        topic:
          file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
          `${examTag} Question ${bulkUploadItems.length + idx + 1}`,
        correctAnswer: 'A'
      }));
      setBulkUploadItems(prev => [...prev, ...newItems]);
      showToast(`Ready: ${newItems.length} question image(s) loaded in order!`);
    } catch (err) {
      console.error('Bulk image preparation failed:', err);
      showToast('Some images could not be read.', 'error');
    } finally {
      setBulkProcessingProgress(null);
    }
  };

  const handleApplyBulkAnswerKeys = () => {
    if (bulkUploadItems.length === 0) return;
    const parsed = parseBulkAnswerKeys(bulkKeysInput, bulkUploadItems.length);
    if (parsed.length === 0) {
      showToast('Paste answer keys like A,B,C,D or ABCDABCD or 1.A 2.B 3.C', 'error');
      return;
    }
    setBulkUploadItems(prev =>
      prev.map((item, idx) => ({
        ...item,
        correctAnswer: (parsed[idx] as 'A' | 'B' | 'C' | 'D') || item.correctAnswer
      }))
    );
    showToast(`Applied ${parsed.length} answer key(s) automatically!`);
  };

  const handleSaveBulkImagesToExam = () => {
    if (!managingQuestionsExam || bulkUploadItems.length === 0) return;
    const posMarks = managingQuestionsExam.positiveMarks || 4;
    const negMarks = managingQuestionsExam.negativeMarks !== undefined ? managingQuestionsExam.negativeMarks : -1;
    const examTag = normalizeExamTag(managingQuestionsExam.examCategory);
    const targetCls = (managingQuestionsExam.targetClass as any) || '11th';

    const payloadList: Omit<Question, 'id' | 'createdAt'>[] = bulkUploadItems.map((item, idx) => ({
      examId: managingQuestionsExam.id,
      code: `${examTag.replace(/[^A-Z]/g, '').slice(0, 4) || 'MATH'}-Q${selectedQuestionIdsForModal.length + idx + 1}-${Math.floor(100 + Math.random() * 900)}`,
      subject: 'Mathematics',
      chapter: item.topic || managingQuestionsExam.folderName || `${examTag} Mathematics`,
      topic: item.topic || managingQuestionsExam.folderName || `${examTag} Mathematics`,
      type: 'single_choice',
      questionType: 'image',
      difficulty: 'Moderate',
      targetClass: targetCls,
      folderId: managingQuestionsExam.folderId,
      folderName: managingQuestionsExam.folderName,
      tag: examTag,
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
    }));

    const createdQs = addQuestionsBatch(payloadList);
    const createdById = new Map(createdQs.map(q => [q.id, q]));
    const nextSelected = Array.from(new Set([...selectedQuestionIdsForModal, ...createdQs.map(q => q.id)]));
    setSelectedQuestionIdsForModal(nextSelected);

    const allChosen = nextSelected
      .map(id =>
        createdById.get(id) ||
        questions.find(q => q.id === id || q.code === id) ||
        managingQuestionsExam.questions?.find(q => q.id === id || q.code === id)
      )
      .filter(Boolean) as Question[];

    const sections: ExamSection[] = [
      {
        id: 'sec-1',
        name: `Mathematics Section (Class ${targetCls})`,
        subject: 'Mathematics',
        questionIds: allChosen.map(q => q.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ];
    const totalMarks = allChosen.length * posMarks;

    updateExam(managingQuestionsExam.id, {
      sections,
      questions: allChosen,
      totalMarks
    });
    setManagingQuestionsExam(prev => prev ? { ...prev, sections, questions: allChosen, totalMarks } : prev);
    setBulkUploadItems([]);
    setBulkKeysInput('');
    setShowBulkUploadInline(false);
    setModalTab('assigned');
    showToast(`Added ${createdQs.length} image question(s) to "${managingQuestionsExam.title}" — syncing all ${allChosen.length} Qs to Cloud!`);
  };

  const handleAutoAssign = (targetClass?: string) => {
    const isCet = (managingQuestionsExam?.examCategory || '').toLowerCase().includes('cet');
    const is12th = !isCet && (targetClass?.includes('12') || false);
    const mathQuestions = questions.filter(q => (q.subject || '').toLowerCase() === 'mathematics');
    let filtered = mathQuestions.filter(q => {
      if (isCet) return matchesQuestionCategoryFilter(q, 'CET');
      if (is12th) return matchesQuestionCategoryFilter(q, '12th');
      return matchesQuestionCategoryFilter(q, '11th');
    });
    if (filtered.length === 0) filtered = mathQuestions;
    const pickedIds = filtered.slice(0, 8).map(q => q.id);
    setSelectedQuestionIdsForModal(pickedIds);
    showToast(`Assigned ${pickedIds.length} Mathematics questions for ${isCet ? 'MHT-CET' : `Class ${targetClass || '11th'}`}.`);
  };

  const handleAutoAssignTopics = () => {
    const relevant = questions.filter(q => {
      const topic = (q.topic || '').toLowerCase();
      const text = (q.questionText || '').toLowerCase();
      return topic.includes('integration') || topic.includes('trigonometry') || text.includes('int') || text.includes('sin') || text.includes('cos');
    });
    const pickedIds = relevant.map(q => q.id);
    setSelectedQuestionIdsForModal(prev => Array.from(new Set([...prev, ...pickedIds])));
    showToast(`Added ${pickedIds.length} Calculus & Trigonometry questions.`);
  };

  const handleToggleQuestionInModal = (id: string) => {
    const qObj = questions.find(q => q.id === id || q.code === id);
    const canonicalId = qObj ? qObj.id : id;
    const isCurrentlySelected = selectedQuestionIdsForModal.some(
      currId => currId === canonicalId || (qObj && currId === qObj.code)
    );
    if (isCurrentlySelected) {
      setSelectedQuestionIdsForModal(prev =>
        prev.filter(currId => currId !== canonicalId && (!qObj || currId !== qObj.code))
      );
      showToast(`Removed ${qObj ? `[${qObj.code}]` : 'question'} from selection.`);
    } else {
      setSelectedQuestionIdsForModal(prev => Array.from(new Set([...prev, canonicalId])));
      showToast(`Added ${qObj ? `[${qObj.code}]` : 'question'}! Click "Save & Apply" or use Instant Add.`);
    }
  };

  const handleInstantAddAndSave = (q: Question) => {
    if (!managingQuestionsExam) return;
    const nextSelected = Array.from(new Set([...selectedQuestionIdsForModal, q.id]));
    setSelectedQuestionIdsForModal(nextSelected);

    const posMarks = managingQuestionsExam.positiveMarks || 4;
    const negMarks = managingQuestionsExam.negativeMarks !== undefined ? managingQuestionsExam.negativeMarks : -1;

    const allChosen = nextSelected
      .map(id => {
        const bankMatch = questions.find(item => item.id === id || item.code === id);
        const examMatch = managingQuestionsExam.questions?.find(item => item.id === id || item.code === id);
        const base = bankMatch || examMatch;
        if (!base) return null;
        const resolvedImg = getQuestionImageSrc(bankMatch) || getQuestionImageSrc(examMatch);
        const resolvedPath = bankMatch?.questionImagePath || examMatch?.questionImagePath;
        const normalizedType = resolveQuestionType({
          ...base,
          questionImageUrl: resolvedImg,
          imageUrl: resolvedImg
        });
        return {
          ...base,
          examId: managingQuestionsExam.id,
          questionType: normalizedType,
          questionText: getMeaningfulQuestionText(base),
          questionImageUrl: resolvedImg,
          imageUrl: resolvedImg,
          questionImagePath: resolvedPath,
          chapter: base.chapter || base.topic,
          marks: base.marks ?? base.marksPositive ?? posMarks,
          negativeMarks: base.negativeMarks ?? base.marksNegative ?? negMarks
        } as Question;
      })
      .filter(Boolean) as Question[];

    const sections = [
      {
        id: 'sec-1',
        name: 'Mathematics Section',
        subject: 'Mathematics',
        questionIds: allChosen.map(item => item.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ];
    const totalMarks = allChosen.length * posMarks;

    updateExam(managingQuestionsExam.id, {
      sections,
      questions: allChosen,
      totalMarks
    });
    setManagingQuestionsExam(prev => prev ? { ...prev, sections, questions: allChosen, totalMarks } : prev);
    if (isLocalBackendApiAvailable()) {
      try {
        fetch('/api/sync-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...managingQuestionsExam, sections, questions: allChosen, totalMarks })
        }).catch(() => {});
      } catch {}
    }

    showToast(`Added [${q.code}] directly to Exam "${managingQuestionsExam.title}"!`);
  };

  const handleRemoveQuestionFromAssigned = (id: string) => {
    setSelectedQuestionIdsForModal(prev => prev.filter(qId => qId !== id));
  };

  const handleImageFileChange = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('Please upload a valid image (PNG, JPG, JPEG, WebP).', 'error');
      return;
    }
    try {
      const processed = await processQuestionImageUpload(file, {
        examId: managingQuestionsExam?.id
      });
      setNewQImage(processed.questionImageUrl);
      setNewQImagePath(processed.questionImagePath || processed.serverImageUrl || '');
      showToast('Original question image attached!');
    } catch (err) {
      console.error('Failed to process uploaded question image:', err);
      showToast('Failed to process image.', 'error');
    }
  };

  const handleSaveAndAttachNewQuestion = () => {
    if (!managingQuestionsExam) return;
    if (!newQImage) {
      showToast('Please upload or attach a question image.', 'error');
      return;
    }

    const posMarks = managingQuestionsExam.positiveMarks || 4;
    const negMarks = managingQuestionsExam.negativeMarks !== undefined ? managingQuestionsExam.negativeMarks : -1;
    const examTag = normalizeExamTag(managingQuestionsExam.examCategory);
    const resolvedTopic = newQTopic.trim() || managingQuestionsExam.folderName || `${examTag} Mathematics`;

    const created = addQuestion({
      examId: managingQuestionsExam.id,
      code: `MATH-Q${questions.length + 1}-${Date.now().toString().slice(-4)}`,
      subject: 'Mathematics',
      chapter: resolvedTopic,
      topic: resolvedTopic,
      type: 'single_choice',
      questionType: 'image',
      difficulty: newQDifficulty,
      targetClass: (managingQuestionsExam.targetClass as any) || '11th',
      folderId: managingQuestionsExam.folderId,
      folderName: managingQuestionsExam.folderName,
      tag: examTag,
      year: `[${new Date().getFullYear()}]`,
      questionText: '',
      questionImageUrl: newQImage,
      questionImagePath: newQImagePath || undefined,
      imageUrl: newQImage,
      options: [
        { id: 'opt-1', label: 'A', text: newQOptA },
        { id: 'opt-2', label: 'B', text: newQOptB },
        { id: 'opt-3', label: 'C', text: newQOptC },
        { id: 'opt-4', label: 'D', text: newQOptD }
      ],
      correctAnswer: newQCorrectOpt,
      marks: posMarks,
      negativeMarks: negMarks,
      marksPositive: posMarks,
      marksNegative: negMarks,
      explanation: `Correct answer is Option ${newQCorrectOpt}.`
    });

    const nextSelected = Array.from(new Set([...selectedQuestionIdsForModal, created.id]));
    setSelectedQuestionIdsForModal(nextSelected);

    // Save directly to the exam object in real time
    const allChosen = nextSelected.map(id =>
      id === created.id ? created : (questions.find(q => q.id === id || q.code === id) || managingQuestionsExam.questions?.find(q => q.id === id || q.code === id))
    ).filter(Boolean) as Question[];

    const sections = [
      {
        id: 'sec-1',
        name: 'Mathematics Section',
        subject: 'Mathematics',
        questionIds: allChosen.map(q => q.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ];
    const totalMarks = allChosen.length * posMarks;

    updateExam(managingQuestionsExam.id, {
      sections,
      questions: allChosen,
      totalMarks
    });
    setManagingQuestionsExam(prev => prev ? { ...prev, sections, questions: allChosen, totalMarks } : prev);

    if (isLocalBackendApiAvailable()) {
      try {
        fetch('/api/sync-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...managingQuestionsExam, sections, questions: allChosen, totalMarks })
        }).catch(() => {});
      } catch {}
    }

    showToast(`Image Question [${created.code}] created and added to Exam "${managingQuestionsExam.title}"!`);

    // Reset inline form
    setNewQImage('');
    setNewQImagePath('');
    setShowCreateQuestionInline(false);
    setModalTab('assigned');
  };

  const handleGenerateSampleQuestions = () => {
    if (!managingQuestionsExam) return;
    const presets = [
      {
        topic: 'Definite Integration',
        text: 'Evaluate \\int_0^\\pi \\frac{x \\sin x}{1 + \\cos^2 x} dx',
        optA: '\\frac{\\pi^2}{4}',
        optB: '\\frac{\\pi^2}{2}',
        optC: '\\pi',
        optD: '2\\pi',
        correct: 'A'
      },
      {
        topic: 'Vectors & 3D Geometry',
        text: 'If \\vec{a}, \\vec{b}, \\vec{c} are unit vectors such that \\vec{a} + \\vec{b} + \\vec{c} = \\vec{0}, find \\vec{a}\\cdot\\vec{b} + \\vec{b}\\cdot\\vec{c} + \\vec{c}\\cdot\\vec{a}',
        optA: '-\\frac{3}{2}',
        optB: '1',
        optC: '0',
        optD: '3',
        correct: 'A'
      },
      {
        topic: 'Coordinate Geometry (Conics)',
        text: 'Find the equation of tangent to the parabola y^2 = 8x at point (2, 4)',
        optA: 'x - y + 2 = 0',
        optB: '2x - y + 1 = 0',
        optC: 'x + y - 6 = 0',
        optD: 'y = 2x',
        correct: 'A'
      },
      {
        topic: 'Differential Calculus',
        text: 'If y = \\tan^{-1}\\left(\\frac{\\sqrt{1+x^2}-1}{x}\\right), find \\frac{dy}{dx}',
        optA: '\\frac{1}{2(1+x^2)}',
        optB: '\\frac{1}{1+x^2}',
        optC: '\\frac{2}{1+x^2}',
        optD: '\\frac{x}{1+x^2}',
        correct: 'A'
      },
      {
        topic: 'Trigonometry & Functions',
        text: 'Find the maximum value of f(x) = 3\\sin x + 4\\cos x + 5',
        optA: '10',
        optB: '12',
        optC: '8',
        optD: '5',
        correct: 'A'
      }
    ];

    const examTag = normalizeExamTag(managingQuestionsExam.examCategory);
    const posMarks = managingQuestionsExam.positiveMarks || 4;
    const negMarks = managingQuestionsExam.negativeMarks !== undefined ? managingQuestionsExam.negativeMarks : -1;

    const createdSamples = addQuestionsBatch(
      presets.map((p, idx) => ({
        examId: managingQuestionsExam.id,
        code: `${examTag.replace(/[^A-Z]/g, '').slice(0, 4) || 'IIT'}-Q${questions.length + idx + 1}-${Math.floor(1000 + Math.random() * 9000)}`,
        subject: 'Mathematics',
        chapter: p.topic,
        topic: p.topic,
        type: 'single_choice' as const,
        difficulty: 'Moderate' as const,
        targetClass: (managingQuestionsExam.targetClass as any) || '11th',
        folderId: managingQuestionsExam.folderId,
        folderName: managingQuestionsExam.folderName,
        tag: examTag,
        year: `[${new Date().getFullYear()}]`,
        questionText: p.text,
        options: [
          { id: 'opt-1', label: 'A', text: p.optA },
          { id: 'opt-2', label: 'B', text: p.optB },
          { id: 'opt-3', label: 'C', text: p.optC },
          { id: 'opt-4', label: 'D', text: p.optD }
        ],
        correctAnswer: 'A',
        marks: posMarks,
        negativeMarks: negMarks,
        marksPositive: posMarks,
        marksNegative: negMarks,
        explanation: `Standard ${examTag} result. Correct option is A.`
      }))
    );

    const createdMap = new Map(createdSamples.map(q => [q.id, q]));
    const nextSelected = Array.from(new Set([...selectedQuestionIdsForModal, ...createdSamples.map(q => q.id)]));
    setSelectedQuestionIdsForModal(nextSelected);

    const allChosen = nextSelected
      .map(id =>
        createdMap.get(id) ||
        questions.find(item => item.id === id || item.code === id) ||
        managingQuestionsExam.questions?.find(item => item.id === id || item.code === id)
      )
      .filter(Boolean) as Question[];

    const sections: ExamSection[] = [
      {
        id: 'sec-1',
        name: 'Mathematics Section',
        subject: 'Mathematics',
        questionIds: allChosen.map(item => item.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ];
    const totalMarks = allChosen.length * posMarks;

    updateExam(managingQuestionsExam.id, {
      sections,
      questions: allChosen,
      totalMarks
    });
    setManagingQuestionsExam(prev => prev ? { ...prev, sections, questions: allChosen, totalMarks } : prev);

    showToast(`Added 5 new ${examTag} Mathematics practice questions directly to this exam!`);
    setModalTab('assigned');
  };

  const handleSaveQuestionsToExam = () => {
    if (!managingQuestionsExam) return;
    // Map in exact order and pull latest question object (preserving questionType & questionImageUrl)
    const chosenQuestions = sortQuestionsBySequenceIfNumbered(
      selectedQuestionIdsForModal.map(id => {
        const bankQ = questions.find(q => q.id === id || q.code === id);
        const examQ = managingQuestionsExam.questions?.find(q => q.id === id || q.code === id);
        const base = bankQ || examQ;
        if (!base) return null;
        const mergedImg = getQuestionImageSrc(bankQ) || getQuestionImageSrc(examQ) || undefined;
        return {
          ...(examQ || {}),
          ...(bankQ || {}),
          examId: managingQuestionsExam.id,
          questionType: resolveQuestionType(bankQ || examQ),
          questionImageUrl: mergedImg,
          imageUrl: mergedImg,
          questionImagePath: bankQ?.questionImagePath || examQ?.questionImagePath
        } as Question;
      }).filter(Boolean) as Question[]
    );

    const posMarks = managingQuestionsExam.positiveMarks || 4;
    const negMarks = managingQuestionsExam.negativeMarks !== undefined ? managingQuestionsExam.negativeMarks : -1;
    const updatedTotalMarks = chosenQuestions.length * posMarks;

    const sections: ExamSection[] = [
      {
        id: 'sec-1',
        name: 'Mathematics Section',
        subject: 'Mathematics',
        questionIds: chosenQuestions.map(q => q.id),
        instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
      }
    ];

    updateExam(managingQuestionsExam.id, {
      sections,
      questions: chosenQuestions,
      totalMarks: updatedTotalMarks
    });

    if (isLocalBackendApiAvailable()) {
      try {
        fetch('/api/sync-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...managingQuestionsExam,
            sections,
            questions: chosenQuestions,
            totalMarks: updatedTotalMarks
          })
        }).catch(() => {});
      } catch {}
    }

    showToast(`Saving & syncing ${chosenQuestions.length} questions for "${managingQuestionsExam.title}" to Cloud...`);
    setManagingQuestionsExam(null);
  };

  const bankUploadDateSummary = useMemo(() => getUploadDateSummary(questions), [questions]);

  const filteredBankQuestions = useMemo(() => {
    const query = bankSearch.toLowerCase().trim();
    const matched = questions.filter(q => {
      const matchSub = bankSubject === 'All' || q.subject === bankSubject;
      const matchSearch = !query ||
        q.questionText.toLowerCase().includes(query) ||
        q.code.toLowerCase().includes(query) ||
        (q.topic && q.topic.toLowerCase().includes(query)) ||
        (q.tag && q.tag.toLowerCase().includes(query));

      const matchClass = matchesQuestionCategoryFilter(q, bankClassFilter);
      const matchDate = matchesQuestionDateFilter(q, bankDateFilter, bankDateFrom, bankDateTo);
      return matchSub && matchSearch && matchClass && matchDate;
    });
    return sortQuestionsNewestFirst(matched);
  }, [questions, bankSearch, bankSubject, bankClassFilter, bankDateFilter, bankDateFrom, bankDateTo]);

  useEffect(() => {
    setBankPage(1);
  }, [bankSearch, bankSubject, bankClassFilter, bankDateFilter, bankDateFrom, bankDateTo, bankPageSize]);

  const bankTotalPages = Math.max(1, Math.ceil(filteredBankQuestions.length / bankPageSize));
  const safeBankPage = Math.min(bankPage, bankTotalPages);
  const paginatedBankQuestions = useMemo(() => {
    const start = (safeBankPage - 1) * bankPageSize;
    return filteredBankQuestions.slice(start, start + bankPageSize);
  }, [filteredBankQuestions, safeBankPage, bankPageSize]);

  const allBankFilteredSelected =
    filteredBankQuestions.length > 0 &&
    filteredBankQuestions.every(q => selectedQuestionIdsForModal.includes(q.id));

  const handleToggleAllBankFiltered = () => {
    const bankIds = filteredBankQuestions.map(q => q.id);
    if (bankIds.length === 0) return;
    if (allBankFilteredSelected) {
      setSelectedQuestionIdsForModal(prev => prev.filter(id => !bankIds.includes(id)));
      showToast(`Removed ${bankIds.length} filtered question${bankIds.length === 1 ? '' : 's'} from selection.`);
    } else {
      setSelectedQuestionIdsForModal(prev => Array.from(new Set([...prev, ...bankIds])));
      showToast(`Selected all ${bankIds.length} matching question${bankIds.length === 1 ? '' : 's'}! Click Save Exam Changes to apply.`);
    }
  };

  return (
    <div className="space-y-6 font-sans text-xs">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1">
            Assessments
          </p>
          <h1 className="text-2xl font-bold text-slate-950 tracking-tight">
            Exam Management
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-500 mt-1 tabular-nums">
            <span>{exams.length} {exams.length === 1 ? 'exam' : 'exams'}</span>
            <span aria-hidden="true">·</span>
            <span>{liveCount} live</span>
            <span aria-hidden="true">·</span>
            <span>Auto-sorted into Class 11th &amp; 12th folders</span>
          </div>
        </div>

        {/* Action Buttons Top Right */}
        <div className="flex flex-wrap items-center gap-2">
          {firebaseAdminEmail ? (
            <button
              type="button"
              onClick={() => syncAllExamsToCloud()}
              disabled={isCloudSyncing}
              className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
              title={`Connected to Cloud Sync (${firebaseAdminEmail})`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>{isCloudSyncing ? 'Syncing Cloud...' : 'Cloud Sync Active'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                const res = await signInAdminWithGoogle();
                if (!res.success && res.error) showToast(res.error, 'error');
              }}
              className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
              title="Sign in with Google so shared links work across all student mobiles"
            >
              <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
              <span>Connect Google Cloud Sync</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowCustomExamModal(true)}
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 touch-manipulation"
            title="Create an exam folder with custom exam name and marking scheme"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Create Exam Folder</span>
          </button>

          <button
            type="button"
            onClick={openCreateExamForActiveContext}
            className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Exam</span>
          </button>
        </div>
      </div>

      {/* View Mode Switcher, Breadcrumb Trail & Filter Bar */}
      <div className="space-y-3 border-b border-slate-200 pb-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: View Toggle + Breadcrumbs */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-md border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('folders')}
                className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
                  viewMode === 'folders'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Folder className="w-3.5 h-3.5" />
                <span>Folders</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`px-3 py-1.5 rounded text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
                  viewMode === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>All Exams ({exams.length})</span>
              </button>
            </div>

            {viewMode === 'folders' && (
              <nav aria-label="Folder breadcrumbs" className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClassFolder(null);
                    setSelectedStreamFolder(null);
                    setSelectedCustomFolderId(null);
                    setJeeSubFilter('All');
                  }}
                  className={`cursor-pointer transition whitespace-nowrap ${
                    !selectedClassFolder && !selectedCustomFolderId
                      ? 'font-bold text-slate-950'
                      : 'hover:text-[#002FA7] hover:underline'
                  }`}
                >
                  All Folders
                </button>

                {selectedClassFolder && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStreamFolder(null);
                        setSelectedCustomFolderId(null);
                        setJeeSubFilter('All');
                      }}
                      className={`cursor-pointer transition whitespace-nowrap ${
                        !selectedStreamFolder && !selectedCustomFolderId
                          ? 'font-bold text-slate-950'
                          : 'hover:text-[#002FA7] hover:underline'
                      }`}
                    >
                      {selectedClassFolder === 'Repeater' ? 'Repeater / Dropper' : `Class ${selectedClassFolder}`}
                    </button>
                  </>
                )}

                {selectedStreamFolder && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => setSelectedCustomFolderId(null)}
                      className={`cursor-pointer transition whitespace-nowrap ${
                        !selectedCustomFolderId
                          ? 'font-bold text-[#002FA7]'
                          : 'hover:text-[#002FA7] hover:underline'
                      }`}
                    >
                      {selectedStreamFolder}
                    </button>
                  </>
                )}

                {activeCustomFolder && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-bold text-[#002FA7] whitespace-nowrap">
                      {activeCustomFolder.name}
                    </span>
                  </>
                )}
              </nav>
            )}
          </div>

          {/* Right: Search & Status */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search exams or codes..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
              {(['All', 'Live', 'Draft'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition whitespace-nowrap shrink-0 ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* All Exams Flat Mode Tag Filter */}
        {viewMode === 'all' && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-xs font-medium text-slate-500 mr-1">Track:</span>
            {(['All', 'JEE Mains', 'JEE Advanced', 'MHT-CET', 'NEET'] as const).map(tag => (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter(tag)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition whitespace-nowrap shrink-0 ${
                  tagFilter === tag
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tag === 'All' ? 'All Tracks' : tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* FOLDER EXPLORER — LEVEL 1: Pre-made Auto-Assigned Class Folders (11th, 12th, Repeater) */}
      {viewMode === 'folders' && !selectedClassFolder && !selectedCustomFolderId && !searchQuery.trim() && (
        <div className="space-y-5">
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <h2 className="text-sm font-bold text-slate-900">Class Folders</h2>
              <span className="text-xs text-slate-500">
                New exams auto-assign into the matching Class &amp; JEE / MHT-CET / NEET folder
              </span>
            </div>

            {/* Primary Pre-Made Folders: Class 11th & Class 12th */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {CLASS_FOLDERS.filter(c => c.primary).map(cls => {
                const clsExams = getExamsInClass(cls.key);
                const clsLive = clsExams.filter(isExamLive).length;

                return (
                  <div
                    key={cls.key}
                    className="bg-white border border-slate-200 rounded-lg p-5 hover:border-[#002FA7]/50 transition-colors flex flex-col justify-between gap-4"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClassFolder(cls.key);
                        setSelectedStreamFolder(null);
                        setSelectedCustomFolderId(null);
                        setJeeSubFilter('All');
                      }}
                      className="text-left w-full flex items-start justify-between gap-3 cursor-pointer group"
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-[#002FA7] shrink-0 group-hover:bg-[#002FA7] group-hover:text-white transition-colors">
                          <Folder className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-slate-950 group-hover:text-[#002FA7] transition-colors">
                            {cls.label}
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">{cls.subtitle}</p>
                          <div className="flex items-center gap-2 text-xs text-slate-600 mt-2 tabular-nums font-medium">
                            <span>{clsExams.length} {clsExams.length === 1 ? 'exam' : 'exams'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-700">{clsLive} live</span>
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#002FA7] shrink-0 mt-1" />
                    </button>

                    {/* Pre-made Auto-Assigned Subfolders: JEE, MHT-CET, NEET */}
                    <div className="pt-3 border-t border-slate-100 grid grid-cols-3 gap-2">
                      {STREAM_FOLDERS.map(stream => {
                        const sCount = getExamsInClassAndStream(cls.key, stream.key).length;
                        return (
                          <button
                            key={stream.key}
                            type="button"
                            onClick={() => {
                              setSelectedClassFolder(cls.key);
                              setSelectedStreamFolder(stream.key);
                              setSelectedCustomFolderId(null);
                              setJeeSubFilter('All');
                            }}
                            className="px-3 py-2.5 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-left cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold text-slate-900 truncate">{stream.label}</span>
                              <span className="text-xs font-mono font-bold text-[#002FA7] tabular-nums">{sCount}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">{stream.scheme}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Secondary Pre-Made Folder: Repeater / Dropper */}
            {CLASS_FOLDERS.filter(c => !c.primary).map(cls => {
              const clsExams = getExamsInClass(cls.key);
              const clsLive = clsExams.filter(isExamLive).length;
              return (
                <div
                  key={cls.key}
                  className="bg-white border border-slate-200 rounded-lg px-4 py-3.5 hover:border-[#002FA7]/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClassFolder(cls.key);
                      setSelectedStreamFolder(null);
                      setSelectedCustomFolderId(null);
                      setJeeSubFilter('All');
                    }}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
                  >
                    <div className="w-9 h-9 rounded-md bg-slate-100 flex items-center justify-center text-slate-700 shrink-0 group-hover:bg-[#002FA7] group-hover:text-white transition-colors">
                      <Folder className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 group-hover:text-[#002FA7] transition-colors">
                        {cls.label}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                        <span>{clsExams.length} {clsExams.length === 1 ? 'exam' : 'exams'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{clsLive} live</span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    {STREAM_FOLDERS.map(stream => {
                      const sCount = getExamsInClassAndStream(cls.key, stream.key).length;
                      return (
                        <button
                          key={stream.key}
                          type="button"
                          onClick={() => {
                            setSelectedClassFolder(cls.key);
                            setSelectedStreamFolder(stream.key);
                            setSelectedCustomFolderId(null);
                            setJeeSubFilter('All');
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <span>{stream.label}</span>
                          <span className="font-mono font-bold text-[#002FA7] tabular-nums">{sCount}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Genuine User-Created Custom Folders (only shown if admin explicitly added any) */}
          {customFolders.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">Custom Folders</h2>
                <button
                  type="button"
                  onClick={handleOpenNewFolderModal}
                  className="text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer"
                >
                  + New Custom Folder
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {customFolders.map(f => {
                  const fExams = getExamsInCustomFolder(f);
                  const fClass = normalizeClassFolder(f.targetClass, f.name);
                  const fStream = normalizeStreamFolder(f.category, f.name);
                  return (
                    <div
                      key={f.id}
                      className="bg-white border border-slate-200 rounded-lg p-4 hover:border-[#002FA7]/50 transition-colors flex items-start justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClassFolder(fClass);
                          setSelectedStreamFolder(fStream);
                          setSelectedCustomFolderId(f.id);
                        }}
                        className="flex items-start gap-3 text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <div className="w-9 h-9 rounded-md bg-blue-50 text-[#002FA7] flex items-center justify-center shrink-0">
                          <FolderOpen className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 group-hover:text-[#002FA7] truncate">
                            {f.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 tabular-nums">
                            <span>{fClass === 'Repeater' ? 'Repeater' : `Class ${fClass}`}</span>
                            <span aria-hidden="true">·</span>
                            <span>{fStream}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-700">{fExams.length} {fExams.length === 1 ? 'exam' : 'exams'}</span>
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomFolder(f)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer shrink-0"
                        title="Delete custom folder"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* FOLDER EXPLORER — LEVEL 2 & 3: Inside Class Folder -> Stream Folders (JEE / MHT-CET / NEET) + Auto-Assigned Exams */}
      {viewMode === 'folders' && (selectedClassFolder || selectedCustomFolderId) && (
        <div className="space-y-5">
          {/* Folder Context Action Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (selectedCustomFolderId) {
                    setSelectedCustomFolderId(null);
                  } else if (selectedStreamFolder) {
                    setSelectedStreamFolder(null);
                    setJeeSubFilter('All');
                  } else {
                    setSelectedClassFolder(null);
                  }
                }}
                className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-md text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-950 truncate">
                  {activeCustomFolder
                    ? activeCustomFolder.name
                    : selectedStreamFolder
                    ? `${selectedClassFolder === 'Repeater' ? 'Repeater' : `Class ${selectedClassFolder}`} — ${selectedStreamFolder}`
                    : selectedClassFolder === 'Repeater'
                    ? 'Repeater / Dropper'
                    : `Class ${selectedClassFolder}`}
                </h2>
                <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <span>{filteredExams.length} {filteredExams.length === 1 ? 'exam' : 'exams'}</span>
                  {selectedStreamFolder && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{STREAM_FOLDERS.find(s => s.key === selectedStreamFolder)?.scheme}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedStreamFolder === 'JEE' && !selectedCustomFolderId && (
                <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-md">
                  {(['All', 'JEE Mains', 'JEE Advanced'] as const).map(sub => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => setJeeSubFilter(sub)}
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition whitespace-nowrap ${
                        jeeSubFilter === sub
                          ? 'bg-[#002FA7] text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {sub === 'All' ? 'All JEE' : sub}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={handleOpenNewFolderModal}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-600" />
                <span>New Subfolder</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCustomExamModal(true)}
                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 touch-manipulation"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Custom Exam</span>
              </button>

              <button
                type="button"
                onClick={openCreateExamForActiveContext}
                className="px-3 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  Create {selectedClassFolder === 'Repeater' ? 'Repeater' : selectedClassFolder || ''}{' '}
                  {selectedStreamFolder || ''} Exam
                </span>
              </button>
            </div>
          </div>

          {/* Pre-made Stream Subfolders (JEE, MHT-CET, NEET) when viewing Class root */}
          {selectedClassFolder && !selectedStreamFolder && !selectedCustomFolderId && (
            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-700">
                Exam Folders inside {selectedClassFolder === 'Repeater' ? 'Repeater' : `Class ${selectedClassFolder}`}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {STREAM_FOLDERS.map(stream => {
                  const streamExams = getExamsInClassAndStream(selectedClassFolder, stream.key);
                  const streamLive = streamExams.filter(isExamLive).length;
                  return (
                    <button
                      key={stream.key}
                      type="button"
                      onClick={() => {
                        setSelectedStreamFolder(stream.key);
                        setJeeSubFilter('All');
                      }}
                      className="bg-white border border-slate-200 rounded-lg p-4 hover:border-[#002FA7] transition-colors text-left cursor-pointer group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="w-9 h-9 rounded-md bg-blue-50 text-[#002FA7] flex items-center justify-center group-hover:bg-[#002FA7] group-hover:text-white transition-colors">
                          <Folder className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-mono font-semibold text-slate-500">{stream.scheme}</span>
                      </div>
                      <div className="mt-3">
                        <div className="text-sm font-bold text-slate-950 group-hover:text-[#002FA7] transition-colors">
                          {stream.label}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{stream.shortDesc}</p>
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-2 tabular-nums font-medium">
                          <span>{streamExams.length} {streamExams.length === 1 ? 'exam' : 'exams'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700">{streamLive} live</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Optional Custom Subfolders inside this Class / Stream */}
          {!selectedCustomFolderId && customFoldersForActiveClass.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-slate-700">
                Custom Subfolders
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {customFoldersForActiveClass.map(f => {
                  const fExams = getExamsInCustomFolder(f);
                  return (
                    <div
                      key={f.id}
                      className="bg-white border border-slate-200 rounded-lg px-3.5 py-3 hover:border-[#002FA7]/50 transition-colors flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedCustomFolderId(f.id)}
                        className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <FolderOpen className="w-4 h-4 text-[#002FA7] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 group-hover:text-[#002FA7] truncate">
                            {f.name}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {normalizeStreamFolder(f.category, f.name)} · {fExams.length} {fExams.length === 1 ? 'exam' : 'exams'}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomFolder(f)}
                        className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                        title="Delete subfolder"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Auto-Assigned Exams Section Header inside Active Folder */}
          <div className="flex items-center justify-between pt-1">
            <h3 className="text-xs font-bold text-slate-700">
              Exams in this Folder ({filteredExams.length})
            </h3>
          </div>
        </div>
      )}

      {/* 3-Column Exam Cards Grid (Shown inside an opened folder, during search, or in All Exams mode) */}
      {(viewMode === 'all' || selectedClassFolder || selectedCustomFolderId || searchQuery.trim()) && (
      filteredExams.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">
            No exams in this folder yet
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Any {selectedClassFolder ? `Class ${selectedClassFolder} ` : ''}{selectedStreamFolder || ''} exam you create will automatically appear right here.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowCustomExamModal(true)}
              className="px-4 py-2 bg-blue-50 hover:bg-blue-100 border border-[#002FA7]/30 text-[#002FA7] font-semibold text-xs rounded-md inline-flex items-center gap-1.5 cursor-pointer transition touch-manipulation"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Custom Exam</span>
            </button>
            <button
              type="button"
              onClick={openCreateExamForActiveContext}
              className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold text-xs rounded-md cursor-pointer"
            >
              + Create Exam
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredExams.map(card => {
            const isLive = card.status === 'Live' || card.status === 'Active' || card.status === 'Published';
            const qIdSet = new Set([
              ...(card.sections?.flatMap(s => s.questionIds || []) || []),
              ...(card.questions?.map(q => q.id || q.code) || [])
            ]);
            const questionsCount = qIdSet.size;
            const studentsCount = (card.batchIds && card.batchIds.length > 0) ? card.batchIds.length * 36 : 74;

            return (
              <div
                key={card.id}
                className="bg-white border border-gray-200 rounded-sm p-5 space-y-4 shadow-2xs flex flex-col justify-between hover:border-gray-300 transition"
              >
                <div className="space-y-3">
                  {/* Badges row */}
                  <div className="flex items-center space-x-2">
                    <span
                      className={`px-2.5 py-0.5 font-mono text-[10px] font-bold rounded ${
                        isLive ? 'bg-[#002FA7] text-white' : 'bg-gray-200 text-gray-700'
                      }`}
                    >
                      {card.status ? card.status.toUpperCase() : 'LIVE'}
                    </span>
                    <span className="px-2 py-0.5 bg-gray-100 text-gray-700 font-mono text-[10px] rounded border border-gray-200">
                      {resolveExamClassFolder(card)} / {resolveExamStreamFolder(card)}
                    </span>
                    <span className="px-2 py-0.5 bg-gray-100 text-gray-600 font-mono text-[10px] rounded border border-gray-200 flex items-center space-x-1">
                      <Users className="w-3 h-3 text-gray-500" />
                      <span>{studentsCount}</span>
                    </span>
                  </div>

                  {/* Title & Folder name */}
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-bold text-gray-950">
                        {card.title}
                      </h3>
                      <span className="font-mono text-[10px] font-bold text-[#002FA7] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded shrink-0">
                        {card.code}
                      </span>
                    </div>

                    {/* Question Count Interactive Badge */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenManageQuestions(card)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold flex items-center space-x-1 cursor-pointer transition ${
                          questionsCount === 0
                            ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300'
                            : 'bg-blue-50 hover:bg-blue-100 text-[#002FA7] border border-blue-200'
                        }`}
                        title="Click to view and manage questions in this exam"
                      >
                        {questionsCount === 0 ? (
                          <AlertCircle className="w-3 h-3 text-amber-600" />
                        ) : (
                          <FileText className="w-3 h-3 text-[#002FA7]" />
                        )}
                        <span>{questionsCount} Questions {questionsCount === 0 ? '(Click to Add)' : '(View/Add)'}</span>
                      </button>
                      <span className="text-[11px] text-gray-400">&bull;</span>
                      <span className="text-[11px] text-gray-500 font-mono">{card.durationMinutes || 60} mins</span>
                      <span className="text-[11px] text-gray-400">&bull;</span>
                      <span className="px-1.5 py-0.5 bg-slate-100 text-slate-700 border border-slate-200 rounded text-[10px] font-mono font-bold">
                        {normalizeExamTag(card.examCategory)} (+{card.positiveMarks ?? 4}/{card.negativeMarks ?? -1})
                      </span>
                    </div>
                  </div>

                  {/* 3 Metrics */}
                  <div className="grid grid-cols-3 gap-2 pt-1 border-t border-gray-100 text-[11px]">
                    <div>
                      <div className="text-[10px] font-mono font-bold tracking-wider text-gray-400 uppercase">
                        TOTAL MARKS
                      </div>
                      <div className="font-mono font-bold text-[#002FA7] mt-0.5 tabular-nums">
                        {card.totalMarks || (questionsCount * (card.positiveMarks ?? 4))} marks
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono font-bold tracking-wider text-gray-400 uppercase">
                        DURATION
                      </div>
                      <div className="font-mono text-gray-800 mt-0.5">
                        {card.durationMinutes} min
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono font-bold tracking-wider text-gray-400 uppercase">
                        QUESTIONS
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenManageQuestions(card)}
                        className={`font-mono font-bold text-xs mt-0.5 flex items-center space-x-1 cursor-pointer hover:underline ${
                          questionsCount === 0 ? 'text-amber-700 font-extrabold' : 'text-[#002FA7]'
                        }`}
                        title="Click to manage questions"
                      >
                        <span>{questionsCount} Qs</span>
                        <ListPlus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {card.startTime && (
                    <div className="text-[11px] font-mono text-gray-500 flex items-center space-x-1 pt-1">
                      <span>↗</span>
                      <span>Opens: {card.startTime.replace('T', ' ')}</span>
                    </div>
                  )}
                </div>

                {/* Actions Grid */}
                <div className="space-y-2 pt-2 border-t border-gray-100">
                  {/* Top Action: Manage & + Add Questions Buttons */}
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenManageQuestions(card)}
                      className={`flex-1 py-2 px-2.5 rounded flex items-center justify-center space-x-1.5 cursor-pointer font-bold transition text-xs shadow-2xs ${
                        questionsCount === 0
                          ? 'bg-amber-500 hover:bg-amber-600 text-white'
                          : 'bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#002FA7]'
                      }`}
                      title="View questions currently in this exam"
                    >
                      <ListPlus className="w-3.5 h-3.5 flex-shrink-0" />
                      <span className="truncate">{questionsCount === 0 ? '0 Questions' : `${questionsCount} Questions`}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        handleOpenManageQuestions(card);
                        setModalTab('bank');
                      }}
                      className="py-2 px-3 bg-[#002FA7] hover:bg-blue-800 text-white rounded font-bold text-xs flex items-center space-x-1 cursor-pointer shadow-xs transition active:scale-95 flex-shrink-0"
                      title="Quick add questions from question bank"
                    >
                      <Plus className="w-4 h-4 stroke-[3]" />
                      <span>+ Add Questions</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setEditingExam(card)}
                      className="py-1.5 px-2 bg-white border border-gray-300 rounded text-gray-700 hover:bg-gray-50 flex items-center justify-center space-x-1 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3 text-gray-500" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleTogglePublish(card)}
                      className="py-1.5 px-1 bg-white border border-gray-300 rounded text-gray-700 hover:bg-gray-50 text-center cursor-pointer font-medium"
                    >
                      {isLive ? 'Unpublish' : 'Publish'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveExamIdForShare(card.id)}
                      className="py-1.5 px-2 bg-white border border-gray-300 rounded text-gray-700 hover:bg-gray-50 flex items-center justify-center space-x-1 cursor-pointer"
                    >
                      <Share2 className="w-3 h-3 text-gray-500" />
                      <span>Share</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleClone(card)}
                      className="py-1.5 px-2 bg-white border border-gray-300 rounded text-gray-700 hover:bg-gray-50 flex items-center justify-center space-x-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3 text-gray-500" />
                      <span>Clone</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-1 flex-wrap pt-1 border-t border-gray-100">
                    <div className="flex items-center space-x-1.5 flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setActiveAdminTab('Results & Recording')}
                        className="py-1 px-2.5 bg-white border border-gray-300 rounded text-gray-700 hover:bg-gray-50 flex items-center space-x-1 text-xs cursor-pointer"
                      >
                        <BarChart3 className="w-3 h-3 text-gray-500" />
                        <span>Analytics</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => startExamForStudent(card.id)}
                        className="py-1 px-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 rounded flex items-center space-x-1 text-xs font-semibold cursor-pointer"
                        title="Preview & Test CBT"
                      >
                        <Play className="w-3 h-3 text-emerald-700" />
                        <span>Test CBT</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveExamIdForShare(card.id)}
                        className="py-1 px-2.5 bg-blue-50 border border-blue-300 text-[#002FA7] hover:bg-blue-100 rounded flex items-center space-x-1 text-xs font-bold cursor-pointer transition shadow-2xs"
                        title="Share Live CBT Test Link to students"
                      >
                        <Share2 className="w-3 h-3 text-[#002FA7]" />
                        <span>Share CBT</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          if (!firebaseAdminEmail) {
                            const res = await signInAdminWithGoogle();
                            if (!res.success && res.error) {
                              showToast(res.error, 'error');
                              return;
                            }
                          }
                          setSyncingExamId(card.id);
                          try {
                            const resolvedQs = resolveExamQuestions(card, questions);
                            await syncSingleExamToCloud(
                              { ...card, questions: resolvedQs },
                              { notifySuccess: true }
                            );
                          } finally {
                            setSyncingExamId(null);
                          }
                        }}
                        disabled={syncingExamId === card.id}
                        className="py-1 px-2.5 bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100 rounded flex items-center space-x-1 text-xs font-bold cursor-pointer transition disabled:opacity-60"
                        title="Push all assigned questions & images of this exam to Cloud right now"
                      >
                        <RefreshCw className={`w-3 h-3 text-indigo-700 ${syncingExamId === card.id ? 'animate-spin' : ''}`} />
                        <span>{syncingExamId === card.id ? 'Syncing...' : 'Sync Cloud'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          const resolvedQs = resolveExamQuestions(card, questions);
                          const cbtUrl = generateExamShareUrl(card, resolvedQs, undefined, 'cbt');
                          const payloadExam = { ...card, questions: resolvedQs };
                          if (isLocalBackendApiAvailable()) {
                            fetch('/api/sync-exam', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify(payloadExam)
                            }).catch(() => {});
                          }
                          if (firebaseAdminEmail) {
                            syncSingleExamToCloud(payloadExam).catch(() => {});
                          }
                          await copyTextToClipboard(cbtUrl);
                          showToast(`Short CBT link copied: /?cbt=${encodeURIComponent(card.code || card.id)} (${resolvedQs.length} Qs)`);
                        }}
                        className="p-1.5 text-gray-500 hover:text-[#002FA7] hover:bg-blue-50 rounded border border-gray-200 cursor-pointer transition"
                        title="1-Click Copy Short CBT Test Link"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDelete(card)}
                      className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer transition"
                      title="Delete Exam"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {/* Create Optional Custom Subfolder Modal */}
      {showNewFolderModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4 font-sans text-xs">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-[#002FA7]" />
                <h3 className="font-bold text-sm text-slate-950">Create Custom Subfolder</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewFolderModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomFolder} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Subfolder Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Calculus Mock Series or Weekly Tests"
                  value={newFolderName}
                  onChange={e => setNewFolderName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Class Folder *
                  </label>
                  <select
                    value={newFolderClass}
                    onChange={e => setNewFolderClass(e.target.value as ClassFolderKey)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater / Dropper</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Exam Folder (JEE / CET) *
                  </label>
                  <select
                    value={newFolderStream}
                    onChange={e => setNewFolderStream(e.target.value as StreamFolderKey)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white"
                  >
                    <option value="JEE">JEE</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  placeholder="Short note about papers in this folder"
                  value={newFolderDesc}
                  onChange={e => setNewFolderDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewFolderModal(false)}
                  className="px-3.5 py-2 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-semibold rounded-md cursor-pointer"
                >
                  Create Subfolder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Exam Modal */}
      {editingExam && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="bg-white rounded-md border border-gray-200 shadow-2xl max-w-md w-full p-6 space-y-4 font-sans text-xs">
            <div className="flex items-center justify-between border-b border-gray-200 pb-3">
              <h3 className="font-bold text-sm text-gray-900">Edit Exam Details</h3>
              <button
                type="button"
                onClick={() => setEditingExam(null)}
                className="text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Exam Title
                </label>
                <input
                  type="text"
                  required
                  value={editingExam.title}
                  onChange={e => setEditingExam({ ...editingExam, title: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Duration (Minutes)
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={editingExam.durationMinutes}
                    onChange={e => setEditingExam({ ...editingExam, durationMinutes: parseInt(e.target.value) || 60 })}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Target Class
                  </label>
                  <select
                    value={normalizeClassFolder(editingExam.targetClass, editingExam.title)}
                    onChange={e => setEditingExam({ ...editingExam, targetClass: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 bg-white"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater / Dropper</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Exam Tag
                  </label>
                  <select
                    value={normalizeExamTag(editingExam.examCategory)}
                    onChange={e => {
                      const nextTag = e.target.value;
                      const isCet = nextTag === 'MHT-CET';
                      setEditingExam({
                        ...editingExam,
                        examCategory: nextTag,
                        positiveMarks: isCet ? 2 : 4,
                        negativeMarks: isCet ? 0 : -1
                      });
                    }}
                    className="w-full px-2.5 py-2 border border-gray-300 rounded text-xs text-gray-900 bg-white"
                  >
                    <option value="JEE Mains">JEE Mains</option>
                    <option value="JEE Advanced">JEE Advanced</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Correct (+)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={editingExam.positiveMarks ?? 4}
                    onChange={e => setEditingExam({ ...editingExam, positiveMarks: parseInt(e.target.value) || 4 })}
                    className="w-full px-2.5 py-2 border border-gray-300 rounded text-xs text-gray-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Wrong (0 or -)
                  </label>
                  <input
                    type="number"
                    max="0"
                    min="-10"
                    value={editingExam.negativeMarks ?? -1}
                    onChange={e => {
                      const raw = parseInt(e.target.value);
                      setEditingExam({ ...editingExam, negativeMarks: Number.isFinite(raw) ? (raw > 0 ? -raw : raw) : 0 });
                    }}
                    className="w-full px-2.5 py-2 border border-gray-300 rounded text-xs text-gray-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Auto-Assigned Folder
                </label>
                {customFolders.length > 0 ? (
                  <select
                    value={customFolders.some(f => f.id === editingExam.folderId) ? editingExam.folderId : ''}
                    onChange={e => {
                      const picked = customFolders.find(f => f.id === e.target.value);
                      setEditingExam({
                        ...editingExam,
                        folderId: picked ? picked.id : '',
                        folderName: picked ? picked.name : ''
                      });
                    }}
                    className="w-full px-3 py-2 border border-blue-300 rounded text-xs text-[#002FA7] font-semibold bg-blue-50/60"
                  >
                    <option value="">
                      Auto: {getAutoFolderMeta({
                        targetClass: editingExam.targetClass,
                        examCategory: editingExam.examCategory,
                        title: editingExam.title
                      }).folderName}
                    </option>
                    {customFolders.map(f => (
                      <option key={f.id} value={f.id}>
                        Custom: {f.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="w-full px-3 py-2 border border-blue-200 rounded bg-blue-50/70 text-[#002FA7] font-semibold flex items-center gap-1.5">
                    <FolderCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {getAutoFolderMeta({
                        targetClass: editingExam.targetClass,
                        examCategory: editingExam.examCategory,
                        title: editingExam.title
                      }).folderName}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setEditingExam(null)}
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

      {/* Manage Exam Questions Modal */}
      {managingQuestionsExam && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-lg border border-gray-200 shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden font-sans text-xs">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-50 border-b border-gray-200 flex items-center justify-between">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#002FA7] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                    // EXAM QUESTION PAPER
                  </span>
                  <span className="font-mono text-xs text-gray-500">
                    Code: <strong>{managingQuestionsExam.code}</strong>
                  </span>
                </div>
                <h2 className="text-base font-extrabold text-gray-950 mt-1">
                  {managingQuestionsExam.title}
                </h2>
                <p className="text-[11px] text-gray-500 font-mono mt-0.5">
                  Class: {managingQuestionsExam.targetClass || '11th'} &bull; Duration: {managingQuestionsExam.durationMinutes || 60} mins &bull; Folder: {managingQuestionsExam.folderName || 'Assessments'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setManagingQuestionsExam(null)}
                className="text-gray-400 hover:text-gray-700 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Stat Pill Bar */}
            <div className="px-6 py-2.5 bg-blue-50/60 border-b border-blue-100 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-3">
                <span className="text-gray-600">
                  Questions Assigned: <strong className="font-mono text-sm text-[#002FA7]">{selectedQuestionIdsForModal.length}</strong>
                </span>
                <span className="text-gray-400">&bull;</span>
                <span className="text-gray-600">
                  Total Marks: <strong className="font-mono text-sm text-emerald-700">{selectedQuestionIdsForModal.length * (managingQuestionsExam.positiveMarks || 4)}</strong>
                </span>
                <span className="text-gray-400">&bull;</span>
                <span className="text-gray-500 font-mono text-[11px]">
                  Scheme: +{managingQuestionsExam.positiveMarks ?? 4} / {managingQuestionsExam.negativeMarks ?? -1} &bull; Tag: <strong>{normalizeExamTag(managingQuestionsExam.examCategory)}</strong>
                </span>
              </div>

              {/* Quick One-Click Auto-Assign Shortcuts */}
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={() => handleAutoAssign(managingQuestionsExam.targetClass)}
                  className="px-2.5 py-1 bg-white border border-blue-300 hover:bg-blue-100 text-[#002FA7] font-semibold text-[11px] rounded flex items-center space-x-1 cursor-pointer shadow-2xs"
                  title="Auto-assign recommended Mathematics questions for this class"
                >
                  <Sparkles className="w-3 h-3 text-blue-600" />
                  <span>Auto-Assign {normalizeExamTag(managingQuestionsExam.examCategory)} (8 Qs)</span>
                </button>

                <button
                  type="button"
                  onClick={handleAutoAssignTopics}
                  className="px-2.5 py-1 bg-white border border-indigo-300 hover:bg-indigo-50 text-indigo-700 font-semibold text-[11px] rounded flex items-center space-x-1 cursor-pointer shadow-2xs"
                  title="Auto-assign Calculus & Trigonometry questions"
                >
                  <Sparkles className="w-3 h-3 text-indigo-600" />
                  <span>Calculus & Trig</span>
                </button>
              </div>
            </div>

            {/* Tabs Row with prominent Bulk Image Upload & + Create Question Button */}
            <div className="flex flex-wrap items-center justify-between border-b border-gray-200 px-6 pt-2 bg-white gap-2">
              <div className="flex">
                <button
                  type="button"
                  onClick={() => setModalTab('assigned')}
                  className={`pb-2.5 px-3 font-bold flex items-center space-x-1.5 cursor-pointer border-b-2 transition ${
                    modalTab === 'assigned'
                      ? 'border-[#002FA7] text-[#002FA7]'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Assigned Questions ({selectedQuestionIdsForModal.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setModalTab('bank')}
                  className={`pb-2.5 px-3 font-bold flex items-center space-x-1.5 cursor-pointer border-b-2 transition ${
                    modalTab === 'bank'
                      ? 'border-[#002FA7] text-[#002FA7]'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  <ListPlus className="w-3.5 h-3.5" />
                  <span>Browse & Add from Question Bank ({filteredBankQuestions.length})</span>
                </button>
              </div>

              {/* Action Buttons in Header */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowBulkUploadInline(prev => !prev);
                    setShowCreateQuestionInline(false);
                  }}
                  className="mb-1.5 px-3 py-1.5 bg-[#002FA7] hover:bg-blue-800 active:scale-95 text-white font-bold text-xs rounded-md flex items-center space-x-1.5 cursor-pointer shadow-xs transition"
                  title="Select 10, 25, or 50 question images at once and assign directly to this exam"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Bulk Upload Images (Fast)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowCreateQuestionInline(prev => !prev);
                    setShowBulkUploadInline(false);
                  }}
                  className="mb-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-md flex items-center space-x-1.5 cursor-pointer shadow-xs transition"
                  title="Create a single question and attach directly to this exam"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                  <span>Single Image</span>
                </button>
              </div>
            </div>

            {/* Modal Body Scroll Area */}
            <div className="p-6 overflow-y-auto flex-1 space-y-3 bg-slate-50/50">
              {/* Fast Multi-Image Bulk Upload Panel */}
              {showBulkUploadInline && (
                <div className="bg-white border-2 border-[#002FA7] rounded-xl p-4 sm:p-5 shadow-lg space-y-3.5 mb-4">
                  <div className="flex items-center justify-between border-b border-gray-200 pb-2.5">
                    <div className="flex items-center space-x-2">
                      <Upload className="w-4 h-4 text-[#002FA7]" />
                      <h3 className="font-extrabold text-sm text-gray-900">
                        Fast Bulk Image Upload → {managingQuestionsExam.title}
                      </h3>
                      <span className="px-2 py-0.5 bg-blue-50 text-[#002FA7] border border-blue-200 rounded font-mono text-[10px] font-bold">
                        {normalizeExamTag(managingQuestionsExam.examCategory)} &bull; +{managingQuestionsExam.positiveMarks ?? 4}/{managingQuestionsExam.negativeMarks ?? -1}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowBulkUploadInline(false)}
                      className="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Multi-file Drag & Drop Zone */}
                  <div
                    onDragOver={e => {
                      e.preventDefault();
                      setIsDraggingBulk(true);
                    }}
                    onDragLeave={() => setIsDraggingBulk(false)}
                    onDrop={e => {
                      e.preventDefault();
                      setIsDraggingBulk(false);
                      handleBulkFilesForExam(e.dataTransfer.files);
                    }}
                    className={`border-2 border-dashed rounded-xl p-5 text-center transition ${
                      isDraggingBulk
                        ? 'border-[#002FA7] bg-blue-100/60'
                        : 'border-blue-300 bg-blue-50/30 hover:bg-blue-50/60'
                    }`}
                  >
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      id="exam-inline-bulk-upload"
                      className="hidden"
                      onChange={e => {
                        handleBulkFilesForExam(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <label htmlFor="exam-inline-bulk-upload" className="cursor-pointer flex flex-col items-center space-y-1.5">
                      <div className="w-10 h-10 rounded-full bg-[#002FA7] text-white flex items-center justify-center shadow-xs">
                        <Upload className="w-5 h-5" />
                      </div>
                      <span className="text-sm font-extrabold text-[#002FA7]">
                        {bulkProcessingProgress
                          ? `Loading images (${bulkProcessingProgress.done}/${bulkProcessingProgress.total})...`
                          : 'Click or Drag & Drop 10–100 Question Images at Once'}
                      </span>
                      <span className="text-[11px] text-gray-500">
                        Auto-sorted numerically (Q1, Q2, ... Q50) &bull; Instant browser loading &bull; Syncs directly to Cloud
                      </span>
                    </label>
                  </div>

                  {bulkUploadItems.length > 0 && (
                    <>
                      {/* Quick Answer Key Paste Bar */}
                      <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-emerald-900 shrink-0">
                          Quick Answer Keys ({bulkUploadItems.length} Qs):
                        </span>
                        <input
                          type="text"
                          value={bulkKeysInput}
                          onChange={e => setBulkKeysInput(e.target.value)}
                          placeholder="Paste e.g. A,B,C,D,A... or ABCD... or 1.A 2.B 3.C"
                          className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-white border border-emerald-300 rounded text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleApplyBulkAnswerKeys}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-[11px] cursor-pointer"
                        >
                          Apply Keys
                        </button>
                      </div>

                      {/* Compact Preview Grid with 1-Click Key Toggle */}
                      <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                        {bulkUploadItems.map((item, idx) => (
                          <div
                            key={item.id}
                            className="p-2 bg-slate-50 border border-gray-200 rounded-lg flex items-center gap-3"
                          >
                            <span className="w-6 h-6 rounded bg-[#002FA7] text-white font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                              {selectedQuestionIdsForModal.length + idx + 1}
                            </span>
                            <img
                              src={item.imageUrl}
                              alt={item.fileName}
                              className="w-24 h-12 object-contain bg-white border border-gray-300 rounded p-0.5 shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="text-[11px] font-semibold text-gray-800 truncate">{item.fileName}</div>
                              <div className="flex items-center space-x-1.5 mt-1">
                                <span className="text-[10px] font-bold text-gray-500">Key:</span>
                                {(['A', 'B', 'C', 'D'] as const).map(opt => (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      setBulkUploadItems(prev =>
                                        prev.map((it, i) => (i === idx ? { ...it, correctAnswer: opt } : it))
                                      )
                                    }
                                    className={`px-2 py-0.5 rounded font-bold text-[10px] cursor-pointer ${
                                      item.correctAnswer === opt
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-100'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setBulkUploadItems(prev => prev.filter((_, i) => i !== idx))}
                              className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-gray-200">
                        <button
                          type="button"
                          onClick={() => setBulkUploadItems([])}
                          className="text-red-600 hover:underline font-semibold text-[11px] cursor-pointer"
                        >
                          Clear Selected ({bulkUploadItems.length})
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveBulkImagesToExam}
                          disabled={Boolean(bulkProcessingProgress)}
                          className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-extrabold rounded-md flex items-center space-x-1.5 cursor-pointer shadow-xs"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Attach All {bulkUploadItems.length} Images & Sync to Cloud</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Inline Create & Attach Question Form */}
              {showCreateQuestionInline && (
                <div className="bg-white border-2 border-[#002FA7] rounded-xl p-5 shadow-lg space-y-4 mb-4 animate-in fade-in zoom-in-95 duration-150">
                  <div className="flex items-center justify-between border-b border-gray-200 pb-2.5">
                    <div className="flex items-center space-x-2">
                      <span className="w-6 h-6 rounded-full bg-[#002FA7] text-white flex items-center justify-center font-bold text-xs">
                        +
                      </span>
                      <h3 className="font-extrabold text-sm text-gray-900">
                        Create & Attach Question to this Exam
                      </h3>
                      <span className="text-[11px] text-gray-500 font-mono hidden sm:inline">
                        (Saves to Question Bank & automatically adds to this exam paper)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowCreateQuestionInline(false)}
                      className="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Left: Question Diagram / Image Upload */}
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-gray-800 mb-1.5 flex items-center justify-between">
                          <span>Upload Question Diagram / Problem Image (PNG, JPG):</span>
                          <span className="text-[10px] text-[#002FA7] font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">Required</span>
                        </label>
                        {newQImage ? (
                          <div className="p-3 border-2 border-blue-300 bg-blue-50/60 rounded-xl flex items-center justify-between shadow-2xs">
                            <div className="flex items-center space-x-3">
                              <img src={newQImage} alt="Uploaded problem diagram" className="h-20 w-28 object-contain rounded-lg border border-gray-300 bg-white p-1 shadow-2xs" />
                              <div>
                                <span className="text-xs text-emerald-700 font-bold flex items-center space-x-1">
                                  <span>✓ Question Image Attached</span>
                                </span>
                                <p className="text-[11px] text-gray-500 mt-0.5">
                                  This diagram will be displayed as the question problem.
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setNewQImage('');
                                setNewQImagePath('');
                              }}
                              className="px-3 py-1.5 text-red-600 hover:bg-red-100 rounded-md text-xs font-bold cursor-pointer transition"
                            >
                              Replace Image
                            </button>
                          </div>
                        ) : (
                          <div className="border-2 border-dashed border-blue-300 hover:border-[#002FA7] rounded-xl p-6 text-center bg-blue-50/30 hover:bg-blue-50/60 transition group cursor-pointer">
                            <input
                              type="file"
                              accept="image/*"
                              id="inline-q-img-upload"
                              className="hidden"
                              onChange={e => {
                                if (e.target.files && e.target.files[0]) {
                                  handleImageFileChange(e.target.files[0]);
                                }
                              }}
                            />
                            <label htmlFor="inline-q-img-upload" className="cursor-pointer flex flex-col items-center space-y-2">
                              <div className="w-12 h-12 rounded-full bg-blue-100 group-hover:bg-[#002FA7] text-[#002FA7] group-hover:text-white flex items-center justify-center transition shadow-2xs">
                                <Upload className="w-6 h-6" />
                              </div>
                              <div>
                                <span className="text-sm font-extrabold text-[#002FA7]">
                                  Click or Drag & Drop Question Image Here
                                </span>
                                <p className="text-[11px] text-gray-500 mt-0.5">
                                  Upload screenshot or diagram containing the full math problem
                                </p>
                              </div>
                              <span className="px-2.5 py-0.5 bg-white border border-gray-200 text-gray-600 text-[10px] font-mono rounded">
                                Supports PNG, JPG, JPEG
                              </span>
                            </label>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: Options & Key */}
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-gray-800 mb-1">
                          Topic / Chapter:
                        </label>
                        <input
                          type="text"
                          value={newQTopic}
                          onChange={e => setNewQTopic(e.target.value)}
                          className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs"
                          placeholder="e.g. Calculus / Coordinate Geometry"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-gray-800">
                          Options & Correct Answer Key:
                        </label>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          {(['A', 'B', 'C', 'D'] as const).map(letter => {
                            const val = letter === 'A' ? newQOptA : letter === 'B' ? newQOptB : letter === 'C' ? newQOptC : newQOptD;
                            const setVal = letter === 'A' ? setNewQOptA : letter === 'B' ? setNewQOptB : letter === 'C' ? setNewQOptC : setNewQOptD;
                            const isKey = newQCorrectOpt === letter;
                            return (
                              <div
                                key={letter}
                                className={`p-1.5 border rounded flex items-center space-x-1.5 ${
                                  isKey ? 'border-emerald-500 bg-emerald-50/50' : 'border-gray-200 bg-white'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setNewQCorrectOpt(letter)}
                                  className={`w-5 h-5 rounded-full font-bold text-[10px] flex items-center justify-center shrink-0 cursor-pointer ${
                                    isKey ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-600'
                                  }`}
                                  title="Click to set as correct answer key"
                                >
                                  {letter}
                                </button>
                                <input
                                  type="text"
                                  value={val}
                                  onChange={e => setVal(e.target.value)}
                                  className="w-full bg-transparent border-0 text-xs text-gray-900 focus:outline-none"
                                  placeholder={`Option ${letter}`}
                                />
                                {isKey && <span className="text-[10px] text-emerald-700 font-bold shrink-0">Key</span>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-end space-x-2 pt-2 border-t border-gray-200">
                    <button
                      type="button"
                      onClick={() => setShowCreateQuestionInline(false)}
                      className="px-3 py-1.5 border border-gray-300 rounded font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveAndAttachNewQuestion}
                      className="px-4 py-1.5 bg-[#002FA7] hover:bg-blue-800 text-white font-extrabold rounded cursor-pointer shadow-xs flex items-center space-x-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Save & Add to Exam Immediately</span>
                    </button>
                  </div>
                </div>
              )}

              {modalTab === 'assigned' ? (
                /* Tab 1: Assigned Questions View */
                selectedQuestionIdsForModal.length === 0 ? (
                  <div className="bg-white border-2 border-dashed border-amber-300 rounded-lg p-8 text-center space-y-3">
                    <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
                      <AlertCircle className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className="font-extrabold text-sm text-gray-900">
                        0 Questions Currently Assigned
                      </h4>
                      <p className="text-xs text-gray-500 max-w-md mx-auto mt-1">
                        This examination has no questions linked to it yet. Students attempting this test will see an empty question paper.
                      </p>
                    </div>

                    <div className="pt-2 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreateQuestionInline(true)}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded flex items-center space-x-1.5 cursor-pointer shadow-xs"
                      >
                        <Plus className="w-4 h-4 stroke-[3]" />
                        <span>+ Create Question with Image</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAutoAssign(managingQuestionsExam.targetClass)}
                        className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-bold rounded flex items-center space-x-1.5 cursor-pointer shadow-xs"
                      >
                        <Sparkles className="w-4 h-4" />
                        <span>Auto-Assign 8 Class {managingQuestionsExam.targetClass || '11th'} Math Questions</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setModalTab('bank')}
                        className="px-4 py-2 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-semibold rounded flex items-center space-x-1.5 cursor-pointer"
                      >
                        <ListPlus className="w-4 h-4" />
                        <span>Browse Question Bank Manually</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between text-xs text-gray-600 bg-white p-2.5 rounded-lg border border-gray-200 shadow-2xs gap-2">
                      <span className="font-medium">
                        Showing <strong className="text-gray-900 font-mono text-xs">{selectedQuestionIdsForModal.length} questions</strong> attached to this exam:
                      </span>
                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={() => setModalTab('bank')}
                          className="px-3 py-1 bg-[#002FA7] hover:bg-blue-800 text-white rounded font-bold text-xs flex items-center space-x-1 cursor-pointer shadow-2xs transition"
                          title="Browse Question Bank to add more questions"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[3]" />
                          <span>+ Add Questions</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedQuestionIdsForModal([])}
                          className="text-red-600 hover:underline font-semibold cursor-pointer text-[11px] px-1"
                        >
                          Clear All
                        </button>
                      </div>
                    </div>

                    {selectedQuestionIdsForModal.map((qId, index) => {
                      const q = questions.find(item => item.id === qId || item.code === qId) ||
                                managingQuestionsExam?.questions?.find(item => item.id === qId || item.code === qId);
                      if (!q) {
                        return (
                          <div key={qId} className="p-3 bg-white border border-gray-200 rounded flex items-center justify-between">
                            <span className="font-mono text-gray-500">Q{index + 1}. [Question ID: {qId}]</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveQuestionFromAssigned(qId)}
                              className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div key={q.id} className="p-4 bg-white border border-gray-200 rounded-lg shadow-2xs space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center space-x-2">
                              <span className="w-6 h-6 rounded bg-[#002FA7] text-white flex items-center justify-center font-bold text-xs">
                                {index + 1}
                              </span>
                              <span className="font-mono text-xs font-bold text-gray-800">
                                [{q.code}]
                              </span>
                              <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded font-semibold text-[10px]">
                                {q.topic || 'General'}
                              </span>
                              <span className="text-[10px] text-gray-400 font-mono">
                                {q.subject || 'Mathematics'} &bull; Level: {q.difficulty || 'IIT'}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleRemoveQuestionFromAssigned(q.id)}
                              className="px-2 py-1 text-red-600 hover:bg-red-50 rounded flex items-center space-x-1 cursor-pointer transition"
                              title="Remove this question from exam"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span className="text-[11px] font-semibold">Remove</span>
                            </button>
                          </div>

                          {getMeaningfulQuestionText(q) ? (
                            <div className="text-gray-900 font-medium text-xs leading-relaxed pl-8">
                              <MathText text={getMeaningfulQuestionText(q)} />
                            </div>
                          ) : (
                            <div className="pl-8">
                              <span className="px-2 py-0.5 bg-blue-50 text-[#002FA7] border border-blue-200 rounded font-mono text-[10px] font-bold">
                                ORIGINAL IMAGE QUESTION ({resolveQuestionType(q).toUpperCase()})
                              </span>
                            </div>
                          )}

                          {getQuestionImageSrc(q) && (
                            <div className="pl-8 py-2">
                              <img
                                src={getQuestionImageSrc(q)}
                                alt={`Question ${index + 1} Original Image`}
                                className="max-h-72 max-w-full rounded-lg border border-gray-300 p-1.5 bg-white object-contain shadow-2xs"
                              />
                            </div>
                          )}

                          {q.formulaNote && (
                            <div className="ml-8 p-2 bg-amber-50/70 border border-amber-200 rounded text-[11px] text-amber-900 font-mono">
                              <strong>Formula:</strong> <MathText text={q.formulaNote} />
                            </div>
                          )}

                          {q.options && q.options.length > 0 && (
                            <div className="ml-8 grid grid-cols-2 gap-2 pt-1 text-[11px]">
                              {q.options.map((opt: any) => {
                                const isCorrect = q.correctAnswer === opt.label;
                                return (
                                  <div
                                    key={opt.id}
                                    className={`p-2 rounded border flex items-center justify-between ${
                                      isCorrect
                                        ? 'bg-emerald-50 border-emerald-300 font-semibold text-emerald-950'
                                        : 'bg-slate-50 border-gray-200 text-gray-700'
                                    }`}
                                  >
                                    <div className="flex items-center space-x-1.5">
                                      <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold ${
                                        isCorrect ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-600'
                                      }`}>
                                        {opt.label}
                                      </span>
                                      <span><MathText text={opt.text} /></span>
                                    </div>
                                    {isCorrect && (
                                      <span className="text-[10px] font-mono font-bold text-emerald-700">✓ Key</span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Prominent + Add More Questions Card at bottom of assigned list */}
                    {/* Prominent + Add More Questions Card at bottom of assigned list */}
                    <div className="p-4 bg-gradient-to-r from-blue-50/80 via-indigo-50/50 to-blue-50/80 border-2 border-dashed border-[#002FA7]/40 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-center space-x-3 text-left">
                        <div className="w-11 h-11 rounded-full bg-[#002FA7] text-white flex items-center justify-center shadow-xs flex-shrink-0">
                          <Plus className="w-6 h-6 stroke-[3]" />
                        </div>
                        <div>
                          <h4 className="font-extrabold text-gray-900 text-sm flex items-center space-x-2">
                            <span>+ Add More Questions to this Exam</span>
                          </h4>
                          <p className="text-[11px] text-gray-600 mt-0.5">
                            Create a new question with diagram/formula image, or browse questions from Question Bank.
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCreateQuestionInline(true)}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-lg font-bold text-xs flex items-center space-x-1 shadow-xs cursor-pointer transition whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[3]" />
                          <span>+ Create Question with Image</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setModalTab('bank')}
                          className="px-3.5 py-2 bg-[#002FA7] hover:bg-blue-800 active:scale-95 text-white rounded-lg font-bold text-xs flex items-center space-x-1 shadow-xs cursor-pointer transition whitespace-nowrap"
                        >
                          <ListPlus className="w-3.5 h-3.5" />
                          <span>Browse Question Bank</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )
              ) : (
                /* Tab 2: Question Bank Selector */
                <div className="space-y-3">
                  {/* Quick Action Bar for Adding Questions */}
                  <div className="p-3 bg-gradient-to-r from-blue-50 via-indigo-50/70 to-blue-50 border border-blue-200 rounded-lg flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                    <div>
                      <h4 className="font-extrabold text-xs text-gray-950 flex items-center space-x-1.5">
                        <span>Add Questions to Exam:</span>
                      </h4>
                      <p className="text-[11px] text-gray-600">
                        Create custom questions with diagrams or generate 5 IIT-JEE questions in 1-click.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreateQuestionInline(true)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-md flex items-center space-x-1 cursor-pointer shadow-xs transition"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[3]" />
                        <span>+ Create Question with Image</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleGenerateSampleQuestions}
                        className="px-3 py-1.5 bg-white border border-blue-300 hover:bg-blue-100 text-[#002FA7] font-bold text-xs rounded-md flex items-center space-x-1 cursor-pointer shadow-2xs transition"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                        <span>+ Generate 5 More IIT-JEE Questions</span>
                      </button>
                    </div>
                  </div>

                  {/* Search and Filters */}
                  <div className="bg-white p-3 rounded-lg border border-gray-200 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex-1 min-w-[200px] relative">
                        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
                        <input
                          type="text"
                          placeholder="Search questions by topic, code, or question text..."
                          value={bankSearch}
                          onChange={e => setBankSearch(e.target.value)}
                          className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-gray-300 rounded text-xs focus:outline-none focus:border-[#002FA7]"
                        />
                      </div>

                      <div className="flex items-center space-x-1.5">
                        <span className="text-gray-500 font-semibold text-[11px]">Subject:</span>
                        <select
                          value={bankSubject}
                          onChange={e => setBankSubject(e.target.value)}
                          className="px-2 py-1.5 bg-white border border-gray-300 rounded text-xs"
                        >
                          <option value="All">All Subjects</option>
                          <option value="Mathematics">Mathematics</option>
                          <option value="Physics">Physics</option>
                          <option value="Chemistry">Chemistry</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={handleToggleAllBankFiltered}
                        disabled={filteredBankQuestions.length === 0}
                        className={`px-3 py-1.5 rounded font-semibold text-[11px] cursor-pointer border transition disabled:opacity-50 ${
                          allBankFilteredSelected
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-100 hover:bg-slate-200 text-gray-800 border-gray-200'
                        }`}
                      >
                        {allBankFilteredSelected
                          ? `Deselect All (${filteredBankQuestions.length})`
                          : `Select All Filtered (${filteredBankQuestions.length})`}
                      </button>
                    </div>

                    {/* Class Filter Bar */}
                    <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-gray-600 mr-1">Filter Class:</span>
                      <button
                        type="button"
                        onClick={() => setBankClassFilter('All')}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                          bankClassFilter === 'All'
                            ? 'bg-[#002FA7] text-white shadow-2xs'
                            : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                        }`}
                      >
                        All Questions ({questions.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setBankClassFilter('11th')}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                          bankClassFilter === '11th'
                            ? 'bg-emerald-700 text-white shadow-2xs'
                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        Class 11th Math ({questions.filter(q => matchesQuestionCategoryFilter(q, '11th')).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setBankClassFilter('12th')}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                          bankClassFilter === '12th'
                            ? 'bg-purple-700 text-white shadow-2xs'
                            : 'bg-purple-50 text-purple-800 border border-purple-200 hover:bg-purple-100'
                        }`}
                      >
                        Class 12th Math ({questions.filter(q => matchesQuestionCategoryFilter(q, '12th')).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setBankClassFilter('CET')}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
                          bankClassFilter === 'CET'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        MHT-CET Math ({questions.filter(q => matchesQuestionCategoryFilter(q, 'CET')).length})
                      </button>
                    </div>

                    {/* Upload Date Filter Bar (for bulk-adding latest uploaded questions) */}
                    <div className="pt-2 border-t border-gray-100 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-gray-600 inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-[#002FA7]" />
                          <span>Upload Date:</span>
                        </span>
                        <select
                          value={bankDateFilter}
                          onChange={e => {
                            const val = e.target.value;
                            setBankDateFilter(val);
                            if (val !== 'custom') {
                              setBankDateFrom('');
                              setBankDateTo('');
                            }
                          }}
                          className="px-2.5 py-1 bg-white border border-gray-300 rounded text-xs font-medium text-gray-800 focus:outline-none focus:border-[#002FA7]"
                        >
                          <option value="all">All Dates ({questions.length})</option>
                          <option value="today">Today</option>
                          <option value="yesterday">Yesterday</option>
                          <option value="last7">Last 7 Days</option>
                          <option value="last30">Last 30 Days</option>
                          <option value="custom">Custom Date Range...</option>
                          {bankUploadDateSummary.length > 0 && (
                            <optgroup label="Exact Uploaded Dates">
                              {bankUploadDateSummary.map(item => (
                                <option key={item.dateKey} value={item.dateKey}>
                                  {item.label} ({item.count})
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>

                        {bankDateFilter === 'custom' && (
                          <>
                            <input
                              type="date"
                              value={bankDateFrom}
                              onChange={e => setBankDateFrom(e.target.value)}
                              className="px-2 py-1 border border-gray-300 rounded text-xs bg-white"
                              aria-label="From date"
                            />
                            <span className="text-gray-400 text-[11px]">to</span>
                            <input
                              type="date"
                              value={bankDateTo}
                              onChange={e => setBankDateTo(e.target.value)}
                              className="px-2 py-1 border border-gray-300 rounded text-xs bg-white"
                              aria-label="To date"
                            />
                          </>
                        )}

                        {bankDateFilter !== 'all' && (
                          <button
                            type="button"
                            onClick={() => {
                              setBankDateFilter('all');
                              setBankDateFrom('');
                              setBankDateTo('');
                            }}
                            className="text-[11px] font-semibold text-[#002FA7] hover:underline cursor-pointer"
                          >
                            Reset Date
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={handleToggleAllBankFiltered}
                          disabled={filteredBankQuestions.length === 0}
                          className={`sm:ml-auto px-3 py-1 rounded text-[11px] font-bold border whitespace-nowrap cursor-pointer transition disabled:opacity-50 ${
                            allBankFilteredSelected
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-blue-50 text-[#002FA7] border-[#002FA7]/30 hover:bg-blue-100'
                          }`}
                        >
                          {allBankFilteredSelected
                            ? `Unselect All (${filteredBankQuestions.length})`
                            : bankDateFilter !== 'all'
                            ? `Select All on Date (${filteredBankQuestions.length})`
                            : `Select All Filtered (${filteredBankQuestions.length})`}
                        </button>
                      </div>

                      {bankUploadDateSummary.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                          {bankUploadDateSummary.slice(0, 8).map(item => (
                            <button
                              key={item.dateKey}
                              type="button"
                              onClick={() => {
                                setBankDateFilter(item.dateKey);
                                setBankDateFrom('');
                                setBankDateTo('');
                              }}
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition touch-manipulation ${
                                bankDateFilter === item.dateKey
                                  ? 'bg-[#002FA7] text-white border-[#002FA7]'
                                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                              }`}
                            >
                              {item.label} <span className={bankDateFilter === item.dateKey ? 'text-blue-200' : 'text-gray-400'}>({item.count})</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Scrollable Question Checklist */}
                  <div className="space-y-2 max-h-[420px] overflow-y-auto overscroll-contain pr-1.5 border border-gray-200 rounded-lg p-2 bg-white">
                    {filteredBankQuestions.length === 0 ? (
                      <div className="p-8 text-center text-gray-400 font-mono bg-white rounded">
                        No questions found matching your search.
                      </div>
                    ) : (
                      paginatedBankQuestions.map(q => {
                        const isChecked = selectedQuestionIdsForModal.includes(q.id);
                        return (
                          <div
                            key={q.id}
                            onClick={() => handleToggleQuestionInModal(q.id)}
                            className={`p-3.5 rounded-lg border flex items-start space-x-3 cursor-pointer transition ${
                              isChecked
                                ? 'bg-blue-50/80 border-blue-300 text-gray-900 shadow-2xs'
                                : 'bg-white border-gray-200 text-gray-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}} // handled by parent div
                              className="mt-1 rounded text-[#002FA7] focus:ring-0 cursor-pointer"
                            />
                            <div className="flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-bold text-gray-900">
                                  [{q.code}]
                                </span>
                                <span className="font-semibold text-gray-800">
                                  {q.topic || 'General Practice'}
                                </span>
                                <span className="text-[10px] text-gray-500 font-mono">
                                  &bull; {q.subject || 'Mathematics'} &bull; +{q.marksPositive || 4} Marks
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] inline-flex items-center gap-0.5">
                                  <Calendar className="w-2.5 h-2.5 text-amber-600" />
                                  {formatDateKeyLabel(getQuestionDateKey(q))}
                                </span>
                              </div>
                              {getMeaningfulQuestionText(q) ? (
                                <div className="text-gray-800 text-xs font-medium">
                                  <MathText text={getMeaningfulQuestionText(q)} />
                                </div>
                              ) : (
                                <div>
                                  <span className="px-2 py-0.5 bg-blue-50 text-[#002FA7] border border-blue-200 rounded font-mono text-[10px] font-bold">
                                    IMAGE QUESTION
                                  </span>
                                </div>
                              )}

                              {getQuestionImageSrc(q) && (
                                <div className="pt-2 pb-1">
                                  <img
                                    src={getQuestionImageSrc(q)}
                                    alt={`Question ${q.code} original image`}
                                    className="max-h-48 max-w-full rounded border border-gray-300 bg-white object-contain p-1 shadow-2xs"
                                  />
                                </div>
                              )}

                              {q.formulaNote && (
                                <div className="text-[11px] font-mono text-blue-800 bg-blue-50/70 px-2 py-1 rounded border border-blue-200">
                                  💡 Formula: <MathText text={q.formulaNote} />
                                </div>
                              )}
                            </div>
                            {isChecked ? (
                              <div className="flex items-center space-x-1 shrink-0">
                                <span className="px-2.5 py-1 rounded text-[10px] font-bold bg-emerald-600 text-white shadow-2xs">
                                  In Exam ✓
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleQuestionInModal(q.id);
                                  }}
                                  className="px-2 py-1 text-red-600 hover:bg-red-50 rounded text-[10px] font-bold cursor-pointer transition"
                                >
                                  Remove
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleInstantAddAndSave(q);
                                }}
                                className="px-3 py-1.5 rounded text-[11px] font-bold flex items-center space-x-1 shrink-0 bg-[#002FA7] hover:bg-blue-800 text-white shadow-xs cursor-pointer active:scale-95 transition"
                                title="Add to exam paper and save immediately"
                              >
                                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                                <span>+ Add to Exam</span>
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  <QuestionPickerPagination
                    totalItems={filteredBankQuestions.length}
                    currentPage={safeBankPage}
                    pageSize={bankPageSize}
                    onPageChange={setBankPage}
                    onPageSizeChange={setBankPageSize}
                  />
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 bg-white border-t border-gray-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="text-xs text-gray-600">
                  Total: <strong className="font-mono text-sm text-[#002FA7]">{selectedQuestionIdsForModal.length} Questions</strong> will be saved to this exam paper.
                </div>
                {modalTab === 'assigned' && (
                  <button
                    type="button"
                    onClick={() => setModalTab('bank')}
                    className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#002FA7] rounded font-bold text-xs flex items-center space-x-1 cursor-pointer transition shadow-2xs"
                    title="Add more questions from question bank"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[3]" />
                    <span>+ Add More Questions</span>
                  </button>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setManagingQuestionsExam(null)}
                  className="px-4 py-2 border border-gray-300 rounded font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleSaveQuestionsToExam}
                  className="px-5 py-2 bg-[#002FA7] hover:bg-blue-800 active:scale-[0.99] text-white font-extrabold rounded cursor-pointer shadow-md flex items-center space-x-1.5 transition"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save & Apply to Exam</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <CustomExamModal
        isOpen={showCustomExamModal}
        onClose={() => setShowCustomExamModal(false)}
        initialTargetClass={
          selectedClassFolder ||
          (activeCustomFolder?.targetClass ? normalizeClassFolder(activeCustomFolder.targetClass) : undefined)
        }
        initialExamCategory={
          selectedStreamFolder
            ? STREAM_FOLDERS.find(s => s.key === selectedStreamFolder)?.defaultTag
            : activeCustomFolder?.category
            ? normalizeExamTag(activeCustomFolder.category)
            : undefined
        }
        initialFolderId={activeCustomFolder?.id}
        initialFolderName={activeCustomFolder?.name}
        onCreated={(createdExam, createdFolder, openQuestionsAfter) => {
          const cls = normalizeClassFolder(createdExam.targetClass, createdExam.title);
          const stream = normalizeStreamFolder(createdExam.examCategory, createdExam.title);
          setViewMode('folders');
          setSelectedClassFolder(cls);
          setSelectedStreamFolder(stream);
          if (createdFolder?.id) {
            setSelectedCustomFolderId(createdFolder.id);
          }
          if (openQuestionsAfter) {
            handleOpenManageQuestions(createdExam);
            setModalTab('bank');
          }
        }}
      />
    </div>
  );
};
