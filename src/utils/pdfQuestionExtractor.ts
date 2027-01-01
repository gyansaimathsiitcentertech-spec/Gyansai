import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Bundle the exact matching pdfjs worker so PDF import works 100% client-side
// on localhost, preview iframes, and static Vercel hosting without external CDNs.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfMetadata {
  title: string;
  examCategory: string;
  durationMinutes: number;
  totalMarks: number;
  positiveMarks: number;
  negativeMarks: number;
  declaredQuestionCount: number;
  autoAnswerCount?: number;
  pageCount: number;
  fileName: string;
}

export interface ExtractedPdfQuestion {
  id: string;
  questionNumber: number;
  pageNumber: number;
  sectionLabel: string;
  topic: string;
  type: 'single_choice' | 'numerical';
  plainText: string;
  imageUrl: string;
  correctAnswer: string;
  width: number;
  height: number;
}

export interface PdfExtractionResult {
  metadata: ExtractedPdfMetadata;
  questions: ExtractedPdfQuestion[];
}

interface TextLine {
  y: number; // in PDF viewport pixels at scale = 1 (top-down)
  minX: number;
  maxX: number;
  text: string;
  items: { x: number; y: number; str: string }[];
}

interface QuestionAnchor {
  number: number;
  topic: string;
  yPt: number;
}

interface PixelBand {
  top: number; // rendered canvas pixels
  bottom: number;
  left: number;
  right: number;
}

const RENDER_SCALE = 2.0;

