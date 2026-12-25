import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function katexWoff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/katex/dist/katex.min.css')) return null;
      return code.replace(/,url\(fonts\/[^)]*\.woff\) format\("woff"\),url\(fonts\/[^)]*\.ttf\) format\("truetype"\)/g, '');
    }
  };
}

export default defineConfig({
  root: 'web',
  plugins: [react(), katexWoff2Only()],
  build: {
    outDir: '../internal/server/frontend',
    emptyOutDir: true,
    chunkSizeWarningLimit: 650
  },
  server: {
    proxy: {
      // The server takes a request only from its own origin: Origin must name the request's Host. The proxy keeps the
      // browser's Host, so a request from this dev server passes that check.
      '/api': { target: 'http://127.0.0.1:4317', changeOrigin: false }
    }
  }
});
