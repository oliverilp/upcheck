import { createFileRoute, notFound, stripSearchParams, useParams } from '@tanstack/react-router'

import { isApiError } from '@/api/client'
import {
  dailyQuery,
  ENDPOINT_INCIDENT_LIMIT,
  ensure,
  historyQuery,
  incidentsQuery,
  statusQuery,
} from '@/api/queries'
import { NotFound } from '@/components/common/not-found'
import { EndpointPage } from '@/features/endpoint/endpoint-page'
import { endpointSearchDefaults, endpointSearchSchema } from '@/lib/search'
import { cachedSiteTitle } from '@/lib/site'
import { pageTitle } from '@/lib/title'

export const Route = createFileRoute('/endpoints/$id')({
  validateSearch: endpointSearchSchema,
  search: { middlewares: [stripSearchParams(endpointSearchDefaults)] },
  loaderDeps: ({ search }) => ({ range: search.range }),
  loader: async ({ context: { queryClient }, params: { id }, deps: { range }, cause }) => {
    const status = await ensure(queryClient, statusQuery()).catch(() => undefined)
    const endpoint = status?.endpoints.find((e) => e.id === id)
    if (status && !endpoint) throw notFound()
    const loaderData = { name: endpoint?.name ?? id }

    const history = ensure(queryClient, historyQuery(id, range))
    const rest = [
      ensure(queryClient, incidentsQuery({ limit: ENDPOINT_INCIDENT_LIMIT, ep: id })),
      ensure(queryClient, dailyQuery()),
    ]
    // Switching range on the page ('stay'): don't hold the navigation. The page keeps the
    // previous range's charts, dimmed, until the new one arrives.
    if (cause === 'stay') {
      void Promise.allSettled([history, ...rest])
      return loaderData
    }
    const [historyResult] = await Promise.allSettled([history, ...rest])
    // Without status.json the history API is the only way to tell an unknown id.
    if (
      !status &&
      historyResult.status === 'rejected' &&
      isApiError(historyResult.reason) &&
      historyResult.reason.status === 404
    ) {
      throw notFound()
    }
    return loaderData
  },
  head: ({ loaderData, match }) => ({
    meta: [
      {
        title: pageTitle(
          match.status === 'notFound' ? 'Endpoint not found' : loaderData?.name,
          cachedSiteTitle(match.context.queryClient),
        ),
      },
    ],
  }),
  notFoundComponent: EndpointNotFound,
  component: EndpointPage,
})

function EndpointNotFound() {
  const { id } = useParams({ strict: false })
  return (
    <NotFound title="Endpoint not found">
      {id ? (
        <>
          No endpoint is called <code className="font-mono">{id}</code>. It may have been renamed or
          removed from the config.
        </>
      ) : undefined}
    </NotFound>
  )
}
