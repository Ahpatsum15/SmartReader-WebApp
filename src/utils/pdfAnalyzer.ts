import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ZoteroMetadata } from './zoteroMetadata';

export interface TocSection {
  level: number;
  title: string;
  page: number;
  source?: 'outline' | 'heading';
}

export interface SearchRect {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface SearchResultItem {
  page: number;
  count: number;
  snippet: string;
  rects: SearchRect[];
}

export interface EquationItem {
  id: string;
  label: string;
  page: number;
  text: string;
  variables: string[];
}

export interface TheoremItem {
  id: string;
  kind: string;
  label: string;
  page: number;
  text: string;
}

export interface SymbolEntry {
  symbol: string;
  count: number;
  firstPage: number;
  context: string;
}

export interface MathAnalysisResult {
  ok: boolean;
  equations: EquationItem[];
  theorems: TheoremItem[];
  symbolDictionary: SymbolEntry[];
}

export interface PdfAnalysisResult {
  ok: boolean;
  metadata: {
    title: string;
    titleSource: string;
    titleConfidence: 'high' | 'medium' | 'low';
    authors: string;
    doi: string;
    subject: string;
    keywords: string;
    creator: string;
    producer: string;
    creationDate: string;
    pageCount: number;
    fileSize: number;
    year?: string;
    date?: string;
    publication?: string;
    volume?: string;
    issue?: string;
    pages?: string;
    publisher?: string;
    place?: string;
    url?: string;
    isbn?: string;
    issn?: string;
    itemType?: string;
    citeKey?: string;
    tags?: string[];
    collections?: string[];
    zoteroKey?: string;
    zoteroNotes?: string[];
    rawBibtex?: string;
    fromZotero?: boolean;
    verification?: {
      source: string;
      doi: string;
      title: string;
      authors: string[];
      year: number | null;
    };
  };
  abstract: string;
  toc: TocSection[];
  sections: TocSection[];
  references: string[];
  referenceVerifications?: Array<{
    reference: string;
    source: string;
    doi: string;
    title: string;
    authors: string[];
    year: number | null;
  }>;
  mathData: MathAnalysisResult;
  isScanned: boolean;
  scannedSamplePages: number[];
  ocrAvailable: boolean;
}

export interface ExtractedLine {
  text: string;
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
  fontSize: number;
  isBold: boolean;
  words: Array<{
    text: string;
    x0: number;
    x1: number;
    yTop: number;
    yBottom: number;
  }>;
}

export interface ExtractedPageLayout {
  page: number;
  width: number;
  height: number;
  lines: ExtractedLine[];
  orderedText: string;
}

const MAJOR_SECTION_RE =
  /^(?:(?:\d+(?:\.\d+)*|[IVXLCDM]+)\s*\.?\s+)?(Abstract|Introduction|Background|Related\s+Work|Preliminaries|Problem\s+(?:Statement|Formulation)|Methods?|Methodology|Approach|Architecture|System\s+Design|Implementation|Experiments?|Experimental\s+Setup|Evaluation|Results?|Ablation(?:\s+Study|\s+Studies)?|Discussion|Limitations|Conclusion|Conclusions|Concluding\s+Remarks|Future\s+Work|Acknowledgments?|Acknowledgements?|References|Bibliography|Appendix(?:\s+[A-Z0-9]+)?|Supplementary(?:\s+Material)?)\b\.?:?$/i;

const NUMBERED_HEADING_RE =
  /^((?:\d+(?:\.\d+){0,3})|[IVXLCDM]{1,5}|[A-Z])\s*\.?\s+([A-Z][^\n]{2,90})$/;

const CAPTION_RE = /^(Figure|Fig\.?|Table|Algorithm|Listing)\s+(\d+(?:\.\d+)?)[\s:.\-—]/i;

const YEAR_OR_METRIC_PREFIX_RE =
  /^(?:(?:19|20)\d{2}\b|\d+(?:\.\d+)?\s+(?:%|percent|ms|s|sec|min|hr|hrs|hz|khz|mhz|ghz|kb|mb|gb|tb|mg|ml|kg|km|mm|cm|nm|px|pt|epochs?|steps?|layers?|heads?|tokens?|samples?|patients?|subjects?|trials?|runs?|folds?|images?|videos?|documents?|papers?|items?|users?|models?|parameters?|million|billion|thousand|times|fold)\b)/i;

const JUNK_METADATA_TITLE_RE =
  /^(?:untitled|document\d*|microsoft\s+word|latex|tex|main(?:\.tex)?|paper(?:\.pdf)?|manuscript|draft|slides?|presentation|arxiv:\S+|ieeetran|acm|springer|elsevier|none|unknown)$/i;

const BOILERPLATE_TOP_RE =
  /(?:\barxiv:\s*\d|\bpreprint\b|\bunder\s+review\b|\bsubmitted\s+to\b|\bpublished\s+as\s+a\s+conference\b|\bproceedings\s+of\b|\bjournal\s+of\b|\bavailable\s+online\b|\bsciencedirect\b|\bcopyright\b|\ball\s+rights\s+reserved\b|\bdoi\s*:|\bissn\b|\bisbn\b|@|https?:\/\/|^\d{1,4}$)/i;

const PRINTED_TOC_LINE_RE = /(?:\.{3,}|…{2,})\s*\d+\s*$/;

const yieldToMain = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

function normalizeTitleChars(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isJunkTitle(title: string, fileName = ''): boolean {
  const trimmed = (title || '').trim();
  if (!trimmed || trimmed.length < 3) return true;
  if (/\.(pdf|docx?|pptx?|xlsx?|tex|rtf)$/i.test(trimmed)) return true;
  if (JUNK_METADATA_TITLE_RE.test(trimmed)) return true;
  if (/^(?:Microsoft Word|Adobe|Writer|Pages)\s*[-–—]/i.test(trimmed)) return true;
  const stem = fileName.replace(/\.pdf$/i, '');
  if (stem && normalizeTitleChars(trimmed) === normalizeTitleChars(stem) && !trimmed.includes(' ')) {
    return true;
  }
  return false;
}

export async function extractPageLayout(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<ExtractedPageLayout> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const width = viewport.width || 612;
  const height = viewport.height || 792;
  const textContent = await page.getTextContent();
  const styles = (textContent.styles || {}) as Record<string, { fontFamily?: string }>;

  interface RawSpan {
    text: string;
    x0: number;
    x1: number;
    yTop: number;
    yBottom: number;
    fontSize: number;
    isBold: boolean;
  }

  const spans: RawSpan[] = [];
  for (const rawItem of textContent.items) {
    if (!('str' in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
    const tx = rawItem.transform || [1, 0, 0, 1, 0, 0];
    const fontSize = Math.max(4, Math.hypot(tx[0], tx[1]) || rawItem.height || 10);
    const x0 = tx[4];
    const yBaseline = height - tx[5];
    const yTop = Math.max(0, yBaseline - fontSize * 0.85);
    const yBottom = yBaseline + fontSize * 0.2;
    const itemWidth = Math.max(1, rawItem.width || rawItem.str.length * fontSize * 0.45);
    const fontInfo = styles[rawItem.fontName] || {};
    const fontHint = `${rawItem.fontName || ''} ${fontInfo.fontFamily || ''}`;
    const isBold = /(?:bold|black|heavy|demi|semi|medi|bx\b|b\d{2})/i.test(fontHint);

    spans.push({
      text: rawItem.str,
      x0,
      x1: x0 + itemWidth,
      yTop,
      yBottom,
      fontSize,
      isBold
    });
  }

  // Sort top-to-bottom, then left-to-right, and cluster into visual lines
  spans.sort((a, b) => a.yTop - b.yTop || a.x0 - b.x0);

  const lines: ExtractedLine[] = [];
  for (const span of spans) {
    const prev = lines[lines.length - 1];
    const sameRow =
      prev &&
      Math.abs(prev.yTop - span.yTop) <= Math.max(3, Math.min(prev.fontSize, span.fontSize) * 0.55) &&
      span.x0 >= prev.x0 - 20;

    if (sameRow && prev) {
      // Avoid merging across a huge column gap on the same horizontal row
      const columnGap = span.x0 - prev.x1;
      if (columnGap > width * 0.12) {
        lines.push(spanToLine(span));
      } else {
        const needsSpace = columnGap > Math.max(1.2, span.fontSize * 0.14) && !prev.text.endsWith(' ') && !span.text.startsWith(' ');
        prev.text = `${prev.text}${needsSpace ? ' ' : ''}${span.text}`;
        prev.x1 = Math.max(prev.x1, span.x1);
        prev.yTop = Math.min(prev.yTop, span.yTop);
        prev.yBottom = Math.max(prev.yBottom, span.yBottom);
        prev.fontSize = Math.max(prev.fontSize, span.fontSize);
        prev.isBold = prev.isBold || span.isBold;
        splitSpanWords(span).forEach((w) => prev.words.push(w));
      }
    } else {
      lines.push(spanToLine(span));
    }
  }

  // Normalize line strings
  for (const line of lines) {
    line.text = line.text.replace(/\s+/g, ' ').trim();
  }

  const orderedLines = sortLinesMultiColumn(lines, width);
  const orderedText = orderedLines.map((l) => l.text).join('\n');

  return {
    page: pageNumber,
    width,
    height,
    lines: orderedLines,
    orderedText
  };
}

function splitSpanWords(span: {
  text: string;
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
}) {
  const parts = span.text.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return [
      {
        text: span.text.trim(),
        x0: span.x0,
        x1: span.x1,
        yTop: span.yTop,
        yBottom: span.yBottom
      }
    ];
  }
  const totalChars = Math.max(1, span.text.length);
  const totalWidth = Math.max(1, span.x1 - span.x0);
  let cursor = 0;
  return parts.map((word) => {
    const idx = span.text.indexOf(word, cursor);
    const startFrac = Math.max(0, idx) / totalChars;
    const endFrac = Math.min(totalChars, Math.max(0, idx) + word.length) / totalChars;
    cursor = Math.max(0, idx) + word.length;
    return {
      text: word,
      x0: span.x0 + startFrac * totalWidth,
      x1: span.x0 + endFrac * totalWidth,
      yTop: span.yTop,
      yBottom: span.yBottom
    };
  });
}

function spanToLine(span: {
  text: string;
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
  fontSize: number;
  isBold: boolean;
}): ExtractedLine {
  return {
    text: span.text,
    x0: span.x0,
    x1: span.x1,
    yTop: span.yTop,
    yBottom: span.yBottom,
    fontSize: span.fontSize,
    isBold: span.isBold,
    words: splitSpanWords(span)
  };
}

function sortLinesMultiColumn(lines: ExtractedLine[], pageWidth: number): ExtractedLine[] {
  if (lines.length < 4) return lines;
  const midX = pageWidth * 0.5;
  const fullWidth: ExtractedLine[] = [];
  const leftCol: ExtractedLine[] = [];
  const rightCol: ExtractedLine[] = [];

  for (const line of lines) {
    const w = line.x1 - line.x0;
    const center = (line.x0 + line.x1) * 0.5;
    if (w > pageWidth * 0.56 || (line.x0 < midX * 0.78 && line.x1 > midX * 1.22)) {
      fullWidth.push(line);
    } else if (center < midX) {
      leftCol.push(line);
    } else {
      rightCol.push(line);
    }
  }

  if (leftCol.length < 3 || rightCol.length < 3) {
    return [...lines].sort((a, b) => a.yTop - b.yTop || a.x0 - b.x0);
  }

  const colTop = Math.min(leftCol[0].yTop, rightCol[0].yTop);
  const topFull = fullWidth.filter((l) => l.yTop <= colTop + 10).sort((a, b) => a.yTop - b.yTop);
  const bottomFull = fullWidth.filter((l) => l.yTop > colTop + 10).sort((a, b) => a.yTop - b.yTop);
  leftCol.sort((a, b) => a.yTop - b.yTop || a.x0 - b.x0);
  rightCol.sort((a, b) => a.yTop - b.yTop || a.x0 - b.x0);

  return [...topFull, ...leftCol, ...rightCol, ...bottomFull];
}

function extractTitleAndMetaFromPage1(
  page1: ExtractedPageLayout,
  embeddedTitle: string,
  embeddedAuthor: string,
  fileName: string
): {
  title: string;
  titleSource: string;
  titleConfidence: 'high' | 'medium' | 'low';
  authors: string;
  abstract: string;
} {
  const { lines, height, orderedText } = page1;
  const topLimit = height * 0.58;

  // Candidate lines in upper 58% of page 1 that are not headers/watermarks/sections
  const candidates = lines.filter((l) => {
    const t = l.text.trim();
    if (t.length < 3 || t.length > 220) return false;
    if (l.yTop > topLimit) return false;
    if (BOILERPLATE_TOP_RE.test(t)) return false;
    if (MAJOR_SECTION_RE.test(t)) return false;
    if (/^\d+\.\s+(?:Introduction|Background|Overview)/i.test(t)) return false;
    if (CAPTION_RE.test(t)) return false;
    return true;
  });

  let pageTitle = '';
  let titleConfidence: 'high' | 'medium' | 'low' = 'low';
  let titleBottomY = 0;

  if (candidates.length > 0) {
    // Prefer the largest font size among top-half candidates
    const maxFont = Math.max(...candidates.map((c) => c.fontSize));
    // Group contiguous lines matching the dominant title font size (within 12%)
    const titleLines: ExtractedLine[] = [];
    for (const line of candidates) {
      if (line.fontSize >= maxFont * 0.88) {
        if (titleLines.length === 0) {
          titleLines.push(line);
        } else {
          const prev = titleLines[titleLines.length - 1];
          const verticalGap = line.yTop - prev.yBottom;
          if (verticalGap <= maxFont * 1.9 && line.yTop >= prev.yTop - 4) {
            titleLines.push(line);
          } else if (titleLines.length === 1 && titleLines[0].text.length < 15 && line.yTop < height * 0.38) {
            // Skip tiny running header if a bigger block appeared shortly below
            titleLines.length = 0;
            titleLines.push(line);
          } else {
            break;
          }
        }
      } else if (titleLines.length > 0) {
        break;
      }
    }

    if (titleLines.length > 0) {
      pageTitle = titleLines
        .map((l) => l.text.replace(/-\s*$/, ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      titleBottomY = titleLines[titleLines.length - 1].yBottom;
      titleConfidence = maxFont >= 13 ? 'high' : 'medium';
    }
  }

  // Decide final title cleanly
  const cleanEmbedded = (embeddedTitle || '').trim();
  const embeddedValid = !isJunkTitle(cleanEmbedded, fileName);
  const pageNorm = normalizeTitleChars(orderedText);
  const embeddedNorm = normalizeTitleChars(cleanEmbedded);
  const embeddedConfirmedOnPage =
    embeddedValid && embeddedNorm.length >= 8 && pageNorm.includes(embeddedNorm.slice(0, Math.min(embeddedNorm.length, 40)));

  let title = '';
  let titleSource = 'filename fallback';
  let finalConfidence: 'high' | 'medium' | 'low' = 'low';

  if (embeddedConfirmedOnPage) {
    title = cleanEmbedded;
    titleSource = 'PDF metadata confirmed on page 1';
    finalConfidence = 'high';
  } else if (pageTitle && pageTitle.length >= 4) {
    title = pageTitle;
    titleSource = 'first-page typography';
    finalConfidence = titleConfidence;
  } else if (embeddedValid) {
    title = cleanEmbedded;
    titleSource = 'PDF metadata (unconfirmed)';
    finalConfidence = 'low';
  } else {
    title = fileName.replace(/\.pdf$/i, '') || fileName || 'Untitled Paper';
    titleSource = 'filename fallback';
    finalConfidence = 'low';
  }

  // Extract authors: lines right after title and before Abstract / Introduction
  let authors = (embeddedAuthor || '').trim();
  if (!authors) {
    const abstractIdx = lines.findIndex((l) => /^Abstract\b/i.test(l.text));
    const introIdx = lines.findIndex((l) => /^(?:1\.?\s+)?Introduction\b/i.test(l.text));
    const stopIdx = abstractIdx >= 0 ? abstractIdx : introIdx >= 0 ? introIdx : Math.min(lines.length, 10);
    const authorLines = lines
      .slice(0, stopIdx)
      .filter(
        (l) =>
          l.yTop > titleBottomY - 1 &&
          l.yTop < height * 0.55 &&
          !BOILERPLATE_TOP_RE.test(l.text) &&
          !normalizeTitleChars(title).includes(normalizeTitleChars(l.text)) &&
          l.text.length >= 3 &&
          l.text.length <= 160 &&
          !/\b(university|department|institute|laboratory|school of|college of)\b/i.test(l.text)
      )
      .slice(0, 3);
    authors = authorLines.map((l) => l.text.replace(/[∗†‡§*0-9]+(?=,|\s|$)/g, '').trim()).filter(Boolean).join(', ');
  }

  // Extract abstract
  let abstract = '';
  const absMatch = orderedText.match(
    /(?:^|\n)\s*Abstract\s*[:.\-—]?\s*\n?([\s\S]{40,2400}?)(?=\n\s*(?:\d+\.?\s+Introduction|I\.?\s+Introduction|Keywords|Index\s+Terms)\b|\n\s*\n\s*\n|$)/i
  );
  if (absMatch) {
    abstract = absMatch[1].replace(/\s+/g, ' ').trim();
  }

  return { title, titleSource, titleConfidence: finalConfidence, authors, abstract };
}

async function resolvePdfJsOutline(pdfDoc: PDFDocumentProxy): Promise<TocSection[]> {
  let rawOutline: any[] | null = null;
  try {
    rawOutline = await pdfDoc.getOutline();
  } catch {
    return [];
  }
  if (!rawOutline || rawOutline.length === 0) return [];

  const flat: TocSection[] = [];
  const destCache = new Map<string, number>();

  async function resolveDestPage(dest: any): Promise<number> {
    if (!dest) return 1;
    try {
      let resolved = dest;
      if (typeof dest === 'string') {
        if (destCache.has(dest)) return destCache.get(dest)!;
        resolved = await pdfDoc.getDestination(dest);
      }
      if (Array.isArray(resolved) && resolved[0]) {
        const ref = resolved[0];
        const idx = typeof ref === 'number' ? ref : await pdfDoc.getPageIndex(ref);
        const page = Math.max(1, idx + 1);
        if (typeof dest === 'string') destCache.set(dest, page);
        return page;
      }
    } catch {
      return 1;
    }
    return 1;
  }

  async function walk(items: any[], level: number) {
    for (const item of items) {
      if (!item) continue;
      const title = String(item.title || '').replace(/\s+/g, ' ').trim();
      if (title) {
        const page = await resolveDestPage(item.dest);
        flat.push({ level: Math.min(4, level), title, page, source: 'outline' });
      }
      if (Array.isArray(item.items) && item.items.length > 0 && flat.length < 300) {
        await walk(item.items, level + 1);
      }
    }
  }

  await walk(rawOutline, 1);
  if (flat.length === 0) return [];

  // Unwrap single root bookmark wrapping the whole document
  if (flat.length > 2 && flat[0].level === 1 && flat.slice(1).every((item) => item.level >= 2)) {
    return flat.slice(1).map((item) => ({ ...item, level: Math.max(1, item.level - 1) }));
  }

  return flat;
}

function detectSectionsHeuristic(pages: ExtractedPageLayout[]): TocSection[] {
  if (pages.length === 0) return [];

  // 1. Estimate modal body font size across sampled pages
  const fontBuckets = new Map<number, number>();
  for (const p of pages) {
    for (const l of p.lines) {
      const bucket = Math.round(l.fontSize * 2) / 2;
      fontBuckets.set(bucket, (fontBuckets.get(bucket) || 0) + l.text.length);
    }
  }
  let bodyFontSize = 10;
  let maxWeight = -1;
  for (const [size, weight] of fontBuckets.entries()) {
    if (weight > maxWeight) {
      maxWeight = weight;
      bodyFontSize = size;
    }
  }

  // 2. Detect running headers/footers repeated across >= 3 pages
  const edgeLineCounts = new Map<string, number>();
  for (const p of pages) {
    for (const l of p.lines) {
      if (l.yTop < p.height * 0.09 || l.yTop > p.height * 0.91) {
        const norm = l.text.toLowerCase().replace(/\d+/g, '#').trim();
        if (norm.length >= 3) {
          edgeLineCounts.set(norm, (edgeLineCounts.get(norm) || 0) + 1);
        }
      }
    }
  }
  const repeatedEdgeLines = new Set(
    Array.from(edgeLineCounts.entries())
      .filter(([, count]) => count >= 3)
      .map(([norm]) => norm)
  );

  const sections: TocSection[] = [];
  const seen = new Set<string>();
  let inReferences = false;

  for (const p of pages) {
    const isPrintedTocPage = p.lines.some((l) => /^(?:Table\s+of\s+)?Contents$/i.test(l.text)) &&
      p.lines.filter((l) => PRINTED_TOC_LINE_RE.test(l.text)).length >= 3;

    for (const l of p.lines) {
      const line = l.text.trim();
      if (line.length < 3 || line.length > 95) continue;
      if (isPrintedTocPage && PRINTED_TOC_LINE_RE.test(line)) continue;
      if (PRINTED_TOC_LINE_RE.test(line)) continue;

      const edgeNorm = line.toLowerCase().replace(/\d+/g, '#').trim();
      if (repeatedEdgeLines.has(edgeNorm)) continue;
      if (CAPTION_RE.test(line) || BOILERPLATE_TOP_RE.test(line)) continue;
      if (YEAR_OR_METRIC_PREFIX_RE.test(line)) continue;

      const wordCount = line.split(/\s+/).length;
      const endsWithSentencePunct = /[,;]$/.test(line);
      if (endsWithSentencePunct || wordCount > 14) continue;

      const isMajorKeyword = MAJOR_SECTION_RE.test(line);
      const numMatch = line.match(NUMBERED_HEADING_RE);
      const isLargerFont = l.fontSize >= bodyFontSize * 1.15 && wordCount <= 11;
      const isBoldStandalone = l.isBold && l.fontSize >= bodyFontSize * 0.98 && wordCount <= 10 && /^[A-Z0-9]/.test(line);

      if (inReferences && !/^(?:Appendix|Supplementary)/i.test(line)) {
        continue;
      }

      let matchedLevel = 0;
      if (isMajorKeyword) {
        matchedLevel = 1;
        if (/^(?:\d+\.?\s+)?(?:References|Bibliography)\b/i.test(line)) {
          inReferences = true;
        }
      } else if (numMatch) {
        const prefix = numMatch[1];
        const headingBody = numMatch[2];
        // Reject sentence fragments masquerading as numbered items
        if (/[.!?]$/.test(headingBody) && wordCount > 7 && !isLargerFont && !l.isBold) continue;
        if (prefix.includes('.')) {
          const depth = prefix.split('.').filter(Boolean).length;
          matchedLevel = Math.min(3, depth);
        } else if (/^[A-Z]$/.test(prefix)) {
          matchedLevel = 2;
        } else {
          matchedLevel = 1;
        }
      } else if (p.page > 1 && (isLargerFont || isBoldStandalone)) {
        // Unnumbered typographic section heading (ignore title-page lines on page 1)
        if (/^[A-Z]/.test(line) && !/[.!?]$/.test(line)) {
          matchedLevel = l.fontSize >= bodyFontSize * 1.3 ? 1 : 2;
        }
      }

      if (matchedLevel > 0) {
        const dedupKey = `${line.toLowerCase()}@${p.page}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          sections.push({
            level: matchedLevel,
            title: line,
            page: p.page,
            source: 'heading'
          });
        }
      }
    }
  }

  return sections;
}

function extractReferencesFromPages(pages: ExtractedPageLayout[]): string[] {
  let collecting = false;
  const buffer: string[] = [];

  for (const p of pages) {
    for (const l of p.lines) {
      const stripped = l.text.trim();
      if (!collecting && /^(?:\d+(?:\.\d+)*\.?\s+)?(References|Bibliography)\s*:?\s*$/i.test(stripped)) {
        collecting = true;
        continue;
      }
      if (collecting) {
        if (/^(?:Appendix|Supplementary)\b/i.test(stripped)) {
          collecting = false;
          break;
        }
        if (stripped) buffer.push(stripped);
      }
    }
  }

  if (buffer.length === 0) return [];
  const startRe = /^(?:\[\s*\d+\s*\]|\d{1,3}[.)])\s+|^[A-Z][^(\n]{1,90}\(\d{4}[a-z]?\)[.,]?/;
  const refs: string[] = [];
  for (const raw of buffer) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (startRe.test(line) && refs.length > 0) {
      refs.push(line);
    } else if (refs.length > 0) {
      refs[refs.length - 1] += ` ${line}`;
    } else if (startRe.test(line) || /\b(?:doi\.org\/|doi:\s*)10\.\d{4,9}\//i.test(line)) {
      refs.push(line);
    }
  }

  return refs.filter((r) => r.length > 20).slice(0, 80);
}

export function extractMathFromPages(pages: ExtractedPageLayout[]): MathAnalysisResult {
  const equations: EquationItem[] = [];
  const theorems: TheoremItem[] = [];
  const symbolCounts = new Map<string, { count: number; firstPage: number; context: string }>();

  const eqLabelRe = /(?:\((\d+(?:\.\d+)?)\)|\[(\d+(?:\.\d+)?)\])\s*$/;
  const thmRe = /^(Theorem|Lemma|Proposition|Corollary|Definition|Axiom|Remark)\s*(\d+(?:\.\d+)?)?[:.\s—-]*(.*)$/i;
  const mathLineRe = /[=≈≤≥∑∏∫∂∇√∈∀∃λθασμΣΩαβγδεφψω]/;
  const greekOrVarRe = /\b([A-Za-z](?:_[A-Za-z0-9]+)?)\b|[α-ωΑ-ΩλθσμΔ∇∂]/g;
  const stopWords = new Set(['a', 'i', 'in', 'is', 'of', 'on', 'to', 'or', 'as', 'at', 'by', 'be', 'if', 'we', 'it', 'an', 'for', 'the', 'and', 'with']);

  for (const p of pages) {
    for (let i = 0; i < p.lines.length; i++) {
      const line = p.lines[i].text.trim();
      if (!line) continue;

      const tm = line.match(thmRe);
      if (tm) {
        const snippet = p.lines
          .slice(i, i + 4)
          .map((x) => x.text)
          .join(' ')
          .slice(0, 420);
        theorems.push({
          id: `thm-${theorems.length + 1}`,
          kind: tm[1],
          label: tm[2] ? `${tm[1]} ${tm[2]}` : tm[1],
          page: p.page,
          text: snippet
        });
      }

      const eqm = line.match(eqLabelRe);
      if (eqm && (mathLineRe.test(line) || /[+\-*/^]/.test(line))) {
        const eqNum = eqm[1] || eqm[2];
        const vars = Array.from(new Set((line.match(greekOrVarRe) || []).filter((v) => !stopWords.has(v.toLowerCase())))).slice(0, 12);
        equations.push({
          id: `eq-${equations.length + 1}`,
          label: `Eq. (${eqNum})`,
          page: p.page,
          text: line,
          variables: vars
        });
      }

      if (mathLineRe.test(line)) {
        const matches = line.match(/[α-ωΑ-ΩλθασμΣΩΔ∇∂]|[A-Z]_[A-Za-z0-9]+/g) || [];
        for (const sym of matches) {
          const prev = symbolCounts.get(sym);
          if (!prev) {
            symbolCounts.set(sym, { count: 1, firstPage: p.page, context: line.slice(0, 140) });
          } else {
            prev.count += 1;
          }
        }
      }
    }
  }

  const symbolDictionary: SymbolEntry[] = Array.from(symbolCounts.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 40)
    .map(([symbol, info]) => ({
      symbol,
      count: info.count,
      firstPage: info.firstPage,
      context: info.context
    }));

  return {
    ok: true,
    equations: equations.slice(0, 60),
    theorems: theorems.slice(0, 40),
    symbolDictionary
  };
}

export function applyZoteroMetadata(
  analysis: PdfAnalysisResult,
  zoteroMetadata?: ZoteroMetadata | null
): PdfAnalysisResult {
  if (!zoteroMetadata) return analysis;
  const zTitle = (zoteroMetadata.title || '').trim();
  const zAuthors = (zoteroMetadata.authors || '').trim();
  const zDoi = (zoteroMetadata.doi || '').trim();
  const zAbstract = (zoteroMetadata.abstract || '').trim();
  const zTags = zoteroMetadata.tags?.filter(Boolean) || [];

  return {
    ...analysis,
    abstract: zAbstract || analysis.abstract,
    metadata: {
      ...analysis.metadata,
      title: zTitle || analysis.metadata.title,
      titleSource: zTitle ? 'Zotero' : analysis.metadata.titleSource,
      titleConfidence: zTitle ? 'high' : analysis.metadata.titleConfidence,
      authors: zAuthors || analysis.metadata.authors,
      doi: zDoi || analysis.metadata.doi,
      keywords: zTags.length > 0 ? zTags.join(', ') : analysis.metadata.keywords,
      creationDate: zoteroMetadata.year || zoteroMetadata.date || analysis.metadata.creationDate,
      year: zoteroMetadata.year || analysis.metadata.year,
      date: zoteroMetadata.date || analysis.metadata.date,
      publication: zoteroMetadata.publication || analysis.metadata.publication,
      volume: zoteroMetadata.volume || analysis.metadata.volume,
      issue: zoteroMetadata.issue || analysis.metadata.issue,
      pages: zoteroMetadata.pages || analysis.metadata.pages,
      publisher: zoteroMetadata.publisher || analysis.metadata.publisher,
      place: zoteroMetadata.place || analysis.metadata.place,
      url: zoteroMetadata.url || analysis.metadata.url,
      isbn: zoteroMetadata.isbn || analysis.metadata.isbn,
      issn: zoteroMetadata.issn || analysis.metadata.issn,
      itemType: zoteroMetadata.itemType || analysis.metadata.itemType,
      citeKey: zoteroMetadata.citeKey || analysis.metadata.citeKey,
      tags: zTags.length > 0 ? zTags : analysis.metadata.tags,
      collections: zoteroMetadata.collections?.length ? zoteroMetadata.collections : analysis.metadata.collections,
      zoteroKey: zoteroMetadata.key || analysis.metadata.zoteroKey,
      zoteroNotes: zoteroMetadata.notes?.length ? zoteroMetadata.notes : analysis.metadata.zoteroNotes,
      rawBibtex: zoteroMetadata.rawBibtex || analysis.metadata.rawBibtex,
      fromZotero: true
    }
  };
}

export async function analyzePdfDocument(
  pdfDoc: PDFDocumentProxy,
  fileName: string,
  fileSize = 0,
  onProgress?: (pct: number) => void,
  zoteroMetadata?: ZoteroMetadata | null
): Promise<{ analysis: PdfAnalysisResult; pages: ExtractedPageLayout[] }> {
  const pageCount = pdfDoc.numPages;
  let metaInfo: Record<string, any> = {};
  try {
    const meta = await pdfDoc.getMetadata();
    metaInfo = (meta?.info as Record<string, any>) || {};
  } catch {
    metaInfo = {};
  }

  const pages: ExtractedPageLayout[] = [];
  const scanLimit = Math.min(pageCount, 80);

  for (let p = 1; p <= scanLimit; p++) {
    const layout = await extractPageLayout(pdfDoc, p);
    pages.push(layout);
    if (p % 6 === 0) {
      onProgress?.(Math.round((p / scanLimit) * 100));
      await yieldToMain();
    }
  }

  const page1 = pages[0] || { page: 1, width: 612, height: 792, lines: [], orderedText: '' };
  const hasZoteroCore = Boolean(zoteroMetadata?.title?.trim());
  const titleMeta = hasZoteroCore
    ? {
        title: zoteroMetadata!.title.trim(),
        titleSource: 'Zotero',
        titleConfidence: 'high' as const,
        authors: (zoteroMetadata!.authors || '').trim(),
        abstract:
          (zoteroMetadata!.abstract || '').trim() ||
          extractTitleAndMetaFromPage1(page1, '', '', fileName).abstract
      }
    : extractTitleAndMetaFromPage1(
        page1,
        String(metaInfo.Title || ''),
        String(metaInfo.Author || ''),
        fileName
      );

  // Use Zotero DOI directly when available; otherwise extract from PDF
  let doi = (zoteroMetadata?.doi || '').trim();
  if (!doi) {
    const firstPagesText = pages
      .slice(0, 3)
      .map((p) => p.orderedText)
      .join('\n');
    const doiMatch = firstPagesText.match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*)?(10\.\d{4,9}\/[^\s<>"{}|\\^`]+)/i);
    doi = doiMatch ? doiMatch[1].replace(/[.,;:)]+$/, '') : String(metaInfo.DOI || metaInfo.doi || '').trim();
  }

  // Extract TOC: combine outline + heuristic fallback so broken/minimal outlines don't hide sections
  const outlineToc = await resolvePdfJsOutline(pdfDoc);
  const meaningfulOutline = outlineToc.filter((item) => !isJunkTitle(item.title, fileName));
  const heuristicSections = detectSectionsHeuristic(pages);

  const toc = meaningfulOutline.length >= 2 ? meaningfulOutline : [];
  const sections =
    toc.length >= 2
      ? toc
      : heuristicSections.length > 0
      ? heuristicSections
      : meaningfulOutline;

  const references = extractReferencesFromPages(pages);
  const mathData = extractMathFromPages(pages);

  // Scanned PDF detection on first 5 pages
  const sampleLimit = Math.min(5, pageCount);
  const scannedSamplePages: number[] = [];
  let totalChars = 0;
  for (let i = 0; i < sampleLimit; i++) {
    const txt = pages[i]?.orderedText.trim() || '';
    totalChars += txt.length;
    if (txt.length < 30) {
      scannedSamplePages.push(i + 1);
    }
  }
  const isScanned = sampleLimit > 0 && (scannedSamplePages.length >= Math.max(1, Math.floor(sampleLimit / 2)) || totalChars < 50);

  const baseAnalysis: PdfAnalysisResult = {
    ok: true,
    metadata: {
      title: titleMeta.title,
      titleSource: titleMeta.titleSource,
      titleConfidence: titleMeta.titleConfidence,
      authors: titleMeta.authors,
      doi,
      subject: String(metaInfo.Subject || '').trim(),
      keywords: String(metaInfo.Keywords || '').trim(),
      creator: String(metaInfo.Creator || '').trim(),
      producer: String(metaInfo.Producer || '').trim(),
      creationDate: String(metaInfo.CreationDate || '').trim(),
      pageCount,
      fileSize
    },
    abstract: titleMeta.abstract,
    toc,
    sections,
    references,
    mathData,
    isScanned,
    scannedSamplePages,
    ocrAvailable: false
  };

  return {
    pages,
    analysis: zoteroMetadata ? applyZoteroMetadata(baseAnalysis, zoteroMetadata) : baseAnalysis
  };
}

export async function searchPdfPages(
  pdfDoc: PDFDocumentProxy,
  cachedPages: ExtractedPageLayout[],
  query: string,
  maxResults = 100
): Promise<SearchResultItem[]> {
  const q = query.trim();
  if (!q) return [];
  const qLower = q.toLowerCase();
  const qTokens = qLower.split(/\s+/).filter(Boolean);
  const results: SearchResultItem[] = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const layout = cachedPages[pageNum - 1] || (await extractPageLayout(pdfDoc, pageNum));
    const pw = layout.width || 1;
    const ph = layout.height || 1;
    const allWords = layout.lines.flatMap((l) => l.words);

    const matchedRects: SearchRect[] = [];
    for (let idx = 0; idx < allWords.length; idx++) {
      if (qTokens.length > 0 && allWords[idx].text.toLowerCase().includes(qTokens[0])) {
        let ok = true;
        const spanWords = [allWords[idx]];
        for (let ti = 1; ti < qTokens.length; ti++) {
          if (idx + ti >= allWords.length || !allWords[idx + ti].text.toLowerCase().includes(qTokens[ti])) {
            ok = false;
            break;
          }
          spanWords.push(allWords[idx + ti]);
        }
        if (ok) {
          const x0 = Math.min(...spanWords.map((w) => w.x0));
          const y0 = Math.min(...spanWords.map((w) => w.yTop));
          const x1 = Math.max(...spanWords.map((w) => w.x1));
          const y1 = Math.max(...spanWords.map((w) => w.yBottom));
          matchedRects.push({
            leftPct: x0 / pw,
            topPct: y0 / ph,
            widthPct: Math.max(0.008, (x1 - x0) / pw),
            heightPct: Math.max(0.012, (y1 - y0) / ph)
          });
        }
      }
    }

    if (matchedRects.length > 0) {
      const fullText = allWords.map((w) => w.text).join(' ');
      const pos = fullText.toLowerCase().indexOf(qLower);
      const snippet =
        pos >= 0
          ? fullText.slice(Math.max(0, pos - 45), Math.min(fullText.length, pos + q.length + 65)).trim()
          : q;
      results.push({
        page: pageNum,
        count: matchedRects.length,
        snippet,
        rects: matchedRects
      });
      if (results.length >= maxResults) break;
    }

    if (pageNum % 10 === 0) {
      await yieldToMain();
    }
  }

  return results;
}

export function extractFigureContextFromPages(
  pages: ExtractedPageLayout[],
  pageNum: number,
  queryHint = ''
): {
  page: number;
  captions: Array<{ kind: string; number: string; label: string; page: number; caption: string }>;
  referencingParagraphs: Array<{ page: number; ref: string; text: string }>;
} {
  const start = Math.max(1, pageNum - 1);
  const end = Math.min(pages.length, pageNum + 1);
  const captions: Array<{ kind: string; number: string; label: string; page: number; caption: string }> = [];
  const targetRefs = new Set<string>();

  for (let p = start; p <= end; p++) {
    const layout = pages[p - 1];
    if (!layout) continue;
    const paras = layout.orderedText.split(/\n{2,}|\n(?=(?:Figure|Fig\.?|Table)\s+\d)/i);
    for (const para of paras) {
      const txt = para.replace(/\s+/g, ' ').trim();
      const cm = txt.match(/^(Figure|Fig\.?|Table)\s+(\d+(?:\.\d+)?)\b[:.\s—-]*(.*)/i);
      if (cm && p === pageNum) {
        const kind = cm[1].toLowerCase().startsWith('tab') ? 'Table' : 'Figure';
        const num = cm[2];
        captions.push({ kind, number: num, label: `${kind} ${num}`, page: p, caption: txt.slice(0, 500) });
        targetRefs.add(`${kind}:${num}`);
      }
    }
  }

  if (queryHint) {
    const hintMatches = queryHint.matchAll(/\b(Figure|Fig\.?|Table)\s+(\d+(?:\.\d+)?)/gi);
    for (const m of hintMatches) {
      const kind = m[1].toLowerCase().startsWith('tab') ? 'Table' : 'Figure';
      targetRefs.add(`${kind}:${m[2]}`);
    }
  }

  const referencingParagraphs: Array<{ page: number; ref: string; text: string }> = [];
  for (let p = start; p <= end; p++) {
    const layout = pages[p - 1];
    if (!layout) continue;
    for (const l of layout.lines) {
      const txt = l.text.trim();
      if (/^(Figure|Fig\.?|Table)\s+\d/i.test(txt)) continue;
      for (const key of targetRefs) {
        const [kind, num] = key.split(':');
        const pat =
          kind === 'Figure'
            ? new RegExp(`\\b(?:Figure|Fig\\.?)\\s*${num.replace('.', '\\.')}\\b`, 'i')
            : new RegExp(`\\bTable\\s*${num.replace('.', '\\.')}\\b`, 'i');
        if (pat.test(txt)) {
          referencingParagraphs.push({ page: p, ref: `${kind} ${num}`, text: txt.slice(0, 400) });
          break;
        }
      }
    }
  }

  return { page: pageNum, captions, referencingParagraphs: referencingParagraphs.slice(0, 8) };
}
