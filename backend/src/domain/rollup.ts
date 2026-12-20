import type { CheckResult, Rollup } from './types.ts'

export const EMPTY_ROLLUP: Rollup = { total: 0, up: 0, latencySumMs: 0 }

/** The rollup of a single check. */
export function rollupOf(result: CheckResult): Rollup {
  return result.ok
    ? { total: 1, up: 1, latencySumMs: result.latencyMs }
    : { total: 1, up: 0, latencySumMs: 0 }
}

/** The sum of rollups. */
export function sumRollups(...rollups: readonly Rollup[]): Rollup {
  return rollups.reduce(
    (sum, r) => ({
      total: sum.total + r.total,
      up: sum.up + r.up,
      latencySumMs: sum.latencySumMs + r.latencySumMs,
    }),
    EMPTY_ROLLUP,
  )
}

/** up / total; undefined when there were no checks. */
export function uptimeOf(rollup: Rollup): number | undefined {
  return rollup.total > 0 ? rollup.up / rollup.total : undefined
}

/** The mean latency of the successful checks in whole milliseconds; undefined when none succeeded. */
export function meanLatencyMs(rollup: Rollup): number | undefined {
  return rollup.up > 0 ? roundHalfAwayFromZero(rollup.latencySumMs / rollup.up) : undefined
}

/** Rounds a ratio to 4 decimal places (99.99% precision), as the API returns it. */
export function round4(ratio: number): number {
  return roundHalfAwayFromZero(ratio * 10_000) / 10_000
}

/** Rounds like Go's math.Round: halves away from zero (Math.round rounds -0.5 up to -0). */
function roundHalfAwayFromZero(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value))
}
