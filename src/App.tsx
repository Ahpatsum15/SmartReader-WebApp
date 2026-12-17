import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Crop,
  FolderOpen,
  Highlighter,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Wrench,
  X,
  Settings,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  NotebookPen,
  Library,
  Database,
  FolderTree,
  Layers,
  GraduationCap,
  BookOpen,
  FileText
} from 'lucide-react';
import PdfViewer from './components/PdfViewer';
import ChatPanel from './components/ChatPanel';
import DocumentSidebar from './components/DocumentSidebar';
import FloatingAskBox from './components/FloatingAskBox';
import SettingsModal from './components/SettingsModal';
import NotebookModal from './components/NotebookModal';
import ObsidianModal from './components/ObsidianModal';
import ZoteroModal from './components/ZoteroModal';
import KnowledgeBaseModal from './components/KnowledgeBaseModal';
import StudyModal from './components/StudyModal';
import PrerequisitesModal from './components/PrerequisitesModal';
import PaperSummaryModal, { type CachedPaperSummary } from './components/PaperSummaryModal';
import { getProviderMeta } from './utils/providers';
import { bridge, type AppConfig } from './utils/bridge';
import { getBaseName, MOD_LABEL } from './utils/platform';
import { matchRelevantReferences } from './utils/promptBuilder';
import { buildFullPaperContext } from './utils/fullPaperContext';
import {
  analyzePdfDocument,
  extractFigureContextFromPages,
  searchPdfPages,
  type ExtractedPageLayout,
  type PdfAnalysisResult,
  type SearchResultItem
} from './utils/pdfAnalyzer';
import { buildPaperRagIndex, queryPaperRag, type PaperRagIndex } from './utils/ragEngine';
import { deletePdfBytesFromDb, loadPdfBytesFromDb, savePdfBytesToDb } from './utils/pdfStorage';
import {
  matchExportedFolderFiles,
  parseBibtexEntries,
  parseCslJsonEntries,
  sanitizeZoteroMetadata,
  type ZoteroLibraryItem,
  type ZoteroMetadata
} from './utils/zoteroMetadata';
import modesData from '../shared/explanationModes.json';

const logFailure = (area: string, error: unknown) =>
  console.warn(`[Smart Reader] ${area} failed (${(error as Error)?.name || 'Error'})`);

