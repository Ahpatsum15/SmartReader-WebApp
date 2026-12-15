import React, { useEffect, useState } from 'react';
import { X, Plus, Trash2, Download } from 'lucide-react';
import { bridge } from '../utils/bridge';

interface StudyModalProps {
  filePath: string | null;
  paperTitle: string;
  page: number;
  passages: any[];
  onToast: (msg: string) => void;
  onClose: () => void;
}

export default function StudyModal({
  filePath,
  paperTitle,
  page,
  passages,
  onToast,
  onClose
}: StudyModalProps) {
  const [data, setData] = useState<{ cards: any[]; settings: any }>({
    cards: [],
    settings: { dailyGoal: 20 }
  });
  const [tab, setTab] = useState<'cards' | 'add'>('cards');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [showAnswer, setShowAnswer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => {
    const d = await bridge.loadFlashcards();
    setData(d);
  };

  useEffect(() => {
    refresh();
  }, []);

  const dueCards = (data.cards || []).filter(
    (c) => !c.dueAt || Date.parse(c.dueAt) <= Date.now()
  );
  const activeCard = dueCards[0] || data.cards[0] || null;

  const generateFromPaper = async () => {
    if (!filePath) return;
    setBusy(true);
    setError('');
    try {
      const res = await bridge.askAI({
        filePath,
        paperTitle,
        page,
        retrievedPassages: passages.slice(0, 5),
        prompt:
          'Generate 3 concise Q&A study flashcards grounded strictly in the paper passages. Return ONLY a JSON array of objects with "front" and "back" string fields.'
      });
      const match = res.answer.match(/\[[\s\S]*\]/);
      if (!match) throw new Error('Could not parse generated cards. Try again.');
      const parsed = JSON.parse(match[0]);
      if (!Array.isArray(parsed)) throw new Error('Invalid card format.');
      await bridge.addFlashcards(
        parsed.map((c: any) => ({
          front: String(c.front || ''),
          back: String(c.back || ''),
          paperTitle,
          page,
          tags: ['generated']
        }))
      );
      await refresh();
      onToast(`Added ${parsed.length} flashcards`);
    } catch (e: any) {
      setError(e?.message || 'Generation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !back.trim()) return;
    await bridge.addFlashcards([{ front: front.trim(), back: back.trim(), paperTitle, page }]);
    setFront('');
    setBack('');
    setTab('cards');
    await refresh();
    onToast('Flashcard saved');
  };

  const handleExportAnki = () => {
    const tsv = (data.cards || [])
      .map((c) => `${String(c.front || '').replace(/\t|\n/g, ' ')}\t${String(c.back || '').replace(/\t|\n/g, ' ')}`)
      .join('\n');
    const blob = new Blob([tsv], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'smart-reader-flashcards.txt';
    a.click();
    URL.revokeObjectURL(url);
    onToast('Exported Anki TSV');
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="study-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="wide-modal-header">
          <div>
            <h3>Study Cards (SM-2)</h3>
            <small>
              {data.cards.length} cards · {dueCards.length} due
            </small>
          </div>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </header>

        <nav className="study-tabs">
          <button className={`btn ${tab === 'cards' ? 'btn-active' : ''}`} onClick={() => setTab('cards')}>
            Review Cards
          </button>
          <button className={`btn ${tab === 'add' ? 'btn-active' : ''}`} onClick={() => setTab('add')}>
            Add Card
          </button>
          <button className="btn btn-primary" disabled={!filePath || busy} onClick={generateFromPaper}>
            <Plus size={13} />
            <span>{busy ? 'Generating...' : 'Generate 3 Cards from Paper'}</span>
          </button>
          {data.cards.length > 0 && (
            <button className="btn" onClick={handleExportAnki}>
              <Download size={13} />
              <span>Export Anki</span>
            </button>
          )}
        </nav>

        {error && <div className="study-error">{error}</div>}

        {tab === 'cards' && (
          <div className="study-content">
            {activeCard ? (
              <div className="study-card">
                <small style={{ color: '#9aa4b8' }}>
                  {activeCard.paperTitle || 'General'} · p.{activeCard.page || 1}
                </small>
                <div>{activeCard.front}</div>
                {showAnswer ? (
                  <>
                    <div style={{ fontSize: 14, color: '#cbd5e1', borderTop: '1px solid #2c3342', paddingTop: 10 }}>
                      {activeCard.back}
                    </div>
                    <div className="study-actions">
                      {[
                        { label: 'Again', q: 1 },
                        { label: 'Hard', q: 3 },
                        { label: 'Good', q: 4 },
                        { label: 'Easy', q: 5 }
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          className="btn"
                          onClick={async () => {
                            await bridge.reviewFlashcard(activeCard.id, opt.q);
                            setShowAnswer(false);
                            await refresh();
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <button className="btn btn-primary" onClick={() => setShowAnswer(true)}>
                    Show Answer
                  </button>
                )}
              </div>
            ) : (
              <div className="sidebar-muted">No flashcards yet. Generate cards from your paper or add one manually.</div>
            )}

            {data.cards.length > 0 && (
              <div className="study-list">
                {data.cards.map((c) => (
                  <div key={c.id}>
                    <span>{c.front}</span>
                    <small style={{ color: '#6c768a' }}>rep {c.repetitions || 0}</small>
                    <button
                      className="btn btn-icon"
                      onClick={async () => {
                        await bridge.deleteFlashcard(c.id);
                        await refresh();
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'add' && (
          <form className="study-content" onSubmit={handleAddManual}>
            <input
              placeholder="Front / Question"
              value={front}
              onChange={(e) => setFront(e.target.value)}
            />
            <textarea
              placeholder="Back / Answer"
              value={back}
              onChange={(e) => setBack(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              Save Flashcard
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
