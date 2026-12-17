/**
 * Privacy-safe scholarly web lookup helper for Smart Reader.
 * Uses only hardcoded HTTPS academic metadata APIs (OpenAlex & Crossref)
 * with strict URL sanitization so non-Gemini providers (OpenAI, Anthropic,
 * OpenRouter, local Ollama) can also look up cited papers and external results
 * when Web Search is enabled and permitted by Privacy settings.
 */

function sanitizeWebUrl(rawUrl) {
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

function reconstructOpenAlexAbstract(invertedIndex) {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const positions = [];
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

function buildAcademicSearchQuery({ prompt = '', quoteText = '', matchedReferences = [] }) {
  // If we matched a specific cited reference from the paper's bibliography, search that exact reference first!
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
  if (cleanPrompt.length >= 8) {
    return cleanPrompt.slice(0, 200);
  }
  return cleanQuote.slice(0, 200);
}

async function searchOpenAlex(query, maxResults = 4) {
  if (!query) return [];
  try {
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${Math.min(maxResults, 5)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SmartReader/1.1 (academic-assistant)' },
      signal: AbortSignal.timeout(5500)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    return results
      .map((w) => {
        const title = String(w?.display_name || w?.title || '').trim();
        if (!title) return null;
        const authors = (w?.authorships || [])
          .slice(0, 6)
          .map((a) => a?.author?.display_name)
          .filter(Boolean)
          .join(', ');
        const venue = w?.primary_location?.source?.display_name || '';
        const doiRaw = typeof w?.doi === 'string' ? w.doi : '';
        const candidateUrl =
          w?.primary_location?.landing_page_url ||
          doiRaw ||
          w?.id ||
          '';
        const urlSafe = sanitizeWebUrl(candidateUrl);
        const abstractText = reconstructOpenAlexAbstract(w?.abstract_inverted_index);
        return {
          title,
          authors,
          year: w?.publication_year ? String(w.publication_year) : '',
          venue,
          url: urlSafe,
          snippet: abstractText || (w?.cited_by_count ? `Cited by ${w.cited_by_count} works.` : '')
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function searchCrossref(query, maxResults = 3) {
  if (!query) return [];
  try {
    const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(query)}&rows=${Math.min(maxResults, 4)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SmartReader/1.1' },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    return items
      .map((w) => {
        const title = Array.isArray(w?.title) ? String(w.title[0] || '').trim() : '';
        if (!title) return null;
        const authors = (w?.author || [])
          .slice(0, 6)
          .map((a) => [a.given, a.family].filter(Boolean).join(' '))
          .filter(Boolean)
          .join(', ');
        const year = w?.published?.['date-parts']?.[0]?.[0] || w?.created?.['date-parts']?.[0]?.[0] || '';
        const venue = Array.isArray(w?.['container-title']) ? w['container-title'][0] || '' : '';
        const doi = w?.DOI ? `https://doi.org/${encodeURIComponent(String(w.DOI))}` : '';
        const urlSafe = sanitizeWebUrl(w?.URL || doi);
        const abstractClean = String(w?.abstract || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          title,
          authors,
          year: year ? String(year) : '',
          venue,
          url: urlSafe,
          snippet: abstractClean
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function searchAcademicWeb({ prompt = '', quoteText = '', matchedReferences = [] }) {
  const query = buildAcademicSearchQuery({ prompt, quoteText, matchedReferences });
  if (!query || query.length < 4) {
    return { results: [], webSources: [] };
  }

  let results = await searchOpenAlex(query, 4);
  if (results.length === 0) {
    results = await searchCrossref(query, 3);
  }

  const seenUrls = new Set();
  const webSources = [];
  for (const r of results) {
    if (r.url && !seenUrls.has(r.url)) {
      seenUrls.add(r.url);
      webSources.push({
        url: r.url,
        title: r.year ? `${r.title} (${r.year})` : r.title
      });
    }
  }
  return { results, webSources };
}

module.exports = {
  sanitizeWebUrl,
  reconstructOpenAlexAbstract,
  buildAcademicSearchQuery,
  searchAcademicWeb
};
