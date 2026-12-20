import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import type { EndpointSummary, HistoryRange, HistoryResponse } from '@upcheck/contract'
import { RelativeTime } from '@/components/common/relative-time'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { latencyStats, RANGE_LABEL } from '@/features/endpoint/history-stats'
import { formatLatency } from '@/lib/format'
import { STATUS_META } from '@/lib/status'

function Tile({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <Card size="sm" className="gap-1 px-(--card-spacing)">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tracking-tight">{children}</dd>
      {sub ? <dd className="text-xs text-muted-foreground">{sub}</dd> : null}
    </Card>
  )
}

interface StatTilesProps {
  endpoint?: EndpointSummary | undefined
  range: HistoryRange
  history: Pick<UseQueryResult<HistoryResponse>, 'data' | 'error' | 'isPending'>
}

/** Status and last check come from status.json; the latency tiles follow the selected range. */
export function StatTiles({ endpoint, range, history }: StatTilesProps) {
  const stats = history.data ? latencyStats(history.data.points) : null
  const rangeLabel = RANGE_LABEL[range]

  const latencyValue = (render: (s: NonNullable<typeof stats>) => string) => {
    if (history.data) return stats ? render(stats) : 'No data'
    if (history.isPending) return <Skeleton className="h-7 w-20" />
    return '—'
  }
  const latencySub = history.error && !history.data ? 'History unavailable' : rangeLabel

  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Tile
        label="Status"
        sub={
          endpoint ? (
            <>
              since <RelativeTime date={endpoint.since} />
            </>
          ) : undefined
        }
      >
        {endpoint ? (
          <span className={STATUS_META[endpoint.status].text}>
            {STATUS_META[endpoint.status].label}
          </span>
        ) : (
          '—'
        )}
      </Tile>
      <Tile label="Last check">
        {endpoint ? <RelativeTime date={endpoint.lastCheckedAt} className="no-underline" /> : '—'}
      </Tile>
      <Tile label="Average latency" sub={latencySub}>
        {latencyValue((s) => formatLatency(s.avg))}
      </Tile>
      <Tile label="Latency range" sub={latencySub}>
        {latencyValue((s) =>
          s.max < 1000
            ? `${Math.round(s.min)}–${Math.round(s.max)} ms`
            : `${formatLatency(s.min)}–${formatLatency(s.max)}`,
        )}
      </Tile>
    </dl>
  )
}
