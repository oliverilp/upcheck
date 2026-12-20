import type { DailyUptime, HistoryPoint, HistoryRange, Incident } from '@upcheck/contract'

import { parseUtcDay } from '@/lib/format'

export const RANGE_LABEL: Record<HistoryRange, string> = {
  '24h': 'last 24 hours',
  '7d': 'last 7 days',
  '30d': 'last 30 days',
  '1y': 'last year',
}

export interface LatencyStats {
  avg: number
  min: number
  max: number
}

/** Average, minimum and maximum latency over the points that have one. */
export function latencyStats(points: readonly HistoryPoint[]): LatencyStats | null {
  const values = points.map((p) => p.latencyMs).filter((v): v is number => v !== null)
  if (values.length === 0) return null
  const sum = values.reduce((total, v) => total + v, 0)
  return { avg: sum / values.length, min: Math.min(...values), max: Math.max(...values) }
}

/** Mean uptime across equally sized buckets. */
export function rangeUptime(points: readonly HistoryPoint[]): number | null {
  if (points.length === 0) return null
  return points.reduce((total, p) => total + p.uptime, 0) / points.length
}

/** First day with data, when it isn't the first day of the window (monitoring began then). */
export function monitoringStartDay(days: readonly DailyUptime[]): string | undefined {
  const first = days.findIndex((d) => d.uptime !== null)
  return first > 0 ? days[first]?.date : undefined
}

export type TimelineEvent =
  | { kind: 'down'; at: string; reason: string; ongoing: boolean }
  | { kind: 'recovered'; at: string; durationSec: number | null }
  | { kind: 'started'; day: string }

const eventTime = (event: TimelineEvent) =>
  event.kind === 'started' ? parseUtcDay(event.day).getTime() : Date.parse(event.at)

/** Incidents (plus when monitoring started) as a newest-first list of events. */
export function buildEvents(incidents: readonly Incident[], startedDay?: string): TimelineEvent[] {
  const events: TimelineEvent[] = []
  for (const incident of incidents) {
    if (incident.endedAt !== null) {
      events.push({ kind: 'recovered', at: incident.endedAt, durationSec: incident.durationSec })
    }
    events.push({
      kind: 'down',
      at: incident.startedAt,
      reason: incident.reason,
      ongoing: incident.endedAt === null,
    })
  }
  if (startedDay) events.push({ kind: 'started', day: startedDay })
  // Stable sort: at equal times a recovery stays above the outage it ends.
  return events.sort((a, b) => eventTime(b) - eventTime(a))
}
