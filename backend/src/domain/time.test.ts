import { describe, expect, it } from 'vitest'

import { dayOf, hourStart, parseDay, toRfc3339, truncateToSecond } from './time.ts'

describe('time helpers', () => {
  // 23:59:59 in Helsinki (UTC+2) is 21:59:59 UTC.
  const eveningInHelsinki = new Date('2026-12-20T23:59:59+02:00')

  it('work in UTC', () => {
    expect(hourStart(eveningInHelsinki)).toEqual(new Date('2026-12-20T21:00:00Z'))
    expect(dayOf(eveningInHelsinki)).toBe('2026-12-20')
    expect(dayOf(new Date('2026-12-21T01:00:00+02:00'))).toBe('2026-12-20')
  })

  it('format and parse the contract formats', () => {
    expect(toRfc3339(new Date('2026-12-20T12:30:15.999+02:00'))).toBe('2026-12-20T10:30:15Z')
    expect(truncateToSecond(new Date('2026-12-20T10:30:15.999Z'))).toEqual(
      new Date('2026-12-20T10:30:15Z'),
    )
    expect(parseDay('2026-12-20')).toEqual(new Date('2026-12-20T00:00:00Z'))
    expect(parseDay('2026-02-30')).toBeNull()
    expect(parseDay('20261220')).toBeNull()
  })

  it('round before 1970 too', () => {
    expect(hourStart(new Date('1969-12-31T23:30:00Z'))).toEqual(new Date('1969-12-31T23:00:00Z'))
  })
})
