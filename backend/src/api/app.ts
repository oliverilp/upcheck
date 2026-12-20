import { API_ERROR_CODES } from '@upcheck/contract'
import { Hono } from 'hono'

import { errorMessage } from '../shared/index.ts'

import { dailyRoutes } from './daily/index.ts'
import type { ApiDeps } from './deps.ts'
import { historyRoutes } from './history/index.ts'
import { sendError } from './http.ts'
import { incidentsRoutes } from './incidents/index.ts'

const ROUTES = ['/api/history', '/api/daily', '/api/incidents'] as const

/**
 * The read-only API behind /api/*. The same app runs on @hono/node-server locally and
 * behind a Lambda function URL in AWS.
 */
export function createApi(deps: ApiDeps) {
  const app = new Hono()
  app.route('/', historyRoutes(deps))
  app.route('/', dailyRoutes(deps))
  app.route('/', incidentsRoutes(deps))

  // GET routes answer HEAD too; any other method on a route is a 405.
  for (const path of ROUTES) {
    app.all(path, (c) => {
      c.header('Allow', 'GET, HEAD')
      return sendError(c, 405, API_ERROR_CODES.methodNotAllowed, 'only GET and HEAD are allowed')
    })
  }
  app.notFound((c) => sendError(c, 404, API_ERROR_CODES.notFound, 'no such API route'))
  app.onError((error, c) => {
    if (!c.req.raw.signal.aborted) {
      deps.logger.error('request failed', { path: c.req.path, error: errorMessage(error) })
    }
    return sendError(c, 500, API_ERROR_CODES.internal, 'internal error')
  })
  return app
}
