import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const PDFJS_ASSET_DIRS = ['wasm', 'cmaps', 'standard_fonts', 'iccs'] as const;

const PDFJS_MIME_TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.icc': 'application/octet-stream',
};

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Serves pdfjs-dist static decoder/font assets (JBIG2 WASM, CMaps, ICCs, standard fonts)
      // in dev mode and copies them to dist/pdfjs/ for web & Electron production builds.
      {
        name: 'pdfjs-static-assets',
        configureServer(server) {
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          server.middlewares.use('/pdfjs', (req, res, next) => {
            const rawUrl = (req.url || '').split('?')[0];
            let decodedPath = '';
            try {
              decodedPath = decodeURIComponent(rawUrl);
            } catch {
              res.statusCode = 400;
              res.end('Bad Request');
              return;
            }
            const cleanRel = decodedPath.replace(/^\/+/, '');
            const slashIdx = cleanRel.indexOf('/');
            if (slashIdx <= 0) {
              next();
              return;
            }
            const group = cleanRel.slice(0, slashIdx) as (typeof PDFJS_ASSET_DIRS)[number];
            const subPath = cleanRel.slice(slashIdx + 1);
            if (!PDFJS_ASSET_DIRS.includes(group) || !subPath) {
              next();
              return;
            }
            const groupDir = path.resolve(pdfjsRoot, group);
            const targetFile = path.resolve(groupDir, subPath);
            if (targetFile !== groupDir && !targetFile.startsWith(groupDir + path.sep)) {
              res.statusCode = 403;
              res.end('Forbidden');
              return;
            }
            if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
              next();
              return;
            }
            const ext = path.extname(targetFile).toLowerCase();
            res.setHeader('Content-Type', PDFJS_MIME_TYPES[ext] || 'application/octet-stream');
            fs.createReadStream(targetFile).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
          const distPdfjsDir = path.resolve(__dirname, 'dist/pdfjs');
          if (!fs.existsSync(path.resolve(__dirname, 'dist'))) {
            return;
          }
          for (const dir of PDFJS_ASSET_DIRS) {
            const srcDir = path.resolve(pdfjsRoot, dir);
            const destDir = path.resolve(distPdfjsDir, dir);
            if (fs.existsSync(srcDir)) {
              fs.cpSync(srcDir, destDir, {recursive: true, force: true});
            }
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      sourcemap: false,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
