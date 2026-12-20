import type { StatusSnapshot } from '@upcheck/contract'

import type { Transition } from '../domain/monitor.ts'

/** What one checker run did. */
export interface RunReport {
  /** The run's timestamp, shared by all its checks. */
  readonly at: Date
  /** The status.json the run built; null when it stopped before (the states couldn't be read). */
  readonly snapshot: StatusSnapshot | null
  /** The status changes that were saved and alerted. */
  readonly transitions: readonly Transition[]
  /** The ids of endpoints that left the config and whose states were deleted. */
  readonly retired: readonly string[]
  /** Everything that went wrong, joined; undefined when nothing did. */
  readonly error: Error | undefined
}
