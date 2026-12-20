import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { ClockAlertIcon } from 'lucide-react'

import { statusQuery } from '@/api/queries'
import { RelativeTime } from '@/components/common/relative-time'
import { ErrorPanel } from '@/components/common/section-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { isStale, useNow } from '@/lib/time'

/**
 * Site-wide notice when status.json is old (the checker may have stopped), or can't be loaded
 * at all. The overview shows its own error panel, so this one skips that page.
 */
export function StaleBanner() {
  const status = useQuery(statusQuery())
  const now = useNow()
  const onOverview = useRouterState({ select: (s) => s.location.pathname === '/' })

  if (status.data && isStale(status.data.generatedAt, now)) {
    return (
      <BannerFrame>
        <Alert className="border-warn/40 text-warn-ink *:data-[slot=alert-description]:text-foreground">
          <ClockAlertIcon aria-hidden="true" />
          <AlertTitle>Monitoring data is delayed</AlertTitle>
          <AlertDescription>
            <p>
              Last update <RelativeTime date={status.data.generatedAt} />. Statuses may be out of
              date.
            </p>
          </AlertDescription>
        </Alert>
      </BannerFrame>
    )
  }

  if (!status.data && status.error && !onOverview) {
    return (
      <BannerFrame>
        <ErrorPanel
          title="Can't load monitoring data"
          error={status.error}
          retrying={status.isFetching}
          onRetry={() => void status.refetch()}
        />
      </BannerFrame>
    )
  }

  return null
}

function BannerFrame({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-5xl px-4 pt-4">{children}</div>
}
