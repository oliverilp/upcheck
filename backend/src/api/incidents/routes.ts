import { incidentsQuerySchema, type IncidentsResponse } from '@upcheck/contract'
import { Hono } from 'hono'

import { toRfc3339 } from '../../shared/index.ts'
import type { ApiDeps } from '../deps.ts'
import { CACHE, unknownEndpoint, validQuery } from '../http.ts'

/** `GET /api/incidents?limit=1..100&ep=<optional id>`: the latest incidents, newest first. */
export function incidentsRoutes({ endpointIds, store }: ApiDeps) {
  return new Hono().get('/api/incidents', validQuery(incidentsQuerySchema), async (c) => {
    const { limit, ep } = c.req.valid('query')
    if (ep !== undefined) {
      // Present, even empty, it must be a known endpoint.
      const unknown = unknownEndpoint(c, await endpointIds(c.req.raw.signal), ep)
      if (unknown) return unknown
    }
    const incidents = await store.incidents({ endpointId: ep, limit }, c.req.raw.signal)
    const body: IncidentsResponse = {
      incidents: incidents.map((incident) => ({
        endpointId: incident.endpointId,
        startedAt: toRfc3339(incident.startedAt),
        endedAt: incident.endedAt === undefined ? null : toRfc3339(incident.endedAt),
        durationSec: incident.endedAt === undefined ? null : incident.endedAt - incident.startedAt,
        reason: incident.reason,
      })),
    }
    return c.json(body, 200, { 'Cache-Control': CACHE.incidents })
  })
}
