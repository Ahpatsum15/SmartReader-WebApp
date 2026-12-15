const fs = require('fs');
const path = require('path');

function validateVault(vaultPath) {
  if (!vaultPath || !fs.existsSync(vaultPath)) {
    return { valid: false, reason: 'Vault path does not exist.' };
  }
  const stat = fs.statSync(vaultPath);
  if (!stat.isDirectory()) {
    return { valid: false, reason: 'Vault path is not a directory.' };
  }
  const hasObsidianDir = fs.existsSync(path.join(vaultPath, '.obsidian'));
  return {
    valid: true,
    hasObsidianDir,
    vaultName: path.basename(vaultPath),
    warning: hasObsidianDir ? null : 'Folder does not contain a .obsidian directory, but can still be used as a Markdown vault.'
  };
}

function sanitizeFileName(name) {
  return (name || 'Smart Reader Note')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function buildObsidianMarkdown({
  title,
  sourceDoc,
  sourcePath,
  page,
  tags = [],
  excerpt = '',
  content = '',
  relatedConcepts = [],
  paperNoteLink = ''
}) {
  const cleanTags = Array.from(new Set(tags.map((t) => String(t).trim()).filter(Boolean)));
  const frontmatter = [
    '---',
    `title: "${(title || 'Research Note').replace(/"/g, '\\"')}"`,
    `source: "${(sourceDoc || '').replace(/"/g, '\\"')}"`,
    sourcePath ? `source_path: "${sourcePath.replace(/"/g, '\\"')}"` : null,
    page ? `page: ${page}` : null,
    `created: "${new Date().toISOString()}"`,
    cleanTags.length > 0 ? `tags: [${cleanTags.map((t) => `"${t}"`).join(', ')}]` : 'tags: ["smart-reader"]',
    '---'
  ]
    .filter(Boolean)
    .join('\n');

  const sections = [frontmatter, '', `# ${title || 'Research Note'}`];

  if (paperNoteLink) {
    sections.push('', `**Paper Note**: [[${paperNoteLink}]]${page ? ` (Page ${page})` : ''}`);
  } else if (sourceDoc) {
    sections.push('', `**Source**: ${sourceDoc}${page ? ` · Page ${page}` : ''}`);
  }

  if (excerpt) {
    sections.push('', '## Excerpt', '', `> ${excerpt.replace(/\n/g, '\n> ')}`);
  }

  if (content) {
    sections.push('', '## Notes & Explanation', '', content);
  }

  if (relatedConcepts.length > 0) {
    const links = relatedConcepts.map((c) => `[[${c.trim()}]]`).join(' · ');
    sections.push('', '## Related Concepts', '', links);
  }

  return sections.join('\n') + '\n';
}

function exportToObsidian({
  vaultPath,
  folder = 'Smart Reader',
  filename,
  markdown,
  overwriteMode = 'prompt' // 'prompt' | 'overwrite' | 'append'
}) {
  const check = validateVault(vaultPath);
  if (!check.valid) {
    throw new Error(check.reason);
  }

  const safeFolder = (folder || '').replace(/^\/+|\/+$/g, '');
  const targetDir = safeFolder ? path.join(vaultPath, safeFolder) : vaultPath;
  const safeName = sanitizeFileName(filename);
  const finalName = safeName.endsWith('.md') ? safeName : `${safeName}.md`;
  const targetPath = path.join(targetDir, finalName);

  const exists = fs.existsSync(targetPath);
  if (exists && overwriteMode === 'prompt') {
    return {
      ok: false,
      needsConfirmation: true,
      targetPath,
      message: `Note already exists at ${targetPath}. Choose Overwrite or Append.`
    };
  }

  fs.mkdirSync(targetDir, { recursive: true });

  if (exists && overwriteMode === 'append') {
    const bodyOnly = markdown.replace(/^---[\s\S]*?---\s*/, '');
    fs.appendFileSync(targetPath, `\n\n---\n\n${bodyOnly}`, 'utf-8');
    return { ok: true, action: 'appended', targetPath };
  }

  fs.writeFileSync(targetPath, markdown, 'utf-8');
  return { ok: true, action: exists ? 'overwritten' : 'created', targetPath };
}

module.exports = {
  validateVault,
  sanitizeFileName,
  buildObsidianMarkdown,
  exportToObsidian
};
