import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const isDev = mode === 'development'

  return {
    plugins: [
      react(),
      VitePWA({
        strategies: 'injectManifest',
        registerType: 'prompt',
        cleanupOutdatedCaches: true,
        srcDir: 'src',
        filename: 'sw.ts',
        includeAssets: ['favicon.ico', 'img/jibusales_logo.png', 'img/jibusales-app-icon-192.png', 'img/jibusales-app-icon-512.png'],
        scope: '/',
        manifest: {
          name: 'JibuSales Business',
          short_name: 'JibuSales',
          description: 'Manage sales, inventory, customers, payments and business records with JibuSales.',
          theme_color: '#0758c9',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait',
          scope: '/',
          start_url: '/login',
          icons: [
            {
              src: '/img/jibusales-app-icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/img/jibusales-app-icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/img/jibusales-app-icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        injectManifest: {
          // Keep the app shell network-fresh; only stable supporting assets belong in precache.
          globPatterns: ['**/*.{css,ico,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        },
        devOptions: {
          enabled: isDev,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
    // Production build settings for Cloudflare Worker Static Assets
    build: {
      outDir: 'dist',
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            ui: ['lucide-react', '@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu'],
            db: ['dexie', 'dexie-react-hooks'],
          },
        },
      },
    },
  }
})
