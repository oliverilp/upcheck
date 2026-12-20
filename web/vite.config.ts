import { fileURLToPath, URL } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { msw } from 'msw/vite'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

// The Go API listens on :8080 locally (see docs/backend-spec.md). If it listens elsewhere
// (UPCHECK_API_ADDR), set VITE_API_PROXY_TARGET in the shell or in .env.local.
function apiProxy(mode: string) {
  const { VITE_API_PROXY_TARGET } = loadEnv(mode, process.cwd())
  return { '/api': { target: VITE_API_PROXY_TARGET || 'http://localhost:8080' } }
}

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
  optimizeDeps: {
    // The charts load lazily, so Vite would only find Recharts on the first endpoint page and
    // re-bundle mid-session (two copies of React). Pre-bundle it at startup instead.
    include: ['recharts'],
    // Only msw() above resolves `virtual:msw`, but the startup scan crawls src/mocks/browser.ts in
    // every mode. Without this, plain `pnpm dev` fails the scan and skips pre-bundling entirely,
    // with the same mid-session re-bundling. The scan never bundled it in mock mode either.
    exclude: ['virtual:msw'],
  },
  server: { port: 5173, strictPort: true, proxy: apiProxy(mode) },
  preview: { port: 4173, strictPort: true, proxy: apiProxy(mode) },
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
