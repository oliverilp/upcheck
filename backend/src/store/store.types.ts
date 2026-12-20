import type { CheckResult, Incident, State } from '../domain/monitor.ts'
import type { Rollup } from '../domain/rollup.ts'
import { DAY_MS } from '../domain/time.ts'

/** How long raw checks are kept (DynamoDB TTL). */
export const CHECK_TTL_MS = 14 * DAY_MS
/** How long hourly rollups are kept. Daily rollups, states and incidents are kept forever. */
export const HOURLY_TTL_MS = 400 * DAY_MS

/** An hourly rollup; start is the start of the UTC hour. */
export interface TimedRollup {
  readonly start: Date
  readonly rollup: Rollup
}

/** A daily rollup; date is the UTC day as YYYY-MM-DD. */
export interface DatedRollup {
  readonly date: string
  readonly rollup: Rollup
}

/** A complete set of records, written in one go by the dev seed (and by tests). */
export interface Bulk {
  readonly checks?: readonly CheckResult[]
  /** Hourly rollups by endpoint id. */
  readonly hourly?: Readonly<Record<string, readonly TimedRollup[]>>
  /** Daily rollups by endpoint id. */
  readonly daily?: Readonly<Record<string, readonly DatedRollup[]>>
  readonly states?: readonly State[]
  readonly incidents?: readonly Incident[]
}
