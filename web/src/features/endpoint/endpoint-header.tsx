import { Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'

import type { EndpointSummary } from '@upcheck/contract'
import { StatusPill } from '@/components/status/status-pill'

export function EndpointHeader({ id, endpoint }: { id: string; endpoint?: EndpointSummary }) {
  return (
    <header className="space-y-3">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        Back to overview
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{endpoint?.name ?? id}</h1>
        {endpoint ? <StatusPill status={endpoint.status} /> : null}
      </div>
      {endpoint?.group ? <p className="text-sm text-muted-foreground">{endpoint.group}</p> : null}
    </header>
  )
}
