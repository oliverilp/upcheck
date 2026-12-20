import type { CheckResult, Incident, State, Transition } from '../../domain/monitor.ts'
import { opensIncident } from '../../domain/monitor.ts'
import type { Rollup } from '../../domain/rollup.ts'
import { EMPTY_ROLLUP, addRollups, rollupOf } from '../../domain/rollup.ts'
import {
  dayOf,
  fromUnixSeconds,
  hourStart,
  truncateToSecond,
  unixSeconds,
} from '../../domain/time.ts'
import { IncidentMismatchError } from '../incident-mismatch.error.ts'
import type { Store } from '../store.ts'
import type { Bulk, DatedRollup, TimedRollup } from '../store.types.ts'

/**
 * An in-memory store for tests. It behaves like the DynamoDB store (the shared behaviour suite
 * checks both), except that nothing expires. Like DynamoDB, it keeps times in whole seconds and
 * latencies in whole milliseconds.
 */
export class MemoryStore implements Store {
  /** endpoint → unix second → check */
  private readonly checksByEndpoint = new Map<string, Map<number, CheckResult>>()
  /** endpoint → hour start (unix seconds) → rollup */
  private readonly hourly = new Map<string, Map<number, Rollup>>()
  /** endpoint → YYYY-MM-DD → rollup */
  private readonly daily = new Map<string, Map<string, Rollup>>()
  private readonly savedStates = new Map<string, State>()
  /** endpoint → start (unix seconds) → incident */
  private readonly incidentsByEndpoint = new Map<string, Map<number, Incident>>()

  states(): Promise<Map<string, State>> {
    return Promise.resolve(new Map(this.savedStates))
  }

  recordCheck(result: CheckResult): Promise<Rollup> {
    const check = normalizeCheck(result)
    inner(this.checksByEndpoint, check.endpointId).set(unixSeconds(check.at), check)
    const add = rollupOf(check)
    const hours = inner(this.hourly, check.endpointId)
    const hour = unixSeconds(hourStart(check.at))
    hours.set(hour, addRollups(hours.get(hour) ?? EMPTY_ROLLUP, add))
    const days = inner(this.daily, check.endpointId)
    const day = dayOf(check.at)
    days.set(day, addRollups(days.get(day) ?? EMPTY_ROLLUP, add))
    return Promise.resolve(hours.get(hour) ?? EMPTY_ROLLUP)
  }

  saveState(state: State): Promise<void> {
    this.savedStates.set(state.endpointId, normalizeState(state))
    return Promise.resolve()
  }

  saveTransition(state: State, transition: Transition): Promise<void> {
    this.savedStates.set(state.endpointId, normalizeState(state))
    const incidents = inner(this.incidentsByEndpoint, transition.endpointId)
    const start = unixSeconds(transition.incidentStart)
    const existing = incidents.get(start)
    if (opensIncident(transition) === (existing !== undefined)) {
      return Promise.reject(new IncidentMismatchError(transition))
    }
    incidents.set(
      start,
      existing
        ? { ...existing, endedAt: truncateToSecond(transition.at) }
        : {
            endpointId: transition.endpointId,
            startedAt: truncateToSecond(transition.incidentStart),
            endedAt: null,
            reason: transition.reason,
          },
    )
    return Promise.resolve()
  }

  retire(state: State, at: Date): Promise<void> {
    this.savedStates.delete(state.endpointId)
    if (state.status === 'down') {
      const incidents = inner(this.incidentsByEndpoint, state.endpointId)
      const start = unixSeconds(state.since)
      const incident = incidents.get(start)
      if (incident?.endedAt === null) {
        incidents.set(start, { ...incident, endedAt: truncateToSecond(at) })
      }
    }
    return Promise.resolve()
  }

