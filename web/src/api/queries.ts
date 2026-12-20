import {
  queryOptions,
  type QueryClient,
  type QueryExecuteOptions,
  type QueryKey,
} from '@tanstack/react-query'

import { getJson } from '@/api/client'
import {
  dailyResponseSchema,
  historyResponseSchema,
  incidentsResponseSchema,
  statusSnapshotSchema,
} from '@upcheck/contract'
import type { HistoryRange } from '@upcheck/contract'

export const STATUS_POLL_MS = 30_000

/** Days of daily uptime shown in the bars and the endpoint page's period totals. */
export const DAILY_DAYS = 90

/** Incidents listed on the endpoint page; the incidents page has the full list. */
export const ENDPOINT_INCIDENT_LIMIT = 20

/** Incidents on the incidents page (the API allows up to 100; there's no cursor in v1). */
export const INCIDENTS_PAGE_LIMIT = 50

export const queryKeys = {
  status: ['status'] as const,
  dailyAll: ['daily'] as const,
  daily: (days: number) => ['daily', days] as const,
  historyAll: ['history'] as const,
  history: (endpointId: string, range: HistoryRange) => ['history', endpointId, range] as const,
  incidentsAll: ['incidents'] as const,
  incidents: (params: IncidentsParams) =>
    ['incidents', { limit: params.limit, ep: params.ep ?? null }] as const,
}

export interface IncidentsParams {
  limit: number
  ep?: string | undefined
}

/** status.json: polled every 30 s, paused while the tab is hidden; focus catches it up. */
export function statusQuery() {
  return queryOptions({
    queryKey: queryKeys.status,
    queryFn: ({ signal }) =>
      getJson('/status.json', statusSnapshotSchema, { signal, revalidate: true }),
    staleTime: STATUS_POLL_MS,
    refetchInterval: STATUS_POLL_MS,
    refetchIntervalInBackground: false,
  })
}

/** 90-day bars for every endpoint (CDN caches for an hour). */
export function dailyQuery(days = DAILY_DAYS) {
  return queryOptions({
    queryKey: queryKeys.daily(days),
    queryFn: ({ signal }) =>
      getJson('/api/daily', dailyResponseSchema, { params: { days }, signal }),
    staleTime: 5 * 60_000,
  })
}

export function historyQuery(endpointId: string, range: HistoryRange) {
  return queryOptions({
    queryKey: queryKeys.history(endpointId, range),
    queryFn: ({ signal }) =>
      getJson('/api/history', historyResponseSchema, { params: { ep: endpointId, range }, signal }),
    staleTime: 60_000,
    // Keep the previous range on screen while the next one loads, but never another
    // endpoint's chart.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === endpointId ? previous : undefined,
  })
}

export function incidentsQuery(params: IncidentsParams) {
  return queryOptions({
    queryKey: queryKeys.incidents(params),
    queryFn: ({ signal }) =>
      getJson('/api/incidents', incidentsResponseSchema, {
        params: { limit: params.limit, ep: params.ep },
        signal,
      }),
    staleTime: 60_000,
  })
}

/**
 * Loader helper: resolve from the cache when there's data (of any age), otherwise fetch once.
 * Same behaviour as the deprecated `ensureQueryData`. Never retries, so a failing API doesn't
 * hold up navigation; the section's own query retries after the page has rendered.
 */
export function ensure<TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryClient: QueryClient,
  options: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
): Promise<TData> {
  return queryClient.query({ ...options, retry: false, staleTime: 'static' })
}
