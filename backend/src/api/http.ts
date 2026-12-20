import { zValidator } from '@hono/zod-validator'
import type { ApiErrorBody, ApiErrorCode } from '@upcheck/contract'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type * as z from 'zod/mini'

import { ENDPOINT_ID_PATTERN, findEndpoint, type Config } from '../config/index.ts'

// What every route shares: the error body and query validation.

/**
 * Cache-Control of successful responses. CloudFront honours s-maxage; browsers don't
 * cache. Errors are never cached.
 */
export const CACHE = {
  history: 'public, s-maxage=60',
  daily: 'public, s-maxage=3600',
  incidents: 'public, s-maxage=60',
} as const

/** `{"error":{"code","message"}}`, never cached. */
export function apiError(
  c: Context,
  status: ContentfulStatusCode,
  code: ApiErrorCode,
  message: string,
): Response {
  const body: ApiErrorBody = { error: { code, message } }
  return c.json(body, status, { 'Cache-Control': 'no-store' })
}

/**
 * Validates the query string with a contract schema: a 400 invalid_parameter with the
 * first problem's message otherwise.
 */
export function validQuery<T extends z.ZodMiniType>(schema: T) {
  return zValidator('query', schema, (result, c) => {
    if (result.success) return undefined
    const message = result.error.issues[0]?.message ?? 'invalid query'
    return apiError(c, 400, 'invalid_parameter', message)
  })
}

/**
 * A 404 endpoint_not_found unless `id` is a configured endpoint. The message only echoes
 * input that is a valid id.
 */
export function unknownEndpoint(c: Context, config: Config, id: string): Response | undefined {
  if (findEndpoint(config, id)) return undefined
  const message = ENDPOINT_ID_PATTERN.test(id) ? `unknown endpoint "${id}"` : 'unknown endpoint'
  return apiError(c, 404, 'endpoint_not_found', message)
}
