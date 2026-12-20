import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { msw } from 'msw/vite'
import { defineConfig } from 'vitest/config'

// The Go API listens on :8080 locally (see docs/backend-spec.md).
const apiProxy = { '/api': { target: 'http://localhost:8080' } }

export default defineConfig(({ mode }) => ({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routeFileIgnorePattern: '\\.test(-d)?\\.tsx?$',
    }),
    react(),
    tailwindcss(),
    // `pnpm dev:mock` only: serves the MSW worker. Production builds never include it.
    mode === 'mock' && msw(),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // The charts load lazily, so Vite would only find Recharts on the first endpoint page and
  // re-bundle mid-session (two copies of React). Pre-bundle it at startup instead.
  optimizeDeps: { include: ['recharts'] },
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 4173, strictPort: true, proxy: apiProxy },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
    unstubGlobals: true,
    typecheck: {
      enabled: true,
      include: ['src/**/*.test-d.ts'],
      tsconfig: './tsconfig.app.json',
    },
  },
}))
