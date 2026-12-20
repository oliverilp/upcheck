import { describe, expect, it } from 'vitest'

import {
  formatAbsolute,
  formatDuration,
  formatLatency,
  formatRelative,
  formatUptime,
  formatUtcDay,
  parseUtcDay,
} from '@/lib/format'

describe('formatUptime', () => {
  it('floors, so near-perfect never reads as 100%', () => {
    expect(formatUptime(0.99999)).toBe('99.99%')
    expect(formatUptime(0.97083)).toBe('97.08%')
    expect(formatUptime(0.5)).toBe('50.00%')
    expect(formatUptime(0)).toBe('0.00%')
  })
  it('shows a perfect day as 100%, and missing data as No data', () => {
    expect(formatUptime(1)).toBe('100%')
    expect(formatUptime(null)).toBe('No data')
    expect(formatUptime(undefined)).toBe('No data')
  })
})

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [59, '59s'],
    [60, '1m'],
    [3900, '1h 5m'],
    [7200, '2h'],
    [2 * 86_400 + 3 * 3600 + 59, '2d 3h'],
    [86_400, '1d'],
  ])('%i s → %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
  it('shows null as Ongoing', () => {
    expect(formatDuration(null)).toBe('Ongoing')
  })
})

describe('formatLatency', () => {
  it('uses ms below a second and s above', () => {
    expect(formatLatency(42.4)).toBe('42 ms')
    expect(formatLatency(999)).toBe('999 ms')
    expect(formatLatency(1234)).toBe('1.2 s')
    expect(formatLatency(null)).toBe('—')
  })
})

describe('formatRelative', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()
  it.each([
    [2_000, 'just now'],
    [20_000, '20 s ago'],
    [3 * 60_000, '3 min ago'],
    [59 * 60_000, '59 min ago'],
    [5 * 3_600_000, '5 h ago'],
    [86_400_000, '1 day ago'],
    [12 * 86_400_000, '12 days ago'],
    [90 * 86_400_000, '3 months ago'],
    [800 * 86_400_000, '2 years ago'],
  ])('%i ms ago → %s', (ms, expected) => {
    expect(formatRelative(ago(ms), now)).toBe(expected)
  })
  it('treats a future timestamp as just now', () => {
    expect(formatRelative(ago(-60_000), now)).toBe('just now')
  })
})

describe('absolute and day formatting', () => {
  it('includes the time zone in absolute times', () => {
    expect(formatAbsolute('2026-12-20T12:34:00Z', { locale: 'en-GB', timeZone: 'UTC' })).toBe(
      '20 Dec 2026, 12:34 UTC',
    )
    expect(
      formatAbsolute('2026-12-20T12:34:00Z', { locale: 'en-GB', timeZone: 'Europe/Tallinn' }),
    ).toMatch(/14:34 (EET|GMT\+2)$/)
  })

  it('labels UTC days the same in every time zone', () => {
    expect(parseUtcDay('2026-12-20').toISOString()).toBe('2026-12-20T00:00:00.000Z')
    expect(formatUtcDay('2026-12-20', 'en-GB')).toBe('Sun, 20 Dec 2026')
    expect(formatUtcDay('2026-01-01', 'en-GB')).toBe('Thu, 1 Jan 2026')
  })
})
