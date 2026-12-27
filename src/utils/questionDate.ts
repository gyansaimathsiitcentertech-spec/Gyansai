import { Question } from '../types';

export interface UploadDateSummaryItem {
  dateKey: string;
  count: number;
  label: string;
}

export const getTodayDateKey = (offsetDays = 0): string => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const getQuestionDateKey = (q: Pick<Question, 'createdAt' | 'id'>): string => {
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

export const formatDateKeyLabel = (dateKey: string): string => {
  if (dateKey === 'unknown') return 'Earlier / Undated';
  const today = getTodayDateKey(0);
  const yesterday = getTodayDateKey(-1);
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

export const getUploadDateSummary = (questions: Question[]): UploadDateSummaryItem[] => {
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
};

export const matchesQuestionDateFilter = (
  q: Pick<Question, 'createdAt' | 'id'>,
  dateFilter: string,
  dateFrom?: string,
  dateTo?: string
): boolean => {
  if (!dateFilter || dateFilter === 'all') return true;
  const qDateKey = getQuestionDateKey(q);
  const todayKey = getTodayDateKey(0);
  if (dateFilter === 'today') return qDateKey === todayKey;
  if (dateFilter === 'yesterday') return qDateKey === getTodayDateKey(-1);
  if (dateFilter === 'last7') {
    return qDateKey !== 'unknown' && qDateKey >= getTodayDateKey(-6) && qDateKey <= todayKey;
  }
  if (dateFilter === 'last30') {
    return qDateKey !== 'unknown' && qDateKey >= getTodayDateKey(-29) && qDateKey <= todayKey;
  }
  if (dateFilter === 'custom') {
    if (dateFrom && (qDateKey === 'unknown' || qDateKey < dateFrom)) return false;
    if (dateTo && (qDateKey === 'unknown' || qDateKey > dateTo)) return false;
    return true;
  }
  return qDateKey === dateFilter;
};

export const sortQuestionsNewestFirst = (questions: Question[]): Question[] => {
  return [...questions].sort((a, b) => {
    const ka = getQuestionDateKey(a);
    const kb = getQuestionDateKey(b);
    if (ka !== kb) {
      if (ka === 'unknown') return 1;
      if (kb === 'unknown') return -1;
      return kb.localeCompare(ka);
    }
    return (b.id || '').localeCompare(a.id || '');
  });
};
