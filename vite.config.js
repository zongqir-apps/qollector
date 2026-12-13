import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'startup-logger',
      configureServer(server) {
        server.httpServer?.once('listening', () => {
          console.log('\n[Vite] Server ready at', new Date().toISOString());
        });
      },
    },
  ],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    // Optimize dev server startup
    warmup: {
      clientFiles: ['./src/main.jsx', './src/App.jsx'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // Optimize dependency pre-bundling
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react-i18next',
      'i18next',
      'zustand',
      'lucide-react',
      '@tauri-apps/api',
      'react-virtuoso',
    ],
    exclude: [
      'highlight.js',
      'pdfjs-dist',
    ],
  },
  build: {
    target: 'esnext',
    minify: process.env.TAURI_ENV_DEBUG !== 'true' ? 'esbuild' : false,
    sourcemap: process.env.TAURI_ENV_DEBUG === 'true',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('pdfjs-dist')) {
              return 'vendor-pdf';
            }
            if (id.includes('highlight.js')) {
              return 'vendor-syntax';
            }
            if (id.includes('sql-formatter')) {
              return 'vendor-sql';
            }
            if (id.includes('pinyin-match')) {
              return 'vendor-pinyin';
            }
            if (id.includes('marked') || id.includes('dompurify') || id.includes('/yaml/')) {
              return 'vendor-markdown-yaml';
            }
            if (id.includes('linkifyjs')) {
              return 'vendor-linkify';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('@dnd-kit')) {
              return 'vendor-dnd';
            }
            if (id.includes('react-virtuoso')) {
              return 'vendor-virtuoso';
            }
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/') || id.includes('zustand') || id.includes('i18next')) {
              return 'vendor-core';
            }
          }
        },
      },
    },
  },
});
