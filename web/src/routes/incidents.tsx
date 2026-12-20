import { createFileRoute } from '@tanstack/react-router'

import { ensure, INCIDENTS_PAGE_LIMIT, incidentsQuery, statusQuery } from '@/api/queries'
import { IncidentsPage } from '@/features/incidents/incidents-page'
import { pageTitle } from '@/lib/title'

export const Route = createFileRoute('/incidents')({
  loader: async ({ context: { queryClient } }) => {
    // Status is already on its way from the root loader; waiting for it here too means the
    // endpoint names render with the list instead of flashing raw ids.
    await Promise.allSettled([
      ensure(queryClient, incidentsQuery({ limit: INCIDENTS_PAGE_LIMIT })),
      ensure(queryClient, statusQuery()),
    ])
  },
  head: () => ({ meta: [{ title: pageTitle('Incidents') }] }),
  component: IncidentsPage,
})
