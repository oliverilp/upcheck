import type {
  DailyResponse,
  EndpointStatus,
  EndpointSummary,
  HistoryRange,
  HistoryResolution,
  HistoryResponse,
  IncidentsResponse,
  OverallStatus,
  Site,
  StatusSnapshot,
} from '@upcheck/contract'

import type { Scenario } from '@/mocks/scenarios'

// Realistic fixtures that follow API contract v1, built relative to "now" so relative times
// always look fresh. Random noise is seeded per endpoint, so the same "now" gives the same data.

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

interface Profile {
  id: string
  name: string
  group: string
  status: EndpointStatus
  /** Typical latency and its spread, in ms. */
  latencyMs: number
  jitterMs: number
  /** How long the endpoint has been monitored (no data before that). */
  monitoredForMs: number
  /** Only for endpoints whose current state didn't come from an incident. */
  sinceAgoMs?: number
}

export const PROFILES: readonly Profile[] = [
  {
    id: 'blog',
    name: 'Blog',
    group: 'Public',
    status: 'up',
    latencyMs: 85,
    jitterMs: 30,
    monitoredForMs: 400 * DAY,
  },
  {
    id: 'checkout',
    name: 'Checkout',
    group: 'Public',
    status: 'down',
    latencyMs: 42,
    jitterMs: 15,
    monitoredForMs: 400 * DAY,
  },
  {
    id: 'docs',
    name: 'Docs',
    group: 'Public',
    status: 'up',
    latencyMs: 46,
    jitterMs: 12,
    monitoredForMs: 400 * DAY,
  },
  {
    id: 'gateway',
    name: 'Gateway',
    group: 'Infrastructure',
    status: 'up',
    latencyMs: 3,
    jitterMs: 2,
    monitoredForMs: 400 * DAY,
  },
  // Just added: the checker hasn't settled on a state yet and there is no history.
  {
    id: 'database',
    name: 'Database',
    group: 'Infrastructure',
    status: 'unknown',
    latencyMs: 0,
    jitterMs: 0,
    monitoredForMs: 0,
    sinceAgoMs: 6 * MINUTE,
  },
  {
    id: 'auth',
    name: 'Auth',
    group: 'Apps',
    status: 'up',
    latencyMs: 120,
    jitterMs: 60,
    monitoredForMs: 61 * DAY,
  },
]

interface IncidentSpec {
  endpointId: string
  startAgoMs: number
  /** null while ongoing */
  durationMs: number | null
  reason: string
}

const INCIDENTS: readonly IncidentSpec[] = [
  {
    endpointId: 'checkout',
    startAgoMs: 42 * MINUTE,
    durationMs: null,
    reason: 'HTTP 502 Bad Gateway',
  },
  {
    endpointId: 'auth',
    startAgoMs: 3 * HOUR + 7 * MINUTE,
    durationMs: 7 * MINUTE,
    reason: 'Timed out after 10s',
  },
  {
    endpointId: 'auth',
    startAgoMs: 26 * HOUR,
    durationMs: 2 * MINUTE,
    reason: 'Timed out after 10s',
  },
  {
    endpointId: 'gateway',
    startAgoMs: 5 * DAY + 65 * MINUTE,
    durationMs: 65 * MINUTE,
    reason: 'Connection refused',
  },
  {
    endpointId: 'blog',
    startAgoMs: 12 * DAY + 14 * MINUTE,
    durationMs: 14 * MINUTE,
    reason: 'HTTP 503 Service Unavailable',
  },
  {
    endpointId: 'docs',
    startAgoMs: 33 * DAY,
    durationMs: 3 * MINUTE,
    reason: 'Expected keyword not found in response body',
  },
  {
    endpointId: 'checkout',
    startAgoMs: 47 * DAY,
    durationMs: 150 * MINUTE,
    reason: 'HTTP 502 Bad Gateway',
  },
  {
    endpointId: 'auth',
    startAgoMs: 58 * DAY,
    durationMs: 25 * MINUTE,
    reason: 'TLS handshake timeout',
  },
  {
    endpointId: 'blog',
    startAgoMs: 81 * DAY,
    durationMs: 45 * MINUTE,
    reason: 'Connection reset by peer',
  },
  {
    endpointId: 'gateway',
    startAgoMs: 200 * DAY,
    durationMs: 4 * HOUR,
    reason: 'Connection refused',
  },
]

