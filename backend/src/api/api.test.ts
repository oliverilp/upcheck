import { PassThrough } from 'node:stream'

import { streamHandle } from '@hono/aws-lambda'
import {
  apiErrorBodySchema,
  dailyResponseSchema,
  historyResponseSchema,
  incidentsResponseSchema,
} from '@upcheck/contract'
import { afterEach, describe, expect, it } from 'vitest'

import type { CheckResult, Incident } from '../domain/index.ts'
import { DAY, HOUR, MINUTE, startOfHour, toRfc3339, utcDate } from '../shared/index.ts'
import { createMemoryStore, type Bulk, type StoreReader, type TimedRollup } from '../store/index.ts'
import { createRecordingLogger, testConfig } from '../testing/index.ts'

import { CACHE, createApi } from './index.ts'

/** Mid-hour, so the windows have a partial last bucket. */
const now = Date.UTC(2026, 11, 20, 10, 17, 30) / 1000
const config = testConfig(['a', 'b'])
const emptyBulk: Bulk = {
  checks: [],
  hourly: new Map(),
  daily: new Map(),
  states: [],
  incidents: [],
}

async function api(bulk: Partial<Bulk> = {}, store?: StoreReader) {
  const memory = createMemoryStore()
  await memory.load({ ...emptyBulk, ...bulk })
  const logger = createRecordingLogger()
  const app = createApi({
    config,
    store: store ?? memory,
    clock: () => new Date(now * 1000),
    logger,
  })
  return { app, logger }
}

async function json<T>(response: Response, schema: { parse(value: unknown): T }): Promise<T> {
  return schema.parse(await response.json())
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
    ], // range first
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
    ['/api/history/', 404, 'not_found', 'no such API route'],
    ['/', 404, 'not_found', 'no such API route'],
    ['/status.json', 404, 'not_found', 'no such API route'],
  ])('%s is %d %s', async (target, status, code, message) => {
    const { app } = await api()
    const response = await app.request(target)
    expect(response.status).toBe(status)
    expect(await json(response, apiErrorBodySchema)).toEqual({ error: { code, message } })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Content-Type')).toBe('application/json')
  })

  it("don't echo arbitrary input", async () => {
    const { app } = await api()
    const body = await json(
      await app.request('/api/history?range=24h&ep=%3Cscript%3E'),
      apiErrorBodySchema,
    )
    expect(body.error.message).toBe('unknown endpoint')
  })

  it('take the first of a repeated parameter, like Go', async () => {
    const { app } = await api()
    const response = await app.request('/api/daily?days=2&days=abc')
    expect(response.status).toBe(200)
    expect((await json(response, dailyResponseSchema)).endpoints[0]?.days).toHaveLength(2)
  })
})

