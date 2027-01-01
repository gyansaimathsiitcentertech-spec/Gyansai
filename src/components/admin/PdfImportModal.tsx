import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Upload,
  FileText,
  Loader2,
  KeyRound,
  Trash2,
  CheckCircle2,
  ZoomIn,
  AlertCircle,
  Sparkles,
  FileCheck2
} from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { Question } from '../../types';
import {
  extractQuestionsFromPdf,
  extractAnswerKeyFromFile,
  parseMixedAnswerKeys,
  type ExtractedPdfMetadata,
  type ExtractedPdfQuestion
} from '../../utils/pdfQuestionExtractor';
import { normalizeExamTag } from '../../utils/imageCompress';
import { getAutoFolderMeta } from '../../utils/examFolders';

interface PdfImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultTargetClass?: string;
  initialFile?: File | null;
}

const CREATE_NEW_EXAM_VALUE = '__create_new_exam__';

export const PdfImportModal: React.FC<PdfImportModalProps> = ({
  isOpen,
  onClose,
  defaultTargetClass = '11th',
  initialFile
}) => {
  const {
    exams,
    addFolder,
    addExam,
    addQuestionsBatch,
    attachQuestionsToExam,
    showToast
  } = usePortal();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const answerKeyInputRef = useRef<HTMLInputElement>(null);

  const [isExtracting, setIsExtracting] = useState(false);
  const [isReadingKey, setIsReadingKey] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [extractError, setExtractError] = useState<string | null>(null);

  const [metadata, setMetadata] = useState<ExtractedPdfMetadata | null>(null);
  const [items, setItems] = useState<ExtractedPdfQuestion[]>([]);

  // Optional separate Answer Key file state (supports PDF, scanned PDF, Image, TXT, CSV)
  const [pendingAnswerKeyMap, setPendingAnswerKeyMap] = useState<Map<number, string>>(
    () => new Map()
  );
  const [answerKeyFileName, setAnswerKeyFileName] = useState<string>('');
  const [answerKeyPreviewUrl, setAnswerKeyPreviewUrl] = useState<string>('');
  const [answerKeyProgressText, setAnswerKeyProgressText] = useState<string>('');
  const [answerKeyProgressPct, setAnswerKeyProgressPct] = useState<number>(0);
  const [answerKeyMatchCount, setAnswerKeyMatchCount] = useState<number>(0);
  const [showKeyPreviewZoom, setShowKeyPreviewZoom] = useState<boolean>(false);

  // Import target settings
  const [targetExamId, setTargetExamId] = useState<string>('');
  const [newExamTitle, setNewExamTitle] = useState<string>('');
  const [targetClass, setTargetClass] = useState<'11th' | '12th' | 'Repeater' | 'Foundation'>('11th');
  const [subject, setSubject] = useState('Mathematics');
  const [examTag, setExamTag] = useState('JEE Mains');
  const [positiveMarks, setPositiveMarks] = useState('4');
  const [negativeMarks, setNegativeMarks] = useState('-1');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [bulkAnswerInput, setBulkAnswerInput] = useState('');
  const [zoomedItem, setZoomedItem] = useState<ExtractedPdfQuestion | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const resetState = () => {
    setIsExtracting(false);
    setIsReadingKey(false);
    setProgressText('');
    setProgressPct(0);
    setExtractError(null);
    setMetadata(null);
    setItems([]);
    setPendingAnswerKeyMap(new Map());
    setAnswerKeyFileName('');
    setAnswerKeyPreviewUrl('');
    setAnswerKeyProgressText('');
    setAnswerKeyProgressPct(0);
    setAnswerKeyMatchCount(0);
    setShowKeyPreviewZoom(false);
    setBulkAnswerInput('');
    setZoomedItem(null);
    setTargetExamId('');
    setNewExamTitle('');
    setIsImporting(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    const validCls =
      defaultTargetClass === '12th' ||
      defaultTargetClass === 'Repeater' ||
      defaultTargetClass === 'Foundation'
        ? defaultTargetClass
        : '11th';
    setTargetClass(validCls);
  }, [isOpen, defaultTargetClass]);

  const applyAnswerKeyMapToItems = (
    sourceItems: ExtractedPdfQuestion[],
    keyMap: Map<number, string>
  ): { merged: ExtractedPdfQuestion[]; matched: number } => {
    let matched = 0;
    const merged = sourceItems.map(item => {
      const val = keyMap.get(item.questionNumber);
      if (val !== undefined && val.trim().length > 0) {
        matched++;
        return { ...item, correctAnswer: val.trim() };
      }
      return item;
    });
    return { merged, matched };
  };

  const handleProcessAnswerKeyFile = async (file: File) => {
    if (!file) return;
    const isValid =
      /\.(pdf|png|jpe?g|webp|gif|bmp|txt|csv)$/i.test(file.name) ||
      file.type === 'application/pdf' ||
      file.type.startsWith('image/') ||
      file.type.startsWith('text/');
    if (!isValid) {
      showToast('Please choose an Image (PNG/JPG/WebP), PDF, TXT, or CSV Answer Key file.', 'error');
      return;
    }

    setIsReadingKey(true);
    setAnswerKeyProgressPct(5);
    setAnswerKeyProgressText(`Opening "${file.name}"...`);
    try {
      const { answers, count, fileName, previewUrl, usedOcr } = await extractAnswerKeyFromFile(
        file,
        (status, pct) => {
          setAnswerKeyProgressText(status);
          setAnswerKeyProgressPct(pct);
        }
      );

      if (previewUrl) {
        setAnswerKeyPreviewUrl(previewUrl);
      } else {
        setAnswerKeyPreviewUrl('');
      }

      if (count === 0) {
        showToast(
          `No answers detected in "${fileName}". Try a clearer photo/scan or paste keys like "1.B 2.D 3.A".`,
          'error'
        );
        return;
      }

      setPendingAnswerKeyMap(answers);
      setAnswerKeyFileName(fileName);

      if (items.length > 0) {
        const { merged, matched } = applyAnswerKeyMapToItems(items, answers);
        setItems(merged);
        setAnswerKeyMatchCount(matched);
        showToast(
          `Synced ${matched}/${items.length} answers from "${fileName}"${usedOcr ? ' (image scanned)' : ''}!`
        );
      } else {
        setAnswerKeyMatchCount(count);
        showToast(
          `Answer key ready (${count} answers from "${fileName}"). Now upload the Question Paper PDF to merge!`
        );
      }
    } catch (err) {
      console.error('Answer key extraction error:', err);
      showToast(
        err instanceof Error
          ? `Could not read answer key: ${err.message}`
          : 'Could not read answer key file.',
        'error'
      );
    } finally {
      setIsReadingKey(false);
      setAnswerKeyProgressText('');
      setAnswerKeyProgressPct(0);
    }
  };

  const handleClearAnswerKey = () => {
    setPendingAnswerKeyMap(new Map());
    setAnswerKeyFileName('');
    setAnswerKeyPreviewUrl('');
    setAnswerKeyMatchCount(0);
    setShowKeyPreviewZoom(false);
  };

  const handleProcessPdfFile = async (file: File) => {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setExtractError('Please choose a valid .pdf question paper file.');
      return;
    }

    setExtractError(null);
    setIsExtracting(true);
    setProgressPct(5);
    setProgressText(`Opening "${file.name}"...`);

    try {
      const result = await extractQuestionsFromPdf(file, (page, total, found) => {
        const pct = Math.min(98, Math.round((page / Math.max(1, total)) * 95));
        setProgressPct(pct);
        setProgressText(
          `Scanning page ${page} of ${total}... (${found} question${found === 1 ? '' : 's'} extracted)`
        );
      });

      if (result.questions.length === 0) {
        setExtractError(
          'No separate question cards were detected in this PDF. Try a clearer PDF or upload question images via Bulk Images.'
        );
        setIsExtracting(false);
        return;
      }

      let finalQuestions = result.questions;
      let mergedCount = 0;
      if (pendingAnswerKeyMap.size > 0) {
        const mergedRes = applyAnswerKeyMapToItems(result.questions, pendingAnswerKeyMap);
        finalQuestions = mergedRes.merged;
        mergedCount = mergedRes.matched;
        setAnswerKeyMatchCount(mergedCount);
      }

      setMetadata(result.metadata);
      setItems(finalQuestions);
      setNewExamTitle(result.metadata.title);
      setExamTag(result.metadata.examCategory || 'JEE Mains');
      setPositiveMarks(String(result.metadata.positiveMarks || 4));
      setNegativeMarks(String(result.metadata.negativeMarks ?? -1));
      setDurationMinutes(String(result.metadata.durationMinutes || 60));
      setTargetExamId(CREATE_NEW_EXAM_VALUE);
      setProgressPct(100);
      const totalAnsSet = finalQuestions.filter(q => q.correctAnswer.trim().length > 0).length;
      showToast(
        `Extracted ${finalQuestions.length} question${finalQuestions.length === 1 ? '' : 's'} from "${file.name}"${
          mergedCount > 0
            ? ` & synced ${mergedCount}/${finalQuestions.length} answers from Answer Key!`
            : totalAnsSet > 0
            ? ` (${totalAnsSet} answer keys auto-filled!)`
            : '!'
        }`
      );
    } catch (err) {
      console.error('PDF extraction error:', err);
      setExtractError(
        err instanceof Error
          ? `Could not read PDF: ${err.message}`
          : 'Could not read PDF file. Make sure it is not password-protected.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  useEffect(() => {
    if (isOpen && initialFile) {
      resetState();
      handleProcessPdfFile(initialFile);
    } else if (!isOpen) {
      resetState();
    }
  }, [isOpen, initialFile]);

  if (!isOpen) return null;

  const mcqCount = items.filter(it => it.type === 'single_choice').length;
  const numericalCount = items.filter(it => it.type === 'numerical').length;
  const answeredCount = items.filter(it => it.correctAnswer.trim().length > 0).length;

  const handleApplyBulkKeys = () => {
    const parsed = parseMixedAnswerKeys(bulkAnswerInput, items);
    if (parsed.size === 0) {
      showToast(
        'Paste keys like "1.B 2.D 3.A ... 21.1120" or "B, D, A, ..., 1120"',
        'error'
      );
      return;
    }
    let updated = 0;
    setItems(prev =>
      prev.map(item => {
        const val = parsed.get(item.questionNumber);
        if (val !== undefined) {
          updated++;
          return { ...item, correctAnswer: val };
        }
        return item;
      })
    );
    showToast(`Applied ${updated} answer key${updated === 1 ? '' : 's'}!`);
  };

  const handleUpdateItem = (id: string, patch: Partial<ExtractedPdfQuestion>) => {
    setItems(prev => prev.map(it => (it.id === id ? { ...it, ...patch } : it)));
  };

  const handleRemoveItem = (id: string) => {
    setItems(prev => prev.filter(it => it.id !== id));
  };

  const handleImportAll = () => {
    if (items.length === 0) {
      showToast('No questions to import.', 'error');
      return;
    }
    setIsImporting(true);
    try {
      const pos = Math.max(0.25, Number(positiveMarks) || 4);
      const rawNeg = Number(negativeMarks);
      const neg = !Number.isFinite(rawNeg) || rawNeg === 0 ? 0 : -Math.abs(rawNeg);
      const dur = Math.max(1, Number(durationMinutes) || 60);
      const cleanTag = normalizeExamTag(examTag);
      const cleanNewTitle = (newExamTitle.trim() || metadata?.title || 'Imported PDF Exam').trim();

      let finalExamId: string | undefined;
      let finalFolderId: string | undefined;
      let finalFolderName: string | undefined;

      if (targetExamId === CREATE_NEW_EXAM_VALUE) {
        const autoMeta = getAutoFolderMeta({
          targetClass,
          examCategory: cleanTag,
          title: cleanNewTitle
        });
        const newFolder = addFolder({
          name: cleanNewTitle,
          description: `${cleanTag} · Imported from ${metadata?.fileName || 'PDF'}`,
          category: cleanTag,
          targetClass,
          color: targetClass === '12th' ? 'indigo' : 'blue'
        });
        const codePrefix = cleanTag === 'MHT-CET' ? 'CET' : cleanTag === 'NEET' ? 'NEET' : 'JEE';
        const code = `GYAN-${codePrefix}-${Math.floor(1000 + Math.random() * 9000)}`;
        const createdExam = addExam({
          title: cleanNewTitle,
          code,
          folderId: newFolder.id || autoMeta.folderId,
          folderName: newFolder.name,
          batchIds: [],
          durationMinutes: dur,
          totalMarks: Math.round(items.length * pos * 100) / 100,
          positiveMarks: pos,
          negativeMarks: neg,
          sections: [
            {
              id: 'sec-' + Date.now(),
              name: `${subject} Section`,
              subject,
              questionIds: [],
              instructions: `+${pos} for correct answer, ${neg} for incorrect response.`
            }
          ],
          questions: [],
          startTime: new Date().toISOString().slice(0, 16),
          endTime: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
          status: 'Live',
          isPublic: true,
          publicAccessUrl: `/?cbt=${encodeURIComponent(code)}`,
          instructions: [
            `Total Questions: ${items.length} | Total Marks: ${Math.round(items.length * pos)} | Duration: ${dur} minutes.`,
            `Marking Scheme: +${pos} for correct answer, ${neg} for incorrect response.`,
            'No marks deducted for unattempted questions.'
          ],
          passPercentage: 35,
          targetClass,
          examCategory: cleanTag
        });
        finalExamId = createdExam.id;
        finalFolderId = newFolder.id;
        finalFolderName = newFolder.name;
      } else if (targetExamId) {
        const existing = exams.find(ex => ex.id === targetExamId);
        if (existing) {
          finalExamId = existing.id;
          finalFolderId = existing.folderId;
          finalFolderName = existing.folderName;
        }
      }

      const codeSlug = (cleanNewTitle || 'PDF')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 5) || 'PDF';

      const createdQuestions: Question[] = addQuestionsBatch(
        items.map(it => {
          const isNum = it.type === 'numerical';
          const numStr = String(it.questionNumber).padStart(2, '0');
          const cleanAnswer = it.correctAnswer.trim();
          return {
            examId: finalExamId,
            code: `${codeSlug}-Q${numStr}-${Math.floor(100 + Math.random() * 900)}`,
            subject,
            chapter: cleanNewTitle,
            topic: it.topic || `Question ${numStr}`,
            type: isNum ? 'numerical' : 'single_choice',
            questionType: 'image' as const,
            difficulty: 'Moderate' as const,
            targetClass,
            folderId: finalFolderId,
            folderName: finalFolderName,
            tag: cleanTag,
            year: `[${new Date().getFullYear()}]`,
            questionText: '',
            questionImageUrl: it.imageUrl,
            imageUrl: it.imageUrl,
            options: isNum
              ? []
              : [
                  { id: 'opt-1', label: 'A', text: 'Option A' },
                  { id: 'opt-2', label: 'B', text: 'Option B' },
                  { id: 'opt-3', label: 'C', text: 'Option C' },
                  { id: 'opt-4', label: 'D', text: 'Option D' }
                ],
            correctAnswer: cleanAnswer,
            marks: pos,
            negativeMarks: neg,
            marksPositive: pos,
            marksNegative: neg,
            explanation: cleanAnswer
              ? `Official answer key: ${isNum ? cleanAnswer : `Option ${cleanAnswer}`}.`
              : 'Answer key pending — update anytime from Question Bank.'
          };
        })
      );

      if (finalExamId && createdQuestions.length > 0) {
        attachQuestionsToExam(createdQuestions, finalExamId);
      }

      const pendingCount = items.length - answeredCount;
      showToast(
        finalExamId
          ? `Imported all ${createdQuestions.length} questions into "${finalFolderName || cleanNewTitle}"${pendingCount > 0 ? ` (${pendingCount} answer${pendingCount === 1 ? '' : 's'} left to set later)` : ''}!`
          : `Imported all ${createdQuestions.length} questions into Question Bank${pendingCount > 0 ? ` (${pendingCount} answer${pendingCount === 1 ? '' : 's'} pending)` : ''}!`
      );
      onClose();
    } catch (err) {
      console.error('Import failed:', err);
      showToast('Failed to import questions from PDF.', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[93dvh] flex flex-col overflow-hidden font-sans text-xs"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#002FA7] text-white flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Import Questions from PDF
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Auto-extracts every MCQ &amp; Integer question card with exact math symbols — set answers now or later
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition touch-manipulation"
            aria-label="Close PDF importer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleProcessPdfFile(f);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
          />
          <input
            ref={answerKeyInputRef}
            type="file"
            accept="image/*,.pdf,application/pdf,.txt,.csv,text/plain,text/csv"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleProcessAnswerKeyFile(f);
              if (answerKeyInputRef.current) answerKeyInputRef.current.value = '';
            }}
          />

          {/* Extracting Progress */}
          {isExtracting && (
            <div className="py-12 px-6 text-center space-y-3 border border-slate-200 rounded-xl bg-slate-50">
              <Loader2 className="w-8 h-8 text-[#002FA7] animate-spin mx-auto" />
              <div className="text-sm font-bold text-slate-900">{progressText}</div>
              <div className="max-w-sm mx-auto h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#002FA7] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Processing directly in your browser — preserving all fractions, summations &amp; subscripts.
              </p>
            </div>
          )}

          {/* Error Banner */}
          {extractError && !isExtracting && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-red-800">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">{extractError}</div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[#002FA7] font-semibold underline cursor-pointer"
                >
                  Choose another PDF
                </button>
              </div>
            </div>
          )}

          {/* Two-Slot Drop Zone: Question Paper (required) + Answer Key (optional) */}
          {!isExtracting && items.length === 0 && (
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5">
              {/* Slot 1: Question Paper PDF */}
              <div
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleProcessPdfFile(f);
                }}
                onClick={() => fileInputRef.current?.click()}
                className="md:col-span-3 py-10 px-6 border-2 border-dashed border-blue-300 hover:border-[#002FA7] bg-blue-50/40 rounded-xl text-center cursor-pointer transition space-y-2 flex flex-col items-center justify-center"
              >
                <Upload className="w-8 h-8 text-[#002FA7]" />
                <div className="text-sm font-bold text-slate-900">
                  1. Question Paper PDF <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#002FA7] text-white ml-1">Required</span>
                </div>
                <p className="text-xs text-slate-500 max-w-sm">
                  Drop your PDF here or click to browse. Supports boxed cards, ExamBro borderless papers, multi-page MCQs, diagrams &amp; Integer sections.
                </p>
                {answerKeyFileName && (
                  <div className="mt-1 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
                    Will auto-merge with {pendingAnswerKeyMap.size} answer keys from &quot;{answerKeyFileName}&quot;
                  </div>
                )}
              </div>

              {/* Slot 2: Optional Answer Key File */}
              <div
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleProcessAnswerKeyFile(f);
                }}
                onClick={() => answerKeyInputRef.current?.click()}
                className={`md:col-span-2 py-8 px-5 border-2 border-dashed rounded-xl text-center cursor-pointer transition space-y-2 flex flex-col items-center justify-center ${
                  answerKeyFileName
                    ? 'border-emerald-400 bg-emerald-50/60 hover:border-emerald-600'
                    : 'border-slate-300 hover:border-emerald-500 bg-slate-50/70'
                }`}
              >
                {isReadingKey ? (
                  <div className="space-y-2 w-full max-w-[230px]">
                    <Loader2 className="w-7 h-7 text-emerald-600 animate-spin mx-auto" />
                    <div className="text-[11px] font-bold text-emerald-800">
                      {answerKeyProgressText || 'Reading answer key...'}
                    </div>
                    <div className="h-1.5 w-full bg-emerald-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-300"
                        style={{ width: `${Math.max(8, answerKeyProgressPct)}%` }}
                      />
                    </div>
                  </div>
                ) : answerKeyFileName ? (
                  <div className="space-y-1.5 flex flex-col items-center">
                    {answerKeyPreviewUrl ? (
                      <img
                        src={answerKeyPreviewUrl}
                        alt="Answer key preview"
                        onClick={e => {
                          e.stopPropagation();
                          setShowKeyPreviewZoom(true);
                        }}
                        className="w-24 h-16 object-cover rounded-lg border border-emerald-300 shadow-sm cursor-zoom-in"
                      />
                    ) : (
                      <FileCheck2 className="w-7 h-7 text-emerald-600" />
                    )}
                    <div className="text-sm font-bold text-slate-900">
                      2. Answer Key{' '}
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white ml-1">
                        Ready
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-emerald-800 break-all">
                      {answerKeyFileName}
                    </div>
                    <div className="inline-block px-2 py-0.5 rounded bg-emerald-600 text-white font-mono text-[10px] font-bold">
                      {pendingAnswerKeyMap.size} Answers Ready
                    </div>
                    <div className="flex items-center gap-3">
                      {answerKeyPreviewUrl && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setShowKeyPreviewZoom(true);
                          }}
                          className="text-[11px] text-[#002FA7] font-semibold hover:underline cursor-pointer"
                        >
                          View Image
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleClearAnswerKey();
                        }}
                        className="text-[11px] text-red-600 font-semibold hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <KeyRound className="w-7 h-7 text-slate-500" />
                    <div className="text-sm font-bold text-slate-900">
                      2. Answer Key{' '}
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 ml-1">
                        Optional
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 max-w-[235px]">
                      Upload an <strong>Image (JPG, PNG, WebP) or PDF</strong> answer key (also supports TXT/CSV) to auto-sync answers — or skip and set later.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Review & Answer Key Editor */}
          {!isExtracting && items.length > 0 && (
            <>
              {/* Detected Metadata Summary */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#002FA7] shrink-0" />
                  <span className="font-bold text-slate-900">{metadata?.title}</span>
                  <span className="px-2 py-0.5 rounded bg-[#002FA7] text-white font-mono text-[10px] font-bold">
                    {items.length} Questions Extracted
                  </span>
                  {mcqCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[10px] font-bold">
                      {mcqCount} MCQ
                    </span>
                  )}
                  {numericalCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-bold">
                      {numericalCount} Integer
                    </span>
                  )}
                  <span className="text-[11px] font-mono text-slate-500">
                    {metadata?.pageCount} pages · {durationMinutes}m · +{positiveMarks}/{negativeMarks}
                  </span>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold ${
                    answeredCount === items.length
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-100 text-amber-900 border border-amber-300'
                  }`}
                >
                  Answers Set: {answeredCount} / {items.length}
                </span>
              </div>

              {/* Target Destination Settings */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-[11px] font-bold text-slate-700">
                    Save To Exam / Folder
                  </label>
                  <select
                    value={targetExamId}
                    onChange={e => setTargetExamId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs font-medium text-slate-900 focus:outline-none focus:border-[#002FA7]"
                  >
                    <option value={CREATE_NEW_EXAM_VALUE}>
                      + Auto-Create New Exam Folder (&quot;{newExamTitle || metadata?.title}&quot;)
                    </option>
                    <option value="">Question Bank Only (Assign Later)</option>
                    {exams.map(ex => (
                      <option key={ex.id} value={ex.id}>
                        Existing: {ex.title} ({ex.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-700">Target Class</label>
                  <select
                    value={targetClass}
                    onChange={e => setTargetClass(e.target.value as any)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs"
                  >
                    <option value="11th">Class 11th</option>
                    <option value="12th">Class 12th</option>
                    <option value="Repeater">Repeater / Dropper</option>
                    <option value="Foundation">Foundation</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-slate-700">Exam Tag</label>
                  <select
                    value={examTag}
                    onChange={e => setExamTag(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-base sm:text-xs"
                  >
                    <option value="JEE Mains">JEE Mains</option>
                    <option value="JEE Advanced">JEE Advanced</option>
                    <option value="MHT-CET">MHT-CET</option>
                    <option value="NEET">NEET</option>
                    <option value="Custom">Custom</option>
                  </select>
                </div>

                {targetExamId === CREATE_NEW_EXAM_VALUE && (
                  <div className="sm:col-span-2 space-y-1">
                    <label className="block text-[11px] font-bold text-slate-700">
                      New Exam Title
                    </label>
                    <input
                      type="text"
                      value={newExamTitle}
                      onChange={e => setNewExamTitle(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-xs font-medium"
                    />
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-600">Marks (+)</label>
                    <input
                      type="number"
                      step="any"
                      value={positiveMarks}
                      onChange={e => setPositiveMarks(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono text-base sm:text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-600">Neg (-)</label>
                    <input
                      type="number"
                      step="any"
                      value={negativeMarks}
                      onChange={e => setNegativeMarks(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono text-base sm:text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-600">Mins</label>
                    <input
                      type="number"
                      value={durationMinutes}
                      onChange={e => setDurationMinutes(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono text-base sm:text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Answer Key File Merge + Bulk Paste Bar */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-[#002FA7] shrink-0" />
                    <span className="text-[11px] font-bold text-slate-800">
                      Sync Answer Key (Optional):
                    </span>
                    {answerKeyFileName ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-semibold">
                        {answerKeyPreviewUrl ? (
                          <img
                            src={answerKeyPreviewUrl}
                            alt="Key"
                            onClick={() => setShowKeyPreviewZoom(true)}
                            className="w-5 h-5 object-cover rounded border border-emerald-300 cursor-zoom-in shrink-0"
                            title="Click to view answer key image"
                          />
                        ) : (
                          <FileCheck2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        )}
                        <span className="truncate max-w-[180px]">{answerKeyFileName}</span>
                        <span className="font-mono text-[10px] font-bold text-emerald-700">
                          ({answerKeyMatchCount}/{items.length} synced)
                        </span>
                        {answerKeyPreviewUrl && (
                          <button
                            type="button"
                            onClick={() => setShowKeyPreviewZoom(true)}
                            className="text-[#002FA7] hover:underline text-[10px] font-bold cursor-pointer"
                          >
                            View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleClearAnswerKey}
                          className="ml-0.5 text-emerald-700 hover:text-red-600 cursor-pointer"
                          title="Clear attached answer key"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        Upload an Answer Key Image / PDF or paste keys below
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isReadingKey}
                    onClick={() => answerKeyInputRef.current?.click()}
                    className="px-3 py-1.5 bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold rounded-lg text-[11px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition touch-manipulation"
                  >
                    {isReadingKey ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isReadingKey
                        ? answerKeyProgressText || 'Reading...'
                        : answerKeyFileName
                        ? 'Replace Answer Key'
                        : 'Upload Answer Key Image / PDF'}
                    </span>
                  </button>
                </div>

                {isReadingKey && (
                  <div className="h-1.5 w-full bg-blue-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${Math.max(8, answerKeyProgressPct)}%` }}
                    />
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="text"
                    value={bulkAnswerInput}
                    onChange={e => setBulkAnswerInput(e.target.value)}
                    placeholder="Or paste keys: e.g. 1.B 2.D 3.A ... 21.1120 22.701  (or leave blank & set later)"
                    className="flex-1 min-w-0 px-3 py-2 border border-blue-200 rounded-lg bg-white text-base sm:text-xs font-mono focus:outline-none focus:border-[#002FA7]"
                  />
                  <button
                    type="button"
                    onClick={handleApplyBulkKeys}
                    className="px-4 py-2 bg-[#002FA7] hover:bg-blue-800 text-white font-bold rounded-lg text-xs cursor-pointer shrink-0 transition touch-manipulation"
                  >
                    Apply Keys
                  </button>
                </div>
              </div>

              {/* Extracted Question Cards List */}
              <div className="space-y-3">
                {items.map(item => {
                  const isNum = item.type === 'numerical';
                  const hasAnswer = item.correctAnswer.trim().length > 0;
                  return (
                    <div
                      key={item.id}
                      className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5 hover:border-slate-300 transition"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                          <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-[11px] font-bold shrink-0">
                            Q{String(item.questionNumber).padStart(2, '0')}
                          </span>
                          <input
                            type="text"
                            value={item.topic}
                            onChange={e => handleUpdateItem(item.id, { topic: e.target.value })}
                            placeholder="Topic name"
                            className="flex-1 min-w-[140px] max-w-xs px-2.5 py-1 border border-slate-200 rounded-md text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#002FA7]"
                          />
                          <span className="text-[10px] font-mono text-slate-400">
                            Page {item.pageNumber}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateItem(item.id, {
                                  type: 'single_choice',
                                  correctAnswer: /^[A-D]$/.test(item.correctAnswer) ? item.correctAnswer : ''
                                })
                              }
                              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                                !isNum ? 'bg-[#002FA7] text-white' : 'text-slate-600'
                              }`}
                            >
                              MCQ
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateItem(item.id, {
                                  type: 'numerical',
                                  correctAnswer: /^-?\d/.test(item.correctAnswer) ? item.correctAnswer : ''
                                })
                              }
                              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                                isNum ? 'bg-indigo-600 text-white' : 'text-slate-600'
                              }`}
                            >
                              Integer
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setZoomedItem(item)}
                            className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 cursor-pointer"
                            title="Zoom question preview"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.id)}
                            className="p-1.5 rounded-md border border-red-200 text-red-500 hover:bg-red-50 cursor-pointer"
                            title="Remove this question"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Cropped original PDF question card */}
                      <div
                        onClick={() => setZoomedItem(item)}
                        className="rounded-lg border border-slate-200 bg-white overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={item.imageUrl}
                          alt={`Question ${item.questionNumber}`}
                          className="w-full h-auto max-h-48 object-contain block mx-auto"
                        />
                      </div>

                      {/* Answer setter row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-slate-600 mr-1">
                            Correct Answer:
                          </span>
                          {!isNum ? (
                            <>
                              {(['A', 'B', 'C', 'D'] as const).map(opt => {
                                const selected = item.correctAnswer === opt;
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateItem(item.id, {
                                        correctAnswer: selected ? '' : opt
                                      })
                                    }
                                    className={`w-8 h-7 rounded-md font-mono font-bold text-xs border cursor-pointer transition touch-manipulation ${
                                      selected
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                );
                              })}
                            </>
                          ) : (
                            <input
                              type="text"
                              inputMode="decimal"
                              value={item.correctAnswer}
                              onChange={e =>
                                handleUpdateItem(item.id, { correctAnswer: e.target.value })
                              }
                              placeholder="Enter integer / value (e.g. 1120)"
                              className="w-48 px-2.5 py-1 border border-slate-300 rounded-md font-mono font-bold text-base sm:text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
                            />
                          )}
                        </div>

                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                            hasAnswer
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {hasAnswer ? `Set: ${item.correctAnswer}` : 'Set later'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/90 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2 shrink-0">
          <div>
            {items.length > 0 && !isExtracting && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2 text-xs font-semibold text-[#002FA7] hover:underline cursor-pointer"
              >
                Upload Different PDF
              </button>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg cursor-pointer transition touch-manipulation"
            >
              Cancel
            </button>

            <button
              type="button"
              disabled={items.length === 0 || isExtracting || isImporting}
              onClick={handleImportAll}
              className="w-full sm:w-auto px-5 py-2 bg-[#002FA7] hover:bg-blue-800 disabled:opacity-50 text-white font-bold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition touch-manipulation"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isImporting
                  ? 'Importing...'
                  : `Import All (${items.length} Question${items.length === 1 ? '' : 's'})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Zoom Modal */}
      {zoomedItem && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomedItem(null)}
        >
          <div
            className="bg-white rounded-xl max-w-4xl w-full p-3 space-y-2 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="font-bold text-sm text-slate-900">
                Q{String(zoomedItem.questionNumber).padStart(2, '0')} · {zoomedItem.topic}
              </span>
              <button
                type="button"
                onClick={() => setZoomedItem(null)}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={zoomedItem.imageUrl}
              alt={`Question ${zoomedItem.questionNumber} enlarged`}
              className="w-full h-auto max-h-[80vh] object-contain rounded border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* Answer Key Image Zoom Modal */}
      {showKeyPreviewZoom && answerKeyPreviewUrl && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setShowKeyPreviewZoom(false)}
        >
          <div
            className="bg-white rounded-xl max-w-4xl w-full p-3 space-y-2 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="font-bold text-sm text-slate-900">
                Answer Key Preview · {answerKeyFileName}
              </span>
              <button
                type="button"
                onClick={() => setShowKeyPreviewZoom(false)}
                className="p-1 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={answerKeyPreviewUrl}
              alt="Answer key enlarged preview"
              className="w-full h-auto max-h-[80vh] object-contain rounded border border-slate-200"
            />
          </div>
        </div>
      )}
    </div>
  );
};
