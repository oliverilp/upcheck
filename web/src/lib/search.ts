import * as z from 'zod/mini'

// URL search params, validated with zod. Invalid values fall back to the default instead of
// failing the route, so a mistyped or outdated link still opens.

export const FILTERS = ['all', 'down', 'unstable'] as const
export const SORTS = ['name', 'status'] as const
export const RANGES = ['24h', '7d', '30d', '1y'] as const

export type Filter = (typeof FILTERS)[number]
export type Sort = (typeof SORTS)[number]

export const overviewSearchDefaults = { filter: 'all', sort: 'name' } as const

export const overviewSearchSchema = z.object({
  q: z.catch(
    z.optional(
      z.pipe(
        z.string().check(z.trim(), z.maxLength(100)),
        z.transform((value: string) => value || undefined),
      ),
    ),
    undefined,
  ),
  filter: z.catch(
    z._default(z.enum(FILTERS), overviewSearchDefaults.filter),
    overviewSearchDefaults.filter,
  ),
  sort: z.catch(
    z._default(z.enum(SORTS), overviewSearchDefaults.sort),
    overviewSearchDefaults.sort,
  ),
})

export type OverviewSearch = z.output<typeof overviewSearchSchema>

export const endpointSearchDefaults = { range: '24h' } as const

export const endpointSearchSchema = z.object({
  range: z.catch(
    z._default(z.enum(RANGES), endpointSearchDefaults.range),
    endpointSearchDefaults.range,
  ),
})

export type EndpointSearch = z.output<typeof endpointSearchSchema>
