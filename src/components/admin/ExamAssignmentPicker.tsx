import React, { useMemo, useState } from 'react';
import { Check, Search, Folder, FileText } from 'lucide-react';
import { Exam } from '../../types';
import {
  type ClassFolderKey,
  type StreamFolderKey,
  resolveExamClassFolder,
  resolveExamStreamFolder
} from '../../utils/examFolders';
import { normalizeExamTag } from '../../utils/imageCompress';

interface ExamAssignmentPickerProps {
  exams: Exam[];
  selectedExamIds: string[];
  onChange: (nextIds: string[]) => void;
  defaultClassFilter?: 'All' | ClassFolderKey;
  defaultStreamFilter?: 'All' | StreamFolderKey;
  maxHeightClass?: string;
}

export const ExamAssignmentPicker: React.FC<ExamAssignmentPickerProps> = ({
  exams,
  selectedExamIds,
  onChange,
  defaultClassFilter = 'All',
  defaultStreamFilter = 'All',
  maxHeightClass = 'max-h-60'
}) => {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<'All' | ClassFolderKey>(defaultClassFilter);
  const [streamFilter, setStreamFilter] = useState<'All' | StreamFolderKey>(defaultStreamFilter);

  const selectedSet = useMemo(() => new Set(selectedExamIds), [selectedExamIds]);

  const filteredExams = useMemo(() => {
    const q = search.toLowerCase().trim();
    return exams.filter(exam => {
      if (classFilter !== 'All' && resolveExamClassFolder(exam) !== classFilter) return false;
      if (streamFilter !== 'All' && resolveExamStreamFolder(exam) !== streamFilter) return false;
      if (!q) return true;
      return (
        (exam.title || '').toLowerCase().includes(q) ||
        (exam.code || '').toLowerCase().includes(q) ||
        (exam.examCategory || '').toLowerCase().includes(q) ||
        (exam.targetClass || '').toLowerCase().includes(q)
      );
    });
  }, [exams, search, classFilter, streamFilter]);

  const toggleExam = (examId: string) => {
    if (selectedSet.has(examId)) {
      onChange(selectedExamIds.filter(id => id !== examId));
    } else {
      onChange([...selectedExamIds, examId]);
    }
  };

  const allFilteredSelected =
    filteredExams.length > 0 && filteredExams.every(e => selectedSet.has(e.id));

  const handleToggleAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredIdSet = new Set(filteredExams.map(e => e.id));
      onChange(selectedExamIds.filter(id => !filteredIdSet.has(id)));
    } else {
      onChange(Array.from(new Set([...selectedExamIds, ...filteredExams.map(e => e.id)])));
    }
  };

  return (
    <div className="space-y-2.5 border border-slate-200 rounded-md p-3 bg-slate-50/70">
      {/* Search & Folder Filters */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            placeholder="Search exams by title or code..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-900 focus:outline-none focus:border-[#002FA7]"
          />
        </div>

        <select
          value={classFilter}
          onChange={e => setClassFilter(e.target.value as 'All' | ClassFolderKey)}
          className="px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-800"
        >
          <option value="All">All Classes</option>
          <option value="11th">Class 11th</option>
          <option value="12th">Class 12th</option>
          <option value="Repeater">Repeater</option>
        </select>

        <select
          value={streamFilter}
          onChange={e => setStreamFilter(e.target.value as 'All' | StreamFolderKey)}
          className="px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-800"
        >
          <option value="All">All Streams</option>
          <option value="JEE">JEE</option>
          <option value="MHT-CET">MHT-CET</option>
          <option value="NEET">NEET</option>
        </select>
      </div>

      {/* Action Strip */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-600 font-medium tabular-nums">
          <strong className="text-[#002FA7]">{selectedExamIds.length}</strong>{' '}
          {selectedExamIds.length === 1 ? 'exam' : 'exams'} assigned
          {filteredExams.length !== exams.length && (
            <span className="text-slate-400"> · showing {filteredExams.length}</span>
          )}
        </span>

        <div className="flex items-center gap-2">
          {filteredExams.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllFiltered}
              className="text-[#002FA7] hover:underline font-semibold cursor-pointer whitespace-nowrap"
            >
              {allFilteredSelected
                ? 'Unselect Filtered'
                : `Assign All Filtered (${filteredExams.length})`}
            </button>
          )}
          {selectedExamIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-red-600 hover:underline font-semibold cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Exam Checklist */}
      <div className={`${maxHeightClass} overflow-y-auto space-y-1.5 pr-0.5`}>
        {filteredExams.length === 0 ? (
          <div className="py-6 text-center text-slate-500 bg-white border border-slate-200 rounded text-xs">
            {exams.length === 0
              ? 'No exams created yet. Create an exam in Exams first.'
              : 'No exams match this Class / Stream filter.'}
          </div>
        ) : (
          filteredExams.map(exam => {
            const isSelected = selectedSet.has(exam.id);
            const cls = resolveExamClassFolder(exam);
            const stream = resolveExamStreamFolder(exam);
            const qCount = new Set([
              ...(exam.sections?.flatMap(s => s.questionIds || []) || []),
              ...(exam.questions?.map(q => q.id || q.code) || [])
            ]).size;

            return (
              <button
                key={exam.id}
                type="button"
                onClick={() => toggleExam(exam.id)}
                className={`w-full text-left p-2.5 rounded border flex items-center justify-between gap-2.5 cursor-pointer transition ${
                  isSelected
                    ? 'bg-blue-50/80 border-[#002FA7]/50 text-slate-950'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'bg-[#002FA7] border-[#002FA7] text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </div>

                  <div className="min-w-0">
                    <div className="font-semibold text-xs text-slate-900 truncate">
                      {exam.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      <span className="font-mono text-[#002FA7] font-semibold">{exam.code}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 text-slate-600">
                        <Folder className="w-3 h-3 text-slate-400" />
                        {cls} / {stream}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{normalizeExamTag(exam.examCategory)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <FileText className="w-3 h-3 text-slate-400" />
                        {qCount} Qs
                      </span>
                    </div>
                  </div>
                </div>

                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#002FA7] text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {isSelected ? 'Assigned' : 'Assign'}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
