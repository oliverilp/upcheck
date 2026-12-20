import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { DailyUptime, EndpointSummary } from '@upcheck/contract'
import { RadarIcon, SearchXIcon } from 'lucide-react'
import { useMemo, useState } from 'react'

import { DAILY_DAYS, dailyQuery, statusQuery } from '@/api/queries'
import { ErrorPanel, SectionState } from '@/components/common/section-state'
import { OverallBanner } from '@/components/status/overall-banner'
import { buttonVariants } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { buildGroups } from '@/features/overview/endpoint-filters'
import { EndpointCard } from '@/features/overview/endpoint-card'
import { GroupSection } from '@/features/overview/group-section'
import { Toolbar } from '@/features/overview/toolbar'
import { UptimeBars } from '@/features/overview/uptime-bars'
import type { OverviewSearch } from '@/lib/search'
import { readStringList, writeStringList } from '@/lib/storage'

const route = getRouteApi('/')

export const COLLAPSED_GROUPS_KEY = 'upcheck-collapsed-groups'

export function OverviewPage() {
  const search = route.useSearch()
  const status = useQuery(statusQuery())

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Service status</h1>
      <SectionState
        query={status}
        errorTitle="Can't load monitoring data"
        pending={<OverviewSkeleton />}
      >
        {(data) => (
          <>
            <OverallBanner status={data} />
            {data.endpoints.length === 0 ? (
              <NoEndpoints />
            ) : (
              <Endpoints endpoints={data.endpoints} search={search} />
            )}
          </>
        )}
      </SectionState>
    </div>
  )
}

function Endpoints({
  endpoints,
  search,
}: {
  endpoints: readonly EndpointSummary[]
  search: OverviewSearch
}) {
  const groups = useMemo(() => buildGroups(endpoints, search), [endpoints, search])
  const daily = useQuery({
    ...dailyQuery(DAILY_DAYS),
    select: (data) => new Map(data.endpoints.map((e) => [e.id, e.days])),
  })
  const [collapsed, setCollapsed] = useState(() => new Set(readStringList(COLLAPSED_GROUPS_KEY)))

  function setOpen(name: string, open: boolean) {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (open) next.delete(name)
      else next.add(name)
      writeStringList(COLLAPSED_GROUPS_KEY, [...next])
      return next
    })
  }

  return (
    <>
      <Toolbar search={search} />
      {daily.error && !daily.data ? (
        <ErrorPanel
          tone="neutral"
          title="90-day history is unavailable right now"
          retrying={daily.isFetching}
          onRetry={() => void daily.refetch()}
        />
      ) : null}
      {groups.length === 0 ? (
        <NothingMatches />
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <GroupSection
              key={group.name}
              group={group}
              open={!collapsed.has(group.name)}
              onOpenChange={(open) => {
                setOpen(group.name, open)
              }}
            >
              <ul className="grid gap-3 md:grid-cols-2">
                {group.endpoints.map((endpoint) => (
                  <li key={endpoint.id}>
                    <EndpointCard endpoint={endpoint}>
                      <CardBars
                        name={endpoint.name}
                        days={daily.data?.get(endpoint.id)}
                        pending={daily.isPending}
                      />
                    </EndpointCard>
                  </li>
                ))}
              </ul>
            </GroupSection>
          ))}
        </div>
      )}
    </>
  )
}

function CardBars({
  name,
  days,
  pending,
}: {
  name: string
  days: DailyUptime[] | undefined
  pending: boolean
}) {
  if (days) return <UptimeBars name={name} days={days} className="mt-1" />
  if (pending) return <Skeleton className="mt-1 h-7 w-full" />
  return null
}

function NoEndpoints() {
  return (
    <Empty className="border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <RadarIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>No endpoints yet</EmptyTitle>
        <EmptyDescription>
          Nothing is being monitored. Endpoints appear here after the checker's first run.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function NothingMatches() {
  return (
    <Empty className="border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nothing matches your filters</EmptyTitle>
        <EmptyDescription>Try another search, or show every endpoint.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link to="/" search={{}} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Clear filters
        </Link>
      </EmptyContent>
    </Empty>
  )
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <span className="sr-only">Loading statuses…</span>
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-8 w-full max-w-md" />
      <div className="grid gap-3 md:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
    </div>
  )
}
