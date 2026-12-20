import type { AppConfig } from '../config/app-config.ts'
import { evaluate } from '../domain/flap-protection.ts'
import {
  type CheckResult,
  type Incident,
  type State,
  type Transition,
  newState,
  opensIncident,
} from '../domain/monitor.ts'
import { type Rollup, EMPTY_ROLLUP, addRollups, rollupOf } from '../domain/rollup.ts'
import { DAY_MS, HOUR_MS, MINUTE_MS, addDays, dayOf, dayStart, hourStart } from '../domain/time.ts'
import type { Bulk, DatedRollup, TimedRollup } from '../store/store.types.ts'
import { SeededRandom, fnv1a64 } from './seeded-random.ts'

// Believable fake history for local development, so the status page has something to show before
// the checker has run for a year. It simulates one check per minute for every configured endpoint
// and runs the results through the real flap protection, so incidents, rollups and raw checks agree
// with each other. The data has the same shape as the Go backend's seed, not the same numbers.

/** How far back each kind of record goes. They cover every API range. */
export const RAW_SPAN_MS = DAY_MS
export const HOURLY_SPAN_MS = 30 * DAY_MS
export const DAILY_DAYS = 365

const REASONS = [
  'HTTP 502 Bad Gateway',
  'Timed out after 10s',
  'Connection refused',
  'HTTP 503 Service Unavailable',
  'Connection reset by peer',
] as const

interface Outage {
  readonly start: number
  readonly end: number
  readonly reason: string
}

/**
 * A year of history for the config's endpoints, ending at `now`. The same config and now always
 * give the same data. No outage is ongoing at now.
 */
export function generateHistory(config: AppConfig, now: Date): Required<Bulk> {
  const end = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS
  const first = addDays(dayStart(now), -(DAILY_DAYS - 1)).getTime()
  const checks: CheckResult[] = []
  const hourly: Record<string, TimedRollup[]> = {}
  const daily: Record<string, DatedRollup[]> = {}
  const states: State[] = []
  const incidents: Incident[] = []

  for (const { id } of config.endpoints) {
    const random = new SeededRandom(id)
    const outages = makeOutages(random, first, end)
    const baseMs = 30 + Number(fnv1a64(id) % 250n)
    const hours = new Map<number, Rollup>()
    const days = new Map<string, Rollup>()
    let state = newState(id, new Date(first))

    for (let t = first; t < end; t += MINUTE_MS) {
      const at = new Date(t)
      const outage = outages.find((o) => t >= o.start && t < o.end)
      const outcome = outage
        ? { ok: false, reason: outage.reason, statusCode: statusOf(outage.reason) }
        : random.float() < 0.0004 // a lone failed check now and then: no incident
          ? { ok: false, reason: 'Timed out after 10s', statusCode: 0 }
          : { ok: true, reason: '', statusCode: 200 }
      const result: CheckResult = {
        endpointId: id,
        at,
        ...outcome,
        latencyMs: latencyMs(random, baseMs, at, outcome),
      }

      const evaluation = evaluate(state, result, config.thresholds)
      state = evaluation.state
      if (evaluation.transition) {
        applyTransition(incidents, evaluation.transition)
      }

      const rollup = rollupOf(result)
      const day = dayOf(at)
      days.set(day, addRollups(days.get(day) ?? EMPTY_ROLLUP, rollup))
      if (t >= end - HOURLY_SPAN_MS) {
        const hour = hourStart(at).getTime()
        hours.set(hour, addRollups(hours.get(hour) ?? EMPTY_ROLLUP, rollup))
      }
      if (t >= end - RAW_SPAN_MS) {
        checks.push(result)
      }
    }

    // Maps keep insertion order, so both lists are oldest first.
    hourly[id] = [...hours].map(([start, rollup]) => ({ start: new Date(start), rollup }))
    daily[id] = [...days].map(([date, rollup]) => ({ date, rollup }))
    states.push(state)
  }
  return { checks, hourly, daily, states, incidents }
}

/**
 * A handful of outages over the year, ending at least two hours before now, plus one in the last
 * week so the short ranges have something to show.
 */
function makeOutages(random: SeededRandom, first: number, end: number): Outage[] {
  const span = end - 2 * HOUR_MS - first - 3 * HOUR_MS
  const outage = (start: number): Outage => {
    const minute = Math.floor(start / MINUTE_MS) * MINUTE_MS
    return {
      start: minute,
      end: minute + duration(random),
      reason: REASONS[random.int(REASONS.length)] ?? '',
    }
  }
  const outages = Array.from({ length: 4 + random.int(6) }, () =>
    outage(first + random.float() * span),
  )
  outages.push(outage(end - (3 + random.int(6 * 24)) * HOUR_MS))
  return outages
}

/** 2 minutes to 2 hours, mostly short. */
function duration(random: SeededRandom): number {
  return (2 + Math.trunc(Math.min(118, random.exponential() * 20))) * MINUTE_MS
}

function statusOf(reason: string): number {
  switch (reason) {
    case 'HTTP 502 Bad Gateway':
      return 502
    case 'HTTP 503 Service Unavailable':
      return 503
    default:
      return 0
  }
}

/** Follows a daily curve with noise; failed checks take as long as they failed for. */
function latencyMs(
  random: SeededRandom,
  baseMs: number,
  at: Date,
  outcome: Pick<CheckResult, 'ok' | 'reason' | 'statusCode'>,
): number {
  if (outcome.reason === 'Timed out after 10s') {
    return 10_000
  }
  if (!outcome.ok && outcome.statusCode === 0) {
    return 1 + random.int(20)
  }
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60
  const curve = 1 + 0.25 * Math.sin(((hour - 14) / 24) * 2 * Math.PI)
  let ms = baseMs * curve + random.normal() * baseMs * 0.08
  if (random.float() < 0.01) {
    ms *= 3 // the odd slow response
  }
  return Math.trunc(Math.max(1, ms))
}

/** Opens an incident, or closes the latest open one it belongs to. */
function applyTransition(incidents: Incident[], transition: Transition): void {
  if (opensIncident(transition)) {
    incidents.push({
      endpointId: transition.endpointId,
      startedAt: transition.at,
      endedAt: null,
      reason: transition.reason,
    })
    return
  }
  const index = incidents.findLastIndex(
    (incident) =>
      incident.endpointId === transition.endpointId &&
      incident.startedAt.getTime() === transition.incidentStart.getTime(),
  )
  const incident = incidents[index]
  if (incident) {
    incidents[index] = { ...incident, endedAt: transition.at }
  }
}
