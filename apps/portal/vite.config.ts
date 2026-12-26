import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Caddy serves this app under /portail/, next to the ERP.
  base: '/portail/',
  plugins: [react(), tailwindcss()],
  server: { port: 5176, proxy: { '/portal': 'http://localhost:3000' } },
  test: { environment: 'jsdom', testTimeout: 15_000, setupFiles: ['test/setup.ts'] },
});
