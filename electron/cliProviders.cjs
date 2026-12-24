const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_TIMEOUT_MS = 180000;
const CHECK_TIMEOUT_MS = 5000;
const MAX_PROMPT_CHARS = 240000;
const SAFE_MODEL_RE = /^[a-zA-Z0-9._:/-]{1,100}$/;
const ALLOWED_BARE_COMMANDS = {
  claude_code: ['claude'],
  antigravity: ['agy', 'antigravity']
};

function getCandidateSearchDirs() {
  const home = os.homedir();
  const envDirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);

  const extraDirs =
    process.platform === 'win32'
      ? [
          path.join(home, '.local', 'bin'),
          path.join(home, '.bun', 'bin'),
          path.join(home, 'AppData', 'Roaming', 'npm'),
          path.join(home, 'AppData', 'Local', 'Programs', 'Antigravity', 'bin'),
          path.join(home, '.antigravity', 'bin')
        ]
      : [
          path.join(home, '.local', 'bin'),
          path.join(home, '.bun', 'bin'),
          path.join(home, '.npm-global', 'bin'),
          path.join(home, '.antigravity', 'bin'),
          path.join(home, '.cargo', 'bin'),
          '/usr/local/bin',
          '/opt/homebrew/bin',
          '/usr/bin'
        ];

  return Array.from(new Set([...envDirs, ...extraDirs]));
}

function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function findCommandInDirs(cmdName) {
  const dirs = getCandidateSearchDirs();
  const exts =
    process.platform === 'win32'
      ? ['', '.exe', '.cmd', '.bat']
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${cmdName}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function resolveCliBinary(provider, customCliPath = '') {
  const trimmed = String(customCliPath || '').trim();
  const allowedBare = ALLOWED_BARE_COMMANDS[provider] || [];

  if (trimmed) {
    if (/[\r\n\0;|&$`><]/.test(trimmed)) {
      throw new Error('CLI path contains invalid characters.');
    }
    if (allowedBare.includes(trimmed)) {
      return findCommandInDirs(trimmed);
    }
    const expanded = trimmed.startsWith('~/') ? path.join(os.homedir(), trimmed.slice(2)) : trimmed;
    if (!path.isAbsolute(expanded)) {
      throw new Error(
        `Custom CLI path must be an absolute path to the executable or one of: ${allowedBare.join(', ')}.`
      );
    }
    if (!isExecutableFile(expanded)) {
      return null;
    }
    return expanded;
  }

  for (const cmd of allowedBare) {
    const found = findCommandInDirs(cmd);
    if (found) return found;
  }
  return null;
}

function sanitizeCliEnv(provider) {
  const env = { ...process.env };
  const extraPaths = getCandidateSearchDirs();
  env.PATH = extraPaths.join(path.delimiter);
  // Strip API key env var for Claude Code so the CLI uses the user's logged-in Claude subscription
  if (provider === 'claude_code') {
    delete env.ANTHROPIC_API_KEY;
  }
  return env;
}

function spawnCliOnce(binaryPath, args, { stdinText = '', env, cwd = os.tmpdir(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, args, {
      cwd,
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {}
      reject(new Error(`CLI timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
    });

    try {
      if (stdinText) {
        child.stdin.write(stdinText, 'utf8');
      }
      child.stdin.end();
    } catch {
      // ignore EPIPE if process exited immediately
    }
  });
}