  checks(endpointId: string, from: Date, to: Date): Promise<CheckResult[]> {
    const checks = [...(this.checksByEndpoint.get(endpointId) ?? new Map<number, CheckResult>())]
      .filter(([second]) => between(second, unixSeconds(from), unixSeconds(to)))
      .sort(([a], [b]) => a - b)
      .map(([, check]) => check)
    return Promise.resolve(checks)
  }

  hourlyRollups(endpointId: string, from: Date, to: Date): Promise<TimedRollup[]> {
    const rollups = [...(this.hourly.get(endpointId) ?? new Map<number, Rollup>())]
      .filter(([second]) => between(second, unixSeconds(from), unixSeconds(to)))
      .sort(([a], [b]) => a - b)
      .map(([second, rollup]) => ({ start: fromUnixSeconds(second), rollup }))
    return Promise.resolve(rollups)
  }

  dailyRollups(endpointId: string, fromDate: string, toDate: string): Promise<DatedRollup[]> {
    const rollups = [...(this.daily.get(endpointId) ?? new Map<string, Rollup>())]
      .filter(([date]) => between(date, fromDate, toDate))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rollup]) => ({ date, rollup }))
    return Promise.resolve(rollups)
  }

  /**
   * Newest first. Ties on the start time are ordered by endpoint id, descending, like the DynamoDB
   * sort key "<start>#<id>". A limit of 0 means all of them.
   */
  incidents(endpointId: string | undefined, limit: number): Promise<Incident[]> {
    const incidents = [...this.incidentsByEndpoint]
      .filter(([id]) => endpointId === undefined || id === endpointId)
      .flatMap(([, byStart]) => [...byStart.values()])
      .sort(
        (a, b) =>
          b.startedAt.getTime() - a.startedAt.getTime() ||
          (a.endpointId < b.endpointId ? 1 : a.endpointId > b.endpointId ? -1 : 0),
      )
    return Promise.resolve(limit > 0 ? incidents.slice(0, limit) : incidents)
  }

  load(bulk: Bulk): Promise<void> {
    for (const result of bulk.checks ?? []) {
      const check = normalizeCheck(result)
      inner(this.checksByEndpoint, check.endpointId).set(unixSeconds(check.at), check)
    }
    for (const [endpointId, rollups] of Object.entries(bulk.hourly ?? {})) {
      for (const { start, rollup } of rollups) {
        inner(this.hourly, endpointId).set(unixSeconds(start), rollup)
      }
    }
    for (const [endpointId, rollups] of Object.entries(bulk.daily ?? {})) {
      for (const { date, rollup } of rollups) {
        inner(this.daily, endpointId).set(date, rollup)
      }
    }
    for (const state of bulk.states ?? []) {
      this.savedStates.set(state.endpointId, normalizeState(state))
    }
    for (const incident of bulk.incidents ?? []) {
      inner(this.incidentsByEndpoint, incident.endpointId).set(
        unixSeconds(incident.startedAt),
        incident,
      )
    }
    return Promise.resolve()
  }
}

/** Keeps what DynamoDB keeps: whole seconds and whole milliseconds. */
function normalizeState(state: State): State {
  return {
    ...state,
    since: truncateToSecond(state.since),
    streakSince: state.streakSince && truncateToSecond(state.streakSince),
    lastCheckedAt: state.lastCheckedAt && truncateToSecond(state.lastCheckedAt),
    lastLatencyMs: Math.trunc(state.lastLatencyMs),
  }
}

function normalizeCheck(result: CheckResult): CheckResult {
  return { ...result, at: truncateToSecond(result.at), latencyMs: Math.trunc(result.latencyMs) }
}

function between<T extends number | string>(value: T, from: T, to: T): boolean {
  return value >= from && value <= to
}

/** The inner map of `outer` for `key`, created when missing. */
function inner<K, V>(outer: Map<string, Map<K, V>>, key: string): Map<K, V> {
  let map = outer.get(key)
  if (!map) {
    map = new Map<K, V>()
    outer.set(key, map)
  }
  return map
}
