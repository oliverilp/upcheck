import { linkOptions } from '@tanstack/react-router'
import { describe, expectTypeOf, it } from 'vitest'

import type { EndpointSearch, OverviewSearch } from '@/lib/search'

describe('search params stay optional for links', () => {
  it('links to an endpoint without a search', () => {
    // Would fail to compile if `.default().catch()` made `range` required on the way in.
    const options = linkOptions({ to: '/endpoints/$id', params: { id: 'immich' } })
    expectTypeOf(options.to).toEqualTypeOf<'/endpoints/$id'>()
    linkOptions({ to: '/' })
    linkOptions({ to: '/endpoints/$id', params: { id: 'x' }, search: { range: '7d' } })
    // @ts-expect-error: unknown range
    linkOptions({ to: '/endpoints/$id', params: { id: 'x' }, search: { range: '2d' } })
  })

  it('validated output always has values', () => {
    expectTypeOf<EndpointSearch>().toEqualTypeOf<{ range: '24h' | '7d' | '30d' | '1y' }>()
    expectTypeOf<OverviewSearch['filter']>().toEqualTypeOf<'all' | 'down' | 'unstable'>()
  })
})
