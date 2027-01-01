import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface QuestionPickerPaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  pageSizeOptions?: number[];
}

export const QuestionPickerPagination: React.FC<QuestionPickerPaginationProps> = ({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50]
}) => {
  if (totalItems === 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  // Build compact page button list with ellipsis for large question banks
  const pageButtons: (number | 'ellipsis-l' | 'ellipsis-r')[] = [];
  if (totalPages <= 7) {
    for (let p = 1; p <= totalPages; p++) pageButtons.push(p);
  } else {
    pageButtons.push(1);
    if (safePage > 3) pageButtons.push('ellipsis-l');
    const winStart = Math.max(2, safePage - 1);
    const winEnd = Math.min(totalPages - 1, safePage + 1);
    for (let p = winStart; p <= winEnd; p++) pageButtons.push(p);
    if (safePage < totalPages - 2) pageButtons.push('ellipsis-r');
    pageButtons.push(totalPages);
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-slate-200 text-[11px]">
      <div className="flex flex-wrap items-center gap-2 text-slate-600 tabular-nums">
        <span>
          Showing <strong className="text-slate-900">{startIdx}–{endIdx}</strong> of{' '}
          <strong className="text-slate-900">{totalItems}</strong>
        </span>
        <span className="text-slate-300">|</span>
        <label className="inline-flex items-center gap-1.5">
          <span>Per page:</span>
          <select
            value={pageSize}
            onChange={e => onPageSizeChange(Number(e.target.value))}
            className="px-1.5 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-semibold text-slate-800 focus:outline-none focus:border-[#002FA7]"
          >
            {pageSizeOptions.map(opt => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1 flex-wrap">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          {pageButtons.map(btn =>
            typeof btn === 'number' ? (
              <button
                key={btn}
                type="button"
                onClick={() => onPageChange(btn)}
                className={`min-w-[26px] px-1.5 py-1 rounded text-[11px] font-mono font-bold border cursor-pointer transition ${
                  btn === safePage
                    ? 'bg-[#002FA7] text-white border-[#002FA7]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {btn}
              </button>
            ) : (
              <span key={btn} className="px-1 text-slate-400">
                …
              </span>
            )
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
