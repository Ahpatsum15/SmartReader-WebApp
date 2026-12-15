import React, { useEffect, useState } from 'react';
import { FolderOpen, RefreshCw, FileUp, AlertCircle, X, Copy } from 'lucide-react';
import { getDefaultZoteroPlaceholder, isElectronEnv } from '../utils/platform';
import { buildBibtex } from '../utils/citations';

interface ZoteroModalProps {
  config: any;
  openedPaths: Set<string>;
  onSaveZoteroConfig: (cfg: any) => Promise<void>;
  onImportPdf: (item: any) => void;
  onClose: () => void;
}

export default function ZoteroModal({
  config,
  openedPaths,
  onSaveZoteroConfig,
  onImportPdf,
  onClose
}: ZoteroModalProps) {
  const [mode, setMode] = useState<'local' | 'web'>(isElectronEnv() ? 'local' : 'web');
  const [zoteroDir, setZoteroDir] = useState(config?.zotero?.dir || '');
  const [userId, setUserId] = useState(config?.zotero?.userId || '');
  const [apiKey, setApiKey] = useState(config?.zotero?.apiKey || '');
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const el = (window as any).smartReader;
    if (isElectronEnv() && !zoteroDir && el?.detectZoteroLocal) {
      el.detectZoteroLocal().then((res: any) => {
        if (res?.dir) setZoteroDir(res.dir);
      });
    }
  }, []);

  const handleSync = async () => {
    setLoading(true);
    setStatus('');
    await onSaveZoteroConfig({ dir: zoteroDir, userId });
    try {
      const el = (window as any).smartReader;
      if (mode === 'local' && el?.listZoteroLocal) {
        const res = await el.listZoteroLocal(zoteroDir);
        setItems(res.items || []);
        setStatus(`Synced ${res.items?.length || 0} references from local Zotero.`);
      } else if (el?.fetchZoteroWeb) {
        const res = await el.fetchZoteroWeb({ userId, apiKey });
        setItems(res.items || []);
        setStatus(`Synced ${res.items?.length || 0} references from Zotero Web API.`);
      } else {
        const resp = await fetch('/api/zotero/web', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, apiKey })
        });
        const res = await resp.json();
        if (!resp.ok) throw new Error(res.error || 'Zotero Web API error');
        setItems(res.items || []);
        setStatus(`Synced ${res.items?.length || 0} references from Zotero Web API.`);
      }
    } catch (err: any) {
      setStatus(`Sync error: ${err?.message || 'Unknown error'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleBrowseDir = async () => {
    const el = (window as any).smartReader;
    if (!el?.selectZoteroDir) return;
    const res = await el.selectZoteroDir();
    if (res?.dir) setZoteroDir(res.dir);
  };

  const filteredItems = items.filter((it) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (it.title || '').toLowerCase().includes(q) ||
      (it.authors || '').toLowerCase().includes(q) ||
      (it.tags || []).some((t: string) => t.toLowerCase().includes(q))
    );
  });

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="wide-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <h3>Zotero Library Integration</h3>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {isElectronEnv() && (
              <button
                className={`chip-btn ${mode === 'local' ? 'chip-active' : ''}`}
                onClick={() => setMode('local')}
              >
                Local Zotero SQLite (Read-Only)
              </button>
            )}
            <button
              className={`chip-btn ${mode === 'web' ? 'chip-active' : ''}`}
              onClick={() => setMode('web')}
            >
              Zotero Web API
            </button>
            {status && <span style={{ fontSize: 12, color: '#9aa4b8', marginLeft: 'auto' }}>{status}</span>}
          </div>

          {mode === 'local' && isElectronEnv() ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                value={zoteroDir}
                onChange={(e) => setZoteroDir(e.target.value)}
                placeholder={getDefaultZoteroPlaceholder()}
              />
              <button className="btn" onClick={handleBrowseDir}>
                <FolderOpen size={14} />
                <span>Browse</span>
              </button>
              <button className="btn btn-primary" onClick={handleSync} disabled={loading}>
                <RefreshCw size={14} />
                <span>{loading ? 'Syncing...' : 'Sync'}</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="Zotero User ID"
              />
              <input
                className="search-input"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Zotero API Key"
              />
              <button className="btn btn-primary" onClick={handleSync} disabled={loading}>
                <RefreshCw size={14} />
                <span>{loading ? 'Syncing...' : 'Sync Web API'}</span>
              </button>
            </div>
          )}

          <input
            className="search-input"
            placeholder="Filter by title, author, or tag..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="zotero-items-list">
            {filteredItems.map((it) => (
              <div key={it.key} className="zotero-item-card">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{it.title}</div>
                  <div style={{ fontSize: 11.5, color: '#9aa4b8' }}>
                    {it.authors || 'Unknown authors'} {it.year ? `(${it.year})` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      const bib = buildBibtex({
                        title: it.title,
                        authors: it.authors,
                        year: it.year,
                        doi: it.doi
                      });
                      await navigator.clipboard.writeText(bib).catch(() => {});
                      setStatus(`Copied BibTeX for "${(it.title || 'paper').slice(0, 28)}"`);
                    }}
                    title="Copy BibTeX citation"
                  >
                    <Copy size={12} />
                    <span>BibTeX</span>
                  </button>
                  {it.pdfPath ? (
                    <button
                      className="btn btn-primary"
                      onClick={() => onImportPdf(it)}
                      disabled={openedPaths.has(it.pdfPath)}
                    >
                      <FileUp size={13} />
                      <span>{openedPaths.has(it.pdfPath) ? 'Opened' : 'Open PDF'}</span>
                    </button>
                  ) : (
                    <span style={{ fontSize: 11, color: '#6c768a', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <AlertCircle size={12} /> Metadata only
                    </span>
                  )}
                </div>
              </div>
            ))}
            {filteredItems.length === 0 && (
              <div className="sidebar-muted">Sync your Zotero library to browse references.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
