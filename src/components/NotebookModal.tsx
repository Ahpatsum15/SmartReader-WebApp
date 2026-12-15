import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Download, ExternalLink, Search, X } from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import { bridge } from '../utils/bridge';

interface NotebookModalProps {
  currentDocTitle: string;
  currentDocPath: string | null;
  currentPage: number;
  onSendToObsidian: (payload: any) => void;
  onClose: () => void;
}

export default function NotebookModal({
  currentDocTitle,
  currentDocPath,
  currentPage,
  onSendToObsidian,
  onClose
}: NotebookModalProps) {
  const [notes, setNotes] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [draft, setDraft] = useState({
    id: null as string | null,
    title: '',
    excerpt: '',
    explanation: '',
    sourceDoc: currentDocTitle || '',
    sourcePath: currentDocPath || '',
    page: currentPage || 1,
    tags: ''
  });
  const [statusMsg, setStatusMsg] = useState('');

  const loadNotes = async (q = '', tag = '') => {
    const all = await bridge.listNotes();
    const filtered = all.filter((n) => {
      if (tag && !(n.tags || []).includes(tag)) return false;
      if (!q.trim()) return true;
      const ql = q.toLowerCase();
      return (
        (n.title || '').toLowerCase().includes(ql) ||
        (n.excerpt || '').toLowerCase().includes(ql) ||
        (n.explanation || '').toLowerCase().includes(ql) ||
        (n.sourceDoc || '').toLowerCase().includes(ql)
      );
    });
    setNotes(filtered);
    if (!selectedId && filtered.length > 0) selectNote(filtered[0]);
  };

  useEffect(() => {
    loadNotes();
  }, []);

  const selectNote = (n: any) => {
    setSelectedId(n.id);
    setDraft({
      id: n.id,
      title: n.title || '',
      excerpt: n.excerpt || '',
      explanation: n.explanation || '',
      sourceDoc: n.sourceDoc || '',
      sourcePath: n.sourcePath || '',
      page: n.page || 1,
      tags: (n.tags || []).join(', ')
    });
  };

  const handleNew = () => {
    setSelectedId(null);
    setDraft({
      id: null,
      title: '',
      excerpt: '',
      explanation: '',
      sourceDoc: currentDocTitle || '',
      sourcePath: currentDocPath || '',
      page: currentPage || 1,
      tags: ''
    });
  };

  const handleSave = async () => {
    const tags = draft.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await bridge.upsertNote({
      id: draft.id,
      title: draft.title || 'Untitled Research Note',
      excerpt: draft.excerpt,
      explanation: draft.explanation,
      sourceDoc: draft.sourceDoc,
      sourcePath: draft.sourcePath,
      page: Number(draft.page) || 1,
      tags
    });
    setNotes(res.notes || []);
    if (res.saved) selectNote(res.saved);
    setStatusMsg(res.deduplicated ? 'Duplicate prevented (updated existing).' : 'Saved!');
    setTimeout(() => setStatusMsg(''), 2500);
  };

  const handleDelete = async (id: string) => {
    const remaining = await bridge.deleteNote(id);
    setNotes(remaining || []);
    if (selectedId === id) handleNew();
  };

  const handleExportMd = () => {
    const md = `# ${draft.title || 'Research Note'}\n\n- **Source**: ${draft.sourceDoc || 'N/A'}\n- **Page**: ${draft.page || 1}\n- **Tags**: ${draft.tags || 'none'}\n\n${draft.excerpt ? `> ${draft.excerpt}\n\n` : ''}${draft.explanation}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(draft.title || 'research-note').replace(/[^\w\s-]/g, '')}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Downloaded Markdown');
    setTimeout(() => setStatusMsg(''), 2500);
  };

  const allTags = Array.from(new Set(notes.flatMap((n) => n.tags || [])));

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="wide-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <h3>Research Notebook</h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {statusMsg && <span style={{ fontSize: 12, color: '#4ade80' }}>{statusMsg}</span>}
            <button className="btn btn-icon" onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="notebook-grid">
          <div className="notebook-list-col">
            <div className="search-form">
              <input
                className="search-input"
                placeholder="Search notes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadNotes(searchQuery, filterTag)}
              />
              <button className="btn btn-icon" onClick={() => loadNotes(searchQuery, filterTag)}>
                <Search size={13} />
              </button>
              <button className="btn btn-primary btn-icon" onClick={handleNew} title="New Note">
                <Plus size={14} />
              </button>
            </div>

            {allTags.length > 0 && (
              <div className="symbol-grid">
                <button
                  className={`chip-btn ${filterTag === '' ? 'chip-active' : ''}`}
                  onClick={() => {
                    setFilterTag('');
                    loadNotes(searchQuery, '');
                  }}
                >
                  All
                </button>
                {allTags.map((t) => (
                  <button
                    key={t}
                    className={`chip-btn ${filterTag === t ? 'chip-active' : ''}`}
                    onClick={() => {
                      setFilterTag(t);
                      loadNotes(searchQuery, t);
                    }}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            )}

            <div className="notebook-items">
              {notes.map((n) => (
                <div
                  key={n.id}
                  className={`notebook-item ${selectedId === n.id ? 'active' : ''}`}
                  onClick={() => selectNote(n)}
                >
                  <div className="notebook-item-title">{n.title || 'Untitled'}</div>
                  <div className="notebook-item-meta">
                    <span>{n.sourceDoc || 'No source'}</span>
                    {n.page && <span>p.{n.page}</span>}
                  </div>
                </div>
              ))}
              {notes.length === 0 && <div className="sidebar-muted">No notes yet.</div>}
            </div>
          </div>

          <div className="notebook-editor-col">
            <input
              className="search-input"
              placeholder="Note title..."
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                placeholder="Source paper"
                value={draft.sourceDoc}
                onChange={(e) => setDraft({ ...draft, sourceDoc: e.target.value })}
              />
              <input
                className="search-input"
                style={{ maxWidth: 80 }}
                type="number"
                placeholder="Page"
                value={draft.page}
                onChange={(e) => setDraft({ ...draft, page: Number(e.target.value) })}
              />
              <input
                className="search-input"
                placeholder="Tags (comma-separated)"
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              />
            </div>
            <textarea
              rows={2}
              className="floating-textarea"
              placeholder="Quoted paper excerpt (optional)..."
              value={draft.excerpt}
              onChange={(e) => setDraft({ ...draft, excerpt: e.target.value })}
            />
            <textarea
              rows={6}
              className="floating-textarea"
              placeholder="Markdown + LaTeX explanation / notes..."
              value={draft.explanation}
              onChange={(e) => setDraft({ ...draft, explanation: e.target.value })}
            />

            <div className="notebook-preview">
              <div className="info-label">Live Preview (KaTeX)</div>
              <div
                className="msg-body"
                dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(draft.explanation) }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn" onClick={handleExportMd}>
                  <Download size={13} />
                  <span>Markdown</span>
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    onSendToObsidian({
                      title: draft.title,
                      sourceDoc: draft.sourceDoc,
                      sourcePath: draft.sourcePath,
                      page: draft.page,
                      excerpt: draft.excerpt,
                      content: draft.explanation,
                      tags: draft.tags
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean)
                    })
                  }
                >
                  <ExternalLink size={13} />
                  <span>Obsidian</span>
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {draft.id && (
                  <button
                    className="btn"
                    style={{ color: '#f87171' }}
                    onClick={() => handleDelete(draft.id!)}
                  >
                    <Trash2 size={13} />
                    <span>Delete</span>
                  </button>
                )}
                <button className="btn btn-primary" onClick={handleSave}>
                  Save Note
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
