import { historyQuerySchema, type HistoryResponse } from '@upcheck/contract'
import { Hono } from 'hono'

import { parseUtcDate, toEpochSeconds, utcDate } from '../../shared/index.ts'
import type { ApiDeps } from '../deps.ts'
import { CACHE, unknownEndpoint, validQuery } from '../http.ts'

import { bucketsOfChecks, downsample, SERIES_SPECS, seriesFrom, type Bucket } from './series.ts'

/** `GET /api/history?ep=<id>&range=24h|7d|30d|1y`: one endpoint's uptime and latency chart. */
export function historyRoutes({ endpointIds, store, clock }: ApiDeps) {
  return new Hono().get('/api/history', validQuery(historyQuerySchema), async (c) => {
    const { ep, range } = c.req.valid('query')
    const unknown = unknownEndpoint(c, await endpointIds(c.req.raw.signal), ep)
    if (unknown) return unknown

    const spec = SERIES_SPECS[range]
    const now = toEpochSeconds(clock())
    const from = seriesFrom(spec, now)
    const signal = c.req.raw.signal
    let buckets: Bucket[]
    switch (spec.resolution) {
      case 'raw':
        buckets = bucketsOfChecks(await store.checks(ep, from, now, signal))
        break
      case 'hour':
        buckets = await store.hourlyRollups(ep, from, now, signal)
        break
      case 'day':
        buckets = (await store.dailyRollups(ep, utcDate(from), utcDate(now), signal)).flatMap(
          (day) => {
            const start = parseUtcDate(day.date)
            return start === undefined ? [] : [{ ...day, start }]
          },
        )
        break
    }

    const body: HistoryResponse = {
      endpointId: ep,
      range: spec.range,
      resolution: spec.resolution,
      points: downsample(buckets, from, spec.step),
    }
    return c.json(body, 200, { 'Cache-Control': CACHE.history })
  })
}
