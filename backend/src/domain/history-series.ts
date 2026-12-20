import {
  MAX_HISTORY_POINTS,
  type HistoryPoint,
  type HistoryRange,
  type HistoryResolution,
} from '@upcheck/contract'

import type { CheckResult } from './monitor.ts'
import { addRollups, meanLatencyMs, rollupOf, round4, uptimeOf, type Rollup } from './rollup.ts'
import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS, positiveModulo, toRfc3339 } from './time.ts'

// History charts: which stored data each range is built from, and how it is bucketed into at most
// MAX_HISTORY_POINTS points.

/** How one history range is built. */
export interface HistorySpec {
  readonly range: HistoryRange
  /** How far back the range reaches from now. */
  readonly spanMs: number
  /** The bucket size of the returned points: a multiple of the source's resolution. */
  readonly stepMs: number
  readonly resolution: HistoryResolution
}

// The same steps as the frontend's mock fixtures: 288, 168, 240 and 183 points.
const SPECS: Readonly<Record<HistoryRange, HistorySpec>> = {
  '24h': { range: '24h', spanMs: DAY_MS, stepMs: 5 * MINUTE_MS, resolution: 'raw' },
  '7d': { range: '7d', spanMs: 7 * DAY_MS, stepMs: HOUR_MS, resolution: 'hour' },
  '30d': { range: '30d', spanMs: 30 * DAY_MS, stepMs: 3 * HOUR_MS, resolution: 'hour' },
  '1y': { range: '1y', spanMs: 365 * DAY_MS, stepMs: 2 * DAY_MS, resolution: 'day' },
}

export function specFor(range: HistoryRange): HistorySpec {
  return SPECS[range]
}

/**
 * The start of the range at `now`: the first step boundary (aligned to the Unix epoch) at or after
 * now − span. Data before it is not shown.
 */
export function rangeStart(spec: HistorySpec, now: Date): Date {
  const from = now.getTime() - spec.spanMs
  const seconds = Math.ceil(from / SECOND_MS)
  const stepSeconds = spec.stepMs / SECOND_MS
  const remainder = positiveModulo(seconds, stepSeconds)
  return new Date((remainder === 0 ? seconds : seconds + stepSeconds - remainder) * SECOND_MS)
}

/** Stored data that starts at `start`: one raw check, an hourly rollup or a daily rollup. */
export interface Bucket {
  readonly start: Date
  readonly rollup: Rollup
}

/** Turns raw checks into one-check buckets. */
export function bucketsFromChecks(checks: readonly CheckResult[]): Bucket[] {
  return checks.map((check) => ({ start: check.at, rollup: rollupOf(check) }))
}

/**
 * Merges buckets into steps aligned to the Unix epoch, starting at `from`. Buckets before `from`
 * are dropped, steps without checks are skipped, uptime is rounded to 4 decimal places and latency
 * is null when no check in the step succeeded. Points come out oldest first, and never more than
 * MAX_HISTORY_POINTS of them (the newest are kept).
 */
export function downsample(buckets: readonly Bucket[], from: Date, stepMs: number): HistoryPoint[] {
  const byStep = new Map<number, Rollup>()
  for (const bucket of buckets) {
    const start = bucket.start.getTime()
    if (start < from.getTime()) {
      continue
    }
    const step = start - positiveModulo(start, stepMs)
    const sum = byStep.get(step)
    byStep.set(step, sum ? addRollups(sum, bucket.rollup) : bucket.rollup)
  }

  const steps = [...byStep.keys()].sort((a, b) => a - b).slice(-MAX_HISTORY_POINTS)
  return steps.flatMap((step) => {
    const rollup = byStep.get(step)
    const uptime = rollup ? uptimeOf(rollup) : null
    if (rollup === undefined || uptime === null) {
      return []
    }
    return [
      { t: toRfc3339(new Date(step)), uptime: round4(uptime), latencyMs: meanLatencyMs(rollup) },
    ]
  })
}
