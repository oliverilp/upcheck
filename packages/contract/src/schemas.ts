import * as z from 'zod/mini'

// API contract v1: status.json (written by the checker) and the read-only API. web/ validates every
// response with these schemas; backend/ validates what it sends with the same ones. The TypeScript
// types in `types.ts` are inferred from them, so the two can't drift.
//
// zod/mini has the same validation as zod with a functional API that tree-shakes, about a fifth of
// the size in the web app's entry chunk. Objects are not strict, so fields added to the contract
// later don't break older clients. The key order of each object is the order of the JSON fields.

/** The most points one /api/history response may hold. */
export const MAX_HISTORY_POINTS = 300

const timestamp = z.iso.datetime({ offset: true })
const ratio = z.number().check(z.gte(0), z.lte(1))
const nonNegative = () => z.number().check(z.gte(0))

export const overallStatusSchema = z.enum(['operational', 'degraded', 'outage'])
export const endpointStatusSchema = z.enum(['up', 'down', 'unknown'])
export const historyRangeSchema = z.enum(['24h', '7d', '30d', '1y'])
export const historyResolutionSchema = z.enum(['raw', 'hour', 'day'])

export const endpointSummarySchema = z.object({
  id: z.string().check(z.minLength(1)),
  name: z.string(),
  group: z.string(),
  status: endpointStatusSchema,
  since: timestamp,
  lastCheckedAt: timestamp,
  latencyMs: nonNegative(),
  uptime24h: ratio,
})

export const statusSnapshotSchema = z.object({
  generatedAt: timestamp,
  overall: overallStatusSchema,
  endpoints: z.array(endpointSummarySchema),
})

export const historyPointSchema = z.object({
  t: timestamp,
  uptime: ratio,
  latencyMs: z.nullable(nonNegative()),
})

export const historyResponseSchema = z.object({
  endpointId: z.string(),
  range: historyRangeSchema,
  resolution: historyResolutionSchema,
  points: z.array(historyPointSchema).check(z.maxLength(MAX_HISTORY_POINTS)),
})

export const dailyUptimeSchema = z.object({
  date: z.iso.date(),
  uptime: z.nullable(ratio),
})

export const dailyEndpointSchema = z.object({
  id: z.string(),
  days: z.array(dailyUptimeSchema),
})

export const dailyResponseSchema = z.object({
  endpoints: z.array(dailyEndpointSchema),
})

export const incidentSchema = z.object({
  endpointId: z.string(),
  startedAt: timestamp,
  endedAt: z.nullable(timestamp),
  durationSec: z.nullable(nonNegative()),
  reason: z.string(),
})

export const incidentsResponseSchema = z.object({
  incidents: z.array(incidentSchema),
})

/** The body of an API error: Nest's default error body (it also has an `error` status text). */
export const apiErrorBodySchema = z.object({
  statusCode: z.number(),
  message: z.string(),
})
