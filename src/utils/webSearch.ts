export interface WebSourceLink {
  url: string;
  title: string;
}

export interface AcademicWebResult {
  title: string;
  authors: string;
  year: string;
  venue: string;
  url: string;
  snippet: string;
}

export function sanitizeWebUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function reconstructOpenAlexAbstract(invertedIndex: Record<string, number[]> | null | undefined): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const positions: string[] = [];
  for (const [word, idxs] of Object.entries(invertedIndex)) {
    if (!Array.isArray(idxs)) continue;
    for (const pos of idxs) {
      if (typeof pos === 'number' && pos >= 0 && pos < 2000) {
        positions[pos] = word;
      }
    }
  }
  return positions.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function buildAcademicSearchQuery({
  prompt = '',
  quoteText = '',
  matchedReferences = []
}: {
  prompt?: string;
  quoteText?: string;
  matchedReferences?: string[];
}): string {
  if (Array.isArray(matchedReferences) && matchedReferences.length > 0) {
    const ref = String(matchedReferences[0] || '')
      .replace(/^\s*(?:\[\d+\]|\d+[.)])\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (ref.length >= 12) {
      return ref.slice(0, 220);
    }
  }
  const cleanPrompt = String(prompt || '').replace(/\s+/g, ' ').trim();
  const cleanQuote = String(quoteText || '').replace(/\s+/g, ' ').trim();
  if (cleanPrompt.length >= 8) return cleanPrompt.slice(0, 200);
  return cleanQuote.slice(0, 200);
}

async function searchOpenAlex(query: string, maxResults = 4): Promise<AcademicWebResult[]> {
  if (!query) return [];
  try {
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${Math.min(maxResults, 5)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SmartReader/1.1 (academic-assistant)' },
      signal: AbortSignal.timeout(5500)
    });
    if (!res.ok) return [];
    const data = (await res.json()) as any;
    const results = Array.isArray(data?.results) ? data.results : [];
    const out: AcademicWebResult[] = [];
    for (const w of results) {
      const title = String(w?.display_name || w?.title || '').trim();
      if (!title) continue;
      const authors = (w?.authorships || [])
        .slice(0, 6)
        .map((a: any) => a?.author?.display_name)
        .filter(Boolean)
        .join(', ');
      const venue = String(w?.primary_location?.source?.display_name || '');
      const candidateUrl = w?.primary_location?.landing_page_url || w?.doi || w?.id || '';
      const safeUrl = sanitizeWebUrl(candidateUrl);
      const abstractText = reconstructOpenAlexAbstract(w?.abstract_inverted_index);
      out.push({
        title,
        authors,
        year: w?.publication_year ? String(w.publication_year) : '',
        venue,
        url: safeUrl,
        snippet: abstractText || (w?.cited_by_count ? `Cited by ${w.cited_by_count} works.` : '')
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchCrossref(query: string, maxResults = 3): Promise<AcademicWebResult[]> {
  if (!query) return [];
  try {
    const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(query)}&rows=${Math.min(maxResults, 4)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SmartReader/1.1' },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return [];
    const data = (await res.json()) as any;
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    const out: AcademicWebResult[] = [];
    for (const w of items) {
      const title = Array.isArray(w?.title) ? String(w.title[0] || '').trim() : '';
      if (!title) continue;
      const authors = (w?.author || [])
        .slice(0, 6)
        .map((a: any) => [a.given, a.family].filter(Boolean).join(' '))
        .filter(Boolean)
        .join(', ');
      const year = w?.published?.['date-parts']?.[0]?.[0] || w?.created?.['date-parts']?.[0]?.[0] || '';
      const venue = Array.isArray(w?.['container-title']) ? String(w['container-title'][0] || '') : '';
      const doiUrl = w?.DOI ? `https://doi.org/${encodeURIComponent(String(w.DOI))}` : '';
      const safeUrl = sanitizeWebUrl(w?.URL || doiUrl);
      const abstractClean = String(w?.abstract || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      out.push({
        title,
        authors,
        year: year ? String(year) : '',
        venue,
        url: safeUrl,
        snippet: abstractClean
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchAcademicWeb({
  prompt = '',
  quoteText = '',
  matchedReferences = []
}: {
  prompt?: string;
  quoteText?: string;
  matchedReferences?: string[];
}): Promise<{ results: AcademicWebResult[]; webSources: WebSourceLink[] }> {
  const query = buildAcademicSearchQuery({ prompt, quoteText, matchedReferences });
  if (!query || query.length < 4) {
    return { results: [], webSources: [] };
  }

  let results = await searchOpenAlex(query, 4);
  if (results.length === 0) {
    results = await searchCrossref(query, 3);
  }

  const seen = new Set<string>();
  const webSources: WebSourceLink[] = [];
  for (const r of results) {
    if (r.url && !seen.has(r.url)) {
      seen.add(r.url);
      webSources.push({
        url: r.url,
        title: r.year ? `${r.title} (${r.year})` : r.title
      });
    }
  }
  return { results, webSources };
}
