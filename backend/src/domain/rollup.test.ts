import { describe, expect, it } from 'vitest'

import { EMPTY_ROLLUP, meanLatencyMs, rollupOf, round4, sumRollups, uptimeOf } from './rollup.ts'

const check = (ok: boolean, latencyMs: number) => ({
  endpointId: 'ep',
  at: 0,
  ok,
  latencyMs,
  statusCode: ok ? 200 : 0,
  reason: ok ? '' : 'Timed out after 10s',
})

describe('rollups', () => {
  it('sum checks and leave failed ones out of the latency', () => {
    const failed = rollupOf(check(false, 10_000))
    const sum = sumRollups(rollupOf(check(true, 100)), rollupOf(check(true, 201)), failed)
    expect(sum).toEqual({ total: 3, up: 2, latencySumMs: 301 })
    expect(round4(uptimeOf(sum) ?? Number.NaN)).toBe(0.6667)
    // The timeout is not part of the mean.
    expect(meanLatencyMs(sum)).toBe(151)

    expect(meanLatencyMs(failed)).toBeUndefined()
    expect(uptimeOf(failed)).toBe(0)
    expect(uptimeOf(EMPTY_ROLLUP)).toBeUndefined()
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