const cleanTitleFromFileName = (fileName: string): string => {
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_-][0-9a-f]{6,}$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const sanitizePdfText = (raw: string): string => {
  return String(raw || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const groupItemsIntoLines = (
  items: any[],
  viewportHeight: number
): TextLine[] => {
  const buckets = new Map<number, { x: number; y: number; str: string }[]>();
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const raw = sanitizePdfText(item.str);
    if (!raw) continue;
    const x = item.transform?.[4] ?? 0;
    const y = viewportHeight - (item.transform?.[5] ?? 0);
    const key = Math.round(y / 5) * 5;
    const arr = buckets.get(key) || [];
    arr.push({ x, y, str: raw });
    buckets.set(key, arr);
  }

  return Array.from(buckets.values())
    .map(group => {
      const sorted = group.sort((a, b) => a.x - b.x);
      const text = sorted
        .map(s => s.str.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        y: sorted.reduce((acc, s) => acc + s.y, 0) / sorted.length,
        minX: sorted[0].x,
        maxX: sorted[sorted.length - 1].x,
        text,
        items: sorted
      };
    })
    .filter(line => line.text.length > 0)
    .sort((a, b) => a.y - b.y);
};

const isHeaderMetadataLine = (text: string): boolean => {
  return /(correct\s*\+?\d|incorrect\s*[−–-]?\d|blank\s*\d|roll\s*no\.?|write one (?:letter|integer)|assume\s*x\s*.*where needed|minutes\s+\d+\s+questions|\d+\s+marks|no\s+negative\s+marking|chapter\s+labels?\s+removed)/i.test(
    text
  );
};

const isFooterLine = (text: string, yPt: number, pageHeightPt: number): boolean => {
  if (yPt < pageHeightPt * 0.88) return false;
  return (
    /(\bpage\s+\d+(?:\s+of\s+\d+)?\b|^\d+\s*\/\s*\d+$|\d+\s*\/\s*\d+$|opp\.|road|nagar|address|center|classes|academy)/i.test(
      text
    ) || yPt > pageHeightPt * 0.94
  );
};

const isSectionHeadingLine = (text: string): boolean => {
  return /^section\s+[A-Z]\b/i.test(text.trim());
};

const isAnswerKeyHeadingLine = (text: string): boolean => {
  const t = text.trim();
  return (
    /^(?:answer\s*key|answers?\s*(?:&|and)\s*hints?|hints?\s*(?:&|and)\s*solutions?|solutions?\s*(?:&|and)\s*hints?)\b/i.test(
      t
    ) || /^Q\.?\s+Ans\b/i.test(t)
  );
};

const parseMetadataFromPage1 = (
  lines: TextLine[],
  pageHeightPt: number,
  pageCount: number,
  fileName: string
): ExtractedPdfMetadata => {
  const topLines = lines.filter(l => l.y < pageHeightPt * 0.24);
  const fullTopText = topLines.map(l => l.text).join(' ');

  const durationMatch = fullTopText.match(/(\d+)\s*(?:min|mins|minutes)/i);
  const marksMatch = fullTopText.match(/(\d+)\s*marks/i);
  const qCountMatch = fullTopText.match(/(\d+)\s*(?:mcqs?|questions?)/i);
  const posMatch = fullTopText.match(/correct\s*\+?\s*(\d+(?:\.\d+)?)/i);
  const negMatch = fullTopText.match(/incorrect\s*[−–-]?\s*(\d+(?:\.\d+)?)/i);
  const noNegative = /no\s+negative\s+marking|negative\s*:\s*none|0\s+negative/i.test(fullTopText);

  let examCategory = 'JEE Mains';
  if (/mht[\s-]*cet|\bcet\b/i.test(fullTopText)) examCategory = 'MHT-CET';
  else if (/jee\s*adv|advanced/i.test(fullTopText)) examCategory = 'JEE Advanced';
  else if (/\bneet\b/i.test(fullTopText)) examCategory = 'NEET';
  else if (/jee\s*main/i.test(fullTopText)) examCategory = 'JEE Mains';

  const declaredQuestionCount = qCountMatch ? Number(qCountMatch[1]) : 0;
  const totalMarks = marksMatch ? Number(marksMatch[1]) : 0;

  let positiveMarks = 4;
  if (posMatch) {
    positiveMarks = Number(posMatch[1]);
  } else if (totalMarks > 0 && declaredQuestionCount > 0) {
    const ratio = Math.round((totalMarks / declaredQuestionCount) * 100) / 100;
    if (Number.isFinite(ratio) && ratio >= 0.25 && ratio <= 10) {
      positiveMarks = ratio;
    }
  }

  let negativeMarks = -1;
  if (noNegative) {
    negativeMarks = 0;
  } else if (negMatch) {
    const n = Number(negMatch[1]);
    negativeMarks = n === 0 ? 0 : -Math.abs(n);
  }

  // Extract paper title cleanly (e.g. "Binomial Theorem" or "MHT CET Mathematics: 50 MCQs (Mock Test)")
  let title = '';
  for (const line of topLines) {
    if (line.y > pageHeightPt * 0.14) break;
    // Take left-side items when the page uses a 2-column header (skipping right-side "JEE MAIN PRACTICE TEST")
    const hasRightColumn = line.items.some(it => it.x >= 360);
    const leftText = (
      hasRightColumn ? line.items.filter(it => it.x < 355) : line.items
    )
      .map(it => it.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!leftText) continue;
    if (/gyansai|maths iit center|gurukul|institute|classes|academy/i.test(leftText)) continue;
    if (isHeaderMetadataLine(leftText)) continue;
    if (isSectionHeadingLine(leftText)) continue;
    if (/^(name|date|roll)/i.test(leftText)) continue;
    title = leftText;
    break;
  }

  return {
    title: sanitizePdfText(title || cleanTitleFromFileName(fileName) || 'Imported PDF Test'),
    examCategory,
    durationMinutes: durationMatch ? Number(durationMatch[1]) : 60,
    totalMarks: totalMarks || 100,
    positiveMarks,
    negativeMarks,
    declaredQuestionCount,
    pageCount,
    fileName
  };
};

const parseAnswerKeyRowsFromLines = (
  lines: TextLine[],
  startY: number,
  outMap: Map<number, string>
): void => {
  for (const line of lines) {
    if (line.y < startY) continue;
    const t = line.text.trim();
    // Matches "Q1 (B) ...", "Q25 (A) ...", "1. B", "21: 1120", "Q12 B ..."
    const m = t.match(/^Q?(\d{1,3})\.?\s*(?:[):\-]\s*)?\(?([A-Da-d])\)?(?:\s|$)/);
    if (m) {
      const num = Number(m[1]);
      if (Number.isFinite(num) && num > 0 && num <= 300) {
        outMap.set(num, m[2].toUpperCase());
        continue;
      }
    }
    const numAns = t.match(/^Q?(\d{1,3})\.?\s+(?:[):\-]\s*)?(-?\d+(?:\.\d+)?)(?:\s|$)/);
    if (numAns && /^Q\d/i.test(t)) {
      const num = Number(numAns[1]);
      if (Number.isFinite(num) && num > 0 && num <= 300) {
        outMap.set(num, numAns[2]);
      }
    }
  }
};

