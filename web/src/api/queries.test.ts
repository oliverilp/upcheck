import { describe, expect, it } from 'vitest'

import { historyQuery, incidentsQuery, queryKeys, statusQuery } from '@/api/queries'

describe('query options', () => {
  it('poll status.json every 30 s, only while the tab is visible', () => {
    const options = statusQuery()
    expect(options.queryKey).toEqual(['status'])
    expect(options.refetchInterval).toBe(30_000)
    expect(options.refetchIntervalInBackground).toBe(false)
    expect(options.staleTime).toBe(30_000)
  })

  it('keep previous history only for the same endpoint', () => {
    const { placeholderData } = historyQuery('blog', '7d')
    expect(typeof placeholderData).toBe('function')
    if (typeof placeholderData !== 'function') return
    const previous = {
      endpointId: 'blog',
      range: '24h' as const,
      resolution: 'raw' as const,
      points: [],
    }
    const sameEndpoint = { queryKey: queryKeys.history('blog', '24h') }
    const otherEndpoint = { queryKey: queryKeys.history('checkout', '24h') }
    // @ts-expect-error: only queryKey matters to the placeholder function
    expect(placeholderData(previous, sameEndpoint)).toBe(previous)
    // @ts-expect-error: as above
    expect(placeholderData(previous, otherEndpoint)).toBeUndefined()
  })

  it('normalise incident keys', () => {
    expect(incidentsQuery({ limit: 20 }).queryKey).toEqual(['incidents', { limit: 20, ep: null }])
    expect(incidentsQuery({ limit: 20, ep: 'database' }).queryKey).toEqual([
      'incidents',
      { limit: 20, ep: 'database' },
    ])
  })
})
