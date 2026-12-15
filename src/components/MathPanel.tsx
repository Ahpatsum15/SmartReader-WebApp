import React, { useState } from 'react';
import katex from 'katex';
import { Calculator, CheckCircle2, AlertCircle } from 'lucide-react';
import { bridge } from '../utils/bridge';
import type { MathAnalysisResult } from '../utils/pdfAnalyzer';

interface MathPanelProps {
  mathData: MathAnalysisResult | null;
  isLoading: boolean;
  onJumpToPage: (page: number) => void;
  onAskAboutEquation: (expr: string) => void;
}

export default function MathPanel({
  mathData,
  isLoading,
  onJumpToPage,
  onAskAboutEquation
}: MathPanelProps) {
  const [latexInput, setLatexInput] = useState('x^2 - 1 = (x - 1)*(x + 1)');
  const [subsInput, setSubsInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<any>(null);
  const [verifying, setVerifying] = useState(false);

  const renderLatexPreview = (tex: string) => {
    try {
      return katex.renderToString(tex || '', {
        displayMode: true,
        throwOnError: false,
        strict: false
      });
    } catch {
      return tex;
    }
  };

  const handleVerify = async () => {
    if (!latexInput.trim()) return;
    setVerifying(true);
    try {
      let subs: Record<string, number> | null = null;
      if (subsInput.trim()) {
        subs = JSON.parse(subsInput);
      }
      const res = await bridge.verifyEquation(latexInput, subs);
      setVerifyResult(res);
    } catch (err: any) {
      setVerifyResult({ ok: false, error: err?.message || 'Verification error' });
    } finally {
      setVerifying(false);
    }
  };

  const equations = mathData?.equations || [];
  const theorems = mathData?.theorems || [];
  const symbols = mathData?.symbolDictionary || [];

  return (
    <div className="sidebar-section">
      <div className="info-block">
        <div className="info-label">Equation Editor &amp; Symbolic Verifier</div>
        <textarea
          rows={2}
          className="floating-textarea"
          value={latexInput}
          onChange={(e) => setLatexInput(e.target.value)}
          placeholder="Edit LaTeX or math expression..."
        />
        <div
          className="katex-preview-box"
          dangerouslySetInnerHTML={{ __html: renderLatexPreview(latexInput) }}
        />
        <input
          type="text"
          className="search-input"
          value={subsInput}
          onChange={(e) => setSubsInput(e.target.value)}
          placeholder='Optional numeric subs JSON e.g. {"x": 3}'
        />
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="btn btn-primary"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={handleVerify}
            disabled={verifying}
          >
            <Calculator size={13} />
            <span>{verifying ? 'Checking...' : 'Verify Equation'}</span>
          </button>
          <button
            className="btn"
            onClick={() => onAskAboutEquation(latexInput)}
            title="Explain / Derive with AI"
          >
            Ask AI
          </button>
        </div>

        {verifyResult && (
          <div className={`verify-box ${verifyResult.symbolicEquivalent === true ? 'ok' : ''}`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              {verifyResult.symbolicEquivalent === true ? (
                <CheckCircle2 size={13} color="#4ade80" />
              ) : (
                <AlertCircle size={13} color="#fde047" />
              )}
              <span>
                {verifyResult.symbolicEquivalent === true
                  ? 'Equivalent (LHS − RHS = 0)'
                  : verifyResult.symbolicEquivalent === false
                  ? `Not Identical (${verifyResult.simplifiedDifference})`
                  : verifyResult.simplified
                  ? `Simplified: ${verifyResult.simplified}`
                  : verifyResult.error || 'Verification info'}
              </span>
            </div>
            {verifyResult.numericValue !== null && verifyResult.numericValue !== undefined && (
              <div style={{ fontSize: 11.5, marginTop: 3 }}>
                Numeric value: <code>{verifyResult.numericValue}</code>
              </div>
            )}
            <div style={{ fontSize: 10.5, color: '#9aa4b8', marginTop: 4 }}>
              {verifyResult.disclaimer}
            </div>
          </div>
        )}
      </div>

      {isLoading && <div className="sidebar-muted">Extracting equations &amp; symbols...</div>}

      {equations.length > 0 && (
        <div className="info-block">
          <div className="info-label">Detected Equations ({equations.length})</div>
          {equations.slice(0, 20).map((eq) => (
            <button
              key={eq.id}
              className="search-result-item"
              onClick={() => {
                setLatexInput(eq.text);
                onJumpToPage(eq.page);
              }}
            >
              <div className="search-result-head">
                <span className="msg-page-badge">{eq.label}</span>
                <span style={{ fontSize: 11, color: '#6c768a' }}>p.{eq.page}</span>
              </div>
              <div className="search-result-snippet">{eq.text}</div>
            </button>
          ))}
        </div>
      )}

      {theorems.length > 0 && (
        <div className="info-block">
          <div className="info-label">Theorems &amp; Definitions ({theorems.length})</div>
          {theorems.slice(0, 15).map((thm) => (
            <button
              key={thm.id}
              className="search-result-item"
              onClick={() => onJumpToPage(thm.page)}
            >
              <div className="search-result-head">
                <span className="msg-page-badge">{thm.label}</span>
                <span style={{ fontSize: 11, color: '#6c768a' }}>p.{thm.page}</span>
              </div>
              <div className="search-result-snippet">{thm.text}</div>
            </button>
          ))}
        </div>
      )}

      {symbols.length > 0 && (
        <div className="info-block">
          <div className="info-label">Symbol Dictionary ({symbols.length})</div>
          <div className="symbol-grid">
            {symbols.map((s) => (
              <button
                key={s.symbol}
                className="chip-btn"
                onClick={() => onJumpToPage(s.firstPage)}
                title={`${s.context} (p.${s.firstPage})`}
              >
                {s.symbol} · p.{s.firstPage}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
