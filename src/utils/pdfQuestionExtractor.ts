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
  return /(correct\s*\+?\d|incorrect\s*[−–-]?\d|blank\s*\d|roll\s*no\.?|write one (?:letter|integer)|assume\s*x\s*.*where needed|minutes\s+\d+\s+questions|\d+\s+marks|no\s+negative\s+marking|chapter\s+labels?\s+removed|total\s*marks\s*[:\-]?\s*\d+|hours?\s*[:\-]?\s*\d+|subjects?\s*[:\-]|date\s*[:\-]\s*\d)/i.test(
    text
  );
};

const isFooterLine = (
  text: string,
  yPt: number,
  pageHeightPt: number,
  minXPt = 0,
  pageWidthPt = 600
): boolean => {
  if (yPt < pageHeightPt * 0.88) return false;
  const trimmed = text.trim();
  // Explicit footer text (page numbers, institute address, footer separators)
  if (
    /(\bpage\s+\d+(?:\s+of\s+\d+)?\b|^\d+\s*\/\s*\d+$|\d+\s*\/\s*\d+$|opp\.|road|nagar|address|classes|academy)/i.test(
      trimmed
    )
  ) {
    return true;
  }
  // Standalone centered page number at the very bottom (e.g., "1", "2", "3", "4", "5" at y=838/842)
  if (
    yPt >= pageHeightPt * 0.955 &&
    /^\d{1,3}$/.test(trimmed) &&
    minXPt >= pageWidthPt * 0.35 &&
    minXPt <= pageWidthPt * 0.65
  ) {
    return true;
  }
  // Only cut off unknown text if it's practically glued to the bottom edge (> 98.2%)
  return yPt > pageHeightPt * 0.982;
};

const isSectionHeadingLine = (text: string): boolean => {
  const t = text.trim();
  return /^(?:[A-Za-z0-9\s\-–/()]+[-–:]\s*)?section\s+[A-Z]\b/i.test(t);
};

