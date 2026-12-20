import type { DailyUptime, EndpointSummary } from '@upcheck/contract'

import { formatUptime } from '@/lib/format'
import { useNow } from '@/lib/time'
import { periodUptime } from '@/lib/uptime'

interface UptimePeriodsProps {
  endpoint?: EndpointSummary | undefined
  /** 90 daily values, oldest first, or undefined while loading or unavailable. */
  days?: readonly DailyUptime[] | undefined
}

/** 24h from status.json; 7, 30 and 90 days from the cached daily data (no extra requests). */
export function UptimePeriods({ endpoint, days }: UptimePeriodsProps) {
  const now = useNow()
  const periods = [
    {
      label: 'Last 24 hours',
      value:
        endpoint && endpoint.status !== 'unknown' ? formatUptime(endpoint.uptime24h) : 'No data',
    },
    { label: 'Last 7 days', value: days ? formatUptime(periodUptime(days, 7, now)) : '—' },
    { label: 'Last 30 days', value: days ? formatUptime(periodUptime(days, 30, now)) : '—' },
    { label: 'Last 90 days', value: days ? formatUptime(periodUptime(days, 90, now)) : '—' },
  ]
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {periods.map((period) => (
        <div key={period.label} className="border-l-2 pl-3">
          <dt className="text-xs text-muted-foreground">{period.label}</dt>
          <dd className="text-base font-semibold tabular-nums">{period.value}</dd>
        </div>
      ))}
    </dl>
  )
}