const findQuestionAnchors = (
  lines: TextLine[],
  minYPt: number,
  maxYPt: number,
  pageWidthPt: number
): QuestionAnchor[] => {
  const anchors: QuestionAnchor[] = [];

  for (const line of lines) {
    if (line.y < minYPt || line.y > maxYPt) continue;
    if (line.minX > pageWidthPt * 0.22) continue;

    // Exclude lines that are clearly options, Answer lines, or Section headers
    if (/^\([A-D1-4]\)|^answer\b|^section\s+[A-Z]\b/i.test(line.text)) continue;

    // Match left-side items near the start of the question card (e.g. "01 General term", "Q1 Which...", "Q12. Algebra", "12) Remainder")
    const leftPart = line.items
      .filter(it => it.x < pageWidthPt * 0.85)
      .map(it => it.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const isExplicit = leftPart.match(/^(?:Q\.?\s*(\d{1,3})|(\d{1,3})[.):])\s*(.*)$/i);
    const m =
      isExplicit ||
      leftPart.match(/^(\d{1,3})\s+([A-Za-z][A-Za-z0-9\s,'’&\-/()]*)$/);
    if (!m) continue;

    const num = isExplicit ? Number(isExplicit[1] || isExplicit[2]) : Number(m[1]);
    const rest = (isExplicit ? isExplicit[3] || '' : m[2] || '')
      .replace(/\banswer\b.*$/i, '')
      .trim();

    if (!Number.isFinite(num) || num <= 0 || num > 300) continue;

    // Guard against stray numbers like "60 minutes", "10 10 - r", "8 r - 1", or fraction denominators
    if (/^(?:minutes?|mins?|marks?|questions?|\/\s*\d+|\s*=\s*)/i.test(rest)) continue;
    if (!isExplicit) {
      if (!/^[A-Za-z]{2,}/.test(rest)) continue;
      if (/[−–+\-*/=<>^]/.test(rest.slice(0, 6))) continue;
    }

    // Avoid duplicate anchor at almost the same Y
    if (anchors.some(a => Math.abs(a.yPt - line.y) < 18)) continue;

    anchors.push({
      number: num,
      topic: rest.length > 60 ? rest.slice(0, 60).trim() : rest,
      yPt: line.y
    });
  }

  return anchors.sort((a, b) => a.yPt - b.yPt);
};

/**
 * Detects full-width question card boxes (tinted backgrounds or crisp borders)
 * directly from the rendered page canvas.
 */
const detectPixelCardBands = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  contentTopPx: number,
  contentBottomPx: number
): PixelBand[] => {
  const safeTop = Math.max(0, Math.floor(contentTopPx));
  const safeBottom = Math.min(height, Math.ceil(contentBottomPx));
  if (safeBottom <= safeTop + 20) return [];

  const imgData = ctx.getImageData(0, safeTop, width, safeBottom - safeTop);
  const data = imgData.data;
  const bandHeight = safeBottom - safeTop;

  const sampleStartX = Math.floor(width * 0.05);
  const sampleEndX = Math.floor(width * 0.95);
  const stepX = 3;
  const sampledCols = Math.max(1, Math.floor((sampleEndX - sampleStartX) / stepX));

  const isCardRow = new Uint8Array(bandHeight);
  for (let row = 0; row < bandHeight; row++) {
    let tinted = 0;
    let bordered = 0;
    const rowOffset = row * width * 4;
    for (let x = sampleStartX; x < sampleEndX; x += stepX) {
      const idx = rowOffset + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r < 254 || g < 254 || b < 254) tinted++;
      if (r < 236 || g < 236 || b < 236) bordered++;
    }
    if (tinted / sampledCols >= 0.42 || bordered / sampledCols >= 0.52) {
      isCardRow[row] = 1;
    }
  }

  const rawBands: { top: number; bottom: number }[] = [];
  let inBand = false;
  let startRow = 0;
  let gapCount = 0;

  for (let row = 0; row < bandHeight; row++) {
    if (isCardRow[row]) {
      if (!inBand) {
        inBand = true;
        startRow = row;
      }
      gapCount = 0;
    } else if (inBand) {
      gapCount++;
      if (gapCount > 3) {
        const endRow = row - gapCount;
        if (endRow - startRow >= 42) {
          rawBands.push({ top: safeTop + startRow, bottom: safeTop + endRow });
        }
        inBand = false;
        gapCount = 0;
      }
    }
  }
  if (inBand) {
    const endRow = bandHeight - 1 - gapCount;
    if (endRow - startRow >= 42) {
      rawBands.push({ top: safeTop + startRow, bottom: safeTop + endRow });
    }
  }

  return rawBands.map(band => {
    const yStart = Math.max(0, band.top - safeTop + 6);
    const yEnd = Math.min(bandHeight - 1, band.bottom - safeTop - 6);
    const rowsSampled = Math.max(1, Math.floor((yEnd - yStart) / 4));
    let left = Math.floor(width * 0.04);
    let right = Math.ceil(width * 0.96);

    for (let x = 8; x < width * 0.2; x++) {
      let hit = 0;
      for (let y = yStart; y < yEnd; y += 4) {
        const idx = (y * width + x) * 4;
        if (data[idx] < 254 || data[idx + 1] < 254 || data[idx + 2] < 254) hit++;
      }
      if (hit / rowsSampled >= 0.4) {
        left = Math.max(0, x - 4);
        break;
      }
    }

    for (let x = width - 9; x > width * 0.8; x--) {
      let hit = 0;
      for (let y = yStart; y < yEnd; y += 4) {
        const idx = (y * width + x) * 4;
        if (data[idx] < 254 || data[idx + 1] < 254 || data[idx + 2] < 254) hit++;
      }
      if (hit / rowsSampled >= 0.4) {
        right = Math.min(width, x + 5);
        break;
      }
    }

    return {
      top: Math.max(0, band.top - 4),
      bottom: Math.min(height, band.bottom + 5),
      left,
      right
    };
  });
};

/**
 * Anchor-guided pixel-snapped band builder for white-filled bordered cards
 * (like the 50-MCQ MHT CET PDF) or plain-white PDFs without shading.
 * Guarantees 1 crisp cropped card per question anchor without clipping
 * badges, superscripts, options, or pulling in section headers.
 */
const buildAnchorGuidedBands = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  anchors: QuestionAnchor[],
  sectionDividersYPt: number[],
  contentTopPx: number,
  contentBottomPx: number,
  scale: number
): PixelBand[] => {
  if (anchors.length === 0) return [];

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const sampleStartX = Math.floor(width * 0.06);
  const sampleEndX = Math.floor(width * 0.94);
  const stepX = 4;
  const sampledCols = Math.max(1, Math.floor((sampleEndX - sampleStartX) / stepX));

  const rowBorderRatio = (y: number): number => {
    if (y < 0 || y >= height) return 0;
    const rowOff = y * width * 4;
    let nonWhite = 0;
    for (let x = sampleStartX; x < sampleEndX; x += stepX) {
      const idx = rowOff + x * 4;
      if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) nonWhite++;
    }
    return nonWhite / sampledCols;
  };

  const rowHasInk = (y: number): boolean => {
    if (y < 0 || y >= height) return false;
    const rowOff = y * width * 4;
    let ink = 0;
    for (let x = sampleStartX; x < sampleEndX; x += stepX) {
      const idx = rowOff + x * 4;
      if (data[idx] < 240 || data[idx + 1] < 240 || data[idx + 2] < 240) ink++;
    }
    return ink >= 3;
  };

  // Detect common horizontal card edges across the page
  const leftFallback = Math.floor(width * 0.04);
  const rightFallback = Math.ceil(width * 0.96);

  return anchors.map((anchor, idx) => {
    const anchorYPx = Math.floor(anchor.yPt * scale);
    const prevAnchorYPx = idx > 0 ? Math.floor(anchors[idx - 1].yPt * scale) : Math.floor(contentTopPx);
    const nextAnchorYPx =
      idx + 1 < anchors.length
        ? Math.floor(anchors[idx + 1].yPt * scale)
        : Math.floor(contentBottomPx);

    // Stop cleanly before any Section B divider line between this question and the next
    const dividerAfter = sectionDividersYPt.find(dy => dy > anchor.yPt + 12 && (idx + 1 >= anchors.length || dy < anchors[idx + 1].yPt));
    const maxBottomPx = dividerAfter !== undefined
      ? Math.min(Math.floor(contentBottomPx), Math.floor((dividerAfter - 10) * scale))
      : Math.min(Math.floor(contentBottomPx), nextAnchorYPx - 16);

    const dividerBefore = [...sectionDividersYPt]
      .reverse()
      .find(dy => dy < anchor.yPt - 6 && (idx === 0 || dy > anchors[idx - 1].yPt));
    const minTopPx = dividerBefore !== undefined
      ? Math.max(Math.floor(contentTopPx), Math.floor((dividerBefore + 10) * scale))
      : Math.max(Math.floor(contentTopPx), idx === 0 ? Math.floor(contentTopPx) : Math.floor((prevAnchorYPx + anchorYPx) / 2));

    // Snap TOP upward to a full-width card border line above the question badge/text
    let top = Math.max(minTopPx, anchorYPx - Math.floor(18 * scale));
    const topSearchStart = Math.max(minTopPx, anchorYPx - Math.floor(30 * scale));
    for (let y = anchorYPx - 8; y >= topSearchStart; y--) {
      if (rowBorderRatio(y) >= 0.55) {
        top = Math.max(0, y - 4);
        break;
      }
    }

    // Snap BOTTOM downward to the card's bottom horizontal border (or last content row before next card)
    let bottom = Math.min(maxBottomPx, Math.max(top + 60, maxBottomPx - 4));
    let foundBorder = false;
    const borderSearchEnd = Math.min(height - 1, maxBottomPx);
    const borderSearchStart = Math.max(top + 48, borderSearchEnd - Math.floor(34 * scale));
    for (let y = borderSearchEnd; y >= borderSearchStart; y--) {
      if (rowBorderRatio(y) >= 0.55) {
        bottom = Math.min(height, y + 5);
        foundBorder = true;
        break;
      }
    }

    if (!foundBorder) {
      // Trim trailing blank white rows cleanly above next question
      let lastInk = top + 60;
      for (let y = borderSearchEnd; y >= top + 40; y--) {
        if (rowHasInk(y)) {
          lastInk = y;
          break;
        }
      }
      bottom = Math.min(height, lastInk + 12);
    }

    // Refine left/right border around this card
    let left = leftFallback;
    let right = rightFallback;
    const yMidStart = Math.min(bottom - 1, top + 8);
    const yMidEnd = Math.max(yMidStart + 1, bottom - 8);
    const rowsSampled = Math.max(1, Math.floor((yMidEnd - yMidStart) / 4));

    for (let x = 6; x < width * 0.16; x++) {
      let hit = 0;
      for (let y = yMidStart; y < yMidEnd; y += 4) {
        const idxPx = (y * width + x) * 4;
        if (data[idxPx] < 245 || data[idxPx + 1] < 245 || data[idxPx + 2] < 245) hit++;
      }
      if (hit / rowsSampled >= 0.45) {
        left = Math.max(0, x - 4);
        break;
      }
    }
    for (let x = width - 7; x > width * 0.84; x--) {
      let hit = 0;
      for (let y = yMidStart; y < yMidEnd; y += 4) {
        const idxPx = (y * width + x) * 4;
        if (data[idxPx] < 245 || data[idxPx + 1] < 245 || data[idxPx + 2] < 245) hit++;
      }
      if (hit / rowsSampled >= 0.45) {
        right = Math.min(width, x + 5);
        break;
      }
    }

    return { top, bottom, left, right };
  });
};

