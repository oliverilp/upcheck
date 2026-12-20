import * as z from 'zod/mini'

/** The `code` of every API error. */
export const API_ERROR_CODES = {
  /** 400: a query parameter is missing or invalid. */
  invalidParameter: 'invalid_parameter',
  /** 404: `ep` isn't a configured endpoint. */
  endpointNotFound: 'endpoint_not_found',
  /** 404: no such route. */
  notFound: 'not_found',
  /** 405: only GET and HEAD are allowed. */
  methodNotAllowed: 'method_not_allowed',
  /** 500: anything unexpected. The details are only logged. */
  internal: 'internal_error',
} as const
export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES]

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
})
/** Every API error: `{"error":{"code","message"}}`. */
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>
