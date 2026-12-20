import { describe, expect, it } from 'vitest'

import { formatGoDuration, parseGoDuration } from './go-duration.ts'

describe('Go durations', () => {
  it.each([
    ['10s', 10_000],
    ['2500ms', 2500],
    ['1.5s', 1500],
    ['1m30s', 90_000],
    ['2h45m', 9_900_000],
    ['0', 0],
    ['-1s', -1000],
    ['250us', 0.25],
  ])('parses %s', (text, ms) => {
    expect(parseGoDuration(text)).toBe(ms)
  })

  it.each(['', 'soon', '10', '1.s.', 's', '-', '1x'])('rejects %j', (text) => {
    expect(parseGoDuration(text)).toBeNull()
  })

  it.each([
    [0, '0s'],
    [500, '500ms'],
    [1000, '1s'],
    [2500, '2.5s'],
    [15_000, '15s'],
    [60_000, '1m0s'],
    [3_723_500, '1h2m3.5s'],
    [0.25, '250µs'],
  ])('formats %d ms as %s', (ms, text) => {
    expect(formatGoDuration(ms)).toBe(text)
  })
})
