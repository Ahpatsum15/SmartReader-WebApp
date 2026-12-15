import React, { useState } from 'react';
import { FolderOpen, CheckCircle2, Copy, Download, ExternalLink, X } from 'lucide-react';
import { getDefaultVaultPlaceholder, isElectronEnv } from '../utils/platform';

interface ObsidianModalProps {
  config: any;
  initialPayload: any;
  onSaveVaultConfig: (cfg: any) => Promise<void>;
  onClose: () => void;
}

export default function ObsidianModal({
  config,
  initialPayload,
  onSaveVaultConfig,
  onClose
}: ObsidianModalProps) {
  const [vaultPath, setVaultPath] = useState(config?.obsidian?.vaultPath || '');
  const [subfolder, setSubfolder] = useState(config?.obsidian?.subfolder || 'Smart Reader Notes');
  const [title, setTitle] = useState(initialPayload?.title || 'Research Note');
  const [tags, setTags] = useState((initialPayload?.tags || ['smart-reader']).join(', '));
  const [status, setStatus] = useState('');

  const buildMarkdown = () => {
    const tagList = tags
      .split(',')
      .map((t: string) => t.trim())
      .filter(Boolean);
    const yaml = [
      '---',
      `title: "${title.replace(/"/g, '\\"')}"`,
      initialPayload?.sourceDoc ? `source: "${String(initialPayload.sourceDoc).replace(/"/g, '\\"')}"` : '',
      initialPayload?.page ? `page: ${initialPayload.page}` : '',
      tagList.length > 0 ? `tags: [${tagList.join(', ')}]` : '',
      `created: ${new Date().toISOString().slice(0, 10)}`,
      '---',
      ''
    ]
      .filter(Boolean)
      .join('\n');

    return `${yaml}\n# ${title}\n\n${initialPayload?.excerpt ? `> ${initialPayload.excerpt}\n\n` : ''}${initialPayload?.content || ''}\n`;
  };

  const mdPreview = buildMarkdown();

  const handleSelectVault = async () => {
    const el = (window as any).smartReader;
    if (!el?.selectObsidianVault) return;
    const res = await el.selectObsidianVault();
    if (res?.vaultPath) {
      setVaultPath(res.vaultPath);
      await onSaveVaultConfig({ vaultPath: res.vaultPath, subfolder });
    }
  };

  const handleExportDesktop = async () => {
    const el = (window as any).smartReader;
    if (el?.exportObsidian && vaultPath) {
      await onSaveVaultConfig({ vaultPath, subfolder });
      const res = await el.exportObsidian({
        vaultPath,
        subfolder,
        title,
        sourceDoc: initialPayload?.sourceDoc,
        sourcePath: initialPayload?.sourcePath,
        page: initialPayload?.page,
        excerpt: initialPayload?.excerpt,
        content: initialPayload?.content,
        tags: tags
          .split(',')
          .map((t: string) => t.trim())
          .filter(Boolean)
      });
      setStatus(`Exported to ${res.filePath}`);
      return;
    }

    // Cross-platform browser fallback: download .md file ready to drop into any Obsidian vault
    const blob = new Blob([mdPreview], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^\w\s-]/g, '') || 'smart-reader-note'}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus('Downloaded Obsidian-ready Markdown file (.md)');
  };

  const handleCopy = async () => {
    await navigator.clipboard?.writeText(mdPreview);
    setStatus('Copied Markdown with YAML frontmatter to clipboard');
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="wide-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="wide-modal-header">
          <h3>Export to Obsidian</h3>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isElectronEnv() && (
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="search-input"
                value={vaultPath}
                onChange={(e) => setVaultPath(e.target.value)}
                placeholder={getDefaultVaultPlaceholder()}
              />
              <button className="btn" onClick={handleSelectVault}>
                <FolderOpen size={14} />
                <span>Browse Vault</span>
              </button>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="search-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Note title"
            />
            <input
              className="search-input"
              style={{ maxWidth: 200 }}
              value={subfolder}
              onChange={(e) => setSubfolder(e.target.value)}
              placeholder="Vault subfolder"
            />
            <input
              className="search-input"
              style={{ maxWidth: 220 }}
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="Tags"
            />
          </div>

          <pre className="obsidian-preview">{mdPreview}</pre>

          {status && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#4ade80' }}>
              <CheckCircle2 size={14} />
              <span>{status}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn" onClick={handleCopy}>
              <Copy size={13} />
              <span>Copy Markdown</span>
            </button>
            <button className="btn btn-primary" onClick={handleExportDesktop}>
              {isElectronEnv() && vaultPath ? <ExternalLink size={13} /> : <Download size={13} />}
              <span>{isElectronEnv() && vaultPath ? 'Write to Vault' : 'Download .md Note'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
