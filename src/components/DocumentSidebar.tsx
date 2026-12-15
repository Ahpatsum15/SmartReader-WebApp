import React, { useState } from 'react';
import {
  Files,
  FolderOpen,
  ListTree,
  FileText,
  Search,
  Highlighter,
  Trash2,
  AlertTriangle,
  ScanText,
  Brain,
  Pencil,
  Check,
  X,
  Sparkles,
  Copy,
  Download,
  NotebookPen,
  BookMarked,
  ExternalLink
} from 'lucide-react';
import MemoryPanel from './MemoryPanel';
import { buildApa, buildBibtex, buildRis, type CitationInput } from '../utils/citations';
import type { PdfAnalysisResult, SearchResultItem } from '../utils/pdfAnalyzer';

interface DocumentSidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  openDocs: any[];
  activeFilePath: string | null;
  onSelectDoc: (doc: any) => void;
  onRemoveDoc: (filePath: string) => void;
  onOpenFolderDialog: () => void;
  onOpenZotero?: () => void;
  analysis: PdfAnalysisResult | null;
  isAnalyzing: boolean;
  onUpdateTitle: (newTitle: string) => void;
  annotations: any[];
  onJumpToPage: (page: number) => void;
  onDeleteAnnotation: (id: string) => void;
  onUpdateAnnotationNote: (id: string, note: string) => void;
  onSendAnnotationToNotebook?: (ann: any) => void;
  onToast?: (msg: string) => void;
  searchResults: SearchResultItem[];
  isSearching: boolean;
  onRunSearch: (query: string) => void;
  onClearSearch: () => void;
  onRunPageOcr: (page: number) => void;
  currentPage: number;
  ocrLoading: boolean;
  memory: any;
  totalPages: number;
  onToggleMemory: (enabled: boolean) => void;
  onUpdateMemory: (patch: any) => void;
  onClearMemory: () => void;
  onVerifyPaperAI: () => void;
  isVerifyingPaper?: boolean;
}

