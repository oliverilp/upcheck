import { describe, expect, it } from 'vitest'

import { niceTicks, payloadTime, timeTicks } from '@/features/endpoint/chart-format'

const DAY = 86_400_000

describe('niceTicks', () => {
  it('steps by 1, 2 or 5 × 10ⁿ from zero', () => {
    expect(niceTicks(163)).toEqual([0, 50, 100, 150, 200])
    expect(niceTicks(498)).toEqual([0, 200, 400, 600])
    expect(niceTicks(40)).toEqual([0, 10, 20, 30, 40])
    expect(niceTicks(2400)).toEqual([0, 1000, 2000, 3000])
  })
  it('handles an empty range', () => {
    expect(niceTicks(0)).toEqual([0, 1])
  })
})

// timeTicks works in local time, so assert on local calendar fields (any time zone).
describe('timeTicks', () => {
  const end = new Date(2026, 11, 20, 14, 37).getTime()

  it('puts 24h ticks every 3 hours, on the hour', () => {
    const ticks = timeTicks(end - DAY, end, '24h')
    expect(ticks.length).toBeGreaterThanOrEqual(7)
    for (const t of ticks) {
      const d = new Date(t)
      expect(d.getHours() % 3).toBe(0)
      expect(d.getMinutes()).toBe(0)
    }
  })

  it('puts 7d ticks on each midnight', () => {
    const ticks = timeTicks(end - 7 * DAY, end, '7d')
    expect(ticks).toHaveLength(7)
    expect(ticks.every((t) => new Date(t).getHours() === 0)).toBe(true)
  })

  it('puts 30d ticks on the 1st, 6th … 26th', () => {
    const ticks = timeTicks(end - 30 * DAY, end, '30d')
    expect(ticks.map((t) => new Date(t).getDate())).toEqual([21, 26, 1, 6, 11, 16])
  })

  it('puts 1y ticks on the 1st of each month', () => {
    const ticks = timeTicks(end - 365 * DAY, end, '1y')
    expect(ticks).toHaveLength(12)
    expect(ticks.every((t) => new Date(t).getDate() === 1)).toBe(true)
  })
})

describe('payloadTime', () => {
  it('reads the time of the hovered point', () => {
    expect(payloadTime([{ payload: { time: 42 } }])).toBe(42)
    expect(payloadTime([{ payload: {} }])).toBeUndefined()
    expect(payloadTime([])).toBeUndefined()
    expect(payloadTime(undefined)).toBeUndefined()
  })
})
