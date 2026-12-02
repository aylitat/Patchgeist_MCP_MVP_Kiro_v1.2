import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The UI is built to dist-web/ and served by the Patchgeist HTTP host.
// In development, /api is proxied to a locally running server on port 7820.
export default defineConfig({
  // GitHub Pages serves the demo under /<repo>/. Set VITE_BASE in CI; local builds use /.
  base: process.env['VITE_BASE'] ?? '/',
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../dist-web', import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:7820' },
  },
});
