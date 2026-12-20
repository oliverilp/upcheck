import { describe, expect, it } from 'vitest'

import { formatDuration, parseDuration } from './duration.ts'

describe('durations', () => {
  it.each([
    ['500ms', 500],
    ['10s', 10_000],
    ['2.5s', 2500],
    ['1.1s', 1100],
    ['1m', 60_000],
    ['1h', 3_600_000],
  ])('parse %s', (text, ms) => {
    expect(parseDuration(text)).toBe(ms)
  })

  it.each(['', '10', 's', '-1s', '1d', '1m30s', 'soon'])('reject %j', (text) => {
    expect(parseDuration(text)).toBeNull()
  })

  it.each([
    [500, '500ms'],
    [2500, '2.5s'],
    [10_000, '10s'],
    [90_000, '90s'],
  ])('format %i ms as %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })
})
