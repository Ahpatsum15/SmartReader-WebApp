export interface CitationInput {
  title?: string;
  authors?: string | string[];
  year?: string | number | null;
  doi?: string;
  venue?: string;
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
  rawBibtex?: string;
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
    const match = String(year).match(/\b(18|19|20)\d{2}\b/);
    if (match) return match[0];
  }
  return String(new Date().getFullYear());
}

function makeCiteKey(title: string, authorList: string[], year: string, preferredKey?: string): string {
  const cleanedPreferred = (preferredKey || '').replace(/[^a-zA-Z0-9_:-]/g, '').trim();
  if (cleanedPreferred) return cleanedPreferred;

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

function mapItemTypeToBibtex(itemType?: string): { entryType: string; venueField: 'journal' | 'booktitle' } {
  const t = (itemType || '').toLowerCase();
  if (t === 'conferencepaper' || t === 'inproceedings' || t === 'paper-conference') {
    return { entryType: 'inproceedings', venueField: 'booktitle' };
  }
  if (t === 'booksection' || t === 'incollection' || t === 'chapter') {
    return { entryType: 'incollection', venueField: 'booktitle' };
  }
  if (t === 'book') {
    return { entryType: 'book', venueField: 'booktitle' };
  }
  if (t === 'thesis') {
    return { entryType: 'phdthesis', venueField: 'journal' };
  }
  if (t === 'report') {
    return { entryType: 'techreport', venueField: 'journal' };
  }
  if (t === 'preprint' || t === 'manuscript' || t === 'webpage' || t === 'document') {
    return { entryType: 'misc', venueField: 'journal' };
  }
  return { entryType: 'article', venueField: 'journal' };
}

function mapItemTypeToRis(itemType?: string): string {
  const t = (itemType || '').toLowerCase();
  if (t === 'conferencepaper' || t === 'inproceedings' || t === 'paper-conference') return 'CONF';
  if (t === 'book') return 'BOOK';
  if (t === 'booksection' || t === 'incollection' || t === 'chapter') return 'CHAP';
  if (t === 'thesis') return 'THES';
  if (t === 'report') return 'RPRT';
  return 'JOUR';
}

export function buildBibtex(input: CitationInput): string {
  if (input.rawBibtex && input.rawBibtex.trim().startsWith('@')) {
    return input.rawBibtex.trim();
  }

  const title = (input.title || 'Untitled Paper').trim();
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const key = makeCiteKey(title, authors, year, input.citeKey);
  const authorLine = authors.length > 0 ? authors.join(' and ') : 'Unknown Author';
  const venue = (input.venue || input.publication || '').trim();
  const { entryType, venueField } = mapItemTypeToBibtex(input.itemType);

  const fields: Array<[string, string]> = [
    ['title', title],
    ['author', authorLine],
    ['year', year]
  ];

  if (venue) fields.push([venueField, venue]);
  if (input.volume?.trim()) fields.push(['volume', input.volume.trim()]);
  if (input.issue?.trim()) fields.push(['number', input.issue.trim()]);
  if (input.pages?.trim()) fields.push(['pages', input.pages.trim()]);
  if (input.publisher?.trim()) fields.push(['publisher', input.publisher.trim()]);
  if (input.place?.trim()) fields.push(['address', input.place.trim()]);
  if (input.doi?.trim()) fields.push(['doi', input.doi.trim()]);
  if (input.url?.trim()) fields.push(['url', input.url.trim()]);
  if (input.isbn?.trim()) fields.push(['isbn', input.isbn.trim()]);
  if (input.issn?.trim()) fields.push(['issn', input.issn.trim()]);

  const lines = [`@${entryType}{${key},`];
  fields.forEach(([k, v], i) => {
    lines.push(`  ${k}={${v}}${i < fields.length - 1 ? ',' : ''}`);
  });
  lines.push('}');
  return lines.join('\n');
}

export function buildApa(input: CitationInput): string {
  const title = (input.title || 'Untitled Paper').trim().replace(/\.$/, '');
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const authorStr = authors.length > 0 ? authors.join(', ') : 'Unknown Author';
  const venue = (input.venue || input.publication || '').trim();

  const parts: string[] = [`${authorStr} (${year}).`, `${title}.`];

  const pubDetails: string[] = [];
  if (venue) {
    let v = venue;
    if (input.volume?.trim()) {
      v += `, ${input.volume.trim()}`;
      if (input.issue?.trim()) v += `(${input.issue.trim()})`;
    }
    if (input.pages?.trim()) {
      v += `, ${input.pages.trim()}`;
    }
    pubDetails.push(`${v}.`);
  } else if (input.publisher?.trim()) {
    pubDetails.push(`${input.publisher.trim()}.`);
  }
  if (venue && input.publisher?.trim() && (input.itemType === 'book' || input.itemType === 'bookSection' || input.itemType === 'conferencePaper')) {
    pubDetails.push(`${input.publisher.trim()}.`);
  }
  if (pubDetails.length > 0) {
    parts.push(pubDetails.join(' '));
  }

  if (input.doi?.trim()) {
    parts.push(`https://doi.org/${input.doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')}`);
  } else if (input.url?.trim()) {
    parts.push(input.url.trim());
  }

  return parts.join(' ').trim();
}

export function buildRis(input: CitationInput): string {
  const title = (input.title || 'Untitled Paper').trim();
  const authors = normalizeAuthors(input.authors);
  const year = extractYear(input.year);
  const venue = (input.venue || input.publication || '').trim();
  const lines = [`TY  - ${mapItemTypeToRis(input.itemType)}`, `TI  - ${title}`];
  for (const a of authors) {
    lines.push(`AU  - ${a}`);
  }
  lines.push(`PY  - ${year}`);
  if (venue) lines.push(`JO  - ${venue}`);
  if (input.volume?.trim()) lines.push(`VL  - ${input.volume.trim()}`);
  if (input.issue?.trim()) lines.push(`IS  - ${input.issue.trim()}`);
  if (input.pages?.trim()) {
    const pageParts = input.pages.trim().split(/\s*[-–—]+\s*/);
    if (pageParts.length >= 2 && pageParts[0] && pageParts[1]) {
      lines.push(`SP  - ${pageParts[0]}`);
      lines.push(`EP  - ${pageParts[1]}`);
    } else {
      lines.push(`SP  - ${input.pages.trim()}`);
    }
  }
  if (input.publisher?.trim()) lines.push(`PB  - ${input.publisher.trim()}`);
  if (input.doi?.trim()) lines.push(`DO  - ${input.doi.trim()}`);
  if (input.url?.trim()) lines.push(`UR  - ${input.url.trim()}`);
  if (input.isbn?.trim()) lines.push(`SN  - ${input.isbn.trim()}`);
  if (input.issn?.trim()) lines.push(`SN  - ${input.issn.trim()}`);
  lines.push('ER  - ');
  return lines.join('\n');
}
