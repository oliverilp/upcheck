import * as z from 'zod/mini'

import { nonNegative, ratio, timestamp } from './primitives.ts'

// `GET /status.json`: a static file the checker rewrites every minute (not served by the API).

export const overallStatusSchema = z.enum(['operational', 'degraded', 'outage'])
/** Summarises every endpoint: operational (none down), degraded (some down), outage (all down). */
export type OverallStatus = z.infer<typeof overallStatusSchema>

export const endpointStatusSchema = z.enum(['up', 'down', 'unknown'])
/** The flap-protected status of one endpoint. */
export type EndpointStatus = z.infer<typeof endpointStatusSchema>

export const endpointSummarySchema = z.object({
  id: z.string().check(z.minLength(1)),
  name: z.string(),
  group: z.string(),
  status: endpointStatusSchema,
  since: timestamp,
  lastCheckedAt: timestamp,
  latencyMs: nonNegative(),
  /** 0..1 */
  uptime24h: ratio,
})
/** One endpoint in `status.json`. */
export type EndpointSummary = z.infer<typeof endpointSummarySchema>

export const statusSnapshotSchema = z.object({
  generatedAt: timestamp,
  overall: overallStatusSchema,
  endpoints: z.array(endpointSummarySchema),
})
/** `GET /status.json`. */
export type StatusSnapshot = z.infer<typeof statusSnapshotSchema>
