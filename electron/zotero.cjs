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

async function fetchWebApiLibrary({ userId, apiKey, limit = 50 }) {
  if (!userId || !apiKey) {
    throw new Error('Zotero User ID and API Key are required for Zotero Web API sync.');
  }
  const url = `https://api.zotero.org/users/${encodeURIComponent(userId)}/items/top?limit=${limit}&format=json`;
  const res = await fetch(url, {
    headers: { 'Zotero-API-Key': apiKey, 'Zotero-API-Version': '3' }
  });
  if (!res.ok) {
    throw new Error(`Zotero Web API error (${res.status})`);
  }
  const rawItems = await res.json();
  const items = rawItems.map((it) => {
    const d = it.data || {};
    const creators = (d.creators || [])
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(' ') || c.name)
      .filter(Boolean)
      .join(', ');
    return {
      key: d.key,
      title: d.title || 'Untitled',
      authors: creators,
      year: (d.date || '').slice(0, 4),
      itemType: d.itemType,
      doi: d.DOI || '',
      abstract: d.abstractNote || '',
      tags: (d.tags || []).map((t) => t.tag),
      pdfPath: null,
      missingAttachment: true
    };
  });
  return { ok: true, source: 'web_api', collections: [], items };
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
  exportNoteToZoteroWebApi
};
