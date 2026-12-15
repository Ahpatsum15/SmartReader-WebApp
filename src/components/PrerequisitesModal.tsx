import React, { useEffect, useState } from 'react';
import { X, Layers, Sparkles } from 'lucide-react';
import { renderMarkdownWithMath } from '../utils/markdown';
import { bridge } from '../utils/bridge';
import type { PdfAnalysisResult } from '../utils/pdfAnalyzer';

interface PrerequisitesModalProps {
  filePath: string | null;
  analysis: PdfAnalysisResult | null;
  onClose: () => void;
}

export default function PrerequisitesModal({
  filePath,
  analysis,
  onClose
}: PrerequisitesModalProps) {
  const [report, setReport] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const detectPrerequisites = async () => {
    if (!filePath || !analysis) return;
    setLoading(true);
    setError('');
    try {
      const res = await bridge.askAI({
        filePath,
        paperTitle: analysis.metadata.title,
        page: 1,
        prompt: `Based on the title "${analysis.metadata.title}", abstract "${analysis.abstract || 'N/A'}", and sections (${(analysis.sections || []).slice(0, 12).map((s) => s.title).join(', ')}), identify the 4–6 key mathematical or domain prerequisites needed to understand this paper, ordered from foundational to advanced, with a 1-sentence study tip for each.`
      });
      setReport(res.answer || '');
    } catch (e: any) {
      setError(e?.message || 'Could not detect prerequisites');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    detectPrerequisites();
  }, [filePath]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="study-modal prerequisite-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="wide-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={16} color="#6ea8fe" />
            <h3>Prerequisite Knowledge Map</h3>
          </div>
          <button className="btn btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </header>

        <div className="study-content">
          {loading && <div className="sidebar-muted">Analyzing paper prerequisites...</div>}
          {error && <div className="study-error">{error}</div>}
          {report && (
            <div
              className="msg-body"
              dangerouslySetInnerHTML={{ __html: renderMarkdownWithMath(report) }}
            />
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn" onClick={detectPrerequisites} disabled={loading}>
              <Sparkles size={13} />
              <span>Refresh Map</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
