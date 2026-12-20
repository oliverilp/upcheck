import { describe, expect, it } from 'vitest'

import {
  parseUtcDate,
  startOfDay,
  startOfHour,
  toEpochSeconds,
  toRfc3339,
  utcDate,
} from './time.ts'

describe('time helpers', () => {
  // 2026-12-20 23:59:59 in EET (UTC+2) is 21:59:59 UTC.
  const t = toEpochSeconds(new Date('2026-12-20T23:59:59+02:00'))

  it('work in UTC', () => {
    expect(toRfc3339(startOfHour(t))).toBe('2026-12-20T21:00:00Z')
    expect(utcDate(t)).toBe('2026-12-20')
    expect(utcDate(toEpochSeconds(new Date('2026-12-21T01:00:00+02:00')))).toBe('2026-12-20')
    expect(toRfc3339(startOfDay(t))).toBe('2026-12-20T00:00:00Z')
  })

  it('round a Date down to whole seconds', () => {
    expect(toRfc3339(toEpochSeconds(new Date('2026-12-20T10:00:00.999Z')))).toBe(
      '2026-12-20T10:00:00Z',
    )
  })

  it('parse only real dates', () => {
    expect(parseUtcDate('2026-12-20')).toBe(Date.UTC(2026, 11, 20) / 1000)
    for (const bad of ['2026-02-30', '2026-1-01', '20261220', '', '2026-12-20T00:00:00Z']) {
      expect(parseUtcDate(bad)).toBeUndefined()
    }
  })
})
