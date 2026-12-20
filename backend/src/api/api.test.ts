import { Logger } from '@nestjs/common'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import {
  type ApiErrorBody,
  type DailyResponse,
  type HistoryResponse,
  type IncidentsResponse,
  apiErrorBodySchema,
} from '@upcheck/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CheckResult, Incident } from '../domain/monitor.ts'
import {
  DAY_MS,
  HOUR_MS,
  MINUTE_MS,
  addDays,
  addMs,
  dayOf,
  hourStart,
  truncateToSecond,
} from '../domain/time.ts'
import { MemoryStore } from '../store/memory/memory-store.ts'
import type { StoreReader } from '../store/store-reader.ts'
import type { Bulk, DatedRollup, TimedRollup } from '../store/store.types.ts'
import { CacheControl } from './json-reply.ts'
import { TEST_NOW, createTestApiApp } from './testing/test-api-app.ts'

const NOW = TEST_NOW

const apps: NestFastifyApplication[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

/** The API with an in-memory store holding `bulk` (or the given reader), at TEST_NOW. */
async function api(bulk: Bulk = {}, reader?: StoreReader) {
  const app = await createTestApiApp(bulk, reader)
  apps.push(app)
  return {
    request: (method: 'GET' | 'HEAD' | 'POST', url: string, body?: string) =>
      app.inject({ method, url, body }),
    get: (url: string) => app.inject({ method: 'GET', url }),
  }
}

describe('errors', () => {
  it.each([
    ['/api/history?range=24h', 400, 'invalid_parameter', 'ep is required'],
    ['/api/history?ep=&range=24h', 400, 'invalid_parameter', 'ep is required'],
    ['/api/history?ep=a', 400, 'invalid_parameter', 'range must be one of 24h, 7d, 30d, 1y'],
    [
      '/api/history?ep=a&range=2d',
      400,
      'invalid_parameter',
      'range must be one of 24h, 7d, 30d, 1y',
    ],
    [
      '/api/history?ep=nope&range=2d',
      400,
      'invalid_parameter',
      'range must be one of 24h, 7d, 30d, 1y',
    ],
    ['/api/history?ep=nope&range=24h', 404, 'endpoint_not_found', 'unknown endpoint "nope"'],
    ['/api/daily?days=abc', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=0', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=91', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=%2B5', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=-1', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    ['/api/daily?days=1.5', 400, 'invalid_parameter', 'days must be between 1 and 90'],
    [
      '/api/daily?days=99999999999999999999',
      400,
      'invalid_parameter',
      'days must be between 1 and 90',
    ],
    ['/api/incidents?limit=0', 400, 'invalid_parameter', 'limit must be between 1 and 100'],
    ['/api/incidents?limit=101', 400, 'invalid_parameter', 'limit must be between 1 and 100'],
    ['/api/incidents?ep=nope', 404, 'endpoint_not_found', 'unknown endpoint "nope"'],
    ['/api/incidents?ep=', 404, 'endpoint_not_found', 'unknown endpoint'],
    ['/api/x', 404, 'not_found', 'no such API route'],
    ['/api', 404, 'not_found', 'no such API route'],
    ['/', 404, 'not_found', 'no such API route'],
    ['/status.json', 404, 'not_found', 'no such API route'],
    ['/api/daily/', 404, 'not_found', 'no such API route'],
  ])('%s is %i %s', async (url, status, code, message) => {
    const response = await (await api()).get(url)
    expect(response.statusCode).toBe(status)
    expect(response.json()).toEqual({ error: { code, message } } satisfies ApiErrorBody)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['content-type']).toBe('application/json')
    expect(response.headers['x-content-type-options']).toBe('nosniff')
  })

  it("doesn't echo arbitrary input in an unknown endpoint's message", async () => {
    const { get } = await api()
    expect((await get('/api/history?range=24h&ep=%3Cscript%3E')).json()).toEqual({
      error: { code: 'endpoint_not_found', message: 'unknown endpoint' },
    })
  })

  it('reads the query like Go: first value, "+" as space, bad pairs dropped', async () => {
    const { get } = await api()
    expect((await get('/api/daily?days=2&days=abc')).statusCode).toBe(200)
    expect((await get('/api/daily?days=%zz&x=1')).statusCode).toBe(200) // the bad pair is dropped
    expect((await get('/api/daily?days=2;x=1')).statusCode).toBe(200) // so is a pair with ";"
    expect((await get('/api/history?range=24h&ep=a+b')).json()).toEqual({
      error: { code: 'endpoint_not_found', message: 'unknown endpoint' },
    })
  })

  it('hides the details of internal errors, and logs them', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const failing = Object.assign(new MemoryStore(), {
      incidents: () =>
        Promise.reject(new Error('ProvisionedThroughputExceededException: secret detail')),
      hourlyRollups: () => {
        throw new Error('boom')
      },
    })
    const { get } = await api({}, failing)
    for (const url of ['/api/incidents', '/api/history?ep=a&range=7d']) {
      const response = await get(url)
      expect(response.statusCode).toBe(500)
      expect(response.json()).toEqual({
        error: { code: 'internal_error', message: 'internal error' },
      })
    }
    const messages = JSON.stringify(logged.mock.calls)
    expect(messages).toContain('secret detail')
    expect(messages).toContain('boom')
  })
})

