import { describe, expect, it } from 'vitest'

import { parseConfig } from '../config/config-parser.ts'
import { addRollups, EMPTY_ROLLUP, rollupOf } from '../domain/rollup.ts'
import { DAILY_DAYS, generateHistory } from './generate-history.ts'

const NOW = new Date('2026-12-20T10:17:30Z')

const config = parseConfig(`
endpoints:
  - {id: a, name: A, group: G, url: "https://a.example.com"}
  - {id: b, name: B, group: G, url: "https://b.example.com"}
`)

describe('generateHistory', () => {
  const bulk = generateHistory(config, NOW)

  it('covers every range consistently', () => {
    expect(bulk.states).toHaveLength(2)
    expect(bulk.daily.a).toHaveLength(DAILY_DAYS)
    expect(bulk.hourly.a?.length).toBeGreaterThanOrEqual(30 * 24)

    const rawA = bulk.checks.filter((check) => check.endpointId === 'a')
    expect(rawA).toHaveLength(24 * 60)
    // The current hour's rollup equals the sum of its raw checks.
    const currentHour = rawA
      .filter((check) => check.at >= new Date('2026-12-20T10:00:00Z'))
      .map(rollupOf)
      .reduce(addRollups, EMPTY_ROLLUP)
    const last = bulk.hourly.a?.at(-1)
    expect(last?.start).toEqual(new Date('2026-12-20T10:00:00Z'))
    expect(last?.rollup).toEqual(currentHour)
    expect(last?.rollup.total).toBe(17)
    // Days are oldest first and end today.
    expect(bulk.daily.a?.[0]?.date).toBe('2025-12-21')
    expect(bulk.daily.a?.at(-1)?.date).toBe('2026-12-20')
  })

  it('closes every outage, and ends up', () => {
    for (const incident of bulk.incidents) {
      expect(incident.endedAt?.getTime()).toBeGreaterThan(incident.startedAt.getTime())
    }
    for (const id of ['a', 'b']) {
      expect(
        bulk.incidents.filter((incident) => incident.endpointId === id).length,
      ).toBeGreaterThanOrEqual(4)
    }
    for (const state of bulk.states) {
      expect(state.status).toBe('up')
      expect(state.lastCheckedAt).toEqual(new Date('2026-12-20T10:16:00Z'))
    }
  })

  it('is deterministic', () => {
    expect(generateHistory(config, NOW)).toEqual(bulk)
  })
})
