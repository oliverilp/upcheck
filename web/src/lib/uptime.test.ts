import { describe, expect, it } from 'vitest'

import { periodUptime } from '@/lib/uptime'

describe('periodUptime', () => {
  const days = [
    { date: '2026-12-17', uptime: null },
    { date: '2026-12-18', uptime: 1 },
    { date: '2026-12-19', uptime: 0.9 },
    { date: '2026-12-20', uptime: 0 },
  ]

  it('weights today by the part of the UTC day that has passed', () => {
    // 01:12 UTC: today is 5% of a day, so its outage barely moves the total.
    const now = Date.parse('2026-12-20T01:12:00Z')
    expect(periodUptime(days, 4, now)).toBeCloseTo(1.9 / 2.05, 6)
  })

  it('counts full days equally and skips days without data', () => {
    const now = Date.parse('2026-12-21T00:00:00Z')
    expect(periodUptime(days, 4, now)).toBeCloseTo(1.9 / 3, 6)
    expect(periodUptime(days, 2, now)).toBeCloseTo(0.45, 6)
  })

  it('is null when no day has data', () => {
    expect(periodUptime([{ date: '2026-12-20', uptime: null }], 7, Date.now())).toBeNull()
    expect(periodUptime([], 7, Date.now())).toBeNull()
  })
})
