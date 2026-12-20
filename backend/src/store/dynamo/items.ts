import type { CheckResult, EndpointState, Incident, Rollup, Status } from '../../domain/index.ts'
import { CHECK_TTL } from '../types.ts'

import {
  CHECK_PREFIX,
  INCIDENT_PK,
  STATE_PK,
  checkSK,
  endpointIncidentSK,
  endpointPK,
  incidentSK,
  unixFromSK,
  type Key,
} from './keys.ts'

// Item shapes, attribute for attribute as the Go version writes them. Times are Unix
// seconds and latencies whole milliseconds; optional attributes are left out when empty.

export type CheckItem = Key & {
  ok: boolean
  latencyMs: number
  statusCode: number
  error?: string
  ttl: number
}

export type RollupItem = Key & {
  total: number
  upCount: number
  latencySumMs: number
  ttl?: number
}

export type StateItem = Key & {
  status: string
  since: number
  lastOk: boolean
  streak: number
  streakSince: number
  lastCheckedAt: number
  lastLatencyMs: number
  lastReason?: string
}

export type IncidentItem = Key & {
  endpointId: string
  startedAt: number
  endedAt?: number
  reason: string
}

export function checkItem(result: CheckResult): CheckItem {
  return {
    PK: endpointPK(result.endpointId),
    SK: checkSK(result.at),
    ok: result.ok,
    latencyMs: result.latencyMs,
    statusCode: result.statusCode,
    ...(result.reason !== '' && { error: result.reason }),
    ttl: result.at + CHECK_TTL,
  }
}

export function checkFromItem(item: CheckItem, endpointId: string): CheckResult {
  return {
    endpointId,
    at: unixFromSK(item.SK, CHECK_PREFIX),
    ok: item.ok,
    latencyMs: item.latencyMs,
    statusCode: item.statusCode,
    reason: item.error ?? '',
  }
}

export function rollupFromItem(
  item: Pick<RollupItem, 'total' | 'upCount' | 'latencySumMs'>,
): Rollup {
  return { total: item.total, up: item.upCount, latencySumMs: item.latencySumMs }
}

export function stateItem(state: EndpointState): StateItem {
  return {
    PK: STATE_PK,
    SK: state.endpointId,
    status: state.status,
    since: state.since,
    lastOk: state.lastOk,
    streak: state.streak,
    streakSince: state.streakSince,
    lastCheckedAt: state.lastCheckedAt,
    lastLatencyMs: state.lastLatencyMs,
    ...(state.lastReason !== '' && { lastReason: state.lastReason }),
  }
}

export function stateFromItem(item: StateItem): EndpointState {
  return {
    endpointId: item.SK,
    status: item.status as Status,
    since: item.since,
    lastOk: item.lastOk,
    streak: item.streak,
    streakSince: item.streakSince,
    lastCheckedAt: item.lastCheckedAt,
    lastLatencyMs: item.lastLatencyMs,
    lastReason: item.lastReason ?? '',
  }
}

/** The global and the per-endpoint copy of an incident. */
export function incidentItems(
  incident: Incident,
): [global: IncidentItem, perEndpoint: IncidentItem] {
  const base = {
    endpointId: incident.endpointId,
    startedAt: incident.startedAt,
    ...(incident.endedAt !== undefined && { endedAt: incident.endedAt }),
    reason: incident.reason,
  }
  return [
    { PK: INCIDENT_PK, SK: incidentSK(incident.startedAt, incident.endpointId), ...base },
    { PK: endpointPK(incident.endpointId), SK: endpointIncidentSK(incident.startedAt), ...base },
  ]
}

export function incidentFromItem(item: IncidentItem): Incident {
  return {
    endpointId: item.endpointId,
    startedAt: item.startedAt,
    ...(item.endedAt !== undefined && { endedAt: item.endedAt }),
    reason: item.reason,
  }
}
