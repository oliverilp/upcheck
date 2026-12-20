import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { Suspense, type ReactNode } from 'react'

import {
  dailyQuery,
  ENDPOINT_INCIDENT_LIMIT,
  historyQuery,
  incidentsQuery,
  statusQuery,
} from '@/api/queries'
import type { DailyResponse, HistoryRange, HistoryResponse } from '@upcheck/contract'
import { ErrorPanel } from '@/components/common/section-state'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { LatencyChart, UptimeChart } from '@/features/endpoint/charts'
import { EndpointHeader } from '@/features/endpoint/endpoint-header'
import { EventsTimeline } from '@/features/endpoint/events-timeline'
import {
  latencyStats,
  monitoringStartDay,
  RANGE_LABEL,
  rangeUptime,
} from '@/features/endpoint/history-stats'
import { HistoryTable } from '@/features/endpoint/history-table'
import { RangeTabs } from '@/features/endpoint/range-tabs'
import { StatTiles } from '@/features/endpoint/stat-tiles'
import { UptimePeriods } from '@/features/endpoint/uptime-periods'
import { formatLatency, formatUptime } from '@/lib/format'
import { cn } from '@/lib/utils'

const route = getRouteApi('/endpoints/$id')

export function EndpointPage() {
  const { id } = route.useParams()
  const { range } = route.useSearch()

  const status = useQuery(statusQuery())
  const endpoint = status.data?.endpoints.find((e) => e.id === id)
  const history = useQuery(historyQuery(id, range))
  const incidents = useQuery(incidentsQuery({ limit: ENDPOINT_INCIDENT_LIMIT, ep: id }))
  const daily = useQuery({
    ...dailyQuery(),
    select: (data: DailyResponse) => data.endpoints.find((e) => e.id === id)?.days,
  })

  return (
    <div className="space-y-8">
      <EndpointHeader id={id} endpoint={endpoint} />
      <StatTiles endpoint={endpoint} range={range} history={history} />

      <section aria-labelledby="history-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="history-heading" className="text-lg font-semibold tracking-tight">
            History
          </h2>
          <RangeTabs id={id} />
        </div>
        {history.data ? (
          <HistoryCharts
            history={history.data}
            range={range}
            updating={history.isPlaceholderData}
          />
        ) : history.error ? (
          <ErrorPanel
            tone="neutral"
            title="Charts are unavailable right now"
            error={history.error}
            retrying={history.isFetching}
            onRetry={() => void history.refetch()}
          />
        ) : (
          <ChartsSkeleton />
        )}
      </section>

      <section aria-labelledby="uptime-heading" className="space-y-4">
        <h2 id="uptime-heading" className="text-lg font-semibold tracking-tight">
          Uptime
        </h2>
        <UptimePeriods endpoint={endpoint} days={daily.data} />
        {daily.error && !daily.data ? (
          <p className="text-sm text-muted-foreground">
            Daily uptime is unavailable right now, so only the last 24 hours are shown.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="events-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="events-heading" className="text-lg font-semibold tracking-tight">
            Events
          </h2>
          <Link
            to="/incidents"
            className="rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            All incidents
          </Link>
        </div>
        {incidents.data ? (
          <EventsTimeline
            incidents={incidents.data.incidents}
            startedDay={daily.data ? monitoringStartDay(daily.data) : undefined}
          />
        ) : incidents.error ? (
          <ErrorPanel
            tone="neutral"
            title="Events are unavailable right now"
            error={incidents.error}
            retrying={incidents.isFetching}
            onRetry={() => void incidents.refetch()}
          />
        ) : (
          <Skeleton className="h-32 w-full" />
        )}
      </section>
    </div>
  )
}

function HistoryCharts({
  history,
  range,
  updating,
}: {
  history: HistoryResponse
  range: HistoryRange
  /** Showing the previous range while the selected one loads. */
  updating: boolean
}) {
  const { points } = history
  const stats = latencyStats(points)
  const uptime = rangeUptime(points)
  const period = RANGE_LABEL[range]

  if (points.length === 0) {
    return <p className="text-sm text-muted-foreground">No checks recorded for the {period} yet.</p>
  }

  return (
    <div
      aria-busy={updating}
      className={cn('space-y-4 transition-opacity', updating && 'opacity-60')}
    >
      <ChartCard
        title="Response time"
        summary={
          stats
            ? `Average ${formatLatency(stats.avg)} over the ${period}, from ${formatLatency(stats.min)} to ${formatLatency(stats.max)}.`
            : `No successful checks in the ${period}.`
        }
      >
        <LatencyChart points={points} range={range} />
      </ChartCard>
      <ChartCard title="Uptime" summary={`${formatUptime(uptime)} uptime over the ${period}.`}>
        <UptimeChart points={points} range={range} />
      </ChartCard>
      <HistoryTable points={points} range={range} />
    </div>
  )
}

function ChartCard({
  title,
  summary,
  children,
}: {
  title: string
  summary: string
  children: ReactNode
}) {
  return (
    <Card className="px-(--card-spacing)">
      <div className="space-y-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{summary}</p>
      </div>
      <Suspense fallback={<Skeleton className="h-48 w-full sm:h-56" />}>{children}</Suspense>
    </Card>
  )
}

function ChartsSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <Skeleton className="h-72 w-full rounded-xl" />
      <Skeleton className="h-56 w-full rounded-xl" />
    </div>
  )
}
