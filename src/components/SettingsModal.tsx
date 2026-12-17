import React, { useState } from 'react';
import { Github, ExternalLink, Eye, EyeOff, Trash2 } from 'lucide-react';
import { PROVIDERS, getProviderMeta } from '../utils/providers';
import { isElectronEnv } from '../utils/platform';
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
  const isElectron = isElectronEnv();
  const [provider, setProvider] = useState(config?.provider || 'gemini');
  const [tab, setTab] = useState<'provider' | 'privacy'>('provider');
  const [saveError, setSaveError] = useState('');
  const [privacyDocs, setPrivacyDocs] = useState(openDocs);
  const [showApiKey, setShowApiKey] = useState(false);
  const [clearedKeys, setClearedKeys] = useState<Record<string, boolean>>({});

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
  const savedProviderMeta = config?.providers?.[provider];
  const hasSavedKey = Boolean(savedProviderMeta?.hasApiKey) && !clearedKeys[provider];
  const savedKeySuffix = !clearedKeys[provider] ? savedProviderMeta?.apiKeySuffix || '' : '';
  const savedKeySource = savedProviderMeta?.credentialSource || '';
  const savedCustomModels = customModelsByProvider[provider] || [];
  const allPresetAndSavedIds = new Set([...meta.models.map((m) => m.id), ...savedCustomModels]);
  const isKnownModel = allPresetAndSavedIds.has(current.model);
  const showingCustomInput =
    meta.hasBaseUrl || Boolean(useCustomModelInput[provider]) || (!isKnownModel && Boolean(current.model));

  const updateCurrent = (patch: Partial<{ model: string; baseUrl: string; apiKey: string }>) => {
    if (patch.apiKey !== undefined && patch.apiKey.trim()) {
      setClearedKeys((prev) => (prev[provider] ? { ...prev, [provider]: false } : prev));
    }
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
    const normalizedProviders: Record<
      string,
      { model: string; baseUrl?: string; apiKey?: string; clearApiKey?: boolean }
    > = {};
    const updatedCustomModels: Record<string, string[]> = { ...customModelsByProvider };
    let customModelsChanged = false;
    for (const [pid, cfg] of Object.entries(providersState)) {
      const providerMeta = getProviderMeta(pid);
      const cleanedModel = (cfg.model || '').trim().replace(/^models\//i, '') || providerMeta.defaultModel;
      const trimmedKey = (cfg.apiKey || '').trim();
      const wasSaved = Boolean(config?.providers?.[pid]?.hasApiKey);
      const shouldClearKey =
        Boolean(clearedKeys[pid] && !trimmedKey) || (!isElectron && wasSaved && !trimmedKey);

      normalizedProviders[pid] = {
        ...cfg,
        model: cleanedModel,
        apiKey: trimmedKey,
        ...(shouldClearKey ? { clearApiKey: true } : {})
      };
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
                  setShowApiKey(false);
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <label style={{ marginBottom: 0 }}>API Key ({meta.name})</label>
                {hasSavedKey ? (
                  <span style={{ fontSize: 11, color: '#86efac' }}>
                    Active: {savedKeySuffix ? `…${savedKeySuffix}` : 'Saved'}
                    {savedKeySource === 'environment'
                      ? ' (env)'
                      : savedKeySource === 'os-keyring'
                      ? ' (keyring)'
                      : ''}
                  </span>
                ) : (
                  <span style={{ fontSize: 11, color: '#9aa4b8' }}>
                    {clearedKeys[provider] ? 'Will be cleared on Save' : 'Not set'}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <input
                  type={showApiKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  style={{ flex: 1 }}
                  placeholder={
                    hasSavedKey
                      ? savedKeySuffix
                        ? `Saved (…${savedKeySuffix}) — paste a new key to replace`
                        : 'Saved — paste a new key to replace'
                      : provider === 'gemini'
                      ? 'Enter your Gemini API Key (AIza...)'
                      : 'Enter API Key'
                  }
                  value={current.apiKey || ''}
                  onChange={(e) => updateCurrent({ apiKey: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-icon"
                  onClick={() => setShowApiKey((v) => !v)}
                  title={showApiKey ? 'Hide API key' : 'Show API key'}
                >
                  {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                {(hasSavedKey || Boolean((current.apiKey || '').trim())) && (
                  <button
                    type="button"
                    className="btn btn-icon"
                    onClick={() => {
                      updateCurrent({ apiKey: '' });
                      setClearedKeys((prev) => ({ ...prev, [provider]: true }));
                    }}
                    title="Clear saved API key"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              <small style={{ color: '#9aa4b8', fontSize: 11, marginTop: 4, display: 'block' }}>
                {isElectron
                  ? 'Encrypted in your OS keyring. Paste a new key and click Save Settings to switch immediately.'
                  : 'Stored locally in your browser. Paste a new key and click Save Settings to switch immediately.'}
                {provider === 'gemini'
                  ? ' Note: Gemini enforces free-tier rate limits per Google Cloud project—keys in the same project share one quota.'
                  : ''}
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
