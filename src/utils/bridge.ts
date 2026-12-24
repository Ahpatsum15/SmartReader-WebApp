import { verifyEquationLocally, type MathVerificationResult } from './mathEngine';
import { isElectronEnv } from './platform';
import { DEFAULT_SYSTEM_PROMPT, LEGACY_DEFAULT_SYSTEM_PROMPT } from './promptBuilder';

const STORAGE_PREFIX = 'smart_reader_v2:';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function docStorageKey(docId: string): string {
  let h = 0;
  for (let i = 0; i < docId.length; i++) {
    h = (Math.imul(31, h) + docId.charCodeAt(i)) | 0;
  }
  return `${Math.abs(h).toString(36)}_${docId.slice(-24).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export interface AppConfig {
  provider: string;
  systemPrompt: string;
  providers: Record<
    string,
    {
      model: string;
      baseUrl?: string;
      cliPath?: string;
      apiKey?: string;
      hasApiKey?: boolean;
      apiKeySuffix?: string;
      clearApiKey?: boolean;
      credentialSource?: string;
    }
  >;
  privacy: {
    processingMode: 'cloud' | 'local-only';
    allowCloudRequests: boolean;
    autoDeleteScreenshots: boolean;
    documentRetentionDays: number;
    conversationRetentionDays: number;
    localIndexing: boolean;
    providerPermissions: Record<string, boolean>;
  };
  obsidian?: {
    vaultPath?: string;
    subfolder?: string;
  };
  zotero?: {
    dir?: string;
    userId?: string;
    apiKey?: string;
    hasApiKey?: boolean;
  };
}

function normalizeWebProviderConfig(
  base: { model: string; baseUrl?: string; cliPath?: string; apiKey?: string },
  incoming?: {
    model?: string;
    baseUrl?: string;
    cliPath?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    credentialSource?: string;
  }
) {
  const prevKey = typeof base.apiKey === 'string' ? base.apiKey.trim() : '';
  let nextKey = prevKey;
  if (incoming?.clearApiKey) {
    nextKey = '';
  } else if (typeof incoming?.apiKey === 'string') {
    const trimmed = incoming.apiKey.trim();
    if (trimmed) {
      nextKey = trimmed;
    }
  }
  const nextCliPath =
    incoming?.cliPath !== undefined ? String(incoming.cliPath || '').trim() : base.cliPath || '';
  return {
    model: incoming?.model || base.model,
    baseUrl: incoming?.baseUrl !== undefined ? String(incoming.baseUrl || '').trim() : base.baseUrl,
    cliPath: nextCliPath,
    apiKey: nextKey,
    hasApiKey: Boolean(nextKey),
    apiKeySuffix: nextKey.length >= 6 ? nextKey.slice(-4) : '',
    credentialSource: nextKey ? 'browser-storage' : 'none'
  };
}

export function defaultAppConfig(): AppConfig {
  return {
    provider: 'gemini',
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    providers: {
      gemini: { model: 'gemini-4-hydrogen' },
      antigravity: { model: 'default', baseUrl: '', cliPath: '' },
      claude_code: { model: 'default', cliPath: '' },
      ollama: { model: 'llama3.2-vision', baseUrl: 'http://localhost:11434/v1' },
      custom: { model: 'default', baseUrl: 'http://localhost:8000/v1' }
    },
    privacy: {
      processingMode: 'cloud',
      allowCloudRequests: true,
      autoDeleteScreenshots: true,
      documentRetentionDays: 0,
      conversationRetentionDays: 0,
      localIndexing: true,
      providerPermissions: {
        gemini: true,
        antigravity: true,
        claude_code: true,
        openai: true,
        anthropic: true,
        ollama: true,
        custom: true,
        zoteroWeb: true
      }
    },
    obsidian: { vaultPath: '', subfolder: 'Smart Reader Notes' },
    zotero: { dir: '', userId: '' }
  };
}

function getElectron(): any {
  return isElectronEnv() ? (window as any).smartReader : null;
}

export const bridge = {
  async getConfig(): Promise<AppConfig> {
    const el = getElectron();
    if (el?.getConfig) return el.getConfig();
    const saved = readJson<Partial<AppConfig>>('config', {});
    const def = defaultAppConfig();
    const providerIds = new Set([
      ...Object.keys(def.providers),
      ...Object.keys(saved.providers || {})
    ]);
    const providers: AppConfig['providers'] = {};
    for (const pid of providerIds) {
      const base = def.providers[pid] || { model: 'default' };
      providers[pid] = normalizeWebProviderConfig(base, saved.providers?.[pid]);
    }
    const rawPrompt = typeof saved.systemPrompt === 'string' ? saved.systemPrompt.trim() : '';
    const upgradedSystemPrompt =
      !rawPrompt || rawPrompt === LEGACY_DEFAULT_SYSTEM_PROMPT ? DEFAULT_SYSTEM_PROMPT : rawPrompt;
    return {
      ...def,
      ...saved,
      systemPrompt: upgradedSystemPrompt,
      providers,
      privacy: {
        ...def.privacy,
        ...(saved.privacy || {}),
        providerPermissions: {
          ...def.privacy.providerPermissions,
          ...(saved.privacy?.providerPermissions || {})
        }
      },
      obsidian: { ...def.obsidian, ...(saved.obsidian || {}) },
      zotero: { ...def.zotero, ...(saved.zotero || {}) }
    };
  },

  async saveConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
    const el = getElectron();
    if (el?.saveConfig) return el.saveConfig(patch);
    const current = await this.getConfig();
    const providerIds = new Set([
      ...Object.keys(current.providers),
      ...Object.keys(patch.providers || {})
    ]);
    const providers: AppConfig['providers'] = {};
    for (const pid of providerIds) {
      const base = current.providers[pid] || { model: 'default' };
      providers[pid] = normalizeWebProviderConfig(base, patch.providers?.[pid]);
    }
    const merged: AppConfig = {
      ...current,
      ...patch,
      providers,
      privacy: {
        ...current.privacy,
        ...(patch.privacy || {}),
        providerPermissions: {
          ...current.privacy.providerPermissions,
          ...(patch.privacy?.providerPermissions || {})
        }
      },
      obsidian: { ...current.obsidian, ...(patch.obsidian || {}) },
      zotero: {
        ...current.zotero,
        ...(patch.zotero || {}),
        apiKey:
          patch.zotero?.apiKey !== undefined
            ? patch.zotero.apiKey.trim()
            : current.zotero?.apiKey
      }
    };
    writeJson('config', merged);
    return merged;
  },

  async loadSession(): Promise<{ documents: any[]; activeFilePath: string | null }> {
    const el = getElectron();
    if (el?.loadSession) return el.loadSession();
    return readJson('session', { documents: [], activeFilePath: null });
  },

  async saveSession(session: { documents: any[]; activeFilePath: string | null }): Promise<void> {
    const el = getElectron();
    if (el?.saveSession) {
      await el.saveSession(session);
      return;
    }
    writeJson('session', session);
  },

  async loadAnnotations(docId: string): Promise<any[]> {
    const el = getElectron();
    if (el?.loadAnnotations && docId && !docId.startsWith('web://')) return el.loadAnnotations(docId);
    return readJson(`ann:${docStorageKey(docId)}`, []);
  },

  async saveAnnotations(docId: string, annotations: any[]): Promise<void> {
    const el = getElectron();
    if (el?.saveAnnotations && docId && !docId.startsWith('web://')) {
      await el.saveAnnotations({ filePath: docId, annotations });
      return;
    }
    writeJson(`ann:${docStorageKey(docId)}`, annotations);
  },

  async loadMemory(docId: string): Promise<any | null> {
    const el = getElectron();
    if (el?.loadMemory && docId && !docId.startsWith('web://')) return el.loadMemory(docId);
    return readJson(`mem:${docStorageKey(docId)}`, null);
  },

  async saveMemory(docId: string, memory: any): Promise<void> {
    const el = getElectron();
    if (el?.saveMemory && docId && !docId.startsWith('web://')) {
      await el.saveMemory({ filePath: docId, memory });
      return;
    }
    writeJson(`mem:${docStorageKey(docId)}`, memory);
  },

  async clearMemory(docId: string): Promise<void> {
    const el = getElectron();
    if (el?.clearMemory && docId && !docId.startsWith('web://')) {
      await el.clearMemory(docId);
      return;
    }
    localStorage.removeItem(`${STORAGE_PREFIX}mem:${docStorageKey(docId)}`);
  },

  async deleteSavedConversations(): Promise<void> {
    const el = getElectron();
    if (el?.deleteSavedConversations) {
      await el.deleteSavedConversations();
      return;
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${STORAGE_PREFIX}mem:`)) {
        const mem = readJson<any>(k.slice(STORAGE_PREFIX.length), null);
        if (mem) {
          delete mem.conversations;
          delete mem.socraticSession;
          writeJson(k.slice(STORAGE_PREFIX.length), mem);
        }
      }
    }
  },

  async deleteDocumentData(docId: string): Promise<void> {
    const el = getElectron();
    if (el?.deleteDocumentData && docId && !docId.startsWith('web://')) {
      await el.deleteDocumentData(docId);
      return;
    }
    const sk = docStorageKey(docId);
    localStorage.removeItem(`${STORAGE_PREFIX}ann:${sk}`);
    localStorage.removeItem(`${STORAGE_PREFIX}mem:${sk}`);
    const kb = readJson<any[]>('kb_entries', []);
    writeJson('kb_entries', kb.filter((e) => e.sourcePath !== docId));
  },

  async verifyEquation(expr: string, substitutions?: Record<string, number> | null): Promise<MathVerificationResult> {
    const el = getElectron();
    if (el?.verifyEquation) {
      try {
        return await el.verifyEquation({ expr, substitutions });
      } catch {
        // fallback to local JS engine if Python/SymPy is unavailable
      }
    }
    try {
      const res = await fetch('/api/math/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expr, substitutions })
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok) return data;
      }
    } catch {
      // fallback to local JS engine
    }
    return verifyEquationLocally(expr, substitutions);
  },

  async checkCliProvider(
    provider: string,
    cliPath = ''
  ): Promise<{ installed: boolean; binaryPath: string | null; version: string; error: string }> {
    const el = getElectron();
    if (el?.checkCliProvider) {
      return el.checkCliProvider({ provider, cliPath });
    }
    try {
      const res = await fetch('/api/ai/check-cli', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, cliPath })
      });
      const data = await res.json();
      if (!res.ok) {
        return { installed: false, binaryPath: null, version: '', error: data?.error || 'Check failed' };
      }
      return data;
    } catch (err: any) {
      return { installed: false, binaryPath: null, version: '', error: err?.message || 'Check failed' };
    }
  },

  async askAI(
    payload: any
  ): Promise<{
    answer: string;
    provider: string;
    model: string;
    sources?: any[];
    webSources?: Array<{ url: string; title: string }>;
  }> {
    const el = getElectron();
    if (el?.askAI) {
      return el.askAI(payload);
    }
    const cfg = await this.getConfig();
    const provider = cfg.provider || 'gemini';
    const pCfg = cfg.providers?.[provider] || { model: 'gemini-4-hydrogen' };
    const res = await fetch('/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        provider,
        model: pCfg.model,
        baseUrl: pCfg.baseUrl,
        cliPath: pCfg.cliPath,
        apiKey: (pCfg.apiKey || '').trim(),
        providers: cfg.providers,
        systemPrompt: cfg.systemPrompt,
        privacy: cfg.privacy
      })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `AI request failed (${res.status})`);
    }
    return data;
  },

  async verifyPaperWithAI(payload: any): Promise<any> {
    const el = getElectron();
    if (el?.verifyPaperWithAI) {
      return el.verifyPaperWithAI(payload);
    }
    const cfg = await this.getConfig();
    const provider = cfg.provider || 'gemini';
    const pCfg = cfg.providers?.[provider] || {};
    const res = await fetch('/api/ai/verify-paper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        provider,
        model: pCfg.model,
        baseUrl: pCfg.baseUrl,
        cliPath: pCfg.cliPath,
        apiKey: (pCfg.apiKey || '').trim(),
        providers: cfg.providers,
        privacy: cfg.privacy
      })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Verification failed');
    }
    return data.result;
  },

  async verifyDoi(doi: string) {
    const el = getElectron();
    if (el?.verifyDoi) {
      try {
        return await el.verifyDoi(doi);
      } catch {
        return null;
      }
    }
    try {
      const res = await fetch(`/api/crossref/verify?doi=${encodeURIComponent(doi)}`);
      if (!res.ok) return null;
      const data = await res.json();
      return data?.verification || null;
    } catch {
      return null;
    }
  },

  // Notebook notes
  async listNotes(): Promise<any[]> {
    const el = getElectron();
    if (el?.listNotes) return el.listNotes();
    return readJson<any[]>('notebook', []);
  },

  async upsertNote(note: any, forceDuplicate = false): Promise<{ notes: any[]; saved: any; deduplicated?: boolean }> {
    const el = getElectron();
    if (el?.upsertNote) return el.upsertNote({ note, forceDuplicate });
    const notes = readJson<any[]>('notebook', []);
    if (!note.id && !forceDuplicate) {
      const existing = notes.find(
        (n) =>
          n.sourcePath === note.sourcePath &&
          n.page === note.page &&
          n.excerpt &&
          n.excerpt === note.excerpt &&
          n.title === note.title
      );
      if (existing) return { notes, saved: existing, deduplicated: true };
    }
    const now = new Date().toISOString();
    let saved: any;
    let nextNotes: any[];
    if (note.id && notes.some((n) => n.id === note.id)) {
      saved = { ...notes.find((n) => n.id === note.id), ...note, updatedAt: now };
      nextNotes = notes.map((n) => (n.id === note.id ? saved : n));
    } else {
      saved = { ...note, id: note.id || `note-${Date.now()}`, createdAt: now, updatedAt: now };
      nextNotes = [saved, ...notes];
    }
    writeJson('notebook', nextNotes);
    return { notes: nextNotes, saved, deduplicated: false };
  },

  async deleteNote(id: string): Promise<any[]> {
    const el = getElectron();
    if (el?.deleteNote) return el.deleteNote(id);
    const notes = readJson<any[]>('notebook', []).filter((n) => n.id !== id);
    writeJson('notebook', notes);
    return notes;
  },

  // Flashcards
  async loadFlashcards(): Promise<{ cards: any[]; settings: { dailyGoal: number }; assessments: any[] }> {
    const el = getElectron();
    if (el?.loadFlashcards) return el.loadFlashcards();
    return readJson('flashcards', { cards: [], settings: { dailyGoal: 20 }, assessments: [] });
  },

  async addFlashcards(cards: any[]): Promise<any> {
    const el = getElectron();
    if (el?.addFlashcards) return el.addFlashcards(cards);
    const data = await this.loadFlashcards();
    const now = new Date().toISOString();
    const added = cards.map((c, idx) => ({
      id: `fc-${Date.now()}-${idx}`,
      front: c.front,
      back: c.back,
      tags: c.tags || [],
      paperTitle: c.paperTitle || '',
      page: c.page || 1,
      intervalDays: 0,
      easeFactor: 2.5,
      repetitions: 0,
      dueAt: now,
      createdAt: now
    }));
    const next = { ...data, cards: [...added, ...data.cards] };
    writeJson('flashcards', next);
    return next;
  },

  async reviewFlashcard(id: string, quality: number): Promise<any> {
    const el = getElectron();
    if (el?.reviewFlashcard) return el.reviewFlashcard({ id, quality });
    const data = await this.loadFlashcards();
    const cards = data.cards.map((card: any) => {
      if (card.id !== id) return card;
      let reps = card.repetitions || 0;
      let interval = card.intervalDays || 0;
      let ef = card.easeFactor || 2.5;
      if (quality < 3) {
        reps = 0;
        interval = 1;
      } else {
        if (reps === 0) interval = 1;
        else if (reps === 1) interval = 6;
        else interval = Math.round(interval * ef);
        reps += 1;
      }
      ef = Math.max(1.3, ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
      const dueAt = new Date(Date.now() + interval * 86400000).toISOString();
      return { ...card, repetitions: reps, intervalDays: interval, easeFactor: ef, dueAt };
    });
    const next = { ...data, cards };
    writeJson('flashcards', next);
    return next;
  },

  async deleteFlashcard(id: string): Promise<any> {
    const el = getElectron();
    if (el?.deleteFlashcard) return el.deleteFlashcard(id);
    const data = await this.loadFlashcards();
    const next = { ...data, cards: data.cards.filter((c: any) => c.id !== id) };
    writeJson('flashcards', next);
    return next;
  },

  // Knowledge base
  syncPaperToKb(docPath: string, paperTitle: string, chunks: Array<{ page: number; section: string; text: string }>) {
    const existing = readJson<any[]>('kb_entries', []).filter((e) => e.sourcePath !== docPath);
    const entries = chunks.slice(0, 120).map((c, idx) => ({
      id: `kb-${docStorageKey(docPath)}-${idx}`,
      sourceType: 'paper',
      sourcePath: docPath,
      paper: paperTitle,
      page: c.page,
      title: c.section,
      text: c.text
    }));
    writeJson('kb_entries', [...existing, ...entries]);
  },

  async kbSearch(query: string): Promise<any[]> {
    const el = getElectron();
    if (el?.kbSearch) {
      try {
        const res = await el.kbSearch({ query, topK: 12 });
        if (res?.results?.length) return res.results;
      } catch {
        // fallback to local JS knowledge base if Python is unavailable
      }
    }
    const entries = readJson<any[]>('kb_entries', []);
    const notes = await this.listNotes();
    const combined = [
      ...notes.map((n) => ({
        id: n.id,
        sourceType: 'note',
        sourcePath: n.sourcePath || '',
        paper: n.sourceDoc || 'Notebook',
        page: n.page || 1,
        title: n.title || 'Note',
        text: `${n.excerpt || ''}\n${n.explanation || ''}`.trim()
      })),
      ...entries
    ];
    if (!query.trim()) return combined.slice(0, 20);
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    return combined
      .map((item) => {
        const hay = `${item.paper} ${item.title} ${item.text}`.toLowerCase();
        const hits = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
        return { item, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 15)
      .map((x) => x.item);
  },

  async kbListDocs(): Promise<Array<{ sourcePath: string; title: string; count: number }>> {
    const el = getElectron();
    if (el?.kbListDocs) {
      try {
        const res = await el.kbListDocs();
        if (res?.documents?.length) return res.documents;
      } catch {
        // fallback to local JS knowledge base if Python is unavailable
      }
    }
    const entries = readJson<any[]>('kb_entries', []);
    const map = new Map<string, { sourcePath: string; title: string; count: number }>();
    for (const e of entries) {
      const prev = map.get(e.sourcePath);
      if (prev) prev.count += 1;
      else map.set(e.sourcePath, { sourcePath: e.sourcePath, title: e.paper, count: 1 });
    }
    return Array.from(map.values());
  },

  async kbGetPassagesForDocs(sourcePaths: string[], perDoc = 6): Promise<any[]> {
    const entries = readJson<any[]>('kb_entries', []);
    const selected: any[] = [];
    for (const sp of sourcePaths) {
      const docChunks = entries.filter((e) => e.sourcePath === sp);
      selected.push(...docChunks.slice(0, perDoc));
    }
    return selected;
  }
};
