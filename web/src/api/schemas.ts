import * as z from 'zod/mini'

// Runtime validation for every API response (and every mock fixture). zod/mini has the same
// validation as zod with a functional API that tree-shakes, about a fifth of the size in the
// entry chunk. Objects are not strict,
// so fields added to the contract later don't break older clients. `schemas.test-d.ts` checks
// that each output type equals the matching type in `types.ts`.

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

export const siteSchema = z.object({
  title: z.string(),
  description: z.string(),
  logoUrl: z.nullable(z.string()),
})

export const statusSnapshotSchema = z.object({
  generatedAt: timestamp,
  overall: overallStatusSchema,
  site: siteSchema,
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
  points: z.array(historyPointSchema).check(z.maxLength(300)),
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

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
})
