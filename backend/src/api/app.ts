import { Hono } from 'hono'

import { errorMessage } from '../shared/index.ts'

import { dailyRoutes } from './daily/index.ts'
import type { ApiDeps } from './deps.ts'
import { historyRoutes } from './history/index.ts'
import { apiError } from './http.ts'
import { incidentsRoutes } from './incidents/index.ts'

/**
 * The read-only API behind /api/*. The same app runs on @hono/node-server locally and
 * behind a Lambda function URL in AWS. GET routes answer HEAD too.
 */
export function createApi(deps: ApiDeps) {
  const app = new Hono()
  app.route('/', historyRoutes(deps))
  app.route('/', dailyRoutes(deps))
  app.route('/', incidentsRoutes(deps))
  app.notFound((c) => apiError(c, 404, 'not_found', 'no such API route'))
  app.onError((error, c) => {
    if (!c.req.raw.signal.aborted) {
      deps.logger.error('request failed', { path: c.req.path, error: errorMessage(error) })
    }
    return apiError(c, 500, 'internal_error', 'internal error')
  })
  return app
}
