import React, { useState, useRef } from 'react';
import { usePortal } from '../../context/PortalContext';
import { FolderPlus, X, FileText, Users, Calendar, Save, Check, Upload, Trash2, Loader2, KeyRound } from 'lucide-react';
import {
  getQuestionImageSrc,
  getMeaningfulQuestionText,
  resolveQuestionType,
  processQuestionImagesBatch,
  parseBulkAnswerKeys,
  normalizeExamTag
} from '../../utils/imageCompress';

interface FolderBulkImageDraft {
  id: string;
  fileName: string;
  imageUrl: string;
  imagePath?: string;
  correctAnswer: 'A' | 'B' | 'C' | 'D';
  topic: string;
}

export const CreateFolderModal: React.FC = () => {
  const {
    createFolderModalOpen,
    setCreateFolderModalOpen,
    setCreateQuestionModalOpen,
    setActiveTargetExamIdForQuestion,
    setActiveTargetFolderIdForQuestion,
    questions,
    addFolder,
    addExam,
    addQuestionsBatch,
    showToast
  } = usePortal();

  const [activeTab, setActiveTab] = useState<'info' | 'questions' | 'students'>('info');
  const [folderName, setFolderName] = useState('');
  const [examName, setExamName] = useState('');
  const [classSection, setClassSection] = useState('11th Standard');
  const [selectedTag, setSelectedTag] = useState('JEE Mains (+4/-1)');
  const [duration, setDuration] = useState('60');
  const [passingMarks, setPassingMarks] = useState('0');
  const [allowedTabSwitches, setAllowedTabSwitches] = useState('3');
  const [publish, setPublish] = useState(true);
  const [webcam, setWebcam] = useState(true);
  const [randomize, setRandomize] = useState(false);
  const [instructions, setInstructions] = useState('Read each question carefully. Marks: +4 correct, -1 wrong.');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [selectedBankQIds, setSelectedBankQIds] = useState<string[]>([]);
  const [bulkDraftImages, setBulkDraftImages] = useState<FolderBulkImageDraft[]>([]);
  const [bulkAnswerKeyInput, setBulkAnswerKeyInput] = useState('');
  const [isProcessingBulk, setIsProcessingBulk] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const bulkFileInputRef = useRef<HTMLInputElement>(null);

  if (!createFolderModalOpen) return null;

  const normalizedClass = classSection.includes('12')
    ? '12th'
    : classSection.includes('Repeater')
    ? 'Repeater'
    : classSection.includes('Foundation')
    ? 'Foundation'
    : '11th';

  const handleToggleBankQ = (id: string) => {
    setSelectedBankQIds(prev =>
      prev.includes(id) ? prev.filter(qId => qId !== id) : [...prev, id]
    );
  };

  const handleSelectTag = (tag: string) => {
    setSelectedTag(tag);
    const pos = tag.includes('+2') ? 2 : 4;
    const neg = tag.includes('-0') ? 0 : -1;
    setInstructions(prev => {
      if (!prev.trim() || prev.startsWith('Read each question carefully. Marks:')) {
        return `Read each question carefully. Marks: +${pos} correct, ${neg} wrong.`;
      }
      return prev;
    });
  };

  const handleBulkFilesSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setIsProcessingBulk(true);
    setBulkProgress({ done: 0, total: files.length });
    try {
      const processed = await processQuestionImagesBatch(files, {}, (done, total) => {
        setBulkProgress({ done, total });
      });
      if (processed.length === 0) {
        showToast('Please select valid image files (PNG, JPG, WebP).', 'error');
        return;
      }
      const nextDrafts: FolderBulkImageDraft[] = processed.map(({ file, processed: img }, idx) => ({
        id: `fbulk-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        fileName: file.name,
        imageUrl: img.questionImageUrl,
        imagePath: img.questionImagePath || img.serverImageUrl,
        correctAnswer: 'A',
        topic: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || `Question ${idx + 1}`
      }));
      setBulkDraftImages(prev => [...prev, ...nextDrafts]);
      showToast(`Prepared ${nextDrafts.length} image question(s) in order!`);
    } catch (err) {
      console.error('Folder bulk upload failed:', err);
      showToast('Some images could not be processed.', 'error');
    } finally {
      setIsProcessingBulk(false);
      setBulkProgress(null);
      if (bulkFileInputRef.current) bulkFileInputRef.current.value = '';
    }
  };

  const handleApplyBulkAnswerKeys = () => {
    const parsed = parseBulkAnswerKeys(bulkAnswerKeyInput, bulkDraftImages.length);
    if (parsed.length === 0) {
      showToast('Paste keys like A,B,C,D or 1.A 2.B 3.C', 'error');
      return;
    }
    setBulkDraftImages(prev =>
      prev.map((item, idx) =>
        parsed[idx] ? { ...item, correctAnswer: parsed[idx] as 'A' | 'B' | 'C' | 'D' } : item
      )
    );
    showToast(`Applied ${parsed.length} answer key(s) in sequence!`);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveFolderName = folderName.trim() || `Class ${normalizedClass} Maths Paper`;
    const effectiveExamName = examName.trim() || `${effectiveFolderName} — ${normalizedClass}`;
    const examCategory = normalizeExamTag(selectedTag);

    const createdFolder = addFolder({
      name: effectiveFolderName,
      description: instructions,
      category: examCategory,
      targetClass: normalizedClass
    });

    const posMarks = selectedTag.includes('+2') ? 2 : 4;
    const negMarks = selectedTag.includes('-0') ? 0 : -1;
    const preselectedQuestions = questions
      .filter(q => selectedBankQIds.includes(q.id))
      .map(q => {
        const imgSrc = getQuestionImageSrc(q);
        const qType = resolveQuestionType(q);
        return {
          ...q,
          questionType: qType,
          questionImageUrl: imgSrc,
          imageUrl: imgSrc,
          questionText: getMeaningfulQuestionText(q),
          chapter: q.chapter || q.topic,
          marks: q.marks ?? q.marksPositive ?? posMarks,
          negativeMarks: q.negativeMarks ?? q.marksNegative ?? negMarks
        };
      });

    // Batch-create any bulk-uploaded images in a single fast operation
    const createdBulkQuestions = bulkDraftImages.length > 0
      ? addQuestionsBatch(
          bulkDraftImages.map((item, idx) => ({
            code: `IMG-Q${idx + 1}-${Math.floor(100 + Math.random() * 900)}`,
            subject: 'Mathematics',
            chapter: effectiveFolderName,
            topic: item.topic || effectiveFolderName,
            type: 'single_choice' as const,
            questionType: 'image' as const,
            difficulty: 'Moderate' as const,
            targetClass: normalizedClass as any,
            folderId: createdFolder.id,
            folderName: effectiveFolderName,
            tag: examCategory,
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
        )
      : [];

    const combinedQuestions = [...preselectedQuestions, ...createdBulkQuestions];

    const createdExam = addExam({
      title: effectiveExamName,
      code: `GYAN-${Math.floor(1000 + Math.random() * 9000)}`,
      folderId: createdFolder.id,
      folderName: effectiveFolderName,
      durationMinutes: parseInt(duration) || 60,
      totalMarks: combinedQuestions.length * posMarks || 100,
      positiveMarks: posMarks,
      negativeMarks: negMarks,
      passPercentage: parseInt(passingMarks) || 0,
      status: publish ? 'Live' : 'Draft',
      instructions: [instructions],
      targetClass: normalizedClass,
      examCategory,
      maxTabSwitches: parseInt(allowedTabSwitches) || 3,
      webcamEnabled: webcam,
      randomizeQuestions: randomize,
      batchIds: [],
      startTime: startAt || new Date().toISOString().split('T')[0],
      endTime: endAt || new Date(Date.now() + 86400000).toISOString().split('T')[0],
      isPublic: publish,
      publicAccessUrl: '',
      sections: [
        {
          id: 'sec-1',
          name: `Mathematics Section (Class ${normalizedClass})`,
          subject: 'Mathematics',
          questionIds: combinedQuestions.map(q => q.id),
          instructions: `+${posMarks} for correct answer, ${negMarks} for wrong response.`
        }
      ],
      questions: combinedQuestions
    });

    // Reset form for next use
    setFolderName('');
    setExamName('');
    setSelectedBankQIds([]);
    setBulkDraftImages([]);
    setBulkAnswerKeyInput('');
    setActiveTab('info');

    if (combinedQuestions.length > 0) {
      showToast(`Exam "${effectiveExamName}" (${examCategory}) created with ${combinedQuestions.length} questions & syncing to Cloud!`);
      setCreateFolderModalOpen(false);
    } else {
      // Lock target folder & exam so every uploaded/created question immediately attaches to this exam
      setActiveTargetFolderIdForQuestion(createdFolder.id);
      setActiveTargetExamIdForQuestion(createdExam.id);
      showToast(`Exam folder "${effectiveFolderName}" (Class ${normalizedClass}) created! Now upload images in bulk or add questions.`);
      setCreateFolderModalOpen(false);
      setCreateQuestionModalOpen(true);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-2xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-md border border-gray-200 shadow-2xl max-w-2xl w-full overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-100 font-sans text-xs">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center space-x-2 text-gray-900 font-bold text-sm">
            <FolderPlus className="w-4 h-4 text-blue-700" />
            <span>Create Exam Folder*</span>
          </div>
          <button
            type="button"
            onClick={() => setCreateFolderModalOpen(false)}
            className="text-gray-400 hover:text-gray-700 cursor-pointer p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Tabs */}
        <div className="px-6 pt-3 border-b border-gray-200 flex items-center space-x-2 bg-gray-50/50">
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`px-3.5 py-1.5 rounded-t text-xs font-semibold cursor-pointer border-t border-l border-r ${
              activeTab === 'info'
                ? 'bg-white border-gray-200 text-gray-900 shadow-2xs'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            Folder Info
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`px-3 py-1.5 rounded-t text-xs font-medium cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'questions'
                ? 'bg-white border-t border-l border-r border-gray-200 text-gray-900 shadow-2xs'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-gray-400" />
            <span>Questions ({bulkDraftImages.length + selectedBankQIds.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('students')}
            className={`px-3 py-1.5 rounded-t text-xs font-medium cursor-pointer flex items-center space-x-1.5 ${
              activeTab === 'students'
                ? 'bg-white border-t border-l border-r border-gray-200 text-gray-900 shadow-2xs'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-gray-400" />
            <span>Students (Class {normalizedClass})</span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {activeTab === 'info' && (
            <>
              {/* Row 1: Folder Name * & Exam Name * */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Folder Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 11th JEE Maths Paper 1"
                    value={folderName}
                    onChange={e => setFolderName(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 placeholder:text-gray-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Exam Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Class 11th Mock Test"
                    value={examName}
                    onChange={e => setExamName(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 placeholder:text-gray-400"
                  />
                </div>
              </div>

              {/* Row 2: Class / Section & Exam Tag */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Class / Section
                  </label>
                  <select
                    value={classSection}
                    onChange={e => setClassSection(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 bg-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  >
                    <option value="11th Standard">11th Standard</option>
                    <option value="12th Standard">12th Standard</option>
                    <option value="Repeater Batch">Repeater Batch</option>
                    <option value="Foundation">Foundation</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Exam Tag
                  </label>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {[
                      'JEE Mains (+4/-1)',
                      'JEE Advanced (+4/-1)',
                      'MHT-CET (+2/-0)',
                      'NEET (+4/-1)'
                    ].map(tag => {
                      const isActive = selectedTag === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => handleSelectTag(tag)}
                          className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer transition ${
                            isActive
                              ? 'bg-[#002FA7] text-white shadow-2xs'
                              : 'bg-white border border-gray-200 text-gray-800 hover:bg-gray-50'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Row 3: Duration (min) & Passing marks */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    value={duration}
                    onChange={e => setDuration(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Passing marks
                  </label>
                  <input
                    type="number"
                    value={passingMarks}
                    onChange={e => setPassingMarks(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>
              </div>

              {/* Row 4: Allowed tab switches & 3 Switch Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Allowed tab switches
                  </label>
                  <input
                    type="number"
                    value={allowedTabSwitches}
                    onChange={e => setAllowedTabSwitches(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div className="flex items-center space-x-4 pt-4">
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={publish}
                      onClick={() => setPublish(!publish)}
                      className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
                        publish ? 'bg-[#002FA7]' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out my-auto ${
                          publish ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs text-gray-800 select-none">Publish</span>
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={webcam}
                      onClick={() => setWebcam(!webcam)}
                      className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
                        webcam ? 'bg-[#002FA7]' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out my-auto ${
                          webcam ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs text-gray-800 select-none">Webcam</span>
                  </div>

                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={randomize}
                      onClick={() => setRandomize(!randomize)}
                      className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease-in-out focus:outline-none ${
                        randomize ? 'bg-[#002FA7]' : 'bg-gray-300'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out my-auto ${
                          randomize ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                    <span className="text-xs text-gray-800 select-none">Randomize</span>
                  </div>
                </div>
              </div>

              {/* Row 5: Instructions */}
              <div>
                <label className="block text-xs font-semibold text-gray-800 mb-1">
                  Instructions
                </label>
                <textarea
                  rows={2}
                  value={instructions}
                  onChange={e => setInstructions(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600 leading-relaxed"
                />
              </div>

              {/* Row 6: Start at & End at */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    Start at (optional — opens)
                  </label>
                  <div className="relative">
                    <input
                      type="datetime-local"
                      value={startAt}
                      onChange={e => setStartAt(e.target.value)}
                      className="w-full px-3 py-2 pr-8 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                    <Calendar className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5 pointer-events-none" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-800 mb-1">
                    End at (optional — window closes)
                  </label>
                  <div className="relative">
                    <input
                      type="datetime-local"
                      value={endAt}
                      onChange={e => setEndAt(e.target.value)}
                      className="w-full px-3 py-2 pr-8 border border-gray-300 rounded text-xs text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                    />
                    <Calendar className="w-3.5 h-3.5 text-gray-400 absolute right-2.5 top-2.5 pointer-events-none" />
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'questions' && (
            <div className="space-y-3">
              {/* Fast Multi-Image Drag & Drop inside Exam Folder */}
              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-emerald-950 text-xs">
                      Fast Bulk Upload Question Images (Select 10–100 images at once)
                    </div>
                    <div className="text-[11px] text-emerald-800">
                      Sorted automatically in numeric filename order (1.png, 2.png, ... 50.png).
                    </div>
                  </div>
                  {bulkDraftImages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setBulkDraftImages([])}
                      className="px-2 py-1 text-[11px] text-red-600 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer shrink-0"
                    >
                      Clear ({bulkDraftImages.length})
                    </button>
                  )}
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
                  onClick={() => !isProcessingBulk && bulkFileInputRef.current?.click()}
                  className="border-2 border-dashed border-emerald-400 bg-white hover:bg-emerald-50/40 rounded-md p-3.5 text-center cursor-pointer transition"
                >
                  {isProcessingBulk ? (
                    <div className="flex items-center justify-center space-x-2 text-emerald-800 font-bold">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        Processing {bulkProgress ? `${bulkProgress.done} / ${bulkProgress.total}` : '...'} images...
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-center space-x-2 text-emerald-800 font-bold">
                      <Upload className="w-4 h-4" />
                      <span>Drop or Click to Upload Question Images in Bulk</span>
                    </div>
                  )}
                </div>

                {bulkDraftImages.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 bg-white p-2 rounded border border-emerald-200">
                      <KeyRound className="w-3.5 h-3.5 text-[#002FA7] shrink-0" />
                      <input
                        type="text"
                        value={bulkAnswerKeyInput}
                        onChange={e => setBulkAnswerKeyInput(e.target.value)}
                        placeholder="Quick Answer Keys: e.g. A,B,C,D,A,B... or 1.A 2.C 3.D"
                        className="flex-1 px-2 py-1 border border-gray-300 rounded text-[11px] font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleApplyBulkAnswerKeys}
                        className="px-2.5 py-1 bg-[#002FA7] hover:bg-blue-800 text-white rounded text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        Apply Keys
                      </button>
                    </div>

                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                      {bulkDraftImages.map((item, idx) => (
                        <div key={item.id} className="p-2 bg-white border border-gray-200 rounded flex items-center gap-2.5">
                          <span className="font-mono font-bold text-[#002FA7] text-[11px] w-7 shrink-0">Q{idx + 1}</span>
                          <img
                            src={item.imageUrl}
                            alt={item.fileName}
                            className="w-12 h-10 object-contain bg-slate-50 border border-gray-200 rounded shrink-0"
                          />
                          <span className="flex-1 truncate text-[11px] text-gray-700 font-medium">{item.fileName}</span>
                          <div className="flex items-center space-x-1 shrink-0">
                            {(['A', 'B', 'C', 'D'] as const).map(opt => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() =>
                                  setBulkDraftImages(prev =>
                                    prev.map((d, i) => (i === idx ? { ...d, correctAnswer: opt } : d))
                                  )
                                }
                                className={`w-6 h-6 rounded text-[11px] font-bold cursor-pointer ${
                                  item.correctAnswer === opt
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => setBulkDraftImages(prev => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-red-500 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="text-[11px] font-bold text-gray-600">
                Or pick existing Question Bank items ({selectedBankQIds.length} selected):
              </div>
              <div className="max-h-44 overflow-y-auto space-y-2 pr-1">
                {questions
                  .filter(q => !normalizedClass || normalizedClass === 'Repeater' || normalizedClass === 'Foundation' || !q.targetClass || q.targetClass === normalizedClass)
                  .map(q => {
                    const checked = selectedBankQIds.includes(q.id);
                    return (
                      <div
                        key={q.id}
                        onClick={() => handleToggleBankQ(q.id)}
                        className={`p-2.5 rounded border flex items-start space-x-2.5 cursor-pointer transition ${
                          checked ? 'bg-blue-50 border-blue-300' : 'bg-white border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <div className={`w-4 h-4 rounded flex items-center justify-center mt-0.5 border ${checked ? 'bg-[#002FA7] border-[#002FA7] text-white' : 'border-gray-300 bg-white'}`}>
                          {checked && <Check className="w-3 h-3" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center space-x-2 text-[11px]">
                            <span className="font-mono font-bold text-[#002FA7]">{q.code}</span>
                            <span className="text-gray-500">{q.topic}</span>
                            {resolveQuestionType(q) === 'image' && (
                              <span className="px-1.5 py-0.2 bg-blue-50 text-[#002FA7] border border-blue-200 rounded text-[10px] font-bold">
                                IMG
                              </span>
                            )}
                            {q.targetClass && (
                              <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded text-[10px] font-semibold">
                                {q.targetClass}
                              </span>
                            )}
                          </div>
                          {getMeaningfulQuestionText(q) ? (
                            <p className="text-gray-800 truncate mt-0.5">{getMeaningfulQuestionText(q)}</p>
                          ) : (
                            <p className="text-blue-700 italic text-[11px] mt-0.5">[Original Image Question]</p>
                          )}
                          {getQuestionImageSrc(q) && (
                            <img
                              src={getQuestionImageSrc(q)}
                              alt={q.code}
                              className="mt-1 h-12 max-w-full object-contain rounded border border-gray-200 bg-white"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {activeTab === 'students' && (
            <div className="p-6 text-center bg-slate-50 border border-slate-200 rounded space-y-1.5">
              <p className="font-semibold text-gray-800">Assigned Target Class: Class {normalizedClass}</p>
              <p className="text-gray-500">
                Any student opening the shared exam or CBT link will automatically receive this exact Class {normalizedClass} paper and be synced to your Admin Dashboard.
              </p>
            </div>
          )}

          {/* Bottom Button */}
          <div className="pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
            {activeTab === 'info' ? (
              <button
                type="button"
                onClick={() => setActiveTab('questions')}
                className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-bold text-xs rounded flex items-center space-x-1.5 cursor-pointer transition"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Bulk Upload Question Images ({bulkDraftImages.length})</span>
              </button>
            ) : (
              <div />
            )}
            <button
              type="submit"
              disabled={isProcessingBulk}
              className="px-5 py-2.5 bg-[#002FA7] hover:bg-blue-800 disabled:opacity-50 text-white font-semibold text-xs rounded flex items-center space-x-2 cursor-pointer shadow-xs transition"
            >
              <Save className="w-4 h-4" />
              <span>
                {bulkDraftImages.length + selectedBankQIds.length > 0
                  ? `Create Exam & Attach ${bulkDraftImages.length + selectedBankQIds.length} Qs`
                  : 'Create Folder → Add Questions'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
