import { describe, expect, it } from 'vitest'

import { EMPTY_ROLLUP, meanLatencyMs, rollupOf, round4, sumRollups, uptimeOf } from './rollup.ts'

describe('rollups', () => {
  const ok = { ok: true, latencyMs: 100 }
  const slowOk = { ok: true, latencyMs: 201 }
  const failed = { ok: false, latencyMs: 10_000 }

  it('add up, and leave failed checks out of the latency', () => {
    const sum = sumRollups([rollupOf(ok), rollupOf(slowOk), rollupOf(failed)])
    expect(sum).toEqual({ total: 3, up: 2, latencySumMs: 301 })
    expect(round4(uptimeOf(sum)!)).toBe(0.6667)
    expect(meanLatencyMs(sum)).toBe(151) // the timeout is not part of the mean
  })

  it('have no mean latency without a successful check, and no uptime without checks', () => {
    const onlyFailed = rollupOf(failed)
    expect(meanLatencyMs(onlyFailed)).toBeNull()
    expect(uptimeOf(onlyFailed)).toBe(0)
    expect(uptimeOf(EMPTY_ROLLUP)).toBeNull()
  })

  it.each([
    [0.99994, 0.9999],
    [0.99995, 1],
    [1, 1],
    [0, 0],
    [1 / 3, 0.3333],
  ])('round4(%d) = %d', (input, want) => {
    expect(round4(input)).toBe(want)
  })
})
