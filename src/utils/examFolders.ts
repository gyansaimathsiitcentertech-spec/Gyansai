import { Exam, ExamFolder } from '../types';
import { normalizeExamTag } from './imageCompress';

export type ClassFolderKey = '11th' | '12th' | 'Repeater';
export type StreamFolderKey = 'JEE' | 'MHT-CET' | 'NEET';
export type ExamTrackTag = 'JEE Mains' | 'JEE Advanced' | 'MHT-CET' | 'NEET';

export interface ClassFolderDef {
  key: ClassFolderKey;
  label: string;
  subtitle: string;
  primary?: boolean;
}

export interface StreamFolderDef {
  key: StreamFolderKey;
  label: string;
  scheme: string;
  defaultTag: ExamTrackTag;
  shortDesc: string;
}

export const CLASS_FOLDERS: ClassFolderDef[] = [
  {
    key: '11th',
    label: 'Class 11th',
    subtitle: 'All 11th JEE, MHT-CET & NEET exams auto-filed here',
    primary: true
  },
  {
    key: '12th',
    label: 'Class 12th',
    subtitle: 'All 12th JEE, MHT-CET & NEET exams auto-filed here',
    primary: true
  },
  {
    key: 'Repeater',
    label: 'Repeater / Dropper',
    subtitle: 'Full-syllabus dropper JEE, MHT-CET & NEET exams'
  }
];

export const STREAM_FOLDERS: StreamFolderDef[] = [
  {
    key: 'JEE',
    label: 'JEE',
    scheme: '+4 / -1',
    defaultTag: 'JEE Mains',
    shortDesc: 'Auto-assigns JEE Mains & JEE Advanced papers'
  },
  {
    key: 'MHT-CET',
    label: 'MHT-CET',
    scheme: '+2 / 0',
    defaultTag: 'MHT-CET',
    shortDesc: 'Auto-assigns MHT-CET speed & mock papers'
  },
  {
    key: 'NEET',
    label: 'NEET',
    scheme: '+4 / -1',
    defaultTag: 'NEET',
    shortDesc: 'Auto-assigns NEET objective test papers'
  }
];

export const LEGACY_SEED_FOLDER_IDS = new Set([
  'folder-1',
  'folder-2',
  'folder-3',
  'folder-4',
  'folder-jee-mains',
  'folder-mhtcet',
  'folder-addi',
  'folder-jee',
  'folder-jee-3'
]);

export function isSystemOrLegacyFolderId(folderId?: string): boolean {
  if (!folderId) return true;
  return folderId.startsWith('auto-') || LEGACY_SEED_FOLDER_IDS.has(folderId);
}

/**
 * Detect Class folder from free-form text (exam title, folder name, targetClass).
 */
export function detectClassFromText(raw?: string): ClassFolderKey | null {
  const val = (raw || '').toLowerCase();
  if (!val) return null;
  if (/\b12(th)?\b|class\s*12|std\s*12|\bxii\b|\bhsc\b/.test(val)) return '12th';
  if (/repeat|dropper|\bdrop\b/.test(val)) return 'Repeater';
  if (/\b11(th)?\b|class\s*11|std\s*11|\bxi\b/.test(val)) return '11th';
  return null;
}

/**
 * Detect Exam Track tag (JEE Mains / JEE Advanced / MHT-CET / NEET) from free-form text.
 */
export function detectExamTagFromText(raw?: string): ExamTrackTag | null {
  const val = (raw || '').toLowerCase();
  if (!val) return null;
  if (/mht[\s-]*cet|\bcet\b/.test(val)) return 'MHT-CET';
  if (/\bneet\b/.test(val)) return 'NEET';
  if (/jee[\s-]*adv|advanced|\biit[\s-]*adv/.test(val)) return 'JEE Advanced';
  if (/\bjee\b|\biit\b/.test(val)) return 'JEE Mains';
  return null;
}

/**
 * Normalize a class string into one of the pre-made Class folders.
 */
export function normalizeClassFolder(raw?: string, fallbackText?: string): ClassFolderKey {
  const fromRaw = detectClassFromText(raw);
  if (fromRaw) return fromRaw;
  const fromFallback = detectClassFromText(fallbackText);
  if (fromFallback) return fromFallback;
  return '11th';
}

/**
 * Map any exam tag / category / title to its pre-made Stream subfolder (JEE / MHT-CET / NEET).
 */
export function normalizeStreamFolder(category?: string, fallbackText?: string): StreamFolderKey {
  const combined = `${category || ''} ${fallbackText || ''}`.toLowerCase();
  const catLower = (category || '').toLowerCase();

  if (catLower.includes('cet')) return 'MHT-CET';
  if (catLower.includes('neet')) return 'NEET';
  if (catLower.includes('jee') || catLower.includes('iit')) return 'JEE';

  if (combined.includes('cet')) return 'MHT-CET';
  if (combined.includes('neet')) return 'NEET';
  return 'JEE';
}

export function resolveExamClassFolder(
  exam: Pick<Exam, 'targetClass' | 'title' | 'folderName'>
): ClassFolderKey {
  return normalizeClassFolder(exam.targetClass, `${exam.title || ''} ${exam.folderName || ''}`);
}

export function resolveExamStreamFolder(
  exam: Pick<Exam, 'examCategory' | 'title' | 'folderName'>
): StreamFolderKey {
  return normalizeStreamFolder(exam.examCategory, `${exam.title || ''} ${exam.folderName || ''}`);
}

export function getAutoFolderId(cls: ClassFolderKey, stream: StreamFolderKey): string {
  return `auto-${cls.toLowerCase()}-${stream.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

export function getAutoFolderDisplayName(cls: ClassFolderKey, stream: StreamFolderKey): string {
  const clsLabel = cls === 'Repeater' ? 'Repeater' : `Class ${cls}`;
  return `${clsLabel} / ${stream}`;
}

export interface AutoFolderMeta {
  classFolder: ClassFolderKey;
  streamFolder: StreamFolderKey;
  examCategory: ExamTrackTag;
  folderId: string;
  folderName: string;
}

/**
 * Compute the exact pre-made folder metadata for any exam based on its class, exam category, and title.
 * Example: ("11th", "JEE Mains", "11th JEE Mock 1") => Class 11th / JEE (id: auto-11th-jee)
 */
export function getAutoFolderMeta(params: {
  targetClass?: string;
  examCategory?: string;
  title?: string;
  folderName?: string;
}): AutoFolderMeta {
  const classFolder = normalizeClassFolder(
    params.targetClass,
    `${params.title || ''} ${params.folderName || ''}`
  );
  const detectedTag =
    params.examCategory && params.examCategory.trim()
      ? (normalizeExamTag(params.examCategory) as ExamTrackTag)
      : detectExamTagFromText(`${params.title || ''} ${params.folderName || ''}`) || 'JEE Mains';
  const streamFolder = normalizeStreamFolder(
    detectedTag,
    `${params.title || ''} ${params.folderName || ''}`
  );
  return {
    classFolder,
    streamFolder,
    examCategory: detectedTag,
    folderId: getAutoFolderId(classFolder, streamFolder),
    folderName: getAutoFolderDisplayName(classFolder, streamFolder)
  };
}

/**
 * Filter folders list down to genuine admin-created custom folders (hiding legacy seed & auto system folders).
 */
export function getRealCustomFolders(folders: ExamFolder[]): ExamFolder[] {
  return folders.filter(f => f && !isSystemOrLegacyFolderId(f.id));
}
