const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { NotebookStore } = require('../electron/notebook.cjs');
const obsidian = require('../electron/obsidian.cjs');

test('NotebookStore persistence, deduplication, search, and Markdown export', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-notebook-'));
  try {
    const store = new NotebookStore(tmpDir);
    const first = store.upsertNote({
      title: 'Quantum Relative Entropy',
      excerpt: 'D(\\rho || \\sigma) = Tr(\\rho (\\log \\rho - \\log \\sigma))',
      explanation: 'Measures distinguishability between quantum states $\\rho$ and $\\sigma$.',
      sourceDoc: 'Quantum Info Paper',
      sourcePath: '/tmp/qi.pdf',
      page: 5,
      tags: ['quantum', 'entropy'],
      folder: 'Quantum Info'
    });
    assert.equal(first.deduplicated, false);

    // Duplicate save should be deduplicated
    const dup = store.upsertNote({
      title: 'Quantum Relative Entropy',
      excerpt: 'D(\\rho || \\sigma) = Tr(\\rho (\\log \\rho - \\log \\sigma))',
      explanation: 'Measures distinguishability between quantum states $\\rho$ and $\\sigma$.',
      sourceDoc: 'Quantum Info Paper',
      sourcePath: '/tmp/qi.pdf',
      page: 5
    });
    assert.equal(dup.deduplicated, true);
    assert.equal(store.loadAll().length, 1);

    // Search by query & tag
    const found = store.searchNotes({ query: 'distinguishability', tag: 'quantum' });
    assert.equal(found.length, 1);

    const md = store.toMarkdown(first.note);
    assert.match(md, /# Quantum Relative Entropy/);
    assert.match(md, /\$\$|\\rho/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Obsidian vault validation, frontmatter, and safe overwrite protection', () => {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-vault-'));
  try {
    fs.mkdirSync(path.join(vaultDir, '.obsidian'));
    const valid = obsidian.validateVault(vaultDir);
    assert.equal(valid.valid, true);
    assert.equal(valid.hasObsidianDir, true);

    const md = obsidian.buildObsidianMarkdown({
      title: 'Relative Entropy Note',
      sourceDoc: 'Quantum Info Paper',
      page: 5,
      tags: ['quantum', 'entropy'],
      excerpt: 'D(rho || sigma)',
      content: 'Explanation with $D(\\rho||\\sigma) \\ge 0$.',
      relatedConcepts: ['KL Divergence']
    });
    assert.match(md, /^---\n/);
    assert.match(md, /\[\[KL Divergence\]\]/);

    const firstWrite = obsidian.exportToObsidian({
      vaultPath: vaultDir,
      folder: 'Papers',
      filename: 'Relative Entropy Note',
      markdown: md,
      overwriteMode: 'prompt'
    });
    assert.equal(firstWrite.ok, true);
    assert.equal(firstWrite.action, 'created');

    // Second write with prompt mode must NOT overwrite silently
    const conflict = obsidian.exportToObsidian({
      vaultPath: vaultDir,
      folder: 'Papers',
      filename: 'Relative Entropy Note',
      markdown: md,
      overwriteMode: 'prompt'
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.needsConfirmation, true);

    // Append mode succeeds safely
    const appended = obsidian.exportToObsidian({
      vaultPath: vaultDir,
      folder: 'Papers',
      filename: 'Relative Entropy Note',
      markdown: md,
      overwriteMode: 'append'
    });
    assert.equal(appended.ok, true);
    assert.equal(appended.action, 'appended');
  } finally {
    fs.rmSync(vaultDir, { recursive: true, force: true });
  }
});
