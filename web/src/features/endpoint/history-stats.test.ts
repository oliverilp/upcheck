import { describe, expect, it } from 'vitest'

import type { Incident } from '@upcheck/contract'
import {
  buildEvents,
  latencyStats,
  monitoringStartDay,
  rangeUptime,
} from '@/features/endpoint/history-stats'

describe('latencyStats', () => {
  it('ignores points without latency', () => {
    expect(
      latencyStats([
        { t: 'a', uptime: 1, latencyMs: 100 },
        { t: 'b', uptime: 0, latencyMs: null },
        { t: 'c', uptime: 1, latencyMs: 50 },
      ]),
    ).toEqual({ avg: 75, min: 50, max: 100 })
  })
  it('returns null without any latency', () => {
    expect(latencyStats([{ t: 'a', uptime: 0, latencyMs: null }])).toBeNull()
    expect(latencyStats([])).toBeNull()
  })
})

describe('rangeUptime', () => {
  it('averages the buckets', () => {
    expect(
      rangeUptime([
        { t: 'a', uptime: 1, latencyMs: 1 },
        { t: 'b', uptime: 0.5, latencyMs: 1 },
      ]),
    ).toBe(0.75)
    expect(rangeUptime([])).toBeNull()
  })
})

describe('monitoringStartDay', () => {
  it('is the first day with data, unless that is the start of the window', () => {
    expect(
      monitoringStartDay([
        { date: '2026-12-18', uptime: null },
        { date: '2026-12-19', uptime: 1 },
        { date: '2026-12-20', uptime: 1 },
      ]),
    ).toBe('2026-12-19')
    expect(monitoringStartDay([{ date: '2026-12-20', uptime: 1 }])).toBeUndefined()
    expect(monitoringStartDay([{ date: '2026-12-20', uptime: null }])).toBeUndefined()
  })
})

describe('buildEvents', () => {
  const incidents: Incident[] = [
    {
      endpointId: 'x',
      startedAt: '2026-12-20T11:00:00Z',
      endedAt: null,
      durationSec: null,
      reason: 'HTTP 502',
    },
    {
      endpointId: 'x',
      startedAt: '2026-12-01T10:00:00Z',
      endedAt: '2026-12-01T10:05:00Z',
      durationSec: 300,
      reason: 'Timeout',
    },
  ]

  it('lists outages and recoveries newest first, then when monitoring started', () => {
    expect(buildEvents(incidents, '2026-11-01')).toEqual([
      { kind: 'down', at: '2026-12-20T11:00:00Z', reason: 'HTTP 502', ongoing: true },
      { kind: 'recovered', at: '2026-12-01T10:05:00Z', durationSec: 300 },
      { kind: 'down', at: '2026-12-01T10:00:00Z', reason: 'Timeout', ongoing: false },
      { kind: 'started', day: '2026-11-01' },
    ])
  })

  it('keeps a zero-length recovery above its outage', () => {
    const events = buildEvents([
      {
        endpointId: 'x',
        startedAt: '2026-12-01T10:00:00Z',
        endedAt: '2026-12-01T10:00:00Z',
        durationSec: 0,
        reason: 'Blip',
      },
    ])
    expect(events.map((e) => e.kind)).toEqual(['recovered', 'down'])
  })

  it('is empty without incidents or a start day', () => {
    expect(buildEvents([])).toEqual([])
  })
})