/**
 * Crop a single card band from the rendered page canvas into a crisp data URL.
 */
const cropBandToDataUrl = (
  sourceCanvas: HTMLCanvasElement,
  band: PixelBand
): { dataUrl: string; width: number; height: number } => {
  const cropW = Math.max(10, Math.round(band.right - band.left));
  const cropH = Math.max(10, Math.round(band.bottom - band.top));

  const targetMaxW = 1100;
  const downScale = cropW > targetMaxW ? targetMaxW / cropW : 1;
  const outW = Math.round(cropW * downScale);
  const outH = Math.round(cropH * downScale);

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = outW;
  cropCanvas.height = outH;
  const cropCtx = cropCanvas.getContext('2d');
  if (cropCtx) {
    cropCtx.fillStyle = '#FFFFFF';
    cropCtx.fillRect(0, 0, outW, outH);
    cropCtx.imageSmoothingEnabled = true;
    cropCtx.imageSmoothingQuality = 'high';
    cropCtx.drawImage(sourceCanvas, band.left, band.top, cropW, cropH, 0, 0, outW, outH);
  }

  let dataUrl = '';
  try {
    dataUrl = cropCanvas.toDataURL('image/webp', 0.9);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = cropCanvas.toDataURL('image/png');
    }
  } catch {
    dataUrl = cropCanvas.toDataURL('image/png');
  }
  return { dataUrl, width: outW, height: outH };
};