async function checkCliProvider(provider, customCliPath = '') {
  if (!ALLOWED_BARE_COMMANDS[provider]) {
    return { installed: false, binaryPath: null, version: '', error: `Unsupported CLI provider: ${provider}` };
  }
  let binaryPath = null;
  try {
    binaryPath = resolveCliBinary(provider, customCliPath);
  } catch (err) {
    return { installed: false, binaryPath: null, version: '', error: err?.message || 'Invalid CLI path' };
  }
  if (!binaryPath) {
    const label = provider === 'claude_code' ? 'Claude Code CLI (`claude`)' : 'Google Antigravity CLI (`agy`)';
    const setupHint =
      provider === 'claude_code'
        ? "Install Claude Code and sign in with 'claude auth login' (or specify the full binary path)."
        : "Install Google Antigravity CLI ('agy') and sign in, or enter a local Antigravity Proxy URL (e.g. http://localhost:8080/v1).";
    return { installed: false, binaryPath: null, version: '', error: `${label} not found. ${setupHint}` };
  }

  try {
    const res = await spawnCliOnce(binaryPath, ['--version'], {
      env: sanitizeCliEnv(provider),
      timeoutMs: CHECK_TIMEOUT_MS
    });
    const version = (res.stdout || res.stderr || '').split(/\r?\n/)[0].trim().slice(0, 120);
    return { installed: true, binaryPath, version: version || 'Detected', error: '' };
  } catch (err) {
    return {
      installed: true,
      binaryPath,
      version: 'Detected',
      error: err?.message || ''
    };
  }
}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

function writeAttachedImagesToDir(requestTempDir, current) {
  const rawImages = [];
  if (current?.imageBase64 && typeof current.imageBase64 === 'string') {
    rawImages.push(current.imageBase64);
  }
  if (Array.isArray(current?.extraImages)) {
    for (const img of current.extraImages) {
      if (typeof img === 'string' && img) rawImages.push(img);
    }
  }
  const savedPaths = [];
  for (let i = 0; i < rawImages.length; i++) {
    const raw = rawImages[i].trim();
    const match = raw.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
    const ext = match
      ? match[1].toLowerCase() === 'jpeg'
        ? 'jpg'
        : match[1].toLowerCase()
      : 'png';
    const b64 = match ? match[2].replace(/\s+/g, '') : raw.replace(/^data:image\/\w+;base64,/, '').replace(/\s+/g, '');
    if (!b64) continue;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) continue;
    const fileName = i === 0 ? `snip.${ext}` : `snip_${i + 1}.${ext}`;
    const fullPath = path.join(requestTempDir, fileName);
    fs.writeFileSync(fullPath, buf, { mode: 0o600 });
    savedPaths.push({ fileName, fullPath });
  }
  return savedPaths;
}

function buildConversationTranscript({
  history = [],
  current,
  buildUserText,
  includeSystemPrompt = '',
  attachedImages = []
}) {
  const sections = [];
  if (includeSystemPrompt) {
    sections.push(`<system_instructions>\n${includeSystemPrompt}\n</system_instructions>`);
  }
  if (Array.isArray(history) && history.length > 0) {
    const turns = history
      .slice(-8)
      .map((msg) => {
        const speaker = msg.role === 'assistant' ? 'Assistant' : 'User';
        const txt = msg.role === 'assistant' ? String(msg.text || '') : buildUserText(msg);
        return `${speaker}:\n${txt.slice(0, 8000)}`;
      })
      .filter(Boolean);
    if (turns.length > 0) {
      sections.push(`<conversation_history>\n${turns.join('\n\n---\n\n')}\n</conversation_history>`);
    }
  }
  const currentText = buildUserText(current);
  sections.push(currentText);
  if (attachedImages.length > 0) {
    const fileLines = attachedImages
      .map((img) => `- ./${img.fileName} (path: ${img.fullPath})`)
      .join('\n');
    sections.push(
      `ATTACHED AREA-SNIP IMAGE(S) FROM THE PAPER:\n${fileLines}\nInspect the image file(s) visually before answering the user's request.`
    );
  }
  const combined = sections.join('\n\n');
  return combined.length > MAX_PROMPT_CHARS
    ? `${combined.slice(0, MAX_PROMPT_CHARS)}\n\n[...truncated to fit CLI input budget...]`
    : combined;
}

