import { dailyQuerySchema, type DailyResponse, type DailyUptime } from '@upcheck/contract'
import { Hono } from 'hono'

import { round4, uptimeOf } from '../../domain/index.ts'
import {
  DAY,
  mapWithConcurrency,
  startOfDay,
  toEpochSeconds,
  utcDate,
  wrapError,
  type EpochSeconds,
} from '../../shared/index.ts'
import type { DatedRollup } from '../../store/index.ts'
import type { ApiDeps } from '../deps.ts'
import { CACHE, validQuery } from '../http.ts'

/** Parallel reads, one per endpoint. */
const READ_CONCURRENCY = 8

/** `GET /api/daily?days=1..90`: the daily uptime of every endpoint, for the 90-day bars. */
export function dailyRoutes({ config, store, clock }: ApiDeps) {
  return new Hono().get('/api/daily', validQuery(dailyQuerySchema), async (c) => {
    const { days } = c.req.valid('query')
    const today = startOfDay(toEpochSeconds(clock()))
    const first = today - (days - 1) * DAY

    const endpoints = await mapWithConcurrency(
      config.endpoints,
      READ_CONCURRENCY,
      async (endpoint) => {
        const rollups = await store
          .dailyRollups(endpoint.id, utcDate(first), utcDate(today), c.req.raw.signal)
          .catch((error: unknown) => {
            throw wrapError(`daily rollups of ${endpoint.id}`, error)
          })
        return { id: endpoint.id, days: fillDays(first, days, rollups) }
      },
    )
    const body: DailyResponse = { endpoints }
    return c.json(body, 200, { 'Cache-Control': CACHE.daily })
  })
}

/** One entry per day from `first`, oldest first: null for a day without checks. */
export function fillDays(
  first: EpochSeconds,
  days: number,
  rollups: readonly DatedRollup[],
): DailyUptime[] {
  const byDate = new Map(rollups.map((rollup) => [rollup.date, rollup]))
  return Array.from({ length: days }, (_, i) => {
    const date = utcDate(first + i * DAY)
    const rollup = byDate.get(date)
    const uptime = rollup && uptimeOf(rollup)
    return { date, uptime: uptime === undefined ? null : round4(uptime) }
  })
}
