import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileUp, FolderOpen, ArrowRight, Clock3, Search, Highlighter, Sparkles, BookOpen, Github, ExternalLink, AlertCircle } from 'lucide-react';
import { MOD_LABEL } from '../utils/platform';

const logFailure = (area: string, error: unknown) =>
  console.warn(`[Smart Reader] ${area} failed (${(error as Error)?.name || 'Error'})`);

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

function getPdfjsAssetUrls() {
  const base = new URL('pdfjs/', window.location.href).href;
  return {
    wasmUrl: `${base}wasm/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    iccUrl: `${base}iccs/`
  };
}

class ElectronRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private handleId: number;
  constructor(length: number, handleId: number) {
    super(length, null);
    this.handleId = handleId;
  }

  requestDataRange(begin: number, end: number) {
    (window as any).smartReader
      .readPdfRange({ handleId: this.handleId, start: begin, end })
      .then((chunk: Uint8Array) => {
        this.onDataRange(begin, chunk);
      })
      .catch((err: unknown) => {
        logFailure('PDF range read', err);
      });
  }
}

interface PdfPageProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  shouldRender: boolean;
  snipMode: boolean;
  annotations: any[];
  searchMatches: any[];
  pageTextCache: React.MutableRefObject<Map<number, string>>;
  pageSizeCache: React.MutableRefObject<Map<number, { w: number; h: number }>>;
  onSelectHighlight: (sel: any) => void;
  onClickAnnotation: (ann: any) => void;
  registerPageRef: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPage = React.memo(function PdfPage({
  pdfDoc,
  pageNumber,
  scale,
  shouldRender,
  snipMode,
  annotations,
  searchMatches,
  pageTextCache,
  pageSizeCache,
  onSelectHighlight,
  onClickAnnotation,
  registerPageRef
}: PdfPageProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<any>(null);
  const textLayerTaskRef = useRef<any>(null);

  const cachedBase = pageSizeCache.current.get(pageNumber) || { w: 612, h: 792 };
  const [viewportSize, setViewportSize] = useState({
    width: cachedBase.w * scale,
    height: cachedBase.h * scale
  });
  const [rendered, setRendered] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [dragBox, setDragBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const base = pageSizeCache.current.get(pageNumber);
    if (base) {
      setViewportSize({ width: base.w * scale, height: base.h * scale });
    }
  }, [scale, pageNumber, pageSizeCache]);

  useEffect(() => {
    registerPageRef(pageNumber, wrapperRef.current);
    return () => registerPageRef(pageNumber, null);
  }, [pageNumber, registerPageRef]);

  useEffect(() => {
    if (!pdfDoc || !shouldRender) {
      // Cancel in-flight work and free canvas GPU memory when far offscreen
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
      if (textLayerTaskRef.current) {
        try {
          textLayerTaskRef.current.cancel();
        } catch {}
        textLayerTaskRef.current = null;
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      if (textLayerRef.current) {
        textLayerRef.current.innerHTML = '';
      }
      setRendered(false);
      setRenderError(null);
      return;
    }

    let cancelled = false;
    setRenderError(null);

    async function renderPage() {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        pageSizeCache.current.set(pageNumber, { w: baseVp.width, h: baseVp.height });

        const viewport = page.getViewport({ scale });
        setViewportSize({ width: viewport.width, height: viewport.height });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {}
        }

        const renderTask = page.render({ canvas, canvasContext: ctx, viewport });
        renderTaskRef.current = renderTask;

        try {
          await renderTask.promise;
        } catch (err: any) {
          if (err?.name !== 'RenderingCancelledException') {
            logFailure('PDF page render', err);
            if (!cancelled) {
              setRenderError(err?.message || 'Unable to render page');
            }
          }
          return;
        }

        if (cancelled) return;
        setRendered(true);

        const textContent = await page.getTextContent();
        if (cancelled) return;

        const pageText = textContent.items
          .map((item: any) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        pageTextCache.current.set(pageNumber, pageText);

        const textLayerDiv = textLayerRef.current;
        if (textLayerDiv) {
          textLayerDiv.innerHTML = '';
          textLayerDiv.style.setProperty('--scale-factor', String(scale));
          if (textLayerTaskRef.current) {
            try {
              textLayerTaskRef.current.cancel();
            } catch {}
          }
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textLayerDiv,
            viewport
          });
          textLayerTaskRef.current = textLayer;
          try {
            await textLayer.render();
          } catch {}
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          logFailure('PDF page setup', err);
          setRenderError(err?.message || 'Unable to display this page');
        }
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
      }
    };
  }, [pdfDoc, pageNumber, scale, shouldRender, pageTextCache, pageSizeCache]);

  const handleTextMouseUp = () => {
    if (snipMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;

    const selectedText = sel.toString().trim();
    if (!selectedText) return;

    const range = sel.getRangeAt(0);
    if (!wrapperRef.current?.contains(range.commonAncestorContainer)) return;

    const rect = range.getBoundingClientRect();
    const wrapperRect = wrapperRef.current.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects()).map((r) => ({
      leftPct: (r.left - wrapperRect.left) / wrapperRect.width,
      topPct: (r.top - wrapperRect.top) / wrapperRect.height,
      widthPct: r.width / wrapperRect.width,
      heightPct: r.height / wrapperRect.height
    }));

    const cachedText = pageTextCache.current.get(pageNumber) || '';
    onSelectHighlight({
      type: 'text',
      text: selectedText,
      page: pageNumber,
      pageContext: cachedText,
      anchorX: rect.left,
      anchorY: rect.bottom + 10,
      rects: clientRects
    });
  };

  const startSnip = (e: React.MouseEvent) => {
    const useSnip = snipMode || e.shiftKey;
    if (!useSnip || e.button !== 0 || !wrapperRef.current) return;

    e.preventDefault();
    window.getSelection()?.removeAllRanges();

    const wrapperRect = wrapperRef.current.getBoundingClientRect();
    const x = e.clientX - wrapperRect.left;
    const y = e.clientY - wrapperRect.top;
    dragStartRef.current = { x, y };
    setDragBox({ x, y, width: 0, height: 0 });
  };

  const moveSnip = (e: React.MouseEvent) => {
    if (!dragStartRef.current || !wrapperRef.current) return;
    const wrapperRect = wrapperRef.current.getBoundingClientRect();
    const curX = Math.max(0, Math.min(wrapperRect.width, e.clientX - wrapperRect.left));
    const curY = Math.max(0, Math.min(wrapperRect.height, e.clientY - wrapperRect.top));
    const start = dragStartRef.current;

    setDragBox({
      x: Math.min(start.x, curX),
      y: Math.min(start.y, curY),
      width: Math.abs(curX - start.x),
      height: Math.abs(curY - start.y)
    });
  };

  const endSnip = () => {
    if (!dragStartRef.current || !wrapperRef.current) return;
    const box = dragBox;
    dragStartRef.current = null;
    setDragBox(null);

    if (!box || box.width < 12 || box.height < 12) return;

    const canvas = canvasRef.current;
    const wrapperRect = wrapperRef.current.getBoundingClientRect();
    if (!canvas || canvas.width === 0) return;

    const scaleX = canvas.width / wrapperRect.width;
    const scaleY = canvas.height / wrapperRect.height;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = Math.max(1, Math.floor(box.width * scaleX));
    cropCanvas.height = Math.max(1, Math.floor(box.height * scaleY));
    const cropCtx = cropCanvas.getContext('2d');
    if (!cropCtx) return;

    cropCtx.drawImage(
      canvas,
      box.x * scaleX,
      box.y * scaleY,
      box.width * scaleX,
      box.height * scaleY,
      0,
      0,
      cropCanvas.width,
      cropCanvas.height
    );

    const imageBase64 = cropCanvas.toDataURL('image/png');
    const anchorX = wrapperRect.left + box.x;
    const anchorY = wrapperRect.top + box.y + box.height + 10;

    onSelectHighlight({
      type: 'image',
      imageBase64,
      page: pageNumber,
      anchorX,
      anchorY,
      rects: [
        {
          leftPct: box.x / wrapperRect.width,
          topPct: box.y / wrapperRect.height,
          widthPct: box.width / wrapperRect.width,
          heightPct: box.height / wrapperRect.height
        }
      ]
    });
  };

  const pageAnnotations = annotations.filter((h) => h.page === pageNumber);
  const pageSearchRects = searchMatches
    .filter((m) => m.page === pageNumber)
    .flatMap((m) => m.rects || []);

  return (
    <div
      ref={wrapperRef}
      className={`pdf-page-wrapper ${snipMode ? 'snip-mode' : ''}`}
      style={{ width: viewportSize.width, height: viewportSize.height }}
      onMouseDown={startSnip}
      onMouseMove={moveSnip}
      onMouseUp={() => {
        if (dragStartRef.current) {
          endSnip();
        } else {
          handleTextMouseUp();
        }
      }}
    >
      {!rendered && !renderError && <div className="pdf-page-placeholder">Page {pageNumber}</div>}
      {renderError && (
        <div className="pdf-page-placeholder">
          <span>Could not render Page {pageNumber}: {renderError}</span>
        </div>
      )}
      <canvas ref={canvasRef} style={{ display: shouldRender && !renderError ? 'block' : 'none' }} />
      <div ref={textLayerRef} className="textLayer" />

      {pageSearchRects.map((r: any, idx: number) => (
        <div
          key={`sr-${idx}`}
          className="search-highlight-box"
          style={{
            left: `${r.leftPct * 100}%`,
            top: `${r.topPct * 100}%`,
            width: `${r.widthPct * 100}%`,
            height: `${r.heightPct * 100}%`
          }}
        />
      ))}

      {pageAnnotations.map((hl) =>
        (hl.rects || []).map((r: any, idx: number) => (
          <div
            key={`${hl.id}-${idx}`}
            className={`saved-highlight-box hl-${hl.color || 'yellow'}`}
            style={{
              left: `${r.leftPct * 100}%`,
              top: `${r.topPct * 100}%`,
              width: `${r.widthPct * 100}%`,
              height: `${r.heightPct * 100}%`
            }}
            title={hl.note || 'Click to view annotation or answer'}
            onClick={(e) => {
              e.stopPropagation();
              onClickAnnotation(hl);
            }}
          />
        ))
      )}

      {snipMode && <div className="snip-overlay" />}

      {dragBox && (
        <div
          className="snip-rect-active"
          style={{
            left: dragBox.x,
            top: dragBox.y,
            width: dragBox.width,
            height: dragBox.height
          }}
        />
      )}
    </div>
  );
});

interface PdfViewerProps {
  filePath: string | null;
  pdfBytes: Uint8Array | null;
  scale: number;
  snipMode: boolean;
  annotations: any[];
  searchMatches: any[];
  onLoadedDoc: (numPages: number, doc: PDFDocumentProxy) => void;
  onPageChange: (page: number) => void;
  initialJumpPage?: number;
  onSelectHighlight: (sel: any) => void;
  onClickAnnotation: (ann: any) => void;
  onOpenFileDialog: () => void;
  onOpenFolderDialog: () => void;
  onOpenSamplePaper: () => void;
  openDocs?: any[];
  onSelectDoc?: (doc: any) => void;
  onDropPdfFile: (file: File) => void;
  scrollToPageRef: React.MutableRefObject<((pageNum: number) => void) | null>;
}

export default function PdfViewer({
  filePath,
  pdfBytes,
  scale,
  snipMode,
  annotations,
  searchMatches,
  onLoadedDoc,
  onPageChange,
  initialJumpPage = 1,
  onSelectHighlight,
  onClickAnnotation,
  onOpenFileDialog,
  onOpenFolderDialog,
  onOpenSamplePaper,
  openDocs = [],
  onSelectDoc,
  onDropPdfFile,
  scrollToPageRef
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [renderAnchorPage, setRenderAnchorPage] = useState(1);
  const [docGeneration, setDocGeneration] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const pageTextCache = useRef(new Map<number, string>());
  const pageSizeCache = useRef(new Map<number, { w: number; h: number }>());
  const scrollRafRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const jumpedDocRef = useRef<PDFDocumentProxy | null>(null);

  const registerPageRef = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(pageNum, el);
    else pageRefs.current.delete(pageNum);
  }, []);

  useEffect(() => {
    if (!filePath && !pdfBytes) {
      setPdfDoc(null);
      setNumPages(0);
      setLoadError(null);
      jumpedDocRef.current = null;
      pageTextCache.current.clear();
      pageSizeCache.current.clear();
      return;
    }

    let cancelled = false;
    let activeHandleId: number | null = null;
    let loadingTask: any = null;
    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);
    jumpedDocRef.current = null;
    pageTextCache.current.clear();
    pageSizeCache.current.clear();

    async function load() {
      const electronApi = (window as any).smartReader;
      const assetUrls = getPdfjsAssetUrls();

      if (pdfBytes) {
        if (pdfBytes.byteLength === 0) {
          throw new Error('This PDF file appears empty (0 bytes). Re-open it from your computer.');
        }
        loadingTask = pdfjsLib.getDocument({
          data: pdfBytes.slice(0),
          ...assetUrls
        });
      } else if (filePath && electronApi?.openPdfHandle) {
        const { handleId, fileSize } = await electronApi.openPdfHandle(filePath);
        if (cancelled) {
          await electronApi.closePdfHandle(handleId);
          return;
        }
        activeHandleId = handleId;
        const rangeTransport = new ElectronRangeTransport(fileSize, handleId);
        loadingTask = pdfjsLib.getDocument({
          range: rangeTransport,
          rangeChunkSize: 65536,
          ...assetUrls
        });
      } else {
        throw new Error('Could not read the saved PDF data. Re-open the file from your computer.');
      }

      if (!loadingTask) return;
      const doc: PDFDocumentProxy = await loadingTask.promise;
      if (cancelled) {
        (doc as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => {});
        return;
      }
      const targetAnchor = Math.max(1, Math.min(initialJumpPage || 1, doc.numPages));
      if (targetAnchor > 1) {
        programmaticScrollUntilRef.current = Date.now() + 800;
      }
      setDocGeneration((g) => g + 1);
      setRenderAnchorPage(targetAnchor);
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      onLoadedDoc(doc.numPages, doc);
    }

    load().catch((err) => {
      logFailure('PDF load', err);
      if (!cancelled) {
        setLoadError((err as Error)?.message || 'Failed to open this PDF file.');
      }
    });

    return () => {
      cancelled = true;
      if (loadingTask) loadingTask.destroy().catch(() => {});
      if (activeHandleId !== null) {
        (window as any).smartReader?.closePdfHandle(activeHandleId).catch(() => {});
      }
    };
  }, [filePath, pdfBytes]);

  // Explicit programmatic jump handler (never triggered automatically by passive scroll!)
  useEffect(() => {
    scrollToPageRef.current = (pageNum: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, pageNum));
      setRenderAnchorPage(clamped);
      programmaticScrollUntilRef.current = Date.now() + 600;
      const target = pageRefs.current.get(clamped);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
  }, [numPages, scrollToPageRef]);

  // Jump once on initial load if restoring lastPage > 1, or reset scroll to top on page 1
  useEffect(() => {
    if (!pdfDoc || numPages === 0 || jumpedDocRef.current === pdfDoc) return;
    jumpedDocRef.current = pdfDoc;
    if (initialJumpPage > 1) {
      const targetPage = Math.min(initialJumpPage, numPages);
      programmaticScrollUntilRef.current = Date.now() + 800;
      const timer = setTimeout(() => {
        setRenderAnchorPage(targetPage);
        const target = pageRefs.current.get(targetPage);
        if (target) {
          target.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }, 60);
      return () => clearTimeout(timer);
    }
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [pdfDoc, numPages, initialJumpPage]);

  const computeClosestPage = useCallback(() => {
    const container = scrollRef.current;
    if (!container || numPages === 0) return;
    if (Date.now() <= programmaticScrollUntilRef.current) return;

    // Binary search over ordered page elements instead of O(N) full reflow scan
    const targetY = container.scrollTop + 40;
    let lo = 1;
    let hi = numPages;
    let bestPage = 1;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = pageRefs.current.get(mid);
      if (!el) break;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (targetY < top) {
        hi = mid - 1;
      } else if (targetY > bottom) {
        bestPage = mid;
        lo = mid + 1;
      } else {
        bestPage = mid;
        break;
      }
    }

    setRenderAnchorPage(bestPage);
    onPageChange(bestPage);
  }, [numPages, onPageChange]);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      computeClosestPage();
    });
  }, [computeClosestPage]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file && file.name.toLowerCase().endsWith('.pdf')) {
      onDropPdfFile(file);
    }
  };

  if (!filePath && !pdfBytes) {
    return (
      <div
        className="pdf-pane"
        data-screen="research-dashboard"
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
        <div className="research-dashboard">
          <div className="dashboard-intro">
            <div className="dashboard-eyebrow">
              <span /> RESEARCH WORKSPACE
            </div>
            <h1>Pick up where your research takes you.</h1>
            <p>
              Cross-platform scientific PDF reader for Windows, macOS, and Linux. Open any paper to
              extract its real title and TOC, search, highlight, snip equations, and ask grounded AI
              questions.
            </p>
            <div className="dashboard-actions">
              <button className="btn btn-primary dashboard-primary" onClick={onOpenFileDialog}>
                <FileUp size={16} /> Open a paper <span className="kbd">{MOD_LABEL} O</span>
              </button>
              <button className="btn dashboard-secondary" onClick={onOpenFolderDialog}>
                <FolderOpen size={15} /> Open a folder
              </button>
              <button className="btn dashboard-secondary" onClick={onOpenSamplePaper}>
                <BookOpen size={15} /> Try sample paper
              </button>
            </div>
          </div>

          <div className="dashboard-content-grid">
            <section className="dashboard-panel recent-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <Clock3 size={15} />
                  <h2>Recently opened</h2>
                </div>
                <span>{openDocs.length ? `${openDocs.length} in this session` : 'This session'}</span>
              </div>
              {openDocs.length ? (
                <div className="dashboard-recent-list">
                  {[...openDocs]
                    .reverse()
                    .slice(0, 5)
                    .map((doc) => (
                      <button
                        className="dashboard-recent-item"
                        key={doc.filePath}
                        onClick={() => onSelectDoc?.(doc)}
                        title={doc.filePath}
                      >
                        <span className="recent-file-icon">
                          <FileUp size={15} />
                        </span>
                        <span className="recent-file-copy">
                          <b>{doc.title || doc.fileName}</b>
                          <small>{doc.fileName}</small>
                        </span>
                        <ArrowRight size={15} />
                      </button>
                    ))}
                </div>
              ) : (
                <div className="dashboard-empty-recent">
                  Papers you open during this session will appear here.
                </div>
              )}
              <div className="dashboard-drop-hint">
                <span className="drop-icon">
                  <FolderOpen size={15} />
                </span>
                <span>
                  <b>Have a PDF ready?</b>
                  <small>Drop it anywhere in this window to open it instantly.</small>
                </span>
              </div>
            </section>

            <section className="dashboard-panel workflow-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <Sparkles size={15} />
                  <h2>Reading workflow</h2>
                </div>
              </div>
              <div className="workflow-step">
                <span className="workflow-icon">
                  <Search size={15} />
                </span>
                <div>
                  <b>Find the passage</b>
                  <small>Browse fixed section TOC or search with exact bounding highlights.</small>
                </div>
                <span className="workflow-number">01</span>
              </div>
              <div className="workflow-step">
                <span className="workflow-icon">
                  <Highlighter size={15} />
                </span>
                <div>
                  <b>Mark what matters</b>
                  <small>Select text or Shift+Drag to snip figures and equations.</small>
                </div>
                <span className="workflow-number">02</span>
              </div>
              <div className="workflow-step">
                <span className="workflow-icon">
                  <Sparkles size={15} />
                </span>
                <div>
                  <b>Build understanding</b>
                  <small>Verify equations, save notebook cards, and resume reading memory.</small>
                </div>
                <span className="workflow-number">03</span>
              </div>
            </section>
          </div>

          <footer className="dashboard-footer">
            <span>© 2026 Ahpatsum15 · All Rights Reserved · Made by Ahpatsum15</span>
            <a
              className="attribution-link"
              href="https://github.com/Ahpatsum15"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Github size={13} />
              <span>github.com/Ahpatsum15</span>
              <ExternalLink size={11} />
            </a>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className="pdf-pane" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <div
        ref={scrollRef}
        className={`pdf-scroll ${snipMode ? 'snip-cursor' : ''}`}
        onScroll={handleScroll}
      >
        {loadError ? (
          <div className="pdf-load-error">
            <AlertCircle size={24} />
            <div>
              <strong>Unable to display this PDF</strong>
              <p>{loadError}</p>
            </div>
            <button className="btn btn-primary" onClick={onOpenFileDialog}>
              <FileUp size={15} /> Re-open PDF file
            </button>
          </div>
        ) : (
          pdfDoc &&
          Array.from({ length: numPages }, (_, idx) => {
            const pageNum = idx + 1;
            const inWindow = Math.abs(pageNum - renderAnchorPage) <= 2;
            return (
              <PdfPage
                key={`${docGeneration}-${pageNum}`}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                scale={scale}
                shouldRender={inWindow}
                snipMode={snipMode}
                annotations={annotations}
                searchMatches={searchMatches}
                pageTextCache={pageTextCache}
                pageSizeCache={pageSizeCache}
                onSelectHighlight={onSelectHighlight}
                onClickAnnotation={onClickAnnotation}
                registerPageRef={registerPageRef}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
