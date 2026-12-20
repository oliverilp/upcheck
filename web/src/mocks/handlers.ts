import { delay } from 'msw'
import { http, HttpResponse } from 'msw/http'

import type { ApiErrorBody, HistoryRange } from '@upcheck/contract'
import {
  buildDaily,
  buildHistory,
  buildIncidents,
  buildStatus,
  knownEndpointIds,
} from '@/mocks/fixtures'
import type { Scenario } from '@/mocks/scenarios'

// Handlers enforce contract v1: 400 for invalid parameters, 404 for unknown endpoint ids,
// errors in the `{"error":{"code","message"}}` shape, and the contract's Cache-Control headers.

const RANGES: readonly HistoryRange[] = ['24h', '7d', '30d', '1y']

function apiError(status: number, code: string, message: string) {
  return HttpResponse.json<ApiErrorBody>({ error: { code, message } }, { status })
}

/** What CloudFront returns when the Lambda behind /api/* is failing: an HTML error page. */
function gatewayError() {
  return new HttpResponse('<html><body><h1>502 Bad Gateway</h1></body></html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  })
}

function parseIntParam(value: string | null, fallback: number, max: number): number | null {
  if (value === null) return fallback
  if (!/^\d+$/.test(value)) return null
  const n = Number(value)
  return n >= 1 && n <= max ? n : null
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
      const url = new URL(request.url)
      const ep = url.searchParams.get('ep')
      const range = url.searchParams.get('range')
      if (!ep) return apiError(400, 'invalid_parameter', 'ep is required')
      if (!RANGES.includes(range as HistoryRange)) {
        return apiError(400, 'invalid_parameter', 'range must be one of 24h, 7d, 30d, 1y')
      }
      if (!knownEndpointIds(scenario).has(ep)) {
        return apiError(404, 'endpoint_not_found', `unknown endpoint "${ep}"`)
      }
      return HttpResponse.json(buildHistory(scenario, Date.now(), ep, range as HistoryRange), {
        headers: { 'Cache-Control': 'public, s-maxage=60' },
      })
    }),

    http.get('/api/daily', async ({ request }) => {
      const scenario = await prelude()
      if (scenario === 'api-down') return gatewayError()
      const days = parseIntParam(new URL(request.url).searchParams.get('days'), 90, 90)
      if (days === null) return apiError(400, 'invalid_parameter', 'days must be between 1 and 90')
      return HttpResponse.json(buildDaily(scenario, Date.now(), days), {
        headers: { 'Cache-Control': 'public, s-maxage=3600' },
      })
    }),

    http.get('/api/incidents', async ({ request }) => {
      const scenario = await prelude()
      if (scenario === 'api-down') return gatewayError()
      const url = new URL(request.url)
      const limit = parseIntParam(url.searchParams.get('limit'), 20, 100)
      if (limit === null)
        return apiError(400, 'invalid_parameter', 'limit must be between 1 and 100')
      const ep = url.searchParams.get('ep') ?? undefined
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
