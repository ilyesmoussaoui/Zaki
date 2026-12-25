import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Caddy serves this app under /van/, next to the ERP.
  base: '/van/',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Zaki Tournée',
        short_name: 'Zaki',
        description: 'Vente sur camion, avec ou sans réseau.',
        lang: 'fr',
        start_url: '/van/',
        scope: '/van/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#1A1C52',
        theme_color: '#1A1C52',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg}'],
        navigateFallback: '/van/index.html',
        // Every answer of the API is either signed or private. None may come from a cache.
        runtimeCaching: [],
        maximumFileSizeToCacheInBytes: 4_000_000,
      },
    }),
  ],
  server: {
    port: 5175,
    proxy: { '/api': 'http://localhost:3000', '/sync': 'http://localhost:3000' },
  },
  test: { environment: 'jsdom', testTimeout: 15_000, setupFiles: ['test/setup.ts'] },
});
