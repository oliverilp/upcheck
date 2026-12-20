import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { RefreshCwIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Refetches every active query; the icon spins while anything is fetching. */
export function RefreshButton() {
  const queryClient = useQueryClient()
  const fetching = useIsFetching() > 0

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Refresh data"
      title="Refresh data"
      aria-busy={fetching}
      onClick={() => void queryClient.refetchQueries({ type: 'active' })}
    >
      <RefreshCwIcon
        aria-hidden="true"
        className={cn(fetching && 'animate-spin motion-reduce:animate-none')}
      />
    </Button>
  )
}
