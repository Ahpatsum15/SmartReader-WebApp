import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import { GoogleGenAI } from '@google/genai';
import { buildSystemPrompt, buildUserText, DEFAULT_SYSTEM_PROMPT } from './src/utils/promptBuilder';
import { verifyEquationLocally } from './src/utils/mathEngine';
import { sanitizeWebUrl, searchAcademicWeb, type WebSourceLink } from './src/utils/webSearch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireCjs = createRequire(import.meta.url);
const { checkCliProvider, runClaudeCodeCli, runAntigravityCli } = requireCjs('./electron/cliProviders.cjs') as {
  checkCliProvider: (
    provider: string,
    customCliPath?: string
  ) => Promise<{ installed: boolean; binaryPath: string | null; version: string; error: string }>;
  runClaudeCodeCli: (args: any) => Promise<string>;
  runAntigravityCli: (args: any) => Promise<string>;
};

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(clientApiKey?: string): { ai: GoogleGenAI; keyLabel: string } {
  const trimmedClient = typeof clientApiKey === 'string' ? clientApiKey.trim() : '';
  const trimmedEnv = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  const apiKey = trimmedClient || trimmedEnv;
  if (!apiKey) {
    throw new Error('Gemini API key is required. Please enter your Gemini API Key in Settings (Tools -> Settings) to use your own credits.');
  }
  const keyLabel = trimmedClient
    ? `saved key …${trimmedClient.slice(-4)}`
    : `server default key …${trimmedEnv.slice(-4)}`;
  return {
    ai: new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    }),
    keyLabel
  };
}

function isLocalLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      ['localhost', '127.0.0.1', '::1'].includes(host)
    );
  } catch {
    return false;
  }
}

