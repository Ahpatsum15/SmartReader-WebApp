import type { ExtractedPageLayout, TocSection } from './pdfAnalyzer';

export interface RagChunk {
  id: string;
  page: number;
  endPage: number;
  section: string;
  text: string;
  wordTokens: string[];
  tf: Record<string, number>;
  ngramCounts: Map<string, number>;
  ngramNorm: number;
}

export interface PaperRagIndex {
  chunks: RagChunk[];
  avgDocLen: number;
  idf: Record<string, number>;
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
  'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'this', 'these', 'those', 'we', 'our', 'they', 'their',
  'can', 'could', 'would', 'should', 'may', 'might', 'what', 'which', 'who',
  'how', 'when', 'where', 'why', 'do', 'does', 'did', 'not', 'or', 'but', 'if'
]);

function tokenizeWords(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g) || [];
  return matches.filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

function buildNgrams(text: string, n = 4): { counts: Map<string, number>; norm: number } {
  const cleaned = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const counts = new Map<string, number>();
  if (!cleaned) return { counts, norm: 0 };
  if (cleaned.length < n) {
    counts.set(cleaned, 1);
    return { counts, norm: 1 };
  }
  for (let i = 0; i <= cleaned.length - n; i++) {
    const g = cleaned.slice(i, i + n);
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  let sqSum = 0;
  for (const v of counts.values()) sqSum += v * v;
  return { counts, norm: Math.sqrt(sqSum) || 1 };
}

export function buildPaperRagIndex(
  pages: ExtractedPageLayout[],
  sections: TocSection[],
  targetChars = 1100,
  overlapChars = 200
): PaperRagIndex {
  const sortedSections = [...sections].sort((a, b) => a.page - b.page);
  const rawChunks: Array<{ page: number; endPage: number; section: string; text: string }> = [];

  let bufText = '';
  let bufPage = 1;
  let bufEndPage = 1;
  let bufSection = 'Title / Front Matter';

  const flush = () => {
    const cleaned = bufText.trim();
    if (cleaned.length >= 30) {
      rawChunks.push({
        page: bufPage,
        endPage: bufEndPage,
        section: bufSection,
        text: cleaned
      });
    }
    bufText = '';
  };

  for (const p of pages) {
    const activeSec =
      [...sortedSections].reverse().find((s) => s.page <= p.page)?.title || bufSection;
    const paragraphs = p.orderedText
      .split(/\n{2,}/)
      .map((para) => para.trim())
      .filter(Boolean);

    const blocks = paragraphs.length > 0 ? paragraphs : p.lines.map((l) => l.text);
    let currentSection = activeSec;

    for (const block of blocks) {
      if (!block) continue;
      // Update section if block matches a known heading
      const matchedSec = sortedSections.find(
        (s) => s.page === p.page && block.toLowerCase().startsWith(s.title.toLowerCase())
      );
      if (matchedSec) currentSection = matchedSec.title;

      if (bufText && currentSection !== bufSection && bufText.length >= 30) {
        flush();
      }
      if (!bufText) {
        bufSection = currentSection;
        bufPage = p.page;
      }

      if (bufText && bufText.length + block.length + 2 > targetChars) {
        const prev = bufText;
        flush();
        bufSection = currentSection;
        bufPage = p.page;
        bufText = prev.slice(-overlapChars) + '\n\n' + block;
      } else {
        bufText = bufText ? `${bufText}\n\n${block}` : block;
      }
      bufEndPage = p.page;
    }
  }
  flush();

  const df: Record<string, number> = {};
  const chunks: RagChunk[] = rawChunks.map((rc, idx) => {
    const words = tokenizeWords(rc.text);
    const tf: Record<string, number> = {};
    const seen = new Set<string>();
    for (const w of words) {
      tf[w] = (tf[w] || 0) + 1;
      if (!seen.has(w)) {
        seen.add(w);
        df[w] = (df[w] || 0) + 1;
      }
    }
    const { counts, norm } = buildNgrams(rc.text);
    return {
      id: `c-${idx}`,
      page: rc.page,
      endPage: rc.endPage,
      section: rc.section,
      text: rc.text,
      wordTokens: words,
      tf,
      ngramCounts: counts,
      ngramNorm: norm
    };
  });

  const N = Math.max(1, chunks.length);
  const idf: Record<string, number> = {};
  for (const [term, count] of Object.entries(df)) {
    idf[term] = Math.log((N - count + 0.5) / (count + 0.5) + 1);
  }
  const avgDocLen =
    chunks.reduce((sum, c) => sum + c.wordTokens.length, 0) / Math.max(1, chunks.length);

  return { chunks, avgDocLen, idf };
}

export function queryPaperRag(
  index: PaperRagIndex | null,
  query: string,
  topK = 5
): Array<{ id: string; page: number; endPage: number; section: string; text: string; score: number }> {
  if (!index || index.chunks.length === 0 || !query.trim()) return [];

  const qTokens = tokenizeWords(query);
  const qNgram = buildNgrams(query);
  const k1 = 1.5;
  const b = 0.75;

  const bm25Scores = index.chunks.map((chunk) => {
    let score = 0;
    const dl = Math.max(1, chunk.wordTokens.length);
    for (const term of qTokens) {
      const f = chunk.tf[term] || 0;
      if (f === 0) continue;
      const idfVal = index.idf[term] || 0.1;
      score += (idfVal * f * (k1 + 1)) / (f + k1 * (1 - b + (b * dl) / Math.max(1, index.avgDocLen)));
    }
    return score;
  });

  const simScores = index.chunks.map((chunk) => {
    if (qNgram.norm === 0 || chunk.ngramNorm === 0) return 0;
    let dot = 0;
    for (const [gram, qVal] of qNgram.counts.entries()) {
      const cVal = chunk.ngramCounts.get(gram);
      if (cVal) dot += qVal * cVal;
    }
    return dot / (qNgram.norm * chunk.ngramNorm);
  });

  const bm25Order = bm25Scores
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.i);
  const simOrder = simScores
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.i);

  const rrfScores = new Array<number>(index.chunks.length).fill(0);
  const rrfK = 60;
  bm25Order.forEach((idx, rank) => {
    if (bm25Scores[idx] > 0) rrfScores[idx] += 1 / (rrfK + rank + 1);
  });
  simOrder.forEach((idx, rank) => {
    if (simScores[idx] > 0) rrfScores[idx] += 1 / (rrfK + rank + 1);
  });

  // Boost section-title matches
  const qLower = query.toLowerCase();
  index.chunks.forEach((c, idx) => {
    if (c.section && qLower.includes(c.section.toLowerCase())) {
      rrfScores[idx] += 0.015;
    }
  });

  return rrfScores
    .map((score, idx) => ({ score, chunk: index.chunks[idx] }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ score, chunk }) => ({
      id: chunk.id,
      page: chunk.page,
      endPage: chunk.endPage,
      section: chunk.section,
      text: chunk.text,
      score: Number(score.toFixed(4))
    }));
}
