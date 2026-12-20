import { describe, expect, it } from 'vitest'

import {
  dailyResponseSchema,
  historyResponseSchema,
  incidentsResponseSchema,
  statusSnapshotSchema,
} from '@/api/schemas'
import type { HistoryRange } from '@/api/types'
import { buildDaily, buildHistory, buildIncidents, buildStatus, PROFILES } from '@/mocks/fixtures'
import { SCENARIOS } from '@/mocks/scenarios'
import { FIXED_NOW } from '@/test/time'

const now = FIXED_NOW.getTime()
const ranges: HistoryRange[] = ['24h', '7d', '30d', '1y']

describe.each(SCENARIOS)('fixtures for scenario "%s"', (scenario) => {
  it('parse with the API schemas', () => {
    expect(() => statusSnapshotSchema.parse(buildStatus(scenario, now))).not.toThrow()
    expect(() => dailyResponseSchema.parse(buildDaily(scenario, now, 90))).not.toThrow()
    expect(() =>
      incidentsResponseSchema.parse(buildIncidents(scenario, now, { limit: 100 })),
    ).not.toThrow()
    for (const profile of PROFILES) {
      for (const range of ranges) {
        expect(() =>
          historyResponseSchema.parse(buildHistory(scenario, now, profile.id, range)),
        ).not.toThrow()
      }
    }
  })
})

describe('default fixtures', () => {
  const status = buildStatus('default', now)
  const byId = new Map(status.endpoints.map((e) => [e.id, e]))

  it('mix up, down and unknown endpoints across three groups', () => {
    expect(status.overall).toBe('degraded')
    expect([...new Set(status.endpoints.map((e) => e.group))]).toEqual([
      'Public',
      'Infrastructure',
      'Apps',
    ])
    expect(byId.get('checkout')?.status).toBe('down')
    expect(byId.get('database')?.status).toBe('unknown')
    expect(byId.get('blog')).toMatchObject({ status: 'up', uptime24h: 1 })
    expect(byId.get('auth')?.uptime24h).toBeLessThan(1)
  })

  it('have one ongoing incident, for the down endpoint, newest first', () => {
    const { incidents } = buildIncidents('default', now, { limit: 100 })
    const ongoing = incidents.filter((i) => i.endedAt === null)
    expect(ongoing.map((i) => i.endpointId)).toEqual(['checkout'])
    const starts = incidents.map((i) => i.startedAt)
    expect(starts).toEqual([...starts].sort().reverse())
    expect(byId.get('checkout')?.since).toBe(ongoing[0]?.startedAt)
  })

  it('give 90 UTC days, oldest first, ending today', () => {
    const daily = buildDaily('default', now, 90)
    const days = daily.endpoints[0]?.days ?? []
    expect(days).toHaveLength(90)
    expect(days.at(-1)?.date).toBe('2026-12-20')
    expect(days[0]?.date).toBe('2026-09-22')
    // Database was only just added: no data at all.
    expect(
      daily.endpoints.find((e) => e.id === 'database')?.days.every((d) => d.uptime === null),
    ).toBe(true)
  })

  it('keep every history range within 300 points', () => {
    for (const range of ranges) {
      expect(buildHistory('default', now, 'blog', range).points.length).toBeLessThanOrEqual(300)
    }
  })

  it('make "stale" lag behind by more than 3 minutes', () => {
    const stale = buildStatus('stale', now)
    expect(now - Date.parse(stale.generatedAt)).toBeGreaterThan(3 * 60_000)
  })
})