const hasMcqOptionMarkers = (text: string): boolean => {
  const hasA = /(?:^|[\s])(?:\(A\)|A\))(?:\s|$)/.test(text);
  const hasB = /(?:^|[\s])(?:\(B\)|B\))(?:\s|$)/.test(text);
  const hasC = /(?:^|[\s])(?:\(C\)|C\))(?:\s|$)/.test(text);
  const hasD = /(?:^|[\s])(?:\(D\)|D\))(?:\s|$)/.test(text);
  return hasA && (hasB || hasC || hasD);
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

  const durationMinMatch = fullTopText.match(/(\d+)\s*(?:min|mins|minutes)/i);
  const durationHrMatch = fullTopText.match(/hours?\s*[:\-]?\s*(\d+(?:\.\d+)?)(?:\s*(?:hrs?|hours?))?/i);
  const durationHrsStandalone = fullTopText.match(/(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)\b/i);
  const marksMatch = fullTopText.match(/(?:total\s*)?marks?\s*[:\-]?\s*(\d+)/i) || fullTopText.match(/(\d+)\s*marks/i);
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
  } else if (examCategory === 'MHT-CET') {
    negativeMarks = 0;
  }

  let durationMinutes = 60;
  if (durationMinMatch) {
    durationMinutes = Number(durationMinMatch[1]);
  } else if (durationHrMatch) {
    durationMinutes = Math.round(Number(durationHrMatch[1]) * 60);
  } else if (durationHrsStandalone) {
    durationMinutes = Math.round(Number(durationHrsStandalone[1]) * 60);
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
    if (/gyansai|maths i[il]t center|gurukul|institute|classes|academy/i.test(leftText)) continue;
    if (isHeaderMetadataLine(leftText)) continue;
    if (isSectionHeadingLine(leftText)) continue;
    if (/^(name|date|roll|subjects?)/i.test(leftText)) continue;
    title = leftText;
    break;
  }

  return {
    title: sanitizePdfText(title || cleanTitleFromFileName(fileName) || 'Imported PDF Test'),
    examCategory,
    durationMinutes,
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
    if (!t || /^(?:q\.?\s*no\.?|question|ans(?:wer)?|key|hints?|page\s+\d+|sr\.?\s*no)/i.test(t)) {
      // Allow rows that start with e.g. "Q1 (B)" even though they start with Q
      if (!/^Q\s*\d+/i.test(t)) continue;
    }

    // 1. Multi-column answer key rows (e.g. "1. A   11. C   21. B   31. D   41. A" or "1 (B)  2 (D)  3 (A)")
    const multiPairRegex =
      /(?:^|[\s,|;\t])Q?\.?\s*(\d{1,3})\s*(?:[.):\-=,\t]+|\s+)\s*\(?([A-Da-d])\)?(?=\s|$|[,;|])/g;
    const foundPairs: { num: number; ans: string }[] = [];
    let pm: RegExpExecArray | null;
    while ((pm = multiPairRegex.exec(t)) !== null) {
      const num = Number(pm[1]);
      if (Number.isFinite(num) && num > 0 && num <= 300) {
        foundPairs.push({ num, ans: pm[2].toUpperCase() });
      }
    }
    if (foundPairs.length >= 2) {
      for (const p of foundPairs) outMap.set(p.num, p.ans);
      continue;
    }

    // 2. Single-row MCQ (e.g. "Q1 (B) ...", "1. B", "12) C", "Q12 B ...", "1 - D", "1  B")
    const m = t.match(/^Q?\.?\s*(\d{1,3})\.?\s*(?:[):\-=,\t]\s*|\s+)\(?([A-Da-d])\)?(?:\s|$|[,;|])/);
    if (m) {
      const num = Number(m[1]);
      if (Number.isFinite(num) && num > 0 && num <= 300) {
        outMap.set(num, m[2].toUpperCase());
        continue;
      }
    }

    // 3. Numerical / integer answer rows (e.g. "Q21 1120", "21. 1120", "22: 701", "23 - 10")
    const numAns = t.match(/^Q?\.?\s*(\d{1,3})\s*(?:[.):\-=,\t]\s*|\s+)(-?\d+(?:\.\d+)?)(?:\s|$|[,;|])/);
    if (numAns && (/^Q\s*\d/i.test(t) || /[.):\-=,\t]/.test(t.slice(0, 8)))) {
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
    if (/^(?:\([A-D1-4]\)|[A-D]\)|answer\b|section\s+[A-Z]\b)/i.test(line.text)) continue;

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
  scale: number,
  isBorderlessLayout = false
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

  // Detect real dark ink (ignoring pale gray/tinted center watermarks)
  const rowHasDarkInk = (y: number): boolean => {
    if (y < 0 || y >= height) return false;
    const rowOff = y * width * 4;
    let ink = 0;
    for (let x = Math.floor(width * 0.03); x < Math.ceil(width * 0.97); x += stepX) {
      const idx = rowOff + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      // Dark text/lines/diagrams (ignores pale watermark ~210-245)
      if (r < 175 || g < 175 || b < 175) ink++;
    }
    return ink >= 2;
  };

  const leftFallback = isBorderlessLayout ? Math.floor(width * 0.02) : Math.floor(width * 0.04);
  const rightFallback = isBorderlessLayout ? Math.ceil(width * 0.98) : Math.ceil(width * 0.96);

  return anchors.map((anchor, idx) => {
    const anchorYPx = Math.floor(anchor.yPt * scale);
    const prevAnchorYPx = idx > 0 ? Math.floor(anchors[idx - 1].yPt * scale) : Math.floor(contentTopPx);
    const nextAnchorYPx =
      idx + 1 < anchors.length
        ? Math.floor(anchors[idx + 1].yPt * scale)
        : Math.floor(contentBottomPx);

    // Stop cleanly before any Section B divider line between this question and the next
    const dividerAfter = sectionDividersYPt.find(
      dy => dy > anchor.yPt + 12 && (idx + 1 >= anchors.length || dy < anchors[idx + 1].yPt)
    );
    const maxBottomPx =
      dividerAfter !== undefined
        ? Math.min(Math.floor(contentBottomPx), Math.floor((dividerAfter - 10) * scale))
        : idx + 1 < anchors.length
        ? Math.min(Math.floor(contentBottomPx), nextAnchorYPx - (isBorderlessLayout ? Math.floor(11 * scale) : 16))
        : Math.floor(contentBottomPx);

    const dividerBefore = [...sectionDividersYPt]
      .reverse()
      .find(dy => dy < anchor.yPt - 6 && (idx === 0 || dy > anchors[idx - 1].yPt));
    const minTopPx =
      dividerBefore !== undefined
        ? Math.max(Math.floor(contentTopPx), Math.floor((dividerBefore + 10) * scale))
        : Math.max(
            Math.floor(contentTopPx),
            idx === 0 ? Math.floor(contentTopPx) : Math.floor((prevAnchorYPx + anchorYPx) / 2)
          );

    // Generous top pad on borderless PDFs so raised fractions/integral limits/exponents never clip
    let top = Math.max(minTopPx, anchorYPx - Math.floor((isBorderlessLayout ? 13 : 18) * scale));
    let foundTopBorder = false;

    if (!isBorderlessLayout) {
      const topSearchStart = Math.max(minTopPx, anchorYPx - Math.floor(30 * scale));
      for (let y = anchorYPx - 8; y >= topSearchStart; y--) {
        if (rowBorderRatio(y) >= 0.62) {
          top = Math.max(0, y - 4);
          foundTopBorder = true;
          break;
        }
      }
    } else {
      // On borderless layouts, look slightly upward for raised math (e.g. numerator above Q-number)
      // stopping at the nearest clean white gap above the line.
      const scanTopLimit = Math.max(minTopPx, anchorYPx - Math.floor(18 * scale));
      let blankStreak = 0;
      for (let y = anchorYPx - 4; y >= scanTopLimit; y--) {
        if (!rowHasDarkInk(y)) {
          blankStreak++;
          if (blankStreak >= 5) {
            top = Math.max(minTopPx, y + 2);
            break;
          }
        } else {
          blankStreak = 0;
          top = Math.max(minTopPx, y - 3);
        }
      }
    }

    let bottom = Math.min(maxBottomPx, Math.max(top + 48, maxBottomPx - 2));
    let foundBorder = false;

    if (!isBorderlessLayout && foundTopBorder) {
      const borderSearchEnd = Math.min(height - 1, maxBottomPx);
      const borderSearchStart = Math.max(top + 48, borderSearchEnd - Math.floor(34 * scale));
      for (let y = borderSearchEnd; y >= borderSearchStart; y--) {
        if (rowBorderRatio(y) >= 0.62) {
          bottom = Math.min(height, y + 5);
          foundBorder = true;
          break;
        }
      }
    }

    if (!foundBorder) {
      // Trim trailing blank white rows (ignoring pale watermarks!) cleanly above next question
      let lastInk = Math.min(height - 1, top + 56);
      const scanEnd = Math.min(height - 1, maxBottomPx);
      for (let y = scanEnd; y >= Math.min(scanEnd, top + 28); y--) {
        if (rowHasDarkInk(y)) {
          lastInk = y;
          break;
        }
      }
      bottom = Math.min(height, Math.max(top + 40, lastInk + Math.floor(6 * scale)));
    }

    // Refine left/right border only for bordered card layouts
    let left = leftFallback;
    let right = rightFallback;
    if (!isBorderlessLayout) {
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

/**
 * Vertically stitch a continuation crop (e.g., options A–D wrapped onto the top of the next page)
 * onto an existing question card data URL.
 */
const stitchDataUrlVertically = async (
  topDataUrl: string,
  bottomCanvas: HTMLCanvasElement,
  bottomBand: PixelBand
): Promise<{ dataUrl: string; width: number; height: number }> => {
  const topImg = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = topDataUrl;
  });

  const bottomCropW = Math.max(10, Math.round(bottomBand.right - bottomBand.left));
  const bottomCropH = Math.max(10, Math.round(bottomBand.bottom - bottomBand.top));
  const outW = topImg.naturalWidth || topImg.width || 1000;
  const scaleFactor = outW / bottomCropW;
  const bottomOutH = Math.round(bottomCropH * scaleFactor);
  const gap = 8;
  const outH = (topImg.naturalHeight || topImg.height) + gap + bottomOutH;

  const stitched = document.createElement('canvas');
  stitched.width = outW;
  stitched.height = outH;
  const ctx = stitched.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(topImg, 0, 0, outW, topImg.naturalHeight || topImg.height);
    ctx.drawImage(
      bottomCanvas,
      bottomBand.left,
      bottomBand.top,
      bottomCropW,
      bottomCropH,
      0,
      (topImg.naturalHeight || topImg.height) + gap,
      outW,
      bottomOutH
    );
  }

  let dataUrl = '';
  try {
    dataUrl = stitched.toDataURL('image/webp', 0.9);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = stitched.toDataURL('image/png');
    }
  } catch {
    dataUrl = stitched.toDataURL('image/png');
  }
  return { dataUrl, width: outW, height: outH };
};

