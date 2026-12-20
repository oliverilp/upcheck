import { describe, expect, it } from 'vitest'
import type * as z from 'zod/mini'

import {
  apiErrorBodySchema,
  dailyQuerySchema,
  dailyResponseSchema,
  historyQuerySchema,
  historyResponseSchema,
  incidentsQuerySchema,
  incidentsResponseSchema,
  statusSnapshotSchema,
} from './index.ts'

// JSON as the backend writes it.
// Parsing and serialising again must give the same JSON: the schemas know every field.
const wireFormat: [string, z.ZodMiniType, string][] = [
  [
    'status snapshot',
    statusSnapshotSchema,
    '{"generatedAt":"2026-12-20T10:30:15Z","overall":"degraded","site":{"title":"Example Status","description":"Uptime of Example services.","logoUrl":"/logo.svg"},"endpoints":[{"id":"website","name":"Website","group":"Public","status":"down","since":"2026-12-20T10:30:15Z","lastCheckedAt":"2026-12-20T10:30:15Z","latencyMs":123,"uptime24h":0.9993}]}',
  ],
  [
    'empty snapshot',
    statusSnapshotSchema,
    '{"generatedAt":"2026-12-20T10:30:15Z","overall":"operational","site":{"title":"upcheck","description":"","logoUrl":null},"endpoints":[]}',
  ],
  [
    'history with a null latency',
    historyResponseSchema,
    '{"endpointId":"website","range":"24h","resolution":"raw","points":[{"t":"2026-12-20T10:30:15Z","uptime":1,"latencyMs":85},{"t":"2026-12-20T10:30:15Z","uptime":0,"latencyMs":null}]}',
  ],
  [
    'daily with a day without data',
    dailyResponseSchema,
    '{"endpoints":[{"id":"website","days":[{"date":"2026-12-19","uptime":null},{"date":"2026-12-20","uptime":0.75}]}]}',
  ],
  [
    'ongoing and closed incidents',
    incidentsResponseSchema,
    '{"incidents":[{"endpointId":"website","startedAt":"2026-12-20T10:30:15Z","endedAt":null,"durationSec":null,"reason":"Connection refused"},{"endpointId":"website","startedAt":"2026-12-20T10:30:15Z","endedAt":"2026-12-20T10:35:05Z","durationSec":290,"reason":"HTTP 502 Bad Gateway"}]}',
  ],
  ['no incidents', incidentsResponseSchema, '{"incidents":[]}'],
  [
    'error body',
    apiErrorBodySchema,
    '{"error":{"code":"invalid_parameter","message":"range must be one of 24h, 7d, 30d, 1y"}}',
  ],
]

describe('wire format', () => {
  it.each(wireFormat)('%s round-trips', (_name, schema, json) => {
    const parsed = schema.safeParse(JSON.parse(json))
    expect(parsed.success).toBe(true)
    expect(JSON.stringify(parsed.data)).toBe(json)
  })

  it('rejects a history response with more than 300 points', () => {
    const point = { t: '2026-12-20T10:30:15Z', uptime: 1, latencyMs: 1 }
    const body = {
      endpointId: 'a',
      range: '24h',
      resolution: 'raw',
      points: Array(301).fill(point),
    }
    expect(historyResponseSchema.safeParse(body).success).toBe(false)
  })
})

/** The first issue's message, or the parsed value. */
function parse(schema: z.ZodMiniType, query: Record<string, string>) {
  const result = schema.safeParse(query)
  return result.success ? result.data : result.error.issues[0]?.message
}

describe('history query', () => {
  it('checks ep before range', () => {
    expect(parse(historyQuerySchema, { range: '24h' })).toBe('ep is required')
    expect(parse(historyQuerySchema, { ep: '', range: '24h' })).toBe('ep is required')
    expect(parse(historyQuerySchema, {})).toBe('ep is required')
    expect(parse(historyQuerySchema, { ep: 'a' })).toBe('range must be one of 24h, 7d, 30d, 1y')
    expect(parse(historyQuerySchema, { ep: 'a', range: '2d' })).toBe(
      'range must be one of 24h, 7d, 30d, 1y',
    )
    expect(parse(historyQuerySchema, { ep: 'a', range: '1y' })).toEqual({ ep: 'a', range: '1y' })
  })
})

describe('bounded whole-number parameters', () => {
  it.each(['abc', '0', '91', '+5', '-1', '', '1.5', ' 5', '0x10', '99999999999999999999'])(
    'days=%j is invalid',
    (days) => {
      expect(parse(dailyQuerySchema, { days })).toBe('days must be between 1 and 90')
    },
  )

  it('accepts digits in range and defaults when absent', () => {
    expect(parse(dailyQuerySchema, { days: '1' })).toEqual({ days: 1 })
    expect(parse(dailyQuerySchema, { days: '090' })).toEqual({ days: 90 })
    expect(parse(dailyQuerySchema, {})).toEqual({ days: 90 })
    expect(parse(incidentsQuerySchema, {})).toEqual({ limit: 20 })
    expect(parse(incidentsQuerySchema, { limit: '100', ep: '' })).toEqual({ limit: 100, ep: '' })
    expect(parse(incidentsQuerySchema, { limit: '101' })).toBe('limit must be between 1 and 100')
  })
})
