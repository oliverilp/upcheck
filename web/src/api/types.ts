/**
 * PLACEHOLDER: hand-written copy of API contract v1 (docs/backend-spec.md).
 *
 * The Go response structs are the source of truth. Once the backend exists, `tygo` generates
 * this file from them and this hand-written version is deleted. Until then, keep it in step
 * with the contract. `schemas.test-d.ts` fails `pnpm check` if the zod schemas drift from it.
 */

export type OverallStatus = 'operational' | 'degraded' | 'outage'

export type EndpointStatus = 'up' | 'down' | 'unknown'

/** One endpoint in `GET /status.json`. Timestamps are RFC 3339. */
export interface EndpointSummary {
  id: string
  name: string
  group: string
  status: EndpointStatus
  since: string
  lastCheckedAt: string
  latencyMs: number
  /** 0..1 */
  uptime24h: number
}

/** `GET /status.json`, written by the checker every minute. */
export interface StatusSnapshot {
  generatedAt: string
  overall: OverallStatus
  endpoints: EndpointSummary[]
}

export type HistoryRange = '24h' | '7d' | '30d' | '1y'

export type HistoryResolution = 'raw' | 'hour' | 'day'

export interface HistoryPoint {
  t: string
  /** 0..1 */
  uptime: number
  latencyMs: number | null
}

/** `GET /api/history?ep=<id>&range=24h|7d|30d|1y` (at most 300 points). */
export interface HistoryResponse {
  endpointId: string
  range: HistoryRange
  resolution: HistoryResolution
  points: HistoryPoint[]
}

export interface DailyUptime {
  /** YYYY-MM-DD */
  date: string
  /** 0..1, or null when there were no checks that day. */
  uptime: number | null
}

export interface DailyEndpoint {
  id: string
  days: DailyUptime[]
}

/** `GET /api/daily?days=90` (days is at most 90). */
export interface DailyResponse {
  endpoints: DailyEndpoint[]
}

export interface Incident {
  endpointId: string
  startedAt: string
  endedAt: string | null
  durationSec: number | null
  reason: string
}

/** `GET /api/incidents?limit=20&ep=<optional id>` (limit is at most 100). */
export interface IncidentsResponse {
  incidents: Incident[]
}

/** Every API error: 400 for invalid parameters, 404 for an unknown endpoint id. */
export interface ApiErrorBody {
  error: {
    code: string
    message: string
  }
}
