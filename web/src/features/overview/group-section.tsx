import { CheckIcon, ChevronRightIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import type { EndpointGroup, GroupSummary } from '@/features/overview/endpoint-filters'
import { STATUS_META } from '@/lib/status'

interface GroupSectionProps {
  group: EndpointGroup
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}

/** A disclosure: the heading's button shows or hides the group's cards. */
export function GroupSection({ group, open, onOpenChange, children }: GroupSectionProps) {
  const headingId = useId()
  const panelId = useId()
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-base font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            onOpenChange(!open)
          }}
          className="group/trigger -mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded/trigger:rotate-90 motion-reduce:transition-none"
          />
          <span className="truncate">{group.name}</span>
          <GroupSummaryBadges summary={group.summary} />
        </button>
      </h2>
      <div id={panelId} hidden={!open} className="pt-2">
        {open ? children : null}
      </div>
    </section>
  )
}

/** Each item starts with a hidden comma, so the button's name reads "Home, All up, 1 unstable". */
export function GroupSummaryBadges({ summary }: { summary: GroupSummary }) {
  const healthy = summary.down === 0 && summary.unknown === 0
  const sep = <span className="sr-only">, </span>
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs font-medium">
      {healthy ? (
        <span className="flex items-center gap-1 text-up-ink">
          {sep}
          <CheckIcon aria-hidden="true" className="size-3.5" />
          All up
        </span>
      ) : null}
      {summary.down > 0 ? (
        <Badge variant="outline" className={STATUS_META.down.pill}>
          {sep}
          {summary.down} down
        </Badge>
      ) : null}
      {summary.unknown > 0 ? (
        <Badge variant="outline" className={STATUS_META.unknown.pill}>
          {sep}
          {summary.unknown} unknown
        </Badge>
      ) : null}
      {summary.unstable > 0 ? (
        <Badge variant="outline" className="border-warn/40 bg-warn/10 text-warn-ink">
          {sep}
          {summary.unstable} unstable
        </Badge>
      ) : null}
    </span>
  )
}
