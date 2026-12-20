import type { HistoryRange } from '@upcheck/contract'
import { describe, expect, it } from 'vitest'

import type { CheckResult } from '../../domain/index.ts'
import { DAY, HOUR, MINUTE, toRfc3339 } from '../../shared/index.ts'

import { bucketsOfChecks, downsample, SERIES_SPECS, seriesFrom, type Bucket } from './series.ts'

const utc = (...parts: [number, number, number, number?, number?, number?]) => {
  const [y, mo, d, h = 0, mi = 0, s = 0] = parts
  return Date.UTC(y, mo - 1, d, h, mi, s) / 1000
}

/** A "now" that isn't on any boundary. */
const now = utc(2026, 12, 20, 10, 17, 42)

describe('seriesFrom', () => {
  it.each([
    // ceil((now − span) / step) · step, as in web/src/mocks/fixtures.ts
    ['24h', utc(2026, 12, 19, 10, 20)],
    ['7d', utc(2026, 12, 13, 11)],
    ['30d', utc(2026, 11, 20, 12)],
    // 2-day steps are aligned to the epoch: 2025-12-20 and 2025-12-22 are an even number of
    // days after 1970-01-01, so the window starts at the second.
    ['1y', utc(2025, 12, 22)],
  ] as const)('matches the mock window for %s', (range, want) => {
    expect(toRfc3339(seriesFrom(SERIES_SPECS[range], now))).toBe(toRfc3339(want))
  })

  it('keeps a boundary', () => {
    const exact = utc(2026, 12, 20, 10)
    expect(seriesFrom(SERIES_SPECS['7d'], exact)).toBe(exact - 7 * DAY)
  })
})

describe('downsample', () => {
  it.each([
    ['24h', MINUTE, 288],
    ['7d', HOUR, 168],
    ['30d', HOUR, 240],
    ['1y', DAY, 182],
  ] as const)('fills the whole %s range', (range, source, want) => {
    const spec = SERIES_SPECS[range]
    const from = seriesFrom(spec, now)
    // Stored data from well before the window up to now, aligned to the source resolution.
    const start = now - spec.span - 2 * DAY
    const buckets: Bucket[] = []
    for (let t = start - (start % source); t <= now; t += source) {
      buckets.push({ start: t, total: 1, up: 1, latencySumMs: 100 })
    }
    const points = downsample(buckets, from, spec.step)
    expect(points).toHaveLength(want)
    expect(points[0]?.t).toBe(toRfc3339(from))
    const times = points.map((p) => Date.parse(p.t))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(new Set(times).size).toBe(times.length)
  })

  it('aggregates a step', () => {
    const from = utc(2026, 12, 20, 10)
    const check = (at: number, ok: boolean, latencyMs = 0): CheckResult => ({
      endpointId: 'a',
      at,
      ok,
      latencyMs,
      statusCode: 0,
      reason: '',
    })
    const checks = [
      check(from, true, 100),
      check(from + MINUTE, false, 10_000),
      check(from + 2 * MINUTE, true, 200),
      check(from + 5 * MINUTE, false), // next step: every check failed
      check(from - MINUTE, false), // before the window: dropped
    ]
    expect(downsample(bucketsOfChecks(checks), from, 5 * MINUTE)).toEqual([
      { t: toRfc3339(from), uptime: 0.6667, latencyMs: 150 },
      { t: toRfc3339(from + 5 * MINUTE), uptime: 0, latencyMs: null },
    ])
  })

  it('skips empty steps', () => {
    const from = utc(2026, 12, 20)
    const points = downsample(
      [
        { start: from, total: 1, up: 1, latencySumMs: 5 },
        { start: from + 5 * HOUR, total: 2, up: 2, latencySumMs: 10 },
        // A stored bucket with no checks (can't happen, but must not become a point).
        { start: from + 7 * HOUR, total: 0, up: 0, latencySumMs: 0 },
      ],
      from,
      HOUR,
    )
    expect(points.map((p) => p.t)).toEqual([toRfc3339(from), toRfc3339(from + 5 * HOUR)])
    expect(downsample([], from, HOUR)).toEqual([])
  })

  it('never returns more than 300 points', () => {
    const random = mulberry32(12)
    const ranges: HistoryRange[] = ['24h', '7d', '30d', '1y']
    for (let i = 0; i < 200; i++) {
      const spec = SERIES_SPECS[ranges[i % 4] ?? '24h']
      const buckets = Array.from({ length: Math.floor(random() * 5000) }, () => ({
        start: Math.floor(now - random() * (spec.span + 3 * DAY)),
        total: 1,
        up: random() < 0.5 ? 1 : 0,
        latencySumMs: 0,
      }))
      expect(downsample(buckets, seriesFrom(spec, now), spec.step).length).toBeLessThanOrEqual(300)
    }
    // Even a too-small step is capped, keeping the newest.
    const many = Array.from({ length: 1000 }, (_, j) => ({
      start: now + j * MINUTE,
      total: 1,
      up: 1,
      latencySumMs: 0,
    }))
    const points = downsample(many, now - HOUR, MINUTE)
    expect(points).toHaveLength(300)
    expect(points.at(-1)?.t).toBe(toRfc3339(now - (now % MINUTE) + 999 * MINUTE))
  })
})

/** A small seeded PRNG, so the property test is repeatable. */
function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
