import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Trash2,
  Sparkles,
  ChevronDown,
  ChevronRight,
  BookmarkPlus,
  ExternalLink,
  Globe
} from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import modesData from '../../shared/explanationModes.json';

function safeWebHref(rawUrl?: string): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return undefined;
  } catch {
    return undefined;
  }
}

function getHostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function WebSourcesList({ webSources }: { webSources?: Array<{ url: string; title?: string }> }) {
  const valid = (webSources || [])
    .map((s) => ({ url: safeWebHref(s?.url), title: (s?.title || '').trim() }))
    .filter((s): s is { url: string; title: string } => Boolean(s.url));

  if (valid.length === 0) return null;

  return (
    <div className="web-sources-box">
      <div className="web-sources-head">
        <Globe size={12} />
        <span>Web Sources ({valid.length})</span>
      </div>
      <div className="web-sources-links">
        {valid.map((src, idx) => (
          <a
            key={`${src.url}-${idx}`}
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            className="web-source-link"
            title={src.url}
          >
            <span className="web-source-title">{src.title || getHostnameLabel(src.url)}</span>
            <span className="web-source-host">{getHostnameLabel(src.url)}</span>
            <ExternalLink size={11} style={{ flexShrink: 0 }} />
          </a>
        ))}
      </div>
    </div>
  );
}

