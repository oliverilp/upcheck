import type { Endpoint } from '../config/index.ts'
import type { CheckResult } from '../domain/index.ts'
import type { EpochSeconds } from '../shared/index.ts'

/** Checks one endpoint once. A failed check is a result, not an error: probe never rejects. */
export type Prober = {
  /** `at` is the run's timestamp, copied into the result; the signal cancels the check. */
  probe(endpoint: Endpoint, at: EpochSeconds, signal?: AbortSignal): Promise<CheckResult>
}

/** Identifies upcheck to the monitored services. */
export const USER_AGENT = 'upcheck/1.0'

/** How much of a body is searched for the keyword. */
export const MAX_BODY_BYTES = 1 << 20
