import type { EndpointStatus } from '@upcheck/contract'

// The domain types of upcheck: what a check found, what the checker remembers about an endpoint
// between runs, and the status changes that open and close incidents.

/** The flap-protected status of an endpoint: the same values as in status.json. */
export type Status = EndpointStatus

/** The outcome of probing one endpoint once. */
export interface CheckResult {
  readonly endpointId: string
  /** The run's start time (UTC, whole seconds), shared by every endpoint in a run. */
  readonly at: Date
  readonly ok: boolean
  /** Whole milliseconds to the response headers (or until the check failed). */
  readonly latencyMs: number
  /** 0 when there was no HTTP response. */
  readonly statusCode: number
  /**
   * '' when ok, else fixed text such as "HTTP 502 Bad Gateway" (see probe/failure-reason.ts). It
   * is shown publicly, so it never contains a URL or hostname.
   */
  readonly reason: string
}

/** What the checker remembers about an endpoint between runs. */
export interface State {
  readonly endpointId: string
  readonly status: Status
  /** When the status began. While down, it is the incident's start. */
  readonly since: Date
  /** lastOk, streak and streakSince describe the current run of identical outcomes. */
  readonly lastOk: boolean
  readonly streak: number
  /** null until the first check. */
  readonly streakSince: Date | null
  /** null until the first check. */
  readonly lastCheckedAt: Date | null
  readonly lastLatencyMs: number
  /** The reason of the latest check ('' when it passed). */
  readonly lastReason: string
}

/** The state of an endpoint the checker hasn't seen before. */
export function newState(endpointId: string, at: Date): State {
  return {
    endpointId,
    status: 'unknown',
    since: at,
    lastOk: false,
    streak: 0,
    streakSince: null,
    lastCheckedAt: null,
    lastLatencyMs: 0,
    lastReason: '',
  }
}

/** The consecutive results needed to change status (alerting.failureThreshold and recoveryThreshold). */
export interface Thresholds {
  readonly failure: number
  readonly recovery: number
}

/** A status change that opens or closes an incident and sends an alert. */
export interface Transition {
  readonly endpointId: string
  readonly from: Status
  readonly to: Status
  /**
   * When the new status began: the first check of the streak that crossed the threshold. For a
   * recovery it is the incident's end.
   */
  readonly at: Date
  /**
   * Identifies the incident: equal to `at` when going down, the start of the incident being closed
   * when recovering.
   */
  readonly incidentStart: Date
  /** The failure reason that confirmed the outage when going down, '' when recovering. */
  readonly reason: string
}

/** Whether the transition starts an incident (rather than closing one). */
export function opensIncident(transition: Transition): boolean {
  return transition.to === 'down'
}

/** How long the closed incident lasted, in milliseconds (0 for a transition that opens one). */
export function incidentDurationMs(transition: Transition): number {
  return opensIncident(transition)
    ? 0
    : transition.at.getTime() - transition.incidentStart.getTime()
}

/** One outage of one endpoint. endedAt is null while it lasts. */
export interface Incident {
  readonly endpointId: string
  readonly startedAt: Date
  readonly endedAt: Date | null
  readonly reason: string
}
