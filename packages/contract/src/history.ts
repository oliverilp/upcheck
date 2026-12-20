import * as z from 'zod/mini'

import { nonNegative, ratio, timestamp } from './primitives.ts'

// `GET /api/history?ep=<id>&range=24h|7d|30d|1y`

/** The most points a history response holds. */
export const MAX_HISTORY_POINTS = 300

export const HISTORY_RANGES = ['24h', '7d', '30d', '1y'] as const
export const historyRangeSchema = z.enum(HISTORY_RANGES)
/** The `range` parameter of /api/history. */
export type HistoryRange = z.infer<typeof historyRangeSchema>

export const historyResolutionSchema = z.enum(['raw', 'hour', 'day'])
/** Which stored data a history response was built from: raw checks, hourly or daily rollups. */
export type HistoryResolution = z.infer<typeof historyResolutionSchema>

/** The query string. A missing or empty `ep` is checked before `range`. */
export const historyQuerySchema = z.object({
  ep: z.string({ error: 'ep is required' }).check(z.minLength(1, 'ep is required')),
  range: z.enum(HISTORY_RANGES, { error: 'range must be one of 24h, 7d, 30d, 1y' }),
})
export type HistoryQuery = z.infer<typeof historyQuerySchema>

export const historyPointSchema = z.object({
  t: timestamp,
  /** 0..1 */
  uptime: ratio,
  /** Mean latency of the successful checks; null when none succeeded. */
  latencyMs: z.nullable(nonNegative()),
})
/** One bucket of a history chart. */
export type HistoryPoint = z.infer<typeof historyPointSchema>

export const historyResponseSchema = z.object({
  endpointId: z.string(),
  range: historyRangeSchema,
  resolution: historyResolutionSchema,
  points: z.array(historyPointSchema).check(z.maxLength(MAX_HISTORY_POINTS)),
})
export type HistoryResponse = z.infer<typeof historyResponseSchema>
