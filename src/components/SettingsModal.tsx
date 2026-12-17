import React, { useState } from 'react';
import { Github, ExternalLink } from 'lucide-react';
import { PROVIDERS, getProviderMeta } from '../utils/providers';
import type { AppConfig } from '../utils/bridge';

interface SettingsModalProps {
  config: AppConfig | null;
  openDocs: any[];
  onDeleteConversations: () => void;
  onDeleteDocumentData: (doc: any) => Promise<boolean>;
  onSave: (cfg: Partial<AppConfig>) => Promise<void>;
  onClose: () => void;
}

export default function SettingsModal({
  config,
  openDocs = [],
  onDeleteConversations,
  onDeleteDocumentData,
  onSave,
  onClose
}: SettingsModalProps) {
  const [provider, setProvider] = useState(config?.provider || 'gemini');
  const [tab, setTab] = useState<'provider' | 'privacy'>('provider');
  const [saveError, setSaveError] = useState('');
  const [privacyDocs, setPrivacyDocs] = useState(openDocs);

  const [privacy, setPrivacy] = useState(() => ({
    processingMode: 'cloud' as 'cloud' | 'local-only',
    allowCloudRequests: true,
    autoDeleteScreenshots: true,
    documentRetentionDays: 0,
    conversationRetentionDays: 0,
    localIndexing: true,
    providerPermissions: Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, true])),
    ...(config?.privacy || {})
  }));

  const [providersState, setProvidersState] = useState<Record<string, { model: string; baseUrl?: string; apiKey?: string }>>(() => {
    const initial: Record<string, { model: string; baseUrl?: string; apiKey?: string }> = {};
    for (const pid of Object.keys(PROVIDERS)) {
      const meta = PROVIDERS[pid];
      const existing = config?.providers?.[pid] as { model?: string; baseUrl?: string; apiKey?: string } | undefined;
      initial[pid] = {
        model: existing?.model || meta.defaultModel,
        baseUrl: existing?.baseUrl || meta.defaultBaseUrl || '',
        apiKey: existing?.apiKey || ''
      };
    }
    return initial;
  });

  const [systemPrompt, setSystemPrompt] = useState(
    config?.systemPrompt ||
      'You are an expert research assistant helping the user read an academic paper. Be clear, concise, and mathematically accurate. Use LaTeX ($...$ for inline, $$...$$ for display) when explaining equations.'
  );

  const [customModelsByProvider, setCustomModelsByProvider] = useState<Record<string, string[]>>(() => {
    try {
      const raw = localStorage.getItem('smart_reader_custom_models');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [useCustomModelInput, setUseCustomModelInput] = useState<Record<string, boolean>>({});
  const [newCustomModelDraft, setNewCustomModelDraft] = useState('');

  const meta = getProviderMeta(provider);
  const current = providersState[provider] || { model: meta.defaultModel, baseUrl: meta.defaultBaseUrl || '', apiKey: '' };
  const savedCustomModels = customModelsByProvider[provider] || [];
  const allPresetAndSavedIds = new Set([...meta.models.map((m) => m.id), ...savedCustomModels]);
  const isKnownModel = allPresetAndSavedIds.has(current.model);
  const showingCustomInput =
    meta.hasBaseUrl || Boolean(useCustomModelInput[provider]) || (!isKnownModel && Boolean(current.model));

  const updateCurrent = (patch: Partial<{ model: string; baseUrl: string; apiKey: string }>) => {
    setProvidersState((prev) => ({
      ...prev,
      [provider]: { ...prev[provider], ...patch }
    }));
  };

  const handleSaveCustomModel = (rawId: string) => {
    const cleaned = rawId.trim().replace(/^models\//i, '');
    if (!cleaned) return;
    updateCurrent({ model: cleaned });
    if (!meta.models.some((m) => m.id === cleaned)) {
      setCustomModelsByProvider((prev) => {
        const list = prev[provider] || [];
        if (list.includes(cleaned)) return prev;
        const next = { ...prev, [provider]: [...list, cleaned] };
        try {
          localStorage.setItem('smart_reader_custom_models', JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    }
    setNewCustomModelDraft('');
    setUseCustomModelInput((prev) => ({ ...prev, [provider]: false }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    const normalizedProviders: Record<string, { model: string; baseUrl?: string; apiKey?: string }> = {};
    const updatedCustomModels: Record<string, string[]> = { ...customModelsByProvider };
    let customModelsChanged = false;
    for (const [pid, cfg] of Object.entries(providersState)) {
      const providerMeta = getProviderMeta(pid);
      const cleanedModel = (cfg.model || '').trim().replace(/^models\//i, '') || providerMeta.defaultModel;
      normalizedProviders[pid] = { ...cfg, model: cleanedModel };
      if (!providerMeta.hasBaseUrl && !providerMeta.models.some((m) => m.id === cleanedModel)) {
        const existingList = updatedCustomModels[pid] || [];
        if (!existingList.includes(cleanedModel)) {
          updatedCustomModels[pid] = [...existingList, cleanedModel];
          customModelsChanged = true;
        }
      }
    }
    if (customModelsChanged) {
      setCustomModelsByProvider(updatedCustomModels);
      try {
        localStorage.setItem('smart_reader_custom_models', JSON.stringify(updatedCustomModels));
      } catch {
        // ignore storage errors
      }
    }
    try {
      await onSave({
        provider,
        providers: normalizedProviders,
        privacy: {
          ...privacy,
          allowCloudRequests: privacy.processingMode === 'cloud'
        },
        systemPrompt: systemPrompt.trim()
      });
    } catch (err: any) {
      setSaveError(err?.message || 'Settings could not be saved');
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={handleSave}>
        <h3>AI Settings</h3>
        <div className="privacy-tabs">
          <button
            type="button"
            className={`btn ${tab === 'provider' ? 'btn-active' : ''}`}
            onClick={() => setTab('provider')}
          >
            Provider
          </button>
          <button
            type="button"
            className={`btn ${tab === 'privacy' ? 'btn-active' : ''}`}
            onClick={() => setTab('privacy')}
          >
            Privacy &amp; Security
          </button>
        </div>

        {saveError && <div className="study-error">{saveError}</div>}

        {tab === 'provider' && (
          <>
            <div className="field">
              <label>Provider</label>
              <select
                value={provider}
                onChange={(e) => {
                  setProvider(e.target.value);
                  setNewCustomModelDraft('');
                }}
              >
                {Object.values(PROVIDERS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label>API Key ({meta.name})</label>
              <input
                type="password"
                placeholder={
                  config?.providers?.[provider]?.hasApiKey
                    ? 'Saved securely in OS keyring (leave blank to keep, or enter new key)'
                    : provider === 'gemini'
                    ? 'Enter your Gemini API Key (AIza...)'
                    : 'Enter API Key'
                }
                value={current.apiKey || ''}
                onChange={(e) => updateCurrent({ apiKey: e.target.value })}
              />
              <small style={{ color: '#9aa4b8', fontSize: 11, marginTop: 4, display: 'block' }}>
                Stored locally in your browser. Used for your requests so you work with your own credits.
              </small>
            </div>

            {meta.hasBaseUrl && (
              <div className="field">
                <label>Local Endpoint URL</label>
                <input
                  type="text"
                  placeholder={meta.defaultBaseUrl}
                  value={current.baseUrl || ''}
                  onChange={(e) => updateCurrent({ baseUrl: e.target.value })}
                />
              </div>
            )}

            {meta.models.length > 0 && (
              <div className="field">
                <label>Model</label>
                <select
                  value={useCustomModelInput[provider] ? '__custom__' : isKnownModel ? current.model : '__custom__'}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') {
                      setUseCustomModelInput((prev) => ({ ...prev, [provider]: true }));
                      setNewCustomModelDraft(isKnownModel ? '' : current.model);
                    } else {
                      setUseCustomModelInput((prev) => ({ ...prev, [provider]: false }));
                      updateCurrent({ model: e.target.value });
                    }
                  }}
                >
                  {meta.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.id})
                    </option>
                  ))}
                  {savedCustomModels.map((cm) => (
                    <option key={cm} value={cm}>
                      Custom: {cm}
                    </option>
                  ))}
                  <option value="__custom__">+ Add / Enter Custom Model ID…</option>
                </select>
              </div>
            )}

            {showingCustomInput && (
              <div className="field">
                <label>Custom Model ID</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    style={{ flex: 1 }}
                    placeholder={
                      provider === 'gemini'
                        ? 'e.g. gemini-2.5-pro or gemini-3.1-pro-preview'
                        : meta.defaultModel
                    }
                    value={useCustomModelInput[provider] ? newCustomModelDraft : current.model || ''}
                    onChange={(e) => {
                      if (useCustomModelInput[provider]) {
                        setNewCustomModelDraft(e.target.value);
                        if (e.target.value.trim()) {
                          updateCurrent({ model: e.target.value.trim() });
                        }
                      } else {
                        updateCurrent({ model: e.target.value });
                      }
                    }}
                  />
                  {!meta.hasBaseUrl && (
                    <button
                      type="button"
                      className="btn"
                      disabled={!(useCustomModelInput[provider] ? newCustomModelDraft : current.model).trim()}
                      onClick={() =>
                        handleSaveCustomModel(useCustomModelInput[provider] ? newCustomModelDraft : current.model)
                      }
                      title="Save this custom model ID to the dropdown list"
                    >
                      Add
                    </button>
                  )}
                </div>
                <small style={{ color: '#9aa4b8', fontSize: 11, marginTop: 4, display: 'block' }}>
                  Enter any valid model ID supported by {meta.name} and click Add or Save Settings.
                </small>
              </div>
            )}
          </>
        )}

        {tab === 'privacy' && (
          <div className="privacy-settings">
            <div className="field">
              <label>Processing mode</label>
              <select
                value={privacy.processingMode}
                onChange={(e) =>
                  setPrivacy({
                    ...privacy,
                    processingMode: e.target.value as 'cloud' | 'local-only',
                    allowCloudRequests: e.target.value === 'cloud'
                  })
                }
              >
                <option value="cloud">Cloud &amp; Local (Gemini + local endpoints)</option>
                <option value="local-only">Local-only (Ollama / localhost only)</option>
              </select>
            </div>

            <label className="privacy-check">
              <input
                type="checkbox"
                checked={privacy.autoDeleteScreenshots !== false}
                onChange={(e) => setPrivacy({ ...privacy, autoDeleteScreenshots: e.target.checked })}
              />
              <span>
                <b>Auto-strip snip screenshots after sending</b>
                <small>Removes base64 snip images from stored chat and annotation history.</small>
              </span>
            </label>

            <label className="privacy-check">
              <input
                type="checkbox"
                checked={privacy.localIndexing !== false}
                onChange={(e) => setPrivacy({ ...privacy, localIndexing: e.target.checked })}
              />
              <span>
                <b>Enable in-memory / local paper RAG indexing</b>
                <small>Builds structure-aware BM25 + n-gram index for grounded answers.</small>
              </span>
            </label>

            <div className="privacy-data-controls">
              <b>Delete stored data</b>
              <p>
                Removes saved annotations, reading memory, and knowledge base entries from browser
                storage. Your original PDF files are untouched.
              </p>
              {privacyDocs.map((d) => (
                <button
                  type="button"
                  className="btn"
                  key={d.filePath}
                  onClick={async () => {
                    const deleted = await onDeleteDocumentData(d);
                    if (deleted) {
                      setPrivacyDocs((prev) => prev.filter((item) => item.filePath !== d.filePath));
                    }
                  }}
                >
                  {d.title || d.fileName}: delete local data
                </button>
              ))}
              <button type="button" className="btn" onClick={onDeleteConversations}>
                Delete all saved conversations
              </button>
            </div>
          </div>
        )}

        <div className="field">
          <label>Assistant Instructions</label>
          <textarea rows={3} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
        </div>

        <div className="modal-attribution">
          <span>© 2026 Ahpatsum15 · All Rights Reserved · Made by Ahpatsum15</span>
          <a
            className="attribution-link"
            href="https://github.com/Ahpatsum15"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Github size={13} />
            <span>GitHub (@Ahpatsum15)</span>
            <ExternalLink size={11} />
          </a>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