/**
 * Detect whether a page uses real horizontal bordered question cards (as opposed to borderless text on white).
 */
const detectHasCardBorders = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  anchors: QuestionAnchor[],
  scale: number
): boolean => {
  if (anchors.length === 0) return false;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const sampleStartX = Math.floor(width * 0.08);
  const sampleEndX = Math.floor(width * 0.92);
  const stepX = 4;
  const sampledCols = Math.max(1, Math.floor((sampleEndX - sampleStartX) / stepX));

  let borderedAnchors = 0;
  for (const a of anchors) {
    const ay = Math.floor(a.yPt * scale);
    const topStart = Math.max(0, ay - Math.floor(30 * scale));
    let found = false;
    for (let y = ay - 8; y >= topStart; y--) {
      const rowOff = y * width * 4;
      let nonWhite = 0;
      for (let x = sampleStartX; x < sampleEndX; x += stepX) {
        const idx = rowOff + x * 4;
        if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) nonWhite++;
      }
      if (nonWhite / sampledCols >= 0.72) {
        found = true;
        break;
      }
    }
    if (found) borderedAnchors++;
  }
  return borderedAnchors >= Math.max(2, Math.ceil(anchors.length * 0.6));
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
  let lastExtractedQuestion: ExtractedPdfQuestion | null = null;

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
        ? sectionLines[0].yPt + 14
        : 0;
    const contentTopPt = Math.max(
      headerBottomCandidates.length > 0 ? Math.max(...headerBottomCandidates) + 8 : 14,
      firstPageSectionTop
    );

    const footerTopCandidates = lines
      .filter(l => isFooterLine(l.text, l.y, vp1Height, l.minX, vp1Width))
      .map(l => l.y);
    let contentBottomPt =
      footerTopCandidates.length > 0
        ? Math.min(...footerTopCandidates) - 6
        : vp1Height * 0.975;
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

    // Cross-page continuation stitching!
    // If the previous page's last question had NO options yet (e.g. Q23 stem at bottom of page 2,
    // options "A) 0.05 B) 5 C) 0.5 D) 0.005" at the top of page 3), stitch them together into ONE card.
    if (
      lastExtractedQuestion &&
      !hasMcqOptionMarkers(lastExtractedQuestion.plainText) &&
      anchors.length > 0 &&
      anchors[0].yPt > contentTopPt + 14
    ) {
      const preAnchorLines = lines.filter(l => l.y >= contentTopPt - 6 && l.y < anchors[0].yPt - 8);
      const preAnchorText = preAnchorLines.map(l => l.text).join(' ').replace(/\s+/g, ' ').trim();
      if (preAnchorText.length > 0 && hasMcqOptionMarkers(preAnchorText)) {
        const optionLines = preAnchorLines.filter(l =>
          /(?:^|[\s])(?:\([A-D]\)|[A-D]\))(?:\s|$)/.test(l.text)
        );
        const lastOptY =
          optionLines.length > 0
            ? Math.max(...optionLines.map(l => l.y))
            : anchors[0].yPt - 18;
        const contBottomPt = Math.min(anchors[0].yPt - 12, lastOptY + 8);
        const contBand: PixelBand = {
          top: Math.max(0, Math.floor((contentTopPt - 4) * RENDER_SCALE)),
          bottom: Math.min(canvas.height, Math.floor(contBottomPt * RENDER_SCALE)),
          left: Math.floor(canvas.width * 0.02),
          right: Math.ceil(canvas.width * 0.98)
        };
        if (contBand.bottom - contBand.top >= 18) {
          try {
            const stitched = await stitchDataUrlVertically(
              lastExtractedQuestion.imageUrl,
              canvas,
              contBand
            );
            lastExtractedQuestion.imageUrl = stitched.dataUrl;
            lastExtractedQuestion.width = stitched.width;
            lastExtractedQuestion.height = stitched.height;
            lastExtractedQuestion.plainText = sanitizePdfText(
              `${lastExtractedQuestion.plainText} ${preAnchorText}`
            );
            lastExtractedQuestion.type = 'single_choice';
          } catch {
            // Keep existing single-page crop if stitching fails
          }
        }
      }
    }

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

    // 2. Determine whether the page uses bordered white cards or borderless plain-text layout
    const isBorderlessLayout =
      !pixelBandsMatchAnchors &&
      anchors.length > 0 &&
      !detectHasCardBorders(ctx, canvas.width, canvas.height, anchors, RENDER_SCALE);

    // 3. Use exact anchor-guided border/gap snapping so ZERO questions are dropped or merged!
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
          RENDER_SCALE,
          isBorderlessLayout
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
      const hasMcqOptions = hasMcqOptionMarkers(cardText);
      const isNumerical = hasMcqOptions ? false : sec.isNumerical || !hasMcqOptions;

      const { dataUrl, width, height } = cropBandToDataUrl(canvas, band);

      const topic = sanitizePdfText(
        insideAnchor?.topic || `${isNumerical ? 'Numerical' : 'Problem'} Q${qNum}`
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
          lastExtractedQuestion = qObj;
        }
      } else {
        extractedFallbackList.push(qObj);
        lastExtractedQuestion = qObj;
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

const preprocessCanvasForOcr = (
  source: HTMLImageElement | HTMLCanvasElement
): HTMLCanvasElement => {
  const srcW =
    source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH =
    source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

  // Upscale smaller screenshots so digits/letters (1, 7, A, B, C, D) are crisp for Tesseract
  let targetW = srcW;
  if (srcW > 0 && srcW < 1400) {
    targetW = Math.min(2200, Math.round(srcW * (1800 / srcW)));
  } else if (srcW > 2400) {
    targetW = 2400;
  }
  const scale = srcW > 0 ? targetW / srcW : 1;
  const outW = Math.max(10, Math.round(srcW * scale));
  const outH = Math.max(10, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, outW, outH);

  // Convert to high-contrast grayscale to eliminate table tints, paper shadows & JPEG noise
  const imgData = ctx.getImageData(0, 0, outW, outH);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    let v = lum;
    if (lum > 200) v = 255;
    else if (lum < 120) v = Math.max(0, lum * 0.65);
    else v = Math.round(((lum - 120) / 80) * 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
};

const normalizeOcrAnswerLine = (raw: string): string => {
  return raw
    .replace(/[|¦│┃\[\]{}]/g, ' ')
    .replace(/[—–−]/g, '-')
    .replace(/[•·]/g, ' ')
    .replace(/\b[lI](?=\s*[.):\-=,])/g, '1')
    .replace(/(\d)[lI](?=\s*[.):\-=,])/g, '$11')
    .replace(/\bO(?=\s*[.):\-=,])/gi, '0')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Parse OCR text from Answer Key images / scanned PDFs.
 * Supports:
 *  - Multi-column rows: "1. A  11. C  21. B  31. D  41. A"
 *  - Horizontal paired table rows:
 *      Q.No: 1 2 3 4 5 6 7 8 9 10
 *      Ans : A C B D A B C D A B
 *  - Single-column tables: "1) B", "Q1 (A)", "21: 1120"
 */
