import {
  MAX_HISTORY_POINTS,
  type HistoryPoint,
  type HistoryRange,
  type HistoryResolution,
} from '@upcheck/contract'

import {
  EMPTY_ROLLUP,
  meanLatencyMs,
  rollupOf,
  round4,
  sumRollups,
  uptimeOf,
  type CheckResult,
  type Rollup,
} from '../../domain/index.ts'
import { DAY, HOUR, MINUTE, mod, toRfc3339, type EpochSeconds } from '../../shared/index.ts'

// Turns stored checks and rollups into history chart points: picks the source and bucket
// size for each range and downsamples to at most MAX_HISTORY_POINTS points.

/** How one history range is built. */
export type SeriesSpec = {
  range: HistoryRange
  /** How far back the range reaches from now, in seconds. */
  span: number
  /** The bucket size of the returned points in seconds, a multiple of the source resolution. */
  step: number
  resolution: HistoryResolution
}

/** The same steps as the web app's mock fixtures: 288, 168, 240 and 183 points. */
export const SERIES_SPECS: Readonly<Record<HistoryRange, SeriesSpec>> = {
  '24h': { range: '24h', span: DAY, step: 5 * MINUTE, resolution: 'raw' },
  '7d': { range: '7d', span: 7 * DAY, step: HOUR, resolution: 'hour' },
  '30d': { range: '30d', span: 30 * DAY, step: 3 * HOUR, resolution: 'hour' },
  '1y': { range: '1y', span: 365 * DAY, step: 2 * DAY, resolution: 'day' },
}

/**
 * The start of a range at now: the first step boundary (aligned to the Unix epoch) at or
 * after now − span. Data before it is not shown.
 */
export function seriesFrom(spec: SeriesSpec, now: EpochSeconds): EpochSeconds {
  const start = now - spec.span
  const m = mod(start, spec.step)
  return m === 0 ? start : start + spec.step - m
}

/** Stored data that starts at `start`: one raw check, an hourly rollup or a daily rollup. */
export type Bucket = Rollup & { start: EpochSeconds }

/** Raw checks as one-check buckets. */
export function bucketsOfChecks(checks: readonly CheckResult[]): Bucket[] {
  return checks.map((check) => ({ start: check.at, ...rollupOf(check) }))
}

/**
 * Merges buckets into steps aligned to the Unix epoch, starting at `from`. Buckets before
 * `from` are dropped, steps without checks are skipped, uptime is rounded to 4 decimal
 * places and latency is null when no check in the step succeeded. Points come out oldest
 * first, and never more than MAX_HISTORY_POINTS of them (the newest are kept).
 */
export function downsample(
  buckets: readonly Bucket[],
  from: EpochSeconds,
  step: number,
): HistoryPoint[] {
  const bySteps = new Map<number, Rollup>()
  for (const bucket of buckets) {
    if (bucket.start < from) continue
    const key = bucket.start - mod(bucket.start, step)
    bySteps.set(key, sumRollups(bySteps.get(key) ?? EMPTY_ROLLUP, bucket))
  }
  const keys = [...bySteps.keys()].sort((a, b) => a - b).slice(-MAX_HISTORY_POINTS)
  return keys.flatMap((key) => {
    const rollup = bySteps.get(key)
    const uptime = rollup && uptimeOf(rollup)
    if (rollup === undefined || uptime === undefined) return []
    return [{ t: toRfc3339(key), uptime: round4(uptime), latencyMs: meanLatencyMs(rollup) ?? null }]
  })
}
