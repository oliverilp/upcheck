import { describe, expect, it } from 'vitest'

import { parseConfig } from '../config/index.ts'
import { rollupOf, sumRollups } from '../domain/index.ts'
import { MINUTE, toRfc3339 } from '../shared/index.ts'

import { hashSeed } from './random.ts'
import { DAILY_DAYS, generateHistory } from './index.ts'

const now = Date.UTC(2026, 11, 20, 10, 17, 30) / 1000
const config = parseConfig(`
endpoints:
  - {id: a, name: A, group: G, url: "https://a.example.com"}
  - {id: b, name: B, group: G, url: "https://b.example.com"}
`)

// Generating a year of minute checks takes about a second, more when the integration
// project shares the CPU: generate it once, and allow for a slow machine.
const bulk = generateHistory(config, now)

describe('generateHistory', { timeout: 20_000 }, () => {
  it('covers every range consistently', () => {
    const hourlyA = bulk.hourly.get('a') ?? []
    const dailyA = bulk.daily.get('a') ?? []
    expect(bulk.states).toHaveLength(2)
    expect(dailyA).toHaveLength(DAILY_DAYS)
    expect(hourlyA.length).toBeGreaterThanOrEqual(30 * 24)

    const hourStart = Date.UTC(2026, 11, 20, 10) / 1000
    const rawA = bulk.checks.filter((c) => c.endpointId === 'a')
    expect(rawA).toHaveLength(24 * 60)
    // The current hour's rollup equals the sum of its raw checks.
    const rawSum = sumRollups(...rawA.filter((c) => c.at >= hourStart).map(rollupOf))
    expect(hourlyA.at(-1)).toEqual({ start: hourStart, ...rawSum })
    expect(hourlyA.at(-1)?.total).toBe(17)
    // Days are oldest first and end today.
    expect([dailyA[0]?.date, dailyA.at(-1)?.date]).toEqual(['2025-12-21', '2026-12-20'])

    // Every endpoint had outages; all are over and closed, and the state is up.
    for (const id of ['a', 'b']) {
      const incidents = bulk.incidents.filter((i) => i.endpointId === id)
      expect(incidents.length).toBeGreaterThanOrEqual(4)
      for (const incident of incidents) expect(incident.endedAt).toBeGreaterThan(incident.startedAt)
    }
    for (const state of bulk.states) {
      expect(state.status).toBe('up')
      expect(toRfc3339(state.lastCheckedAt)).toBe(toRfc3339(now - (now % MINUTE) - MINUTE))
    }
  })

  it('is deterministic', () => {
    expect(generateHistory(config, now)).toEqual(bulk)
  })

  it('seeds each endpoint with FNV-1a', () => {
    expect(hashSeed('')).toBe(0x811c9dc5)
    expect(hashSeed('a')).toBe(0xe40c292c)
  })
})