export const parseOcrAnswerKeyText = (rawText: string): Map<number, string> => {
  const out = new Map<number, string>();
  const rawLines = (rawText || '')
    .split(/\r?\n/)
    .map(l => normalizeOcrAnswerLine(l))
    .filter(Boolean);

  // Strategy 1: Standard row-based single & multi-column answer key extraction
  const lineObjs: TextLine[] = rawLines.map((text, i) => ({
    y: i * 10,
    minX: 0,
    maxX: 500,
    text,
    items: [{ x: 0, y: i * 10, str: text }]
  }));
  parseAnswerKeyRowsFromLines(lineObjs, 0, out);

  // Strategy 2: Horizontal paired table rows (e.g. row of question numbers followed by row of A/B/C/D)
  for (let i = 0; i < rawLines.length - 1; i++) {
    const cleanedQ = rawLines[i].replace(/^(?:q\.?\s*no\.?|que\.?|sr\.?\s*no\.?|question)\s*[:.\-]?\s*/i, '');
    const qTokens = cleanedQ.split(/\s+/).filter(Boolean);
    const allNums =
      qTokens.length >= 4 &&
      qTokens.every(t => /^\d{1,3}$/.test(t) && Number(t) >= 1 && Number(t) <= 300);
    if (!allNums) continue;

    const cleanedA = rawLines[i + 1].replace(/^(?:ans(?:wer)?\.?|key)\s*[:.\-]?\s*/i, '');
    const aTokens = cleanedA
      .split(/\s+/)
      .map(t => t.replace(/^\(([A-Da-d])\)$/, '$1').replace(/[.,;:)]$/, ''))
      .filter(Boolean);
    const allValidAns =
      aTokens.length >= 3 &&
      aTokens.every(t => /^([A-Da-d]|-?\d+(?:\.\d+)?)$/.test(t));

    if (allValidAns && Math.abs(qTokens.length - aTokens.length) <= 2) {
      const pairCount = Math.min(qTokens.length, aTokens.length);
      for (let k = 0; k < pairCount; k++) {
        const qNum = Number(qTokens[k]);
        const ans = aTokens[k];
        if (!out.has(qNum)) {
          out.set(qNum, /^[A-Da-d]$/.test(ans) ? ans.toUpperCase() : ans);
        }
      }
      i++;
    }
  }

  // Strategy 3: Permissive fallback for compact OCR pairs like "1A 2B 3C" or "Q1-B"
  const compactRegex = /(?:^|\s)Q?\.?(\d{1,3})\s*[-.):=\s]?\s*\(?([A-Da-d])\)?(?=\s|$|[,;|])/g;
  const compactMatches: { num: number; ans: string }[] = [];
  let cm: RegExpExecArray | null;
  const joined = rawLines.join(' ');
  while ((cm = compactRegex.exec(joined)) !== null) {
    const num = Number(cm[1]);
    if (num >= 1 && num <= 300) {
      compactMatches.push({ num, ans: cm[2].toUpperCase() });
    }
  }
  if (compactMatches.length >= 3) {
    for (const p of compactMatches) {
      if (!out.has(p.num)) out.set(p.num, p.ans);
    }
  }

  return out;
};

