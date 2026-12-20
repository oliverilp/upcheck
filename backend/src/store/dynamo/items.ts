// The item shapes of the table and the conversions to and from the domain types. Times are Unix
// seconds and latencies whole milliseconds. Attribute names match the Go backend exactly, since
// both read and write the same table.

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
  status: string
  since: number
  lastOk: boolean
  streak: number
  streakSince: number
  lastCheckedAt: number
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
  const read = reader(item, 'check')
  return {
    endpointId,
    at: timeFromSk(read.string('SK'), CHECK_PREFIX),
    ok: read.boolean('ok'),
    latencyMs: read.number('latencyMs'),
    statusCode: read.number('statusCode'),
    reason: read.string('error'),
  }
}

export function fromRollupItem(item: Item): Rollup {
  const read = reader(item, 'rollup')
  return {
    total: read.number('total'),
    up: read.number('upCount'),
    latencySumMs: read.number('latencySumMs'),
  }
}

export function toStateItem(state: State): StateItem {
  return {
    PK: STATE_PK,
    SK: state.endpointId,
    status: state.status,
    since: unixSeconds(state.since),
    lastOk: state.lastOk,
    streak: state.streak,
    streakSince: unixSeconds(state.streakSince),
    lastCheckedAt: unixSeconds(state.lastCheckedAt),
    lastLatencyMs: Math.trunc(state.lastLatencyMs),
    lastReason: state.lastReason || undefined,
  }
}

export function fromStateItem(item: Item): State {
  const read = reader(item, 'state')
  return {
    endpointId: read.string('SK'),
    status: read.string('status') as Status,
    since: fromUnixSeconds(read.number('since')),
    lastOk: read.boolean('lastOk'),
    streak: read.number('streak'),
    streakSince: fromUnixSeconds(read.number('streakSince')),
    lastCheckedAt: fromUnixSeconds(read.number('lastCheckedAt')),
    lastLatencyMs: read.number('lastLatencyMs'),
    lastReason: read.string('lastReason'),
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
  const read = reader(item, 'incident')
  const endedAt = read.optionalNumber('endedAt')
  return {
    endpointId: read.string('endpointId'),
    startedAt: fromUnixSeconds(read.number('startedAt')),
    endedAt: endedAt === undefined ? null : fromUnixSeconds(endedAt),
    reason: read.string('reason'),
  }
}

/**
 * Reads typed attributes from an item. Like Go's attributevalue.UnmarshalMap, a missing attribute
 * gives the zero value, and an attribute of the wrong type is an error.
 */
function reader(item: Item, kind: string) {
  const typed = <T>(name: string, type: string, zero: T): T => {
    const value = item[name]
    if (value === undefined) {
      return zero
    }
    if (typeof value !== type) {
      throw new Error(`decode ${kind}: attribute ${name} is a ${typeof value}, want a ${type}`)
    }
    return value as T
  }
  return {
    string: (name: string) => typed(name, 'string', ''),
    number: (name: string) => typed(name, 'number', 0),
    boolean: (name: string) => typed(name, 'boolean', false),
    optionalNumber: (name: string) => typed<number | undefined>(name, 'number', undefined),
  }
}
