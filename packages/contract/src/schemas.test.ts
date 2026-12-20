import { describe, expect, it } from 'vitest'

import {
  apiErrorBodySchema,
  dailyResponseSchema,
  historyResponseSchema,
  incidentsResponseSchema,
  MAX_HISTORY_POINTS,
  statusSnapshotSchema,
} from './index.ts'

// The wire format both backends produce (the same examples as the Go contract tests).
const examples = {
  status: `{"generatedAt":"2026-12-20T10:30:15Z","overall":"degraded","endpoints":[{"id":"immich","name":"Immich","group":"Media","status":"down","since":"2026-12-20T10:30:15Z","lastCheckedAt":"2026-12-20T10:30:15Z","latencyMs":123,"uptime24h":0.9993}]}`,
  history: `{"endpointId":"immich","range":"24h","resolution":"raw","points":[{"t":"2026-12-20T10:30:15Z","uptime":1,"latencyMs":85},{"t":"2026-12-20T10:30:15Z","uptime":0,"latencyMs":null}]}`,
  daily: `{"endpoints":[{"id":"immich","days":[{"date":"2026-12-19","uptime":null},{"date":"2026-12-20","uptime":0.75}]}]}`,
  incidents: `{"incidents":[{"endpointId":"immich","startedAt":"2026-12-20T10:30:15Z","endedAt":null,"durationSec":null,"reason":"Connection refused"},{"endpointId":"immich","startedAt":"2026-12-20T10:30:15Z","endedAt":"2026-12-20T10:35:05Z","durationSec":290,"reason":"HTTP 502 Bad Gateway"}]}`,
  error: `{"error":{"code":"invalid_parameter","message":"range must be one of 24h, 7d, 30d, 1y"}}`,
}

describe('contract schemas', () => {
  it('accept the wire format and keep its field order', () => {
    const pairs = [
      [statusSnapshotSchema, examples.status],
      [historyResponseSchema, examples.history],
      [dailyResponseSchema, examples.daily],
      [incidentsResponseSchema, examples.incidents],
      [apiErrorBodySchema, examples.error],
    ] as const
    for (const [schema, json] of pairs) {
      expect(JSON.stringify(schema.parse(JSON.parse(json)))).toBe(json)
    }
  })

  it('reject what the contract rules out', () => {
    const point = { t: '2026-12-20T10:30:15Z', uptime: 1, latencyMs: 1 }
    const history = { endpointId: 'a', range: '24h', resolution: 'raw' }
    expect(
      historyResponseSchema.safeParse({
        ...history,
        points: Array.from({ length: MAX_HISTORY_POINTS + 1 }, () => point),
      }).success,
    ).toBe(false)
    expect(
      historyResponseSchema.safeParse({ ...history, points: [{ ...point, uptime: 1.5 }] }).success,
    ).toBe(false)
    expect(historyResponseSchema.safeParse({ ...history, range: '2d', points: [] }).success).toBe(
      false,
    )
    expect(
      dailyResponseSchema.safeParse({
        endpoints: [{ id: 'a', days: [{ date: 'today', uptime: 1 }] }],
      }).success,
    ).toBe(false)
  })
})
