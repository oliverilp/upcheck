import { describe, expectTypeOf, it } from 'vitest'
import type * as z from 'zod/mini'

import type * as schemas from '@/api/schemas'
import type * as types from '@/api/types'

// If tygo-generated types and the zod schemas ever disagree, this fails `pnpm check`.
describe('zod schemas match types.ts exactly', () => {
  it('status.json', () => {
    expectTypeOf<
      z.output<typeof schemas.statusSnapshotSchema>
    >().toEqualTypeOf<types.StatusSnapshot>()
    expectTypeOf<
      z.output<typeof schemas.endpointSummarySchema>
    >().toEqualTypeOf<types.EndpointSummary>()
    expectTypeOf<z.output<typeof schemas.siteSchema>>().toEqualTypeOf<types.Site>()
    expectTypeOf<
      z.output<typeof schemas.overallStatusSchema>
    >().toEqualTypeOf<types.OverallStatus>()
    expectTypeOf<
      z.output<typeof schemas.endpointStatusSchema>
    >().toEqualTypeOf<types.EndpointStatus>()
  })

  it('history', () => {
    expectTypeOf<
      z.output<typeof schemas.historyResponseSchema>
    >().toEqualTypeOf<types.HistoryResponse>()
    expectTypeOf<z.output<typeof schemas.historyPointSchema>>().toEqualTypeOf<types.HistoryPoint>()
    expectTypeOf<z.output<typeof schemas.historyRangeSchema>>().toEqualTypeOf<types.HistoryRange>()
    expectTypeOf<
      z.output<typeof schemas.historyResolutionSchema>
    >().toEqualTypeOf<types.HistoryResolution>()
  })

  it('daily', () => {
    expectTypeOf<
      z.output<typeof schemas.dailyResponseSchema>
    >().toEqualTypeOf<types.DailyResponse>()
    expectTypeOf<
      z.output<typeof schemas.dailyEndpointSchema>
    >().toEqualTypeOf<types.DailyEndpoint>()
    expectTypeOf<z.output<typeof schemas.dailyUptimeSchema>>().toEqualTypeOf<types.DailyUptime>()
  })

  it('incidents', () => {
    expectTypeOf<
      z.output<typeof schemas.incidentsResponseSchema>
    >().toEqualTypeOf<types.IncidentsResponse>()
    expectTypeOf<z.output<typeof schemas.incidentSchema>>().toEqualTypeOf<types.Incident>()
  })

  it('error body', () => {
    expectTypeOf<z.output<typeof schemas.apiErrorBodySchema>>().toEqualTypeOf<types.ApiErrorBody>()
  })
})
