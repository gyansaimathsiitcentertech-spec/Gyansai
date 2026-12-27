import { Question } from '../types';

export const MAX_FIRESTORE_IMAGE_LENGTH = 760000;

export interface ProcessedQuestionImage {
  questionType: 'image';
  questionImageUrl: string;
  questionImagePath?: string;
  serverImageUrl?: string;
  mimeType: string;
  bytes: number;
  width: number;
  height: number;
  fileName?: string;
}

const KNOWN_PLACEHOLDER_PATTERNS = [
  /^refer to (the )?attached (diagram\/)?image/i,
  /^refer to image diagram\.?$/i,
  /^see (the )?attached image/i,
  /^question (is )?in (the )?image/i
];

// Cache whether local Express /api/upload-image is reachable so Vercel/static builds
// never stall uploading 50 multi-MB JSON payloads to a 404 endpoint.
let localUploadApiSupported: boolean | null = null;

function isServerlessStaticHost(): boolean {
  if (typeof window === 'undefined') return true;
  const host = (window.location.hostname || '').toLowerCase();
  return (
    host.endsWith('.vercel.app') ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.web.app') ||
    host.endsWith('.firebaseapp.com')
  );
}

export function isLocalBackendApiAvailable(): boolean {
  return !isServerlessStaticHost() && localUploadApiSupported !== false;
}

export function isPlaceholderQuestionText(text?: string | null): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return true;
  return KNOWN_PLACEHOLDER_PATTERNS.some(re => re.test(trimmed));
}

export function normalizeQuestionImageUrl(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (
    val.startsWith('data:') ||
    val.startsWith('http://') ||
    val.startsWith('https://') ||
    val.startsWith('blob:') ||
    val.startsWith('/')
  ) {
    return val;
  }
  if (val.startsWith('uploaded_question_images/')) {
    const fileName = val.slice('uploaded_question_images/'.length).split('/').pop() || '';
    return fileName ? `/api/question-image/${fileName}` : '';
  }
  return val;
}

export function getQuestionImageSrc(q?: Partial<Question> | null): string {
  if (!q) return '';
  return (
    normalizeQuestionImageUrl(q.questionImageUrl) ||
    normalizeQuestionImageUrl(q.imageUrl) ||
    normalizeQuestionImageUrl(q.questionImagePath) ||
    ''
  );
}

export function resolveQuestionType(q?: Partial<Question> | null): 'image' | 'text' {
  if (!q) return 'text';
  if (q.questionType === 'image') return 'image';
  const imgSrc = getQuestionImageSrc(q);
  if (q.questionType === 'text') {
    return imgSrc && isPlaceholderQuestionText(q.questionText) ? 'image' : 'text';
  }
  if (imgSrc) {
    return 'image';
  }
  return 'text';
}

export function getMeaningfulQuestionText(q?: Partial<Question> | null): string {
  if (!q) return '';
  const imgSrc = getQuestionImageSrc(q);
  if (imgSrc && q.questionType === 'image') {
    return '';
  }
  const trimmed = (q.questionText || '').trim();
  if (!trimmed) return '';
  if (Boolean(imgSrc) && isPlaceholderQuestionText(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * Normalizes exam tag / category labels consistently across all views.
 */
export function normalizeExamTag(raw?: string | null): string {
  const v = (raw || '').trim();
  if (!v) return 'JEE Mains';
  const lower = v.toLowerCase();
  if (lower.includes('cet')) return 'MHT-CET';
  if (lower.includes('adv')) return 'JEE Advanced';
  if (lower.includes('neet')) return 'NEET';
  if (lower.includes('jee')) return 'JEE Mains';
  return v;
}

/**
 * Consistent question tag/class matcher across Exam Management, Create Exam, and Question Bank.
 */
export function matchesQuestionCategoryFilter(
  q: Partial<Question>,
  filter: string
): boolean {
  if (!filter || filter === 'All') return true;
  const cls = (q.targetClass || '').toLowerCase();
  const tag = (q.tag || '').toLowerCase();
  const folder = (q.folderName || '').toLowerCase();
  const topic = (q.topic || '').toLowerCase();

  if (filter === '11th') {
    return cls.includes('11') || tag.includes('11');
  }
  if (filter === '12th') {
    return cls.includes('12') || tag.includes('12');
  }
  if (filter === 'CET' || filter === 'MHT-CET') {
    return tag.includes('cet') || cls.includes('cet') || folder.includes('cet') || topic.includes('cet');
  }
  if (filter === 'JEE' || filter === 'JEE Mains' || filter === 'JEE Advanced') {
    return tag.includes('jee') || folder.includes('jee');
  }
  if (filter === 'NEET') {
    return tag.includes('neet') || folder.includes('neet');
  }
  return cls.includes(filter.toLowerCase()) || tag.includes(filter.toLowerCase());
}

/**
 * Parses pasted answer keys such as "A,B,C,D", "ABCDABCD", or "1.A 2.B 3.C" into an array of A/B/C/D choices.
 */
export function parseBulkAnswerKeys(raw: string, maxCount: number): string[] {
  const cleaned = (raw || '').toUpperCase();
  if (!cleaned.trim()) return [];
  // Extract tokens like A/B/C/D or (1)/(2)/(3)/(4) after optional numbering like "1:" or "1."
  const strippedNumbers = cleaned.replace(/\b\d+\s*[:.)\-]\s*/g, ' ');
  const matches = strippedNumbers.match(/[ABCD]/g);
  if (matches && matches.length > 0) {
    return matches.slice(0, maxCount);
  }
  const numMatches = strippedNumbers.match(/[1-4]/g);
  if (numMatches && numMatches.length > 0) {
    const map: Record<string, string> = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
    return numMatches.slice(0, maxCount).map(n => map[n] || 'A');
  }
  return [];
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(src: string): Promise<{ width: number; height: number; element: HTMLImageElement }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width || 0,
        height: img.naturalHeight || img.height || 0,
        element: img
      });
    img.onerror = () => reject(new Error('Invalid image format'));
    img.src = src;
  });
}

