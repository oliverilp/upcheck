import { describe, expect, it } from 'vitest'

import { isStale } from '@/lib/time'

describe('isStale', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()

  it('is fresh up to three minutes', () => {
    expect(isStale(ago(2 * 60_000 + 59_000), now)).toBe(false)
  })
  it('is stale after three minutes', () => {
    expect(isStale(ago(3 * 60_000 + 1_000), now)).toBe(true)
  })
  it('never treats a future timestamp as stale', () => {
    expect(isStale(ago(-10 * 60_000), now)).toBe(false)
  })
})
