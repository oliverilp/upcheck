import * as z from 'zod/mini'

import { apiErrorBodySchema } from '@upcheck/contract'

/**
 * Every failed request becomes an ApiError:
 * - the contract's own `{"error":{"code","message"}}` body, when there is one;
 * - `http_error` when the error body isn't the contract shape (CDN error pages, for example);
 * - `network` (status 0) when the request never completed;
 * - `invalid_response` when a successful response doesn't match its schema.
 */
export class ApiError extends Error {
  override readonly name = 'ApiError'
  /** HTTP status, or 0 when the request never completed. */
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface GetJsonOptions {
  params?: Record<string, string | number | undefined>
  signal?: AbortSignal
  /** Ask the browser to revalidate instead of using its HTTP cache (status.json). */
  revalidate?: boolean
}

export async function getJson<Schema extends z.ZodMiniType>(
  path: string,
  schema: Schema,
  { params, signal, revalidate = false }: GetJsonOptions = {},
): Promise<z.output<Schema>> {
  const url = new URL(path, window.location.origin)
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }

  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
      ...(revalidate ? { cache: 'no-cache' as const } : {}),
    })
  } catch (error) {
    // Let TanStack Query see its own cancellations.
    if (signal?.aborted) throw error
    throw new ApiError(0, 'network', "Couldn't reach the server.")
  }

  const body: unknown = await response.json().catch(() => undefined)

  if (!response.ok) {
    const parsed = apiErrorBodySchema.safeParse(body)
    if (parsed.success) {
      throw new ApiError(response.status, parsed.data.error.code, parsed.data.error.message)
    }
    throw new ApiError(
      response.status,
      'http_error',
      `The server answered HTTP ${response.status}.`,
    )
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    if (import.meta.env.DEV && import.meta.env.MODE !== 'test') {
      console.error(`Unexpected response from ${url.pathname}:\n${z.prettifyError(parsed.error)}`)
    }
    throw new ApiError(
      response.status,
      'invalid_response',
      'The server sent data in an unexpected format.',
    )
  }
  return parsed.data
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