function renderFittedCanvasDataUrl(
  imgEl: HTMLImageElement,
  srcW: number,
  srcH: number,
  fileType: string
): { dataUrl: string; mimeType: string; width: number; height: number } | null {
  const dimensionSteps: Array<[number, number]> = [
    [2000, 2400],
    [1600, 2000],
    [1200, 1500],
    [960, 1200],
    [720, 960]
  ];

  for (const [maxW, maxH] of dimensionSteps) {
    let targetW = srcW;
    let targetH = srcH;

    if (targetW > maxW) {
      targetH = Math.round((targetH * maxW) / targetW);
      targetW = maxW;
    }
    if (targetH > maxH) {
      targetW = Math.round((targetW * maxH) / targetH);
      targetH = maxH;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, targetW);
    canvas.height = Math.max(1, targetH);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    if (fileType === 'image/png' || fileType === 'image/webp') {
      ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
      const fittedPng = canvas.toDataURL('image/png');
      if (fittedPng.length <= MAX_FIRESTORE_IMAGE_LENGTH) {
        return { dataUrl: fittedPng, mimeType: 'image/png', width: canvas.width, height: canvas.height };
      }
      for (const q of [0.9, 0.8, 0.7]) {
        const fittedWebp = canvas.toDataURL('image/webp', q);
        if (fittedWebp.length <= MAX_FIRESTORE_IMAGE_LENGTH) {
          return { dataUrl: fittedWebp, mimeType: 'image/webp', width: canvas.width, height: canvas.height };
        }
      }
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
    for (const q of [0.88, 0.78, 0.68, 0.56, 0.45]) {
      const highJpeg = canvas.toDataURL('image/jpeg', q);
      if (highJpeg.length <= MAX_FIRESTORE_IMAGE_LENGTH) {
        return { dataUrl: highJpeg, mimeType: 'image/jpeg', width: canvas.width, height: canvas.height };
      }
    }
  }

  return null;
}

/**
 * Preserves the exact original PNG, JPG, JPEG, or WebP question image without
 * lossy degradation or cropping whenever it fits under Firestore's safe 760KB limit.
 * Never blocks on unavailable /api/upload-image endpoints on Vercel/serverless hosts.
 */
export async function processQuestionImageUpload(
  file: File,
  meta?: { examId?: string; questionId?: string; skipServerUpload?: boolean }
): Promise<ProcessedQuestionImage> {
  const rawDataUrl = await readFileAsDataUrl(file);
  let width = 0;
  let height = 0;
  let imgEl: HTMLImageElement | null = null;

  // Fast path: if the raw file already fits safely inside Firestore's single-doc limit,
  // skip heavy HTMLImageElement decode/re-encode completely so 50 images process in < 1 second!
  const needsResize = rawDataUrl.length > MAX_FIRESTORE_IMAGE_LENGTH;

  if (needsResize) {
    try {
      const dims = await loadImageDimensions(rawDataUrl);
      width = dims.width;
      height = dims.height;
      imgEl = dims.element;
    } catch {
      // Allow non-raster or SVG previews to still carry rawDataUrl
    }
  }

  let questionImagePath: string | undefined;
  let serverImageUrl: string | undefined;

  // Only attempt local Express binary persistence when running on a backend-backed host
  if (!meta?.skipServerUpload && isLocalBackendApiAvailable() && typeof fetch !== 'undefined') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const resp = await fetch('/api/upload-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          dataUrl: rawDataUrl,
          fileName: file.name,
          examId: meta?.examId,
          questionId: meta?.questionId
        })
      });
      clearTimeout(timer);
      if (resp.ok) {
        localUploadApiSupported = true;
        const json = await resp.json();
        if (json?.success && json.url) {
          serverImageUrl = String(json.url);
          questionImagePath = serverImageUrl || normalizeQuestionImageUrl(json.path);
        }
      } else if (resp.status === 404 || resp.status === 405) {
        localUploadApiSupported = false;
      }
    } catch {
      localUploadApiSupported = false;
    }
  }

  // Keep original untouched DataURL whenever it fits within Firestore single-doc limits (< 760KB)
  if (!needsResize) {
    return {
      questionType: 'image',
      questionImageUrl: rawDataUrl,
      questionImagePath: questionImagePath || serverImageUrl,
      serverImageUrl,
      mimeType: file.type || 'image/png',
      bytes: file.size,
      width,
      height,
      fileName: file.name
    };
  }

  // Only if the raw image exceeds Firestore safe document ceiling (>760KB base64),
  // fit proportionally (NO cropping) down until it safely fits inside Firestore sync docs
  if (imgEl && width > 0 && height > 0) {
    try {
      const fitted = renderFittedCanvasDataUrl(imgEl, width, height, file.type || 'image/png');
      if (fitted) {
        return {
          questionType: 'image',
          questionImageUrl: fitted.dataUrl,
          questionImagePath: questionImagePath || serverImageUrl,
          serverImageUrl,
          mimeType: fitted.mimeType,
          bytes: file.size,
          width: fitted.width,
          height: fitted.height,
          fileName: file.name
        };
      }
    } catch {
      // Fall through to serverImageUrl or rawDataUrl
    }
  }

  return {
    questionType: 'image',
    questionImageUrl: rawDataUrl,
    questionImagePath: questionImagePath || serverImageUrl,
    serverImageUrl,
    mimeType: file.type || 'image/png',
    bytes: file.size,
    width,
    height,
    fileName: file.name
  };
}

