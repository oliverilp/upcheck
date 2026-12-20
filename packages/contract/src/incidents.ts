import * as z from 'zod/mini'

import { boundedIntParam } from './params.ts'
import { nonNegative, timestamp } from './primitives.ts'

// `GET /api/incidents?limit=1..100&ep=<optional id>`: newest first.

export const MAX_INCIDENTS_LIMIT = 100
export const DEFAULT_INCIDENTS_LIMIT = 20

/** The query string. `limit` defaults to 20; `ep`, when present (even empty), must be a known id. */
export const incidentsQuerySchema = z.object({
  limit: boundedIntParam('limit', MAX_INCIDENTS_LIMIT, DEFAULT_INCIDENTS_LIMIT),
  ep: z.optional(z.string()),
})
export type IncidentsQuery = z.infer<typeof incidentsQuerySchema>

export const incidentSchema = z.object({
  endpointId: z.string(),
  startedAt: timestamp,
  /** null while the incident lasts. */
  endedAt: z.nullable(timestamp),
  /** null while the incident lasts. */
  durationSec: z.nullable(nonNegative()),
  reason: z.string(),
})
/** One outage of one endpoint. */
export type Incident = z.infer<typeof incidentSchema>

export const incidentsResponseSchema = z.object({
  incidents: z.array(incidentSchema),
})
export type IncidentsResponse = z.infer<typeof incidentsResponseSchema>
