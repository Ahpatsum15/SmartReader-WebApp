import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCollectionTree,
  matchExportedFolderFiles,
  parseBibtexEntries,
  parseCslJsonEntries,
  sanitizeZoteroMetadata,
  type ZoteroCollection,
  type ZoteroLibraryItem
} from '../src/utils/zoteroMetadata.ts';
import { buildApa, buildBibtex, buildRis } from '../src/utils/citations.ts';
import { applyZoteroMetadata, type PdfAnalysisResult } from '../src/utils/pdfAnalyzer.ts';

test('parseBibtexEntries extracts full Zotero fields, file hints, and rawBibtex', () => {
  const bib = `
@article{csiszar1978,
  title = {Broadcast Channels with Confidential Messages},
  author = {Csisz{\\'a}r, Imre and K{\\"o}rner, J{\\'a}nos},
  journaltitle = {IEEE Transactions on Information Theory},
  volume = {24},
  number = {3},
  pages = {339--348},
  year = {1978},
  doi = {10.1109/TIT.1978.1055892},
  publisher = {IEEE},
  url = {https://ieeexplore.ieee.org/document/1055892},
  keywords = {information theory, wiretap channel, secrecy},
  abstract = {We determine the capacity region of broadcast channels with confidential messages.},
  file = {Full Text PDF:files/42/csiszar1978.pdf:application/pdf}
}
`;

  const parsed = parseBibtexEntries(bib);
  assert.equal(parsed.length, 1);
  const { metadata, fileHints } = parsed[0];
  assert.equal(metadata.title, 'Broadcast Channels with Confidential Messages');
  assert.equal(metadata.authors, 'Imre Csiszar, Janos Korner');
  assert.equal(metadata.year, '1978');
  assert.equal(metadata.publication, 'IEEE Transactions on Information Theory');
  assert.equal(metadata.volume, '24');
  assert.equal(metadata.issue, '3');
  assert.equal(metadata.pages, '339–348');
  assert.equal(metadata.doi, '10.1109/TIT.1978.1055892');
  assert.equal(metadata.citeKey, 'csiszar1978');
  assert.equal(metadata.itemType, 'journalArticle');
  assert.deepEqual(metadata.tags, ['information theory', 'wiretap channel', 'secrecy']);
  assert.deepEqual(fileHints, ['files/42/csiszar1978.pdf']);
  assert.ok(metadata.rawBibtex?.startsWith('@article{csiszar1978,'));
});

test('parseCslJsonEntries extracts full Zotero CSL JSON metadata', () => {
  const csl = JSON.stringify([
    {
      id: 'shannon1948',
      type: 'article-journal',
      title: 'A Mathematical Theory of Communication',
      author: [{ given: 'Claude E.', family: 'Shannon' }],
      issued: { 'date-parts': [[1948, 7]] },
      'container-title': 'Bell System Technical Journal',
      volume: '27',
      issue: '3',
      page: '379-423',
      DOI: '10.1002/j.1538-7305.1948.tb01338.x'
    }
  ]);

  const parsed = parseCslJsonEntries(csl);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].metadata.title, 'A Mathematical Theory of Communication');
  assert.equal(parsed[0].metadata.authors, 'Claude E. Shannon');
  assert.equal(parsed[0].metadata.year, '1948');
  assert.equal(parsed[0].metadata.publication, 'Bell System Technical Journal');
  assert.equal(parsed[0].metadata.volume, '27');
  assert.equal(parsed[0].metadata.issue, '3');
  assert.equal(parsed[0].metadata.pages, '379-423');
});

test('buildCollectionTree computes nested hierarchy and recursive PDF counts', () => {
  const collections: ZoteroCollection[] = [
    { id: 1, key: 'ROOT', name: 'Information Theory', parentId: null, parentKey: null },
    { id: 2, key: 'SUB', name: 'Wiretap Channels', parentId: 1, parentKey: 'ROOT' }
  ];
  const items: ZoteroLibraryItem[] = [
    {
      key: 'P1',
      title: 'Paper 1',
      authors: 'Author A',
      collectionIds: [1],
      collectionKeys: ['ROOT'],
      pdfPath: '/tmp/p1.pdf'
    },
    {
      key: 'P2',
      title: 'Paper 2',
      authors: 'Author B',
      collectionIds: [2],
      collectionKeys: ['SUB'],
      pdfAttachmentKey: 'ATT2'
    },
    {
      key: 'P3',
      title: 'Metadata Only',
      authors: 'Author C',
      collectionIds: [2],
      collectionKeys: ['SUB'],
      pdfPath: null
    }
  ];

  const tree = buildCollectionTree(collections, items);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].collection.name, 'Information Theory');
  assert.equal(tree[0].depth, 0);
  assert.equal(tree[0].directCount, 1);
  assert.equal(tree[0].totalCount, 3);
  assert.equal(tree[0].pdfCount, 2);
  assert.equal(tree[1].collection.name, 'Wiretap Channels');
  assert.equal(tree[1].depth, 1);
  assert.equal(tree[1].directCount, 2);
  assert.equal(tree[1].pdfCount, 1);
});

