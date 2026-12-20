// The item shapes of the table and the conversions to and from the domain types. Times are Unix
// seconds and latencies whole milliseconds. Items are only ever written by the to*Item functions,
// so the from*Item functions read them as those shapes.

import type { CheckResult, Incident, State, Status } from '../../domain/monitor.ts'
import type { Rollup } from '../../domain/rollup.ts'
import { addMs, fromUnixSeconds, unixSeconds } from '../../domain/time.ts'
import { CHECK_TTL_MS } from '../store.types.ts'
import {
  CHECK_PREFIX,
  INCIDENT_PK,
  STATE_PK,
  checkSk,
  endpointIncidentSk,
  endpointPk,
  incidentSk,
  timeFromSk,
} from './keys.ts'

/** An item as the document client takes and returns it. */
export type Item = Record<string, unknown>

export interface CheckItem extends Item {
  PK: string
  SK: string
  ok: boolean
  latencyMs: number
  statusCode: number
  /** The failure reason; left out when the check passed. */
  error?: string
  ttl: number
}

export interface RollupItem extends Item {
  PK: string
  SK: string
  total: number
  upCount: number
  latencySumMs: number
  /** Hourly rollups only. */
  ttl?: number
}

export interface StateItem extends Item {
  PK: string
  SK: string
  status: Status
  since: number
  lastOk: boolean
  streak: number
  /** Left out until the first check. */
  streakSince?: number
  /** Left out until the first check. */
  lastCheckedAt?: number
  lastLatencyMs: number
  lastReason?: string
}

export interface IncidentItem extends Item {
  PK: string
  SK: string
  endpointId: string
  startedAt: number
  endedAt?: number
  reason: string
}

export function toCheckItem(result: CheckResult): CheckItem {
  return {
    PK: endpointPk(result.endpointId),
    SK: checkSk(result.at),
    ok: result.ok,
    latencyMs: Math.trunc(result.latencyMs),
    statusCode: result.statusCode,
    error: result.reason || undefined,
    ttl: unixSeconds(addMs(result.at, CHECK_TTL_MS)),
  }
}

export function fromCheckItem(item: Item, endpointId: string): CheckResult {
  const check = item as CheckItem
  return {
    endpointId,
    at: timeFromSk(check.SK, CHECK_PREFIX),
    ok: check.ok,
    latencyMs: check.latencyMs,
    statusCode: check.statusCode,
    reason: check.error ?? '',
  }
}

export function fromRollupItem(item: Item): Rollup {
  const rollup = item as RollupItem
  return { total: rollup.total, up: rollup.upCount, latencySumMs: rollup.latencySumMs }
}

export function toStateItem(state: State): StateItem {
  return {
    PK: STATE_PK,
    SK: state.endpointId,
    status: state.status,
    since: unixSeconds(state.since),
    lastOk: state.lastOk,
    streak: state.streak,
    streakSince: state.streakSince ? unixSeconds(state.streakSince) : undefined,
    lastCheckedAt: state.lastCheckedAt ? unixSeconds(state.lastCheckedAt) : undefined,
    lastLatencyMs: Math.trunc(state.lastLatencyMs),
    lastReason: state.lastReason || undefined,
  }
}

export function fromStateItem(item: Item): State {
  const state = item as StateItem
  return {
    endpointId: state.SK,
    status: state.status,
    since: fromUnixSeconds(state.since),
    lastOk: state.lastOk,
    streak: state.streak,
    streakSince: optionalTime(state.streakSince),
    lastCheckedAt: optionalTime(state.lastCheckedAt),
    lastLatencyMs: state.lastLatencyMs,
    lastReason: state.lastReason ?? '',
  }
}

/** The global and the per-endpoint copy of an incident. */
export function toIncidentItems(
  incident: Incident,
): [global: IncidentItem, perEndpoint: IncidentItem] {
  const attributes = {
    endpointId: incident.endpointId,
    startedAt: unixSeconds(incident.startedAt),
    endedAt: incident.endedAt ? unixSeconds(incident.endedAt) : undefined,
    reason: incident.reason,
  }
  return [
    { PK: INCIDENT_PK, SK: incidentSk(incident.startedAt, incident.endpointId), ...attributes },
    {
      PK: endpointPk(incident.endpointId),
      SK: endpointIncidentSk(incident.startedAt),
      ...attributes,
    },
  ]
}

export function fromIncidentItem(item: Item): Incident {
  const incident = item as IncidentItem
  return {
    endpointId: incident.endpointId,
    startedAt: fromUnixSeconds(incident.startedAt),
    endedAt: optionalTime(incident.endedAt),
    reason: incident.reason,
  }
}

function optionalTime(seconds: number | undefined): Date | null {
  return seconds === undefined ? null : fromUnixSeconds(seconds)
}
