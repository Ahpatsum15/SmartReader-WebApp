export interface ProviderModel {
  id: string;
  label: string;
}

export interface ProviderMeta {
  id: string;
  name: string;
  requiresKey: boolean;
  isCliProvider?: boolean;
  defaultCliCommand?: string;
  keyPlaceholder?: string;
  envHint?: string;
  hasBaseUrl?: boolean;
  optionalBaseUrl?: boolean;
  defaultBaseUrl?: string;
  defaultModel: string;
  models: ProviderModel[];
}

export const PROVIDERS: Record<string, ProviderMeta> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini (API Key)',
    requiresKey: true,
    keyPlaceholder: 'Enter Gemini API Key (AIza...)',
    defaultModel: 'gemini-4-hydrogen',
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Flash / Hydrogen (Fast & Multimodal)' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Pro / Neon (STEM, Math & Reasoning)' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deep Reasoning & Proofs)' },
      { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Ultra-fast)' },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
      { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' }
    ]
  },
  antigravity: {
    id: 'antigravity',
    name: 'Google Antigravity (Subscription CLI / Proxy)',
    requiresKey: false,
    isCliProvider: true,
    defaultCliCommand: 'agy',
    hasBaseUrl: true,
    optionalBaseUrl: true,
    defaultBaseUrl: '',
    defaultModel: 'default',
    models: [
      { id: 'default', label: 'Antigravity Default (Account Setting)' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Flash / Hydrogen' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Pro / Neon' },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
      { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }
    ]
  },
  claude_code: {
    id: 'claude_code',
    name: 'Claude Code (Subscription CLI)',
    requiresKey: false,
    isCliProvider: true,
    defaultCliCommand: 'claude',
    defaultModel: 'default',
    models: [
      { id: 'default', label: 'Claude Code Default (Account Setting)' },
      { id: 'sonnet', label: 'Claude Sonnet (Balanced)' },
      { id: 'opus', label: 'Claude Opus (Deep Reasoning)' },
      { id: 'haiku', label: 'Claude Haiku (Fast)' },
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { id: 'claude-opus-4-1', label: 'Claude Opus 4.1' }
    ]
  },
  openai: {
    id: 'openai',
    name: 'OpenAI ChatGPT (API Key)',
    requiresKey: true,
    keyPlaceholder: 'Enter OpenAI API Key (sk-...)',
    defaultModel: 'gpt-4o',
    models: [
      { id: 'gpt-4o', label: 'GPT-4o (High Intelligence)' },
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini (Fast & Efficient)' },
      { id: 'gpt-4-turbo', label: 'GPT-4 Turbo' }
    ]
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude (API Key)',
    requiresKey: true,
    keyPlaceholder: 'Enter Anthropic API Key (sk-ant-...)',
    defaultModel: 'claude-3-5-sonnet-20241022',
    models: [
      { id: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet (Superior Analysis)' },
      { id: 'claude-3-5-haiku-20241030', label: 'Claude 3.5 Haiku (Lightning Fast)' }
    ]
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama (Local)',
    requiresKey: false,
    hasBaseUrl: true,
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.2-vision',
    models: [
      { id: 'llama3.2-vision', label: 'Llama 3.2 Vision (Multimodal)' },
      { id: 'qwen2.5:14b', label: 'Qwen 2.5 14B' },
      { id: 'gemma3:12b', label: 'Gemma 3 12B' },
      { id: 'deepseek-r1:14b', label: 'DeepSeek R1 14B' }
    ]
  },
  custom: {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    requiresKey: true,
    hasBaseUrl: true,
    defaultBaseUrl: 'http://localhost:8000/v1',
    keyPlaceholder: 'Optional Endpoint Token / API Key',
    defaultModel: 'default',
    models: []
  }
};

export function getProviderMeta(providerId: string): ProviderMeta {
  return PROVIDERS[providerId] || PROVIDERS.gemini;
}
