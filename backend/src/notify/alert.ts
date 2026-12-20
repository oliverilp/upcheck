import type { Endpoint } from '../config/app-config.ts'
import type { Transition } from '../domain/monitor.ts'
import { incidentDurationMs, opensIncident } from '../domain/monitor.ts'
import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS, toRfc3339 } from '../domain/time.ts'

/** One status change of one endpoint. */
export interface Alert {
  readonly endpoint: Endpoint
  readonly transition: Transition
  /** Links to the endpoint on the status page; '' when site.url isn't set. */
  readonly pageUrl: string
}

/** The alert as plain text. It never includes the endpoint's URL. */
export function alertText({ endpoint, transition, pageUrl }: Alert): string {
  const lines = opensIncident(transition)
    ? [
        `🔴 ${endpoint.name} is down`,
        `Reason: ${transition.reason}`,
        `Since: ${formatUtc(transition.at, 'seconds')}`,
      ]
    : [
        `🟢 ${endpoint.name} is back up`,
        `Down for ${humanDuration(incidentDurationMs(transition))} (since ${formatUtc(transition.incidentStart, 'minutes')})`,
      ]
  if (pageUrl !== '') {
    lines.push(pageUrl)
  }
  return lines.join('\n')
}

/** "2026-12-20 09:30:00 UTC", or "2026-12-20 09:30 UTC" to the minute. */
function formatUtc(date: Date, precision: 'seconds' | 'minutes'): string {
  const text = toRfc3339(date).replace('T', ' ').replace('Z', '')
  return `${precision === 'minutes' ? text.slice(0, 16) : text} UTC`
}

/** "45s", "12m", "1h 5m" or "2d 3h". */
export function humanDuration(ms: number): string {
  const total = Math.round(ms / SECOND_MS) * SECOND_MS
  const days = Math.floor(total / DAY_MS)
  const hours = Math.floor(total / HOUR_MS)
  const minutes = Math.floor(total / MINUTE_MS)
  if (total < MINUTE_MS) {
    return `${total / SECOND_MS}s`
  }
  if (total < HOUR_MS) {
    return `${minutes}m`
  }
  if (total < DAY_MS) {
    return withRest(`${hours}h`, minutes % 60, 'm')
  }
  return withRest(`${days}d`, hours % 24, 'h')
}

function withRest(main: string, rest: number, unit: string): string {
  return rest === 0 ? main : `${main} ${rest}${unit}`
}