export default function DocumentSidebar({
  activeTab,
  onTabChange,
  openDocs = [],
  activeFilePath,
  onSelectDoc,
  onRemoveDoc,
  onOpenFolderDialog,
  onOpenZotero,
  analysis,
  isAnalyzing,
  onUpdateTitle,
  annotations,
  onJumpToPage,
  onDeleteAnnotation,
  onUpdateAnnotationNote,
  onSendAnnotationToNotebook,
  onToast,
  searchResults,
  isSearching,
  onRunSearch,
  onClearSearch,
  onRunPageOcr,
  currentPage,
  ocrLoading,
  memory,
  totalPages,
  onToggleMemory,
  onUpdateMemory,
  onClearMemory,
  onVerifyPaperAI,
  isVerifyingPaper = false
}: DocumentSidebarProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNoteText, setEditNoteText] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onRunSearch(query);
  };

  const rawSections = analysis?.sections || [];
  const sections = rawSections.filter((s) => s.title && s.title.trim().length >= 2);
  let activeSectionIdx = -1;
  let bestActivePage = -1;
  sections.forEach((sec, idx) => {
    if (sec.page <= currentPage && sec.page >= bestActivePage) {
      bestActivePage = sec.page;
      activeSectionIdx = idx;
    }
  });

  const tocSourceLabel =
    sections.length === 0
      ? ''
      : sections[0]?.source === 'outline'
      ? 'PDF Bookmarks'
      : 'Heading Structure';

  const meta: any = analysis?.metadata || {};
  const references = analysis?.references || [];

  return (
    <aside className="left-sidebar">
      <div className="sidebar-tabs" style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}>
        <button
          className={`sidebar-tab ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => onTabChange('files')}
          title="Open Documents & Folders"
        >
          <Files size={13} />
          <span>Files</span>
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'toc' ? 'active' : ''}`}
          onClick={() => onTabChange('toc')}
          title="Table of Contents"
        >
          <ListTree size={13} />
          <span>TOC</span>
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'info' ? 'active' : ''}`}
          onClick={() => onTabChange('info')}
          title="Paper Metadata & Title"
        >
          <FileText size={13} />
          <span>Paper</span>
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'search' ? 'active' : ''}`}
          onClick={() => onTabChange('search')}
          title="Search PDF"
        >
          <Search size={13} />
          <span>Search</span>
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'annotations' ? 'active' : ''}`}
          onClick={() => onTabChange('annotations')}
          title="Highlights & Notes"
        >
          <Highlighter size={13} />
          <span>Notes</span>
        </button>
        <button
          className={`sidebar-tab ${activeTab === 'memory' ? 'active' : ''}`}
          onClick={() => onTabChange('memory')}
          title="Paper Reading Memory"
        >
          <Brain size={13} />
          <span>Memory</span>
        </button>
      </div>

      <div className="sidebar-body">
        {activeTab === 'files' && (
          <div className="sidebar-section">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button
                className="btn btn-primary"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={onOpenFolderDialog}
              >
                <FolderOpen size={14} />
                <span>Open PDF Folder</span>
              </button>
              {onOpenZotero && (
                <button
                  className="btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={onOpenZotero}
                >
                  <BookMarked size={14} />
                  <span>Import Zotero Folder</span>
                </button>
              )}
            </div>

            {openDocs.length === 0 ? (
              <div className="sidebar-muted">
                No documents open yet. Open multiple PDFs, a local folder, or import an entire Zotero collection to switch between papers here.
              </div>
            ) : (
              openDocs.map((doc) => {
                const isActive = doc.filePath === activeFilePath;
                const zCol = doc.zoteroCollection || doc.zoteroMetadata?.collections?.[0];
                const zAuthors = doc.zoteroMetadata?.authors;
                const zYear = doc.zoteroMetadata?.year;
                return (
                  <div
                    key={doc.filePath}
                    className={`doc-list-item ${isActive ? 'active' : ''}`}
                    onClick={() => onSelectDoc(doc)}
                    title={doc.title || doc.filePath}
                  >
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span className="doc-list-name">{doc.title || doc.fileName}</span>
                      {(zCol || zAuthors || zYear) && (
                        <span style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {zCol ? `Zotero: ${zCol}` : ''}
                          {zCol && (zAuthors || zYear) ? ' · ' : ''}
                          {zAuthors ? zAuthors.split(',')[0] : ''}
                          {zYear ? ` (${zYear})` : ''}
                        </span>
                      )}
                    </div>
                    <button
                      className="btn btn-icon"
                      style={{ width: 20, height: 20, flexShrink: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveDoc(doc.filePath);
                      }}
                      title="Close document"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'toc' && (
          <div className="sidebar-section">
            {isAnalyzing && <div className="sidebar-muted">Extracting table of contents...</div>}
            {!isAnalyzing && sections.length > 0 && (
              <div className="toc-header-row">
                <span>{sections.length} sections</span>
                <span>{tocSourceLabel}</span>
              </div>
            )}
            {!isAnalyzing && sections.length === 0 && (
              <div className="sidebar-muted">No table of contents or section headings found in this PDF.</div>
            )}
            {sections.map((sec, i) => (
              <button
                key={`${sec.title}-${sec.page}-${i}`}
                className={`toc-item level-${Math.min(3, sec.level || 1)} ${i === activeSectionIdx ? 'active' : ''}`}
                onClick={() => onJumpToPage(sec.page)}
                title={`${sec.title} (Page ${sec.page})`}
              >
                <span className="toc-title">{sec.title}</span>
                <span className="toc-page">p.{sec.page}</span>
              </button>
            ))}
          </div>
        )}

        {activeTab === 'info' && (() => {
          const citationInput: CitationInput = {
            title: meta.title,
            authors: meta.authors,
            year: meta.year || meta.verification?.year || meta.date || meta.creationDate,
            doi: meta.doi || meta.verification?.doi,
            publication: meta.publication,
            volume: meta.volume,
            issue: meta.issue,
            pages: meta.pages,
            publisher: meta.publisher,
            place: meta.place,
            url: meta.url,
            isbn: meta.isbn,
            issn: meta.issn,
            itemType: meta.itemType,
            citeKey: meta.citeKey,
            rawBibtex: meta.rawBibtex
          };
          const formattedReference = meta.title ? buildApa(citationInput) : '';
          const pubDetailParts = [
            meta.publication,
            meta.volume ? `Vol. ${meta.volume}${meta.issue ? `(${meta.issue})` : ''}` : meta.issue ? `No. ${meta.issue}` : '',
            meta.pages ? `pp. ${meta.pages}` : ''
          ].filter(Boolean);
          const safeHref = (u?: string) => {
            if (!u) return '';
            const trimmed = u.trim();
            return /^https?:\/\//i.test(trimmed) ? trimmed : '';
          };
          const doiHref = meta.doi
            ? `https://doi.org/${String(meta.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')}`
            : '';

          return (
            <div className="sidebar-section info-panel">
              {isAnalyzing && <div className="sidebar-muted">Extracting structure &amp; metadata...</div>}

              {meta.fromZotero && (
                <div className="metadata-verification">
                  <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <BookMarked size={13} />
                    <span>Imported from Zotero</span>
                  </b>
                  <small>
                    Title, authors, citation, and bibliographic details are locked directly from your Zotero library.
                  </small>
                </div>
              )}

              {activeFilePath && !meta.fromZotero && (
                <button
                  className="btn btn-primary"
                  style={{ width: '100%', marginBottom: 12, justifyContent: 'center' }}
                  onClick={onVerifyPaperAI}
                  disabled={isVerifyingPaper}
                >
                  <Sparkles size={14} />
                  <span>{isVerifyingPaper ? 'Verifying with AI...' : 'Verify Title, Authors & References with AI'}</span>
                </button>
              )}

              {analysis?.isScanned && (
                <div className="scanned-banner">
                  <div className="scanned-title">
                    <AlertTriangle size={14} />
                    <span>Scanned PDF Detected</span>
                  </div>
                  <p>
                    This document appears to be image-based.{' '}
                    {analysis.ocrAvailable
                      ? 'You can run OCR on the current page to extract text.'
                      : 'Use Area Snip (S or Shift+Drag) to analyze scanned pages directly with multimodal AI.'}
                  </p>
                  {analysis.ocrAvailable && (
                    <button
                      className="btn btn-primary"
                      style={{ width: '100%', justifyContent: 'center' }}
                      disabled={ocrLoading}
                      onClick={() => onRunPageOcr(currentPage)}
                    >
                      <ScanText size={14} />
                      <span>{ocrLoading ? 'Running OCR...' : `OCR Page ${currentPage}`}</span>
                    </button>
                  )}
                </div>
              )}

              {meta.title && (
                <div className="info-block">
                  <div className="info-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>
                      Title{' '}
                      <span className="metadata-confidence">
                        {meta.titleConfidence || 'extracted'} · {meta.titleSource || 'auto'}
                      </span>
                    </span>
                    {!editingTitle && (
                      <button
                        className="btn btn-icon"
                        style={{ width: 20, height: 20 }}
                        onClick={() => {
                          setTitleDraft(meta.title);
                          setEditingTitle(true);
                        }}
                        title="Edit title"
                      >
                        <Pencil size={11} />
                      </button>
                    )}
                  </div>
                  {editingTitle ? (
                    <div className="title-edit-row">
                      <input
                        className="search-input"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && titleDraft.trim()) {
                            onUpdateTitle(titleDraft.trim());
                            setEditingTitle(false);
                          } else if (e.key === 'Escape') {
                            setEditingTitle(false);
                          }
                        }}
                        autoFocus
                      />
                      <button
                        className="btn btn-icon btn-primary"
                        style={{ width: 26, height: 26 }}
                        onClick={() => {
                          if (titleDraft.trim()) onUpdateTitle(titleDraft.trim());
                          setEditingTitle(false);
                        }}
                      >
                        <Check size={12} />
                      </button>
                      <button
                        className="btn btn-icon"
                        style={{ width: 26, height: 26 }}
                        onClick={() => setEditingTitle(false)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <div className="info-value strong">{meta.title}</div>
                  )}
                </div>
              )}

              {meta.verification && !meta.fromZotero && (
                <div className="metadata-verification">
                  <b>Crossref DOI match</b>
                  <div>{meta.verification.title}</div>
                  <small>
                    {meta.verification.doi}
                    {meta.verification.year ? ` · ${meta.verification.year}` : ''}
                  </small>
                </div>
              )}

              {meta.authors && (
                <div className="info-block">
                  <div className="info-label">Authors</div>
                  <div className="info-value">{meta.authors}</div>
                </div>
              )}

              {(pubDetailParts.length > 0 || meta.year || meta.date || meta.publisher || meta.itemType) && (
                <div className="info-block">
                  <div className="info-label">Publication Details</div>
                  <div className="info-value" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {pubDetailParts.length > 0 && <div>{pubDetailParts.join(' · ')}</div>}
                    <div className="info-meta-grid">
                      {(meta.date || meta.year) && <span>Date: {meta.date || meta.year}</span>}
                      {meta.publisher && <span>Publisher: {meta.publisher}</span>}
                      {meta.itemType && <span>Type: {meta.itemType}</span>}
                      {meta.citeKey && <span>Key: {meta.citeKey}</span>}
                      {meta.isbn && <span>ISBN: {meta.isbn}</span>}
                      {meta.issn && <span>ISSN: {meta.issn}</span>}
                    </div>
                  </div>
                </div>
              )}

              {(doiHref || safeHref(meta.url)) && (
                <div className="info-block">
                  <div className="info-label">Identifiers &amp; Links</div>
                  <div className="info-value" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {doiHref && (
                      <a
                        href={doiHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4, wordBreak: 'break-all' }}
                      >
                        <span>DOI: {meta.doi}</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                    {safeHref(meta.url) && (
                      <a
                        href={safeHref(meta.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4, wordBreak: 'break-all' }}
                      >
                        <span>{meta.url}</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {meta.title && (
                <div className="info-block">
                  <div className="info-label">Reference &amp; Citation</div>
                  {formattedReference && (
                    <div className="ref-item" style={{ marginBottom: 6, fontSize: 11.5, lineHeight: 1.45 }}>
                      {formattedReference}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={async () => {
                        await navigator.clipboard.writeText(buildBibtex(citationInput)).catch(() => {});
                        onToast?.('Copied BibTeX citation');
                      }}
                    >
                      <Copy size={12} />
                      <span>BibTeX</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={async () => {
                        await navigator.clipboard.writeText(buildApa(citationInput)).catch(() => {});
                        onToast?.('Copied APA reference');
                      }}
                    >
                      <Copy size={12} />
                      <span>APA</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={async () => {
                        await navigator.clipboard.writeText(buildRis(citationInput)).catch(() => {});
                        onToast?.('Copied RIS reference');
                      }}
                    >
                      <Copy size={12} />
                      <span>RIS</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      onClick={() => {
                        const bib = buildBibtex(citationInput);
                        const blob = new Blob([bib], { type: 'application/x-bibtex;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${(meta.citeKey || meta.title || 'paper').slice(0, 40).replace(/[^\w\s-]/g, '').trim() || 'citation'}.bib`;
                        a.click();
                        URL.revokeObjectURL(url);
                        onToast?.('Downloaded .bib file');
                      }}
                    >
                      <Download size={12} />
                      <span>.bib</span>
                    </button>
                  </div>
                </div>
              )}

              {Array.isArray(meta.collections) && meta.collections.length > 0 && (
                <div className="info-block">
                  <div className="info-label">Zotero Folders</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {meta.collections.map((col: string, idx: number) => (
                      <span key={`${col}-${idx}`} className="chip-btn" style={{ cursor: 'default', fontSize: 11 }}>
                        {col}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {Array.isArray(meta.tags) && meta.tags.length > 0 && (
                <div className="info-block">
                  <div className="info-label">Tags</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {meta.tags.map((tag: string, idx: number) => (
                      <span key={`${tag}-${idx}`} className="chip-btn" style={{ cursor: 'default', fontSize: 11 }}>
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {analysis?.abstract && (
                <div className="info-block">
                  <div className="info-label">Abstract</div>
                  <div className="info-value abstract-text">{analysis.abstract}</div>
                </div>
              )}

              {Array.isArray(meta.zoteroNotes) && meta.zoteroNotes.length > 0 && (
                <div className="info-block">
                  <div className="info-label">Zotero Notes ({meta.zoteroNotes.length})</div>
                  <div className="refs-list">
                    {meta.zoteroNotes.map((note: string, idx: number) => (
                      <div key={idx} className="ref-item">
                        {note}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {meta.pageCount && (
                <div className="info-block">
                  <div className="info-label">Document Info</div>
                  <div className="info-meta-grid">
                    <span>Pages: {meta.pageCount}</span>
                    <span>
                      Size: {meta.fileSize ? `${(meta.fileSize / (1024 * 1024)).toFixed(2)} MB` : '—'}
                    </span>
                  </div>
                </div>
              )}

              {references.length > 0 && (
                <div className="info-block">
                  <div className="info-label">In-Paper References ({references.length})</div>
                  <div className="refs-list">
                    {references.slice(0, 25).map((ref, idx) => (
                      <div key={idx} className="ref-item">
                        {ref}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {activeTab === 'search' && (
          <div className="sidebar-section">
            <form className="search-form" onSubmit={handleSearchSubmit}>
              <input
                type="text"
                className="search-input"
                placeholder="Search in paper..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button className="btn btn-primary" type="submit" disabled={isSearching || !query.trim()}>
                Go
              </button>
            </form>

            {searchResults.length > 0 && (
              <div className="search-summary">
                <span>{searchResults.length} page(s) matched</span>
                <button
                  className="chip-btn"
                  onClick={() => {
                    setQuery('');
                    onClearSearch();
                  }}
                >
                  Clear
                </button>
              </div>
            )}

            {isSearching && <div className="sidebar-muted">Searching PDF...</div>}

            {!isSearching &&
              searchResults.map((r, idx) => (
                <button
                  key={`${r.page}-${idx}`}
                  className="search-result-item"
                  onClick={() => onJumpToPage(r.page)}
                >
                  <div className="search-result-head">
                    <span className="msg-page-badge">Page {r.page}</span>
                    <span style={{ fontSize: 11, color: '#6c768a' }}>{r.count} match(es)</span>
                  </div>
                  <div className="search-result-snippet">…{r.snippet}…</div>
                </button>
              ))}
          </div>
        )}

        {activeTab === 'annotations' && (
          <div className="sidebar-section">
            {annotations.length === 0 && (
              <div className="sidebar-muted">
                No highlights or notes yet. Select text or snip an area and choose{' '}
                <strong>Highlight &amp; Note</strong> (or ask AI).
              </div>
            )}

            {annotations.map((ann) => (
              <div
                key={ann.id}
                className={`annotation-card color-${ann.color || 'yellow'}`}
                onClick={() => onJumpToPage(ann.page)}
              >
                <div className="annotation-head">
                  <span className="msg-page-badge">Page {ann.page}</span>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    {onSendAnnotationToNotebook && (
                      <button
                        className="btn btn-icon"
                        style={{ width: 22, height: 22 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSendAnnotationToNotebook(ann);
                        }}
                        title="Send to Research Notebook"
                      >
                        <NotebookPen size={12} />
                      </button>
                    )}
                    <button
                      className="btn btn-icon"
                      style={{ width: 22, height: 22 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteAnnotation(ann.id);
                      }}
                      title="Delete annotation"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {ann.text && <div className="annotation-quote">“{ann.text}”</div>}
                {ann.imageBase64 && (
                  <img src={ann.imageBase64} alt="Snipped annotation" className="annotation-thumb" />
                )}

                {editingId === ann.id ? (
                  <div className="annotation-edit" onClick={(e) => e.stopPropagation()}>
                    <textarea
                      rows={2}
                      className="floating-textarea"
                      value={editNoteText}
                      onChange={(e) => setEditNoteText(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button className="chip-btn" onClick={() => setEditingId(null)}>
                        Cancel
                      </button>
                      <button
                        className="chip-btn chip-active"
                        onClick={() => {
                          onUpdateAnnotationNote(ann.id, editNoteText);
                          setEditingId(null);
                        }}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    className="annotation-note"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(ann.id);
                      setEditNoteText(ann.note || '');
                    }}
                    title="Click to edit note"
                  >
                    {ann.note ? ann.note : <span className="muted-add">+ Add note</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'memory' && (
          <MemoryPanel
            memory={memory}
            totalPages={totalPages}
            onToggleMemory={onToggleMemory}
            onUpdateMemory={onUpdateMemory}
            onClearMemory={onClearMemory}
            onJumpToPage={onJumpToPage}
          />
        )}
      </div>
    </aside>
  );
}
