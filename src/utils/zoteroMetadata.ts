export interface ZoteroCollection {
  id: string | number;
  key: string;
  name: string;
  parentId?: string | number | null;
  parentKey?: string | null;
}

export interface ZoteroMetadata {
  key?: string;
  itemType?: string;
  title: string;
  authors: string;
  year?: string;
  date?: string;
  doi?: string;
  abstract?: string;
  publication?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  place?: string;
  url?: string;
  isbn?: string;
  issn?: string;
  language?: string;
  shortTitle?: string;
  citeKey?: string;
  extra?: string;
  tags?: string[];
  collections?: string[];
  collectionIds?: Array<string | number>;
  collectionKeys?: string[];
  notes?: string[];
  rawBibtex?: string;
  source?: 'zotero-local' | 'zotero-web' | 'zotero-export';
}

export interface ZoteroLibraryItem extends ZoteroMetadata {
  key: string;
  itemId?: number;
  pdfPath?: string | null;
  pdfAttachmentKey?: string | null;
  pdfFileName?: string | null;
  pdfFile?: File | null;
  missingAttachment?: boolean;
}

export interface CollectionTreeNode {
  collection: ZoteroCollection;
  depth: number;
  directCount: number;
  totalCount: number;
  pdfCount: number;
  descendantIds: Set<string>;
}

function cleanStr(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.trim();
}

export function extractYearFromDate(dateStr?: string): string {
  if (!dateStr) return '';
  const m = String(dateStr).match(/\b(18|19|20)\d{2}\b/);
  return m ? m[0] : '';
}

export function extractCiteKeyFromExtra(extra?: string): string {
  if (!extra) return '';
  const m = String(extra).match(/^\s*Citation Key\s*:\s*(\S+)/im);
  return m ? m[1].trim() : '';
}

export function stripHtmlToText(html: string): string {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function sanitizeZoteroMetadata(raw: unknown): ZoteroMetadata | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const title = cleanStr(r.title);
  if (!title) return undefined;

  const strArr = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out = v.map((x) => cleanStr(x)).filter(Boolean);
    return out.length > 0 ? out : undefined;
  };

  const date = cleanStr(r.date);
  const year = cleanStr(r.year) || extractYearFromDate(date);
  const extra = cleanStr(r.extra);
  const citeKey = cleanStr(r.citeKey) || extractCiteKeyFromExtra(extra);

  const meta: ZoteroMetadata = {
    title,
    authors: cleanStr(r.authors),
    ...(cleanStr(r.key) ? { key: cleanStr(r.key) } : {}),
    ...(cleanStr(r.itemType) ? { itemType: cleanStr(r.itemType) } : {}),
    ...(year ? { year } : {}),
    ...(date ? { date } : {}),
    ...(cleanStr(r.doi) ? { doi: cleanStr(r.doi) } : {}),
    ...(cleanStr(r.abstract) ? { abstract: cleanStr(r.abstract) } : {}),
    ...(cleanStr(r.publication) ? { publication: cleanStr(r.publication) } : {}),
    ...(cleanStr(r.volume) ? { volume: cleanStr(r.volume) } : {}),
    ...(cleanStr(r.issue) ? { issue: cleanStr(r.issue) } : {}),
    ...(cleanStr(r.pages) ? { pages: cleanStr(r.pages) } : {}),
    ...(cleanStr(r.publisher) ? { publisher: cleanStr(r.publisher) } : {}),
    ...(cleanStr(r.place) ? { place: cleanStr(r.place) } : {}),
    ...(cleanStr(r.url) ? { url: cleanStr(r.url) } : {}),
    ...(cleanStr(r.isbn) ? { isbn: cleanStr(r.isbn) } : {}),
    ...(cleanStr(r.issn) ? { issn: cleanStr(r.issn) } : {}),
    ...(cleanStr(r.language) ? { language: cleanStr(r.language) } : {}),
    ...(cleanStr(r.shortTitle) ? { shortTitle: cleanStr(r.shortTitle) } : {}),
    ...(citeKey ? { citeKey } : {}),
    ...(extra ? { extra } : {}),
    ...(strArr(r.tags) ? { tags: strArr(r.tags) } : {}),
    ...(strArr(r.collections) ? { collections: strArr(r.collections) } : {}),
    ...(strArr(r.notes) ? { notes: strArr(r.notes) } : {}),
    ...(cleanStr(r.rawBibtex) ? { rawBibtex: cleanStr(r.rawBibtex) } : {}),
    ...(r.source === 'zotero-local' || r.source === 'zotero-web' || r.source === 'zotero-export'
      ? { source: r.source }
      : {})
  };
  return meta;
}