describe('methods', () => {
  it('answers another method on a known path with 405', async () => {
    const response = await (await api()).request('POST', '/api/daily', '{}')
    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('GET, HEAD')
    expect(apiErrorBodySchema.parse(response.json()).error.code).toBe('method_not_allowed')
  })

  it('answers HEAD like GET, without the body', async () => {
    const response = await (await api()).request('HEAD', '/api/daily?days=3')
    expect(response.statusCode).toBe(200)
    expect(response.body).toBe('')
    expect(Number(response.headers['content-length'])).toBeGreaterThan(0)
    expect(response.headers['cache-control']).toBe(CacheControl.daily)
  })
})

it('returns empty arrays, not nulls', async () => {
  const { get } = await api()
  expect((await get('/api/history?ep=a&range=24h')).body).toContain('"points":[]')
  expect((await get('/api/incidents')).body).toBe('{"incidents":[]}')
  expect((await get('/api/daily?days=1')).body).toBe(
    '{"endpoints":[{"id":"a","days":[{"date":"2026-12-20","uptime":null}]},{"id":"b","days":[{"date":"2026-12-20","uptime":null}]}]}',
  )
})

describe('history', () => {
  async function seeded() {
    const checks: CheckResult[] = []
    for (let at = addMs(NOW, -25 * HOUR_MS); at < NOW; at = addMs(at, MINUTE_MS)) {
      const ok = at.getUTCMinutes() % 10 !== 0 // one failure every 10 minutes
      checks.push({
        endpointId: 'a',
        at: truncateToSecond(at),
        ok,
        latencyMs: 100,
        statusCode: 0,
        reason: '',
      })
    }
    const hourly: TimedRollup[] = []
    for (let hour = hourStart(addMs(NOW, -31 * DAY_MS)); hour <= NOW; hour = addMs(hour, HOUR_MS)) {
      hourly.push({ start: hour, rollup: { total: 60, up: 60, latencySumMs: 60 * 80 } })
    }
    const daily: DatedRollup[] = []
    for (let day = new Date('2025-12-15T10:17:30Z'); day <= NOW; day = addDays(day, 1)) {
      daily.push({ date: dayOf(day), rollup: { total: 1440, up: 1440, latencySumMs: 1440 * 90 } })
    }
    return api({ checks, hourly: { a: hourly }, daily: { a: daily } })
  }

  it.each([
    // ceil((now − span) / step) · step, and every step up to now has data.
    {
      range: '24h',
      resolution: 'raw',
      points: 288,
      first: '2026-12-19T10:20:00Z',
      step: 5 * MINUTE_MS,
    },
    { range: '7d', resolution: 'hour', points: 168, first: '2026-12-13T11:00:00Z', step: HOUR_MS },
    {
      range: '30d',
      resolution: 'hour',
      points: 240,
      first: '2026-11-20T12:00:00Z',
      step: 3 * HOUR_MS,
    },
    {
      range: '1y',
      resolution: 'day',
      points: 182,
      first: '2025-12-22T00:00:00Z',
      step: 2 * DAY_MS,
    }, // epoch-aligned 2-day steps
  ])('builds $range from $resolution data', async ({ range, resolution, points, first, step }) => {
    const response = await (await seeded()).get(`/api/history?ep=a&range=${range}`)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe(CacheControl.history)
    expect(response.headers['content-type']).toBe('application/json')
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    const body = response.json<HistoryResponse>()
    expect(body).toMatchObject({ endpointId: 'a', range, resolution })
    expect(body.points).toHaveLength(points)
    expect(body.points[0]?.t).toBe(first)
    const times = body.points.map((point) => Date.parse(point.t))
    expect(times.slice(1).map((t, i) => t - (times[i] ?? 0))).toEqual(Array(points - 1).fill(step))
  })

  it('puts one failure in five checks into a 24h point', async () => {
    const body = (await (await seeded()).get('/api/history?ep=a&range=24h')).json<HistoryResponse>()
    expect(body.points.at(-4)).toEqual({ t: '2026-12-20T10:00:00Z', uptime: 0.8, latencyMs: 100 }) // 10:00–10:05
  })

  it('has no latency when every check failed', async () => {
    const { get } = await api({
      checks: [
        {
          endpointId: 'a',
          at: truncateToSecond(addMs(NOW, -MINUTE_MS)),
          ok: false,
          latencyMs: 10_000,
          statusCode: 0,
          reason: '',
        },
      ],
    })
    expect((await get('/api/history?ep=a&range=24h')).body).toContain('"uptime":0,"latencyMs":null')
  })
})

