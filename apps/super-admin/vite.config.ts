import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Caddy serves this build under the same path: docker/caddy/Caddyfile.
  base: '/super-admin/',
  plugins: [react(), tailwindcss()],
  server: { port: 5174, proxy: { '/platform': 'http://localhost:3000' } },
  test: { environment: 'jsdom', testTimeout: 15_000 },
});
