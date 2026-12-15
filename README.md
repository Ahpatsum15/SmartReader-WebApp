# Smart Reader

Smart Reader is an advanced, cross-platform academic paper reading and research assistant designed to help researchers, students, and professionals analyze complex scientific papers efficiently.

## Features

- **Multi-Model AI Support**: Connect and switch between top AI providers including OpenAI ChatGPT, Anthropic Claude, Google Gemini, local Ollama models, and custom OpenAI-compatible endpoints using your own API keys and credits.
- **Cross-Platform Compatibility**: Fully optimized for web browsers, Windows, macOS, and Linux.
- **Zotero Library Integration**: Sync and import references and PDFs directly from your Zotero library (local SQLite or Zotero Web API).
- **AI-Powered Paper Verification**: Automatically verify and extract accurate paper titles, authors, DOIs, and references using your chosen AI model.
- **Smart RAG & Local Indexing**: Structure-aware BM25 and n-gram retrieval for grounded, citation-backed answers.
- **Study Cards & Notebooks**: Extract excerpts, build flashcards with spaced repetition, and take research notes.

## Getting Started (Web App with Bun)

### Prerequisites
- **Bun** (fast JavaScript runtime & package manager) and **Node.js** `>= 22.13.0` (required for runtime execution).
  - To install Bun:
    ```bash
    curl -fsSL https://bun.sh/install | bash
    ```

1. **Install dependencies**:
   ```bash
   bun install
   ```

2. **Start the web development server** (runs on `http://localhost:3000`):
   ```bash
   bun run dev
   ```

3. **Build & run the production web server**:
   ```bash
   bun run build
   bun start
   ```

---

## Building the Desktop App (Step-by-Step with Bun)

Smart Reader packages as a native **Electron** desktop application using `electron-builder`. Desktop binaries (`electron` and `electron-builder`) are declared separately in `electron/package.json` so web installs remain compact and are installed automatically into `electron/node_modules` the first time you run any desktop script (or manually via `bun run electron:setup`). Packaged installers are written to the `release/` directory.

> **Optional Python backend extras**: Core PDF viewing, TOC extraction, annotations, RAG search, AI chat, paper verification, flashcards, and notebooks run natively in JavaScript/Electron with zero external binaries. If you also want local SQLite Zotero library inspection or symbolic SymPy equation verification, ensure **Python 3** is installed (plus `pip install pypdf sympy` for SymPy verification).

### Running Desktop Mode Locally (All OS)
- **Live development window** (Vite + Electron hot window):
  ```bash
  bun run electron:dev
  ```
- **Build bundle and launch Electron directly**:
  ```bash
  bun run electron:start
  ```

---

### 1. Linux (Kali Linux / Ubuntu / Debian)
Generates an **AppImage** (universal portable Linux binary) and a **`.deb`** installer in `release/`.

1. **Install system prerequisites** (Kali / Debian / Ubuntu):
   ```bash
   sudo apt update
   sudo apt install -y libgtk-3-0 libnss3 libasound2t64 libxss1 libgbm1 python3
   ```
   *(On older Debian/Ubuntu releases where `libasound2t64` does not exist, use `libasound2` instead.)*

2. **Install dependencies with Bun**:
   ```bash
   bun install
   ```

3. **Build the Linux desktop installers**:
   ```bash
   bun run dist:linux
   ```

4. **Run or install the built package from `release/`**:
   - **AppImage**:
     ```bash
     chmod +x release/*.AppImage
     ./release/*.AppImage
     ```
     *(If running as `root` on Kali Linux or without user-namespace sandboxing enabled, pass `--no-sandbox`: `./release/*.AppImage --no-sandbox`.)*
   - **`.deb` package**:
     ```bash
     sudo apt install ./release/*.deb
     smart-reader
     ```

---

### 2. Windows (Windows 10 / 11)
Generates an **NSIS installer (`Setup.exe`)** and a **portable `.exe`** in `release/`.

1. **Install prerequisites**:
   - Install **Bun** and **Node.js 22 LTS** from [nodejs.org](https://nodejs.org/).
   - *(Optional)* Install **Python 3** from [python.org](https://www.python.org/) (check *"Add Python to PATH"*) for local Zotero SQLite syncing.

2. **Install dependencies** (in PowerShell or Command Prompt):
   ```powershell
   bun install
   ```

3. **Build the Windows desktop installers**:
   ```powershell
   bun run dist:win
   ```
   *(If Windows Defender / symlink permissions cause an archive extraction error during `electron-builder`, run PowerShell as Administrator or enable Windows **Developer Mode**.)*

4. **Run**:
   Open `release\Smart Reader Setup *.exe` to install, or launch the portable executable directly from `release\`.

---

### 3. macOS (Apple Silicon & Intel)
Generates a **`.dmg`** disk image and **`.zip`** archive in `release/`.

1. **Install prerequisites**:
   - Install Xcode Command Line Tools, Bun, and Node.js 22 LTS (e.g., via Homebrew):
     ```bash
     xcode-select --install
     brew install bun node@22
     ```

2. **Install dependencies**:
   ```bash
   bun install
   ```

3. **Build the macOS app bundle & `.dmg`**:
   ```bash
   bun run dist:mac
   ```
   *(Note: macOS `.dmg` builds must be run on macOS. Unsigned local builds can be opened via **Right-click → Open** or **System Settings → Privacy & Security → Open Anyway**.)*

4. **Install**:
   Open the generated `.dmg` in `release/` and drag **Smart Reader.app** into **Applications**.

## Author & Copyright

Made by **Ahpatsum15** — [github.com/Ahpatsum15](https://github.com/Ahpatsum15)

## License

Copyright © 2026 Ahpatsum15. All Rights Reserved.
This software is provided under source-available, non-commercial terms. See the [LICENSE](LICENSE) file for details.
