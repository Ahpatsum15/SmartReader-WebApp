import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  ExternalLink,
  Search,
  X,
  Star,
  Copy,
  Check,
  Sparkles,
  BookOpen,
  Columns2,
  PenLine,
  Eye,
  GraduationCap,
  Heading2,
  Bold,
  Italic,
  Quote,
  List,
  ListChecks,
  Sigma,
  Code,
  FileDown,
  ArrowUpRight,
  PanelRight,
  Maximize2
} from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import { bridge } from '../utils/bridge';

interface NotebookModalProps {
  currentDocTitle: string;
  currentDocPath: string | null;
  currentPage: number;
  initialNoteId?: string | null;
  isDocked?: boolean;
  onToggleDock?: () => void;
  onJumpToPage?: (page: number, docPath?: string | null) => void;
  onSendToObsidian: (payload: any) => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

type ViewMode = 'split' | 'edit' | 'preview';
type ScopeFilter = 'all' | 'current' | 'pinned';
type SortBy = 'recent' | 'paper' | 'page';

interface NoteDraft {
  id: string | null;
  title: string;
  excerpt: string;
  explanation: string;
  sourceDoc: string;
  sourcePath: string;
  page: number;
  tags: string;
  category: string;
  pinned: boolean;
}

const NOTE_CATEGORIES = [
  { id: 'note', label: 'General Note' },
  { id: 'summary', label: 'Paper Summary' },
  { id: 'method', label: 'Methodology' },
  { id: 'critique', label: 'Critique & Gaps' },
  { id: 'literature', label: 'Literature Link' }
];

const TEMPLATES: Record<string, { label: string; category: string; titlePrefix: string; body: string }> = {
  summary: {
    label: 'Paper Summary',
    category: 'summary',
    titlePrefix: 'Summary: ',
    body: `## Research Question\n- What core problem does this paper address?\n\n## Key Contributions\n1. \n2. \n\n## Main Findings & Metrics\n- \n\n## Open Questions / Next Steps\n- [ ] `
  },
  methodology: {
    label: 'Methodology & Setup',
    category: 'method',
    titlePrefix: 'Method: ',
    body: `## Architecture / Formulation\n\n$$\n\\mathcal{L} = \n$$\n\n## Datasets & Baselines\n- **Datasets**: \n- **Baselines**: \n\n## Implementation Details\n- `
  },
  critique: {
    label: 'Critical Review',
    category: 'critique',
    titlePrefix: 'Critique: ',
    body: `## Strengths\n- \n\n## Limitations & Assumptions\n- \n\n## Follow-up Ideas\n- [ ] Compare against `
  }
};

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return '';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function NotebookModal({
  currentDocTitle,
  currentDocPath,
  currentPage,
  initialNoteId = null,
  isDocked = false,
  onToggleDock,
  onJumpToPage,
  onSendToObsidian,
  onToast,
  onClose
}: NotebookModalProps) {
  const [notes, setNotes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [filterTag, setFilterTag] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('recent');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [showExcerpt, setShowExcerpt] = useState(true);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);

  const [draft, setDraft] = useState<NoteDraft>({
    id: null,
    title: '',
    excerpt: '',
    explanation: '',
    sourceDoc: currentDocTitle || '',
    sourcePath: currentDocPath || '',
    page: currentPage || 1,
    tags: '',
    category: 'note',
    pinned: false
  });
  const [isDirty, setIsDirty] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isPolishing, setIsPolishing] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const notifyStatus = useCallback((msg: string) => {
    setErrorMsg('');
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((prev) => (prev === msg ? '' : prev)), 2800);
  }, []);

  const selectNote = useCallback((n: any) => {
    setSelectedId(n.id);
    setDraft({
      id: n.id,
      title: n.title || '',
      excerpt: n.excerpt || '',
      explanation: n.explanation || '',
      sourceDoc: n.sourceDoc || '',
      sourcePath: n.sourcePath || '',
      page: n.page || 1,
      tags: Array.isArray(n.tags) ? n.tags.join(', ') : '',
      category: n.category || 'note',
      pinned: Boolean(n.pinned)
    });
    setShowExcerpt(Boolean(n.excerpt));
    setIsDirty(false);
    setErrorMsg('');
  }, []);

  const handleNew = useCallback(
    (templateKey?: string) => {
      const tpl = templateKey ? TEMPLATES[templateKey] : null;
      setSelectedId(null);
      setDraft({
        id: null,
        title: tpl ? `${tpl.titlePrefix}${currentDocTitle || 'Research Note'}` : '',
        excerpt: '',
        explanation: tpl ? tpl.body : '',
        sourceDoc: currentDocTitle || '',
        sourcePath: currentDocPath || '',
        page: currentPage || 1,
        tags: tpl ? tpl.category : '',
        category: tpl ? tpl.category : 'note',
        pinned: false
      });
      setShowExcerpt(false);
      setShowTemplateMenu(false);
      setIsDirty(Boolean(tpl));
      setErrorMsg('');
      setTimeout(() => editorRef.current?.focus(), 20);
    },
    [currentDocTitle, currentDocPath, currentPage]
  );

  useEffect(() => {
    let active = true;
    bridge
      .listNotes()
      .then((all) => {
        if (!active) return;
        const list = Array.isArray(all) ? all : [];
        setNotes(list);
        if (list.length > 0) {
          const target = initialNoteId ? list.find((item) => item.id === initialNoteId) : null;
          if (target) {
            selectNote(target);
          } else {
            const sorted = [...list].sort((a, b) => {
              if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
              return new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime();
            });
            selectNote(sorted[0]);
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectNote, initialNoteId]);

  const updateDraft = (patch: Partial<NoteDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setIsDirty(true);
  };

  const handleSave = useCallback(
    async (overridePinned?: boolean) => {
      const tags = draft.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await bridge.upsertNote(
        {
          id: draft.id,
          title: draft.title.trim() || 'Untitled Research Note',
          excerpt: draft.excerpt,
          explanation: draft.explanation,
          sourceDoc: draft.sourceDoc,
          sourcePath: draft.sourcePath,
          page: Number(draft.page) || 1,
          tags,
          category: draft.category || 'note',
          pinned: overridePinned !== undefined ? overridePinned : draft.pinned
        },
        true
      );
      setNotes(res.notes || []);
      if (res.saved) {
        selectNote(res.saved);
      } else {
        setIsDirty(false);
      }
      notifyStatus('Note saved');
    },
    [draft, notifyStatus, selectNote]
  );

  // Cmd/Ctrl + S to save while notebook is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if (e.key === 'Escape' && !showTemplateMenu) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, onClose, showTemplateMenu]);

  const handleTogglePin = async () => {
    const nextPinned = !draft.pinned;
    if (draft.id) {
      await handleSave(nextPinned);
    } else {
      updateDraft({ pinned: nextPinned });
    }
  };

  const handleDelete = async (id: string) => {
    const remaining = await bridge.deleteNote(id);
    const nextList = remaining || [];
    setNotes(nextList);
    if (selectedId === id) {
      if (nextList.length > 0) selectNote(nextList[0]);
      else handleNew();
    }
    notifyStatus('Note deleted');
  };

  const insertFormatting = (prefix: string, suffix = '', placeholder = '') => {
    const el = editorRef.current;
    if (!el) {
      updateDraft({ explanation: `${draft.explanation}${prefix}${placeholder}${suffix}` });
      return;
    }
    const start = el.selectionStart ?? draft.explanation.length;
    const end = el.selectionEnd ?? draft.explanation.length;
    const selected = draft.explanation.slice(start, end) || placeholder;
    const nextText =
      draft.explanation.slice(0, start) + prefix + selected + suffix + draft.explanation.slice(end);
    updateDraft({ explanation: nextText });
    setTimeout(() => {
      el.focus();
      const cursorStart = start + prefix.length;
      const cursorEnd = cursorStart + selected.length;
      el.setSelectionRange(cursorStart, cursorEnd);
    }, 10);
  };

  const handleApplyTemplate = (tplKey: string) => {
    const tpl = TEMPLATES[tplKey];
    if (!tpl) return;
    const separator = draft.explanation.trim() ? '\n\n' : '';
    updateDraft({
      category: tpl.category,
      title: draft.title.trim() ? draft.title : `${tpl.titlePrefix}${draft.sourceDoc || 'Research Note'}`,
      explanation: `${draft.explanation}${separator}${tpl.body}`
    });
    setShowTemplateMenu(false);
    setTimeout(() => editorRef.current?.focus(), 10);
  };

  const handleAiSynthesize = async () => {
    if (isPolishing) return;
    if (!draft.explanation.trim() && !draft.excerpt.trim()) {
      setErrorMsg('Write rough notes or add a paper excerpt first so AI can synthesize it.');
      return;
    }
    setIsPolishing(true);
    setErrorMsg('');
    try {
      const prompt = draft.explanation.trim()
        ? `Refine, structure, and polish these academic research notes into clear, well-organized Markdown with LaTeX ($...$ / $$...$$) where appropriate. Preserve all technical accuracy, citations, and ideas without adding fluff.\n\nTitle: ${draft.title || 'Untitled'}\nSource: ${draft.sourceDoc || 'N/A'} (Page ${draft.page || 1})\n${draft.excerpt ? `Quoted Excerpt:\n${draft.excerpt}\n\n` : ''}Draft Notes:\n${draft.explanation}`
        : `Synthesize a clear, structured academic research note from the following paper excerpt. Include key takeaways, technical significance, and open questions in clean Markdown.\n\nSource: ${draft.sourceDoc || 'N/A'} (Page ${draft.page || 1})\nExcerpt:\n${draft.excerpt}`;

      const res = await bridge.askAI({
        filePath: draft.sourcePath || currentDocPath,
        paperTitle: draft.sourceDoc || currentDocTitle,
        prompt,
        quoteText: draft.excerpt || null,
        page: draft.page || 1,
        mode: 'general',
        depth: 'balanced',
        history: []
      });

      if (res?.answer) {
        updateDraft({ explanation: res.answer.trim() });
        notifyStatus(`Refined with ${res.provider || 'AI'}`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'AI synthesis failed. Check your API key in AI Settings.');
    } finally {
      setIsPolishing(false);
    }
  };

  const buildMarkdownDoc = (n: NoteDraft | any) => {
    const tagStr = Array.isArray(n.tags) ? n.tags.join(', ') : n.tags || 'none';
    return `# ${n.title || 'Research Note'}\n\n- **Source**: ${n.sourceDoc || 'N/A'}\n- **Page**: ${n.page || 1}\n- **Type**: ${n.category || 'note'}\n- **Tags**: ${tagStr || 'none'}\n\n${n.excerpt ? `> ${String(n.excerpt).replace(/\n/g, '\n> ')}\n\n` : ''}${n.explanation || ''}\n`;
  };

  const handleExportSingleMd = () => {
    const md = buildMarkdownDoc(draft);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(draft.title || 'research-note').replace(/[^\w\s-]/g, '').trim() || 'research-note'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    notifyStatus('Exported note (.md)');
  };

  const handleCopyMd = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdownDoc(draft));
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
      notifyStatus('Copied Markdown');
    } catch {
      setErrorMsg('Clipboard access denied.');
    }
  };

  const handleCreateFlashcard = async () => {
    const front = (draft.title || draft.excerpt || '').trim();
    const back = (draft.explanation || draft.excerpt || '').trim();
    if (!front || !back) {
      setErrorMsg('Add a title/excerpt and note content to create a flashcard.');
      return;
    }
    const tags = draft.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await bridge.addFlashcards([
      {
        front,
        back: back.slice(0, 1200),
        tags,
        paperTitle: draft.sourceDoc || currentDocTitle || '',
        page: Number(draft.page) || 1
      }
    ]);
    notifyStatus('Added to Study Cards');
    onToast?.('Created Study Card from note');
  };

  const allTags = useMemo(
    () => Array.from(new Set(notes.flatMap((n) => n.tags || []))).sort(),
    [notes]
  );

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = notes.filter((n) => {
      if (scope === 'pinned' && !n.pinned) return false;
      if (scope === 'current') {
        const matchesPath = currentDocPath && n.sourcePath === currentDocPath;
        const matchesTitle = currentDocTitle && n.sourceDoc === currentDocTitle;
        if (!matchesPath && !matchesTitle) return false;
      }
      if (filterTag && !(n.tags || []).includes(filterTag)) return false;
      if (!q) return true;
      return (
        (n.title || '').toLowerCase().includes(q) ||
        (n.excerpt || '').toLowerCase().includes(q) ||
        (n.explanation || '').toLowerCase().includes(q) ||
        (n.sourceDoc || '').toLowerCase().includes(q) ||
        (n.tags || []).some((t: string) => t.toLowerCase().includes(q))
      );
    });

    return list.sort((a, b) => {
      if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
      if (sortBy === 'paper') {
        const cmp = (a.sourceDoc || '').localeCompare(b.sourceDoc || '');
        if (cmp !== 0) return cmp;
        return (a.page || 1) - (b.page || 1);
      }
      if (sortBy === 'page') {
        return (a.page || 1) - (b.page || 1);
      }
      return (
        new Date(b.updatedAt || b.createdAt || 0).getTime() -
        new Date(a.updatedAt || a.createdAt || 0).getTime()
      );
    });
  }, [notes, searchQuery, scope, filterTag, sortBy, currentDocPath, currentDocTitle]);

  const handleExportAllMd = () => {
    if (filteredNotes.length === 0) return;
    const bundle = filteredNotes.map((n) => buildMarkdownDoc(n)).join('\n---\n\n');
    const blob = new Blob([bundle], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smart-reader-notebook-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
    notifyStatus(`Exported ${filteredNotes.length} note(s)`);
  };

  const wordCount = useMemo(() => {
    const text = `${draft.title} ${draft.explanation}`.trim();
    return text ? text.split(/\s+/).length : 0;
  }, [draft.title, draft.explanation]);

  const canJump = Boolean(onJumpToPage && (draft.sourcePath || currentDocPath) && draft.page > 0);

  const studioContent = (
    <div
      className={isDocked ? 'notebook-docked-panel' : 'wide-modal notebook-studio'}
      onMouseDown={(e) => e.stopPropagation()}
    >
        <header className="nb-header">
          <div className="nb-header-left">
            <BookOpen size={16} className="nb-header-icon" />
            <h3>Research Notebook</h3>
            <span className="nb-header-meta">
              {notes.length} {notes.length === 1 ? 'note' : 'notes'}
              {' · '}
              {isDirty ? (
                <span className="nb-dirty-text">Unsaved changes</span>
              ) : (
                <span>{statusMsg || 'Synced locally'}</span>
              )}
            </span>
          </div>

          <div className="nb-header-actions">
            <div className="nb-segmented" role="tablist" aria-label="Editor view mode">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'edit'}
                className={viewMode === 'edit' ? 'active' : ''}
                onClick={() => setViewMode('edit')}
                title="Write only"
              >
                <PenLine size={13} />
                <span>Write</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'split'}
                className={viewMode === 'split' ? 'active' : ''}
                onClick={() => setViewMode('split')}
                title="Split editor and preview"
              >
                <Columns2 size={13} />
                <span>Split</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'preview'}
                className={viewMode === 'preview' ? 'active' : ''}
                onClick={() => setViewMode('preview')}
                title="Preview only"
              >
                <Eye size={13} />
                <span>Preview</span>
              </button>
            </div>

            <button
              type="button"
              className="btn"
              onClick={handleExportAllMd}
              disabled={filteredNotes.length === 0}
              title="Export all visible notes as a single Markdown file"
            >
              <FileDown size={13} />
              <span>Export All</span>
            </button>

            {onToggleDock && (
              <button
                type="button"
                className="btn"
                onClick={onToggleDock}
                title={isDocked ? 'Expand to Studio Modal' : 'Dock Side-by-Side with PDF'}
              >
                {isDocked ? <Maximize2 size={13} /> : <PanelRight size={13} />}
                <span>{isDocked ? 'Expand' : 'Side-by-Side'}</span>
              </button>
            )}

            <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close notebook">
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="nb-workspace">
          {/* Left Notes Explorer */}
          <aside className="nb-sidebar">
            <div className="nb-sidebar-top">
              <div className="nb-search-wrap">
                <Search size={13} className="nb-search-icon" />
                <input
                  className="nb-search-input"
                  placeholder="Filter by title, paper, or quote..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="nb-search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-icon"
                onClick={() => handleNew()}
                title="Create new note"
              >
                <Plus size={15} />
              </button>
            </div>

            <div className="nb-filter-row">
              <div className="nb-segmented nb-scope-tabs">
                <button
                  type="button"
                  className={scope === 'all' ? 'active' : ''}
                  onClick={() => setScope('all')}
                >
                  All
                </button>
                {(currentDocPath || currentDocTitle) && (
                  <button
                    type="button"
                    className={scope === 'current' ? 'active' : ''}
                    onClick={() => setScope('current')}
                  >
                    This Paper
                  </button>
                )}
                <button
                  type="button"
                  className={scope === 'pinned' ? 'active' : ''}
                  onClick={() => setScope('pinned')}
                >
                  Pinned
                </button>
              </div>

              <select
                className="nb-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortBy)}
                aria-label="Sort notes"
              >
                <option value="recent">Recent</option>
                <option value="paper">By Paper</option>
                <option value="page">By Page</option>
              </select>
            </div>

            {allTags.length > 0 && (
              <div className="nb-tag-filter-row">
                <select
                  className="nb-tag-select"
                  value={filterTag}
                  onChange={(e) => setFilterTag(e.target.value)}
                  aria-label="Filter by tag"
                >
                  <option value="">All tags ({allTags.length})</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="nb-list">
              {loading && <div className="sidebar-muted">Loading notes...</div>}

              {!loading && filteredNotes.length === 0 && (
                <div className="nb-empty-list">
                  <p>
                    {notes.length === 0
                      ? 'Your research notebook is empty. Capture insights, equations, and paper summaries here.'
                      : 'No notes match your current search or filter.'}
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => handleNew('summary')}>
                    <Plus size={13} />
                    <span>Start with Paper Summary</span>
                  </button>
                </div>
              )}

              {filteredNotes.map((n) => {
                const isSelected = selectedId === n.id;
                const catLabel = NOTE_CATEGORIES.find((c) => c.id === n.category)?.label;
                return (
                  <button
                    type="button"
                    key={n.id}
                    className={`nb-list-item ${isSelected ? 'active' : ''}`}
                    onClick={() => selectNote(n)}
                  >
                    <div className="nb-list-item-head">
                      <span className="nb-list-item-title">{n.title || 'Untitled Research Note'}</span>
                      {n.pinned && <Star size={11} className="nb-pin-indicator" fill="currentColor" />}
                    </div>
                    <div className="nb-list-item-meta">
                      <span className="nb-meta-truncate">{n.sourceDoc || 'General Note'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="nb-tabular">p.{n.page || 1}</span>
                      {(n.updatedAt || n.createdAt) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="nb-tabular">{formatRelativeTime(n.updatedAt || n.createdAt)}</span>
                        </>
                      )}
                    </div>
                    {(catLabel && n.category !== 'note') || (n.tags || []).length > 0 ? (
                      <div className="nb-list-item-sub">
                        {catLabel && n.category !== 'note' ? catLabel : ''}
                        {catLabel && n.category !== 'note' && (n.tags || []).length > 0 ? ' · ' : ''}
                        {(n.tags || []).slice(0, 3).map((t: string) => `#${t}`).join(' ')}
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Editor & Preview Workspace */}
          <section className="nb-main">
            {errorMsg && <div className="nb-error-banner">{errorMsg}</div>}

            <div className="nb-doc-header">
              <div className="nb-title-row">
                <input
                  className="nb-title-input"
                  placeholder="Untitled Research Note..."
                  value={draft.title}
                  onChange={(e) => updateDraft({ title: e.target.value })}
                />
                <button
                  type="button"
                  className={`btn btn-icon ${draft.pinned ? 'btn-active' : ''}`}
                  onClick={handleTogglePin}
                  title={draft.pinned ? 'Unpin note' : 'Pin note to top'}
                >
                  <Star size={14} fill={draft.pinned ? 'currentColor' : 'none'} />
                </button>
              </div>

              <div className="nb-meta-grid">
                <div className="nb-meta-field nb-meta-paper">
                  <label>Paper</label>
                  <input
                    value={draft.sourceDoc}
                    placeholder="Source paper title"
                    onChange={(e) => updateDraft({ sourceDoc: e.target.value })}
                  />
                </div>

                <div className="nb-meta-field nb-meta-page">
                  <label>Page</label>
                  <div className="nb-page-wrap">
                    <input
                      type="number"
                      min={1}
                      className="nb-tabular"
                      value={draft.page}
                      onChange={(e) => updateDraft({ page: Math.max(1, Number(e.target.value) || 1) })}
                    />
                    {canJump && (
                      <button
                        type="button"
                        className="nb-jump-btn"
                        onClick={() => {
                          onJumpToPage?.(Number(draft.page) || 1, draft.sourcePath || currentDocPath);
                          onClose();
                        }}
                        title={`Jump to page ${draft.page} in PDF`}
                      >
                        <ArrowUpRight size={12} />
                        <span>Go</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="nb-meta-field nb-meta-cat">
                  <label>Type</label>
                  <select
                    value={draft.category}
                    onChange={(e) => updateDraft({ category: e.target.value })}
                  >
                    {NOTE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="nb-meta-field nb-meta-tags">
                  <label>Tags</label>
                  <input
                    value={draft.tags}
                    placeholder="attention, ablation, theorem"
                    onChange={(e) => updateDraft({ tags: e.target.value })}
                  />
                </div>
              </div>

              {showExcerpt ? (
                <div className="nb-excerpt-box">
                  <div className="nb-excerpt-head">
                    <span>Quoted Excerpt</span>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        updateDraft({ excerpt: '' });
                        setShowExcerpt(false);
                      }}
                    >
                      Remove quote
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Paste or type a direct quote from the paper..."
                    value={draft.excerpt}
                    onChange={(e) => updateDraft({ excerpt: e.target.value })}
                  />
                </div>
              ) : (
                <div className="nb-excerpt-collapsed">
                  <button type="button" className="link-button" onClick={() => setShowExcerpt(true)}>
                    + Add quoted paper excerpt
                  </button>
                </div>
              )}
            </div>

            {/* Formatting & AI Toolbar */}
            <div className="nb-toolbar">
              <div className="nb-format-tools">
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('## ', '', 'Section Heading')}
                  title="Heading 2"
                >
                  <Heading2 size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('**', '**', 'bold')}
                  title="Bold"
                >
                  <Bold size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('*', '*', 'italic')}
                  title="Italic"
                >
                  <Italic size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('> ', '', 'Quote')}
                  title="Blockquote"
                >
                  <Quote size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('- ', '', 'List item')}
                  title="Bullet list"
                >
                  <List size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('- [ ] ', '', 'Follow-up task')}
                  title="Checklist"
                >
                  <ListChecks size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('`', '`', 'code')}
                  title="Inline code"
                >
                  <Code size={14} />
                </button>
                <button
                  type="button"
                  className="nb-tool-btn"
                  onClick={() => insertFormatting('$$\n', '\n$$', 'E = mc^2')}
                  title="Display LaTeX block"
                >
                  <Sigma size={14} />
                </button>

                <div className="nb-template-wrap">
                  <button
                    type="button"
                    className="btn nb-compact-btn"
                    onClick={() => setShowTemplateMenu((v) => !v)}
                  >
                    <span>Templates</span>
                  </button>
                  {showTemplateMenu && (
                    <div className="nb-template-menu">
                      {Object.entries(TEMPLATES).map(([key, tpl]) => (
                        <button key={key} type="button" onClick={() => handleApplyTemplate(key)}>
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                className="btn nb-compact-btn"
                onClick={handleAiSynthesize}
                disabled={isPolishing}
                title="Use your configured AI provider to structure or synthesize this note"
              >
                <Sparkles size={13} color="#6ea8fe" />
                <span>{isPolishing ? 'Synthesizing...' : 'AI Synthesize'}</span>
              </button>
            </div>

            {/* Canvas: Edit / Split / Preview */}
            <div className={`nb-canvas mode-${viewMode}`}>
              {viewMode !== 'preview' && (
                <div className="nb-editor-pane">
                  <textarea
                    ref={editorRef}
                    className="nb-markdown-editor"
                    placeholder="Write your research synthesis in Markdown with LaTeX ($x^2$ or $$...$$)..."
                    value={draft.explanation}
                    onChange={(e) => updateDraft({ explanation: e.target.value })}
                  />
                </div>
              )}

              {viewMode !== 'edit' && (
                <div className="nb-preview-pane">
                  {draft.excerpt && (
                    <blockquote className="nb-preview-quote">{draft.excerpt}</blockquote>
                  )}
                  {draft.explanation.trim() ? (
                    <div
                      className="msg-body"
                      dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(draft.explanation) }}
                    />
                  ) : (
                    <div className="sidebar-muted">
                      Rendered Markdown &amp; KaTeX preview will appear here as you write.
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <footer className="nb-footer">
              <div className="nb-footer-meta nb-tabular">
                <span>{wordCount} words</span>
                <span aria-hidden="true">·</span>
                <span>{Math.max(1, Math.ceil(wordCount / 200))} min read</span>
                <span aria-hidden="true">·</span>
                <span>Ctrl/Cmd+S to save</span>
              </div>

              <div className="nb-footer-actions">
                <button type="button" className="btn" onClick={handleCopyMd} title="Copy Markdown">
                  {copiedMd ? <Check size={13} color="#4ade80" /> : <Copy size={13} />}
                  <span>{copiedMd ? 'Copied' : 'Copy'}</span>
                </button>
                <button type="button" className="btn" onClick={handleExportSingleMd} title="Download .md">
                  <Download size={13} />
                  <span>.md</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={handleCreateFlashcard}
                  title="Turn this note into a spaced-repetition Study Card"
                >
                  <GraduationCap size={13} />
                  <span>Study Card</span>
                </button>
                <button
                  type="button"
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
                {draft.id && (
                  <button
                    type="button"
                    className="btn"
                    style={{ color: '#f87171' }}
                    onClick={() => handleDelete(draft.id!)}
                    title="Delete note"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
                <button type="button" className="btn btn-primary" onClick={() => handleSave()}>
                  Save Note
                </button>
              </div>
            </footer>
          </section>
        </div>
    </div>
  );

  if (isDocked) {
    return studioContent;
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      {studioContent}
    </div>
  );
}
