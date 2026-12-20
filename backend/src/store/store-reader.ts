import type { CheckResult, Incident } from '../domain/monitor.ts'
import type { DatedRollup, TimedRollup } from './store.types.ts'

/**
 * What the API needs from storage: reads only. Results are oldest first unless noted. Like
 * CheckerStore, an abstract class so it can be the injection token.
 */
export abstract class StoreReader {
  /** The raw checks of an endpoint made in [from, to]. */
  abstract checks(endpointId: string, from: Date, to: Date): Promise<CheckResult[]>

  /**
   * The hourly rollups of an endpoint whose start is in [from, to]. (The same method as
   * CheckerStore's, which also takes the checker run's AbortSignal.)
   */
  abstract hourlyRollups(
    endpointId: string,
    from: Date,
    to: Date,
    signal?: AbortSignal,
  ): Promise<TimedRollup[]>

  /** The daily rollups of an endpoint for the UTC days fromDate..toDate (YYYY-MM-DD). */
  abstract dailyRollups(
    endpointId: string,
    fromDate: string,
    toDate: string,
  ): Promise<DatedRollup[]>

  /**
   * The latest incidents, newest first: of every endpoint when endpointId is undefined, else of
   * that endpoint only.
   */
  abstract incidents(endpointId: string | undefined, limit: number): Promise<Incident[]>
}
