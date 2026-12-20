import { QueryClient, type DefaultOptions } from '@tanstack/react-query'

/** Retries network and server errors up to twice; never retries 4xx responses. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false
  const status = (error as { status?: unknown } | null)?.status
  return !(typeof status === 'number' && status >= 400 && status < 500)
}

export function createQueryClient(overrides: DefaultOptions['queries'] = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, ...overrides },
    },
  })
}