/**
 * Processes a batch of image files concurrently (up to 6 at a time) sorted in natural numeric order
 * (e.g. Q1.png, Q2.png ... Q10.png ... Q50.png), giving instant progress callbacks.
 */
export async function processQuestionImagesBatch(
  files: FileList | File[],
  meta?: { examId?: string },
  onProgress?: (completed: number, total: number) => void
): Promise<Array<{ file: File; processed: ProcessedQuestionImage }>> {
  const imageFiles = Array.from(files)
    .filter(f => f.type.startsWith('image/'))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const total = imageFiles.length;
  if (total === 0) return [];

  const results: Array<{ file: File; processed: ProcessedQuestionImage } | null> = new Array(total).fill(null);
  let completed = 0;
  let nextIdx = 0;
  const concurrency = Math.min(6, total);

  const worker = async () => {
    while (nextIdx < total) {
      const currentIdx = nextIdx++;
      const file = imageFiles[currentIdx];
      try {
        const processed = await processQuestionImageUpload(file, {
          examId: meta?.examId,
          skipServerUpload: true
        });
        results[currentIdx] = { file, processed };
      } catch (err) {
        console.warn('Skipped unreadable image file:', file.name, err);
      } finally {
        completed++;
        onProgress?.(completed, total);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results.filter((r): r is { file: File; processed: ProcessedQuestionImage } => r !== null);
}

/**
 * Backward-compatible wrapper preserving original quality up to 760KB
 * and avoiding lossy conversion on crisp math diagrams.
 */
export async function compressQuestionImage(
  file: File,
  _maxWidth = 2000,
  _maxHeight = 2400,
  _quality = 0.9
): Promise<string> {
  const processed = await processQuestionImageUpload(file);
  return processed.questionImageUrl;
}

/**
 * Normalizes answer keys so equivalent labels ('A' <-> '(1)', 'B' <-> '(2)', etc.)
 * match reliably during evaluation and review.
 */
export function normalizeAnswerChoice(ans: string | undefined | null): string {
  const clean = (ans || '').trim().toUpperCase();
  switch (clean) {
    case '(1)':
    case '1':
    case '(A)':
    case 'A':
      return 'A';
    case '(2)':
    case '2':
    case '(B)':
    case 'B':
      return 'B';
    case '(3)':
    case '3':
    case '(C)':
    case 'C':
      return 'C';
    case '(4)':
    case '4':
    case '(D)':
    case 'D':
      return 'D';
    default:
      return clean;
  }
}
