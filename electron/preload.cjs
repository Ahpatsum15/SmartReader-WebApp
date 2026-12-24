const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('smartReader', {
  openPdfDialog: () => ipcRenderer.invoke('dialog:openPdf'),
  openFolderDialog: () => ipcRenderer.invoke('dialog:openFolder'),
  statPdfFile: (filePath) => ipcRenderer.invoke('pdf:statFile', filePath),
  openPdfHandle: (filePath) => ipcRenderer.invoke('pdf:openHandle', filePath),
  readPdfRange: (args) => ipcRenderer.invoke('pdf:readRange', args),
  closePdfHandle: (handleId) => ipcRenderer.invoke('pdf:closeHandle', handleId),

  analyzePdf: (filePath) => ipcRenderer.invoke('pdf:analyze', filePath),
  indexPaperRag: (filePath) => ipcRenderer.invoke('rag:index', filePath),
  extractMath: (filePath) => ipcRenderer.invoke('math:extract', filePath),
  verifyEquation: (args) => ipcRenderer.invoke('math:verify', args),
  getFigureContext: (args) => ipcRenderer.invoke('figure:context', args),
  loadMemory: (filePath) => ipcRenderer.invoke('memory:load', filePath),
  saveMemory: (args) => ipcRenderer.invoke('memory:save', args),
  clearMemory: (filePath) => ipcRenderer.invoke('memory:clear', filePath),
  deleteDocumentData: (filePath) => ipcRenderer.invoke('privacy:deleteDocument', filePath),
  listPrivacyDocuments: () => ipcRenderer.invoke('privacy:listDocuments'),
  deleteSavedConversations: () => ipcRenderer.invoke('privacy:deleteConversations'),

  loadFlashcards: () => ipcRenderer.invoke('flashcards:load'),
  addFlashcards: (cards) => ipcRenderer.invoke('flashcards:add', cards),
  deleteFlashcard: (id) => ipcRenderer.invoke('flashcards:delete', id),
  reviewFlashcard: (args) => ipcRenderer.invoke('flashcards:review', args),
  saveFlashcardSettings: (settings) => ipcRenderer.invoke('flashcards:settings', settings),
  recordAssessment: (entry) => ipcRenderer.invoke('flashcards:assessment', entry),
  exportFlashcards: () => ipcRenderer.invoke('flashcards:export'),
  exportStudyData: () => ipcRenderer.invoke('flashcards:exportData'),
  detectPrerequisites: (filePath) => ipcRenderer.invoke('prerequisites:detect', filePath),
  savePrerequisites: (graph) => ipcRenderer.invoke('prerequisites:save', graph),
  exportPrerequisites: (graph) => ipcRenderer.invoke('prerequisites:export', graph),

  listNotes: () => ipcRenderer.invoke('notebook:list'),
  upsertNote: (args) => ipcRenderer.invoke('notebook:upsert', args),
  deleteNote: (id) => ipcRenderer.invoke('notebook:delete', id),
  searchNotes: (params) => ipcRenderer.invoke('notebook:search', params),
  exportNoteMarkdown: (args) => ipcRenderer.invoke('notebook:exportMarkdown', args),
  exportNotePdf: (args) => ipcRenderer.invoke('notebook:exportPdf', args),

  selectObsidianVault: () => ipcRenderer.invoke('obsidian:selectVault'),
  validateObsidianVault: (vaultPath) => ipcRenderer.invoke('obsidian:validateVault', vaultPath),
  previewObsidianNote: (payload) => ipcRenderer.invoke('obsidian:preview', payload),
  exportObsidianNote: (payload) => ipcRenderer.invoke('obsidian:export', payload),

  detectZoteroLocal: () => ipcRenderer.invoke('zotero:detectLocal'),
  selectZoteroDir: () => ipcRenderer.invoke('zotero:selectDir'),
  listZoteroLocal: (dir) => ipcRenderer.invoke('zotero:listLocal', dir),
  fetchZoteroWeb: (creds) => ipcRenderer.invoke('zotero:fetchWeb', creds),
  downloadZoteroWebPdf: (payload) => ipcRenderer.invoke('zotero:downloadWebPdf', payload),
  exportZoteroNote: (payload) => ipcRenderer.invoke('zotero:exportNote', payload),

  kbListDocs: () => ipcRenderer.invoke('kb:listDocs'),
  kbSearch: (params) => ipcRenderer.invoke('kb:search', params),
  kbRemoveDoc: (sourcePath) => ipcRenderer.invoke('kb:removeDoc', sourcePath),
  kbAsk: (args) => ipcRenderer.invoke('kb:ask', args),
  kbResearch: (args) => ipcRenderer.invoke('kb:research', args),

  getPageText: (args) => ipcRenderer.invoke('pdf:pageText', args),
  searchPdf: (args) => ipcRenderer.invoke('pdf:search', args),

  loadAnnotations: (filePath) => ipcRenderer.invoke('annotations:load', filePath),
  saveAnnotations: (args) => ipcRenderer.invoke('annotations:save', args),
  loadSession: () => ipcRenderer.invoke('session:load'),
  saveSession: (session) => ipcRenderer.invoke('session:save', session),

  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),
  checkCliProvider: (args) => ipcRenderer.invoke('ai:checkCli', args),
  askAI: (payload) => ipcRenderer.invoke('ai:ask', payload),
  verifyPaperWithAI: (payload) => ipcRenderer.invoke('ai:verifyPaper', payload),
  verifyDoi: (doi) => ipcRenderer.invoke('crossref:verify', doi),
  getSamplePaper: () => ipcRenderer.invoke('app:getSamplePaper'),

  onOpenPdfPath: (cb) => {
    const listener = (_event, filePath) => cb(filePath);
    ipcRenderer.on('open-pdf-path', listener);
    return () => ipcRenderer.removeListener('open-pdf-path', listener);
  }
});
