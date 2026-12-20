import { zValidator } from '@hono/zod-validator'
import { API_ERROR_CODES, type ApiErrorBody, type ApiErrorCode } from '@upcheck/contract'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import * as z from 'zod/mini'

import { ENDPOINT_ID_PATTERN, findEndpoint, type Config } from '../config/index.ts'
import { toGoJson } from '../shared/index.ts'

// What every route shares: the JSON writer, the error body and query validation.

/**
 * Cache-Control of successful responses. CloudFront honours s-maxage; browsers don't
 * cache. Errors are never cached.
 */
export const CACHE = {
  history: 'public, s-maxage=60',
  daily: 'public, s-maxage=3600',
  incidents: 'public, s-maxage=60',
  error: 'no-store',
} as const

/**
 * A JSON response with the Go version's headers. The body is encoded like Go's
 * encoding/json, so both backends answer byte for byte the same. HEAD gets the same
 * headers without the body (Hono runs the GET route and drops the body).
 */
export function sendJson(
  c: Context,
  status: ContentfulStatusCode,
  cacheControl: string,
  value: unknown,
): Response {
  const body = toGoJson(value)
  return c.body(body, status, {
    'Content-Type': 'application/json',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(Buffer.byteLength(body)),
  })
}

/** `{"error":{"code","message"}}`, never cached. */
export function sendError(
  c: Context,
  status: ContentfulStatusCode,
  code: ApiErrorCode,
  message: string,
): Response {
  const body: ApiErrorBody = { error: { code, message } }
  return sendJson(c, status, CACHE.error, body)
}

/**
 * Validates the query string with a contract schema; a 400 invalid_parameter with the
 * first problem's message otherwise. A repeated parameter counts with its first value, as
 * in Go's url.Values.Get.
 */
export function validQuery<T extends z.ZodMiniType>(schema: T) {
  return zValidator('query', z.pipe(z.transform(firstValues), schema), (result, c) => {
    if (result.success) return undefined
    const message = result.error.issues[0]?.message ?? 'invalid query'
    return sendError(c, 400, API_ERROR_CODES.invalidParameter, message)
  })
}

/** Each parameter's first value: Hono gives the values of a repeated one as an array. */
function firstValues(query: unknown): unknown {
  if (typeof query !== 'object' || query === null) return query
  return Object.fromEntries(
    Object.entries(query).map(([key, value]: [string, unknown]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  )
}

/**
 * A 404 endpoint_not_found unless `id` is a configured endpoint. The message only echoes
 * input that is a valid id.
 */
export function unknownEndpoint(c: Context, config: Config, id: string): Response | undefined {
  if (findEndpoint(config, id)) return undefined
  const message = ENDPOINT_ID_PATTERN.test(id) ? `unknown endpoint "${id}"` : 'unknown endpoint'
  return sendError(c, 404, API_ERROR_CODES.endpointNotFound, message)
}
