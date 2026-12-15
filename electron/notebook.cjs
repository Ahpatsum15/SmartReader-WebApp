const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class NotebookStore {
  constructor(dataDir) {
    this.filePath = path.join(dataDir, 'notebook.json');
  }

  loadAll() {
    try {
      if (fs.existsSync(this.filePath)) {
        const data = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        return Array.isArray(data) ? data : [];
      }
    } catch (err) {
      console.error(`[Smart Reader] Notebook read failed (${err?.name || 'Error'})`);
    }
    return [];
  }

  saveAll(notes) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(notes, null, 2), 'utf-8');
    return notes;
  }

  computeContentHash(note) {
    const raw = [
      note.sourcePath || note.sourceDoc || '',
      String(note.page || ''),
      (note.excerpt || '').trim(),
      (note.explanation || '').trim()
    ].join('|');
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 20);
  }

  upsertNote(input, { forceDuplicate = false } = {}) {
    const notes = this.loadAll();
    const now = new Date().toISOString();

    if (input.id) {
      const idx = notes.findIndex((n) => n.id === input.id);
      if (idx >= 0) {
        const updated = {
          ...notes[idx],
          ...input,
          updatedAt: now
        };
        notes[idx] = updated;
        this.saveAll(notes);
        return { note: updated, deduplicated: false };
      }
    }

    const contentHash = this.computeContentHash(input);
    if (!forceDuplicate && (input.explanation || input.excerpt)) {
      const existing = notes.find((n) => n.contentHash === contentHash);
      if (existing) {
        return { note: existing, deduplicated: true };
      }
    }

    const created = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      contentHash,
      title: (input.title || 'Untitled Note').trim(),
      excerpt: input.excerpt || '',
      explanation: input.explanation || '',
      derivation: input.derivation || '',
      definitions: input.definitions || '',
      examples: input.examples || '',
      userAnnotations: input.userAnnotations || '',
      sourceDoc: input.sourceDoc || '',
      sourcePath: input.sourcePath || '',
      page: input.page || null,
      tags: Array.isArray(input.tags) ? input.tags : [],
      folder: (input.folder || 'General').trim() || 'General',
      createdAt: now,
      updatedAt: now
    };

    notes.unshift(created);
    this.saveAll(notes);
    return { note: created, deduplicated: false };
  }

  deleteNote(id) {
    const notes = this.loadAll().filter((n) => n.id !== id);
    this.saveAll(notes);
    return notes;
  }

  deleteBySourcePath(sourcePath) {
    const notes = this.loadAll();
    const kept = notes.filter(note => note.sourcePath !== sourcePath);
    this.saveAll(kept);
    return notes.length - kept.length;
  }

  searchNotes({ query = '', tag = '', folder = '', sourcePath = '' } = {}) {
    const q = query.trim().toLowerCase();
    return this.loadAll().filter((n) => {
      if (tag && !(n.tags || []).some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
      if (folder && (n.folder || 'General').toLowerCase() !== folder.toLowerCase()) return false;
      if (sourcePath && n.sourcePath !== sourcePath) return false;
      if (!q) return true;
      const hay = [
        n.title,
        n.excerpt,
        n.explanation,
        n.derivation,
        n.definitions,
        n.examples,
        n.userAnnotations,
        n.sourceDoc,
        ...(n.tags || [])
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  toMarkdown(note) {
    const lines = [`# ${note.title || 'Research Note'}`];
    const meta = [];
    if (note.sourceDoc) meta.push(`- **Source**: ${note.sourceDoc}`);
    if (note.page) meta.push(`- **Page**: ${note.page}`);
    if (note.folder) meta.push(`- **Folder**: ${note.folder}`);
    if (note.tags?.length) meta.push(`- **Tags**: ${note.tags.map((t) => `#${t}`).join(' ')}`);
    if (note.createdAt) meta.push(`- **Created**: ${note.createdAt}`);
    if (meta.length) lines.push('', ...meta);

    if (note.excerpt) {
      lines.push('', '## Original Excerpt', '', `> ${note.excerpt.replace(/\n/g, '\n> ')}`);
    }
    if (note.explanation) {
      lines.push('', '## AI Explanation', '', note.explanation);
    }
    if (note.derivation) {
      lines.push('', '## Mathematical Derivation', '', note.derivation);
    }
    if (note.definitions) {
      lines.push('', '## Definitions', '', note.definitions);
    }
    if (note.examples) {
      lines.push('', '## Examples', '', note.examples);
    }
    if (note.userAnnotations) {
      lines.push('', '## Personal Annotations', '', note.userAnnotations);
    }
    return lines.join('\n') + '\n';
  }
}

module.exports = { NotebookStore };