test('matchExportedFolderFiles pairs exported BibTeX entries with PDFs via file hints and fuzzy names', () => {
  const entries = parseBibtexEntries(`
@article{csiszar1978,
  title = {Broadcast Channels with Confidential Messages},
  author = {Imre Csiszar and Janos Korner},
  year = {1978},
  file = {PDF:files/10/csiszar1978.pdf:application/pdf}
}
@inproceedings{vaswani2017,
  title = {Attention Is All You Need},
  author = {Ashish Vaswani and Noam Shazeer},
  year = {2017}
}
`);

  const mkFile = (name: string, rel: string) => {
    const f = new File(['%PDF-1.4'], name, { type: 'application/pdf' });
    Object.defineProperty(f, 'webkitRelativePath', { value: rel });
    return f;
  };

  const files = [
    mkFile('csiszar1978.pdf', 'MyCollection/files/10/csiszar1978.pdf'),
    mkFile('Vaswani_2017_Attention_All_You_Need.pdf', 'MyCollection/Vaswani_2017_Attention_All_You_Need.pdf')
  ];

  const matched = matchExportedFolderFiles(files, entries, 'MyCollection');
  assert.equal(matched.length, 2);
  assert.equal(matched[0].title, 'Broadcast Channels with Confidential Messages');
  assert.equal(matched[0].pdfFile?.name, 'csiszar1978.pdf');
  assert.equal(matched[1].title, 'Attention Is All You Need');
  assert.equal(matched[1].pdfFile?.name, 'Vaswani_2017_Attention_All_You_Need.pdf');
});

test('buildBibtex, buildApa, and buildRis render full Zotero publication metadata', () => {
  const citation = {
    title: 'Broadcast Channels with Confidential Messages',
    authors: 'Imre Csiszar, Janos Korner',
    year: '1978',
    publication: 'IEEE Transactions on Information Theory',
    volume: '24',
    issue: '3',
    pages: '339–348',
    publisher: 'IEEE',
    doi: '10.1109/TIT.1978.1055892',
    itemType: 'journalArticle',
    citeKey: 'csiszar1978'
  };

  const bib = buildBibtex(citation);
  assert.ok(bib.includes('@article{csiszar1978,'));
  assert.ok(bib.includes('journal={IEEE Transactions on Information Theory}'));
  assert.ok(bib.includes('volume={24}'));
  assert.ok(bib.includes('number={3}'));
  assert.ok(bib.includes('pages={339–348}'));

  const apa = buildApa(citation);
  assert.ok(apa.includes('Imre Csiszar, Janos Korner (1978).'));
  assert.ok(apa.includes('IEEE Transactions on Information Theory, 24(3), 339–348.'));
  assert.ok(apa.includes('https://doi.org/10.1109/TIT.1978.1055892'));

  const ris = buildRis(citation);
  assert.ok(ris.includes('TY  - JOUR'));
  assert.ok(ris.includes('JO  - IEEE Transactions on Information Theory'));
  assert.ok(ris.includes('VL  - 24'));
  assert.ok(ris.includes('IS  - 3'));
  assert.ok(ris.includes('SP  - 339'));
  assert.ok(ris.includes('EP  - 348'));
});

test('applyZoteroMetadata overrides heuristic PDF guesses with authoritative Zotero metadata', () => {
  const heuristicAnalysis: PdfAnalysisResult = {
    ok: true,
    abstract: 'Truncated PDF abstract...',
    metadata: {
      title: 'Wrong Heuristic Header Guess',
      titleSource: 'PDF Metadata',
      titleConfidence: 'low',
      authors: 'Garbled OCR Name',
      subject: '',
      keywords: '',
      creator: '',
      producer: '',
      creationDate: '1999',
      doi: '',
      pageCount: 10,
      fileSize: 12345
    },
    toc: [{ title: 'Introduction', page: 1, level: 1, source: 'heading' }],
    sections: [{ title: 'Introduction', page: 1, level: 1, source: 'heading' }],
    references: [],
    mathData: { ok: true, equations: [], theorems: [], symbolDictionary: [] },
    isScanned: false,
    scannedSamplePages: [],
    ocrAvailable: false
  };

  const zoteroMeta = sanitizeZoteroMetadata({
    key: 'ZITEM1',
    itemType: 'journalArticle',
    title: 'Broadcast Channels with Confidential Messages',
    authors: 'Imre Csiszar, Janos Korner',
    year: '1978',
    publication: 'IEEE Transactions on Information Theory',
    volume: '24',
    issue: '3',
    pages: '339-348',
    doi: '10.1109/TIT.1978.1055892',
    abstract: 'Exact Zotero abstract.',
    citeKey: 'csiszar1978',
    collections: ['Information Theory'],
    tags: ['secrecy'],
    notes: ['Key theorem on page 3'],
    source: 'zotero-local'
  });

  const merged = applyZoteroMetadata(heuristicAnalysis, zoteroMeta);
  assert.equal(merged.metadata.fromZotero, true);
  assert.equal(merged.metadata.title, 'Broadcast Channels with Confidential Messages');
  assert.equal(merged.metadata.titleSource, 'Zotero');
  assert.equal(merged.metadata.titleConfidence, 'high');
  assert.equal(merged.metadata.authors, 'Imre Csiszar, Janos Korner');
  assert.equal(merged.metadata.year, '1978');
  assert.equal(merged.metadata.publication, 'IEEE Transactions on Information Theory');
  assert.equal(merged.metadata.volume, '24');
  assert.equal(merged.metadata.issue, '3');
  assert.equal(merged.metadata.pages, '339-348');
  assert.equal(merged.metadata.doi, '10.1109/TIT.1978.1055892');
  assert.equal(merged.abstract, 'Exact Zotero abstract.');
  assert.equal(merged.metadata.citeKey, 'csiszar1978');
  assert.deepEqual(merged.metadata.collections, ['Information Theory']);
  assert.deepEqual(merged.metadata.zoteroNotes, ['Key theorem on page 3']);
  // Preserves PDF structure analysis
  assert.equal(merged.metadata.pageCount, 10);
  assert.equal(merged.sections.length, 1);
});
