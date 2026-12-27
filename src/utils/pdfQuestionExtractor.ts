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
  return /(correct\s*\+?\d|incorrect\s*[−–-]?\d|blank\s*\d|roll\s*no\.?|write one (?:letter|integer)|assume\s*x\s*.*where needed|minutes\s+\d+\s+questions|\d+\s+marks)/i.test(
    text
  );
};

const isFooterLine = (text: string, yPt: number, pageHeightPt: number): boolean => {
  if (yPt < pageHeightPt * 0.87) return false;
  return /(\d+\s*\/\s*\d+$|opp\.|road|nagar|address|center|classes|academy|page\s+\d+)/i.test(
    text
  ) || yPt > pageHeightPt * 0.91;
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
  const qCountMatch = fullTopText.match(/(\d+)\s*questions/i);
  const posMatch = fullTopText.match(/correct\s*\+?\s*(\d+(?:\.\d+)?)/i);
  const negMatch = fullTopText.match(/incorrect\s*[−–-]?\s*(\d+(?:\.\d+)?)/i);

  let examCategory = 'JEE Mains';
  if (/mht[\s-]*cet|\bcet\b/i.test(fullTopText)) examCategory = 'MHT-CET';
  else if (/jee\s*adv|advanced/i.test(fullTopText)) examCategory = 'JEE Advanced';
  else if (/\bneet\b/i.test(fullTopText)) examCategory = 'NEET';
  else if (/jee\s*main/i.test(fullTopText)) examCategory = 'JEE Mains';

  // Extract chapter/paper title cleanly (e.g. "Binomial Theorem")
  let title = '';
  for (const line of topLines) {
    if (line.y > pageHeightPt * 0.14) break;
    // Take left-side items (skip right-side labels like "JEE MAIN PRACTICE TEST" / "Section A / Single correct")
    const leftText = line.items
      .filter(it => it.x < 340)
      .map(it => it.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!leftText) continue;
    if (/gyansai|maths iit center|gurukul|institute|classes|academy/i.test(leftText)) continue;
    if (isHeaderMetadataLine(leftText)) continue;
    if (/^(name|date|roll)/i.test(leftText)) continue;
    title = leftText;
    break;
  }

  return {
    title: sanitizePdfText(title || cleanTitleFromFileName(fileName) || 'Imported PDF Test'),
    examCategory,
    durationMinutes: durationMatch ? Number(durationMatch[1]) : 60,
    totalMarks: marksMatch ? Number(marksMatch[1]) : 100,
    positiveMarks: posMatch ? Number(posMatch[1]) : 4,
    negativeMarks: negMatch ? (Number(negMatch[1]) === 0 ? 0 : -Math.abs(Number(negMatch[1]))) : -1,
    declaredQuestionCount: qCountMatch ? Number(qCountMatch[1]) : 0,
    pageCount,
    fileName
  };
};

const detectSectionOnPage = (lines: TextLine[], pageHeightPt: number): { label: string; isNumerical: boolean } => {
  const headerText = lines
    .filter(l => l.y < pageHeightPt * 0.23)
    .map(l => l.text)
    .join(' ');
  const sectionMatch = headerText.match(/(Section\s+[A-Z]\s*\/\s*[^0-9]+?)(?:\s+\d+\s+min|\s+Name|$)/i);
  const label = sectionMatch ? sectionMatch[1].trim() : '';
  const isNumerical = /(integer|numerical|subjective|short\s*answer|write one integer)/i.test(headerText);
  return {
    label: label || (isNumerical ? 'Section B / Integer answers' : 'Section A / Single correct'),
    isNumerical
  };
};

