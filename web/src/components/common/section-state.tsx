import type { UseQueryResult } from '@tanstack/react-query'
import { TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

interface SectionStateProps<TData> {
  query: Pick<UseQueryResult<TData>, 'data' | 'error' | 'isPending' | 'isFetching' | 'refetch'>
  /** Shown while there's no data yet. Defaults to a block skeleton. */
  pending?: ReactNode
  errorTitle: string
  /** Optional empty check and what to show then. */
  isEmpty?: (data: TData) => boolean
  empty?: ReactNode
  children: (data: TData) => ReactNode
}

/** One section's pending, error and empty states, so a failing request never blanks the page. */
export function SectionState<TData>({
  query,
  pending,
  errorTitle,
  isEmpty,
  empty,
  children,
}: SectionStateProps<TData>) {
  if (query.data !== undefined) {
    if (isEmpty?.(query.data)) return <>{empty}</>
    return <>{children(query.data)}</>
  }
  if (query.error) {
    return (
      <ErrorPanel
        title={errorTitle}
        error={query.error}
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    )
  }
  return <>{pending ?? <Skeleton className="h-32 w-full" />}</>
}

export function ErrorPanel({
  title,
  error,
  retrying = false,
  onRetry,
  tone = 'destructive',
  className,
}: {
  title: string
  error?: unknown
  retrying?: boolean
  onRetry: () => void
  /** Neutral for secondary data, so a missing chart never reads like an outage. */
  tone?: 'destructive' | 'neutral'
  className?: string
}) {
  const detail = error instanceof Error ? error.message : undefined
  return (
    <Alert variant={tone === 'destructive' ? 'destructive' : 'default'} className={className}>
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      {detail ? <AlertDescription>{detail}</AlertDescription> : null}
      <AlertAction>
        <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? 'Retrying…' : 'Retry'}
        </Button>
      </AlertAction>
    </Alert>
  )
}