export const extractQuestionsFromPdf = async (
  file: File,
  onProgress?: (page: number, totalPages: number, foundSoFar: number) => void
): Promise<PdfExtractionResult> => {
  const arrayBuffer = await file.arrayBuffer();
  const data = new Uint8Array(arrayBuffer);
  const pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  const totalPages = pdfDoc.numPages;

  let metadata: ExtractedPdfMetadata = {
    title: cleanTitleFromFileName(file.name) || 'Imported PDF Test',
    examCategory: 'JEE Mains',
    durationMinutes: 60,
    totalMarks: 100,
    positiveMarks: 4,
    negativeMarks: -1,
    declaredQuestionCount: 0,
    pageCount: totalPages,
    fileName: file.name
  };

  // Pass 1: Read text lines across all pages so we locate Answer Key sections and auto-extract answer keys
  const pageData: {
    pageNum: number;
    page: any;
    vp1Height: number;
    vp1Width: number;
    lines: TextLine[];
    answerKeyStartY: number | null;
    isPureAnswerKeyPage: boolean;
  }[] = [];

  const answerKeyMap = new Map<number, string>();
  let seenAnswerKeySection = false;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const lines = groupItemsIntoLines(textContent.items as any[], vp1.height);

    if (pageNum === 1) {
      metadata = parseMetadataFromPage1(lines, vp1.height, totalPages, file.name);
    }

    let answerKeyStartY: number | null = null;
    let isPureAnswerKeyPage = false;

    if (seenAnswerKeySection) {
      isPureAnswerKeyPage = true;
      parseAnswerKeyRowsFromLines(lines, 0, answerKeyMap);
    } else {
      const headingLine = lines.find(l => isAnswerKeyHeadingLine(l.text));
      if (headingLine) {
        seenAnswerKeySection = true;
        answerKeyStartY = headingLine.y;
        parseAnswerKeyRowsFromLines(lines, headingLine.y, answerKeyMap);
        if (headingLine.y < vp1.height * 0.14) {
          isPureAnswerKeyPage = true;
        }
      }
    }

    pageData.push({
      pageNum,
      page,
      vp1Height: vp1.height,
      vp1Width: vp1.width,
      lines,
      answerKeyStartY,
      isPureAnswerKeyPage
    });
  }

  const extractedByNumber = new Map<number, ExtractedPdfQuestion>();
  const extractedFallbackList: ExtractedPdfQuestion[] = [];
  let runningQuestionNumber = 1;
  let currentSectionLabel = 'Section A / Single correct';
  let currentSectionIsNumerical = false;

  // Pass 2: Extract crisp question card crops page-by-page (skipping pure Answer Key pages)
  for (const pd of pageData) {
    onProgress?.(pd.pageNum, totalPages, extractedByNumber.size + extractedFallbackList.length);
    if (pd.isPureAnswerKeyPage) continue;

    const { page, pageNum, vp1Height, vp1Width, lines, answerKeyStartY } = pd;

    // Update section labels from any Section heading lines (supports mid-page Section B dividers too)
    const sectionLines = lines
      .filter(l => isSectionHeadingLine(l.text) && (answerKeyStartY === null || l.y < answerKeyStartY))
      .map(l => ({
        yPt: l.y,
        label: l.text.trim(),
        isNumerical: /(integer|numerical|subjective|short\s*answer|write one integer)/i.test(l.text)
      }));

    // Check top-of-page "Write one integer" hint for pages without inline Section headers
    const pageHeaderText = lines.filter(l => l.y < vp1Height * 0.22).map(l => l.text).join(' ');
    const pageIndicatesNumerical = /(write one integer|integer answers|numerical)/i.test(pageHeaderText);

    // Headerless continuation pages (Pages 2+ without repeated banners) start right near the top!
    const headerBottomCandidates = lines
      .filter(l => l.y < vp1Height * 0.24 && isHeaderMetadataLine(l.text))
      .map(l => l.y);
    const firstPageSectionTop =
      pageNum === 1 && sectionLines.length > 0 && sectionLines[0].yPt < vp1Height * 0.22
        ? sectionLines[0].yPt + 12
        : 0;
    const contentTopPt = Math.max(
      headerBottomCandidates.length > 0 ? Math.max(...headerBottomCandidates) + 8 : 20,
      firstPageSectionTop
    );

    const footerTopCandidates = lines
      .filter(l => isFooterLine(l.text, l.y, vp1Height))
      .map(l => l.y);
    let contentBottomPt =
      footerTopCandidates.length > 0
        ? Math.min(...footerTopCandidates) - 10
        : vp1Height * 0.94;
    if (answerKeyStartY !== null) {
      contentBottomPt = Math.min(contentBottomPt, answerKeyStartY - 8);
    }

    const anchors = findQuestionAnchors(lines, contentTopPt - 6, contentBottomPt, vp1Width);

    // Render page at crisp 2x scale
    const vp = page.getViewport({ scale: RENDER_SCALE });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

    // 1. Primary: detect pixel-accurate shaded/pastel card boxes (e.g., Gyansai Binomial PDF)
    const pixelBands = detectPixelCardBands(
      ctx,
      canvas.width,
      canvas.height,
      contentTopPt * RENDER_SCALE,
      contentBottomPt * RENDER_SCALE
    );

    // Verify 1-to-1 alignment between pixel bands and text anchors
    const pixelBandsMatchAnchors =
      pixelBands.length > 0 &&
      (anchors.length === 0 ||
        (pixelBands.length === anchors.length &&
          pixelBands.every(b => {
            const topPt = b.top / RENDER_SCALE;
            const botPt = b.bottom / RENDER_SCALE;
            return anchors.filter(a => a.yPt >= topPt - 6 && a.yPt <= botPt + 6).length === 1;
          })));

    // 2. If pixel detection missed/merged any cards (white-fill bordered cards or plain white PDF),
    // use exact anchor-guided border snapping so ZERO questions are dropped or merged!
    const bands = pixelBandsMatchAnchors
      ? pixelBands
      : anchors.length > 0
      ? buildAnchorGuidedBands(
          ctx,
          canvas.width,
          canvas.height,
          anchors,
          sectionLines.map(s => s.yPt),
          contentTopPt * RENDER_SCALE,
          contentBottomPt * RENDER_SCALE,
          RENDER_SCALE
        )
      : pixelBands;

    const sectionAtY = (yPt: number): { label: string; isNumerical: boolean } => {
      let label = currentSectionLabel;
      let isNum = pageIndicatesNumerical || currentSectionIsNumerical;
      for (const sl of sectionLines) {
        if (sl.yPt <= yPt) {
          label = sl.label;
          isNum = sl.isNumerical || pageIndicatesNumerical;
        }
      }
      return { label, isNumerical: isNum };
    };

    // Update running section state after scanning this page's headings
    if (sectionLines.length > 0) {
      const lastSl = sectionLines[sectionLines.length - 1];
      currentSectionLabel = lastSl.label;
      currentSectionIsNumerical = lastSl.isNumerical;
    } else if (pageIndicatesNumerical) {
      currentSectionIsNumerical = true;
    }

    for (let i = 0; i < bands.length; i++) {
      const band = bands[i];
      const bandTopPt = band.top / RENDER_SCALE;
      const bandBottomPt = band.bottom / RENDER_SCALE;

      const cardLines = lines.filter(l => l.y >= bandTopPt - 2 && l.y <= bandBottomPt + 2);
      const cardText = cardLines.map(l => l.text).join(' ').replace(/\s+/g, ' ').trim();

      const insideAnchor =
        !pixelBandsMatchAnchors && anchors[i]
          ? anchors[i]
          : anchors.find(a => a.yPt >= bandTopPt - 6 && a.yPt <= bandBottomPt + 6);
      const qNum = insideAnchor ? insideAnchor.number : runningQuestionNumber;
      runningQuestionNumber = Math.max(runningQuestionNumber + 1, qNum + 1);

      const sec = sectionAtY(bandTopPt);
      const hasMcqOptions =
        /\(A\)/.test(cardText) && (/\(B\)/.test(cardText) || /\(C\)/.test(cardText));
      const isNumerical = hasMcqOptions ? false : sec.isNumerical || !hasMcqOptions;

      const { dataUrl, width, height } = cropBandToDataUrl(canvas, band);

      const topic = sanitizePdfText(
        insideAnchor?.topic ||
          `${isNumerical ? 'Numerical' : 'Problem'} Q${qNum}`
      );

      const qObj: ExtractedPdfQuestion = {
        id: `pdf-q-${pageNum}-${qNum}-${Math.random().toString(36).slice(2, 6)}`,
        questionNumber: qNum,
        pageNumber: pageNum,
        sectionLabel: sanitizePdfText(sec.label),
        topic,
        type: isNumerical ? 'numerical' : 'single_choice',
        plainText: sanitizePdfText(cardText.replace(/\bAnswer\b/gi, '')),
        imageUrl: dataUrl,
        correctAnswer: answerKeyMap.get(qNum) || '',
        width,
        height
      };

      if (insideAnchor) {
        const prev = extractedByNumber.get(qNum);
        if (!prev || qObj.plainText.length > prev.plainText.length) {
          extractedByNumber.set(qNum, qObj);
        }
      } else {
        extractedFallbackList.push(qObj);
      }
    }

    // Release page canvas memory immediately
    canvas.width = 0;
    canvas.height = 0;
  }

  const extractedQuestions = [
    ...Array.from(extractedByNumber.values()),
    ...extractedFallbackList
  ].sort((a, b) => a.questionNumber - b.questionNumber);

  const autoAnswerCount = extractedQuestions.filter(q => q.correctAnswer.trim().length > 0).length;
  metadata.autoAnswerCount = autoAnswerCount;

  if (!metadata.totalMarks && extractedQuestions.length > 0) {
    metadata.totalMarks = Math.round(extractedQuestions.length * metadata.positiveMarks * 100) / 100;
  }

  onProgress?.(totalPages, totalPages, extractedQuestions.length);

  return {
    metadata,
    questions: extractedQuestions
  };
};

