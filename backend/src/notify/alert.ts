import type { Endpoint } from '../config/index.ts'
import { incidentDuration, opensIncident, type Transition } from '../domain/index.ts'
import { toRfc3339, type EpochSeconds } from '../shared/index.ts'

/** One status change of one endpoint. */
export type Alert = {
  endpoint: Endpoint
  transition: Transition
  /** The endpoint on the status page; '' when site.url isn't set. */
  pageUrl: string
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
        `Down for ${humanDuration(incidentDuration(transition))} (since ${formatUtc(transition.incidentStart, 'minutes')})`,
      ]
  if (pageUrl !== '') lines.push(pageUrl)
  return lines.join('\n')
}

/** Seconds as "45s", "12m", "1h 5m" or "2d 3h". */
export function humanDuration(seconds: number): string {
  const s = Math.round(seconds)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86_400) {
    const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60]
    return m === 0 ? `${h}h` : `${h}h ${m}m`
  }
  const [d, h] = [Math.floor(s / 86_400), Math.floor(s / 3600) % 24]
  return h === 0 ? `${d}d` : `${d}d ${h}h`
}

/** "2026-12-20 09:30:00 UTC" or "2026-12-20 09:30 UTC". */
function formatUtc(seconds: EpochSeconds, precision: 'seconds' | 'minutes'): string {
  const iso = toRfc3339(seconds) // 2026-12-20T09:30:00Z
  return `${iso.slice(0, 10)} ${iso.slice(11, precision === 'seconds' ? 19 : 16)} UTC`
}
