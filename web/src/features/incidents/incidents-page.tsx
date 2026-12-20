import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Incident } from '@upcheck/contract'
import { CircleCheckIcon, ShieldCheckIcon } from 'lucide-react'

import { INCIDENTS_PAGE_LIMIT, incidentsQuery, statusQuery } from '@/api/queries'
import { RelativeTime } from '@/components/common/relative-time'
import { SectionState } from '@/components/common/section-state'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { formatAbsolute, formatDuration } from '@/lib/format'
import { STATUS_META } from '@/lib/status'
import { useNow } from '@/lib/time'

export function IncidentsPage() {
  const incidents = useQuery(incidentsQuery({ limit: INCIDENTS_PAGE_LIMIT }))
  const names = useQuery({
    ...statusQuery(),
    select: (data) => new Map(data.endpoints.map((e) => [e.id, e.name])),
  })

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold tracking-tight">Incidents</h1>
      <SectionState
        query={incidents}
        errorTitle="Can't load incidents"
        pending={<IncidentsSkeleton />}
        isEmpty={(data) => data.incidents.length === 0}
        empty={<NoIncidents />}
      >
        {(data) => <IncidentSections incidents={data.incidents} names={names.data} />}
      </SectionState>
    </div>
  )
}

function IncidentSections({
  incidents,
  names,
}: {
  incidents: readonly Incident[]
  names: ReadonlyMap<string, string> | undefined
}) {
  // The API returns newest first; keep that order within each section.
  const ongoing = incidents.filter((i) => i.endedAt === null)
  const resolved = incidents.filter((i) => i.endedAt !== null)

  return (
    <>
      <section aria-labelledby="ongoing-heading" className="space-y-3">
        <h2 id="ongoing-heading" className="text-lg font-semibold tracking-tight">
          Ongoing
        </h2>
        {ongoing.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleCheckIcon aria-hidden="true" className="size-4 text-up-ink" />
            No ongoing incidents.
          </p>
        ) : (
          <IncidentList incidents={ongoing} names={names} />
        )}
      </section>
      <section aria-labelledby="resolved-heading" className="space-y-3">
        <h2 id="resolved-heading" className="text-lg font-semibold tracking-tight">
          Resolved
        </h2>
        {resolved.length === 0 ? (
          <p className="text-sm text-muted-foreground">No resolved incidents yet.</p>
        ) : (
          <IncidentList incidents={resolved} names={names} />
        )}
      </section>
      {incidents.length >= INCIDENTS_PAGE_LIMIT ? (
        <p className="text-sm text-muted-foreground">
          Showing the {INCIDENTS_PAGE_LIMIT} most recent incidents.
        </p>
      ) : null}
    </>
  )
}

function IncidentList({
  incidents,
  names,
}: {
  incidents: readonly Incident[]
  names: ReadonlyMap<string, string> | undefined
}) {
  return (
    <Card className="gap-0 py-0">
      <ul className="divide-y">
        {incidents.map((incident) => (
          <IncidentRow
            key={`${incident.endpointId}-${incident.startedAt}`}
            incident={incident}
            name={names?.get(incident.endpointId)}
          />
        ))}
      </ul>
    </Card>
  )
}

function IncidentRow({ incident, name }: { incident: Incident; name: string | undefined }) {
  const ongoing = incident.endedAt === null
  const Icon = STATUS_META.down.icon
  return (
    <li className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <EndpointName id={incident.endpointId} name={name} />
          {ongoing ? (
            <Badge variant="outline" className={STATUS_META.down.pill}>
              <Icon aria-hidden="true" />
              Ongoing
            </Badge>
          ) : null}
        </div>
        <p className="break-words text-muted-foreground">{incident.reason}</p>
      </div>
      <div className="shrink-0 space-y-0.5 text-muted-foreground sm:text-right">
        <p className="font-medium text-foreground">
          {ongoing ? (
            <OngoingDuration since={incident.startedAt} />
          ) : (
            `Lasted ${formatDuration(resolvedDuration(incident))}`
          )}
        </p>
        <p className="text-xs">
          Started <RelativeTime date={incident.startedAt} />
          <span aria-hidden="true"> · {formatAbsolute(incident.startedAt)}</span>
        </p>
      </div>
    </li>
  )
}

function EndpointName({ id, name }: { id: string; name: string | undefined }) {
  // Not in status.json any more (renamed or removed): show the raw id, without a dead link.
  if (name === undefined) return <span className="font-mono font-medium">{id}</span>
  return (
    <Link
      to="/endpoints/$id"
      params={{ id }}
      className="rounded-sm font-medium underline-offset-4 hover:underline"
    >
      {name}
    </Link>
  )
}

function resolvedDuration({ durationSec, startedAt, endedAt }: Incident): number | null {
  if (durationSec !== null) return durationSec
  return endedAt === null ? null : (Date.parse(endedAt) - Date.parse(startedAt)) / 1000
}

function OngoingDuration({ since }: { since: string }) {
  const now = useNow()
  return <>Down for {formatDuration(Math.max(0, (now - Date.parse(since)) / 1000))}</>
}

function NoIncidents() {
  return (
    <Empty className="border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldCheckIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>No incidents yet</EmptyTitle>
        <EmptyDescription>Every check has passed since monitoring started.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function IncidentsSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-6 w-24" />
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-6 w-24" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  )
}
