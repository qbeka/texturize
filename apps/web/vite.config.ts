import { defineConfig, type Plugin } from 'vite';
import { createReadStream, existsSync, statSync, cpSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PKG = resolve(__dirname, '../../packages/texturize');
// Serve the package's scans at /textures and the MediaPipe wasm at /mediapipe, and copy both into dist.
const mounts: [string, string][] = [
  ['/textures/', resolve(PKG, 'textures')],
  ['/mediapipe/', resolve(PKG, 'node_modules/@mediapipe/tasks-vision/wasm')],
];
const TYPES: Record<string, string> = { webp: 'image/webp', wasm: 'application/wasm', js: 'text/javascript', jpg: 'image/jpeg', png: 'image/png' };
function packageAssets(): Plugin {
  let outDir = '';
  return {
    name: 'texturize-package-assets',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        for (const [prefix, dir] of mounts) {
          if (!url.startsWith(prefix)) continue;
          const f = resolve(dir, decodeURIComponent(url.slice(prefix.length)));
          if (!f.startsWith(dir) || !existsSync(f) || !statSync(f).isFile()) break;
          res.setHeader('Content-Type', TYPES[f.split('.').pop() ?? ''] ?? 'application/octet-stream');
          createReadStream(f).pipe(res);
          return;
        }
        next();
      });
    },
    closeBundle() {
      for (const [prefix, dir] of mounts) cpSync(dir, resolve(outDir, prefix.slice(1, -1)), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [packageAssets()],
  resolve: {
    alias: [
      { find: /^texturize\/element$/, replacement: resolve(__dirname, '../../packages/texturize/src/element.ts') },
      { find: /^texturize\/poster$/, replacement: resolve(__dirname, '../../packages/texturize/src/poster/index.ts') },
      { find: /^texturize\/subject$/, replacement: resolve(__dirname, '../../packages/texturize/src/subject.ts') },
      { find: /^texturize\/internal$/, replacement: resolve(__dirname, '../../packages/texturize/src/internal.ts') },
      { find: /^texturize$/, replacement: resolve(__dirname, '../../packages/texturize/src/index.ts') },
    ],
  },
  server: { port: 5171, strictPort: true },
  preview: { port: 5171, strictPort: true },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        studio: resolve(__dirname, 'studio.html'),
        demo: resolve(__dirname, 'demo/index.html'),
        lab: resolve(__dirname, 'lab.html'),
        posterLab: resolve(__dirname, 'poster-lab.html'),
        benchLive: resolve(__dirname, 'bench-live.html'),
        cssCheck: resolve(__dirname, 'css-check.html'),
      },
    },
  },
});