it('returns daily uptime per endpoint, null for days without checks', async () => {
  const { get } = await api({
    daily: {
      a: [
        { date: '2026-12-17', rollup: { total: 1, up: 1, latencySumMs: 0 } }, // before the window
        { date: '2026-12-18', rollup: { total: 1440, up: 1439, latencySumMs: 0 } },
        { date: '2026-12-20', rollup: { total: 617, up: 617, latencySumMs: 0 } },
      ],
      retired: [{ date: '2026-12-20', rollup: { total: 1, up: 1, latencySumMs: 0 } }],
    },
  })
  const response = await get('/api/daily?days=3')
  expect(response.headers['cache-control']).toBe(CacheControl.daily)
  const body = response.json<DailyResponse>()
  expect(body.endpoints.map((entry) => entry.id)).toEqual(['a', 'b'])
  expect(body.endpoints[0]?.days).toEqual([
    { date: '2026-12-18', uptime: 0.9993 },
    { date: '2026-12-19', uptime: null },
    { date: '2026-12-20', uptime: 1 },
  ])
  const defaults = (await get('/api/daily')).json<DailyResponse>()
  expect(defaults.endpoints[0]?.days).toHaveLength(90)
  expect(defaults.endpoints[0]?.days[0]?.date).toBe('2026-09-22')
})

it('returns the latest incidents, with durations', async () => {
  const minutesAgo = (minutes: number) => truncateToSecond(addMs(NOW, -minutes * MINUTE_MS))
  const incidents: Incident[] = [
    {
      endpointId: 'a',
      startedAt: minutesAgo(90),
      endedAt: minutesAgo(50),
      reason: 'HTTP 502 Bad Gateway',
    },
    { endpointId: 'b', startedAt: minutesAgo(30), endedAt: null, reason: 'Connection refused' },
    {
      endpointId: 'a',
      startedAt: minutesAgo(2000),
      endedAt: minutesAgo(1990),
      reason: 'Timed out after 10s',
    },
  ]
  const { get } = await api({ incidents })
  const response = await get('/api/incidents?limit=2')
  expect(response.headers['cache-control']).toBe(CacheControl.incidents)
  expect(response.json<IncidentsResponse>().incidents).toEqual([
    {
      endpointId: 'b',
      startedAt: '2026-12-20T09:47:30Z',
      endedAt: null,
      durationSec: null,
      reason: 'Connection refused',
    },
    {
      endpointId: 'a',
      startedAt: '2026-12-20T08:47:30Z',
      endedAt: '2026-12-20T09:27:30Z',
      durationSec: 40 * 60,
      reason: 'HTTP 502 Bad Gateway',
    },
  ])
  const ofA = (await get('/api/incidents?ep=a')).json<IncidentsResponse>().incidents
  expect(ofA.map((incident) => incident.reason)).toEqual([
    'HTTP 502 Bad Gateway',
    'Timed out after 10s',
  ])
})