export function knownEndpointIds(scenario: Scenario): Set<string> {
  return new Set(scenario === 'empty' ? [] : PROFILES.map((p) => p.id))
}

/** Checks run once a minute, so every timestamp sits on a minute boundary. */
function anchorOf(now: number, scenario: Scenario): number {
  const minute = Math.floor(now / MINUTE) * MINUTE
  // "stale": the checker stopped writing status.json 9 minutes ago.
  return scenario === 'stale' ? minute - 9 * MINUTE : minute
}

const iso = (ms: number) => new Date(ms).toISOString()

// --- seeded noise ---------------------------------------------------------------------------

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic 0..1 value for (seed, n). */
function noise(seed: string, n: number): number {
  let t = (hash(seed) + Math.imul(n, 0x9e3779b9)) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// --- incidents and downtime ------------------------------------------------------------------

interface Interval {
  start: number
  end: number
}

function incidentIntervals(endpointId: string, anchor: number): Interval[] {
  return INCIDENTS.filter((i) => i.endpointId === endpointId).map((i) => ({
    start: anchor - i.startAgoMs,
    end: i.durationMs === null ? anchor : anchor - i.startAgoMs + i.durationMs,
  }))
}

const overlap = (a: Interval, b: Interval) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))

/** Uptime ratio over `window` (null when the endpoint wasn't monitored then). */
function uptimeOver(profile: Profile, window: Interval, anchor: number): number | null {
  const monitored = { start: anchor - profile.monitoredForMs, end: anchor }
  const span = overlap(window, monitored)
  if (span <= 0) return null
  const clipped = {
    start: Math.max(window.start, monitored.start),
    end: Math.min(window.end, monitored.end),
  }
  const down = incidentIntervals(profile.id, anchor).reduce(
    (sum, i) => sum + overlap(clipped, i),
    0,
  )
  return Math.max(0, Math.min(1, 1 - down / span))
}

