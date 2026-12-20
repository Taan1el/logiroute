/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { localFirstBuild } from './localBuild.js';

// `npm run build:pages` builds with --mode pages: assets are served from
// /logiroute/ on GitHub Pages and the client swaps the HTTP API for the
// in-browser demo store. The Pages build is also a local-first app: a
// Content-Security-Policy with no external hosts, a web app manifest and an
// offline service worker.
export default defineConfig(({ mode }) => {
  const isPagesBuild = mode === 'pages';
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      react(),
      ...(isPagesBuild
        ? [localFirstBuild({
            base: '/logiroute/',
            id: 'logiroute',
            name: 'LogiRoute',
            description: 'Plans stop order per vehicle from your own stop list, in this browser.',
            themeColor: '#e8ede4',
          })]
        : []),
    ],
    base: isPagesBuild ? '/logiroute/' : '/',
    // Fonts stay files, never data: URIs, so the policy can forbid data: fonts. The server sends the same policy with the normal build.
    build: { assetsInlineLimit: 0 },
    define: {
      'import.meta.env.VITE_DEMO_MODE': JSON.stringify(isPagesBuild ? 'true' : 'false'),
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: env.VITE_API_TARGET || 'http://localhost:4000',
          changeOrigin: true,
        },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      // The accessibility scans walk the whole planner and take about 4 s on
      // their own, so the 5 s default fails them on a busy machine.
      testTimeout: 15000,
    },
  };
});
