# Smart Reader

Smart Reader is an advanced, cross-platform academic paper reading and research assistant designed to help researchers, students, and professionals analyze complex scientific papers efficiently.

## Features

- **Multi-Model AI Support**: Connect and switch between top AI providers including OpenAI ChatGPT, Anthropic Claude, Google Gemini, local Ollama models, and custom OpenAI-compatible endpoints using your own API keys and credits.
- **Cross-Platform Compatibility**: Fully optimized for web browsers, Windows, macOS, and Linux.
- **Zotero Library Integration**: Sync and import references and PDFs directly from your Zotero library (local SQLite or Zotero Web API).
- **AI-Powered Paper Verification**: Automatically verify and extract accurate paper titles, authors, DOIs, and references using your chosen AI model.
- **Smart RAG & Local Indexing**: Structure-aware BM25 and n-gram retrieval for grounded, citation-backed answers.
- **Study Cards & Notebooks**: Extract excerpts, build flashcards with spaced repetition, and take research notes.

## Getting Started

### Prerequisites
- **Node.js** `>= 20.19.0` (`>= 22.13.0` recommended, e.g. via `nvm` on Kali Linux / Debian) and `npm`.

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start development server:
   ```bash
   npm run dev
   ```

3. Build for production:
   ```bash
   npm run build
   ```

## Author & Copyright

Made by **Ahpatsum15** — [github.com/Ahpatsum15](https://github.com/Ahpatsum15)

## License

Copyright © 2026 Ahpatsum15. All Rights Reserved.
This software is provided under source-available, non-commercial terms. See the [LICENSE](LICENSE) file for details.