function SourcesDrawer({ sources, onJumpToPage }: { sources?: any[]; onJumpToPage: (p: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!sources || sources.length === 0) return null;

  return (
    <div className="sources-drawer">
      <button type="button" className="sources-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>Sources ({sources.length} paper passages)</span>
      </button>
      {open && (
        <div className="sources-list">
          {sources.map((s, idx) => (
            <div key={s.id || idx} className="source-item" onClick={() => onJumpToPage(s.page)}>
              <div className="source-head">
                <span className="msg-page-badge">Page {s.page}</span>
                <span className="source-section">{s.section}</span>
              </div>
              <div className="source-snippet">{s.text.slice(0, 220)}…</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface ChatPanelProps {
  messages: any[];
  isLoading: boolean;
  providerName: string;
  modelName: string;
  ragStatus: { state: string; chunkCount: number };
  totalPages?: number;
  fullPaperReady?: boolean;
  mode: string;
  depth: string;
  webSearchEnabled?: boolean;
  webSearchBlockedByPrivacy?: boolean;
  onToggleWebSearch?: () => void;
  socraticState: any;
  onChangeMode: (mode: string) => void;
  onChangeDepth: (depth: string) => void;
  onSocraticChangeDifficulty: (diff: string) => void;
  onSocraticAction: (action: string) => void;
  onSendFollowUp: (prompt: string) => void;
  onClearChat: () => void;
  onJumpToPage: (page: number) => void;
  onSaveMessageToNotebook: (msg: any) => void;
  onExportMessageToObsidian: (msg: any) => void;
  width: number;
  registerMessageRef: (id: string, el: HTMLDivElement | null) => void;
}

export default function ChatPanel({
  messages,
  isLoading,
  providerName,
  modelName,
  ragStatus,
  totalPages = 0,
  fullPaperReady = false,
  mode,
  depth,
  webSearchEnabled = true,
  webSearchBlockedByPrivacy = false,
  onToggleWebSearch,
  socraticState,
  onChangeMode,
  onChangeDepth,
  onSocraticChangeDifficulty,
  onSocraticAction,
  onSendFollowUp,
  onClearChat,
  onJumpToPage,
  onSaveMessageToNotebook,
  onExportMessageToObsidian,
  width,
  registerMessageRef
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSend = () => {
    const trimmed = input.trim();
    if ((!trimmed && mode === 'general') || isLoading) return;
    const modeObj = modesData.modes.find((m) => m.id === mode) || modesData.modes[0];
    onSendFollowUp(trimmed || modeObj.defaultPrompt);
    setInput('');
  };

  return (
    <aside className="chat-panel" style={{ width: `${width}px` }}>
      <div className="chat-header">
        <div className="chat-title">
          <Sparkles size={15} color="#6ea8fe" />
          <span>AI Assistant</span>
          <span className="provider-pill" title={modelName}>
            {providerName}
          </span>
          {ragStatus?.state === 'indexing' && <span className="rag-pill indexing">Reading paper…</span>}
          {fullPaperReady && totalPages > 0 ? (
            <span
              className="rag-pill ready"
              title={`Full-paper context active: AI answers across all ${totalPages} pages (${ragStatus?.chunkCount || 0} indexed sections)`}
            >
              Full paper · {totalPages}p
            </span>
          ) : (
            ragStatus?.state === 'ready' && (
              <span className="rag-pill ready" title="Paper-aware retrieval active">
                {ragStatus.chunkCount} chunks
              </span>
            )
          )}
        </div>
        {messages.length > 0 && (
          <button className="btn btn-icon" onClick={onClearChat} title="Clear conversation">
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">
            Ask any question across the <strong>entire paper</strong>, ask about a <strong>cited paper</strong> (Web
            Search looks it up automatically when enabled), or highlight text / use{' '}
            <strong>Area Snip</strong> (<span className="kbd">Shift+Drag</span>).
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              ref={(el) => registerMessageRef(msg.id, el)}
              className={`msg-card ${msg.role} ${msg.isError ? 'error' : ''}`}
            >
              <div className="msg-meta">
                <span>
                  {msg.role === 'user' ? 'You' : msg.providerName || providerName || 'AI'}
                  {msg.modeLabel && msg.modeLabel !== 'Default / Auto' && (
                    <span className="msg-mode-tag"> · {msg.modeLabel}</span>
                  )}
                  {msg.role === 'assistant' && msg.webSources?.length > 0 && (
                    <span className="msg-web-badge" title="Answer grounded with live web search">
                      <Globe size={10} />
                      <span>Web</span>
                    </span>
                  )}
                </span>
                {msg.page && (
                  <span
                    className="msg-page-badge"
                    onClick={() => onJumpToPage(msg.page)}
                    title={`Jump to page ${msg.page}`}
                  >
                    Page {msg.page}
                  </span>
                )}
              </div>

              {msg.quoteText && (
                <div className="msg-quote" title={msg.quoteText}>
                  “{msg.quoteText}”
                </div>
              )}
              {msg.imageBase64 && (
                <img src={msg.imageBase64} alt="Highlighted region" className="msg-snip-img" />
              )}

              {msg.role === 'assistant' ? (
                <>
                  <div
                    className="msg-body"
                    dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(msg.text) }}
                  />
                  {!msg.isError && (
                    <div className="msg-actions-row">
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => onSaveMessageToNotebook(msg)}
                        title="Save explanation to Research Notebook"
                      >
                        <BookmarkPlus size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                        Save Note
                      </button>
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => onExportMessageToObsidian(msg)}
                        title="Export explanation as Markdown / Obsidian note"
                      >
                        <ExternalLink size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                        Obsidian
                      </button>
                    </div>
                  )}
                  <WebSourcesList webSources={msg.webSources} />
                  <SourcesDrawer sources={msg.sources} onJumpToPage={onJumpToPage} />
                </>
              ) : (
                <div className="msg-body">{msg.text}</div>
              )}
            </div>
          ))
        )}

        {isLoading && (
          <div className="msg-card assistant">
            <div className="msg-meta">
              <span>{providerName || 'AI'}</span>
            </div>
            <div className="typing-dots">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {mode === 'socratic' && (
        <div className="socratic-bar">
          <select
            className="compact-select"
            style={{ maxWidth: 115 }}
            value={socraticState?.difficulty || 'standard'}
            onChange={(e) => onSocraticChangeDifficulty(e.target.value)}
            title="Socratic question difficulty"
          >
            <option value="foundational">Foundational</option>
            <option value="standard">Standard</option>
            <option value="advanced">Advanced</option>
          </select>
          <button
            type="button"
            className="chip-btn"
            disabled={isLoading}
            onClick={() => onSocraticAction('hint')}
            title="Get a progressive hint without revealing the answer"
          >
            Hint ({socraticState?.hintLevel || 0})
          </button>
          <button
            type="button"
            className="chip-btn"
            disabled={isLoading}
            onClick={() => onSocraticAction('reveal')}
            title="Override Socratic mode and reveal full explanation"
          >
            Reveal
          </button>
          <button
            type="button"
            className="chip-btn"
            disabled={isLoading}
            onClick={() => onSocraticAction('assess')}
            title="Generate final understanding assessment"
          >
            Assess
          </button>
        </div>
      )}

      <div className="chat-mode-bar">
        <select
          className="compact-select"
          value={mode}
          onChange={(e) => onChangeMode(e.target.value)}
          title="Switch explanation mode without losing conversation"
        >
          {modesData.modes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <select
          className="compact-select depth-select"
          value={depth}
          onChange={(e) => onChangeDepth(e.target.value)}
          title="Explanation depth"
        >
          {modesData.depths.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
        {onToggleWebSearch && (
          <button
            type="button"
            className={`web-search-toggle ${webSearchEnabled ? 'active' : ''}`}
            disabled={webSearchBlockedByPrivacy}
            onClick={onToggleWebSearch}
            title={
              webSearchBlockedByPrivacy
                ? 'Web Search is disabled in Local-Only privacy mode. Enable Cloud requests in Settings to search online.'
                : webSearchEnabled
                ? 'Web Search ON: AI will search online for cited papers or answers not in this PDF (click to turn off)'
                : 'Web Search OFF: AI answers only from the current paper (click to enable online search)'
            }
          >
            <Globe size={12} />
            <span>Web</span>
          </button>
        )}
      </div>

      <div className="chat-composer">
        <textarea
          className="chat-input"
          rows={1}
          placeholder={
            webSearchEnabled
              ? 'Ask about this paper or any cited paper...'
              : 'Ask anything about this paper...'
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <button
          className="btn btn-primary btn-icon"
          style={{ height: 38, width: 38 }}
          onClick={handleSend}
          disabled={(!input.trim() && mode === 'general') || isLoading}
          title="Send message"
        >
          <Send size={15} />
        </button>
      </div>
    </aside>
  );
}