export function itemHasPdf(item: ZoteroLibraryItem): boolean {
  return Boolean(item.pdfPath || item.pdfAttachmentKey || item.pdfFile);
}

export function getItemCollectionTokens(item: ZoteroLibraryItem): Set<string> {
  const tokens = new Set<string>();
  for (const id of item.collectionIds || []) {
    if (id !== null && id !== undefined && String(id) !== '') tokens.add(String(id));
  }
  for (const key of item.collectionKeys || []) {
    if (key) tokens.add(String(key));
  }
  return tokens;
}

export function buildCollectionTree(
  collections: ZoteroCollection[],
  items: ZoteroLibraryItem[]
): CollectionTreeNode[] {
  if (!collections.length) return [];

  const byId = new Map<string, ZoteroCollection>();
  const childrenMap = new Map<string, ZoteroCollection[]>();
  const roots: ZoteroCollection[] = [];

  for (const col of collections) {
    const idStr = String(col.id ?? col.key);
    byId.set(idStr, col);
    if (col.key) byId.set(String(col.key), col);
  }

  for (const col of collections) {
    const parentToken =
      col.parentId !== null && col.parentId !== undefined && String(col.parentId) !== ''
        ? String(col.parentId)
        : col.parentKey
        ? String(col.parentKey)
        : '';
    const parent = parentToken ? byId.get(parentToken) : undefined;
    if (parent) {
      const pKey = String(parent.id ?? parent.key);
      const list = childrenMap.get(pKey) || [];
      list.push(col);
      childrenMap.set(pKey, list);
    } else {
      roots.push(col);
    }
  }

  const sortAlpha = (a: ZoteroCollection, b: ZoteroCollection) =>
    (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
  roots.sort(sortAlpha);
  for (const list of childrenMap.values()) list.sort(sortAlpha);

  const collectDescendantTokens = (col: ZoteroCollection, visited = new Set<string>()): Set<string> => {
    const tokens = new Set<string>();
    const idStr = String(col.id ?? col.key);
    if (visited.has(idStr)) return tokens;
    visited.add(idStr);
    tokens.add(idStr);
    if (col.key) tokens.add(String(col.key));
    for (const child of childrenMap.get(idStr) || []) {
      for (const t of collectDescendantTokens(child, visited)) tokens.add(t);
    }
    return tokens;
  };

  const result: CollectionTreeNode[] = [];
  const walk = (col: ZoteroCollection, depth: number, visited: Set<string>) => {
    const idStr = String(col.id ?? col.key);
    if (visited.has(idStr)) return;
    visited.add(idStr);

    const directTokens = new Set<string>([idStr]);
    if (col.key) directTokens.add(String(col.key));
    const descendantIds = collectDescendantTokens(col);

    let directCount = 0;
    let totalCount = 0;
    let pdfCount = 0;

    for (const it of items) {
      const itemTokens = getItemCollectionTokens(it);
      let inDirect = false;
      for (const dt of directTokens) {
        if (itemTokens.has(dt)) {
          inDirect = true;
          break;
        }
      }
      if (inDirect) directCount += 1;

      let inSubtree = inDirect;
      if (!inSubtree) {
        for (const dt of descendantIds) {
          if (itemTokens.has(dt)) {
            inSubtree = true;
            break;
          }
        }
      }
      if (inSubtree) {
        totalCount += 1;
        if (itemHasPdf(it)) pdfCount += 1;
      }
    }

    result.push({
      collection: col,
      depth,
      directCount,
      totalCount,
      pdfCount,
      descendantIds
    });

    for (const child of childrenMap.get(idStr) || []) {
      walk(child, depth + 1, visited);
    }
  };

  const visited = new Set<string>();
  for (const root of roots) {
    walk(root, 0, visited);
  }
  return result;
}

// --- BibTeX / Better BibTeX & CSL-JSON export folder parsing ---

function unwrapBibValue(raw: string): string {
  let s = raw.trim();
  while (
    (s.startsWith('{') && s.endsWith('}')) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    // Only strip outer braces if balanced
    if (s.startsWith('{')) {
      let depth = 0;
      let balancedOuter = true;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') depth--;
        if (depth === 0 && i < s.length - 1) {
          balancedOuter = false;
          break;
        }
      }
      if (!balancedOuter) break;
    }
    s = s.slice(1, -1).trim();
  }
  return s
    .replace(/\\&/g, '&')
    .replace(/\\%/g, '%')
    .replace(/\\_/g, '_')
    .replace(/\{\\['"`^~cuvH]\{?([A-Za-z])\}?\}/g, '$1')
    .replace(/\{([^{}]+)\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripOuterDelimiters(raw: string): string {
  let s = raw.trim();
  while (
    (s.startsWith('{') && s.endsWith('}')) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    if (s.startsWith('{')) {
      let depth = 0;
      let balancedOuter = true;
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '{') depth++;
        else if (s[i] === '}') depth--;
        if (depth === 0 && i < s.length - 1) {
          balancedOuter = false;
          break;
        }
      }
      if (!balancedOuter) break;
    }
    s = s.slice(1, -1).trim();
  }
  return s;
}

function formatBibAuthors(raw: string): string {
  if (!raw) return '';
  const unwrapped = stripOuterDelimiters(raw);
  return unwrapped
    .split(/\s+and\s+/i)
    .map((part) => {
      const p = unwrapBibValue(part);
      if (p.includes(',')) {
        const [last, first] = p.split(',').map((s) => s.trim());
        return [first, last].filter(Boolean).join(' ');
      }
      return p;
    })
    .filter(Boolean)
    .join(', ');
}

function mapBibTypeToZoteroType(bibType: string): string {
  const t = bibType.toLowerCase();
  if (t === 'article') return 'journalArticle';
  if (t === 'inproceedings' || t === 'conference') return 'conferencePaper';
  if (t === 'book') return 'book';
  if (t === 'incollection' || t === 'inbook') return 'bookSection';
  if (t === 'phdthesis' || t === 'mastersthesis') return 'thesis';
  if (t === 'techreport') return 'report';
  return 'document';
}

function parseBibFilePaths(rawFileField: string): string[] {
  if (!rawFileField) return [];
  // Zotero / BetterBibTeX format: "Label:files/12/paper.pdf:application/pdf;..."
  const entries = rawFileField.split(';');
  const paths: string[] = [];
  for (const entry of entries) {
    const cleaned = entry.replace(/\\:/g, '__COLON__').trim();
    const parts = cleaned.split(':').map((p) => p.replace(/__COLON__/g, ':').trim());
    for (const part of parts) {
      if (part.toLowerCase().endsWith('.pdf')) {
        paths.push(part.replace(/\\/g, '/'));
      }
    }
  }
  return paths;
}

export interface ParsedExportEntry {
  metadata: ZoteroMetadata;
  fileHints: string[];
}

export function parseBibtexEntries(bibtexText: string): ParsedExportEntry[] {
  const entries: ParsedExportEntry[] = [];
  const text = String(bibtexText || '');
  let idx = 0;

  while (idx < text.length) {
    const at = text.indexOf('@', idx);
    if (at === -1) break;

    const headerMatch = text.slice(at).match(/^@([a-zA-Z]+)\s*[{(]/);
    if (!headerMatch) {
      idx = at + 1;
      continue;
    }

    const entryType = headerMatch[1].toLowerCase();
    const openChar = text[at + headerMatch[0].length - 1];
    const closeChar = openChar === '{' ? '}' : ')';

    // Walk balanced braces/parens to find end of entry
    let pos = at + headerMatch[0].length;
    let depth = 1;
    let inQuotes = false;
    while (pos < text.length && depth > 0) {
      const ch = text[pos];
      if (ch === '"' && text[pos - 1] !== '\\') {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        if (ch === openChar) depth++;
        else if (ch === closeChar) depth--;
      }
      pos++;
    }

    const rawEntry = text.slice(at, pos).trim();
    const body = text.slice(at + headerMatch[0].length, pos - 1);
    idx = pos;

    if (['comment', 'preamble', 'string'].includes(entryType)) continue;

    const commaIdx = body.indexOf(',');
    if (commaIdx === -1) continue;
    const citeKey = body.slice(0, commaIdx).trim();
    const fieldsBody = body.slice(commaIdx + 1);

    // Parse key = value pairs respecting nested braces & quotes
    const fields: Record<string, string> = {};
    let fPos = 0;
    while (fPos < fieldsBody.length) {
      while (fPos < fieldsBody.length && /[\s,]/.test(fieldsBody[fPos])) fPos++;
      if (fPos >= fieldsBody.length) break;

      const eqIdx = fieldsBody.indexOf('=', fPos);
      if (eqIdx === -1) break;
      const fieldName = fieldsBody.slice(fPos, eqIdx).trim().toLowerCase();
      fPos = eqIdx + 1;
      while (fPos < fieldsBody.length && /\s/.test(fieldsBody[fPos])) fPos++;

      let valStart = fPos;
      if (fieldsBody[fPos] === '{') {
        let d = 0;
        while (fPos < fieldsBody.length) {
          if (fieldsBody[fPos] === '{' && fieldsBody[fPos - 1] !== '\\') d++;
          else if (fieldsBody[fPos] === '}' && fieldsBody[fPos - 1] !== '\\') {
            d--;
            if (d === 0) {
              fPos++;
              break;
            }
          }
          fPos++;
        }
      } else if (fieldsBody[fPos] === '"') {
        fPos++;
        while (fPos < fieldsBody.length) {
          if (fieldsBody[fPos] === '"' && fieldsBody[fPos - 1] !== '\\') {
            fPos++;
            break;
          }
          fPos++;
        }
      } else {
        while (fPos < fieldsBody.length && fieldsBody[fPos] !== ',' && fieldsBody[fPos] !== '\n') {
          fPos++;
        }
      }
      const rawVal = fieldsBody.slice(valStart, fPos).trim();
      if (fieldName) fields[fieldName] = rawVal;
    }

    const title = unwrapBibValue(fields.title || '');
    if (!title) continue;

    const authors = formatBibAuthors(fields.author || fields.editor || '');
    const date = unwrapBibValue(fields.date || fields.year || '');
    const year = unwrapBibValue(fields.year || '') || extractYearFromDate(date);
    const publication = unwrapBibValue(
      fields.journaltitle || fields.journal || fields.booktitle || fields.series || ''
    );
    const tags = unwrapBibValue(fields.keywords || '')
      .split(/[,;]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const notes = fields.annote || fields.note ? [unwrapBibValue(fields.annote || fields.note)] : [];
    const fileHints = parseBibFilePaths(unwrapBibValue(fields.file || ''));

    entries.push({
      fileHints,
      metadata: {
        key: citeKey || `bib-${entries.length + 1}`,
        citeKey: citeKey || undefined,
        itemType: mapBibTypeToZoteroType(entryType),
        title,
        authors,
        year,
        date,
        doi: unwrapBibValue(fields.doi || ''),
        abstract: unwrapBibValue(fields.abstract || ''),
        publication,
        volume: unwrapBibValue(fields.volume || ''),
        issue: unwrapBibValue(fields.number || fields.issue || ''),
        pages: unwrapBibValue(fields.pages || '').replace(/--/g, '–'),
        publisher: unwrapBibValue(fields.publisher || fields.institution || fields.school || ''),
        place: unwrapBibValue(fields.address || fields.location || ''),
        url: unwrapBibValue(fields.url || ''),
        isbn: unwrapBibValue(fields.isbn || ''),
        issn: unwrapBibValue(fields.issn || ''),
        language: unwrapBibValue(fields.language || fields.langid || ''),
        shortTitle: unwrapBibValue(fields.shorttitle || ''),
        tags,
        notes,
        rawBibtex: rawEntry,
        source: 'zotero-export'
      }
    });
  }

  return entries;
}

export function parseCslJsonEntries(jsonText: string): ParsedExportEntry[] {
  try {
    const parsed = JSON.parse(jsonText);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    const results: ParsedExportEntry[] = [];

    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const title = cleanStr(item.title);
      if (!title) continue;

      const authors = Array.isArray(item.author)
        ? item.author
            .map((a: any) =>
              a?.literal ? String(a.literal).trim() : [a?.given, a?.family].filter(Boolean).join(' ').trim()
            )
            .filter(Boolean)
            .join(', ')
        : cleanStr(item.authors);

      const dateParts = item.issued?.['date-parts']?.[0];
      const date = Array.isArray(dateParts)
        ? dateParts.join('-')
        : cleanStr(item.issued?.raw || item.date);
      const year = (Array.isArray(dateParts) && dateParts[0] ? String(dateParts[0]) : '') || extractYearFromDate(date);

      const fileHints: string[] = [];
      if (Array.isArray(item.attachments)) {
        for (const att of item.attachments) {
          if (typeof att?.path === 'string' && att.path.toLowerCase().endsWith('.pdf')) {
            fileHints.push(att.path.replace(/\\/g, '/'));
          }
        }
      }

      results.push({
        fileHints,
        metadata: {
          key: cleanStr(item.id) || `csl-${results.length + 1}`,
          citeKey: cleanStr(item['citation-key'] || item.id) || undefined,
          itemType: cleanStr(item.type) || 'journalArticle',
          title,
          authors,
          year,
          date,
          doi: cleanStr(item.DOI || item.doi),
          abstract: cleanStr(item.abstract),
          publication: cleanStr(item['container-title'] || item.publication),
          volume: item.volume !== undefined ? String(item.volume) : '',
          issue: item.issue !== undefined ? String(item.issue) : '',
          pages: cleanStr(item.page || item.pages),
          publisher: cleanStr(item.publisher),
          place: cleanStr(item['publisher-place']),
          url: cleanStr(item.URL || item.url),
          isbn: cleanStr(item.ISBN),
          issn: cleanStr(item.ISSN),
          language: cleanStr(item.language),
          shortTitle: cleanStr(item['title-short']),
          tags: Array.isArray(item.tags)
            ? item.tags.map((t: any) => (typeof t === 'string' ? t : t?.tag || '')).filter(Boolean)
            : [],
          notes: cleanStr(item.note) ? [cleanStr(item.note)] : [],
          source: 'zotero-export'
        }
      });
    }
    return results;
  } catch {
    return [];
  }
}

function normalizeMatchKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchExportedFolderFiles(
  files: File[],
  parsedEntries: ParsedExportEntry[],
  folderName: string
): ZoteroLibraryItem[] {
  const pdfFiles = files.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
  const usedPdfs = new Set<File>();
  const matchedItems: ZoteroLibraryItem[] = [];

  const getRelPath = (f: File) =>
    String((f as any).webkitRelativePath || f.name).replace(/\\/g, '/');

  // Pass 1: Match entries with explicit file hints (from BibTeX `file = {...}` or CSL attachments)
  const unmatchedEntries: ParsedExportEntry[] = [];
  for (const entry of parsedEntries) {
    let matchedPdf: File | null = null;
    for (const hint of entry.fileHints) {
      const hintLower = hint.toLowerCase();
      const hintBase = hintLower.split('/').pop() || hintLower;
      matchedPdf =
        pdfFiles.find((f) => {
          if (usedPdfs.has(f)) return false;
          const rel = getRelPath(f).toLowerCase();
          return rel.endsWith(hintLower) || f.name.toLowerCase() === hintBase;
        }) || null;
      if (matchedPdf) break;
    }

    if (matchedPdf) {
      usedPdfs.add(matchedPdf);
      matchedItems.push({
        ...entry.metadata,
        key: entry.metadata.key || `exp-${matchedItems.length + 1}`,
        collections: entry.metadata.collections?.length ? entry.metadata.collections : [folderName],
        pdfFile: matchedPdf,
        pdfFileName: matchedPdf.name,
        pdfPath: (matchedPdf as any).path || null,
        missingAttachment: false
      });
    } else {
      unmatchedEntries.push(entry);
    }
  }

  // Pass 2: Fuzzy filename-to-title / author+year matching for remaining entries
  for (const entry of unmatchedEntries) {
    const titleWords = normalizeMatchKey(entry.metadata.title)
      .split(' ')
      .filter((w) => w.length >= 4);
    const firstAuthorLast = (entry.metadata.authors || '')
      .split(',')[0]
      ?.trim()
      .split(/\s+/)
      .pop()
      ?.toLowerCase() || '';
    const year = entry.metadata.year || '';

    let bestPdf: File | null = null;
    let bestScore = 0;

    for (const pdf of pdfFiles) {
      if (usedPdfs.has(pdf)) continue;
      const nameNorm = normalizeMatchKey(pdf.name);
      const nameTokens = new Set(nameNorm.split(' ').filter((w) => w.length >= 3));
      let score = 0;
      for (const tw of titleWords) {
        if (nameTokens.has(tw) || nameNorm.includes(tw)) score += 2;
      }
      if (firstAuthorLast && firstAuthorLast.length >= 3 && nameNorm.includes(firstAuthorLast)) {
        score += 3;
      }
      if (year && nameNorm.includes(year)) {
        score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestPdf = pdf;
      }
    }

    if (bestPdf && bestScore >= 4) {
      usedPdfs.add(bestPdf);
      matchedItems.push({
        ...entry.metadata,
        key: entry.metadata.key || `exp-${matchedItems.length + 1}`,
        collections: entry.metadata.collections?.length ? entry.metadata.collections : [folderName],
        pdfFile: bestPdf,
        pdfFileName: bestPdf.name,
        pdfPath: (bestPdf as any).path || null,
        missingAttachment: false
      });
    } else {
      matchedItems.push({
        ...entry.metadata,
        key: entry.metadata.key || `exp-${matchedItems.length + 1}`,
        collections: entry.metadata.collections?.length ? entry.metadata.collections : [folderName],
        pdfFile: null,
        pdfPath: null,
        missingAttachment: true
      });
    }
  }

  // Pass 3: Include any remaining PDFs in the folder that had no BibTeX/CSL entry
  for (const pdf of pdfFiles) {
    if (usedPdfs.has(pdf)) continue;
    matchedItems.push({
      key: `pdf-${matchedItems.length + 1}-${pdf.name}`,
      title: pdf.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim(),
      authors: '',
      collections: [folderName],
      pdfFile: pdf,
      pdfFileName: pdf.name,
      pdfPath: (pdf as any).path || null,
      missingAttachment: false,
      source: 'zotero-export'
    });
  }

  return matchedItems;
}
