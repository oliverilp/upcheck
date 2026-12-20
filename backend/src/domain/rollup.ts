import type { CheckResult } from './monitor.ts'

/**
 * Aggregated checks: an hour, a day or a chart bucket. latencySumMs covers successful checks only,
 * so the mean latency is latencySumMs / up, and timeouts don't distort it.
 */
export interface Rollup {
  readonly total: number
  readonly up: number
  readonly latencySumMs: number
}

export const EMPTY_ROLLUP: Rollup = { total: 0, up: 0, latencySumMs: 0 }

/** The rollup of a single check. */
export function rollupOf(result: Pick<CheckResult, 'ok' | 'latencyMs'>): Rollup {
  return result.ok
    ? { total: 1, up: 1, latencySumMs: result.latencyMs }
    : { total: 1, up: 0, latencySumMs: 0 }
}

export function addRollups(a: Rollup, b: Rollup): Rollup {
  return {
    total: a.total + b.total,
    up: a.up + b.up,
    latencySumMs: a.latencySumMs + b.latencySumMs,
  }
}

export function sumRollups(rollups: Iterable<Rollup>): Rollup {
  let total = EMPTY_ROLLUP
  for (const rollup of rollups) {
    total = addRollups(total, rollup)
  }
  return total
}

/** up / total, or null when there were no checks. */
export function uptimeOf(rollup: Rollup): number | null {
  return rollup.total > 0 ? rollup.up / rollup.total : null
}

/** The mean latency of the successful checks in whole milliseconds, or null when none succeeded. */
export function meanLatencyMs(rollup: Rollup): number | null {
  return rollup.up > 0 ? Math.round(rollup.latencySumMs / rollup.up) : null
}

/** Rounds a ratio to 4 decimal places (99.99% precision), as the API and status.json return it. */
export function round4(ratio: number): number {
  return Math.round(ratio * 10_000) / 10_000
}
