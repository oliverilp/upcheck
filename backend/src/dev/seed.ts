import type { Config } from '../config/index.ts'
import {
  EMPTY_ROLLUP,
  evaluate,
  newState,
  opensIncident,
  rollupOf,
  sumRollups,
  type CheckResult,
  type Incident,
  type Rollup,
  type Transition,
} from '../domain/index.ts'
import {
  DAY,
  HOUR,
  MINUTE,
  mod,
  startOfDay,
  startOfHour,
  utcDate,
  type EpochSeconds,
} from '../shared/index.ts'
import type { Bulk, DatedRollup, TimedRollup } from '../store/index.ts'

import { createRandom, fnv64a, type Random } from './random.ts'

// Believable fake history for local development, so the status page has something to show
// before the checker has run for a year. It simulates one check per minute for every
// configured endpoint and runs the results through the real flap protection, so incidents,
// rollups and raw checks agree with each other.

/** How far back each kind of record goes. They cover every API range. */
export const RAW_SPAN = DAY
export const HOURLY_SPAN = 30 * DAY
export const DAILY_DAYS = 365

const REASONS = [
  'HTTP 502 Bad Gateway',
  'Timed out after 10s',
  'Connection refused',
  'HTTP 503 Service Unavailable',
  'Connection reset by peer',
] as const

type Outage = { start: EpochSeconds; end: EpochSeconds; reason: string }

/**
 * A year of history for the config's endpoints, ending at now. The same config and now
 * always give the same data. No outage is ongoing at now.
 */
export function generateHistory(config: Config, nowSeconds: EpochSeconds): Bulk {
  const now = nowSeconds - mod(nowSeconds, MINUTE)
  const first = startOfDay(now) - (DAILY_DAYS - 1) * DAY
  const thresholds = {
    failure: config.alerting.failureThreshold,
    recovery: config.alerting.recoveryThreshold,
  }
  const bulk: Bulk = { checks: [], hourly: new Map(), daily: new Map(), states: [], incidents: [] }

  for (const endpoint of config.endpoints) {
    const seed = fnv64a(endpoint.id)
    const random = createRandom(Number(seed & 0xffffffffn) ^ Number(seed >> 32n))
    const outages = makeOutages(random, first, now)
    const baseMs = 30 + Number(seed % 250n)

    let state = newState(endpoint.id, first)
    const hourly = new Map<EpochSeconds, Rollup>()
    const daily = new Map<string, Rollup>()

    for (let t = first; t < now; t += MINUTE) {
      const outage = outages.find((o) => t >= o.start && t < o.end)
      const result: CheckResult = outage
        ? {
            endpointId: endpoint.id,
            at: t,
            ok: false,
            latencyMs: 0,
            statusCode: statusOf(outage.reason),
            reason: outage.reason,
          }
        : random.float() < 0.0004 // a lone failed check now and then: no incident
          ? {
              endpointId: endpoint.id,
              at: t,
              ok: false,
              latencyMs: 0,
              statusCode: 0,
              reason: 'Timed out after 10s',
            }
          : { endpointId: endpoint.id, at: t, ok: true, latencyMs: 0, statusCode: 200, reason: '' }
      result.latencyMs = latency(random, baseMs, t, result)

      const evaluation = evaluate(state, result, thresholds)
      state = evaluation.state
      if (evaluation.transition) applyTransition(bulk.incidents, evaluation.transition)

      const rollup = rollupOf(result)
      const day = utcDate(t)
      daily.set(day, sumRollups(daily.get(day) ?? EMPTY_ROLLUP, rollup))
      if (t >= now - HOURLY_SPAN) {
        const hour = startOfHour(t)
        hourly.set(hour, sumRollups(hourly.get(hour) ?? EMPTY_ROLLUP, rollup))
      }
      if (t >= now - RAW_SPAN) bulk.checks.push(result)
    }

    // Maps keep insertion order: oldest first.
    bulk.hourly.set(
      endpoint.id,
      [...hourly].map(([start, rollup]): TimedRollup => ({ start, ...rollup })),
    )
    bulk.daily.set(
      endpoint.id,
      [...daily].map(([date, rollup]): DatedRollup => ({ date, ...rollup })),
    )
    bulk.states.push(state)
  }
  return bulk
}

/**
 * A handful of outages over the year, ending at least two hours before now, plus one in
 * the last week so the short ranges have something to show.
 */
function makeOutages(random: Random, first: EpochSeconds, now: EpochSeconds): Outage[] {
  const span = now - 2 * HOUR - first - 3 * HOUR
  const pick = (start: EpochSeconds): Outage => ({
    start,
    end: start + outageMinutes(random) * MINUTE,
    reason: REASONS[random.int(REASONS.length)] ?? REASONS[0],
  })
  const outages = Array.from({ length: 4 + random.int(6) }, () => {
    const start = first + random.int(span)
    return pick(start - mod(start, MINUTE))
  })
  const recent = now - (3 + random.int(6 * 24)) * HOUR
  outages.push(pick(recent - mod(recent, MINUTE)))
  return outages
}

/** 2 minutes to 2 hours, mostly short. */
function outageMinutes(random: Random): number {
  return 2 + Math.trunc(Math.min(118, random.exp() * 20))
}

function statusOf(reason: string): number {
  if (reason === 'HTTP 502 Bad Gateway') return 502
  if (reason === 'HTTP 503 Service Unavailable') return 503
  return 0
}

/** A daily curve with noise; failed checks take as long as they failed for. */
function latency(random: Random, baseMs: number, t: EpochSeconds, result: CheckResult): number {
  if (result.reason === 'Timed out after 10s') return 10_000
  if (!result.ok && result.statusCode === 0) return 1 + random.int(20)
  const hour = mod(t, DAY) / HOUR
  const curve = 1 + 0.25 * Math.sin(((hour - 14) / 24) * 2 * Math.PI)
  let ms = baseMs * curve + random.normal() * baseMs * 0.08
  if (random.float() < 0.01) ms *= 3 // the odd slow response
  return Math.trunc(Math.max(1, ms))
}

function applyTransition(incidents: Incident[], transition: Transition): void {
  if (opensIncident(transition)) {
    incidents.push({
      endpointId: transition.endpointId,
      startedAt: transition.incidentStart,
      reason: transition.reason,
    })
    return
  }
  const open = incidents.findLast(
    (i) => i.endpointId === transition.endpointId && i.startedAt === transition.incidentStart,
  )
  if (open) open.endedAt = transition.at
}