function isBlockedInternalTarget(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (isLocalLoopbackUrl(rawUrl)) return false;
    if (
      host === '0.0.0.0' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal') ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function buildSampleScientificPdf(): Buffer {
  // Build a clean, valid 3-page PDF with real font sizes, multi-line title, bookmarks/TOC, equations, and references
  const escapePdf = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const page1Stream = [
    'BT',
    '/F1 9 Tf 1 0 0 1 72 758 Tm (arXiv:2501.04192v2 [cs.LG] Preprint - Under Review) Tj',
    '/F2 19 Tf 1 0 0 1 72 720 Tm (Adaptive Attention Scaling for Long-Context) Tj',
    '/F2 19 Tf 1 0 0 1 72 698 Tm (Scientific Document Understanding) Tj',
    '/F1 11 Tf 1 0 0 1 72 672 Tm (Elena Vance, Marcus Chen, Priya Ramanathan) Tj',
    '/F2 12 Tf 1 0 0 1 72 640 Tm (Abstract) Tj',
    '/F1 10 Tf 1 0 0 1 72 622 Tm (We present Adaptive Attention Scaling \\(AAS\\), a lightweight mechanism for) Tj',
    '/F1 10 Tf 1 0 0 1 72 608 Tm (processing multi-column academic manuscripts with linear memory growth.) Tj',
    '/F1 10 Tf 1 0 0 1 72 594 Tm (Across 4 benchmark suites, AAS lowers memory overhead by 62%.) Tj',
    '/F2 13 Tf 1 0 0 1 72 556 Tm (1. Introduction) Tj',
    '/F1 10 Tf 1 0 0 1 72 538 Tm (Reading long scientific papers requires rapid navigation across dense) Tj',
    '/F1 10 Tf 1 0 0 1 72 524 Tm (mathematical derivations, multi-column layouts, and cross-referenced) Tj',
    '/F1 10 Tf 1 0 0 1 72 510 Tm (figures. Standard viewers often misidentify headers as titles.) Tj',
    '/F2 11 Tf 1 0 0 1 72 478 Tm (1.1. Motivation and Contributions) Tj',
    '/F1 10 Tf 1 0 0 1 72 460 Tm (Our contributions are three-fold: structure-aware chunking, normalized) Tj',
    '/F1 10 Tf 1 0 0 1 72 446 Tm (spectral attention weights, and fast table-of-contents recovery.) Tj',
    'ET'
  ].join('\n');

  const page2Stream = [
    'BT',
    '/F2 13 Tf 1 0 0 1 72 740 Tm (2. Mathematical Formulation) Tj',
    '/F1 10 Tf 1 0 0 1 72 720 Tm (Given query matrix Q and key matrix K, the scaled attention weight is:) Tj',
    '/F1 11 Tf 1 0 0 1 92 694 Tm (A\\(Q, K\\) = softmax\\(Q * K^T / sqrt\\(d_k\\)\\)                    \\(1\\)) Tj',
    '/F2 11 Tf 1 0 0 1 72 662 Tm (Theorem 1 \\(Variance Normalization\\):) Tj',
    '/F1 10 Tf 1 0 0 1 72 646 Tm (If entries of Q and K have zero mean and unit variance, then) Tj',
    '/F1 10 Tf 1 0 0 1 72 632 Tm (Var\\(q^T k / sqrt\\(d_k\\)\\) = 1 for all embedding dimensions d_k >= 1.) Tj',
    '/F2 13 Tf 1 0 0 1 72 590 Tm (3. Experimental Evaluation) Tj',
    '/F1 10 Tf 1 0 0 1 72 572 Tm (Figure 1: Scaling latency across 10 to 200 PDF pages on Windows, macOS, and Linux.) Tj',
    '/F1 10 Tf 1 0 0 1 72 554 Tm (As shown in Figure 1, windowed page rendering keeps GPU memory flat.) Tj',
    'ET'
  ].join('\n');

  const page3Stream = [
    'BT',
    '/F2 13 Tf 1 0 0 1 72 740 Tm (4. Conclusion) Tj',
    '/F1 10 Tf 1 0 0 1 72 720 Tm (Adaptive Attention Scaling enables instant cross-platform paper analysis) Tj',
    '/F1 10 Tf 1 0 0 1 72 706 Tm (without external system binaries.) Tj',
    '/F2 13 Tf 1 0 0 1 72 666 Tm (References) Tj',
    '/F1 10 Tf 1 0 0 1 72 646 Tm ([1] Vaswani et al. Attention Is All You Need. NeurIPS, 2017.) Tj',
    '/F1 10 Tf 1 0 0 1 72 630 Tm ([2] Robertson and Zaragoza. The Probabilistic Relevance Framework: BM25. 2009.) Tj',
    'ET'
  ].join('\n');

  // Construct PDF objects manually with exact byte offsets for xref
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5..7: Pages, 8..10: Streams, 11..16: Outlines
  objects.push('<< /Type /Catalog /Pages 2 0 R /Outlines 11 0 R >>');
  objects.push('<< /Type /Pages /Kids [5 0 R 6 0 R 7 0 R] /Count 3 >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 8 0 R >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 9 0 R >>');
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 10 0 R >>');
  objects.push(`<< /Length ${Buffer.byteLength(page1Stream)} >>\nstream\n${page1Stream}\nendstream`);
  objects.push(`<< /Length ${Buffer.byteLength(page2Stream)} >>\nstream\n${page2Stream}\nendstream`);
  objects.push(`<< /Length ${Buffer.byteLength(page3Stream)} >>\nstream\n${page3Stream}\nendstream`);
  // Outlines (11: root, 12: 1. Intro, 13: 1.1 Motivation, 14: 2. Math, 15: 3. Eval, 16: 4. Conclusion)
  objects.push('<< /Type /Outlines /First 12 0 R /Last 16 0 R /Count 5 >>');
  objects.push(`<< /Title (${escapePdf('1. Introduction')}) /Parent 11 0 R /Next 14 0 R /First 13 0 R /Last 13 0 R /Count 1 /Dest [5 0 R /XYZ 0 570 0] >>`);
  objects.push(`<< /Title (${escapePdf('1.1. Motivation and Contributions')}) /Parent 12 0 R /Dest [5 0 R /XYZ 0 490 0] >>`);
  objects.push(`<< /Title (${escapePdf('2. Mathematical Formulation')}) /Parent 11 0 R /Prev 12 0 R /Next 15 0 R /Dest [6 0 R /XYZ 0 750 0] >>`);
  objects.push(`<< /Title (${escapePdf('3. Experimental Evaluation')}) /Parent 11 0 R /Prev 14 0 R /Next 16 0 R /Dest [6 0 R /XYZ 0 600 0] >>`);
  objects.push(`<< /Title (${escapePdf('4. Conclusion & References')}) /Parent 11 0 R /Prev 15 0 R /Dest [7 0 R /XYZ 0 750 0] >>`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, platform: process.platform });
  });

  app.get('/api/sample-paper', (_req, res) => {
    const pdfBuffer = buildSampleScientificPdf();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="Adaptive_Attention_Scaling.pdf"');
    res.send(pdfBuffer);
  });

  app.get('/api/crossref/verify', async (req, res) => {
    const doi = String(req.query.doi || '').trim();
    if (!doi) return res.status(400).json({ ok: false, error: 'Missing doi' });
    try {
      const response = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
        headers: { 'User-Agent': 'SmartReader/1.1' },
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) return res.json({ ok: true, verification: null });
      const data = (await response.json()) as any;
      const work = data?.message;
      const verifiedTitle = Array.isArray(work?.title) ? work.title[0] : '';
      if (!verifiedTitle) return res.json({ ok: true, verification: null });
      return res.json({
        ok: true,
        verification: {
          source: 'Crossref',
          doi,
          title: verifiedTitle,
          authors: (work.author || [])
            .slice(0, 8)
            .map((a: any) => [a.given, a.family].filter(Boolean).join(' '))
            .filter(Boolean),
          year: work.published?.['date-parts']?.[0]?.[0] || null
        }
      });
    } catch {
      return res.json({ ok: true, verification: null });
    }
  });

  app.post('/api/math/verify', async (req, res) => {
    const { expr, substitutions } = req.body || {};
    if (!expr || typeof expr !== 'string') {
      return res.status(400).json({ ok: false, error: 'Missing math expression' });
    }

    // Try Python SymPy if available locally, otherwise use fast JS symbolic/numeric verifier
    const mathScript = path.join(__dirname, 'python', 'math_and_figure.py');
    if (fs.existsSync(mathScript)) {
      const pyBin = process.platform === 'win32' ? 'python' : 'python3';
      try {
        const pyResult = await new Promise<any>((resolve, reject) => {
          execFile(
            pyBin,
            [mathScript, 'verify-eq', expr, substitutions ? JSON.stringify(substitutions) : ''],
            { timeout: 3000 },
            (err, stdout) => {
              if (err || !stdout) return reject(err || new Error('No output'));
              try {
                const parsed = JSON.parse(stdout);
                if (parsed?.ok && parsed.verificationType !== 'unparsed') resolve(parsed);
                else reject(new Error('Fallback'));
              } catch {
                reject(new Error('Invalid JSON'));
              }
            }
          );
        });
        return res.json(pyResult);
      } catch {
        // seamlessly fallback to JS evaluator
      }
    }

    return res.json(verifyEquationLocally(expr, substitutions));
  });

  const SAFE_ZOTERO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

  const stripHtmlToText = (html: string): string =>
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  const fetchZoteroPaginated = async (baseUrl: string, headers: Record<string, string>, maxItems = 400) => {
    const all: any[] = [];
    const pageSize = 100;
    let start = 0;
    while (all.length < maxItems) {
      const sep = baseUrl.includes('?') ? '&' : '?';
      const url = `${baseUrl}${sep}limit=${pageSize}&start=${start}&format=json`;
      const response = await fetch(url, { headers });
      if (!response.ok) {
        const err: any = new Error(`Zotero Web API error (${response.status})`);
        err.status = response.status;
        throw err;
      }
      const batch = (await response.json()) as any[];
      if (!Array.isArray(batch) || batch.length === 0) break;
      all.push(...batch);
      if (batch.length < pageSize) break;
      start += pageSize;
    }
    return all.slice(0, maxItems);
  };

  app.post('/api/zotero/web', async (req, res) => {
    const { userId, apiKey, limit = 400 } = req.body || {};
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId || !apiKey) {
      return res.status(400).json({ ok: false, error: 'Zotero User ID and API Key are required.' });
    }
    if (!SAFE_ZOTERO_ID_RE.test(cleanUserId)) {
      return res.status(400).json({ ok: false, error: 'Invalid Zotero User ID format.' });
    }
    try {
      const headers = { 'Zotero-API-Key': String(apiKey), 'Zotero-API-Version': '3' };
      const baseApi = `https://api.zotero.org/users/${encodeURIComponent(cleanUserId)}`;
      const [rawCollections, rawAllItems] = await Promise.all([
        fetchZoteroPaginated(`${baseApi}/collections`, headers, 300),
        fetchZoteroPaginated(`${baseApi}/items`, headers, Math.min(Number(limit) || 400, 800))
      ]);

      const collections = rawCollections.map((c: any) => {
        const d = c.data || {};
        return {
          id: d.key,
          key: d.key,
          name: d.name || 'Untitled Collection',
          parentId: d.parentCollection || null,
          parentKey: d.parentCollection || null
        };
      });
      const colKeyToName = new Map(collections.map((c) => [c.key, c.name]));

      const pdfAttachmentByParent = new Map<string, { attachmentKey: string; fileName: string }>();
      const notesByParent = new Map<string, string[]>();
      const topLevelRaw: any[] = [];

      for (const it of rawAllItems) {
        const d = it.data || {};
        if (d.itemType === 'attachment') {
          const ct = String(d.contentType || '').toLowerCase();
          const fname = String(d.filename || d.title || '');
          if (d.parentItem && (ct === 'application/pdf' || fname.toLowerCase().endsWith('.pdf'))) {
            if (!pdfAttachmentByParent.has(d.parentItem)) {
              pdfAttachmentByParent.set(d.parentItem, {
                attachmentKey: d.key,
                fileName: fname.toLowerCase().endsWith('.pdf') ? fname : `${fname || d.key}.pdf`
              });
            }
          }
        } else if (d.itemType === 'note') {
          if (d.parentItem && d.note) {
            const plain = stripHtmlToText(d.note);
            if (plain) {
              const list = notesByParent.get(d.parentItem) || [];
              list.push(plain.slice(0, 2000));
              notesByParent.set(d.parentItem, list);
            }
          }
        } else if (d.itemType !== 'annotation') {
          topLevelRaw.push(it);
        }
      }

      const items = topLevelRaw.map((it) => {
        const d = it.data || {};
        const creators = (d.creators || [])
          .map((c: any) => [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name)
          .filter(Boolean)
          .join(', ');
        const att = pdfAttachmentByParent.get(d.key) || null;
        const colKeys = Array.isArray(d.collections) ? d.collections : [];
        const colNames = colKeys.map((k: string) => colKeyToName.get(k)).filter(Boolean);
        const publication =
          d.publicationTitle ||
          d.proceedingsTitle ||
          d.bookTitle ||
          d.conferenceName ||
          d.websiteTitle ||
          d.blogTitle ||
          d.series ||
          '';
        const publisher = d.publisher || d.institution || d.university || '';
        const extra = String(d.extra || '');
        const yearMatch = String(d.date || '').match(/\b(18|19|20)\d{2}\b/);
        const citeKeyMatch = extra.match(/^\s*Citation Key\s*:\s*(\S+)/im);

        return {
          key: d.key,
          title: d.title || 'Untitled',
          shortTitle: d.shortTitle || '',
          authors: creators,
          date: d.date || '',
          year: yearMatch ? yearMatch[0] : String(d.date || '').slice(0, 4),
          itemType: d.itemType || 'document',
          doi: d.DOI || '',
          abstract: d.abstractNote || '',
          publication,
          volume: d.volume || '',
          issue: d.issue || '',
          pages: d.pages || '',
          publisher,
          place: d.place || '',
          url: d.url || '',
          isbn: d.ISBN || '',
          issn: d.ISSN || '',
          language: d.language || '',
          extra,
          citeKey: citeKeyMatch ? citeKeyMatch[1].trim() : '',
          tags: (d.tags || []).map((t: any) => t.tag).filter(Boolean),
          notes: notesByParent.get(d.key) || [],
          collectionIds: colKeys,
          collectionKeys: colKeys,
          collections: colNames,
          pdfPath: null,
          pdfAttachmentKey: att ? att.attachmentKey : null,
          pdfFileName: att ? att.fileName : null,
          missingAttachment: !att,
          source: 'zotero-web'
        };
      });

      return res.json({ ok: true, source: 'web_api', collections, items });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ ok: false, error: err?.message || 'Zotero fetch failed' });
    }
  });

  app.post('/api/zotero/web/file', async (req, res) => {
    const { userId, apiKey, attachmentKey } = req.body || {};
    const cleanUserId = String(userId || '').trim();
    const cleanAttKey = String(attachmentKey || '').trim();
    if (!cleanUserId || !apiKey || !cleanAttKey) {
      return res.status(400).json({ ok: false, error: 'Zotero User ID, API Key, and attachment key are required.' });
    }
    if (!SAFE_ZOTERO_ID_RE.test(cleanUserId) || !SAFE_ZOTERO_ID_RE.test(cleanAttKey)) {
      return res.status(400).json({ ok: false, error: 'Invalid Zotero identifier format.' });
    }
    try {
      const url = `https://api.zotero.org/users/${encodeURIComponent(cleanUserId)}/items/${encodeURIComponent(cleanAttKey)}/file`;
      const response = await fetch(url, {
        headers: { 'Zotero-API-Key': String(apiKey), 'Zotero-API-Version': '3' },
        redirect: 'follow'
      });
      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          error: `Could not download Zotero PDF (${response.status}). Make sure PDF syncing is enabled in Zotero.`
        });
      }
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return res.status(422).json({ ok: false, error: 'Zotero attachment is not a valid PDF file.' });
      }
      res.setHeader('Content-Type', 'application/pdf');
      return res.send(buf);
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to download Zotero PDF' });
    }
  });

  app.post('/api/ai/check-cli', async (req, res) => {
    try {
      const provider = String(req.body?.provider || '').trim();
      const cliPath = String(req.body?.cliPath || '').trim();
      const status = await checkCliProvider(provider, cliPath);
      return res.json(status);
    } catch (err: any) {
      return res.status(500).json({
        installed: false,
        binaryPath: null,
        version: '',
        error: err?.message || 'CLI check failed'
      });
    }
  });

  app.post('/api/ai/ask', async (req, res) => {
    try {
      const payload = req.body || {};
      const provider = String(payload.provider || 'gemini');
      const model = String(payload.model || (provider === 'gemini' ? 'gemini-4-hydrogen' : provider === 'claude_code' || provider === 'antigravity' ? 'default' : 'llama3.2-vision'));
      const privacy = payload.privacy || {};

      if (privacy.providerPermissions?.[provider] === false) {
        return res.status(403).json({ ok: false, error: `The ${provider} provider is disabled in Privacy settings.` });
      }

      const modeId = payload.mode || 'general';
      const depthId = payload.depth || 'balanced';
      const hasImage = Boolean(payload.imageBase64);
      const cloudPermitted = privacy.processingMode !== 'local-only' && privacy.allowCloudRequests !== false;
      const webSearchAllowed = payload.webSearch !== false && cloudPermitted;

      const systemPrompt = buildSystemPrompt(
        payload.systemPrompt || DEFAULT_SYSTEM_PROMPT,
        modeId,
        depthId,
        {
          hasImage,
          webSearchEnabled: webSearchAllowed,
          socraticDifficulty: payload.socraticDifficulty,
          socraticHintLevel: payload.socraticHintLevel,
          socraticAction: payload.socraticAction,
          socraticHasResponse: payload.socraticHasResponse,
          isMathematicalProof: /\b(proof|prove|theorem|lemma|derive|derivation)\b/i.test(
            `${payload.prompt || ''} ${payload.quoteText || ''}`
          )
        }
      );

      const history = Array.isArray(payload.history)
        ? payload.history.map((m: any) => (m && typeof m === 'object' ? { ...m, fullPaperContext: undefined } : m))
        : [];
      const pCfg = payload.providers?.[provider] || {};
      const clientApiKey =
        (typeof payload.apiKey === 'string' && payload.apiKey.trim()) ||
        (typeof pCfg.apiKey === 'string' && pCfg.apiKey.trim()) ||
        '';

      // For non-Gemini providers, run scholarly web search when Web Search is enabled and cloud requests are permitted
      let nonGeminiWebSources: WebSourceLink[] = [];
      let enrichedPayload = payload;
      if (provider !== 'gemini' && webSearchAllowed && privacy.allowCloudRequests === true) {
        const webLookup = await searchAcademicWeb({
          prompt: payload.prompt,
          quoteText: payload.quoteText,
          matchedReferences: payload.matchedReferences
        });
        if (webLookup.results.length > 0) {
          enrichedPayload = { ...payload, webSearchResults: webLookup.results };
          nonGeminiWebSources = webLookup.webSources;
        }
      }

      if (provider === 'claude_code') {
        if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests === false) {
          return res.status(403).json({ ok: false, error: 'Cloud AI requests are disabled in Privacy settings.' });
        }
        const cliPath = String(payload.cliPath || pCfg.cliPath || '').trim();
        const answer = await runClaudeCodeCli({
          model,
          cliPath,
          systemPrompt,
          history,
          current: enrichedPayload,
          buildUserText
        });
        return res.json({
          answer,
          provider,
          model: model || 'default',
          sources: payload.retrievedPassages || [],
          webSources: nonGeminiWebSources
        });
      }

      if (provider === 'antigravity') {
        if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests === false) {
          return res.status(403).json({ ok: false, error: 'Cloud AI requests are disabled in Privacy settings.' });
        }
        const proxyBaseUrl = String(payload.baseUrl || pCfg.baseUrl || '').trim().replace(/\/$/, '');
        if (proxyBaseUrl) {
          if (!isLocalLoopbackUrl(proxyBaseUrl) && isBlockedInternalTarget(proxyBaseUrl)) {
            return res.status(403).json({ ok: false, error: 'Antigravity Proxy URL targets a restricted internal address.' });
          }
          const messages: any[] = [{ role: 'system', content: systemPrompt }];
          const toProxyContent = (msg: any, isCurrent = false) => {
            const txt = msg.role === 'assistant' ? msg.text || '' : buildUserText(msg);
            if (msg.imageBase64 && (msg.role === 'user' || isCurrent)) {
              return [
                { type: 'text', text: txt },
                { type: 'image_url', image_url: { url: msg.imageBase64 } }
              ];
            }
            return txt;
          };
          for (const msg of history) {
            messages.push({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: toProxyContent(msg) });
          }
          messages.push({ role: 'user', content: toProxyContent(enrichedPayload, true) });
          const proxyModel = model && model !== 'default' ? model : 'gemini-4-hydrogen';
          const upstream = await fetch(`${proxyBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(clientApiKey ? { Authorization: `Bearer ${clientApiKey}` } : {})
            },
            body: JSON.stringify({ model: proxyModel, messages })
          });
          const data = (await upstream.json()) as any;
          if (!upstream.ok) {
            return res
              .status(upstream.status)
              .json({ ok: false, error: data?.error?.message || `Antigravity Proxy error (${upstream.status})` });
          }
          const answer = data?.choices?.[0]?.message?.content?.trim() || 'No response returned.';
          return res.json({
            answer,
            provider,
            model: proxyModel,
            sources: payload.retrievedPassages || [],
            webSources: nonGeminiWebSources
          });
        }
        const cliPath = String(payload.cliPath || pCfg.cliPath || '').trim();
        const answer = await runAntigravityCli({
          model,
          cliPath,
          systemPrompt,
          history,
          current: enrichedPayload,
          buildUserText
        });
        return res.json({
          answer,
          provider,
          model: model || 'default',
          sources: payload.retrievedPassages || [],
          webSources: nonGeminiWebSources
        });
      }

      if (provider === 'openai') {
        if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests !== true) {
          return res.status(403).json({ ok: false, error: 'Cloud AI requests are disabled in Privacy settings.' });
        }
        if (!clientApiKey) {
          return res.status(400).json({ ok: false, error: 'OpenAI API key is required. Please enter it in AI Settings.' });
        }
        const messages: any[] = [{ role: 'system', content: systemPrompt }];
        for (const msg of history) {
          const txt = msg.role === 'assistant' ? msg.text || '' : buildUserText(msg);
          messages.push({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: txt });
        }
        messages.push({ role: 'user', content: buildUserText(enrichedPayload) });
        const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${clientApiKey}`
          },
          body: JSON.stringify({ model: model || 'gpt-4o', messages })
        });
        const data = (await upstream.json()) as any;
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: data?.error?.message || `OpenAI API error (${upstream.status})` });
        }
        const answer = data?.choices?.[0]?.message?.content?.trim() || 'No response returned.';
        return res.json({
          answer,
          provider,
          model,
          sources: payload.retrievedPassages || [],
          webSources: nonGeminiWebSources
        });
      }

      if (provider === 'anthropic') {
        if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests !== true) {
          return res.status(403).json({ ok: false, error: 'Cloud AI requests are disabled in Privacy settings.' });
        }
        if (!clientApiKey) {
          return res.status(400).json({ ok: false, error: 'Anthropic API key is required. Please enter it in AI Settings.' });
        }
        const messages: any[] = [];
        for (const msg of history) {
          const role = msg.role === 'assistant' ? 'assistant' : 'user';
          const txt = msg.role === 'assistant' ? msg.text || '' : buildUserText(msg);
          messages.push({ role, content: txt });
        }
        messages.push({ role: 'user', content: buildUserText(enrichedPayload) });
        const upstream = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': clientApiKey,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({
            model: model || 'claude-3-5-sonnet-20241022',
            max_tokens: 4096,
            system: systemPrompt,
            messages
          })
        });
        const data = (await upstream.json()) as any;
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: data?.error?.message || `Anthropic API error (${upstream.status})` });
        }
        const answer = data?.content?.[0]?.text?.trim() || 'No response returned.';
        return res.json({
          answer,
          provider,
          model,
          sources: payload.retrievedPassages || [],
          webSources: nonGeminiWebSources
        });
      }

      if (provider === 'ollama' || provider === 'custom') {
        const baseUrl = String(
          payload.baseUrl || (provider === 'ollama' ? 'http://localhost:11434/v1' : 'http://localhost:8000/v1')
        ).replace(/\/$/, '');
        if (!isLocalLoopbackUrl(baseUrl)) {
          if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests !== true) {
            return res.status(403).json({
              ok: false,
              error: 'Non-loopback endpoint URLs require Cloud & Local mode with allowCloudRequests explicitly enabled.'
            });
          }
          if (isBlockedInternalTarget(baseUrl)) {
            return res.status(403).json({ ok: false, error: 'Endpoint URL targets a restricted internal network address.' });
          }
        }
        const messages: any[] = [{ role: 'system', content: systemPrompt }];
        const toOpenAIContent = (msg: any, isCurrent = false) => {
          const txt = msg.role === 'assistant' ? msg.text || '' : buildUserText(msg);
          if (msg.imageBase64 && (msg.role === 'user' || isCurrent)) {
            return [
              { type: 'text', text: txt },
              { type: 'image_url', image_url: { url: msg.imageBase64 } }
            ];
          }
          return txt;
        };
        for (const msg of history) {
          messages.push({ role: msg.role === 'assistant' ? 'assistant' : 'user', content: toOpenAIContent(msg) });
        }
        messages.push({ role: 'user', content: toOpenAIContent(enrichedPayload, true) });
        const upstream = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(clientApiKey ? { 'Authorization': `Bearer ${clientApiKey}` } : {}) },
          body: JSON.stringify({ model, messages })
        });
        const data = (await upstream.json()) as any;
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: data?.error?.message || `Endpoint error (${upstream.status})` });
        }
        const answer = data?.choices?.[0]?.message?.content?.trim() || 'No response returned.';
        return res.json({
          answer,
          provider,
          model,
          sources: payload.retrievedPassages || [],
          webSources: nonGeminiWebSources
        });
      }

      // Cloud Gemini via @google/genai Interactions API with Google Search Grounding
      if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests === false) {
        return res.status(403).json({ ok: false, error: 'Cloud AI requests are disabled in Privacy settings.' });
      }

      const { ai, keyLabel } = getGeminiClient(clientApiKey);
      const cleanedModel = model.trim().replace(/^models\//i, '');
      const geminiModel = /^[a-zA-Z0-9._-]{2,100}$/.test(cleanedModel)
        ? cleanedModel
        : 'gemini-4-hydrogen';

      const buildInteractionSteps = (currentPayload: any) => {
        const steps: any[] = [];
        for (const msg of history) {
          const blocks: any[] = [];
          if (msg.imageBase64 && msg.role === 'user') {
            blocks.push({
              type: 'image',
              mime_type: 'image/png',
              data: String(msg.imageBase64).replace(/^data:image\/\w+;base64,/, '')
            });
          }
          const txt = msg.role === 'user' ? buildUserText(msg) : msg.text || '';
          if (txt) blocks.push({ type: 'text', text: txt });
          if (blocks.length > 0) {
            steps.push({
              type: msg.role === 'assistant' ? 'model_output' : 'user_input',
              content: blocks
            });
          }
        }
        const currentBlocks: any[] = [];
        if (currentPayload.imageBase64) {
          currentBlocks.push({
            type: 'image',
            mime_type: 'image/png',
            data: String(currentPayload.imageBase64).replace(/^data:image\/\w+;base64,/, '')
          });
        }
        currentBlocks.push({ type: 'text', text: buildUserText(currentPayload) });
        steps.push({ type: 'user_input', content: currentBlocks });
        return steps;
      };

      const buildGenerateContents = (currentPayload: any) => {
        const contents: any[] = [];
        for (const h of history) {
          const parts: any[] = [];
          if (h.imageBase64) {
            parts.push({
              inlineData: {
                mimeType: 'image/png',
                data: String(h.imageBase64).replace(/^data:image\/\w+;base64,/, '')
              }
            });
          }
          const txt = h.role === 'user' ? buildUserText(h) : h.text || '';
          if (txt) parts.push({ text: txt });
          if (parts.length > 0) {
            contents.push({ role: h.role === 'assistant' ? 'model' : 'user', parts });
          }
        }
        const currentParts: any[] = [];
        if (currentPayload.imageBase64) {
          currentParts.push({
            inlineData: {
              mimeType: 'image/png',
              data: String(currentPayload.imageBase64).replace(/^data:image\/\w+;base64,/, '')
            }
          });
        }
        currentParts.push({ text: buildUserText(currentPayload) });
        contents.push({ role: 'user', parts: currentParts });
        return contents;
      };

      const webSourcesMap = new Map<string, WebSourceLink>();
      const addWebSource = (rawUrl?: string, rawTitle?: string) => {
        const safeUrl = sanitizeWebUrl(rawUrl);
        if (!safeUrl || webSourcesMap.has(safeUrl)) return;
        let fallbackTitle = safeUrl;
        try {
          fallbackTitle = new URL(safeUrl).hostname.replace(/^www\./, '');
        } catch {
          // keep safeUrl
        }
        webSourcesMap.set(safeUrl, {
          url: safeUrl,
          title: (rawTitle || '').trim() || fallbackTitle
        });
      };

      const runGeminiCall = async (currentPayload: any, useGoogleSearchTool: boolean): Promise<string> => {
        try {
          const interaction = await ai.interactions.create({
            model: geminiModel,
            input: buildInteractionSteps(currentPayload),
            system_instruction: systemPrompt,
            ...(useGoogleSearchTool ? { tools: [{ type: 'google_search' as const }] } : {}),
            store: false
          });

          const textOut = (interaction.output_text || '').trim();
          for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of (block as any).annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url) {
                      addWebSource(ann.url, ann.title);
                    }
                  }
                }
              }
            } else if (step.type === 'google_search_result') {
              for (const r of (step as any).result ?? []) {
                if (r?.url) addWebSource(r.url, r.title);
              }
            }
          }
          return textOut;
        } catch (interactionErr: any) {
          const msg = String(interactionErr?.message || '');
          // Do not mask authentication, quota, or permission errors; only fallback to generateContent if Interactions endpoint is unsupported for a custom model
          if (/API_KEY|API key|PERMISSION_DENIED|RESOURCE_EXHAUSTED|quota|rate.?limit|403|429/i.test(msg)) {
            throw interactionErr;
          }
          const response = await ai.models.generateContent({
            model: geminiModel,
            contents: buildGenerateContents(currentPayload),
            config: {
              systemInstruction: systemPrompt,
              ...(useGoogleSearchTool ? { tools: [{ googleSearch: {} }] } : {})
            }
          });
          const chunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
          for (const ch of chunks) {
            if (ch?.web?.uri) addWebSource(ch.web.uri, ch.web.title);
          }
          return (response.text || '').trim();
        }
      };

      const isRateOrQuotaErr = (err: any) =>
        /RESOURCE_EXHAUSTED|quota|rate.?limit|too many requests|429/i.test(String(err?.message || ''));

      let answer = '';
      try {
        answer = await runGeminiCall(payload, webSearchAllowed);
      } catch (firstErr: any) {
        if (!isRateOrQuotaErr(firstErr)) throw firstErr;

        // Graceful fallback when native google_search grounding or large full-paper context hits a 429 / TPM quota:
        // 1) Switch web search to free OpenAlex/Crossref/arXiv lookup (zero Google Search grounding quota)
        // 2) Condense very large fullPaperContext to stay within free-tier TPM limits
        let fallbackPayload = payload;
        if (typeof fallbackPayload.fullPaperContext === 'string' && fallbackPayload.fullPaperContext.length > 36000) {
          fallbackPayload = {
            ...fallbackPayload,
            fullPaperContext: `${fallbackPayload.fullPaperContext.slice(0, 26000)}\n\n[...condensed to stay within API token-per-minute limits...]`
          };
        }
        if (webSearchAllowed) {
          try {
            const webLookup = await searchAcademicWeb({
              prompt: payload.prompt,
              quoteText: payload.quoteText,
              matchedReferences: payload.matchedReferences
            });
            if (webLookup.results.length > 0) {
              fallbackPayload = { ...fallbackPayload, webSearchResults: webLookup.results };
              for (const ws of webLookup.webSources) {
                addWebSource(ws.url, ws.title);
              }
            }
          } catch {
            // proceed without external snippets
          }
        }

        try {
          answer = await runGeminiCall(fallbackPayload, false);
        } catch (retryErr: any) {
          const baseMsg = retryErr?.message || firstErr?.message || 'Gemini rate limit exceeded.';
          throw new Error(
            `${baseMsg} (Using ${keyLabel}, model "${geminiModel}". Note: Google enforces Gemini quotas per Google Cloud project—keys in the same project share one limit, and some models/search grounding require a billed project or switching to gemini-2.5-flash / gemini-2.5-flash-lite.)`
          );
        }
      }

      return res.json({
        answer: answer || 'No response returned.',
        provider: 'gemini',
        model: geminiModel,
        sources: payload.retrievedPassages || [],
        webSources: Array.from(webSourcesMap.values())
      });
    } catch (err: any) {
      const message = err?.message || 'AI request failed.';
      const status = message.includes('API key') ? 400 : 502;
      return res.status(status).json({ ok: false, error: message });
    }
  });

  app.post('/api/ai/verify-paper', async (req, res) => {
    try {
      const { provider = 'gemini', model, providers, apiKey, textExcerpt, privacy = {}, baseUrl } = req.body || {};
      if (privacy.providerPermissions?.[provider] === false) {
        return res.status(403).json({ ok: false, error: `The ${provider} provider is disabled in Privacy settings.` });
      }
      if (provider !== 'ollama' && provider !== 'custom') {
        if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests !== true) {
          return res.status(403).json({ ok: false, error: 'Cloud AI requests require allowCloudRequests enabled in Privacy settings.' });
        }
      } else {
        const targetBase = String(baseUrl || providers?.[provider]?.baseUrl || (provider === 'ollama' ? 'http://localhost:11434/v1' : 'http://localhost:8000/v1')).replace(/\/$/, '');
        if (!isLocalLoopbackUrl(targetBase)) {
          if (privacy.processingMode === 'local-only' || privacy.allowCloudRequests !== true || isBlockedInternalTarget(targetBase)) {
            return res.status(403).json({ ok: false, error: 'Non-loopback endpoint URL is disallowed.' });
          }
        }
      }
      const pCfg = providers?.[provider] || {};
      const key = apiKey || pCfg.apiKey;
      const activeModel = model || (provider === 'gemini' ? 'gemini-4-hydrogen' : provider === 'openai' ? 'gpt-4o' : provider === 'anthropic' ? 'claude-3-5-sonnet-20241022' : 'llama3.2-vision');

      const prompt = `Analyze the following academic paper text excerpt (title, abstract, and references/headers). Extract and return strictly a JSON object with keys:
- "title": string (verified accurate paper title)
- "authors": string (comma separated authors list)
- "references": array of strings (verified list of references)
- "doi": string or null

Text excerpt:
${textExcerpt || ''}`;

      if (provider === 'claude_code') {
        const cliPath = String(req.body?.cliPath || pCfg.cliPath || '').trim();
        const raw = await runClaudeCodeCli({
          model: activeModel,
          cliPath,
          systemPrompt: 'Return strictly valid JSON with no markdown fences.',
          history: [],
          current: { prompt },
          buildUserText
        });
        const match = String(raw || '').match(/\{[\s\S]*\}/);
        return res.json({ ok: true, result: match ? JSON.parse(match[0]) : {} });
      }

      if (provider === 'antigravity') {
        const proxyBaseUrl = String(baseUrl || pCfg.baseUrl || '').trim().replace(/\/$/, '');
        let raw = '';
        if (proxyBaseUrl) {
          if (!isLocalLoopbackUrl(proxyBaseUrl) && isBlockedInternalTarget(proxyBaseUrl)) {
            return res.status(403).json({ ok: false, error: 'Antigravity Proxy URL targets a restricted internal address.' });
          }
          const up = await fetch(`${proxyBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(key ? { Authorization: `Bearer ${key}` } : {})
            },
            body: JSON.stringify({
              model: activeModel && activeModel !== 'default' ? activeModel : 'gemini-4-hydrogen',
              messages: [{ role: 'user', content: prompt }]
            })
          });
          const d = (await up.json()) as any;
          raw = d?.choices?.[0]?.message?.content || '{}';
        } else {
          const cliPath = String(req.body?.cliPath || pCfg.cliPath || '').trim();
          raw = await runAntigravityCli({
            model: activeModel,
            cliPath,
            systemPrompt: 'Return strictly valid JSON with no markdown fences.',
            history: [],
            current: { prompt },
            buildUserText
          });
        }
        const match = String(raw || '').match(/\{[\s\S]*\}/);
        return res.json({ ok: true, result: match ? JSON.parse(match[0]) : {} });
      }

      if (provider === 'openai') {
        if (!key) return res.status(400).json({ ok: false, error: 'OpenAI API key required.' });
        const up = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({
            model: activeModel,
            messages: [{ role: 'user', content: prompt }],
            response_format: { type: 'json_object' }
          })
        });
        const d = await up.json();
        const content = d?.choices?.[0]?.message?.content || '{}';
        return res.json({ ok: true, result: JSON.parse(content) });
      }

      if (provider === 'anthropic') {
        if (!key) return res.status(400).json({ ok: false, error: 'Anthropic API key required.' });
        const up = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model: activeModel,
            max_tokens: 2048,
            messages: [{ role: 'user', content: prompt }]
          })
        });
        const d = await up.json();
        const text = d?.content?.[0]?.text || '{}';
        const match = text.match(/\{[\s\S]*\}/);
        const parsed = match ? JSON.parse(match[0]) : {};
        return res.json({ ok: true, result: parsed });
      }

      const { ai } = getGeminiClient(key);
      const cleanedVerifyModel = String(activeModel || '').trim().replace(/^models\//i, '');
      const verifyGeminiModel = /^[a-zA-Z0-9._-]{2,100}$/.test(cleanedVerifyModel)
        ? cleanedVerifyModel
        : 'gemini-4-hydrogen';
      const resp = await ai.models.generateContent({
        model: verifyGeminiModel,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { responseMimeType: 'application/json' }
      });
      const parsed = JSON.parse(resp.text || '{}');
      return res.json({ ok: true, result: parsed });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Verification failed' });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    if (hmrDisabled) {
      const viteClientNoHmrShim = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
const cspNonce = "document" in globalThis
  ? document.querySelector("meta[property=csp-nonce]")?.nonce
  : undefined;
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (cspNonce) style.setAttribute("nonce", cspNonce);
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {}
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay extends (globalThis.HTMLElement || class {}) {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(viteClientNoHmrShim);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled ? null : undefined
      },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Reader server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Smart Reader server:', err);
  process.exit(1);
});