const runOcrOnCanvas = async (
  canvas: HTMLCanvasElement,
  onProgress?: (status: string, pct: number) => void,
  label = 'answer key'
): Promise<string> => {
  const Tesseract = await import('tesseract.js');
  const worker = await Tesseract.createWorker('eng', 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(`Reading ${label}...`, Math.round(15 + m.progress * 75));
      } else if (m.status === 'loading language traineddata') {
        onProgress?.(`Preparing text reader for ${label}...`, 10);
      }
    }
  });

  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz().,:-=|/ ',
      preserve_interword_spaces: '1'
    });
    const first = await worker.recognize(canvas);
    const firstText = first?.data?.text || '';
    const firstParsed = parseOcrAnswerKeyText(firstText);
    if (firstParsed.size >= 5) {
      return firstText;
    }

    // Retry with sparse-text mode for wide multi-column grids / spaced screenshots
    onProgress?.(`Re-scanning ${label} grid...`, 92);
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT
    });
    const second = await worker.recognize(canvas);
    return `${firstText}\n${second?.data?.text || ''}`;
  } finally {
    await worker.terminate();
  }
};

/**
 * Extract an answer key map (questionNumber -> "A"|"B"|"C"|"D" or integer string)
 * from a standalone Answer Key PDF (vector OR scanned), Image (PNG/JPG/WebP), TXT, or CSV file.
 * Supports:
 *  - Single-column tables: "1. B", "Q1 (B)", "1) C", "1 - D", "21: 1120"
 *  - Multi-column answer grids: "1 A  11 C  21 B  31 D  41 A"
 *  - Paired horizontal table rows (Q.No row above Ans row)
 *  - Sequential lists: "A, B, C, D, ..."
 */
