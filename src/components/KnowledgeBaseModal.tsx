import React, { useEffect, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import { bridge } from '../utils/bridge';

interface KnowledgeBaseModalProps {
  onOpenPaperPage: (targetPath: string, page: number) => void;
  onClose: () => void;
}

export default function KnowledgeBaseModal({ onOpenPaperPage, onClose }: KnowledgeBaseModalProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadDocs = async () => {
    const list = await bridge.kbListDocs();
    setDocs(list || []);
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

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="wide-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <h3>Personal Research Knowledge Base</h3>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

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
              Indexed papers: {docs.map((d) => d.title).join(' · ')}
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
      </div>
    </div>
  );
}
