import * as z from 'zod/mini'

import { boundedIntParam } from './params.ts'
import { ratio } from './primitives.ts'

// `GET /api/daily?days=1..90`: the daily uptime of every endpoint, for the 90-day bars.

export const MAX_DAILY_DAYS = 90
export const DEFAULT_DAILY_DAYS = 90

/** The query string. `days` defaults to 90. */
export const dailyQuerySchema = z.object({
  days: boundedIntParam('days', MAX_DAILY_DAYS, DEFAULT_DAILY_DAYS),
})
export type DailyQuery = z.infer<typeof dailyQuerySchema>

export const dailyUptimeSchema = z.object({
  /** YYYY-MM-DD (UTC) */
  date: z.iso.date(),
  /** 0..1, or null when there were no checks that day. */
  uptime: z.nullable(ratio),
})
/** One day of one endpoint. */
export type DailyUptime = z.infer<typeof dailyUptimeSchema>

export const dailyEndpointSchema = z.object({
  id: z.string(),
  /** Oldest day first. */
  days: z.array(dailyUptimeSchema),
})
export type DailyEndpoint = z.infer<typeof dailyEndpointSchema>

export const dailyResponseSchema = z.object({
  endpoints: z.array(dailyEndpointSchema),
})
export type DailyResponse = z.infer<typeof dailyResponseSchema>
