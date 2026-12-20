import type { Clock } from '../shared/index.ts'
import type { StoreReader } from '../store/index.ts'

/** The known endpoint ids, sorted; the API answers 404 for any other. */
export type EndpointIds = (signal?: AbortSignal) => Promise<readonly string[]>

/** How long the API trusts its list of endpoint ids. */
export const ENDPOINT_IDS_TTL_MS = 30_000

/**
 * The ids of the endpoints with a saved state, read from the store at most once per ttlMs.
 * The checker saves a state for every configured endpoint and deletes it when the endpoint
 * leaves the config, so the API needs no config. A failed read isn't cached.
 */
export function cachedEndpointIds({
  store,
  clock,
  ttlMs = ENDPOINT_IDS_TTL_MS,
}: {
  store: Pick<StoreReader, 'endpointIds'>
  clock: Clock
  ttlMs?: number
}): EndpointIds {
  let cached: { ids: readonly string[]; readAt: number } | undefined
  return async (signal) => {
    const now = clock().getTime()
    if (cached !== undefined && now - cached.readAt < ttlMs) return cached.ids
    const ids = await store.endpointIds(signal)
    cached = { ids, readAt: now }
    return ids
  }
}
