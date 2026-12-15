import React, { useEffect, useRef, useState } from 'react';
import { Send, X, Sparkles, BookmarkPlus, NotebookPen } from 'lucide-react';
import modesData from '../../shared/explanationModes.json';

const HIGHLIGHT_COLORS = [
  { id: 'yellow', hex: 'rgba(250, 204, 21, 0.35)', border: '#eab308' },
  { id: 'blue', hex: 'rgba(96, 165, 250, 0.32)', border: '#60a5fa' },
  { id: 'green', hex: 'rgba(74, 222, 128, 0.30)', border: '#4ade80' },
  { id: 'pink', hex: 'rgba(244, 114, 182, 0.32)', border: '#f472b6' }
];

const QUICK_MODE_IDS = [
  'simple',
  'mathematical',
  'derivation',
  'proof_analysis',
  'socratic',
  'critical_analysis',
  'example',
  'summarize',
  'translate'
];

interface FloatingAskBoxProps {
  selection: any;
  providerLabel: string;
  mode: string;
  depth: string;
  onChangeMode: (m: string) => void;
  onChangeDepth: (d: string) => void;
  onSubmitAI: (prompt: string, color: string, modeId: string, depthId: string) => void;
  onSaveAnnotation: (args: { note: string; color: string; sendToNotebook?: boolean }) => void;
  onClose: () => void;
}

export default function FloatingAskBox({
  selection,
  providerLabel,
  mode,
  depth,
  onChangeMode,
  onChangeDepth,
  onSubmitAI,
  onSaveAnnotation,
  onClose
}: FloatingAskBoxProps) {
  const [prompt, setPrompt] = useState('');
  const [noteMode, setNoteMode] = useState(false);
  const [color, setColor] = useState('yellow');
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setPrompt('');
    setNoteMode(false);
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [selection]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!selection) return null;

  const boxWidth = 400;
  const boxHeight = 270;
  const left = Math.min(Math.max(12, selection.anchorX), window.innerWidth - boxWidth - 16);
  const top = Math.min(Math.max(56, selection.anchorY), window.innerHeight - boxHeight - 16);
  const selectedModeObj = modesData.modes.find((m) => m.id === mode) || modesData.modes[0];

  const handleSendAI = (overrideModeId?: string, overridePrompt?: string) => {
    const chosenModeId = overrideModeId || mode;
    const modeObj = modesData.modes.find((m) => m.id === chosenModeId) || selectedModeObj;
    const finalPrompt = (overridePrompt ?? prompt).trim() || modeObj.defaultPrompt;
    onSubmitAI(finalPrompt, color, chosenModeId, depth);
  };

  const handleSaveNote = () => {
    onSaveAnnotation({ note: prompt.trim(), color });
  };

  return (
    <div
      className="floating-ask-box"
      style={{ left: `${left}px`, top: `${top}px`, width: `${boxWidth}px` }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="floating-preview">
        {selection.imageBase64 ? (
          <img src={selection.imageBase64} alt="Snipped region" className="floating-preview-img" />
        ) : (
          <div className="floating-preview-text" title={selection.text}>
            <Sparkles size={12} style={{ marginRight: 5, verticalAlign: 'middle', color: '#6ea8fe' }} />
            “{selection.text}”
          </div>
        )}
        <span style={{ fontSize: 11, color: '#6c768a', whiteSpace: 'nowrap' }}>p.{selection.page}</span>
        <button className="btn btn-icon" style={{ width: 22, height: 22 }} onClick={onClose} title="Dismiss (Esc)">
          <X size={13} />
        </button>
      </div>

      <div className="floating-mode-row">
        <div className="color-dots">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`color-dot ${color === c.id ? 'active' : ''}`}
              style={{ background: c.border }}
              onClick={() => setColor(c.id)}
              title={`Highlight color: ${c.id}`}
            />
          ))}
        </div>
        <button
          type="button"
          className={`chip-btn ${!noteMode ? 'chip-active' : ''}`}
          onClick={() => setNoteMode(false)}
        >
          Ask {providerLabel || 'AI'}
        </button>
        <button
          type="button"
          className={`chip-btn ${noteMode ? 'chip-active' : ''}`}
          onClick={() => setNoteMode(true)}
        >
          <BookmarkPlus size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
          Highlight &amp; Note
        </button>
      </div>

      {!noteMode && (
        <>
          <div className="mode-select-row">
            <select
              className="compact-select"
              value={mode}
              onChange={(e) => onChangeMode(e.target.value)}
              title="Explanation mode"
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
          </div>
          <div className="quick-actions">
            {QUICK_MODE_IDS.map((mId) => {
              const m = modesData.modes.find((x) => x.id === mId);
              if (!m) return null;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`chip-btn ${mode === m.id ? 'chip-active' : ''}`}
                  onClick={() => {
                    onChangeMode(m.id);
                    handleSendAI(m.id, prompt.trim() || m.defaultPrompt);
                  }}
                  title={m.label}
                >
                  {m.shortLabel}
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="floating-input-row">
        <textarea
          ref={inputRef}
          className="floating-textarea"
          rows={2}
          placeholder={
            noteMode
              ? 'Add an optional annotation note... (Enter to save)'
              : `${selectedModeObj.label}: ask or press Enter for default...`
          }
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (noteMode) handleSaveNote();
              else handleSendAI();
            }
          }}
        />
        {noteMode ? (
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="btn btn-primary btn-icon"
              style={{ height: 36, width: 36 }}
              onClick={handleSaveNote}
              title="Save Highlight & Note"
            >
              <BookmarkPlus size={15} />
            </button>
            <button
              className="btn btn-icon"
              style={{ height: 36, width: 36 }}
              onClick={() => onSaveAnnotation({ note: prompt.trim(), color, sendToNotebook: true })}
              title="Highlight & Send directly to Research Notebook"
            >
              <NotebookPen size={15} />
            </button>
          </div>
        ) : (
          <button
            className="btn btn-primary btn-icon"
            style={{ height: 36, width: 36 }}
            onClick={() => handleSendAI()}
            title="Ask AI"
          >
            <Send size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
