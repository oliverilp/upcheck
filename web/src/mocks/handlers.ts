import {
  dailyQuerySchema,
  historyQuerySchema,
  incidentsQuerySchema,
  type ApiErrorBody,
  type ApiErrorCode,
} from '@upcheck/contract'
import { delay } from 'msw'
import { http, HttpResponse } from 'msw/http'
import type * as z from 'zod/mini'

import {
  buildDaily,
  buildHistory,
  buildIncidents,
  buildStatus,
  knownEndpointIds,
} from '@/mocks/fixtures'
import type { Scenario } from '@/mocks/scenarios'

// Handlers enforce contract v1 like the backend: the contract's query schemas (400 for
// invalid parameters), 404 for unknown endpoint ids, errors in the
// `{"error":{"code","message"}}` shape, and the contract's Cache-Control headers.

function apiError(status: number, code: ApiErrorCode, message: string) {
  return HttpResponse.json<ApiErrorBody>({ error: { code, message } }, { status })
}

/**
 * The request's query string validated with a contract schema, or the 400 the API answers.
 * Like the API, a repeated parameter becomes a list, which the schema rejects.
 */
function parseQuery<Schema extends z.ZodMiniType>(
  request: Request,
  schema: Schema,
): z.output<Schema> | Response {
  const params = new URL(request.url).searchParams
  const query = Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key)
      return [key, values.length === 1 ? values[0] : values]
    }),
  )
  const result = schema.safeParse(query)
  if (result.success) return result.data
  return apiError(400, 'invalid_parameter', result.error.issues[0]?.message ?? 'invalid query')
}

/** What CloudFront returns when the Lambda behind /api/* is failing: an HTML error page. */
function gatewayError() {
  return new HttpResponse('<html><body><h1>502 Bad Gateway</h1></body></html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  })
}

export function createHandlers(getScenario: () => Scenario) {
  async function prelude() {
    const scenario = getScenario()
    if (scenario === 'slow') await delay(2500)
    return scenario
  }

  return [
    http.get('/status.json', async () => {
      const scenario = await prelude()
      if (scenario === 'status-missing') {
        return new HttpResponse('Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain' },
        })
      }
      return HttpResponse.json(buildStatus(scenario, Date.now()), {
        headers: { 'Cache-Control': 'public, max-age=30' },
      })
    }),

    http.get('/api/history', async ({ request }) => {
      const scenario = await prelude()
      if (scenario === 'api-down') return gatewayError()
      const query = parseQuery(request, historyQuerySchema)
      if (query instanceof Response) return query
      const { ep, range } = query
      if (!knownEndpointIds(scenario).has(ep)) {
        return apiError(404, 'endpoint_not_found', `unknown endpoint "${ep}"`)
      }
      return HttpResponse.json(buildHistory(scenario, Date.now(), ep, range), {
        headers: { 'Cache-Control': 'public, s-maxage=60' },
      })
    }),

    http.get('/api/daily', async ({ request }) => {
      const scenario = await prelude()
      if (scenario === 'api-down') return gatewayError()
      const query = parseQuery(request, dailyQuerySchema)
      if (query instanceof Response) return query
      return HttpResponse.json(buildDaily(scenario, Date.now(), query.days), {
        headers: { 'Cache-Control': 'public, s-maxage=3600' },
      })
    }),

    http.get('/api/incidents', async ({ request }) => {
      const scenario = await prelude()
      if (scenario === 'api-down') return gatewayError()
      const query = parseQuery(request, incidentsQuerySchema)
      if (query instanceof Response) return query
      const { limit, ep } = query
      if (ep !== undefined && !knownEndpointIds(scenario).has(ep)) {
        return apiError(404, 'endpoint_not_found', `unknown endpoint "${ep}"`)
      }
      return HttpResponse.json(buildIncidents(scenario, Date.now(), { limit, ep }), {
        headers: { 'Cache-Control': 'public, s-maxage=60' },
      })
    }),

    http.get('/api/*', () => apiError(404, 'not_found', 'no such API route')),
  ]
}
