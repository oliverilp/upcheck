import * as z from 'zod/mini'

/**
 * The `code` of every API error:
 * - `invalid_parameter` (400): a query parameter is missing or invalid;
 * - `endpoint_not_found` (404): `ep` isn't a configured endpoint;
 * - `not_found` (404): no such route;
 * - `internal_error` (500): anything unexpected. The details are only logged.
 */
export type ApiErrorCode =
  'invalid_parameter' | 'endpoint_not_found' | 'not_found' | 'internal_error'

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
})
/** Every API error: `{"error":{"code","message"}}`. */
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>
