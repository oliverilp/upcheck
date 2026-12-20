import type { EndpointStatus } from '@upcheck/contract'

import type { EpochSeconds } from '../shared/index.ts'

/** The flap-protected status of an endpoint (the same values status.json uses). */
export type Status = EndpointStatus

/** The outcome of probing one endpoint once. */
export type CheckResult = {
  endpointId: string
  /** The run's start, shared by every endpoint in a run. */
  at: EpochSeconds
  ok: boolean
  /** Whole milliseconds, rounded down. */
  latencyMs: number
  /** 0 when there was no HTTP response. */
  statusCode: number
  /**
   * '' when ok, else fixed text such as "HTTP 502 Bad Gateway". It is shown publicly, so it
   * never contains a URL or hostname.
   */
  reason: string
}

/** What the checker remembers about an endpoint between runs. */
export type EndpointState = {
  endpointId: string
  status: Status
  /** When `status` began. While down, it is the incident's start. */
  since: EpochSeconds
  /** lastOk, streak and streakSince describe the current run of identical outcomes. */
  lastOk: boolean
  streak: number
  streakSince: EpochSeconds
  lastCheckedAt: EpochSeconds
  lastLatencyMs: number
  /** The reason of the latest check ('' when it passed). */
  lastReason: string
}

/** The consecutive results needed to change status. */
export type Thresholds = {
  failure: number
  recovery: number
}

/** A status change that opens or closes an incident and sends an alert. */
export type Transition = {
  endpointId: string
  from: Status
  to: Status
  /**
   * When the new status began: the first check of the streak that crossed the threshold.
   * For a recovery it is the incident's end.
   */
  at: EpochSeconds
  /** The incident's start: equal to `at` when going down, the start of the incident being closed when recovering. */
  incidentStart: EpochSeconds
  /** The reason of the check that confirmed the outage when going down, '' when recovering. */
  reason: string
}

/** Aggregated checks. latencySumMs covers successful checks only, so timeouts don't distort the mean. */
export type Rollup = {
  total: number
  up: number
  latencySumMs: number
}

/** One outage of one endpoint; endedAt is undefined while it lasts. */
export type Incident = {
  endpointId: string
  startedAt: EpochSeconds
  endedAt?: EpochSeconds | undefined
  reason: string
}
