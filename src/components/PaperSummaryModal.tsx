import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  PenLine,
  RefreshCw,
  Sparkles,
  X
} from 'lucide-react';
import { bridge } from '../utils/bridge';
import { renderMarkdownWithMath } from '../utils/markdown';
import {
  buildWholePaperSummaryPrompt,
  SUMMARY_STYLE_OPTIONS,
  type FullPaperContextResult,
  type SummaryStyle
} from '../utils/fullPaperContext';

export interface CachedPaperSummary {
  text: string;
  style: SummaryStyle;
  title: string;
  tags: string;
  savedNoteId?: string | null;
}

interface PaperSummaryModalProps {
  filePath: string | null;
  paperTitle: string;
  authors?: string;
  numPages: number;
  sectionsCount: number;
  isAnalyzing: boolean;
  providerName: string;
  modelName: string;
  initialSummary?: CachedPaperSummary | null;
  buildFullPaper: () => FullPaperContextResult;
  onSummaryChange: (summary: CachedPaperSummary | null) => void;
  onOpenNoteInNotebook: (noteId: string) => void;
  onSendToObsidian: (payload: any) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export default function PaperSummaryModal({
  filePath,
  paperTitle,
  authors,
  numPages,
  sectionsCount,
  isAnalyzing,
  providerName,
  modelName,
  initialSummary,
  buildFullPaper,
  onSummaryChange,
  onOpenNoteInNotebook,
  onSendToObsidian,
  onToast,
  onClose
}: PaperSummaryModalProps) {
  const defaultTitle = `Summary: ${paperTitle || 'Paper'}`;
  const [style, setStyle] = useState<SummaryStyle>(initialSummary?.style || 'comprehensive');
  const [focus, setFocus] = useState('');
  const [summaryText, setSummaryText] = useState(initialSummary?.text || '');
  const [noteTitle, setNoteTitle] = useState(initialSummary?.title || defaultTitle);
  const [noteTags, setNoteTags] = useState(initialSummary?.tags || 'summary, full-paper');
  const [savedNoteId, setSavedNoteId] = useState<string | null>(initialSummary?.savedNoteId || null);
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('preview');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [coverageInfo, setCoverageInfo] = useState<{ includedPages: number; totalPages: number; truncated: boolean } | null>(
    null
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const syncCache = (patch: Partial<CachedPaperSummary>) => {
    const next: CachedPaperSummary = {
      text: patch.text !== undefined ? patch.text : summaryText,
      style: patch.style !== undefined ? patch.style : style,
      title: patch.title !== undefined ? patch.title : noteTitle,
      tags: patch.tags !== undefined ? patch.tags : noteTags,
      savedNoteId: patch.savedNoteId !== undefined ? patch.savedNoteId : savedNoteId
    };
    onSummaryChange(next.text ? next : null);
  };

  const activeStyleMeta = useMemo(
    () => SUMMARY_STYLE_OPTIONS.find((opt) => opt.id === style) || SUMMARY_STYLE_OPTIONS[0],
    [style]
  );

  const wordCount = useMemo(() => {
    const t = summaryText.trim();
    return t ? t.split(/\s+/).length : 0;
  }, [summaryText]);

  const handleGenerate = async () => {
    if (!filePath || isGenerating || isAnalyzing) return;
    setError('');
    const fullDoc = buildFullPaper();
    if (!fullDoc.text.trim()) {
      setError('No extractable text was found in this PDF yet. Wait for analysis to finish or run OCR on scanned pages.');
      return;
    }

    setIsGenerating(true);
    setCoverageInfo({
      includedPages: fullDoc.includedPages,
      totalPages: fullDoc.totalPages,
      truncated: fullDoc.truncated
    });

    try {
      const prompt = buildWholePaperSummaryPrompt(style, {
        paperTitle,
        numPages: fullDoc.totalPages || numPages,
        focus
      });
      const res = await bridge.askAI({
        filePath,
        paperTitle,
        page: 1,
        prompt,
        fullPaperContext: fullDoc.text,
        mode: 'general',
        depth: style === 'executive' ? 'concise' : 'deep',
        webSearch: false,
        history: []
      });

      const generated = (res?.answer || '').trim();
      if (!generated) {
        throw new Error('The AI returned an empty summary. Please try again.');
      }

      const styleTag = style.replace(/_/g, '-');
      const nextTags = `summary, full-paper, ${styleTag}`;
      const nextTitle = noteTitle.trim() && noteTitle !== defaultTitle ? noteTitle : defaultTitle;

      setSummaryText(generated);
      setNoteTitle(nextTitle);
      setNoteTags(nextTags);
      setSavedNoteId(null);
      setViewMode('preview');
      syncCache({
        text: generated,
        style,
        title: nextTitle,
        tags: nextTags,
        savedNoteId: null
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to generate whole-paper summary.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveAsNote = async () => {
    if (!summaryText.trim() || isSaving) return;
    setIsSaving(true);
    setError('');
    try {
      const tags = noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const res = await bridge.upsertNote(
        {
          id: savedNoteId || undefined,
          title: noteTitle.trim() || defaultTitle,
          excerpt: authors ? `Authors: ${authors}` : '',
          explanation: summaryText.trim(),
          sourceDoc: paperTitle,
          sourcePath: filePath || '',
          page: 1,
          category: 'summary',
          tags: tags.length > 0 ? tags : ['summary', 'full-paper']
        },
        true
      );

      const nextId = res?.saved?.id || savedNoteId;
      setSavedNoteId(nextId || null);
      syncCache({ savedNoteId: nextId || null });
      onToast(savedNoteId ? 'Updated summary note in Research Notebook' : 'Saved whole-paper summary to Research Notebook');
    } catch (err: any) {
      setError(err?.message || 'Could not save summary note.');
    } finally {
      setIsSaving(false);
    }
  };

  const buildMarkdownExport = () => {
    const tagList = noteTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .join(', ');
    return `# ${noteTitle.trim() || defaultTitle}\n\n- **Paper**: ${paperTitle || 'Untitled'}\n${authors ? `- **Authors**: ${authors}\n` : ''}- **Pages**: ${numPages || 'N/A'}\n- **Tags**: ${tagList || 'summary'}\n\n${summaryText.trim()}\n`;
  };

  const handleCopy = async () => {
    if (!summaryText.trim()) return;
    try {
      await navigator.clipboard.writeText(buildMarkdownExport());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      onToast('Copied summary Markdown');
    } catch {
      setError('Clipboard access denied.');
    }
  };

  const handleDownloadMd = () => {
    if (!summaryText.trim()) return;
    const blob = new Blob([buildMarkdownExport()], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(noteTitle || 'paper-summary').replace(/[^\w\s-]/g, '').trim() || 'paper-summary'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('Downloaded summary (.md)');
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section
        className="wide-modal paper-summary-modal"
        onMouseDown={(e) => e.stopPropagation()}
        aria-label="Whole-Paper Summary Generator"
      >
        <header className="wide-modal-header">
          <div className="summary-header-info">
            <div className="summary-header-title">
              <FileText size={16} color="#6ea8fe" />
              <h3>Whole-Paper Summary</h3>
            </div>
            <small>
              {paperTitle || 'No paper open'}
              {numPages > 0 ? ` · ${numPages} ${numPages === 1 ? 'page' : 'pages'}` : ''}
              {sectionsCount > 0 ? ` · ${sectionsCount} sections` : ''}
              {providerName ? ` · ${providerName} (${modelName})` : ''}
            </small>
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close summary tool">
            <X size={15} />
          </button>
        </header>

        <div className="summary-controls">
          <div className="summary-style-grid" role="radiogroup" aria-label="Summary style">
            {SUMMARY_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={style === opt.id}
                className={`summary-style-btn ${style === opt.id ? 'active' : ''}`}
                onClick={() => setStyle(opt.id)}
                disabled={isGenerating}
              >
                <span className="summary-style-label">{opt.label}</span>
              </button>
            ))}
          </div>

          <div className="summary-controls-row">
            <input
              type="text"
              className="summary-focus-input"
              placeholder={`Optional focus (e.g., "highlight experimental setup & limitations") — ${activeStyleMeta.description}`}
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              disabled={isGenerating || !filePath}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isGenerating && filePath) {
                  e.preventDefault();
                  handleGenerate();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!filePath || isAnalyzing || isGenerating}
              onClick={handleGenerate}
            >
              {isGenerating ? (
                <>
                  <RefreshCw size={14} className="spin" />
                  <span>Summarizing {numPages || ''} pages…</span>
                </>
              ) : summaryText ? (
                <>
                  <RefreshCw size={14} />
                  <span>Regenerate</span>
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  <span>Generate Full Summary</span>
                </>
              )}
            </button>
          </div>

          {error && <div className="study-error">{error}</div>}
        </div>

        <div className="summary-body-wrap">
          {!filePath ? (
            <div className="summary-empty">
              <FileText size={28} color="#6c768a" />
              <p>Open a PDF paper first to generate a full-paper summary.</p>
            </div>
          ) : isAnalyzing ? (
            <div className="summary-empty">
              <RefreshCw size={24} color="#6ea8fe" className="spin" />
              <p>Extracting all pages of the paper… Summary will be ready in a moment.</p>
            </div>
          ) : isGenerating && !summaryText ? (
            <div className="summary-empty">
              <Sparkles size={26} color="#6ea8fe" />
              <p>
                Reading all {numPages} pages of <strong>{paperTitle}</strong> and synthesizing your{' '}
                {activeStyleMeta.label.toLowerCase()} summary…
              </p>
            </div>
          ) : !summaryText ? (
            <div className="summary-empty">
              <Sparkles size={28} color="#6ea8fe" />
              <p>
                Generate a complete, citation-backed summary across all <strong>{numPages} pages</strong> of this
                paper, then edit or save it directly to your Research Notebook.
              </p>
              <span className="summary-empty-hint">{activeStyleMeta.description}</span>
            </div>
          ) : (
            <>
              <div className="summary-note-meta">
                <div className="summary-meta-field" style={{ flex: 2 }}>
                  <label>Note Title</label>
                  <input
                    value={noteTitle}
                    onChange={(e) => {
                      setNoteTitle(e.target.value);
                      syncCache({ title: e.target.value });
                    }}
                    placeholder="Summary note title..."
                  />
                </div>
                <div className="summary-meta-field" style={{ flex: 1 }}>
                  <label>Tags</label>
                  <input
                    value={noteTags}
                    onChange={(e) => {
                      setNoteTags(e.target.value);
                      syncCache({ tags: e.target.value });
                    }}
                    placeholder="summary, full-paper"
                  />
                </div>
                <div className="nb-segmented" role="tablist" aria-label="Summary view mode" style={{ alignSelf: 'flex-end' }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'preview'}
                    className={viewMode === 'preview' ? 'active' : ''}
                    onClick={() => setViewMode('preview')}
                  >
                    <Eye size={13} />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'edit'}
                    className={viewMode === 'edit' ? 'active' : ''}
                    onClick={() => setViewMode('edit')}
                  >
                    <PenLine size={13} />
                    <span>Edit</span>
                  </button>
                </div>
              </div>

              <div className="summary-output-scroll">
                {viewMode === 'preview' ? (
                  <div
                    className="msg-body summary-markdown-body"
                    dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(summaryText) }}
                  />
                ) : (
                  <textarea
                    className="nb-markdown-editor summary-editor-area"
                    value={summaryText}
                    onChange={(e) => {
                      setSummaryText(e.target.value);
                      syncCache({ text: e.target.value });
                    }}
                  />
                )}
              </div>
            </>
          )}
        </div>

        <footer className="summary-footer">
          <div className="nb-footer-meta nb-tabular">
            {summaryText ? (
              <>
                <span>{wordCount} words</span>
                {coverageInfo && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {coverageInfo.includedPages}/{coverageInfo.totalPages} pages analyzed
                    </span>
                  </>
                )}
                {savedNoteId && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span style={{ color: '#4ade80' }}>Saved in Notebook</span>
                  </>
                )}
              </>
            ) : (
              <span>Analyzes full paper context across all extracted pages</span>
            )}
          </div>

          <div className="nb-footer-actions">
            {summaryText && (
              <>
                <button type="button" className="btn" onClick={handleCopy} title="Copy Markdown">
                  {copied ? <Check size={13} color="#4ade80" /> : <Copy size={13} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button type="button" className="btn" onClick={handleDownloadMd} title="Download Markdown file">
                  <Download size={13} />
                  <span>.md</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    onSendToObsidian({
                      title: noteTitle.trim() || defaultTitle,
                      sourceDoc: paperTitle,
                      sourcePath: filePath || '',
                      page: 1,
                      excerpt: authors ? `Authors: ${authors}` : '',
                      content: summaryText,
                      tags: noteTags
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean)
                    })
                  }
                >
                  <ExternalLink size={13} />
                  <span>Obsidian</span>
                </button>
                {savedNoteId && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => onOpenNoteInNotebook(savedNoteId)}
                    title="Open saved summary note in Research Notebook"
                  >
                    <BookOpen size={13} />
                    <span>Open in Notebook</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSaveAsNote}
                  disabled={isSaving}
                >
                  <BookmarkPlus size={14} />
                  <span>{savedNoteId ? 'Update Note' : 'Save as Note'}</span>
                </button>
              </>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
