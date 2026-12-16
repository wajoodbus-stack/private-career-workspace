import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Keeps strict `script-src 'self'` CSP in production builds while allowing Vite HMR preamble during local dev
function devCspPlugin() {
  return {
    name: 'dev-csp-relax',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        "script-src 'self';",
        "script-src 'self' 'unsafe-inline';"
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), devCspPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
  },
  optimizeDeps: {
    include: ['jspdf', 'lucide-react'],
  },
});
