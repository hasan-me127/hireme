import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'";

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [
    react(),
    {
      // The dev server needs inline scripts for hot reload, so the policy is added to the built page only.
      name: 'csp-on-build',
      transformIndexHtml: (html, ctx) =>
        html.replace('<!--csp-->', ctx.server ? '' : `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    },
  ],
  server: { port: 5173, strictPort: true },
  // Fonts stay as files: the page's safety rules refuse fonts packed into the stylesheet.
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0 },
});
