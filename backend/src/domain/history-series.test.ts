import { describe, expect, it } from 'vitest'

import type { HistoryRange } from '@upcheck/contract'

import {
  bucketsFromChecks,
  downsample,
  rangeStart,
  specFor,
  type Bucket,
} from './history-series.ts'
import type { CheckResult } from './monitor.ts'
import { DAY_MS, HOUR_MS, MINUTE_MS } from './time.ts'

// A "now" that isn't on any boundary.
const now = new Date('2026-12-20T10:17:42Z')
const plus = (date: Date, ms: number) => new Date(date.getTime() + ms)

describe('rangeStart', () => {
  it.each<[HistoryRange, string]>([
    // ceil((now − span) / step) · step, as in web/src/mocks/fixtures.ts
    ['24h', '2026-12-19T10:20:00Z'],
    ['7d', '2026-12-13T11:00:00Z'],
    ['30d', '2026-11-20T12:00:00Z'],
    // 2-day steps are aligned to the epoch: 2025-12-20 and 2025-12-22 are an even number of days
    // after 1970-01-01, so the window starts at the second.
    ['1y', '2025-12-22T00:00:00Z'],
  ])('%s starts at %s', (range, want) => {
    expect(rangeStart(specFor(range), now)).toEqual(new Date(want))
  })

  it('keeps a start that is on a boundary', () => {
    const exact = new Date('2026-12-20T10:00:00Z')
    expect(rangeStart(specFor('7d'), exact)).toEqual(plus(exact, -7 * DAY_MS))
  })
})

describe('downsample', () => {
  it.each<[HistoryRange, number, number]>([
    ['24h', MINUTE_MS, 288],
    ['7d', HOUR_MS, 168],
    ['30d', HOUR_MS, 240],
    ['1y', DAY_MS, 182],
  ])('fills a full %s range (source every %d ms) with %d points', (range, sourceMs, want) => {
    const spec = specFor(range)
    const from = rangeStart(spec, now)
    // Stored data from well before the window up to now, aligned to the source resolution.
    const startMs = now.getTime() - spec.spanMs - 2 * DAY_MS
    const buckets: Bucket[] = []
    for (let t = startMs - (startMs % sourceMs); t <= now.getTime(); t += sourceMs) {
      buckets.push({ start: new Date(t), rollup: { total: 1, up: 1, latencySumMs: 100 } })
    }
    const points = downsample(buckets, from, spec.stepMs)
    expect(points).toHaveLength(want)
    expect(points[0]!.t).toBe(from.toISOString().replace('.000Z', 'Z'))
    for (let i = 1; i < points.length; i++) {
      expect(points[i]!.t > points[i - 1]!.t).toBe(true)
    }
  })

  it('aggregates a step and drops what is before the window', () => {
    const from = new Date('2026-12-20T10:00:00Z')
    const check = (minute: number, ok: boolean, latencyMs: number): CheckResult => ({
      endpointId: 'a',
      at: plus(from, minute * MINUTE_MS),
      ok,
      latencyMs,
      statusCode: ok ? 200 : 0,
      reason: ok ? '' : 'x',
    })
    const points = downsample(
      bucketsFromChecks([
        check(0, true, 100),
        check(1, false, 10_000),
        check(2, true, 200),
        check(5, false, 0), // next step: every check failed
        check(-1, false, 0), // before the window: dropped
      ]),
      from,
      5 * MINUTE_MS,
    )
    expect(points).toEqual([
      { t: '2026-12-20T10:00:00Z', uptime: 0.6667, latencyMs: 150 },
      { t: '2026-12-20T10:05:00Z', uptime: 0, latencyMs: null },
    ])
  })

  it('skips empty steps and returns an empty array for no data', () => {
    const from = new Date('2026-12-20T00:00:00Z')
    const points = downsample(
      [
        { start: from, rollup: { total: 1, up: 1, latencySumMs: 5 } },
        { start: plus(from, 5 * HOUR_MS), rollup: { total: 2, up: 2, latencySumMs: 10 } },
        // A stored bucket with no checks (can't happen, but must not become a point).
        { start: plus(from, 7 * HOUR_MS), rollup: { total: 0, up: 0, latencySumMs: 0 } },
      ],
      from,
      HOUR_MS,
    )
    expect(points.map((p) => p.t)).toEqual(['2026-12-20T00:00:00Z', '2026-12-20T05:00:00Z'])
    expect(downsample([], from, HOUR_MS)).toEqual([])
  })

  // Property: whatever the data, no range ever returns more than 300 points.
  it('never returns more than 300 points', () => {
    let seed = 1
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
    const ranges: HistoryRange[] = ['24h', '7d', '30d', '1y']
    for (let i = 0; i < 200; i++) {
      const spec = specFor(ranges[i % 4]!)
      const buckets = Array.from({ length: Math.floor(random() * 5000) }, () => ({
        start: plus(now, -Math.floor(random() * (spec.spanMs + 3 * DAY_MS))),
        rollup: { total: 1, up: Math.round(random()), latencySumMs: 0 },
      }))
      expect(downsample(buckets, rangeStart(spec, now), spec.stepMs).length).toBeLessThanOrEqual(
        300,
      )
    }
    // Even a too-small step is capped, keeping the newest.
    const many = Array.from({ length: 1000 }, (_, j) => ({
      start: plus(now, j * MINUTE_MS),
      rollup: { total: 1, up: 1, latencySumMs: 0 },
    }))
    expect(downsample(many, plus(now, -HOUR_MS), MINUTE_MS)).toHaveLength(300)
  })
})
