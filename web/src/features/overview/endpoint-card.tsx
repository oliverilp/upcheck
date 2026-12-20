import { Link } from '@tanstack/react-router'
import type { EndpointSummary } from '@upcheck/contract'
import type { ReactNode } from 'react'

import { StatusPill } from '@/components/status/status-pill'
import { Card } from '@/components/ui/card'
import { formatLatency, formatUptime } from '@/lib/format'

export function EndpointCard({
  endpoint,
  children,
}: {
  endpoint: EndpointSummary
  children?: ReactNode
}) {
  const known = endpoint.status !== 'unknown'
  return (
    <Card
      size="sm"
      className="relative gap-2 px-(--card-spacing) transition-shadow focus-within:ring-2 focus-within:ring-ring hover:ring-foreground/25"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium">
          {/* Stretched link: the whole card is the click target. */}
          <Link
            to="/endpoints/$id"
            params={{ id: endpoint.id }}
            className="outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {endpoint.name}
          </Link>
        </h3>
        <StatusPill status={endpoint.status} />
      </div>
      <p className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <span className="font-medium text-foreground tabular-nums">
            {known ? formatUptime(endpoint.uptime24h) : 'No data'}
          </span>{' '}
          uptime · 24h
        </span>
        <span className="tabular-nums">
          <span className="sr-only">Latency </span>
          {known ? (
            formatLatency(endpoint.latencyMs)
          ) : (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">no data</span>
            </>
          )}
        </span>
      </p>
      {children}
    </Card>
  )
}
