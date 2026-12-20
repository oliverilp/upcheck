import { readStorage } from '@/lib/storage'

/** sessionStorage key holding the active mock scenario (set with `?mock=<name>`). */
export const MOCK_SCENARIO_KEY = 'upcheck-mock-scenario'

/** True only under `pnpm dev:mock`. Production builds compile this to `false`. */
export function isMockMode(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_MOCK === '1'
}

export function activeMockScenario(): string {
  return readStorage(MOCK_SCENARIO_KEY, 'sessionStorage') ?? 'default'
}
