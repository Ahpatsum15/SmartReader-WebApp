import React, { useEffect, useState } from 'react';
import { Search, Sparkles, X, Table2, NotebookPen, Copy, Check } from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import { bridge } from '../utils/bridge';

interface KnowledgeBaseModalProps {
  onOpenPaperPage: (targetPath: string, page: number) => void;
  onSaveMatrixToNotebook?: (noteId: string) => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

export default function KnowledgeBaseModal({
  onOpenPaperPage,
  onSaveMatrixToNotebook,
  onToast,
  onClose
}: KnowledgeBaseModalProps) {
  const [tab, setTab] = useState<'search' | 'matrix'>('search');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [docs, setDocs] = useState<Array<{ sourcePath: string; title: string; count: number }>>([]);
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Literature Matrix state
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [matrixAxes, setMatrixAxes] = useState(
    'Research Question, Methodology / Model, Datasets & Baselines, Key Quantitative Results, Limitations & Gaps'
  );
  const [matrixMarkdown, setMatrixMarkdown] = useState('');
  const [copiedMatrix, setCopiedMatrix] = useState(false);

  const loadDocs = async () => {
    const list = await bridge.kbListDocs();
    const safeList = list || [];
    setDocs(safeList);
    if (safeList.length > 0) {
      setSelectedPaths(safeList.slice(0, 5).map((d) => d.sourcePath));
    }
  };

  useEffect(() => {
    loadDocs();
  }, []);

  const handleSearch = async () => {
    setLoading(true);
    setAnswer('');
    setError('');
    try {
      const hits = await bridge.kbSearch(query);
      setResults(hits || []);
    } finally {
      setLoading(false);
    }
  };

  const handleAskKB = async () => {
    if (!query.trim()) return;
    setLoading(true);
    setError('');
    try {
      const hits = await bridge.kbSearch(query);
      setResults(hits || []);
      const res = await bridge.askAI({
        prompt: query,
        retrievedPassages: hits.map((h) => ({
          page: h.page || 1,
          section: `${h.paper || 'Library'} · ${h.title || h.sourceType}`,
          text: h.text
        })),
        mode: 'connections',
        depth: 'balanced'
      });
      setAnswer(res.answer || '');
    } catch (err: any) {
      setError(err?.message || 'Knowledge base request failed');
    } finally {
      setLoading(false);
    }
  };

  const toggleDocSelection = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleGenerateMatrix = async () => {
    if (selectedPaths.length < 2) {
      setError('Select at least 2 indexed papers to generate a comparison matrix.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const passages = await bridge.kbGetPassagesForDocs(selectedPaths, 6);
      const selectedTitles = docs
        .filter((d) => selectedPaths.includes(d.sourcePath))
        .map((d) => d.title);

      const prompt = `Build a comprehensive, publication-grade Markdown **Literature Comparison Matrix** comparing the following ${selectedTitles.length} papers across these exact columns:
Paper Title | ${matrixAxes.split(',').map((s) => s.trim()).filter(Boolean).join(' | ')}

Papers included:
${selectedTitles.map((t, i) => `${i + 1}. ${t}`).join('\n')}

After the Markdown table, add a brief **Cross-Paper Synthesis** section highlighting major consensus points, methodological trade-offs, and open research gaps grounded strictly in the provided passages.`;

      const res = await bridge.askAI({
        prompt,
        retrievedPassages: passages.map((p) => ({
          page: p.page || 1,
          section: `${p.paper} · ${p.title}`,
          text: p.text
        })),
        mode: 'connections',
        depth: 'deep'
      });

      setMatrixMarkdown(res.answer || '');
    } catch (err: any) {
      setError(err?.message || 'Could not generate literature matrix. Check your AI Settings.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveMatrix = async () => {
    if (!matrixMarkdown.trim()) return;
    const selectedTitles = docs
      .filter((d) => selectedPaths.includes(d.sourcePath))
      .map((d) => d.title);
    const res = await bridge.upsertNote(
      {
        title: `Literature Matrix (${selectedTitles.length} papers)`,
        sourceDoc: selectedTitles.join(' · '),
        sourcePath: selectedPaths[0] || '',
        page: 1,
        category: 'literature',
        tags: ['literature-matrix', 'synthesis'],
        explanation: matrixMarkdown
      },
      true
    );
    onToast?.('Saved Literature Matrix to Research Notebook');
    if (res?.saved?.id && onSaveMatrixToNotebook) {
      onSaveMatrixToNotebook(res.saved.id);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="wide-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <h3>Personal Research Knowledge Base</h3>
            <div className="nb-segmented">
              <button
                type="button"
                className={tab === 'search' ? 'active' : ''}
                onClick={() => {
                  setTab('search');
                  setError('');
                }}
              >
                <Search size={12} />
                <span>Search &amp; Ask</span>
              </button>
              <button
                type="button"
                className={tab === 'matrix' ? 'active' : ''}
                onClick={() => {
                  setTab('matrix');
                  setError('');
                }}
              >
                <Table2 size={12} />
                <span>Literature Matrix</span>
              </button>
            </div>
          </div>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {tab === 'search' ? (
          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                placeholder="Search or synthesize across your indexed papers & notebook..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAskKB()}
              />
              <button className="btn" onClick={handleSearch} disabled={loading}>
                <Search size={13} />
                <span>Search</span>
              </button>
              <button className="btn btn-primary" onClick={handleAskKB} disabled={loading || !query.trim()}>
                <Sparkles size={13} />
                <span>Ask Library</span>
              </button>
            </div>

            {docs.length > 0 && (
              <div style={{ fontSize: 11.5, color: '#9aa4b8' }}>
                Indexed papers ({docs.length}): {docs.map((d) => d.title).join(' · ')}
              </div>
            )}

            {error && <div className="study-error">{error}</div>}

            {answer && (
              <div className="kb-answer-box">
                <div className="info-label">Cross-Document Synthesis</div>
                <div
                  className="msg-body"
                  dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(answer) }}
                />
              </div>
            )}

            <div className="zotero-items-list">
              {results.map((r, i) => (
                <div
                  key={r.id || i}
                  className="zotero-item-card"
                  style={{ cursor: r.sourcePath ? 'pointer' : 'default' }}
                  onClick={() => r.sourcePath && onOpenPaperPage(r.sourcePath, r.page || 1)}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600 }}>
                      <span className="msg-page-badge" style={{ marginRight: 6 }}>
                        {r.sourceType === 'note' ? 'NOTE' : 'PAPER'}
                      </span>
                      {r.paper} · {r.title} {r.page ? `(p.${r.page})` : ''}
                    </div>
                    <div style={{ fontSize: 12, color: '#9aa4b8', marginTop: 4 }}>{r.text.slice(0, 240)}…</div>
                  </div>
                </div>
              ))}
              {results.length === 0 && !answer && (
                <div className="sidebar-muted">
                  Open papers or save notes to build your searchable cross-document knowledge base.
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
            <div className="research-doc-picker">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="info-label">Select Papers to Compare ({selectedPaths.length} selected)</span>
                <button
                  type="button"
                  className="link-button"
                  style={{ fontSize: 12 }}
                  onClick={() =>
                    setSelectedPaths(
                      selectedPaths.length === docs.length ? [] : docs.map((d) => d.sourcePath)
                    )
                  }
                >
                  {selectedPaths.length === docs.length ? 'Clear all' : 'Select all'}
                </button>
              </div>
              {docs.length === 0 ? (
                <p>Open at least 2 PDFs first so they are indexed in your Knowledge Base.</p>
              ) : (
                <div>
                  {docs.map((d) => (
                    <label key={d.sourcePath}>
                      <input
                        type="checkbox"
                        checked={selectedPaths.includes(d.sourcePath)}
                        onChange={() => toggleDocSelection(d.sourcePath)}
                      />
                      <span style={{ fontSize: 12 }}>{d.title}</span>
                      <small className="nb-tabular">{d.count} chunks</small>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                className="search-input"
                value={matrixAxes}
                onChange={(e) => setMatrixAxes(e.target.value)}
                placeholder="Comparison columns (comma-separated)"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleGenerateMatrix}
                disabled={loading || selectedPaths.length < 2}
              >
                <Sparkles size={13} />
                <span>{loading ? 'Generating Matrix...' : 'Generate Literature Matrix'}</span>
              </button>
            </div>

            {error && <div className="study-error" style={{ margin: 0 }}>{error}</div>}

            {matrixMarkdown ? (
              <div className="kb-matrix-result">
                <div className="kb-matrix-actions">
                  <span className="info-label">AI Literature Comparison Matrix</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        await navigator.clipboard.writeText(matrixMarkdown).catch(() => {});
                        setCopiedMatrix(true);
                        setTimeout(() => setCopiedMatrix(false), 1800);
                      }}
                    >
                      {copiedMatrix ? <Check size={12} color="#4ade80" /> : <Copy size={12} />}
                      <span>{copiedMatrix ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button type="button" className="btn btn-primary" onClick={handleSaveMatrix}>
                      <NotebookPen size={12} />
                      <span>Save to Research Notebook</span>
                    </button>
                  </div>
                </div>
                <div
                  className="msg-body kb-matrix-body"
                  dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(matrixMarkdown) }}
                />
              </div>
            ) : (
              <div className="sidebar-muted" style={{ padding: '12px 4px' }}>
                Select two or more papers above and click <strong>Generate Literature Matrix</strong> to create a structured comparison table and save it directly into your Research Notebook.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
