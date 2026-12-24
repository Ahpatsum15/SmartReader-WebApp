import type { ExtractedPageLayout, PdfAnalysisResult, TocSection } from './pdfAnalyzer';

export type SummaryStyle = 'comprehensive' | 'executive' | 'technical' | 'section_by_section';

export interface FullPaperContextResult {
  text: string;
  includedPages: number;
  totalPages: number;
  truncated: boolean;
  charCount: number;
}

export function getFullPaperCharBudget(provider?: string): number {
  switch ((provider || 'gemini').toLowerCase()) {
    case 'gemini':
      return 280000;
    case 'antigravity':
      return 220000;
    case 'claude_code':
      return 180000;
    case 'anthropic':
    case 'openai':
    case 'openrouter':
      return 160000;
    case 'ollama':
    case 'custom':
    default:
      return 32000;
  }
}

function cleanPageText(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveSectionForPage(pageNum: number, sortedSections: TocSection[]): string {
  let active = 'Front Matter';
  for (const s of sortedSections) {
    if (s.page <= pageNum && s.title) {
      active = s.title;
    } else if (s.page > pageNum) {
      break;
    }
  }
  return active;
}

/**
 * Builds a complete, page-labeled representation of the entire loaded paper so the AI
 * can reason across all sections, proofs, tables, figures, and conclusions rather than
 * only a single page or a small subset of retrieved chunks.
 */
export function buildFullPaperContext(
  pages: ExtractedPageLayout[],
  analysis: PdfAnalysisResult | null,
  options: {
    provider?: string;
    currentPage?: number;
    maxChars?: number;
  } = {}
): FullPaperContextResult {
  const totalPages = pages.length || analysis?.metadata?.pageCount || 0;
  if (!Array.isArray(pages) || pages.length === 0) {
    return {
      text: '',
      includedPages: 0,
      totalPages,
      truncated: false,
      charCount: 0
    };
  }

  const maxChars = options.maxChars ?? getFullPaperCharBudget(options.provider);
  const sortedSections = [...(analysis?.sections || [])].sort((a, b) => a.page - b.page);

  const headerLines: string[] = [];
  if (analysis?.metadata?.title) headerLines.push(`Title: ${analysis.metadata.title}`);
  if (analysis?.metadata?.authors) headerLines.push(`Authors: ${analysis.metadata.authors}`);
  const pubParts = [analysis?.metadata?.publication, analysis?.metadata?.year].filter(Boolean);
  if (pubParts.length > 0) headerLines.push(`Venue/Year: ${pubParts.join(', ')}`);
  if (analysis?.metadata?.doi) headerLines.push(`DOI: ${analysis.metadata.doi}`);
  headerLines.push(`Total Pages: ${totalPages}`);

  if (sortedSections.length > 0) {
    headerLines.push('Document Outline:');
    for (const sec of sortedSections.slice(0, 60)) {
      const indent = '  '.repeat(Math.max(0, Math.min(3, (sec.level || 1) - 1)));
      headerLines.push(`${indent}- ${sec.title} (Page ${sec.page})`);
    }
  }

  const headerBlock = headerLines.join('\n');

  const pageBlocks = pages.map((p) => {
    const section = resolveSectionForPage(p.page, sortedSections);
    const body = cleanPageText(p.orderedText || p.lines.map((l) => l.text).join('\n'));
    return {
      page: p.page,
      section,
      body,
      formatted: `=== [Page ${p.page} | Section: ${section}] ===\n${body || '(No extractable text on this page)'}`
    };
  });

  const fullJoined = `${headerBlock}\n\n${pageBlocks.map((b) => b.formatted).join('\n\n')}`;
  if (fullJoined.length <= maxChars) {
    return {
      text: fullJoined,
      includedPages: pages.length,
      totalPages,
      truncated: false,
      charCount: fullJoined.length
    };
  }

  // Document exceeds provider character budget (e.g. a very long thesis or smaller local model).
  // Preserve header, page 1, the current/surrounding pages in full, and proportionally include
  // every remaining page so the AI still has whole-document awareness.
  const currentPage = options.currentPage || 1;
  const priorityPages = new Set<number>([1, currentPage, currentPage - 1, currentPage + 1, pages.length]);
  const reservedHeader = `${headerBlock}\n\n[Note: Full paper spans ${totalPages} pages (${fullJoined.length.toLocaleString()} chars). Key pages are shown in full and remaining pages are condensed to fit the model context window.]`;
  let remainingBudget = Math.max(4000, maxChars - reservedHeader.length - 400);

  // First reserve full text for priority pages (capped individually at 25% of budget)
  const perPriorityCap = Math.floor(remainingBudget * 0.25);
  const renderedMap = new Map<number, string>();
  const nonPriority: typeof pageBlocks = [];

  for (const block of pageBlocks) {
    if (priorityPages.has(block.page)) {
      const text =
        block.formatted.length <= perPriorityCap
          ? block.formatted
          : `${block.formatted.slice(0, perPriorityCap)}\n[...page ${block.page} condensed...]`;
      renderedMap.set(block.page, text);
      remainingBudget = Math.max(0, remainingBudget - text.length - 2);
    } else {
      nonPriority.push(block);
    }
  }

  if (nonPriority.length > 0 && remainingBudget > 200) {
    const perPageSlice = Math.max(260, Math.floor(remainingBudget / nonPriority.length));
    for (const block of nonPriority) {
      if (block.formatted.length <= perPageSlice) {
        renderedMap.set(block.page, block.formatted);
      } else {
        const prefix = `=== [Page ${block.page} | Section: ${block.section}] ===\n`;
        const bodyBudget = Math.max(120, perPageSlice - prefix.length - 36);
        renderedMap.set(
          block.page,
          `${prefix}${block.body.slice(0, bodyBudget)}\n[...condensed...]`
        );
      }
    }
  }

  const assembled = [
    reservedHeader,
    ...pageBlocks
      .map((b) => renderedMap.get(b.page))
      .filter((s): s is string => Boolean(s))
  ].join('\n\n');

  return {
    text: assembled.slice(0, maxChars),
    includedPages: renderedMap.size,
    totalPages,
    truncated: true,
    charCount: Math.min(assembled.length, maxChars)
  };
}

export const SUMMARY_STYLE_OPTIONS: Array<{
  id: SummaryStyle;
  label: string;
  description: string;
}> = [
  {
    id: 'comprehensive',
    label: 'Comprehensive',
    description: 'Complete structured breakdown covering problem, contributions, methods, results, and limitations.'
  },
  {
    id: 'executive',
    label: 'Executive Brief',
    description: 'Concise high-level overview with the core thesis, main results, and key takeaways.'
  },
  {
    id: 'technical',
    label: 'Technical & Methods',
    description: 'Deep dive into equations, algorithms, architecture, assumptions, datasets, and ablations.'
  },
  {
    id: 'section_by_section',
    label: 'Section-by-Section',
    description: 'Ordered walkthrough summarizing every major section from Abstract to Conclusion.'
  }
];

export function buildWholePaperSummaryPrompt(
  style: SummaryStyle,
  options: {
    paperTitle?: string;
    numPages?: number;
    focus?: string;
  } = {}
): string {
  const titleLine = options.paperTitle ? `"${options.paperTitle}"` : 'this paper';
  const pageNote = options.numPages ? ` (all ${options.numPages} pages)` : '';
  const focusClause = options.focus?.trim()
    ? `\n\nAdditional user focus: ${options.focus.trim()}`
    : '';

  const baseGuidelines = `Synthesize the ENTIRE paper ${titleLine}${pageNote} using the full paper text provided. Do NOT limit yourself to a single page. Cite exact [Page X, Section: Y] references for key claims, equations, and numbers. Use clean Markdown headings, bullet lists, and LaTeX ($...$ / $$...$$) for mathematical notation where relevant. Never invent metrics or claims not present in the paper.`;

  if (style === 'executive') {
    return `${baseGuidelines}

Produce an **Executive Brief** structured with:
## One-Paragraph Overview
## Core Research Problem
## Key Approach & Contributions
## Headline Results & Metrics
## Practical Takeaways & Limitations${focusClause}`;
  }

  if (style === 'technical') {
    return `${baseGuidelines}

Produce a **Technical & Methodology Summary** structured with:
## Problem Formulation & Key Assumptions
## Core Method, Architecture & Mathematical Formulation
## Experimental Setup (Datasets, Baselines, Hyperparameters)
## Quantitative Results, Ablations & Theoretical Guarantees
## Technical Limitations & Open Research Questions${focusClause}`;
  }

  if (style === 'section_by_section') {
    return `${baseGuidelines}

Produce a **Section-by-Section Walkthrough** covering every major section of the paper in chronological order (from Abstract / Introduction through Methodology, Experiments / Analysis, Discussion, Conclusion, and notable Appendices if present). Under each section heading, state its page range, main argument, and key findings or equations.${focusClause}`;
  }

  return `${baseGuidelines}

Produce a **Comprehensive Whole-Paper Summary** structured with:
## Executive Overview
## Research Problem & Motivation
## Key Contributions
## Methodology & Core Formulation
## Experiments, Results & Key Evidence
## Limitations, Assumptions & Future Work
## Key Takeaways${focusClause}`;
}