const findQuestionAnchors = (
  lines: TextLine[],
  minYPt: number,
  maxYPt: number,
  pageWidthPt: number
): { number: number; topic: string; yPt: number }[] => {
  const anchors: { number: number; topic: string; yPt: number }[] = [];

  for (const line of lines) {
    if (line.y < minYPt || line.y > maxYPt) continue;
    if (line.minX > pageWidthPt * 0.22) continue;

    // Exclude lines that are clearly options or Answer lines
    if (/^\([A-D1-4]\)|^answer\b/i.test(line.text)) continue;

    // Match left-side items near the start of the question card (e.g. "01 General term", "Q1. Algebra", "12) Remainder")
    const leftPart = line.items
      .filter(it => it.x < pageWidthPt * 0.72)
      .map(it => it.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    const m = leftPart.match(/^(?:(Q\.?\s*)(\d{1,3})|(\d{1,3})([.):]))(?:\s+)(.*)$/i)
      || leftPart.match(/^(\d{1,3})\s+([A-Za-z][A-Za-z0-9\s,'’&\-/()]*)$/);
    if (!m) continue;

    const isExplicit = leftPart.match(/^(?:Q\.?\s*(\d{1,3})|(\d{1,3})[.):])\s*(.*)$/i);
    const num = isExplicit ? Number(isExplicit[1] || isExplicit[2]) : Number(m[1]);
    const rest = (isExplicit ? (isExplicit[3] || '') : (m[2] || ''))
      .replace(/\banswer\b.*$/i, '')
      .trim();

    if (!Number.isFinite(num) || num <= 0 || num > 300) continue;

    // Guard against stray numbers like "60 minutes", "10 10 - r", "8 r - 1", or fraction denominators "10 9 9"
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
 * directly from the rendered page canvas. Handles ultra-light pastel card fills
 * like rgb(249,252,252) and thin 0.5pt borders without merging separate cards.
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
      // Any pixel even slightly off pure white catches light tinted question cards
      if (r < 254 || g < 254 || b < 254) tinted++;
      if (r < 236 || g < 236 || b < 236) bordered++;
    }
    if (tinted / sampledCols >= 0.42 || bordered / sampledCols >= 0.52) {
      isCardRow[row] = 1;
    }
  }

  // Group consecutive card rows, bridging tiny 1-2px gaps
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

  // Refine left/right crop bounds around each card box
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
 * Fallback splitter when a PDF has no shaded/bordered boxes:
 * detects clean whitespace gaps around text-anchor question starts.
 */
const buildFallbackBandsFromAnchors = (
  anchors: { number: number; topic: string; yPt: number }[],
  contentTopPx: number,
  contentBottomPx: number,
  width: number,
  scale: number
): PixelBand[] => {
  if (anchors.length === 0) return [];
  const left = Math.floor(width * 0.04);
  const right = Math.ceil(width * 0.96);
  return anchors.map((anchor, idx) => {
    const top = Math.max(contentTopPx, Math.floor(anchor.yPt * scale - 22));
    const nextTop =
      idx + 1 < anchors.length
        ? Math.floor(anchors[idx + 1].yPt * scale - 18)
        : contentBottomPx;
    return {
      top,
      bottom: Math.min(contentBottomPx, Math.max(top + 60, nextTop)),
      left,
      right
    };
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

  const extractedQuestions: ExtractedPdfQuestion[] = [];
  let runningQuestionNumber = 1;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages, extractedQuestions.length);

    const page = await pdfDoc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: RENDER_SCALE });

    const textContent = await page.getTextContent();
    const lines = groupItemsIntoLines(textContent.items as any[], vp1.height);

    if (pageNum === 1) {
      metadata = parseMetadataFromPage1(lines, vp1.height, totalPages, file.name);
    }

    const sectionInfo = detectSectionOnPage(lines, vp1.height);

    // Calculate clean vertical content zone (below header instructions, above footer)
    const headerBottomCandidates = lines
      .filter(l => l.y < vp1.height * 0.25 && isHeaderMetadataLine(l.text))
      .map(l => l.y);
    const contentTopPt =
      headerBottomCandidates.length > 0
        ? Math.max(...headerBottomCandidates) + 12
        : vp1.height * 0.14;

    const footerTopCandidates = lines
      .filter(l => isFooterLine(l.text, l.y, vp1.height))
      .map(l => l.y);
    const contentBottomPt =
      footerTopCandidates.length > 0
        ? Math.min(...footerTopCandidates) - 14
        : vp1.height * 0.92;

    const anchors = findQuestionAnchors(lines, contentTopPt - 4, contentBottomPt, vp1.width);

    // Render page at crisp 2x scale
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;

    // 1. Primary: detect pixel-accurate card boxes (handles tinted & bordered question cards)
    let bands = detectPixelCardBands(
      ctx,
      canvas.width,
      canvas.height,
      contentTopPt * RENDER_SCALE,
      contentBottomPt * RENDER_SCALE
    );

    // 2. If any detected band contains 2+ question anchors (no whitespace gap between boxes), split it
    if (bands.length > 0 && anchors.length > bands.length) {
      const refined: PixelBand[] = [];
      for (const band of bands) {
        const bandTopPt = band.top / RENDER_SCALE;
        const bandBottomPt = band.bottom / RENDER_SCALE;
        const insideAnchors = anchors.filter(a => a.yPt >= bandTopPt - 4 && a.yPt <= bandBottomPt - 10);
        if (insideAnchors.length > 1) {
          insideAnchors.forEach((a, i) => {
            const subTop = i === 0 ? band.top : Math.max(band.top, Math.floor(a.yPt * RENDER_SCALE - 18));
            const subBottom =
              i + 1 < insideAnchors.length
                ? Math.min(band.bottom, Math.floor(insideAnchors[i + 1].yPt * RENDER_SCALE - 14))
                : band.bottom;
            if (subBottom - subTop >= 42) {
              refined.push({ ...band, top: subTop, bottom: subBottom });
            }
          });
        } else {
          refined.push(band);
        }
      }
      bands = refined;
    }

    // 3. Fallback: if no boxes detected (plain white PDF), split by question-number text anchors
    if (bands.length === 0 && anchors.length > 0) {
      bands = buildFallbackBandsFromAnchors(
        anchors,
        contentTopPt * RENDER_SCALE,
        contentBottomPt * RENDER_SCALE,
        canvas.width,
        RENDER_SCALE
      );
    }

    // Extract every detected question card on this page
    for (const band of bands) {
      const bandTopPt = band.top / RENDER_SCALE;
      const bandBottomPt = band.bottom / RENDER_SCALE;

      const cardLines = lines.filter(l => l.y >= bandTopPt - 2 && l.y <= bandBottomPt + 2);
      const cardText = cardLines.map(l => l.text).join(' ').replace(/\s+/g, ' ').trim();

      const insideAnchor = anchors.find(a => a.yPt >= bandTopPt - 4 && a.yPt <= bandBottomPt + 4);
      const qNum = insideAnchor ? insideAnchor.number : runningQuestionNumber;
      runningQuestionNumber = Math.max(runningQuestionNumber + 1, qNum + 1);

      const hasMcqOptions =
        /\(A\)/.test(cardText) && (/\(B\)/.test(cardText) || /\(C\)/.test(cardText));
      const isNumerical = sectionInfo.isNumerical || !hasMcqOptions;

      const { dataUrl, width, height } = cropBandToDataUrl(canvas, band);

      const topic = sanitizePdfText(
        insideAnchor?.topic ||
        `${sectionInfo.isNumerical ? 'Numerical' : 'Problem'} Q${qNum}`
      );

      extractedQuestions.push({
        id: `pdf-q-${pageNum}-${qNum}-${Math.random().toString(36).slice(2, 6)}`,
        questionNumber: qNum,
        pageNumber: pageNum,
        sectionLabel: sanitizePdfText(sectionInfo.label),
        topic,
        type: isNumerical ? 'numerical' : 'single_choice',
        plainText: sanitizePdfText(cardText.replace(/\bAnswer\b/gi, '')),
        imageUrl: dataUrl,
        correctAnswer: '',
        width,
        height
      });
    }

    // Clean up page canvas memory
    canvas.width = 0;
    canvas.height = 0;
  }

  // Sort by question number cleanly while preserving order if duplicate numbers occur
  extractedQuestions.sort((a, b) => a.questionNumber - b.questionNumber);

  // Fill total marks if PDF didn't declare it
  if (!metadata.totalMarks && extractedQuestions.length > 0) {
    metadata.totalMarks = extractedQuestions.length * metadata.positiveMarks;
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

  // Check if numbered format (e.g. "1.B", "21: 1120", "Q5-C")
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

  // Fallback: sequential list separated by commas, spaces, semicolons, or newlines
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
