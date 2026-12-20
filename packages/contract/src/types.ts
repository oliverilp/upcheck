import type * as z from 'zod/mini'

import type * as schemas from './schemas.ts'

// The contract's TypeScript types, inferred from the schemas. Timestamps are RFC 3339 strings in
// UTC with whole seconds, for example "2026-12-20T10:30:15Z".

/** How all endpoints are doing together, in status.json. */
export type OverallStatus = z.output<typeof schemas.overallStatusSchema>
/** The flap-protected status of one endpoint. */
export type EndpointStatus = z.output<typeof schemas.endpointStatusSchema>
/** One endpoint in status.json. */
export type EndpointSummary = z.output<typeof schemas.endpointSummarySchema>
/** `GET /status.json`, written by the checker every minute. */
export type StatusSnapshot = z.output<typeof schemas.statusSnapshotSchema>

/** The `range` parameter of /api/history. */
export type HistoryRange = z.output<typeof schemas.historyRangeSchema>
/** Which stored data a history response was built from. */
export type HistoryResolution = z.output<typeof schemas.historyResolutionSchema>
/** One bucket of a history chart. `latencyMs` is null when no check in it succeeded. */
export type HistoryPoint = z.output<typeof schemas.historyPointSchema>
/** `GET /api/history?ep=<id>&range=24h|7d|30d|1y` (at most 300 points). */
export type HistoryResponse = z.output<typeof schemas.historyResponseSchema>

/** One day of one endpoint. `uptime` is null when there were no checks that day. */
export type DailyUptime = z.output<typeof schemas.dailyUptimeSchema>
/** The daily uptime of one endpoint, oldest day first. */
export type DailyEndpoint = z.output<typeof schemas.dailyEndpointSchema>
/** `GET /api/daily?days=90` (days is at most 90). */
export type DailyResponse = z.output<typeof schemas.dailyResponseSchema>

/** One outage of one endpoint. `endedAt` and `durationSec` are null while it lasts. */
export type Incident = z.output<typeof schemas.incidentSchema>
/** `GET /api/incidents?limit=20&ep=<optional id>` (limit is at most 100). */
export type IncidentsResponse = z.output<typeof schemas.incidentsResponseSchema>

/** Every API error: `{"error":{"code","message"}}`. */
export type ApiErrorBody = z.output<typeof schemas.apiErrorBodySchema>
