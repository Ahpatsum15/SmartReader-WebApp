const fs = require('fs');
const path = require('path');

function createCredentialVault(safeStorage) {
  const available = () => Boolean(safeStorage?.isEncryptionAvailable?.()) && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  return {
    available,
    encrypt(secret) {
      if (!secret) return '';
      if (!available()) throw new Error('Secure credential storage is unavailable.');
      return safeStorage.encryptString(secret).toString('base64');
    },
    decrypt(value) {
      if (!value || !available()) return '';
      try { return safeStorage.decryptString(Buffer.from(value, 'base64')); } catch { return ''; }
    }
  };
}

function isLocalProvider(provider, providerConfig = {}) {
  if (!['ollama', 'custom'].includes(provider)) return false;
  try {
    const url = new URL(providerConfig.baseUrl || (provider === 'ollama' ? 'http://localhost:11434/v1' : ''));
    return url.protocol === 'http:' && (['localhost', '127.0.0.1', '::1'].includes(url.hostname.toLowerCase()) || url.hostname.toLowerCase().endsWith('.localhost'));
  } catch { return false; }
}

function assertProviderAllowed(config, provider) {
  const privacy = config.privacy || {};
  if (privacy.providerPermissions?.[provider] === false) throw new Error(`The ${provider} provider is disabled in Privacy settings.`);
  const local = isLocalProvider(provider, config.providers?.[provider]);
  if (privacy.processingMode === 'local-only' && !local) throw new Error('Local-only mode blocks this provider. Select Ollama or a loopback custom endpoint.');
  if (!local && privacy.allowCloudRequests !== true) throw new Error('External AI requests are disabled. Review Privacy settings to allow this provider to receive prompts and retrieved excerpts.');
}

function validatePdfFile(filePath, maxBytes = 2 * 1024 * 1024 * 1024) {
  if (typeof filePath !== 'string' || path.extname(filePath).toLowerCase() !== '.pdf') throw new Error('Only PDF files can be opened.');
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size < 8 || stat.size > maxBytes) throw new Error('PDF file is empty or exceeds the 2 GB processing limit.');
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(5);
    fs.readSync(fd, header, 0, 5, 0);
    if (header.toString('ascii') !== '%PDF-') throw new Error('File does not have a valid PDF signature.');
  } finally { fs.closeSync(fd); }
  return fs.realpathSync(filePath);
}

function sanitizeMessages(messages, { autoDeleteScreenshots = true, retentionDays = 0, now = Date.now() } = {}) {
  const cutoff = Number(retentionDays) > 0 ? now - Number(retentionDays) * 86400000 : 0;
  return (Array.isArray(messages) ? messages : []).filter(message => {
    const timestamp = message.createdAt ? Date.parse(message.createdAt) : Number(String(message.id || '').match(/(\d{13})/)?.[1] || 0);
    return !cutoff || !timestamp || timestamp >= cutoff;
  }).map(message => {
    if (!autoDeleteScreenshots || !message.imageBase64) return message;
    const { imageBase64, ...withoutImage } = message;
    return withoutImage;
  });
}

function redactConfigSecrets(config) {
  const copy = JSON.parse(JSON.stringify(config || {}));
  delete copy.apiKey;
  for (const provider of Object.values(copy.providers || {})) {
    provider.hasApiKey = Boolean(provider.apiKey || provider.apiKeyEncrypted);
    provider.apiKey = '';
    delete provider.apiKeyEncrypted;
  }
  if (copy.zotero) {
    copy.zotero.hasApiKey = Boolean(copy.zotero.apiKey || copy.zotero.apiKeyEncrypted);
    copy.zotero.apiKey = '';
    delete copy.zotero.apiKeyEncrypted;
  }
  return copy;
}

function safeErrorName(error) {
  return typeof error?.name === 'string' ? error.name.slice(0, 40) : 'Error';
}

module.exports = { createCredentialVault, isLocalProvider, assertProviderAllowed, validatePdfFile, sanitizeMessages, redactConfigSecrets, safeErrorName };
