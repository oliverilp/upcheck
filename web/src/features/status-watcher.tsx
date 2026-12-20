import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { queryKeys, statusQuery } from '@/api/queries'

/**
 * Keeps status.json polling on every page, and when any endpoint changes state, refreshes the
 * data that depends on it (incidents, daily bars, history), so a page left open stays consistent.
 */
export function StatusWatcher() {
  const queryClient = useQueryClient()
  const { data: signature } = useQuery({
    ...statusQuery(),
    select: (status) => status.endpoints.map((e) => `${e.id}:${e.status}`).join(','),
  })
  const previous = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (signature === undefined) return
    if (previous.current !== undefined && previous.current !== signature) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidentsAll })
      void queryClient.invalidateQueries({ queryKey: queryKeys.dailyAll })
      void queryClient.invalidateQueries({ queryKey: queryKeys.historyAll })
    }
    previous.current = signature
  }, [signature, queryClient])

  return null
}