function cleanModelFlag(model) {
  const m = String(model || '').trim().replace(/^models\//i, '');
  if (!m || m.toLowerCase() === 'default') return '';
  if (!SAFE_MODEL_RE.test(m)) return '';
  return m;
}

const MAX_ANTIGRAVITY_INLINE_BYTES = process.platform === 'win32' ? 22000 : 100000;

function buildClaudeCodeArgs({
  safeSystemPrompt = '',
  safeModel = '',
  minimal = false,
  allowImageRead = false,
  addDir = ''
} = {}) {
  const args = ['--output-format', 'text'];
  if (!minimal) {
    args.push('--tools', allowImageRead ? 'Read' : '', '--no-session-persistence');
    if (allowImageRead && addDir) {
      args.push('--add-dir', addDir);
    }
  }
  if (safeSystemPrompt) args.push('--system-prompt', safeSystemPrompt);
  if (safeModel) args.push('--model', safeModel);
  args.push('-p');
  return args;
}

function buildAntigravityArgs({
  promptText = '',
  safeModel = '',
  addDir = '',
  includeOutputFormat = true,
  includeDisableSlash = true
} = {}) {
  const args = [];
  if (includeOutputFormat) args.push('--output-format', 'text');
  if (includeDisableSlash) args.push('--disable-slash-commands');
  if (addDir) args.push('--add-dir', addDir);
  if (safeModel) args.push('--model', safeModel);
  args.push(`-p=${promptText}`);
  return args;
}

async function runClaudeCodeCli({ model = '', cliPath = '', systemPrompt = '', history = [], current, buildUserText }) {
  const binaryPath = resolveCliBinary('claude_code', cliPath);
  if (!binaryPath) {
    throw new Error(
      "Claude Code CLI ('claude') was not found on this machine. Install Claude Code, run 'claude auth login' to connect your Claude subscription, or set its full path in AI Settings."
    );
  }

  const safeModel = cleanModelFlag(model);
  const safeSystemPrompt = String(systemPrompt || '').slice(0, 16000);
  const env = sanitizeCliEnv('claude_code');

  const requestTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-reader-claude-'));
  try {
    try {
      fs.chmodSync(requestTempDir, 0o700);
    } catch {}

    const attachedImages = writeAttachedImagesToDir(requestTempDir, current);
    const allowImageRead = attachedImages.length > 0;
    const stdinText = buildConversationTranscript({
      history,
      current,
      buildUserText,
      attachedImages
    });

    const fullArgs = buildClaudeCodeArgs({
      safeSystemPrompt,
      safeModel,
      minimal: false,
      allowImageRead,
      addDir: allowImageRead ? requestTempDir : ''
    });

    let result = await spawnCliOnce(binaryPath, fullArgs, { stdinText, env, cwd: requestTempDir });

    // Retry with minimal flags if an older Claude Code CLI version rejects --tools, --add-dir, or --no-session-persistence
    if (result.code !== 0 && /unknown option|unrecognized option|invalid option|unknown flag/i.test(result.stderr)) {
      const fallbackArgs = buildClaudeCodeArgs({ safeSystemPrompt, safeModel, minimal: true });
      result = await spawnCliOnce(binaryPath, fallbackArgs, { stdinText, env, cwd: requestTempDir });
    }

    if (result.code !== 0) {
      const detail = result.stderr || result.stdout || `exit code ${result.code}`;
      if (/login|auth|unauthorized|credential|api key/i.test(detail)) {
        throw new Error(`Claude Code CLI is not signed in. Run 'claude auth login' in your terminal and retry. (${detail})`);
      }
      throw new Error(`Claude Code CLI failed: ${detail}`);
    }

    return result.stdout || 'No response returned from Claude Code CLI.';
  } finally {
    try {
      fs.rmSync(requestTempDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runAntigravityCli({ model = '', cliPath = '', systemPrompt = '', history = [], current, buildUserText }) {
  const binaryPath = resolveCliBinary('antigravity', cliPath);
  if (!binaryPath) {
    throw new Error(
      "Google Antigravity CLI ('agy') was not found on this machine. Install Antigravity CLI and sign in, specify its full path in AI Settings, or enter a local Antigravity Proxy URL (e.g. http://localhost:8080/v1)."
    );
  }

  const safeModel = cleanModelFlag(model);
  const safeSystemPrompt = String(systemPrompt || '').slice(0, 16000);
  const env = sanitizeCliEnv('antigravity');

  const isFlagError = (stderr) =>
    /unknown option|unrecognized option|invalid option|unknown flag|flag provided but not defined/i.test(stderr);

  const requestTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-reader-agy-'));
  try {
    try {
      fs.chmodSync(requestTempDir, 0o700);
    } catch {}

    const attachedImages = writeAttachedImagesToDir(requestTempDir, current);
    const fullPrompt = buildConversationTranscript({
      history,
      current,
      buildUserText,
      includeSystemPrompt: safeSystemPrompt,
      attachedImages
    });

    let inlinePrompt = fullPrompt;
    let hasContextFile = false;
    if (Buffer.byteLength(fullPrompt, 'utf8') > MAX_ANTIGRAVITY_INLINE_BYTES) {
      // Paper exceeds OS single-argument length limit: store full paper in isolated per-request file
      // and pass a compact inline prompt referencing ./paper_context.txt
      const contextFile = path.join(requestTempDir, 'paper_context.txt');
      fs.writeFileSync(contextFile, fullPrompt, { encoding: 'utf8', mode: 0o600 });
      hasContextFile = true;
      const compactCurrent = {
        ...current,
        fullPaperContext: undefined
      };
      const compactTranscript = buildConversationTranscript({
        history: Array.isArray(history) ? history.slice(-4) : [],
        current: compactCurrent,
        buildUserText,
        includeSystemPrompt: safeSystemPrompt,
        attachedImages
      });
      inlinePrompt = `${compactTranscript}\n\n[Note: The complete full-paper context and conversation details are saved in ./paper_context.txt in the current working directory. Read ./paper_context.txt first so your answer uses the entire paper.]`;
      if (Buffer.byteLength(inlinePrompt, 'utf8') > MAX_ANTIGRAVITY_INLINE_BYTES) {
        inlinePrompt = inlinePrompt.slice(0, Math.floor(MAX_ANTIGRAVITY_INLINE_BYTES * 0.85));
      }
    }

    const needsDirAccess = attachedImages.length > 0 || hasContextFile;
    const fullArgs = buildAntigravityArgs({
      promptText: inlinePrompt,
      safeModel,
      addDir: needsDirAccess ? requestTempDir : '',
      includeOutputFormat: true,
      includeDisableSlash: true
    });

    let result = await spawnCliOnce(binaryPath, fullArgs, { env, cwd: requestTempDir });

    // Fallback 1: drop --add-dir / --disable-slash-commands / --model if installed agy version doesn't accept them
    if (result.code !== 0 && isFlagError(result.stderr)) {
      const fallbackArgs = buildAntigravityArgs({
        promptText: inlinePrompt,
        safeModel: '',
        addDir: '',
        includeOutputFormat: true,
        includeDisableSlash: false
      });
      result = await spawnCliOnce(binaryPath, fallbackArgs, { env, cwd: requestTempDir });
    }

    // Fallback 2: minimal -p=... only
    if (result.code !== 0 && isFlagError(result.stderr)) {
      const minimalArgs = buildAntigravityArgs({
        promptText: inlinePrompt,
        safeModel: '',
        addDir: '',
        includeOutputFormat: false,
        includeDisableSlash: false
      });
      result = await spawnCliOnce(binaryPath, minimalArgs, { env, cwd: requestTempDir });
    }

    if (result.code !== 0) {
      const detail = result.stderr || result.stdout || `exit code ${result.code}`;
      if (/login|auth|unauthorized|credential|sign in/i.test(detail)) {
        throw new Error(`Google Antigravity CLI is not signed in. Open Antigravity or sign in via 'agy' and retry. (${detail})`);
      }
      throw new Error(`Google Antigravity CLI failed: ${detail}`);
    }

    return result.stdout || 'No response returned from Google Antigravity CLI.';
  } finally {
    try {
      fs.rmSync(requestTempDir, { recursive: true, force: true });
    } catch {}
  }
}

module.exports = {
  resolveCliBinary,
  checkCliProvider,
  buildClaudeCodeArgs,
  buildAntigravityArgs,
  runClaudeCodeCli,
  runAntigravityCli
};