export default function App() {
  const [openDocs, setOpenDocs] = useState<any[]>([]);
  const [showTools, setShowTools] = useState(false);
  const sessionLoaded = useRef(false);
  const openDocsRef = useRef(openDocs);
  const documentRequestRef = useRef(0);
  openDocsRef.current = openDocs;

  // Cache in-memory PDF bytes for instant tab switching in browser mode
  const docBytesCacheRef = useRef(new Map<string, { bytes: Uint8Array; fileName: string; fileSize: number }>());
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const extractedPagesRef = useRef<ExtractedPageLayout[]>([]);
  const ragIndexRef = useRef<PaperRagIndex | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [filePath, setFilePath] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [initialJumpPage, setInitialJumpPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.25);
  const [snipMode, setSnipMode] = useState(false);

  const [analysis, setAnalysis] = useState<PdfAnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [memory, setMemory] = useState<any>(null);
  const [showResumeBanner, setShowResumeBanner] = useState(false);
  const [ragStatus, setRagStatus] = useState({ state: 'idle', chunkCount: 0 });
  const [annotations, setAnnotations] = useState<any[]>([]);
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [isVerifyingPaper, setIsVerifyingPaper] = useState(false);

  const handleVerifyPaperAI = async () => {
    if (!analysis) return;
    setIsVerifyingPaper(true);
    try {
      const excerpt = `Title: ${analysis.metadata?.title || fileName}\nAbstract: ${analysis.abstract || ''}\nReferences: ${(analysis.references || []).slice(0, 15).join('\n')}`;
      const verified = await bridge.verifyPaperWithAI({ textExcerpt: excerpt });
      if (verified && verified.title) {
        setAnalysis((prev) =>
          prev
            ? {
                ...prev,
                metadata: {
                  ...prev.metadata,
                  title: verified.title,
                  authors: verified.authors || prev.metadata.authors,
                  titleSource: 'AI verified',
                  titleConfidence: 'high'
                },
                references: verified.references && verified.references.length > 0 ? verified.references : prev.references
              }
            : prev
        );
        showToast('Paper verified successfully by AI!');
      } else {
        showToast('Could not verify paper details.');
      }
    } catch (err: any) {
      showToast(err?.message || 'Verification failed');
    } finally {
      setIsVerifyingPaper(false);
    }
  };

  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [leftTab, setLeftTab] = useState('toc');

  const [showNotebook, setShowNotebook] = useState(false);
  const [notebookDocked, setNotebookDocked] = useState(false);
  const [notebookInitialNoteId, setNotebookInitialNoteId] = useState<string | null>(null);
  const [obsidianPayload, setObsidianPayload] = useState<any>(null);
  const [showZotero, setShowZotero] = useState(false);
  const [showKB, setShowKB] = useState(false);
  const [showStudy, setShowStudy] = useState(false);
  const [showPrerequisites, setShowPrerequisites] = useState(false);
  const [showPaperSummary, setShowPaperSummary] = useState(false);
  const paperSummariesRef = useRef(new Map<string, CachedPaperSummary>());
  const [toastMsg, setToastMsg] = useState('');

  const [activeSelection, setActiveSelection] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [explanationMode, setExplanationMode] = useState('general');
  const [explanationDepth, setExplanationDepth] = useState('balanced');
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('smart_reader_web_search');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [socraticState, setSocraticState] = useState<any>({ difficulty: 'standard', hintLevel: 0 });

  const [showChat, setShowChat] = useState(true);
  const [chatWidth, setChatWidth] = useState(400);
  const [isResizing, setIsResizing] = useState(false);

  const [config, setConfig] = useState<AppConfig | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const scrollToPageRef = useRef<((pageNum: number) => void) | null>(null);
  const messageRefs = useRef(new Map<string, HTMLDivElement>());

  const registerMessageRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) messageRefs.current.set(id, el);
    else messageRefs.current.delete(id);
  }, []);

  useEffect(() => {
    bridge.getConfig().then(setConfig).catch((err) => logFailure('Settings load', err));
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2800);
  }, []);

  const addDocsToLibrary = useCallback((docs: any[]) => {
    setOpenDocs((prev) => {
      const byPath = new Map(prev.map((d) => [d.filePath, d]));
      const next = [...prev];
      for (const incoming of docs) {
        if (!incoming?.filePath) continue;
        const existing = byPath.get(incoming.filePath);
        if (existing) {
          const idx = next.findIndex((d) => d.filePath === incoming.filePath);
          if (idx !== -1) {
            const mergedZotero = incoming.zoteroMetadata || existing.zoteroMetadata;
            next[idx] = {
              ...existing,
              ...incoming,
              title: incoming.zoteroMetadata?.title || incoming.title || existing.title,
              ...(mergedZotero ? { zoteroMetadata: mergedZotero } : {}),
              ...(incoming.zoteroCollection || existing.zoteroCollection
                ? { zoteroCollection: incoming.zoteroCollection || existing.zoteroCollection }
                : {})
            };
            byPath.set(incoming.filePath, next[idx]);
          }
        } else {
          next.push(incoming);
          byPath.set(incoming.filePath, incoming);
        }
      }
      return next;
    });
  }, []);

  const loadDocumentState = useCallback(
    async (
      targetPath: string,
      knownName: string,
      bytes: Uint8Array | null,
      knownSize = 0,
      zoteroMetadataOverride?: ZoteroMetadata | null,
      zoteroCollection?: string
    ) => {
      const requestId = ++documentRequestRef.current;
      const existingDoc = openDocsRef.current.find((doc) => doc.filePath === targetPath);
      const effectiveZotero = zoteroMetadataOverride || existingDoc?.zoteroMetadata || null;
      const displayName = effectiveZotero?.title || knownName || getBaseName(targetPath);

      addDocsToLibrary([
        {
          filePath: targetPath,
          fileName: knownName || getBaseName(targetPath),
          ...(effectiveZotero?.title ? { title: effectiveZotero.title } : {}),
          ...(effectiveZotero ? { zoteroMetadata: effectiveZotero } : {}),
          ...(zoteroCollection ? { zoteroCollection } : {})
        }
      ]);
      setFilePath(targetPath);
      setPdfBytes(bytes);
      setFileName(knownName || getBaseName(targetPath));
      setFileSize(knownSize || bytes?.byteLength || 0);
      const startPage = existingDoc?.lastPage || 1;
      setCurrentPage(startPage);
      setInitialJumpPage(startPage);
      setPageInput(String(startPage));
      setActiveSelection(null);
      setMessages([]);
      setSearchResults([]);
      setAnalysis(
        effectiveZotero
          ? {
              ok: true,
              metadata: {
                title: effectiveZotero.title || displayName,
                titleSource: 'Zotero',
                titleConfidence: 'high',
                authors: effectiveZotero.authors || '',
                doi: effectiveZotero.doi || '',
                subject: '',
                keywords: (effectiveZotero.tags || []).join(', '),
                creator: '',
                producer: '',
                creationDate: effectiveZotero.year || effectiveZotero.date || '',
                pageCount: 0,
                fileSize: knownSize || bytes?.byteLength || 0,
                year: effectiveZotero.year,
                date: effectiveZotero.date,
                publication: effectiveZotero.publication,
                volume: effectiveZotero.volume,
                issue: effectiveZotero.issue,
                pages: effectiveZotero.pages,
                publisher: effectiveZotero.publisher,
                place: effectiveZotero.place,
                url: effectiveZotero.url,
                isbn: effectiveZotero.isbn,
                issn: effectiveZotero.issn,
                itemType: effectiveZotero.itemType,
                citeKey: effectiveZotero.citeKey,
                tags: effectiveZotero.tags,
                collections: effectiveZotero.collections,
                zoteroKey: effectiveZotero.key,
                zoteroNotes: effectiveZotero.notes,
                rawBibtex: effectiveZotero.rawBibtex,
                fromZotero: true
              },
              abstract: effectiveZotero.abstract || '',
              toc: [],
              sections: [],
              references: [],
              mathData: { ok: true, equations: [], theorems: [], symbolDictionary: [] },
              isScanned: false,
              scannedSamplePages: [],
              ocrAvailable: false
            }
          : null
      );
      setNumPages(0);
      extractedPagesRef.current = [];
      ragIndexRef.current = null;
      setRagStatus({ state: 'idle', chunkCount: 0 });
      setIsAnalyzing(true);

      bridge
        .loadAnnotations(targetPath)
        .then((anns) => {
          if (requestId === documentRequestRef.current) setAnnotations(Array.isArray(anns) ? anns : []);
        })
        .catch(() => {
          if (requestId === documentRequestRef.current) setAnnotations([]);
        });

      bridge
        .loadMemory(targetPath)
        .then((mem) => {
          if (requestId !== documentRequestRef.current) return;
          if (mem && mem.memoryEnabled !== false) {
            setMemory(mem);
            setSocraticState(mem.socraticSession || { difficulty: 'standard', hintLevel: 0, correctStreak: 0, responses: 0 });
            if (Array.isArray(mem.conversations) && mem.conversations.length > 0) {
              setMessages(mem.conversations);
            }
            if ((mem.lastPage || 1) > 1 || (mem.conversations || []).length > 0) {
              setShowResumeBanner(true);
            }
          } else {
            setSocraticState({ difficulty: 'standard', hintLevel: 0, correctStreak: 0, responses: 0 });
            setMemory(
              mem || {
                memoryEnabled: true,
                lastPage: 1,
                maxPageReached: 1,
                sectionsVisited: [],
                unresolvedQuestions: [],
                difficultConcepts: [],
                personalNotes: [],
                conversations: []
              }
            );
            setShowResumeBanner(false);
          }
        })
        .catch(() => {
          if (requestId === documentRequestRef.current) setShowResumeBanner(false);
        });
    },
    [addDocsToLibrary]
  );

  const loadDocumentByPath = useCallback(
    async (
      targetPath: string,
      knownName?: string,
      zoteroMetadataOverride?: ZoteroMetadata | null,
      zoteroCollection?: string
    ) => {
      const existingDoc = openDocsRef.current.find((doc) => doc.filePath === targetPath);
      const effectiveZotero = zoteroMetadataOverride || existingDoc?.zoteroMetadata || null;
      const effectiveCollection = zoteroCollection || existingDoc?.zoteroCollection;

      const cached = docBytesCacheRef.current.get(targetPath);
      if (cached) {
        await loadDocumentState(
          targetPath,
          knownName || cached.fileName,
          cached.bytes,
          cached.fileSize,
          effectiveZotero,
          effectiveCollection
        );
        return;
      }
      if (targetPath.startsWith('web://') && targetPath !== 'web://sample-paper') {
        const stored = await loadPdfBytesFromDb(targetPath);
        if (stored) {
          docBytesCacheRef.current.set(targetPath, stored);
          await loadDocumentState(
            targetPath,
            knownName || stored.fileName,
            stored.bytes,
            stored.fileSize,
            effectiveZotero,
            effectiveCollection
          );
          return;
        }
      }
      if (targetPath === 'web://sample-paper') {
        const el = (window as any).smartReader;
        let buf: Uint8Array;
        if (el?.getSamplePaper) {
          const raw = await el.getSamplePaper();
          buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
        } else {
          const res = await fetch('/api/sample-paper');
          buf = new Uint8Array(await res.arrayBuffer());
        }
        docBytesCacheRef.current.set(targetPath, {
          bytes: buf,
          fileName: 'Adaptive_Attention_Scaling.pdf',
          fileSize: buf.byteLength
        });
        await loadDocumentState(targetPath, 'Adaptive_Attention_Scaling.pdf', buf, buf.byteLength);
        return;
      }
      if ((window as any).smartReader?.openPdfHandle && !targetPath.startsWith('web://')) {
        await loadDocumentState(
          targetPath,
          knownName || getBaseName(targetPath),
          null,
          0,
          effectiveZotero,
          effectiveCollection
        );
      } else {
        showToast('Re-open this PDF file from your computer to view it in this browser tab.');
      }
    },
    [loadDocumentState, showToast]
  );

  const handlePdfLoaded = useCallback(
    async (pagesCount: number, doc: PDFDocumentProxy) => {
      const requestId = documentRequestRef.current;
      pdfDocRef.current = doc;
      setNumPages(pagesCount);
      setIsAnalyzing(true);
      setRagStatus({ state: 'indexing', chunkCount: 0 });

      try {
        const activeDocEntry = openDocsRef.current.find((d) => d.filePath === filePath);
        const zoteroMeta: ZoteroMetadata | null = activeDocEntry?.zoteroMetadata || null;

        const { analysis: parsed, pages } = await analyzePdfDocument(
          doc,
          fileName,
          fileSize,
          undefined,
          zoteroMeta
        );
        if (requestId !== documentRequestRef.current) return;

        extractedPagesRef.current = pages;
        setAnalysis(parsed);

        if (parsed.metadata.title) {
          setOpenDocs((prev) =>
            prev.map((d) => (d.filePath === filePath ? { ...d, title: parsed.metadata.title } : d))
          );
        }

        // Build fast in-memory hybrid BM25 + 4-gram RAG index
        if (config?.privacy?.localIndexing !== false) {
          const ragIdx = buildPaperRagIndex(pages, parsed.sections);
          ragIndexRef.current = ragIdx;
          setRagStatus({ state: 'ready', chunkCount: ragIdx.chunks.length });
          if (filePath) {
            bridge.syncPaperToKb(filePath, parsed.metadata.title || fileName, ragIdx.chunks);
          }
        } else {
          setRagStatus({ state: 'disabled', chunkCount: 0 });
        }

        // Optional Crossref DOI verification when cloud requests allowed (skip if metadata already came from Zotero)
        if (
          !parsed.metadata.fromZotero &&
          parsed.metadata.doi &&
          config?.privacy?.processingMode !== 'local-only' &&
          config?.privacy?.allowCloudRequests !== false
        ) {
          const verification = await bridge.verifyDoi(parsed.metadata.doi);
          if (verification && requestId === documentRequestRef.current) {
            setAnalysis((prev) =>
              prev ? { ...prev, metadata: { ...prev.metadata, verification } } : prev
            );
          }
        }
      } catch (err) {
        if (requestId === documentRequestRef.current) {
          logFailure('PDF analysis', err);
          setRagStatus({ state: 'error', chunkCount: 0 });
        }
      } finally {
        if (requestId === documentRequestRef.current) {
          setIsAnalyzing(false);
        }
      }
    },
    [fileName, fileSize, filePath, config]
  );

  // Restore session on startup
  useEffect(() => {
    let cancelled = false;
    bridge
      .loadSession()
      .then((session) => {
        if (cancelled) return;
        const docs = Array.isArray(session?.documents) ? session.documents : [];
        setOpenDocs(docs);
        sessionLoaded.current = true;
        if (session?.activeFilePath && docs.some((doc) => doc.filePath === session.activeFilePath)) {
          const doc = docs.find((item) => item.filePath === session.activeFilePath);
          if (doc && ((window as any).smartReader || doc.filePath.startsWith('web://'))) {
            loadDocumentByPath(doc.filePath, doc.fileName);
          }
        }
      })
      .catch(() => {
        sessionLoaded.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [loadDocumentByPath]);

  // Save session debounced
  useEffect(() => {
    if (!sessionLoaded.current) return;
    const timer = setTimeout(() => {
      bridge.saveSession({ documents: openDocs, activeFilePath: filePath }).catch((err) => logFailure('Session save', err));
    }, 300);
    return () => clearTimeout(timer);
  }, [openDocs, filePath]);

  // Listen for OS file-open events in Electron (Windows/macOS/Linux)
  useEffect(() => {
    const unsub = (window as any).smartReader?.onOpenPdfPath?.(async (p: string) => {
      try {
        const info = await (window as any).smartReader.statPdfFile(p);
        loadDocumentByPath(info.filePath, info.fileName);
      } catch (err) {
        logFailure('PDF open', err);
      }
    });
    return () => unsub && unsub();
  }, [loadDocumentByPath]);

  const persistAnnotations = useCallback(
    (next: any[]) => {
      const safeNext =
        config?.privacy?.autoDeleteScreenshots !== false
          ? (next || []).map(({ imageBase64: _img, ...annotation }) => annotation)
          : next;
      setAnnotations(safeNext);
      if (filePath) {
        bridge.saveAnnotations(filePath, safeNext).catch((err) => logFailure('Annotation save', err));
      }
    },
    [filePath, config]
  );

  const memorySaveTimerRef = useRef<any>(null);
  const persistMemory = useCallback(
    (patchOrNext: any, immediate = false) => {
      setMemory((prev: any) => {
        const next = { ...(prev || {}), ...patchOrNext, updatedAt: new Date().toISOString() };
        if (filePath && (next.memoryEnabled !== false || patchOrNext.memoryEnabled === false)) {
          if (memorySaveTimerRef.current) clearTimeout(memorySaveTimerRef.current);
          if (immediate) {
            bridge.saveMemory(filePath, next).catch((err) => logFailure('Reading memory save', err));
          } else {
            memorySaveTimerRef.current = setTimeout(() => {
              bridge.saveMemory(filePath, next).catch((err) => logFailure('Reading memory save', err));
            }, 600);
          }
        }
        return next;
      });
    },
    [filePath]
  );

  const memoryRef = useRef(memory);
  memoryRef.current = memory;

  // Track reading progress (debounced via persistMemory)
  useEffect(() => {
    const mem = memoryRef.current;
    if (!filePath || !mem || mem.memoryEnabled === false) return;
    const sections = analysis?.sections || [];
    const currentSec = [...sections].reverse().find((s) => s.page <= currentPage)?.title;
    const visited = mem.sectionsVisited || [];
    const nextVisited = currentSec && !visited.includes(currentSec) ? [...visited, currentSec] : visited;

    if (
      currentPage !== mem.lastPage ||
      currentPage > (mem.maxPageReached || 1) ||
      nextVisited.length !== visited.length
    ) {
      persistMemory({
        lastPage: currentPage,
        maxPageReached: Math.max(mem.maxPageReached || 1, currentPage),
        sectionsVisited: nextVisited
      });
    }
  }, [currentPage, filePath, analysis, persistMemory]);

  // Persist conversation history into memory
  useEffect(() => {
    const mem = memoryRef.current;
    if (!filePath || !mem || mem.memoryEnabled === false) return;
    if (messages.length > 0 && messages.length !== (mem.conversations || []).length) {
      persistMemory({ conversations: messages.slice(-40) });
    }
  }, [messages, filePath, persistMemory]);

  const openBrowserFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const allFiles = Array.from(fileList);
      const pdfs = allFiles.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
      if (pdfs.length === 0) {
        showToast('No PDF files selected');
        return;
      }

      // Auto-detect Zotero export metadata files (.bib / .json) when a folder is selected
      const metaFiles = allFiles.filter((f) => /\.(bib|bibtex|json)$/i.test(f.name));
      const zoteroByFile = new Map<File, ZoteroMetadata>();
      let detectedFolderName = '';
      if (metaFiles.length > 0) {
        const parsedEntries = [];
        for (const mf of metaFiles) {
          try {
            const txt = await mf.text();
            if (/\.json$/i.test(mf.name)) {
              parsedEntries.push(...parseCslJsonEntries(txt));
            } else {
              parsedEntries.push(...parseBibtexEntries(txt));
            }
          } catch {}
        }
        if (parsedEntries.length > 0) {
          const rel = String((allFiles[0] as any)?.webkitRelativePath || '');
          detectedFolderName = rel.includes('/') ? rel.split('/')[0] : 'Zotero Folder';
          const matched = matchExportedFolderFiles(allFiles, parsedEntries, detectedFolderName);
          for (const item of matched) {
            if (item.pdfFile && item.source === 'zotero-export' && (item.authors || item.doi || item.publication || item.rawBibtex)) {
              const clean = sanitizeZoteroMetadata(item);
              if (clean) zoteroByFile.set(item.pdfFile, clean);
            }
          }
        }
      }

      const docsToAdd: any[] = [];
      let firstDoc: {
        path: string;
        name: string;
        bytes: Uint8Array;
        size: number;
        zoteroMetadata?: ZoteroMetadata;
      } | null = null;

      for (const file of pdfs) {
        const zMeta = zoteroByFile.get(file);
        const nativePath = (file as any).path;
        if (nativePath && (window as any).smartReader) {
          docsToAdd.push({
            filePath: nativePath,
            fileName: file.name,
            fileSize: file.size,
            ...(zMeta?.title ? { title: zMeta.title } : {}),
            ...(zMeta ? { zoteroMetadata: zMeta } : {}),
            ...(detectedFolderName && zMeta ? { zoteroCollection: detectedFolderName } : {})
          });
          if (!firstDoc) {
            firstDoc = {
              path: nativePath,
              name: file.name,
              bytes: new Uint8Array(),
              size: file.size,
              zoteroMetadata: zMeta
            };
          }
        } else {
          const buf = new Uint8Array(await file.arrayBuffer());
          if (buf.byteLength === 0) {
            showToast(`"${file.name}" is empty (0 bytes) and cannot be opened.`);
            continue;
          }
          const virtualPath = `web://${file.name}::${file.size}`;
          docBytesCacheRef.current.set(virtualPath, { bytes: buf, fileName: file.name, fileSize: file.size });
          savePdfBytesToDb(virtualPath, file.name, file.size, buf);
          docsToAdd.push({
            filePath: virtualPath,
            fileName: file.name,
            fileSize: file.size,
            ...(zMeta?.title ? { title: zMeta.title } : {}),
            ...(zMeta ? { zoteroMetadata: zMeta } : {}),
            ...(detectedFolderName && zMeta ? { zoteroCollection: detectedFolderName } : {})
          });
          if (!firstDoc) {
            firstDoc = {
              path: virtualPath,
              name: file.name,
              bytes: buf,
              size: file.size,
              zoteroMetadata: zMeta
            };
          }
        }
      }

      addDocsToLibrary(docsToAdd);
      if (firstDoc) {
        if (firstDoc.bytes.byteLength > 0) {
          await loadDocumentState(
            firstDoc.path,
            firstDoc.name,
            firstDoc.bytes,
            firstDoc.size,
            firstDoc.zoteroMetadata,
            detectedFolderName && firstDoc.zoteroMetadata ? detectedFolderName : undefined
          );
        } else {
          await loadDocumentByPath(
            firstDoc.path,
            firstDoc.name,
            firstDoc.zoteroMetadata,
            detectedFolderName && firstDoc.zoteroMetadata ? detectedFolderName : undefined
          );
        }
      }
      if (docsToAdd.length > 1) {
        setShowLeftSidebar(true);
        setLeftTab('files');
        const withZoteroCount = zoteroByFile.size;
        showToast(
          withZoteroCount > 0
            ? `Loaded ${docsToAdd.length} PDFs (${withZoteroCount} with Zotero metadata)`
            : `Loaded ${docsToAdd.length} PDFs`
        );
      }
    },
    [addDocsToLibrary, loadDocumentByPath, loadDocumentState, showToast]
  );

  const importZoteroItems = useCallback(
    async (
      items: ZoteroLibraryItem[],
      options?: {
        collectionName?: string;
        webCredentials?: { userId: string; apiKey: string };
        onProgress?: (done: number, total: number, currentTitle: string) => void;
      }
    ) => {
      const importable = items.filter((it) => Boolean(it.pdfPath || it.pdfFile || it.pdfAttachmentKey));
      if (importable.length === 0) {
        showToast('No PDF attachments found to import in this selection.');
        return 0;
      }

      const docsToAdd: any[] = [];
      let firstOpen: {
        path: string;
        fileName: string;
        bytes: Uint8Array | null;
        size: number;
        zoteroMetadata: ZoteroMetadata;
        collectionName?: string;
      } | null = null;

      let failedDownloads = 0;

      for (let i = 0; i < importable.length; i++) {
        const item = importable[i];
        options?.onProgress?.(i, importable.length, item.title || item.pdfFileName || 'paper');
        const zMeta = sanitizeZoteroMetadata({
          ...item,
          collections:
            item.collections && item.collections.length > 0
              ? item.collections
              : options?.collectionName
              ? [options.collectionName]
              : undefined
        });
        if (!zMeta) continue;

        const folderLabel = options?.collectionName || zMeta.collections?.[0];
        let resolvedPath: string | null = item.pdfPath || null;
        let resolvedBytes: Uint8Array | null = null;
        let resolvedFileName = item.pdfFileName || (resolvedPath ? getBaseName(resolvedPath) : `${item.key}.pdf`);
        let resolvedSize = 0;

        try {
          if (item.pdfFile) {
            const nativePath = (item.pdfFile as any).path;
            if (nativePath && (window as any).smartReader?.openPdfHandle) {
              resolvedPath = nativePath;
              resolvedFileName = item.pdfFile.name;
              resolvedSize = item.pdfFile.size;
            } else {
              const buf = new Uint8Array(await item.pdfFile.arrayBuffer());
              if (buf.byteLength === 0) continue;
              resolvedBytes = buf;
              resolvedSize = buf.byteLength;
              resolvedFileName = item.pdfFile.name;
              resolvedPath = `web://zotero-${item.key}::${item.pdfFile.name}::${buf.byteLength}`;
              docBytesCacheRef.current.set(resolvedPath, {
                bytes: buf,
                fileName: resolvedFileName,
                fileSize: buf.byteLength
              });
              savePdfBytesToDb(resolvedPath, resolvedFileName, buf.byteLength, buf);
            }
          } else if (!resolvedPath && item.pdfAttachmentKey) {
            const el = (window as any).smartReader;
            const userId = options?.webCredentials?.userId || config?.zotero?.userId || '';
            const apiKey = options?.webCredentials?.apiKey || config?.zotero?.apiKey || '';
            if (el?.downloadZoteroWebPdf) {
              const dl = await el.downloadZoteroWebPdf({
                userId,
                apiKey,
                attachmentKey: item.pdfAttachmentKey,
                fileName: resolvedFileName
              });
              if (dl?.pdfPath) {
                resolvedPath = dl.pdfPath;
                resolvedFileName = dl.fileName || resolvedFileName;
                resolvedSize = dl.fileSize || 0;
              }
            } else {
              const resp = await fetch('/api/zotero/web/file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userId,
                  apiKey,
                  attachmentKey: item.pdfAttachmentKey
                })
              });
              if (!resp.ok) {
                failedDownloads += 1;
                continue;
              }
              const buf = new Uint8Array(await resp.arrayBuffer());
              if (buf.byteLength === 0) {
                failedDownloads += 1;
                continue;
              }
              resolvedBytes = buf;
              resolvedSize = buf.byteLength;
              resolvedPath = `web://zotero-${item.key}::${resolvedFileName}::${buf.byteLength}`;
              docBytesCacheRef.current.set(resolvedPath, {
                bytes: buf,
                fileName: resolvedFileName,
                fileSize: buf.byteLength
              });
              savePdfBytesToDb(resolvedPath, resolvedFileName, buf.byteLength, buf);
            }
          }
        } catch {
          failedDownloads += 1;
          continue;
        }

        if (!resolvedPath) continue;

        docsToAdd.push({
          filePath: resolvedPath,
          fileName: resolvedFileName,
          fileSize: resolvedSize,
          title: zMeta.title,
          zoteroMetadata: zMeta,
          ...(folderLabel ? { zoteroCollection: folderLabel } : {})
        });

        if (!firstOpen) {
          firstOpen = {
            path: resolvedPath,
            fileName: resolvedFileName,
            bytes: resolvedBytes,
            size: resolvedSize,
            zoteroMetadata: zMeta,
            collectionName: folderLabel
          };
        }
      }

      options?.onProgress?.(importable.length, importable.length, 'Done');

      if (docsToAdd.length === 0) {
        showToast(
          failedDownloads > 0
            ? 'Could not download Zotero PDFs. Ensure PDF file syncing is enabled in Zotero or use Local Zotero / Export Folder.'
            : 'No readable PDFs were imported.'
        );
        return 0;
      }

      addDocsToLibrary(docsToAdd);
      if (firstOpen) {
        if (firstOpen.bytes && firstOpen.bytes.byteLength > 0) {
          await loadDocumentState(
            firstOpen.path,
            firstOpen.fileName,
            firstOpen.bytes,
            firstOpen.size,
            firstOpen.zoteroMetadata,
            firstOpen.collectionName
          );
        } else {
          await loadDocumentByPath(
            firstOpen.path,
            firstOpen.fileName,
            firstOpen.zoteroMetadata,
            firstOpen.collectionName
          );
        }
      }

      setShowLeftSidebar(true);
      if (docsToAdd.length > 1) {
        setLeftTab('files');
        const folderMsg = options?.collectionName ? ` from "${options.collectionName}"` : '';
        const failSuffix = failedDownloads > 0 ? ` (${failedDownloads} unavailable)` : '';
        showToast(`Imported ${docsToAdd.length} papers${folderMsg} with Zotero metadata${failSuffix}`);
      } else {
        setLeftTab('info');
        showToast(`Imported from Zotero: ${docsToAdd[0].title}`);
      }
      return docsToAdd.length;
    },
    [addDocsToLibrary, config?.zotero?.apiKey, config?.zotero?.userId, loadDocumentByPath, loadDocumentState, showToast]
  );

  const handleOpenFileDialog = useCallback(async () => {
    const el = (window as any).smartReader;
    if (el?.openPdfDialog) {
      const res = await el.openPdfDialog();
      if (res?.files?.length > 0) {
        addDocsToLibrary(res.files);
        loadDocumentByPath(res.files[0].filePath, res.files[0].fileName);
        if (res.files.length > 1) {
          setShowLeftSidebar(true);
          setLeftTab('files');
        }
      }
      return;
    }
    fileInputRef.current?.click();
  }, [addDocsToLibrary, loadDocumentByPath]);

  const handleOpenFolderDialog = useCallback(async () => {
    const el = (window as any).smartReader;
    if (el?.openFolderDialog) {
      const res = await el.openFolderDialog();
      if (res?.files?.length > 0) {
        addDocsToLibrary(res.files);
        loadDocumentByPath(res.files[0].filePath, res.files[0].fileName);
        setShowLeftSidebar(true);
        setLeftTab('files');
        showToast(`Loaded ${res.files.length} PDFs from folder`);
      } else if (res) {
        showToast('No PDF files found in selected folder');
      }
      return;
    }
    folderInputRef.current?.click();
  }, [addDocsToLibrary, loadDocumentByPath, showToast]);

  const handleOpenSamplePaper = useCallback(async () => {
    try {
      await loadDocumentByPath('web://sample-paper', 'Adaptive_Attention_Scaling.pdf');
      setShowLeftSidebar(true);
      setLeftTab('toc');
    } catch (err) {
      logFailure('Sample paper load', err);
      showToast('Could not load sample paper');
    }
  }, [loadDocumentByPath, showToast]);

  const handleDropPdfFile = useCallback(
    (file: File) => {
      openBrowserFiles([file]);
    },
    [openBrowserFiles]
  );

  useEffect(() => {
    setPageInput(String(currentPage));
    if (filePath) {
      setOpenDocs((prev) => prev.map((doc) => (doc.filePath === filePath ? { ...doc, lastPage: currentPage } : doc)));
    }
  }, [currentPage, filePath]);

  const closeDocumentTab = (targetPath: string) => {
    const index = openDocs.findIndex((doc) => doc.filePath === targetPath);
    const remaining = openDocs.filter((doc) => doc.filePath !== targetPath);
    setOpenDocs(remaining);
    if (targetPath !== filePath) return;
    const next = remaining[Math.min(index, remaining.length - 1)];
    if (next) {
      loadDocumentByPath(next.filePath, next.fileName);
    } else {
      documentRequestRef.current += 1;
      setFilePath(null);
      setPdfBytes(null);
      setFileName('');
      setNumPages(0);
      setAnalysis(null);
      setAnnotations([]);
      setMessages([]);
      setMemory(null);
      setCurrentPage(1);
    }
  };

  // Cross-platform keyboard shortcuts (Ctrl on Windows/Linux, Cmd on macOS)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenFileDialog();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setShowLeftSidebar((v) => !v);
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowLeftSidebar(true);
        setLeftTab('search');
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        setShowChat((v) => !v);
      } else if (!inInput && e.key.toLowerCase() === 's' && !mod && !e.altKey) {
        setSnipMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleOpenFileDialog]);

  // Resizer for right AI chat panel
  useEffect(() => {
    if (!isResizing) return;
    const onMouseMove = (e: MouseEvent) => {
      const nextWidth = Math.min(680, Math.max(300, window.innerWidth - e.clientX));
      setChatWidth(nextWidth);
    };
    const onMouseUp = () => setIsResizing(false);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isResizing]);

  const activeProviderId = config?.provider || 'gemini';
  const activeProviderMeta = getProviderMeta(activeProviderId);
  const activeModelName = config?.providers?.[activeProviderId]?.model || activeProviderMeta.defaultModel;

  const sendToAI = async ({
    prompt,
    quoteText,
    imageBase64,
    page,
    pageContext,
    highlightAnnotation,
    modeOverride,
    depthOverride,
    socraticAction,
    socraticHintLevelOverride
  }: any) => {
    const activeMode = modeOverride || explanationMode;
    const activeDepth = depthOverride || explanationDepth;
    const modeObj = modesData.modes.find((m) => m.id === activeMode) || modesData.modes[0];

    const userMsgId = `u-${Date.now()}`;
    const userMsg = {
      id: userMsgId,
      role: 'user',
      text: prompt,
      quoteText: quoteText || null,
      imageBase64: imageBase64 || null,
      page: page || currentPage,
      pageContext: pageContext || '',
      mode: activeMode,
      modeLabel: modeObj.label,
      depth: activeDepth,
      paperTitle: analysis?.metadata?.title || fileName
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setShowChat(true);
    setIsLoading(true);

    let savedAnnotationId: string | null = null;
    if (highlightAnnotation) {
      savedAnnotationId = `ann-${Date.now()}`;
      const newAnn = {
        id: savedAnnotationId,
        page: highlightAnnotation.page,
        rects: highlightAnnotation.rects,
        color: highlightAnnotation.color || 'yellow',
        text: quoteText || '',
        imageBase64: imageBase64 || null,
        note: prompt || '',
        createdAt: new Date().toISOString()
      };
      persistAnnotations([...annotations, newAnn]);
    }

    try {
      const combinedQuery = [prompt, quoteText].filter(Boolean).join(' ').slice(0, 600);
      const retrievedPassages = ragIndexRef.current
        ? queryPaperRag(ragIndexRef.current, combinedQuery, 8)
        : [];
      const fullPaperDoc = buildFullPaperContext(extractedPagesRef.current, analysis, {
        provider: activeProviderId,
        currentPage: page || currentPage
      });
      const matchedReferences = matchRelevantReferences(
        analysis?.references,
        prompt,
        quoteText || ''
      );
      const figureContext =
        imageBase64 && extractedPagesRef.current.length > 0
          ? extractFigureContextFromPages(extractedPagesRef.current, page || currentPage, prompt)
          : null;
      const webSearchAllowedByPrivacy =
        config?.privacy?.processingMode !== 'local-only' &&
        config?.privacy?.allowCloudRequests !== false;

      const res = await bridge.askAI({
        filePath,
        paperTitle: analysis?.metadata?.title || fileName,
        prompt,
        quoteText,
        imageBase64,
        page: page || currentPage,
        pageContext,
        fullPaperContext: fullPaperDoc.text || undefined,
        mode: activeMode,
        depth: activeDepth,
        webSearch: webSearchEnabled && webSearchAllowedByPrivacy,
        retrievedPassages,
        matchedReferences,
        figureContext,
        socraticDifficulty: socraticState.difficulty,
        socraticHintLevel:
          socraticHintLevelOverride !== undefined ? socraticHintLevelOverride : socraticState.hintLevel,
        socraticAction,
        socraticHasResponse: activeMode === 'socratic' && messages.length > 0 && !socraticAction,
        history: messages.slice(-12)
      });

      const assistantMsgId = `a-${Date.now()}`;
      const displayAnswer = res.answer.replace(/\s*\[\[SR_PERFORMANCE:(correct|partial|incorrect)\]\]\s*/gi, '').trim();

      setMessages((prev) => [
        ...prev,
        {
          id: assistantMsgId,
          role: 'assistant',
          text: displayAnswer,
          providerName: activeProviderMeta.name,
          modeLabel: modeObj.label,
          page: page || currentPage,
          sources: res.sources || retrievedPassages,
          webSources: res.webSources || []
        }
      ]);

      if (savedAnnotationId) {
        setAnnotations((prev) =>
          prev.map((a) => (a.id === savedAnnotationId ? { ...a, messageId: assistantMsgId } : a))
        );
      }
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          isError: true,
          text: err?.message || 'Failed to get AI response.'
        }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFloatingSubmitAI = (prompt: string, color: string, chosenMode: string, chosenDepth: string) => {
    if (!activeSelection) return;
    const sel = activeSelection;
    setActiveSelection(null);
    window.getSelection()?.removeAllRanges();

    sendToAI({
      prompt,
      quoteText: sel.type === 'text' ? sel.text : null,
      imageBase64: sel.type === 'image' ? sel.imageBase64 : null,
      page: sel.page,
      pageContext: sel.pageContext,
      modeOverride: chosenMode,
      depthOverride: chosenDepth,
      highlightAnnotation: {
        page: sel.page,
        rects: sel.rects,
        color
      }
    });
  };

  const handleSendAnnotationToNotebook = async (ann: any) => {
    const titleBase = (ann.note || ann.text || '').trim().slice(0, 68);
    const res = await bridge.upsertNote({
      title: titleBase || `${analysis?.metadata?.title || fileName || 'Paper'} Highlight (p.${ann.page || currentPage})`,
      excerpt: ann.text || '',
      explanation: ann.note || '',
      sourceDoc: analysis?.metadata?.title || fileName,
      sourcePath: filePath || '',
      page: ann.page || currentPage,
      tags: ['highlight']
    });
    if (res?.saved?.id) {
      setNotebookInitialNoteId(res.saved.id);
    }
    setShowNotebook(true);
    showToast(res?.deduplicated ? 'Opened existing note in Notebook' : 'Sent highlight to Research Notebook');
  };

  const handleSaveAnnotationOnly = async ({
    note,
    color,
    sendToNotebook = false
  }: {
    note: string;
    color: string;
    sendToNotebook?: boolean;
  }) => {
    if (!activeSelection) return;
    const sel = activeSelection;
    setActiveSelection(null);
    window.getSelection()?.removeAllRanges();

    const newAnn = {
      id: `ann-${Date.now()}`,
      page: sel.page,
      rects: sel.rects || [],
      color: color || 'yellow',
      text: sel.type === 'text' ? sel.text : '',
      imageBase64: sel.type === 'image' ? sel.imageBase64 : null,
      note: note || '',
      createdAt: new Date().toISOString()
    };
    persistAnnotations([...annotations, newAnn]);
    setShowLeftSidebar(true);
    setLeftTab('annotations');
    if (sendToNotebook) {
      await handleSendAnnotationToNotebook(newAnn);
    }
  };

  const handleFollowUp = (prompt: string) => {
    if (explanationMode === 'socratic') {
      setSocraticState((prev: any) => {
        const next = { ...prev, hintLevel: 0 };
        if (filePath && memory?.memoryEnabled !== false) persistMemory({ socraticSession: next });
        return next;
      });
    }
    sendToAI({ prompt, page: currentPage });
  };

  const handleSocraticAction = (action: string) => {
    if (action === 'hint') {
      const nextLevel = (socraticState.hintLevel || 0) + 1;
      const next = { ...socraticState, hintLevel: nextLevel };
      setSocraticState(next);
      if (filePath && memory?.memoryEnabled !== false) persistMemory({ socraticSession: next });
      sendToAI({
        prompt: `Please give me hint level ${nextLevel} without revealing the full solution.`,
        page: currentPage,
        modeOverride: 'socratic',
        socraticAction: 'hint',
        socraticHintLevelOverride: nextLevel
      });
    } else if (action === 'reveal') {
      sendToAI({
        prompt: 'Please reveal the full explanation now.',
        page: currentPage,
        modeOverride: 'socratic',
        socraticAction: 'reveal'
      });
    } else if (action === 'assess') {
      sendToAI({
        prompt: 'Please provide a final assessment of my understanding from this Socratic session.',
        page: currentPage,
        modeOverride: 'socratic',
        socraticAction: 'assess'
      });
    }
  };

  const handleJumpToPage = (pageNum: number) => {
    const clamped = Math.max(1, Math.min(numPages || 1, pageNum));
    setCurrentPage(clamped);
    scrollToPageRef.current?.(clamped);
  };

  const handleClickAnnotation = (ann: any) => {
    if (ann.messageId) {
      if (!showChat) setShowChat(true);
      setTimeout(() => {
        const el = messageRefs.current.get(ann.messageId);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 50);
    } else {
      setShowLeftSidebar(true);
      setLeftTab('annotations');
    }
  };

  const handleRunSearch = async (query: string) => {
    if (!pdfDocRef.current || !query.trim()) return;
    setIsSearching(true);
    try {
      const results = await searchPdfPages(pdfDocRef.current, extractedPagesRef.current, query);
      setSearchResults(results);
      if (results.length > 0) {
        handleJumpToPage(results[0].page);
      }
    } catch (err) {
      logFailure('PDF search', err);
    } finally {
      setIsSearching(false);
    }
  };

  const handleRunPageOcr = async (pageNum: number) => {
    const el = (window as any).smartReader;
    if (!filePath || !el?.getPageText) return;
    setOcrLoading(true);
    try {
      const res = await el.getPageText({ filePath, page: pageNum, ocr: true });
      if (res?.text) {
        setShowChat(true);
        setMessages((prev) => [
          ...prev,
          {
            id: `ocr-${Date.now()}`,
            role: 'assistant',
            providerName: 'Local OCR',
            page: pageNum,
            text: `**OCR Extracted Text (Page ${pageNum}):**\n\n${res.text}`
          }
        ]);
      }
    } catch (err) {
      logFailure('OCR', err);
    } finally {
      setOcrLoading(false);
    }
  };

  const handleSaveSettings = async (newCfg: Partial<AppConfig>) => {
    const saved = await bridge.saveConfig(newCfg);
    setConfig(saved);
    if (saved.privacy?.autoDeleteScreenshots !== false) {
      setMessages((prev) => prev.map(({ imageBase64: _img, ...message }) => message));
      setAnnotations((prev) => prev.map(({ imageBase64: _img, ...annotation }) => annotation));
      setActiveSelection((prev: any) => (prev?.imageBase64 ? null : prev));
    }
    setShowSettings(false);
    const savedProvider = saved.provider || 'gemini';
    const savedProviderMeta = getProviderMeta(savedProvider);
    const suffix = saved.providers?.[savedProvider]?.apiKeySuffix;
    showToast(
      suffix
        ? `Saved ${savedProviderMeta.name} settings (key …${suffix})`
        : `Saved ${savedProviderMeta.name} settings`
    );
  };

  const handleDeleteConversations = async () => {
    await bridge.deleteSavedConversations();
    setMessages([]);
    if (filePath) persistMemory({ conversations: [], socraticSession: null }, true);
    showToast('Saved conversations deleted');
  };

  const handleDeleteDocumentData = async (doc: any) => {
    await bridge.deleteDocumentData(doc.filePath);
    deletePdfBytesFromDb(doc.filePath);
    docBytesCacheRef.current.delete(doc.filePath);
    setOpenDocs((prev) => prev.filter((item) => item.filePath !== doc.filePath));
    if (doc.filePath === filePath) {
      setFilePath(null);
      setPdfBytes(null);
      setFileName('');
      setAnalysis(null);
      setAnnotations([]);
      setMessages([]);
      setMemory(null);
      setNumPages(0);
    }
    showToast('Local document data deleted');
    return true;
  };

  const handleUpdateTitle = (newTitle: string) => {
    setAnalysis((prev) =>
      prev
        ? {
            ...prev,
            metadata: {
              ...prev.metadata,
              title: newTitle,
              titleSource: 'user edited',
              titleConfidence: 'high'
            }
          }
        : prev
    );
    if (filePath) {
      setOpenDocs((prev) => prev.map((d) => (d.filePath === filePath ? { ...d, title: newTitle } : d)));
    }
    showToast('Paper title updated');
  };

  const hasDoc = Boolean(filePath || pdfBytes);

  return (
    <div className="app-shell">
      {/* Hidden browser file/folder pickers for universal Windows/macOS/Linux web support */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) openBrowserFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        accept=".pdf,application/pdf"
        webkitdirectory=""
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files?.length) openBrowserFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <header className="toolbar">
        <div className="toolbar-group">
          <button
            className={`btn btn-icon ${showLeftSidebar ? 'btn-active' : ''}`}
            onClick={() => setShowLeftSidebar((v) => !v)}
            title={`Toggle Document Sidebar (${MOD_LABEL}+B)`}
          >
            {showLeftSidebar ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>

          <div className="brand">
            <div className="brand-badge">
              <img src="./assets/aistudio/logo_smart-reader_72aa3db6.jpeg" alt="Smart Reader" />
            </div>
            <span>Smart Reader</span>
          </div>

          <button className="btn" onClick={handleOpenFileDialog} title={`Open PDF(s) (${MOD_LABEL}+O)`}>
            <FolderOpen size={14} />
            <span>Open PDF(s)</span>
          </button>

          <button className="btn" onClick={handleOpenFolderDialog} title="Open folder of PDFs">
            <FolderTree size={14} />
            <span>Folder</span>
          </button>

          {!hasDoc && (
            <button className="btn" onClick={handleOpenSamplePaper} title="Load built-in scientific sample PDF">
              <BookOpen size={14} />
              <span>Sample Paper</span>
            </button>
          )}

          {fileName && (
            <span className="file-pill" title={analysis?.metadata?.title || fileName}>
              {analysis?.metadata?.title || fileName}
            </span>
          )}
        </div>

        <div className="toolbar-group">
          <button
            className={`btn ${!snipMode ? 'btn-active' : ''}`}
            onClick={() => setSnipMode(false)}
            title="Highlight text to ask AI or annotate"
          >
            <Highlighter size={14} />
            <span>Text</span>
          </button>
          <button
            className={`btn ${snipMode ? 'btn-active' : ''}`}
            onClick={() => setSnipMode((v) => !v)}
            title="Drag box over equations or figures (S or Shift+Drag)"
          >
            <Crop size={14} />
            <span>Area Snip</span>
          </button>

          <div className="divider-v" />

          <button
            className="btn btn-icon"
            disabled={!hasDoc || currentPage <= 1}
            onClick={() => handleJumpToPage(currentPage - 1)}
            title="Previous page"
          >
            <ChevronLeft size={15} />
          </button>
          <div className="page-indicator">
            <input
              className="page-input"
              value={pageInput}
              disabled={!hasDoc}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const p = Number.parseInt(pageInput, 10);
                  if (!Number.isNaN(p)) handleJumpToPage(p);
                }
              }}
            />
            <span>/ {numPages || '—'}</span>
          </div>
          <button
            className="btn btn-icon"
            disabled={!hasDoc || currentPage >= numPages}
            onClick={() => handleJumpToPage(currentPage + 1)}
            title="Next page"
          >
            <ChevronRight size={15} />
          </button>

          <div className="divider-v" />

          <button
            className="btn btn-icon"
            disabled={!hasDoc || scale <= 0.6}
            onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
            title="Zoom out"
          >
            <ZoomOut size={15} />
          </button>
          <span style={{ fontSize: 12, color: '#9aa4b8', minWidth: 42, textAlign: 'center' }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            className="btn btn-icon"
            disabled={!hasDoc || scale >= 2.6}
            onClick={() => setScale((s) => Math.min(2.6, +(s + 0.15).toFixed(2)))}
            title="Zoom in"
          >
            <ZoomIn size={15} />
          </button>
        </div>

        <div className="toolbar-group">
          <div className="tools-menu-wrap">
            <button
              className={`btn ${showTools ? 'btn-active' : ''}`}
              onClick={() => setShowTools((v) => !v)}
              aria-expanded={showTools}
            >
              <Wrench size={14} />
              <span>Tools</span>
            </button>
            {showTools && (
              <div className="tools-menu" role="menu" aria-label="Research tools">
                <button
                  role="menuitem"
                  disabled={!filePath}
                  onClick={() => {
                    setShowPaperSummary(true);
                    setShowTools(false);
                  }}
                >
                  <FileText size={15} />
                  Paper Summary
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setNotebookInitialNoteId(null);
                    setShowNotebook(true);
                    setShowTools(false);
                  }}
                >
                  <NotebookPen size={15} />
                  Research Notebook
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowZotero(true);
                    setShowTools(false);
                  }}
                >
                  <Library size={15} />
                  Zotero Library
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowKB(true);
                    setShowTools(false);
                  }}
                >
                  <Database size={15} />
                  Knowledge Base
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowStudy(true);
                    setShowTools(false);
                  }}
                >
                  <GraduationCap size={15} />
                  Study Cards
                </button>
                <button
                  role="menuitem"
                  disabled={!filePath}
                  onClick={() => {
                    setShowPrerequisites(true);
                    setShowTools(false);
                  }}
                >
                  <Layers size={15} />
                  Prerequisites
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setShowSettings(true);
                    setShowTools(false);
                  }}
                >
                  <Settings size={15} />
                  {activeProviderMeta.name} Settings
                </button>
              </div>
            )}
          </div>
          <button
            className={`btn ${showChat ? 'btn-active' : ''}`}
            onClick={() => setShowChat((v) => !v)}
            title={`Toggle AI Assistant Panel (${MOD_LABEL}+\\)`}
          >
            {showChat ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            <span>AI</span>
          </button>
        </div>
      </header>

      {openDocs.length > 0 && (
        <nav className="paper-tabs" aria-label="Open papers">
          {openDocs.map((doc) => (
            <div key={doc.filePath} className={`paper-tab ${filePath === doc.filePath ? 'active' : ''}`}>
              <button
                className="paper-tab-open"
                onClick={() => filePath !== doc.filePath && loadDocumentByPath(doc.filePath, doc.fileName)}
                title={doc.title || doc.filePath}
              >
                <span className="paper-tab-title">{doc.title || doc.fileName}</span>
                {Number.isFinite(doc.lastPage) && doc.lastPage > 1 && <small>p. {doc.lastPage}</small>}
              </button>
              <button
                className="paper-tab-close"
                onClick={() => closeDocumentTab(doc.filePath)}
                title={`Close ${doc.fileName}`}
                aria-label={`Close ${doc.fileName}`}
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <button className="paper-tab-new" onClick={handleOpenFileDialog} title="Open another paper">
            <span>+</span>
          </button>
        </nav>
      )}

      <main className="workspace" onMouseDown={() => setActiveSelection(null)}>
        {showLeftSidebar && (
          <DocumentSidebar
            activeTab={leftTab}
            onTabChange={setLeftTab}
            openDocs={openDocs}
            activeFilePath={filePath}
            onSelectDoc={(doc) => loadDocumentByPath(doc.filePath, doc.fileName, doc.zoteroMetadata, doc.zoteroCollection)}
            onRemoveDoc={closeDocumentTab}
            onOpenFolderDialog={handleOpenFolderDialog}
            onOpenZotero={() => setShowZotero(true)}
            analysis={analysis}
            isAnalyzing={isAnalyzing}
            onUpdateTitle={handleUpdateTitle}
            annotations={annotations}
            onJumpToPage={handleJumpToPage}
            onDeleteAnnotation={(id) => persistAnnotations(annotations.filter((a) => a.id !== id))}
            onUpdateAnnotationNote={(id, note) =>
              persistAnnotations(annotations.map((a) => (a.id === id ? { ...a, note } : a)))
            }
            onSendAnnotationToNotebook={handleSendAnnotationToNotebook}
            onToast={showToast}
            searchResults={searchResults}
            isSearching={isSearching}
            onRunSearch={handleRunSearch}
            onClearSearch={() => setSearchResults([])}
            onRunPageOcr={handleRunPageOcr}
            currentPage={currentPage}
            ocrLoading={ocrLoading}
            memory={memory}
            totalPages={numPages}
            onToggleMemory={(enabled) => persistMemory({ memoryEnabled: enabled }, true)}
            onUpdateMemory={(patch) => persistMemory(patch, true)}
            onClearMemory={async () => {
              if (filePath) await bridge.clearMemory(filePath);
              setMemory({
                memoryEnabled: true,
                lastPage: 1,
                maxPageReached: 1,
                sectionsVisited: [],
                unresolvedQuestions: [],
                difficultConcepts: [],
                personalNotes: [],
                conversations: []
              });
              setShowResumeBanner(false);
            }}
            onVerifyPaperAI={handleVerifyPaperAI}
            isVerifyingPaper={isVerifyingPaper}
          />
        )}

        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
          {showResumeBanner && memory && (
            <div className="resume-banner">
              <div className="resume-text">
                <strong>Welcome back!</strong> Stopped at <strong>Page {memory.lastPage || 1}</strong>
                {numPages ? ` (${Math.round(((memory.maxPageReached || 1) / numPages) * 100)}% read)` : ''}
                {memory.sectionsVisited?.length ? ` · ${memory.sectionsVisited.length} sections visited` : ''}
                {memory.unresolvedQuestions?.length ? ` · ${memory.unresolvedQuestions.length} unresolved questions` : ''}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="btn btn-primary"
                  style={{ height: 26, fontSize: 12 }}
                  onClick={() => {
                    handleJumpToPage(memory.lastPage || 1);
                    setShowResumeBanner(false);
                  }}
                >
                  Resume Page {memory.lastPage || 1}
                </button>
                <button
                  className="btn"
                  style={{ height: 26, fontSize: 12 }}
                  onClick={() => setShowResumeBanner(false)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <PdfViewer
            filePath={filePath}
            pdfBytes={pdfBytes}
            scale={scale}
            snipMode={snipMode}
            annotations={annotations}
            searchMatches={searchResults}
            onLoadedDoc={handlePdfLoaded}
            onPageChange={setCurrentPage}
            initialJumpPage={initialJumpPage}
            onSelectHighlight={setActiveSelection}
            onClickAnnotation={handleClickAnnotation}
            onOpenFileDialog={handleOpenFileDialog}
            onOpenFolderDialog={handleOpenFolderDialog}
            onOpenSamplePaper={handleOpenSamplePaper}
            openDocs={openDocs}
            onSelectDoc={(doc) => loadDocumentByPath(doc.filePath, doc.fileName)}
            onDropPdfFile={handleDropPdfFile}
            scrollToPageRef={scrollToPageRef}
          />
        </div>

        {showChat && (
          <>
            <div
              className={`resizer ${isResizing ? 'dragging' : ''}`}
              onMouseDown={() => setIsResizing(true)}
            />
            <ChatPanel
              messages={messages}
              isLoading={isLoading}
              providerName={activeProviderMeta.name}
              modelName={activeModelName}
              ragStatus={ragStatus}
              totalPages={numPages}
              fullPaperReady={!isAnalyzing && extractedPagesRef.current.length > 0}
              mode={explanationMode}
              depth={explanationDepth}
              webSearchEnabled={
                webSearchEnabled &&
                config?.privacy?.processingMode !== 'local-only' &&
                config?.privacy?.allowCloudRequests !== false
              }
              webSearchBlockedByPrivacy={
                config?.privacy?.processingMode === 'local-only' ||
                config?.privacy?.allowCloudRequests === false
              }
              onToggleWebSearch={() => {
                setWebSearchEnabled((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('smart_reader_web_search', String(next));
                  } catch {
                    // ignore storage errors
                  }
                  return next;
                });
              }}
              socraticState={socraticState}
              onChangeMode={setExplanationMode}
              onChangeDepth={setExplanationDepth}
              onSocraticChangeDifficulty={(difficulty) => {
                const next = { ...socraticState, difficulty };
                setSocraticState(next);
                if (filePath && memory?.memoryEnabled !== false) persistMemory({ socraticSession: next });
              }}
              onSocraticAction={handleSocraticAction}
              onSendFollowUp={handleFollowUp}
              onClearChat={() => {
                setMessages([]);
                if (filePath) persistMemory({ conversations: [], socraticSession: null }, true);
              }}
              onJumpToPage={handleJumpToPage}
              onSaveMessageToNotebook={async (msg) => {
                const idx = messages.findIndex((m) => m.id === msg.id);
                const prevUser = idx > 0 ? messages[idx - 1] : null;
                const res = await bridge.upsertNote({
                  title: prevUser?.text?.slice(0, 70) || `${fileName || 'Paper'} Explanation`,
                  excerpt: prevUser?.quoteText || '',
                  explanation: msg.text,
                  sourceDoc: analysis?.metadata?.title || fileName,
                  sourcePath: filePath || '',
                  page: msg.page || currentPage,
                  tags: [msg.modeLabel && msg.modeLabel !== 'Default / Auto' ? msg.modeLabel : 'ai-note']
                });
                showToast(res?.deduplicated ? 'Already saved in Notebook' : 'Saved to Research Notebook');
              }}
              onExportMessageToObsidian={(msg) => {
                const idx = messages.findIndex((m) => m.id === msg.id);
                const prevUser = idx > 0 ? messages[idx - 1] : null;
                setObsidianPayload({
                  title: prevUser?.text?.slice(0, 70) || `${fileName || 'Paper'} Note`,
                  sourceDoc: analysis?.metadata?.title || fileName,
                  sourcePath: filePath || '',
                  page: msg.page || currentPage,
                  excerpt: prevUser?.quoteText || '',
                  content: msg.text,
                  tags: ['smart-reader']
                });
              }}
              width={chatWidth}
              registerMessageRef={registerMessageRef}
            />
          </>
        )}

        {showNotebook && notebookDocked && (
          <NotebookModal
            currentDocTitle={analysis?.metadata?.title || fileName}
            currentDocPath={filePath}
            currentPage={currentPage}
            initialNoteId={notebookInitialNoteId}
            isDocked={true}
            onToggleDock={() => setNotebookDocked(false)}
            onJumpToPage={async (page, docPath) => {
              if (docPath && docPath !== filePath) {
                await loadDocumentByPath(docPath);
                setTimeout(() => handleJumpToPage(page), 350);
              } else {
                handleJumpToPage(page);
              }
            }}
            onToast={showToast}
            onSendToObsidian={(payload) => {
              setShowNotebook(false);
              setObsidianPayload(payload);
            }}
            onClose={() => {
              setShowNotebook(false);
              setNotebookInitialNoteId(null);
            }}
          />
        )}
      </main>

      <FloatingAskBox
        selection={activeSelection}
        providerLabel={activeProviderMeta.name.split(' ')[0]}
        mode={explanationMode}
        depth={explanationDepth}
        onChangeMode={setExplanationMode}
        onChangeDepth={setExplanationDepth}
        onSubmitAI={handleFloatingSubmitAI}
        onSaveAnnotation={handleSaveAnnotationOnly}
        onClose={() => setActiveSelection(null)}
      />

      {showSettings && (
        <SettingsModal
          config={config}
          openDocs={openDocs}
          onDeleteConversations={handleDeleteConversations}
          onDeleteDocumentData={handleDeleteDocumentData}
          onSave={handleSaveSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showNotebook && !notebookDocked && (
        <NotebookModal
          currentDocTitle={analysis?.metadata?.title || fileName}
          currentDocPath={filePath}
          currentPage={currentPage}
          initialNoteId={notebookInitialNoteId}
          isDocked={false}
          onToggleDock={() => setNotebookDocked(true)}
          onJumpToPage={async (page, docPath) => {
            if (docPath && docPath !== filePath) {
              await loadDocumentByPath(docPath);
              setTimeout(() => handleJumpToPage(page), 350);
            } else {
              handleJumpToPage(page);
            }
          }}
          onToast={showToast}
          onSendToObsidian={(payload) => {
            setShowNotebook(false);
            setObsidianPayload(payload);
          }}
          onClose={() => {
            setShowNotebook(false);
            setNotebookInitialNoteId(null);
          }}
        />
      )}

      {obsidianPayload && (
        <ObsidianModal
          config={config}
          initialPayload={obsidianPayload}
          onSaveVaultConfig={(obsCfg) => handleSaveSettings({ obsidian: obsCfg })}
          onClose={() => setObsidianPayload(null)}
        />
      )}

      {showZotero && (
        <ZoteroModal
          config={config}
          openedPaths={new Set(openDocs.map((d) => d.filePath))}
          onSaveZoteroConfig={(zCfg) => handleSaveSettings({ zotero: zCfg })}
          onImportPdf={async (item, webCredentials) => {
            const count = await importZoteroItems([item], { webCredentials });
            if (count > 0) setShowZotero(false);
          }}
          onImportFolder={async (items, collectionName, webCredentials, onProgress) => {
            const count = await importZoteroItems(items, { collectionName, webCredentials, onProgress });
            if (count > 0) setShowZotero(false);
          }}
          onClose={() => setShowZotero(false)}
        />
      )}

      {showKB && (
        <KnowledgeBaseModal
          onOpenPaperPage={async (targetPath, page) => {
            await loadDocumentByPath(targetPath);
            setShowKB(false);
            setTimeout(() => handleJumpToPage(page), 350);
          }}
          onSaveMatrixToNotebook={(noteId) => {
            setShowKB(false);
            setNotebookInitialNoteId(noteId);
            setShowNotebook(true);
          }}
          onToast={showToast}
          onClose={() => setShowKB(false)}
        />
      )}

      {showStudy && (
        <StudyModal
          filePath={filePath}
          paperTitle={analysis?.metadata?.title || fileName}
          page={currentPage}
          passages={ragIndexRef.current?.chunks || []}
          onToast={showToast}
          onClose={() => setShowStudy(false)}
        />
      )}

      {showPrerequisites && (
        <PrerequisitesModal
          filePath={filePath}
          analysis={analysis}
          onClose={() => setShowPrerequisites(false)}
        />
      )}

      {showPaperSummary && (
        <PaperSummaryModal
          filePath={filePath}
          paperTitle={analysis?.metadata?.title || fileName}
          authors={analysis?.metadata?.authors || ''}
          numPages={numPages}
          sectionsCount={analysis?.sections?.length || 0}
          isAnalyzing={isAnalyzing}
          providerName={activeProviderMeta.name}
          modelName={activeModelName}
          initialSummary={filePath ? paperSummariesRef.current.get(filePath) || null : null}
          buildFullPaper={() =>
            buildFullPaperContext(extractedPagesRef.current, analysis, {
              provider: activeProviderId,
              currentPage: 1
            })
          }
          onSummaryChange={(draft) => {
            if (!filePath) return;
            if (draft) paperSummariesRef.current.set(filePath, draft);
            else paperSummariesRef.current.delete(filePath);
          }}
          onOpenNoteInNotebook={(noteId) => {
            setShowPaperSummary(false);
            setNotebookInitialNoteId(noteId);
            setShowNotebook(true);
          }}
          onSendToObsidian={(payload) => {
            setShowPaperSummary(false);
            setObsidianPayload(payload);
          }}
          onToast={showToast}
          onClose={() => setShowPaperSummary(false)}
        />
      )}

      {toastMsg && <div className="toast-banner">{toastMsg}</div>}
    </div>
  );
}
