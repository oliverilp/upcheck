import { vi } from 'vitest'

/** A fixed "now" for tests: 2026-12-20 12:00:30 UTC. */
export const FIXED_NOW = new Date('2026-12-20T12:00:30.000Z')

/** Freeze only Date, so MSW, Query and user-event timers keep running for real. */
export function freezeTime(now: Date = FIXED_NOW) {
  vi.useFakeTimers({ toFake: ['Date'], now })
}
