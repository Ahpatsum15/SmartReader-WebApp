import React, { useState } from 'react';
import { Trash2, Plus, Brain, Check } from 'lucide-react';

interface MemoryPanelProps {
  memory: any;
  totalPages: number;
  onToggleMemory: (enabled: boolean) => void;
  onUpdateMemory: (patch: any) => void;
  onClearMemory: () => void;
  onJumpToPage: (page: number) => void;
}

export default function MemoryPanel({
  memory,
  totalPages,
  onToggleMemory,
  onUpdateMemory,
  onClearMemory,
  onJumpToPage
}: MemoryPanelProps) {
  const [newQuestion, setNewQuestion] = useState('');
  const [newConcept, setNewConcept] = useState('');
  const [newNote, setNewNote] = useState('');

  if (!memory) {
    return <div className="sidebar-muted">Open a PDF to track paper-specific reading memory.</div>;
  }

  const enabled = memory.memoryEnabled !== false;
  const pct = totalPages > 0 ? Math.min(100, Math.round(((memory.maxPageReached || 1) / totalPages) * 100)) : 0;

  const addItem = (field: string, value: string, clearFn: (v: string) => void) => {
    const v = value.trim();
    if (!v) return;
    const list = memory[field] || [];
    onUpdateMemory({ [field]: [...list, { id: `m-${Date.now()}`, text: v, page: memory.lastPage || 1 }] });
    clearFn('');
  };

  const removeItem = (field: string, id: string) => {
    const list = memory[field] || [];
    onUpdateMemory({ [field]: list.filter((x: any) => x.id !== id) });
  };

  return (
    <div className="sidebar-section">
      <div className="memory-toggle-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
          <Brain size={14} color="#6ea8fe" />
          <span>Paper Memory</span>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={enabled} onChange={(e) => onToggleMemory(e.target.checked)} />
          <span>{enabled ? 'Enabled' : 'Disabled'}</span>
        </label>
      </div>

      <div className="info-block">
        <div className="info-label">Reading Progress ({pct}%)</div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="info-meta-grid">
          <span
            style={{ cursor: 'pointer', color: '#6ea8fe' }}
            onClick={() => onJumpToPage(memory.lastPage || 1)}
          >
            Last page: {memory.lastPage || 1}
          </span>
          <span>
            Max: {memory.maxPageReached || 1} / {totalPages || '?'}
          </span>
        </div>
      </div>

      {(memory.sectionsVisited || []).length > 0 && (
        <div className="info-block">
          <div className="info-label">Sections Visited ({memory.sectionsVisited.length})</div>
          <div className="symbol-grid">
            {memory.sectionsVisited.map((sec: string, i: number) => (
              <span key={i} className="chip-btn">
                {sec}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="info-block">
        <div className="info-label">Unresolved Questions ({(memory.unresolvedQuestions || []).length})</div>
        <div className="search-form">
          <input
            className="search-input"
            placeholder="Add unresolved question..."
            value={newQuestion}
            onChange={(e) => setNewQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addItem('unresolvedQuestions', newQuestion, setNewQuestion)}
          />
          <button
            className="btn btn-icon"
            onClick={() => addItem('unresolvedQuestions', newQuestion, setNewQuestion)}
          >
            <Plus size={13} />
          </button>
        </div>
        {(memory.unresolvedQuestions || []).map((q: any) => (
          <div key={q.id} className="memory-item">
            <span onClick={() => onJumpToPage(q.page || 1)}>{q.text}</span>
            <button
              className="btn btn-icon"
              style={{ width: 20, height: 20 }}
              onClick={() => removeItem('unresolvedQuestions', q.id)}
              title="Mark resolved / remove"
            >
              <Check size={11} />
            </button>
          </div>
        ))}
      </div>

      <div className="info-block">
        <div className="info-label">Difficult Concepts ({(memory.difficultConcepts || []).length})</div>
        <div className="search-form">
          <input
            className="search-input"
            placeholder="Add difficult concept..."
            value={newConcept}
            onChange={(e) => setNewConcept(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addItem('difficultConcepts', newConcept, setNewConcept)}
          />
          <button
            className="btn btn-icon"
            onClick={() => addItem('difficultConcepts', newConcept, setNewConcept)}
          >
            <Plus size={13} />
          </button>
        </div>
        {(memory.difficultConcepts || []).map((c: any) => (
          <div key={c.id} className="memory-item">
            <span onClick={() => onJumpToPage(c.page || 1)}>{c.text}</span>
            <button
              className="btn btn-icon"
              style={{ width: 20, height: 20 }}
              onClick={() => removeItem('difficultConcepts', c.id)}
            >
              <Trash2 size={11} />
            </button>
          </div>
        ))}
      </div>

      <div className="info-block">
        <div className="info-label">Personal Notes ({(memory.personalNotes || []).length})</div>
        <div className="search-form">
          <input
            className="search-input"
            placeholder="Add personal note..."
            value={newNote}
            onChange={(e) => setNewNote(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addItem('personalNotes', newNote, setNewNote)}
          />
          <button
            className="btn btn-icon"
            onClick={() => addItem('personalNotes', newNote, setNewNote)}
          >
            <Plus size={13} />
          </button>
        </div>
        {(memory.personalNotes || []).map((n: any) => (
          <div key={n.id} className="memory-item">
            <span onClick={() => onJumpToPage(n.page || 1)}>{n.text}</span>
            <button
              className="btn btn-icon"
              style={{ width: 20, height: 20 }}
              onClick={() => removeItem('personalNotes', n.id)}
            >
              <Trash2 size={11} />
            </button>
          </div>
        ))}
      </div>

      <button
        className="btn"
        style={{ color: '#f87171', justifyContent: 'center', marginTop: 6 }}
        onClick={onClearMemory}
      >
        <Trash2 size={13} />
        <span>Clear Memory for This Paper</span>
      </button>
    </div>
  );
}
