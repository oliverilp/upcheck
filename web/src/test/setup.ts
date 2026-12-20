import '@testing-library/jest-dom/vitest'

import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, vi } from 'vitest'

import { server } from '@/mocks/node'
import { setScenario } from '@/mocks/scenarios'

// jsdom lacks these browser APIs; Base UI, Recharts and the router touch them.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList

globalThis.ResizeObserver = class {
  observe() {
    return undefined
  }
  unobserve() {
    return undefined
  }
  disconnect() {
    return undefined
  }
}

window.scrollTo = () => undefined

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
})

afterAll(() => {
  server.close()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  server.resetHandlers()
  setScenario('default')
  localStorage.clear()
  sessionStorage.clear()
  document.documentElement.className = 'dark'
  document.documentElement.style.colorScheme = ''
})