export const extractAnswerKeyFromFile = async (
  file: File,
  onProgress?: (status: string, pct: number) => void
): Promise<{
  answers: Map<number, string>;
  count: number;
  fileName: string;
  previewUrl?: string;
  usedOcr?: boolean;
}> => {
  const answers = new Map<number, string>();
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const isImage =
    file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);

  if (isImage) {
    onProgress?.('Loading answer key image...', 5);
    const previewUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = previewUrl;
    });
    const prepCanvas = preprocessCanvasForOcr(img);
    const ocrText = await runOcrOnCanvas(prepCanvas, onProgress, 'answer key image');
    prepCanvas.width = 0;
    prepCanvas.height = 0;

    const parsed = parseOcrAnswerKeyText(ocrText);
    onProgress?.('Done!', 100);
    return {
      answers: parsed,
      count: parsed.size,
      fileName: file.name,
      previewUrl,
      usedOcr: true
    };
  }

  if (!isPdf) {
    const rawText = await file.text();
    const parsed = parseMixedAnswerKeys(rawText, []);
    const ocrExtra = parseOcrAnswerKeyText(rawText);
    ocrExtra.forEach((v, k) => {
      if (!parsed.has(k)) parsed.set(k, v);
    });
    return { answers: parsed, count: parsed.size, fileName: file.name, usedOcr: false };
  }

  onProgress?.('Reading answer key PDF...', 15);
  const arrayBuffer = await file.arrayBuffer();
  const data = new Uint8Array(arrayBuffer);
  const pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  const allTextChunks: string[] = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const vp1 = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const lines = groupItemsIntoLines(textContent.items as any[], vp1.height);
    parseAnswerKeyRowsFromLines(lines, 0, answers);
    for (const l of lines) {
      allTextChunks.push(l.text);
    }
  }

  // Fallback for unconventional spacing (e.g. ExamBro answer key PDFs where "(A)" or "1." wrap across items)
  if (answers.size < 3) {
    const combined = allTextChunks.join('\n');
    const fallbackParsed = parseMixedAnswerKeys(combined, []);
    fallbackParsed.forEach((val, key) => {
      if (!answers.has(key)) answers.set(key, val);
    });
    const ocrTextParsed = parseOcrAnswerKeyText(combined);
    ocrTextParsed.forEach((val, key) => {
      if (!answers.has(key)) answers.set(key, val);
    });
  }

  // If the PDF is scanned / image-only (no selectable text), automatically run OCR on its pages!
  if (answers.size < 3) {
    let previewUrl: string | undefined;
    for (let pageNum = 1; pageNum <= Math.min(pdfDoc.numPages, 4); pageNum++) {
      onProgress?.(`Scanning PDF page ${pageNum} of ${pdfDoc.numPages}...`, 10);
      const page = await pdfDoc.getPage(pageNum);
      const vp = page.getViewport({ scale: 2.2 });
      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = Math.ceil(vp.width);
      rawCanvas.height = Math.ceil(vp.height);
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: rawCanvas }).promise;

      if (pageNum === 1) {
        try {
          previewUrl = rawCanvas.toDataURL('image/webp', 0.8);
        } catch {
          previewUrl = undefined;
        }
      }

      const prepCanvas = preprocessCanvasForOcr(rawCanvas);
      rawCanvas.width = 0;
      rawCanvas.height = 0;

      const ocrText = await runOcrOnCanvas(
        prepCanvas,
        onProgress,
        `answer key page ${pageNum}`
      );
      prepCanvas.width = 0;
      prepCanvas.height = 0;

      const parsedOcr = parseOcrAnswerKeyText(ocrText);
      parsedOcr.forEach((val, key) => {
        if (!answers.has(key)) answers.set(key, val);
      });
    }
    onProgress?.('Done!', 100);
    return {
      answers,
      count: answers.size,
      fileName: file.name,
      previewUrl,
      usedOcr: true
    };
  }

  onProgress?.('Done!', 100);
  return { answers, count: answers.size, fileName: file.name, usedOcr: false };
};

