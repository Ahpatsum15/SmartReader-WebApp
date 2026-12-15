import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const electronDir = path.join(rootDir, 'electron');
const electronBinDir = path.join(electronDir, 'node_modules', '.bin');
const rootBinDir = path.join(rootDir, 'node_modules', '.bin');
const isWin = process.platform === 'win32';

function bunCmd() {
  return isWin ? 'bun.exe' : 'bun';
}

function resolveBin(name) {
  const candidates = [
    path.join(electronBinDir, isWin ? `${name}.cmd` : name),
    path.join(rootBinDir, isWin ? `${name}.cmd` : name),
  ];
  return candidates.find((p) => fs.existsSync(p)) || name;
}

function ensureDesktopDeps() {
  const electronPkgPath = path.join(electronDir, 'node_modules', 'electron', 'package.json');
  const builderPkgPath = path.join(electronDir, 'node_modules', 'electron-builder', 'package.json');
  if (!fs.existsSync(electronPkgPath) || !fs.existsSync(builderPkgPath)) {
    console.log('Installing Electron desktop dependencies in electron/node_modules with Bun...');
    execFileSync(bunCmd(), ['install', '--cwd', electronDir], {
      cwd: rootDir,
      stdio: 'inherit',
      shell: isWin,
    });
  }
  const electronPkg = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8'));
  return electronPkg.version;
}

function runCommand(binName, args) {
  const env = {
    ...process.env,
    PATH: `${electronBinDir}${path.delimiter}${rootBinDir}${path.delimiter}${process.env.PATH || ''}`,
  };
  const result = spawnSync(resolveBin(binName), args, {
    cwd: rootDir,
    stdio: 'inherit',
    env,
    shell: isWin,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const mode = process.argv[2];

if (mode === 'setup') {
  ensureDesktopDeps();
  process.exit(0);
}

const electronVersion = ensureDesktopDeps();

if (mode === 'dev') {
  runCommand('concurrently', [
    '-k',
    'vite --port=5173',
    'wait-on http://localhost:5173 && electron . --dev',
  ]);
} else if (mode === 'start') {
  runCommand('vite', ['build']);
  runCommand('electron', ['.']);
} else if (mode === 'win' || mode === 'mac' || mode === 'linux') {
  runCommand('vite', ['build']);
  runCommand('electron-builder', [
    '--projectDir',
    '.',
    `--${mode}`,
    `-c.electronVersion=${electronVersion}`,
  ]);
} else {
  console.error(`Unknown desktop mode: ${mode || '(missing)'}`);
  process.exit(1);
}
