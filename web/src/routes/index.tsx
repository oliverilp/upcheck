import { createFileRoute, stripSearchParams } from '@tanstack/react-router'

import { dailyQuery, ensure, statusQuery } from '@/api/queries'
import { OverviewPage } from '@/features/overview/overview-page'
import { overviewSearchDefaults, overviewSearchSchema } from '@/lib/search'

export const Route = createFileRoute('/')({
  validateSearch: overviewSearchSchema,
  search: { middlewares: [stripSearchParams(overviewSearchDefaults)] },
  // No loaderDeps: typing in the search box must not re-run the loader.
  loader: async ({ context: { queryClient } }) => {
    // Settle, never reject: each section shows its own error state.
    await Promise.allSettled([
      ensure(queryClient, statusQuery()),
      ensure(queryClient, dailyQuery()),
    ])
  },
  component: OverviewPage,
})
