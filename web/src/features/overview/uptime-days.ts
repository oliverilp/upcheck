import type { DailyUptime } from '@upcheck/contract'

import { formatUptime, formatUtcDay } from '@/lib/format'
import { periodUptime } from '@/lib/uptime'

export function dayLabel(day: DailyUptime): string {
  const uptime = day.uptime === null ? 'no data' : `${formatUptime(day.uptime)} uptime`
  return `${formatUtcDay(day.date)}: ${uptime}`
}

/** "90-day uptime 99.95%; 2 days below 100%: …" for screen readers. */
export function summarizeDays(days: readonly DailyUptime[], now: number): string {
  const withData = days.filter((d): d is DailyUptime & { uptime: number } => d.uptime !== null)
  if (withData.length === 0) return `No uptime data for the last ${days.length} days.`
  const average = periodUptime(days, days.length, now)
  const below = withData.filter((d) => d.uptime < 1).reverse() // newest first
  const parts = [`${days.length}-day uptime ${formatUptime(average)}`]
  if (below.length === 0) {
    parts.push('every day with data at 100%')
  } else {
    const listed = below
      .slice(0, 5)
      .map((d) => `${formatUtcDay(d.date)} ${formatUptime(d.uptime)}`)
      .join(', ')
    const more = below.length > 5 ? `, and ${below.length - 5} more` : ''
    parts.push(
      `${below.length} ${below.length === 1 ? 'day' : 'days'} below 100%: ${listed}${more}`,
    )
  }
  const missing = days.length - withData.length
  if (missing > 0) parts.push(`${missing} ${missing === 1 ? 'day' : 'days'} without data`)
  return `${parts.join('; ')}.`
}