function latencyAt(profile: Profile, n: number): number {
  const base = profile.latencyMs + (noise(profile.id, n) - 0.5) * 2 * profile.jitterMs
  const spike = noise(`${profile.id}:spike`, n) < 0.03 ? 3 : 1
  return Math.max(1, Math.round(base * spike))
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000

// --- status.json -----------------------------------------------------------------------------

export function overallOf(endpoints: readonly EndpointSummary[]): OverallStatus {
  const down = endpoints.filter((e) => e.status === 'down').length
  if (down === 0) return 'operational'
  return down === endpoints.length ? 'outage' : 'degraded'
}

/** What config.yaml's `site` section produces with no branding set. */
export const DEFAULT_SITE: Site = {
  title: 'upcheck',
  description: 'Live status and uptime of monitored services.',
  logoUrl: null,
}

/** The `branded` scenario: a deployment with its own title, description and logo. */
export const BRANDED_SITE: Site = {
  title: 'Example Status',
  description: 'Uptime of Example Corp public services.',
  logoUrl: '/favicon.svg',
}

export function buildStatus(scenario: Scenario, now: number): StatusSnapshot {
  const anchor = anchorOf(now, scenario)
  const profiles = scenario === 'empty' ? [] : PROFILES

  const endpoints = profiles.map((profile): EndpointSummary => {
    const intervals = incidentIntervals(profile.id, anchor)
    const ongoing = intervals.find((i) => i.end === anchor && profile.status === 'down')
    const lastEnded = intervals.filter((i) => i.end < anchor).sort((a, b) => b.end - a.end)[0]
    const since =
      profile.sinceAgoMs !== undefined
        ? anchor - profile.sinceAgoMs
        : (ongoing?.start ?? lastEnded?.end ?? anchor - profile.monitoredForMs)
    const uptime24h = uptimeOver(profile, { start: anchor - DAY, end: anchor }, anchor)

    return {
      id: profile.id,
      name: profile.name,
      group: profile.group,
      status: profile.status,
      since: iso(since),
      lastCheckedAt: iso(anchor),
      latencyMs: profile.status === 'unknown' ? 0 : latencyAt(profile, Math.floor(anchor / MINUTE)),
      uptime24h: round4(uptime24h ?? 0),
    }
  })

  return {
    generatedAt: iso(anchor + 2 * SECOND),
    overall: overallOf(endpoints),
    site: scenario === 'branded' ? BRANDED_SITE : DEFAULT_SITE,
    endpoints,
  }
}

// --- /api/daily ------------------------------------------------------------------------------

export function buildDaily(scenario: Scenario, now: number, days: number): DailyResponse {
  const anchor = anchorOf(now, scenario)
  const today = Math.floor(anchor / DAY) * DAY // UTC midnight
  const profiles = scenario === 'empty' ? [] : PROFILES

  return {
    endpoints: profiles.map((profile) => ({
      id: profile.id,
      days: Array.from({ length: days }, (_, i) => {
        const start = today - (days - 1 - i) * DAY
        const window = { start, end: Math.min(start + DAY, anchor) }
        let uptime = uptimeOver(profile, window, anchor)
        // A few single failed checks: they lower the day a little but never open an incident.
        if (uptime === 1 && noise(`${profile.id}:day`, start / DAY) < 0.06) {
          const checks = Math.max(1, (window.end - window.start) / MINUTE)
          uptime = 1 - (1 + Math.floor(noise(`${profile.id}:k`, start / DAY) * 3)) / checks
        }
        return { date: iso(start).slice(0, 10), uptime: uptime === null ? null : round4(uptime) }
      }),
    })),
  }
}

// --- /api/history ----------------------------------------------------------------------------

const HISTORY_SHAPE: Record<
  HistoryRange,
  { span: number; step: number; resolution: HistoryResolution }
> = {
  // 1440 raw checks downsampled to 5-minute points.
  '24h': { span: DAY, step: 5 * MINUTE, resolution: 'raw' },
  '7d': { span: 7 * DAY, step: HOUR, resolution: 'hour' },
  // 720 hourly rollups downsampled to 3-hour points.
  '30d': { span: 30 * DAY, step: 3 * HOUR, resolution: 'hour' },
  // 365 daily rollups downsampled to 2-day points.
  '1y': { span: 365 * DAY, step: 2 * DAY, resolution: 'day' },
}

export function buildHistory(
  scenario: Scenario,
  now: number,
  endpointId: string,
  range: HistoryRange,
): HistoryResponse {
  const anchor = anchorOf(now, scenario)
  const profile = PROFILES.find((p) => p.id === endpointId)
  const { span, step, resolution } = HISTORY_SHAPE[range]
  const first = Math.ceil((anchor - span) / step) * step
  const points: HistoryResponse['points'] = []

  if (profile) {
    for (let t = first; t < anchor; t += step) {
      const uptime = uptimeOver(profile, { start: t, end: Math.min(t + step, anchor) }, anchor)
      if (uptime === null) continue // no rows for this bucket
      points.push({
        t: iso(t),
        uptime: round4(uptime),
        latencyMs: uptime === 0 ? null : latencyAt(profile, Math.floor(t / step)),
      })
    }
  }

  return { endpointId, range, resolution, points }
}

// --- /api/incidents --------------------------------------------------------------------------

export function buildIncidents(
  scenario: Scenario,
  now: number,
  { limit, ep }: { limit: number; ep?: string | undefined },
): IncidentsResponse {
  if (scenario === 'empty') return { incidents: [] }
  const anchor = anchorOf(now, scenario)
  const incidents = INCIDENTS.filter((i) => ep === undefined || i.endpointId === ep)
    .map((i) => {
      const startedAt = anchor - i.startAgoMs
      return {
        endpointId: i.endpointId,
        startedAt: iso(startedAt),
        endedAt: i.durationMs === null ? null : iso(startedAt + i.durationMs),
        durationSec: i.durationMs === null ? null : i.durationMs / SECOND,
        reason: i.reason,
      }
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit)
  return { incidents }
}
