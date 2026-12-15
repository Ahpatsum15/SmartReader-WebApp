export interface CitationInput {
  title?: string;
  authors?: string | string[];
  year?: string | number | null;
  doi?: string;
  venue?: string;
}

function normalizeAuthors(authors?: string | string[]): string[] {
  if (!authors) return [];
  if (Array.isArray(authors)) return authors.map((a) => a.trim()).filter(Boolean);
  return authors
    .split(/,|;|\band\b/i)
    .map((a) => a.trim())
    .filter(Boolean);
}

function extractYear(year?: string | number | null): string {
  if (year !== undefined && year !== null && String(year).trim()) {
    const match = String(year).match(/\b(19|20)\d{2}\b/);
    if (match) return match[0];
  }
  return String(new Date().getFullYear());
}

function makeCiteKey(title: string, authorList: string[], year: string): string {
  const firstAuthor = authorList[0] || 'paper';
  const lastWord = firstAuthor.split(/\s+/).pop() || 'author';
  const cleanAuthor = lastWord.toLowerCase().replace(/[^a-z0-9]/g, '') || 'author';
  const titleWord =
    (title || 'work')
      .toLowerCase()
      .split(/\s+/)
      .find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'into', 'for'].includes(w))
      ?.replace(/[^a-z0-9]/g, '') || 'paper';
  return `${cleanAuthor}${year}${titleWord}`;
}

export function buildBibtex(input: CitationInput): string {
  const title = (input.title || 'Untitled Paper').trim();
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const key = makeCiteKey(title, authors, year);
  const authorLine = authors.length > 0 ? authors.join(' and ') : 'Unknown Author';

  const lines = [
    `@article{${key},`,
    `  title={${title}},`,
    `  author={${authorLine}},`,
    `  year={${year}}${input.doi || input.venue ? ',' : ''}`
  ];
  if (input.venue) {
    lines.push(`  journal={${input.venue}}${input.doi ? ',' : ''}`);
  }
  if (input.doi) {
    lines.push(`  doi={${input.doi}}`);
  }
  lines.push('}');
  return lines.join('\n');
}

export function buildApa(input: CitationInput): string {
  const title = (input.title || 'Untitled Paper').trim();
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const authorStr = authors.length > 0 ? authors.join(', ') : 'Unknown Author';
  const doiStr = input.doi ? ` https://doi.org/${input.doi.replace(/^https?:\/\/doi\.org\//i, '')}` : '';
  return `${authorStr} (${year}). ${title}.${doiStr}`.trim();
}

export function buildRis(input: CitationInput): string {
  const title = (input.title || 'Untitled Paper').trim();
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const lines = ['TY  - JOUR', `TI  - ${title}`];
  for (const a of authors) {
    lines.push(`AU  - ${a}`);
  }
  lines.push(`PY  - ${year}`);
  if (input.doi) lines.push(`DO  - ${input.doi}`);
  lines.push('ER  - ');
  return lines.join('\n');
}