/**
 * Parse mixed MCQ (A-D) and Numerical/Integer answer keys!
 * Accepts:
 *  - Numbered: "1.B 2.D 3.A ... 21.1120 22.701" or "1: B, 2: D, 21: 1120"
 *  - Sequential: "B, D, A, C, ..., 1120, 701, 10, 13, 70"
 */
export const parseMixedAnswerKeys = (
  raw: string,
  items: Pick<ExtractedPdfQuestion, 'questionNumber' | 'type'>[]
): Map<number, string> => {
  const result = new Map<number, string>();
  const trimmed = (raw || '').trim();
  if (!trimmed) return result;

  const numberedRegex = /(?:^|[\s,;|\n])Q?(\d{1,3})\s*[.):\-=]\s*(-?\d+(?:\.\d+)?|[A-Da-d])\b/g;
  const numberedMatches: { num: number; ans: string }[] = [];
  let match: RegExpExecArray | null;
  while ((match = numberedRegex.exec(trimmed)) !== null) {
    const num = Number(match[1]);
    const val = match[2].trim();
    numberedMatches.push({
      num,
      ans: /^[A-Da-d]$/.test(val) ? val.toUpperCase() : val
    });
  }

  if (numberedMatches.length >= 2) {
    numberedMatches.forEach(({ num, ans }) => {
      result.set(num, ans);
    });
    return result;
  }

  const tokens = trimmed
    .split(/[\s,;|/\n]+/)
    .map(t => t.trim())
    .filter(t => /^([A-Da-d]|-?\d+(?:\.\d+)?)$/.test(t));

  tokens.forEach((tok, idx) => {
    const item = items[idx];
    if (!item) return;
    result.set(item.questionNumber, /^[A-Da-d]$/.test(tok) ? tok.toUpperCase() : tok);
  });

  return result;
};
