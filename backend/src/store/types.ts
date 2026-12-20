import type { CheckResult, EndpointState, Incident, Rollup, Transition } from '../domain/index.ts'
import { DAY, type EpochSeconds } from '../shared/index.ts'

/** How long raw checks and hourly rollups are kept (DynamoDB TTL). Daily rollups, states and incidents are kept forever. */
export const CHECK_TTL = 14 * DAY
export const HOURLY_TTL = 400 * DAY
/** How long an alert that can't be delivered is retried before it expires (DynamoDB TTL). */
export const ALERT_TTL = 7 * DAY

/**
 * A transition's incident record wasn't where it should be: an incident to open already
 * existed, or the one to close was missing or already closed (by an overlapping run). The
 * state was saved anyway, so the checker doesn't retry the transition forever; the
 * transition's alert was not.
 */
export class IncidentMismatchError extends Error {
  override name = 'IncidentMismatchError'
}

/** An hourly rollup; `start` is the start of the UTC hour. */
export type TimedRollup = Rollup & { start: EpochSeconds }

/** A daily rollup; `date` is the UTC day as YYYY-MM-DD. */
export type DatedRollup = Rollup & { date: string }

/** What one checker run needs. Every method takes an optional AbortSignal last. */
export type CheckerStore = {
  /** Every saved state, keyed by endpoint id. */
  states(signal?: AbortSignal): Promise<Map<string, EndpointState>>
  /** The hourly rollups of an endpoint whose start is in [from, to], oldest first. */
  hourlyRollups(
    endpointId: string,
    from: EpochSeconds,
    to: EpochSeconds,
    signal?: AbortSignal,
  ): Promise<TimedRollup[]>
  /** Stores the raw check and adds it to its hourly and daily rollups; resolves with the hour's rollup after the update. */
  recordCheck(result: CheckResult, signal?: AbortSignal): Promise<Rollup>
  /** Stores an endpoint's state. */
  saveState(state: EndpointState, signal?: AbortSignal): Promise<void>
  /**
   * Stores the new state, opens or closes the incident and records the alert the transition
   * owes, atomically. An incident closes only once. Rejects with IncidentMismatchError
   * (after saving the state, without the alert) when the incident isn't where it should be.
   */
  saveTransition(state: EndpointState, transition: Transition, signal?: AbortSignal): Promise<void>
  /** The alerts saved with transitions and not cleared yet, oldest first. */
  pendingAlerts(signal?: AbortSignal): Promise<Transition[]>
  /** Forgets an alert once it has been delivered. Clearing one that isn't there is fine. */
  clearAlert(transition: Transition, signal?: AbortSignal): Promise<void>
  /** Deletes the state of an endpoint that is no longer configured, closing its open incident (if it was down) at `at`. */
  retire(state: EndpointState, at: EpochSeconds, signal?: AbortSignal): Promise<void>
}

/** Which incidents to read: of every endpoint, or of one. */
export type IncidentQuery = { endpointId?: string | undefined; limit: number }

/** What the API needs. Results are oldest first unless noted. */
export type StoreReader = {
  /** The ids of the endpoints with a saved state, sorted: every endpoint the checker knows. */
  endpointIds(signal?: AbortSignal): Promise<string[]>
  /** The raw checks of an endpoint made in [from, to]. */
  checks(
    endpointId: string,
    from: EpochSeconds,
    to: EpochSeconds,
    signal?: AbortSignal,
  ): Promise<CheckResult[]>
  /** The hourly rollups of an endpoint whose start is in [from, to]. */
  hourlyRollups(
    endpointId: string,
    from: EpochSeconds,
    to: EpochSeconds,
    signal?: AbortSignal,
  ): Promise<TimedRollup[]>
  /** The daily rollups of an endpoint for the UTC days fromDate..toDate (YYYY-MM-DD). */
  dailyRollups(
    endpointId: string,
    fromDate: string,
    toDate: string,
    signal?: AbortSignal,
  ): Promise<DatedRollup[]>
  /** The latest incidents, newest first. */
  incidents(query: IncidentQuery, signal?: AbortSignal): Promise<Incident[]>
}

/** A complete set of records, written in one go by the dev seed. */
export type Bulk = {
  checks: CheckResult[]
  hourly: Map<string, TimedRollup[]>
  daily: Map<string, DatedRollup[]>
  states: EndpointState[]
  incidents: Incident[]
}

/** Everything; both implementations provide it. */
export type Store = CheckerStore &
  StoreReader & {
    /** Writes a Bulk, replacing any records with the same keys. */
    load(bulk: Bulk, signal?: AbortSignal): Promise<void>
  }
