import type { Incident } from '@upcheck/contract'
import { ArrowDownIcon, ArrowUpIcon, PlayIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { RelativeTime } from '@/components/common/relative-time'
import { buildEvents, type TimelineEvent } from '@/features/endpoint/history-stats'
import { formatAbsolute, formatDuration, formatUtcDay } from '@/lib/format'
import { useNow } from '@/lib/time'
import { cn } from '@/lib/utils'

interface EventsTimelineProps {
  incidents: readonly Incident[]
  /** YYYY-MM-DD of the first day with checks, when that's inside the 90-day window. */
  startedDay?: string | undefined
}

/** Outages and recoveries, newest first. Each event has an icon and a title, not only a colour. */
export function EventsTimeline({ incidents, startedDay }: EventsTimelineProps) {
  const events = buildEvents(incidents, startedDay)
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">No outages recorded.</p>
  }
  return (
    <ol>
      {events.map((event) => (
        <EventItem key={`${event.kind}-${'at' in event ? event.at : event.day}`} event={event} />
      ))}
    </ol>
  )
}

function EventItem({ event }: { event: TimelineEvent }) {
  switch (event.kind) {
    case 'down':
      return (
        <Item icon={ArrowDownIcon} tone="text-down-ink border-down/40 bg-down/10">
          <p className="font-medium">
            {event.ongoing ? (
              <>
                <span className="text-down-ink">Down now</span> <OngoingFor since={event.at} />
              </>
            ) : (
              'Went down'
            )}
          </p>
          <p className="text-muted-foreground">{event.reason}</p>
          <When at={event.at} />
        </Item>
      )
    case 'recovered':
      return (
        <Item icon={ArrowUpIcon} tone="text-up-ink border-up/30 bg-up/10">
          <p className="font-medium">
            {event.durationSec === null
              ? 'Recovered'
              : `Recovered after ${formatDuration(event.durationSec)}`}
          </p>
          <When at={event.at} />
        </Item>
      )
    case 'started':
      return (
        <Item icon={PlayIcon} tone="bg-muted text-muted-foreground">
          <p className="font-medium">Monitoring started</p>
          <p className="text-xs text-muted-foreground">
            <time dateTime={event.day}>{formatUtcDay(event.day)}</time>
          </p>
        </Item>
      )
  }
}

function Item({
  icon: Icon,
  tone,
  children,
}: {
  icon: LucideIcon
  tone: string
  children: ReactNode
}) {
  // The icon column stretches to the item's full height, spacing included, so each connector
  // runs from this circle's bottom edge to the next circle's top edge without a break.
  return (
    <li className="group/event flex gap-3 text-sm">
      <div aria-hidden="true" className="flex shrink-0 flex-col items-center">
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full border',
            tone,
          )}
        >
          <Icon className="size-3.5" />
        </span>
        <span className="w-px flex-1 bg-border group-last/event:hidden" />
      </div>
      <div className="min-w-0 space-y-0.5 pt-1 pb-5 group-last/event:pb-0">{children}</div>
    </li>
  )
}

function When({ at }: { at: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      <RelativeTime date={at} />
      <span aria-hidden="true"> · {formatAbsolute(at)}</span>
    </p>
  )
}

function OngoingFor({ since }: { since: string }) {
  const now = useNow()
  return (
    <span className="font-normal text-muted-foreground">
      for {formatDuration(Math.max(0, (now - Date.parse(since)) / 1000))}
    </span>
  )
}