/**
 * Parse mixed MCQ (A-D) and Numerical/Integer answer keys!
 * Accepts:
 *  - Numbered: "1.B 2.D 3.A ... 21.1120 22.701" or "1: B, 2: D, 21: 1120" or "Q1 (B) Q2 (A)"
 *  - Multi-column rows: "1 A  11 C  21 B" or "1,B\n2,D"
 *  - Sequential: "B, D, A, C, ..., 1120, 701, 10, 13, 70"
 */
export const parseMixedAnswerKeys = (
  raw: string,
  items: Pick<ExtractedPdfQuestion, 'questionNumber' | 'type'>[]
): Map<number, string> => {
  const result = new Map<number, string>();
  const trimmed = (raw || '').trim();
  if (!trimmed) return result;

  const numberedRegex =
    /(?:^|[\s,;|\n\t])Q?\.?\s*(\d{1,3})\s*(?:[.):\-=,\t]+|\s+)\s*\(?([A-Da-d]|-?\d+(?:\.\d+)?)\)?(?=$|[\s,;|\n\t])/g;
  const numberedMatches: { num: number; ans: string }[] = [];
  let match: RegExpExecArray | null;
  while ((match = numberedRegex.exec(trimmed)) !== null) {
    const num = Number(match[1]);
    const val = match[2].trim();
    if (!Number.isFinite(num) || num <= 0 || num > 300) continue;
    // Skip accidental year/header tokens like "2026"
    if (/^\d{4}$/.test(val) && !/^Q/i.test(match[0].trim())) continue;
    // If no separator char and numeric second token, skip to avoid pairing "50 100"
    if (
      /^\d/.test(val) &&
      !/[.):\-=,\t]/.test(match[0].replace(/^\s*Q?\.?\s*\d{1,3}/i, '').slice(0, 4))
    ) {
      continue;
    }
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
    .split(/[\s,;|/\n\t]+/)
    .map(t => t.trim().replace(/^\(([A-Da-d])\)$/, '$1'))
    .filter(t => /^([A-Da-d]|-?\d+(?:\.\d+)?)$/.test(t));

  tokens.forEach((tok, idx) => {
    const item = items[idx];
    const qNum = item ? item.questionNumber : idx + 1;
    result.set(qNum, /^[A-Da-d]$/.test(tok) ? tok.toUpperCase() : tok);
  });

  return result;
};

