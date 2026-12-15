import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Folder,
  FolderInput,
  RefreshCw,
  FileUp,
  AlertCircle,
  X,
  Copy,
  Check,
  Library,
  Upload,
  BookOpen
} from 'lucide-react';
import { getDefaultZoteroPlaceholder, isElectronEnv } from '../utils/platform';
import { buildApa, buildBibtex } from '../utils/citations';
import {
  ZoteroCollection,
  ZoteroLibraryItem,
  buildCollectionTree,
  getItemCollectionTokens,
  itemHasPdf,
  matchExportedFolderFiles,
  parseBibtexEntries,
  parseCslJsonEntries
} from '../utils/zoteroMetadata';

interface ZoteroModalProps {
  config: any;
  openedPaths: Set<string>;
  onSaveZoteroConfig: (cfg: any) => Promise<void>;
  onImportPdf: (
    item: ZoteroLibraryItem,
    webCredentials?: { userId: string; apiKey: string }
  ) => Promise<void> | void;
  onImportFolder: (
    items: ZoteroLibraryItem[],
    collectionName: string,
    webCredentials?: { userId: string; apiKey: string },
    onProgress?: (done: number, total: number, currentTitle: string) => void
  ) => Promise<void> | void;
  onClose: () => void;
}

type ZoteroSourceMode = 'local' | 'web' | 'export';

