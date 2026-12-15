const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

let electronApp = null;
try {
  electronApp = require('electron').app;
} catch {}

const PYTHON_DIR =
  electronApp && electronApp.isPackaged
    ? path.join(process.resourcesPath, 'python')
    : path.join(__dirname, '../python');
const ZOTERO_SCRIPT = path.join(PYTHON_DIR, 'zotero_bridge.py');
const SAFE_ZOTERO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function detectLocalZoteroDir() {
  const home = os.homedir();
  const candidates = [path.join(home, 'Zotero')];

  if (process.platform === 'win32') {
    if (process.env.USERPROFILE) {
      candidates.push(path.join(process.env.USERPROFILE, 'Zotero'));
    }
    if (process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'Zotero', 'Zotero'));
      candidates.push(path.join(process.env.APPDATA, 'Zotero', 'Zotero', 'Profiles'));
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Zotero', 'Zotero'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(home, 'Library', 'Application Support', 'Zotero'));
  }

  candidates.push(path.join(home, '.zotero', 'zotero'));

  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'zotero.sqlite'))) {
      return dir;
    }
  }
  return null;
}

function runZoteroPython(pythonBin, args) {
  return new Promise((resolve, reject) => {
    execFile(
      pythonBin,
      [ZOTERO_SCRIPT, ...args],
      {
        maxBuffer: 25 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
      },
      (err, stdout, stderr) => {
        if (err && !stdout) {
          return reject(new Error(stderr || err.message));
        }
        try {
          const parsed = JSON.parse(stdout);
          if (!parsed.ok) {
            return reject(new Error(parsed.error || 'Zotero error'));
          }
          resolve(parsed);
        } catch {
          reject(new Error(`Invalid JSON from Zotero bridge: ${stdout || stderr}`));
        }
      }
    );
  });
}

async function listLocalZoteroLibrary(pythonBin, zoteroDir) {
  const dir = zoteroDir || detectLocalZoteroDir();
  if (!dir || !fs.existsSync(path.join(dir, 'zotero.sqlite'))) {
    throw new Error('Local Zotero database (zotero.sqlite) not found. Select your Zotero folder in Settings.');
  }
  return runZoteroPython(pythonBin, ['list-local', dir]);
}

function stripHtml(html) {
  return String(html || '')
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
}

function extractYear(dateVal) {
  if (!dateVal) return '';
  const m = String(dateVal).match(/\b(18|19|20)\d{2}\b/);
  return m ? m[0] : String(dateVal).slice(0, 4);
}

function extractCiteKey(extraVal) {
  if (!extraVal) return '';
  const m = String(extraVal).match(/^\s*Citation Key\s*:\s*(\S+)/im);
  return m ? m[1].trim() : '';
}

async function fetchZoteroPaginated(baseUrl, headers, maxItems = 500) {
  const all = [];
  const pageSize = 100;
  let start = 0;

  while (all.length < maxItems) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${sep}limit=${pageSize}&start=${start}&format=json`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Zotero Web API error (${res.status})`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < pageSize) break;
    start += pageSize;
  }

  return all.slice(0, maxItems);
}

async function fetchWebApiLibrary({ userId, apiKey, limit = 400 }) {
  const cleanUserId = String(userId || '').trim();
  if (!cleanUserId || !apiKey) {
    throw new Error('Zotero User ID and API Key are required for Zotero Web API sync.');
  }
  if (!SAFE_ZOTERO_ID_RE.test(cleanUserId)) {
    throw new Error('Invalid Zotero User ID format.');
  }

  const headers = { 'Zotero-API-Key': String(apiKey), 'Zotero-API-Version': '3' };
  const baseApi = `https://api.zotero.org/users/${encodeURIComponent(cleanUserId)}`;

  const [rawCollections, rawAllItems] = await Promise.all([
    fetchZoteroPaginated(`${baseApi}/collections`, headers, 300),
    fetchZoteroPaginated(`${baseApi}/items`, headers, Math.min(Number(limit) || 400, 800))
  ]);

  const collections = rawCollections.map((c) => {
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

  // Index child PDF attachments and child notes by parentItem key
  const pdfAttachmentByParent = new Map();
  const notesByParent = new Map();
  const topLevelRaw = [];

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
        const plain = stripHtml(d.note);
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
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name)
      .filter(Boolean)
      .join(', ');
    const att = pdfAttachmentByParent.get(d.key) || null;
    const colKeys = Array.isArray(d.collections) ? d.collections : [];
    const colNames = colKeys.map((k) => colKeyToName.get(k)).filter(Boolean);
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
    const extra = d.extra || '';

    return {
      key: d.key,
      title: d.title || 'Untitled',
      shortTitle: d.shortTitle || '',
      authors: creators,
      date: d.date || '',
      year: extractYear(d.date),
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
      citeKey: extractCiteKey(extra),
      tags: (d.tags || []).map((t) => t.tag).filter(Boolean),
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

  return { ok: true, source: 'web_api', collections, items };
}

async function downloadWebApiPdf({ userId, apiKey, attachmentKey, fileName, cacheDir }) {
  const cleanUserId = String(userId || '').trim();
  const cleanAttKey = String(attachmentKey || '').trim();
  if (!cleanUserId || !apiKey || !cleanAttKey) {
    throw new Error('Zotero User ID, API Key, and attachment key are required.');
  }
  if (!SAFE_ZOTERO_ID_RE.test(cleanUserId) || !SAFE_ZOTERO_ID_RE.test(cleanAttKey)) {
    throw new Error('Invalid Zotero identifier format.');
  }

  const url = `https://api.zotero.org/users/${encodeURIComponent(cleanUserId)}/items/${encodeURIComponent(cleanAttKey)}/file`;
  const res = await fetch(url, {
    headers: { 'Zotero-API-Key': String(apiKey), 'Zotero-API-Version': '3' },
    redirect: 'follow'
  });
  if (!res.ok) {
    throw new Error(`Could not download Zotero PDF attachment (${res.status}). Ensure the PDF is synced to Zotero cloud storage.`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Downloaded Zotero attachment is not a valid PDF file.');
  }

  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const safeBase = String(fileName || `${cleanAttKey}.pdf`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^_+/, '') || `${cleanAttKey}.pdf`;
  const finalName = safeBase.toLowerCase().endsWith('.pdf')
    ? `${cleanAttKey}_${safeBase}`
    : `${cleanAttKey}_${safeBase}.pdf`;
  const targetPath = path.join(cacheDir, finalName);
  fs.writeFileSync(targetPath, buf, { mode: 0o600 });

  return { ok: true, pdfPath: targetPath, fileName: safeBase, fileSize: buf.length };
}

async function exportNoteToZoteroWebApi({ userId, apiKey, parentItemKey, noteHtml }) {
  if (!userId || !apiKey || !parentItemKey) {
    throw new Error('Zotero User ID, API Key, and parent item key are required to export notes.');
  }
  const url = `https://api.zotero.org/users/${encodeURIComponent(userId)}/items`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Zotero-API-Key': apiKey,
      'Zotero-API-Version': '3'
    },
    body: JSON.stringify([
      {
        itemType: 'note',
        parentItem: parentItemKey,
        note: noteHtml
      }
    ])
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Zotero note export failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return { ok: true, result: data };
}

module.exports = {
  detectLocalZoteroDir,
  listLocalZoteroLibrary,
  fetchWebApiLibrary,
  downloadWebApiPdf,
  exportNoteToZoteroWebApi
};
