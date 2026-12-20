import type { StatusSnapshot } from '@upcheck/contract'

import { RelativeTime } from '@/components/common/relative-time'
import { OVERALL_META } from '@/lib/status'
import { cn } from '@/lib/utils'

export function OverallBanner({ status }: { status: StatusSnapshot }) {
  const meta = OVERALL_META[status.overall]
  const Icon = meta.icon
  const down = status.endpoints.filter((e) => e.status === 'down').length

  return (
    <section
      aria-labelledby="overall-heading"
      className={cn('flex items-center gap-3 rounded-xl bg-card p-4 ring-1 sm:p-5', meta.ring)}
    >
      <Icon aria-hidden="true" className={cn('size-7 shrink-0 sm:size-8', meta.text)} />
      <div className="min-w-0">
        <h2 id="overall-heading" className="text-base font-semibold tracking-tight sm:text-lg">
          {meta.headline}
        </h2>
        <p className="text-sm text-muted-foreground">
          {status.endpoints.length === 0
            ? 'No endpoints are monitored yet.'
            : down > 0
              ? `${down} of ${status.endpoints.length} endpoints down · `
              : `${status.endpoints.length} endpoints monitored · `}
          {status.endpoints.length > 0 ? (
            <>
              updated <RelativeTime date={status.generatedAt} />
            </>
          ) : null}
        </p>
      </div>
    </section>
  )
}