export default function ZoteroModal({
  config,
  openedPaths,
  onSaveZoteroConfig,
  onImportPdf,
  onImportFolder,
  onClose
}: ZoteroModalProps) {
  const [mode, setMode] = useState<ZoteroSourceMode>(isElectronEnv() ? 'local' : 'export');
  const [zoteroDir, setZoteroDir] = useState(config?.zotero?.dir || '');
  const [userId, setUserId] = useState(config?.zotero?.userId || '');
  const [apiKey, setApiKey] = useState(config?.zotero?.apiKey || '');
  const [items, setItems] = useState<ZoteroLibraryItem[]>([]);
  const [collections, setCollections] = useState<ZoteroCollection[]>([]);
  const [selectedFolderKey, setSelectedFolderKey] = useState<string>('__all__');
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number; title: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<string>('');
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = (window as any).smartReader;
    if (isElectronEnv() && !zoteroDir && el?.detectZoteroLocal) {
      el.detectZoteroLocal().then((res: any) => {
        if (res?.dir) setZoteroDir(res.dir);
      });
    }
  }, []);

  const collectionTree = useMemo(
    () => buildCollectionTree(collections, items),
    [collections, items]
  );

  const selectedNode = useMemo(() => {
    if (selectedFolderKey === '__all__') return null;
    return (
      collectionTree.find(
        (n) => String(n.collection.id ?? n.collection.key) === selectedFolderKey || n.collection.key === selectedFolderKey
      ) || null
    );
  }, [collectionTree, selectedFolderKey]);

  const getItemsForFolder = (folderKey: string, recursive: boolean): ZoteroLibraryItem[] => {
    if (folderKey === '__all__') return items;
    const node = collectionTree.find(
      (n) => String(n.collection.id ?? n.collection.key) === folderKey || n.collection.key === folderKey
    );
    if (!node) return items;

    const allowedTokens = recursive
      ? node.descendantIds
      : new Set<string>(
          [String(node.collection.id ?? node.collection.key), node.collection.key ? String(node.collection.key) : ''].filter(
            Boolean
          )
        );

    return items.filter((it) => {
      const tokens = getItemCollectionTokens(it);
      for (const t of allowedTokens) {
        if (tokens.has(t)) return true;
      }
      if (it.collections && it.collections.includes(node.collection.name)) return true;
      return false;
    });
  };

  const folderItems = useMemo(
    () => getItemsForFolder(selectedFolderKey, includeSubfolders),
    [items, collectionTree, selectedFolderKey, includeSubfolders]
  );

  const filteredItems = useMemo(() => {
    if (!search.trim()) return folderItems;
    const q = search.toLowerCase();
    return folderItems.filter(
      (it) =>
        (it.title || '').toLowerCase().includes(q) ||
        (it.authors || '').toLowerCase().includes(q) ||
        (it.publication || '').toLowerCase().includes(q) ||
        (it.doi || '').toLowerCase().includes(q) ||
        (it.citeKey || '').toLowerCase().includes(q) ||
        (it.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [folderItems, search]);

  const folderImportableItems = useMemo(
    () => folderItems.filter((it) => itemHasPdf(it)),
    [folderItems]
  );

  const totalPdfCount = useMemo(
    () => items.filter((it) => itemHasPdf(it)).length,
    [items]
  );

  const isItemOpened = (item: ZoteroLibraryItem): boolean => {
    if (item.pdfPath && openedPaths.has(item.pdfPath)) return true;
    const prefix = `web://zotero-${item.key}::`;
    for (const p of openedPaths) {
      if (p.startsWith(prefix)) return true;
    }
    return false;
  };

  const webCredentials = mode === 'web' ? { userId, apiKey } : undefined;

  const handleSync = async () => {
    setLoading(true);
    setStatus('');
    await onSaveZoteroConfig({ dir: zoteroDir, userId });
    try {
      const el = (window as any).smartReader;
      let res: any;
      if (mode === 'local' && el?.listZoteroLocal) {
        res = await el.listZoteroLocal(zoteroDir);
      } else if (el?.fetchZoteroWeb) {
        res = await el.fetchZoteroWeb({ userId, apiKey });
      } else {
        const resp = await fetch('/api/zotero/web', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, apiKey })
        });
        res = await resp.json();
        if (!resp.ok) throw new Error(res.error || 'Zotero Web API error');
      }

      const syncedItems: ZoteroLibraryItem[] = (res?.items || []).map((it: any) => ({
        ...it,
        source: mode === 'local' ? 'zotero-local' : 'zotero-web'
      }));
      const syncedCols: ZoteroCollection[] = res?.collections || [];
      setItems(syncedItems);
      setCollections(syncedCols);
      setSelectedFolderKey('__all__');
      const pdfs = syncedItems.filter((it) => itemHasPdf(it)).length;
      setStatus(
        `Synced ${syncedItems.length} references (${pdfs} with PDFs) across ${syncedCols.length} folder${
          syncedCols.length === 1 ? '' : 's'
        }.`
      );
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

  const handleExportFolderSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setLoading(true);
    setStatus('');
    try {
      const files = Array.from(fileList);
      const firstRel = String((files[0] as any).webkitRelativePath || '');
      const rootFolderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Zotero Export';

      const bibFiles = files.filter((f) => /\.(bib|bibtex)$/i.test(f.name));
      const jsonFiles = files.filter((f) => /\.json$/i.test(f.name));

      const parsedEntries = [];
      for (const bf of bibFiles) {
        const txt = await bf.text();
        parsedEntries.push(...parseBibtexEntries(txt));
      }
      if (parsedEntries.length === 0) {
        for (const jf of jsonFiles) {
          const txt = await jf.text();
          parsedEntries.push(...parseCslJsonEntries(txt));
        }
      }

      const matched = matchExportedFolderFiles(files, parsedEntries, rootFolderName);
      const rootColKey = `export-${rootFolderName}`;
      const colEntry: ZoteroCollection = {
        id: rootColKey,
        key: rootColKey,
        name: rootFolderName,
        parentId: null,
        parentKey: null
      };

      const taggedItems = matched.map((it) => ({
        ...it,
        collectionIds: [rootColKey],
        collectionKeys: [rootColKey],
        collections: it.collections?.length ? it.collections : [rootFolderName],
        source: 'zotero-export' as const
      }));

      const matchedWithPdf = taggedItems.filter((it) => itemHasPdf(it)).length;
      setCollections([colEntry]);
      setItems(taggedItems);
      setSelectedFolderKey(rootColKey);
      const metaLabel =
        bibFiles.length > 0
          ? `${bibFiles.length} BibTeX file${bibFiles.length > 1 ? 's' : ''}`
          : jsonFiles.length > 0
          ? `${jsonFiles.length} CSL JSON file${jsonFiles.length > 1 ? 's' : ''}`
          : 'no BibTeX/JSON metadata file (filenames used)';
      setExportSummary(`${rootFolderName} · ${metaLabel}`);
      setStatus(
        `Loaded "${rootFolderName}": ${taggedItems.length} item${taggedItems.length === 1 ? '' : 's'} (${matchedWithPdf} PDFs matched with Zotero metadata).`
      );
    } catch (err: any) {
      setStatus(`Failed to read Zotero export folder: ${err?.message || 'Unknown error'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleImportSingle = async (item: ZoteroLibraryItem) => {
    if (importing) return;
    setImporting(true);
    setImportProgress({ done: 0, total: 1, title: item.title });
    try {
      await onImportPdf(item, webCredentials);
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleImportWholeFolder = async (targetItems: ZoteroLibraryItem[], folderName: string) => {
    if (importing) return;
    const importable = targetItems.filter((it) => itemHasPdf(it));
    if (importable.length === 0) {
      setStatus(`No PDF attachments found in "${folderName}".`);
      return;
    }
    setImporting(true);
    setImportProgress({ done: 0, total: importable.length, title: importable[0].title });
    try {
      await onImportFolder(importable, folderName, webCredentials, (done, total, currentTitle) => {
        setImportProgress({ done, total, title: currentTitle });
      });
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleCopyCitation = async (item: ZoteroLibraryItem, format: 'bibtex' | 'apa') => {
    const input = {
      title: item.title,
      authors: item.authors,
      year: item.year,
      date: item.date,
      doi: item.doi,
      publication: item.publication,
      volume: item.volume,
      issue: item.issue,
      pages: item.pages,
      publisher: item.publisher,
      place: item.place,
      url: item.url,
      isbn: item.isbn,
      issn: item.issn,
      itemType: item.itemType,
      citeKey: item.citeKey,
      rawBibtex: item.rawBibtex
    };
    const text = format === 'bibtex' ? buildBibtex(input) : buildApa(input);
    await navigator.clipboard.writeText(text).catch(() => {});
    const token = `${item.key}-${format}`;
    setCopiedId(token);
    setStatus(`Copied ${format.toUpperCase()} citation from Zotero for "${(item.title || 'paper').slice(0, 32)}"`);
    setTimeout(() => setCopiedId((prev) => (prev === token ? null : prev)), 1800);
  };

  const activeFolderLabel = selectedNode ? selectedNode.collection.name : 'All Zotero Items';
  const hasSubfolders = selectedNode
    ? collectionTree.some(
        (n) =>
          n.depth > selectedNode.depth &&
          selectedNode.descendantIds.has(String(n.collection.id ?? n.collection.key))
      )
    : false;

  return (
    <div className="modal-backdrop" onMouseDown={importing ? undefined : onClose}>
      <div className="wide-modal zotero-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Library size={16} />
            <h3>Zotero Library & Folder Importer</h3>
          </div>
          <button className="btn btn-icon" onClick={onClose} disabled={importing} title="Close">
            <X size={15} />
          </button>
        </div>

        <div className="zotero-modal-body">
          {/* Source Switcher */}
          <div className="zotero-source-row">
            {isElectronEnv() && (
              <button
                type="button"
                className={`chip-btn ${mode === 'local' ? 'chip-active' : ''}`}
                onClick={() => setMode('local')}
                disabled={importing}
              >
                Local Zotero SQLite
              </button>
            )}
            <button
              type="button"
              className={`chip-btn ${mode === 'export' ? 'chip-active' : ''}`}
              onClick={() => setMode('export')}
              disabled={importing}
            >
              Zotero Export Folder
            </button>
            <button
              type="button"
              className={`chip-btn ${mode === 'web' ? 'chip-active' : ''}`}
              onClick={() => setMode('web')}
              disabled={importing}
            >
              Zotero Web API
            </button>
            {status && <span className="zotero-status-text">{status}</span>}
          </div>

          {/* Connection / Folder Picker Controls */}
          {mode === 'local' && isElectronEnv() ? (
            <div className="zotero-controls-row">
              <input
                className="search-input"
                value={zoteroDir}
                onChange={(e) => setZoteroDir(e.target.value)}
                placeholder={getDefaultZoteroPlaceholder()}
                disabled={importing}
              />
              <button type="button" className="btn" onClick={handleBrowseDir} disabled={importing}>
                <FolderOpen size={14} />
                <span>Browse</span>
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSync} disabled={loading || importing}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} />
                <span>{loading ? 'Syncing...' : 'Sync Library'}</span>
              </button>
            </div>
          ) : mode === 'export' ? (
            <div className="zotero-export-bar">
              <input
                ref={folderInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                {...({ webkitdirectory: '', directory: '' } as any)}
                onChange={(e) => {
                  handleExportFolderSelected(e.target.files);
                  e.target.value = '';
                }}
              />
              <div className="zotero-export-hint">
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                  Import any Zotero folder with full titles, authors, venues &amp; citations
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  In Zotero, right-click a collection → <strong>Export Collection</strong> (BibTeX or CSL JSON) with{' '}
                  <strong>Export Files</strong> checked, then select that folder.
                  {exportSummary ? ` Loaded: ${exportSummary}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => folderInputRef.current?.click()}
                disabled={loading || importing}
              >
                <Upload size={14} />
                <span>{loading ? 'Reading folder...' : 'Choose Zotero Export Folder'}</span>
              </button>
            </div>
          ) : (
            <div className="zotero-controls-row">
              <input
                className="search-input"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="Zotero User ID (numeric)"
                disabled={importing}
              />
              <input
                className="search-input"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Zotero API Key"
                disabled={importing}
              />
              <button type="button" className="btn btn-primary" onClick={handleSync} disabled={loading || importing}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} />
                <span>{loading ? 'Syncing...' : 'Sync Web API'}</span>
              </button>
            </div>
          )}

          {/* Import Progress Banner */}
          {importing && importProgress && (
            <div className="zotero-progress-banner">
              <RefreshCw size={13} className="spin" />
              <span>
                Importing {Math.min(importProgress.done + 1, importProgress.total)} of {importProgress.total}:{' '}
                <strong>{importProgress.title}</strong>
              </span>
            </div>
          )}

          {/* Two-Pane Browser: Collections Tree + Papers List */}
          <div className="zotero-layout">
            {/* Left Pane: Folders / Collections */}
            <aside className="zotero-folders-pane">
              <div className="zotero-pane-label">Zotero Folders</div>
              <div className="zotero-folders-list">
                <div
                  className={`zotero-folder-item ${selectedFolderKey === '__all__' ? 'active' : ''}`}
                  onClick={() => setSelectedFolderKey('__all__')}
                >
                  <div className="zotero-folder-name">
                    <Library size={13} />
                    <span>All Items</span>
                  </div>
                  <span className="zotero-folder-count" title={`${totalPdfCount} PDFs / ${items.length} total`}>
                    {totalPdfCount}
                  </span>
                </div>

                {collectionTree.map((node) => {
                  const colId = String(node.collection.id ?? node.collection.key);
                  const isActive = selectedFolderKey === colId || selectedFolderKey === node.collection.key;
                  return (
                    <div
                      key={colId}
                      className={`zotero-folder-item ${isActive ? 'active' : ''}`}
                      style={{ paddingLeft: 10 + node.depth * 14 }}
                      onClick={() => setSelectedFolderKey(colId)}
                    >
                      <div className="zotero-folder-name" title={node.collection.name}>
                        <Folder size={13} />
                        <span>{node.collection.name}</span>
                      </div>
                      <div className="zotero-folder-right">
                        <span
                          className="zotero-folder-count"
                          title={`${node.pdfCount} PDFs (${node.totalCount} references)`}
                        >
                          {node.pdfCount}
                        </span>
                        {node.pdfCount > 0 && (
                          <button
                            type="button"
                            className="zotero-folder-quick-import"
                            title={`Import all ${node.pdfCount} PDFs from "${node.collection.name}"`}
                            disabled={importing}
                            onClick={(e) => {
                              e.stopPropagation();
                              const folderList = getItemsForFolder(colId, true);
                              handleImportWholeFolder(folderList, node.collection.name);
                            }}
                          >
                            <FolderInput size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {collectionTree.length === 0 && (
                  <div className="zotero-folders-empty">
                    {mode === 'export'
                      ? 'Select an exported Zotero folder above to browse its references.'
                      : 'Sync your library to see your Zotero collections.'}
                  </div>
                )}
              </div>
            </aside>

            {/* Right Pane: Folder Action Bar + References List */}
            <section className="zotero-items-pane">
              <div className="zotero-folder-bar">
                <div className="zotero-folder-bar-title">
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{activeFolderLabel}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {folderItems.length} reference{folderItems.length === 1 ? '' : 's'} · {folderImportableItems.length}{' '}
                    with PDFs
                  </div>
                </div>
                <div className="zotero-folder-bar-actions">
                  {hasSubfolders && (
                    <label className="zotero-subfolder-toggle">
                      <input
                        type="checkbox"
                        checked={includeSubfolders}
                        onChange={(e) => setIncludeSubfolders(e.target.checked)}
                        disabled={importing}
                      />
                      <span>Include subfolders</span>
                    </label>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={importing || folderImportableItems.length === 0}
                    onClick={() => handleImportWholeFolder(folderItems, activeFolderLabel)}
                    title="Import all PDFs in this folder along with their exact Zotero title, authors, references, and citation data"
                  >
                    <FolderInput size={14} />
                    <span>
                      Import Entire Folder ({folderImportableItems.length}{' '}
                      {folderImportableItems.length === 1 ? 'PDF' : 'PDFs'})
                    </span>
                  </button>
                </div>
              </div>

              <input
                className="search-input"
                placeholder="Filter by title, author, journal/venue, DOI, cite key, or tag..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                disabled={importing}
              />

              <div className="zotero-items-list">
                {filteredItems.map((it) => {
                  const hasPdf = itemHasPdf(it);
                  const alreadyOpen = isItemOpened(it);
                  const venueSummary = [
                    it.publication,
                    it.volume ? `Vol. ${it.volume}${it.issue ? `(${it.issue})` : ''}` : '',
                    it.pages ? `pp. ${it.pages}` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <div key={it.key} className="zotero-item-card">
                      <div className="zotero-item-main">
                        <div className="zotero-item-title">{it.title}</div>
                        <div className="zotero-item-authors">
                          {it.authors || 'Unknown authors'}
                          {it.year ? ` (${it.year})` : ''}
                        </div>
                        {(venueSummary || it.doi || it.citeKey) && (
                          <div className="zotero-item-venue">
                            {venueSummary && (
                              <span className="zotero-venue-text">
                                <BookOpen size={11} />
                                {venueSummary}
                              </span>
                            )}
                            {it.doi && <span className="zotero-meta-code">DOI: {it.doi}</span>}
                            {it.citeKey && <span className="zotero-meta-code">@{it.citeKey}</span>}
                          </div>
                        )}
                        {it.tags && it.tags.length > 0 && (
                          <div className="zotero-item-tags">
                            {it.tags.slice(0, 4).map((tag) => (
                              <span key={tag} className="zotero-tag">
                                {tag}
                              </span>
                            ))}
                            {it.tags.length > 4 && (
                              <span className="zotero-tag">+{it.tags.length - 4}</span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="zotero-item-actions">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleCopyCitation(it, 'bibtex')}
                          title="Copy BibTeX from Zotero metadata"
                          disabled={importing}
                        >
                          {copiedId === `${it.key}-bibtex` ? <Check size={12} /> : <Copy size={12} />}
                          <span>BibTeX</span>
                        </button>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => handleCopyCitation(it, 'apa')}
                          title="Copy APA reference from Zotero metadata"
                          disabled={importing}
                        >
                          {copiedId === `${it.key}-apa` ? <Check size={12} /> : <Copy size={12} />}
                          <span>APA</span>
                        </button>
                        {hasPdf ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => handleImportSingle(it)}
                            disabled={importing || alreadyOpen}
                          >
                            <FileUp size={13} />
                            <span>{alreadyOpen ? 'Opened' : 'Open PDF'}</span>
                          </button>
                        ) : (
                          <span className="zotero-meta-only">
                            <AlertCircle size={12} /> Metadata only
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {filteredItems.length === 0 && (
                  <div className="sidebar-muted" style={{ padding: 16 }}>
                    {items.length === 0
                      ? mode === 'export'
                        ? 'Choose a Zotero Export Folder above to load all papers and their exact Zotero titles, references, and citations.'
                        : 'Click Sync to load your Zotero folders and references.'
                      : 'No references match your current folder or search filter.'}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
