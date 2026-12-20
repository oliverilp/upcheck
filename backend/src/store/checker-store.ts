import type { CheckResult, State, Transition } from '../domain/monitor.ts'
import type { Rollup } from '../domain/rollup.ts'
import type { TimedRollup } from './store.types.ts'

/**
 * What one checker run needs from storage. An abstract class rather than an interface so that it
 * can be the injection token: `constructor(private readonly store: CheckerStore)`. StoreModule binds
 * it to the DynamoDB store; tests bind it to the in-memory one.
 *
 * Every method takes the run's AbortSignal, so a run that hits its time limit stops writing.
 */
export abstract class CheckerStore {
  /** Every saved state, by endpoint id. */
  abstract states(signal?: AbortSignal): Promise<Map<string, State>>

  /** The hourly rollups of an endpoint whose start is in [from, to], oldest first. */
  abstract hourlyRollups(
    endpointId: string,
    from: Date,
    to: Date,
    signal?: AbortSignal,
  ): Promise<TimedRollup[]>

  /**
   * Stores the raw check and adds it to its hourly and daily rollups. Returns the hour's rollup
   * after the update.
   */
  abstract recordCheck(result: CheckResult, signal?: AbortSignal): Promise<Rollup>

  /** Stores an endpoint's state. */
  abstract saveState(state: State, signal?: AbortSignal): Promise<void>

  /**
   * Stores the new state and opens or closes the incident, atomically. When the incident record
   * isn't where it should be, the state is saved anyway and IncidentMismatchError is thrown, so the
   * checker doesn't retry the transition forever.
   */
  abstract saveTransition(state: State, transition: Transition, signal?: AbortSignal): Promise<void>

  /**
   * Deletes the state of an endpoint that is no longer configured. If it was down, its open
   * incident is closed at `at`.
   */
  abstract retire(state: State, at: Date, signal?: AbortSignal): Promise<void>
}
