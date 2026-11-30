import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  // Default to '/' on AI Studio & Vercel, or explicit repo base path (e.g. '/SymposiumApp/') on GitHub Pages
  const basePath = process.env.VITE_BASE_PATH || '/';
  const isStaticGhPagesBuild = Boolean(process.env.VITE_BASE_PATH);

  return {
    base: basePath,
    plugins: [
      {
        name: 'disable-vite-client-ws',
        transform(code, id) {
          if (id.includes('vite/dist/client/client.mjs')) {
            return code.replace(
              /const transport = normalizeModuleRunnerTransport\([\s\S]*?\n\);\n/,
              'const transport = normalizeModuleRunnerTransport({ connect() {}, disconnect() {}, send() {} });\n',
            );
          }
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'apple-touch-icon.png',
          'icon.svg',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: isStaticGhPagesBuild
          ? {
              id: basePath,
              name: 'MUNAS 5 ADHPHKI 2026',
              short_name: 'ADHPHKI 2026',
              description:
                'Aplikasi Mobile Resmi Konferensi Ilmiah Veteriner Nasional Hewan Kecil IV & Musyawarah Nasional V ADHPHKI 2026',
              theme_color: '#065f46',
              background_color: '#ffffff',
              display: 'standalone',
              orientation: 'portrait',
              scope: basePath,
              start_url: basePath,
              icons: [
                {
                  src: `${basePath}pwa-192x192.png`,
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: `${basePath}pwa-512x512.png`,
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: `${basePath}pwa-maskable-512x512.png`,
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            }
          : false,
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,jpg,jpeg,webp,svg,json,woff,woff2}'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              // Explicitly pinned offline venue maps stay CacheFirst for guaranteed offline access
              urlPattern: /\/__offline_cache__\/.*/i,
              method: 'GET',
              handler: 'CacheFirst',
              options: {
                cacheName: 'kivnahk-venue-map-cache-v1',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Main application shell (HTML documents, JS/CSS bundles, workers, fonts):
              // Serve immediately from cache for instant startup across 400+ concurrent users
              // while revalidating fresh builds in the background.
              urlPattern: ({ request, sameOrigin, url }) =>
                sameOrigin &&
                !url.pathname.startsWith('/api/') &&
                (request.mode === 'navigate' ||
                  request.destination === 'document' ||
                  request.destination === 'script' ||
                  request.destination === 'style' ||
                  request.destination === 'worker' ||
                  request.destination === 'font'),
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'app-shell-core-cache-v2',
                expiration: {
                  maxEntries: 150,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Application data assets, JSON payloads, dynamic manifest, and read-only API data:
              // Instant cached load with silent background refresh (excludes streaming PDF proxy, AI POSTs, and health checks).
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                (url.pathname.endsWith('.json') ||
                  url.pathname.startsWith('/data/') ||
                  url.pathname === '/manifest.webmanifest' ||
                  url.pathname.startsWith('/api/pwa/manifest') ||
                  (url.pathname.startsWith('/api/') &&
                    !url.pathname.startsWith('/api/pdf-proxy') &&
                    !url.pathname.startsWith('/api/ai/') &&
                    !url.pathname.startsWith('/api/health') &&
                    !url.pathname.startsWith('/api/pwa/icon'))),
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'app-data-assets-cache-v2',
                expiration: {
                  maxEntries: 150,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Dynamic PWA icons and static venue/event assets:
              // Serve instantly from cache while refreshing updated logos/assets in the background.
              urlPattern: ({ request, sameOrigin, url }) =>
                sameOrigin &&
                (url.pathname.startsWith('/api/pwa/icon') ||
                  url.pathname === '/apple-touch-icon.png' ||
                  url.pathname.startsWith('/assets/') ||
                  request.destination === 'image'),
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'venue-static-assets-cache-v2',
                expiration: {
                  maxEntries: 150,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              // Cloud data & media assets (Firebase Storage, GCS, and read-only Firestore REST documents,
              // strictly excluding real-time Firestore Listen/Write channels).
              urlPattern: ({ url }) =>
                url.hostname === 'firebasestorage.googleapis.com' ||
                url.hostname === 'storage.googleapis.com' ||
                (url.hostname === 'firestore.googleapis.com' &&
                  url.pathname.includes('/documents/') &&
                  !url.pathname.includes('/channel')),
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'cloud-data-assets-cache-v2',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 14,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              method: 'GET',
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/images\.unsplash\.com\/.*/i,
              method: 'GET',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'speaker-images-cache',
                expiration: {
                  maxEntries: 100,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: false,
      watch: null,
    },
  };
});