describe('methods', () => {
  it('answer anything but GET and HEAD with 405', async () => {
    const { app } = await api()
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
      const response = await app.request('/api/daily', {
        method,
        body: method === 'POST' ? '{}' : null,
      })
      expect(response.status).toBe(405)
      expect(response.headers.get('Allow')).toBe('GET, HEAD')
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect((await json(response, apiErrorBodySchema)).error.code).toBe('method_not_allowed')
    }
    // An unknown route is a 404 whatever the method.
    expect((await app.request('/api/nope', { method: 'POST' })).status).toBe(404)
  })

  it('answer HEAD like GET without the body', async () => {
    const { app } = await api()
    const get = await app.request('/api/daily?days=3')
    const head = await app.request('/api/daily?days=3', { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    expect(head.headers.get('Content-Length')).toBe(String((await get.text()).length))
    expect(head.headers.get('Cache-Control')).toBe(CACHE.daily)
  })
})

describe('empty responses', () => {
  it.each([
    ['/api/history?ep=a&range=24h', '"points":[]'],
    ['/api/incidents', '{"incidents":[]}'],
    [
      '/api/daily?days=1',
      '{"endpoints":[{"id":"a","days":[{"date":"2026-12-20","uptime":null}]},{"id":"b","days":[{"date":"2026-12-20","uptime":null}]}]}',
    ],
  ])('%s uses empty arrays', async (target, want) => {
    const { app } = await api()
    const response = await app.request(target)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(want)
  })
})

describe('history', () => {
  it('builds every range', async () => {
    const checks: CheckResult[] = []
    for (let at = now - 25 * HOUR; at < now; at += MINUTE) {
      const ok = Math.floor(at / MINUTE) % 10 !== 0 // one failure every 10 minutes
      checks.push({ endpointId: 'a', at, ok, latencyMs: 100, statusCode: 0, reason: '' })
    }
    const hourly: TimedRollup[] = []
    for (let h = startOfHour(now - 31 * DAY); h <= now; h += HOUR) {
      hourly.push({ start: h, total: 60, up: 60, latencySumMs: 60 * 80 })
    }
    const daily = []
    for (let d = now - 370 * DAY; d <= now; d += DAY) {
      daily.push({ date: utcDate(d), total: 1440, up: 1440, latencySumMs: 1440 * 90 })
    }
    const { app } = await api({
      checks,
      hourly: new Map([['a', hourly]]),
      daily: new Map([['a', daily]]),
    })

    for (const [range, resolution, count, first, step] of [
      // ceil((now−span)/step)·step, and every step up to now has data.
      ['24h', 'raw', 288, '2026-12-19T10:20:00Z', 5 * MINUTE],
      ['7d', 'hour', 168, '2026-12-13T11:00:00Z', HOUR],
      ['30d', 'hour', 240, '2026-11-20T12:00:00Z', 3 * HOUR],
      ['1y', 'day', 182, '2025-12-22T00:00:00Z', 2 * DAY], // epoch-aligned 2-day steps
    ] as const) {
      const response = await app.request(`/api/history?ep=a&range=${range}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe(CACHE.history)
      const body = await json(response, historyResponseSchema)
      expect(body).toMatchObject({ endpointId: 'a', range, resolution })
      expect(body.points).toHaveLength(count)
      expect(body.points[0]?.t).toBe(first)
      const gaps = body.points
        .slice(1)
        .map((p, i) => (Date.parse(p.t) - Date.parse(body.points[i]?.t ?? '')) / 1000)
      expect(new Set(gaps)).toEqual(new Set([step]))
    }

    // A 24h point covering one failure in five checks.
    const body = await json(await app.request('/api/history?ep=a&range=24h'), historyResponseSchema)
    expect(body.points.at(-4)).toEqual({ t: '2026-12-20T10:00:00Z', uptime: 0.8, latencyMs: 100 })
  })

  it('has a null latency when every check failed', async () => {
    const failed: CheckResult = {
      endpointId: 'a',
      at: now - MINUTE,
      ok: false,
      latencyMs: 10_000,
      statusCode: 0,
      reason: 'x',
    }
    const { app } = await api({ checks: [failed] })
    expect(await (await app.request('/api/history?ep=a&range=24h')).text()).toContain(
      '"uptime":0,"latencyMs":null',
    )
  })
})

describe('daily', () => {
  it('fills the days of every endpoint', async () => {
    const { app } = await api({
      daily: new Map([
        [
          'a',
          [
            { date: '2026-12-17', total: 1, up: 1, latencySumMs: 0 }, // before the window
            { date: '2026-12-18', total: 1440, up: 1439, latencySumMs: 0 },
            { date: '2026-12-20', total: 617, up: 617, latencySumMs: 0 },
          ],
        ],
        ['retired', [{ date: '2026-12-20', total: 1, up: 1, latencySumMs: 0 }]],
      ]),
    })
    const response = await app.request('/api/daily?days=3')
    expect(response.headers.get('Cache-Control')).toBe(CACHE.daily)
    const body = await json(response, dailyResponseSchema)
    expect(body.endpoints.map((e) => e.id)).toEqual(['a', 'b'])
    expect(JSON.stringify(body.endpoints[0]?.days)).toBe(
      '[{"date":"2026-12-18","uptime":0.9993},{"date":"2026-12-19","uptime":null},{"date":"2026-12-20","uptime":1}]',
    )
    const defaults = await json(await app.request('/api/daily'), dailyResponseSchema)
    expect(defaults.endpoints[0]?.days).toHaveLength(90)
    expect(defaults.endpoints[0]?.days[0]?.date).toBe('2026-09-22')
  })
})

describe('incidents', () => {
  it('lists the latest, newest first', async () => {
    const at = (minutesAgo: number) => now - minutesAgo * MINUTE
    const incidents: Incident[] = [
      { endpointId: 'a', startedAt: at(90), endedAt: at(50), reason: 'HTTP 502 Bad Gateway' },
      { endpointId: 'b', startedAt: at(30), reason: 'Connection refused' },
      { endpointId: 'a', startedAt: at(2000), endedAt: at(1990), reason: 'Timed out after 10s' },
    ]
    const { app } = await api({ incidents })
    const response = await app.request('/api/incidents?limit=2')
    expect(response.headers.get('Cache-Control')).toBe(CACHE.incidents)
    expect((await json(response, incidentsResponseSchema)).incidents).toEqual([
      {
        endpointId: 'b',
        startedAt: toRfc3339(at(30)),
        endedAt: null,
        durationSec: null,
        reason: 'Connection refused',
      },
      {
        endpointId: 'a',
        startedAt: toRfc3339(at(90)),
        endedAt: toRfc3339(at(50)),
        durationSec: 40 * 60,
        reason: 'HTTP 502 Bad Gateway',
      },
    ])
    const onlyA = await json(await app.request('/api/incidents?ep=a'), incidentsResponseSchema)
    expect(onlyA.incidents.map((i) => i.reason)).toEqual([
      'HTTP 502 Bad Gateway',
      'Timed out after 10s',
    ])
  })
})

describe('internal errors', () => {
  it('hide the details and log them', async () => {
    const memory = createMemoryStore()
    const failing: StoreReader = {
      ...memory,
      incidents: () =>
        Promise.reject(new Error('ProvisionedThroughputExceededException: secret detail')),
      hourlyRollups: () => {
        throw new Error('boom')
      },
    }
    const { app, logger } = await api({}, failing)
    for (const target of ['/api/incidents', '/api/history?ep=a&range=7d']) {
      const response = await app.request(target)
      const text = await response.text()
      expect(response.status).toBe(500)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(apiErrorBodySchema.parse(JSON.parse(text))).toEqual({
        error: { code: 'internal_error', message: 'internal error' },
      })
      expect(text).not.toMatch(/secret|boom/)
    }
    expect(logger.lines.map((l) => l.attributes)).toEqual([
      { path: '/api/incidents', error: 'ProvisionedThroughputExceededException: secret detail' },
      { path: '/api/history', error: 'boom' },
    ])
  })
})

describe('the Lambda function URL adapter', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'awslambda')
  })

  /** What the Lambda runtime gives a RESPONSE_STREAM handler, recorded. */
  function fakeRuntime() {
    const responses: { metadata: unknown; body: string }[] = []
    const awslambda = {
      streamifyResponse: (handler: unknown) => handler,
      HttpResponseStream: {
        from: (stream: PassThrough, metadata: unknown) => {
          const chunks: Buffer[] = []
          stream.on('data', (chunk: Buffer) => chunks.push(chunk))
          stream.on('end', () =>
            responses.push({ metadata, body: Buffer.concat(chunks).toString() }),
          )
          return stream
        },
      },
    }
    return { awslambda, responses }
  }

  it('serves the same app', async () => {
    const end = now - HOUR
    const { app } = await api({
      incidents: [{ endpointId: 'a', startedAt: end - MINUTE, endedAt: end, reason: 'x' }],
    })
    const runtime = fakeRuntime()
    Object.assign(globalThis, { awslambda: runtime.awslambda })
    const handler = streamHandle(app) as unknown as (
      event: unknown,
      stream: PassThrough,
      context: unknown,
    ) => Promise<void>

    for (const [path, query, status, cache, contains] of [
      ['/api/incidents', 'limit=5&ep=a', 200, CACHE.incidents, '"durationSec":60'],
      ['/api/daily', 'days=abc', 400, 'no-store', '"code":"invalid_parameter"'],
      ['/api/nope', '', 404, 'no-store', '"code":"not_found"'],
    ] as const) {
      const stream = new PassThrough()
      await handler(
        {
          version: '2.0',
          rawPath: path,
          rawQueryString: query,
          headers: { accept: 'application/json', host: 'abc.lambda-url.eu-north-1.on.aws' },
          requestContext: { http: { method: 'GET', path, sourceIp: '203.0.113.9' } },
          isBase64Encoded: false,
        },
        stream,
        {},
      )
      await new Promise((resolve) => setImmediate(resolve))
      const response = runtime.responses.at(-1)
      expect(response?.metadata).toMatchObject({
        statusCode: status,
        headers: { 'cache-control': cache, 'content-type': 'application/json' },
      })
      expect(response?.body).toContain(contains)
    }
    expect(runtime.responses).toHaveLength(3)
  })
})
