import { statusSnapshotSchema, type StatusSnapshot } from '@upcheck/contract'
import { describe, expect, it } from 'vitest'

import type { Config } from '../config/index.ts'
import { incidentDuration, type EndpointState, type Transition } from '../domain/index.ts'
import { NotifierError, type Notifier } from '../notify/index.ts'
import { HOUR, MINUTE, toRfc3339 } from '../shared/index.ts'
import { createMemoryStore, type CheckerStore, type Store } from '../store/index.ts'
import {
  createRecordingLogger,
  createRecordingNotifier,
  createRecordingPublisher,
  createScriptedProber,
  testConfig,
} from '../testing/index.ts'

import { buildSnapshot, runChecker, type CheckerDeps } from './index.ts'

const t0 = Date.UTC(2026, 11, 20, 10) / 1000

/** A checker on fakes whose clock moves on a minute after every run. */
function harness(
  ids: string[],
  plan: Record<string, string[]> = {},
  config: Config = testConfig(ids),
) {
  const store = createMemoryStore()
  const publisher = createRecordingPublisher()
  const notifier = createRecordingNotifier()
  const clock = { now: t0 }
  const waits: number[] = []
  const deps: CheckerDeps = {
    config,
    store,
    prober: createScriptedProber(plan),
    publisher,
    notifier,
    clock: () => new Date(clock.now * 1000),
    sleep: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
    logger: createRecordingLogger(),
  }
  const h = {
    store,
    publisher,
    notifier,
    clock,
    waits,
    deps,
    async run(overrides: Partial<CheckerDeps> = {}) {
      const result = await runChecker({ ...deps, ...overrides })
      clock.now += MINUTE
      return result
    },
    async mustRun() {
      const result = await h.run()
      if (result.error) throw result.error
      return result.report
    },
    snapshot(): StatusSnapshot {
      const last = publisher.published.at(-1)
      if (last === undefined) throw new Error('nothing published')
      return statusSnapshotSchema.parse(JSON.parse(last))
    },
  }
  return h
}

const throttled = new Error('ProvisionedThroughputExceededException')

describe('runChecker', () => {
  it('is silent on the first run', async () => {
    const h = harness(['a', 'b'])
    const report = await h.mustRun()
    expect(report.transitions).toEqual([])
    expect(h.notifier.alerts).toEqual([])
    const snapshot = h.snapshot()
    expect(snapshot.overall).toBe('operational')
    expect(snapshot.endpoints).toHaveLength(2)
    expect(snapshot.endpoints[0]).toEqual({
      id: 'a',
      name: 'A',
      group: 'G',
      status: 'up',
      since: toRfc3339(t0),
      lastCheckedAt: toRfc3339(t0),
      latencyMs: 120,
      uptime24h: 1,
    })
    const states = await h.store.states()
    expect([states.get('a')?.status, states.get('b')?.status]).toEqual(['up', 'up'])
  })

  it('sends one alert and keeps one incident per outage', async () => {
    const h = harness(['a', 'b'], {
      a: ['ok', 'HTTP 502 Bad Gateway', 'Timed out after 10s', 'Timed out after 10s', 'ok', 'ok'],
    })
    const transitions: Transition[] = []
    for (let i = 0; i < 6; i++) {
      transitions.push(...(await h.mustRun()).transitions)
      if (h.clock.now === t0 + 3 * MINUTE) {
        // after the run that crossed the threshold
        const snapshot = h.snapshot()
        expect(snapshot.overall).toBe('degraded')
        expect(snapshot.endpoints[0]?.status).toBe('down')
      }
    }
    expect(transitions).toHaveLength(2)
    expect(h.notifier.alerts).toHaveLength(2)

    const [downAt, upAt] = [t0 + MINUTE, t0 + 4 * MINUTE]
    const [opened, closed] = h.notifier.alerts
    expect(opened?.transition).toMatchObject({
      to: 'down',
      at: downAt,
      reason: 'Timed out after 10s',
    })
    expect(opened?.pageUrl).toBe('https://status.example.com/endpoints/a')
    expect(opened?.endpoint.name).toBe('A')
    expect(closed?.transition).toMatchObject({ to: 'up', at: upAt })
    expect(closed && incidentDuration(closed.transition)).toBe(3 * MINUTE)

    expect(await h.store.incidents({ limit: 10 })).toEqual([
      { endpointId: 'a', startedAt: downAt, endedAt: upAt, reason: 'Timed out after 10s' },
    ])
    const after = h.snapshot()
    expect(after.overall).toBe('operational')
    expect(after.endpoints[0]?.since).toBe(toRfc3339(upAt))
  })

  it('never alerts while flapping', async () => {
    const h = harness(['a'], {
      a: ['ok', 'Connection refused', 'ok', 'Connection refused', 'ok', 'Connection refused', 'ok'],
    })
    for (let i = 0; i < 7; i++) expect((await h.mustRun()).transitions).toEqual([])
    expect(h.notifier.alerts).toEqual([])
    expect(h.snapshot().endpoints[0]?.uptime24h).toBe(0.5714) // 4 of 7 checks passed
  })

  it('reports an outage when every endpoint is down', async () => {
    const h = harness(['a', 'b'], { a: ['Connection refused'], b: ['Connection refused'] })
    await h.mustRun()
    const first = h.snapshot()
    expect(first.overall).toBe('operational')
    expect(first.endpoints[0]).toMatchObject({ status: 'unknown', latencyMs: 0 })
    const report = await h.mustRun()
    expect(h.snapshot().overall).toBe('outage')
    expect(report.transitions).toHaveLength(2)
  })

  it('counts the previous 23 hours into the uptime', async () => {
    const h = harness(['a'])
    h.clock.now = t0 + 30 * MINUTE
    await h.store.load({
      checks: [],
      hourly: new Map([
        [
          'a',
          [
            { start: t0 - 24 * HOUR, total: 60, up: 0, latencySumMs: 0 }, // outside the window
            { start: t0 - 23 * HOUR, total: 60, up: 30, latencySumMs: 0 }, // the oldest counted
            { start: t0 - HOUR, total: 60, up: 60, latencySumMs: 0 }, // the newest previous
            { start: t0, total: 29, up: 29, latencySumMs: 29 * 100 }, // this hour so far
          ],
        ],
      ]),
      daily: new Map(),
      states: [],
      incidents: [],
    })
    await h.mustRun()
    // (30 + 60 + 29 + 1) / (60 + 60 + 29 + 1)
    expect(h.snapshot().endpoints[0]?.uptime24h).toBe(0.8)
  })

  it("doesn't let one endpoint's failed writes stop the others", async () => {
    const h = harness(['a', 'b'], { a: ['Connection refused'], b: ['Connection refused'] })
    const failing: Store = {
      ...h.store,
      recordCheck: (result) =>
        result.endpointId === 'b' ? Promise.reject(throttled) : h.store.recordCheck(result),
      saveTransition: (state, transition) =>
        state.endpointId === 'b'
          ? Promise.reject(throttled)
          : h.store.saveTransition(state, transition),
    }
    await h.run({ store: failing })
    const { report, error } = await h.run({ store: failing })
    expect(error?.message).toContain('b: record check: ProvisionedThroughputExceededException')
    expect(error?.message).not.toContain('a: ')
    // a's transition went through and alerted; b's wasn't saved, so no alert yet.
    expect(report.transitions.map((t) => t.endpointId)).toEqual(['a'])
    expect(h.notifier.alerts).toHaveLength(1)
    expect(h.publisher.published).toHaveLength(2)
    expect(h.snapshot().endpoints[1]?.status).toBe('down')

    // Once writes work again, b's transition is saved and alerted exactly once.
    const retry = await h.mustRun()
    expect(retry.transitions.map((t) => t.endpointId)).toEqual(['b'])
    expect(h.notifier.alerts).toHaveLength(2)
  })

  it('keeps the state when an alert fails and sends the alert again next run', async () => {
    const h = harness(['a'], { a: ['Connection refused'] })
    h.notifier.failWith = new Error('telegram: HTTP 500')
    await h.mustRun()
    const { error } = await h.run()
    expect(error?.message).toContain('a: alert: telegram: HTTP 500')
    expect((await h.store.states()).get('a')?.status).toBe('down')
    expect(await h.store.pendingAlerts()).toHaveLength(1)

    // The next run has no new transition, but still owes the alert.
    h.notifier.failWith = undefined
    expect((await h.mustRun()).transitions).toEqual([])
    expect(h.notifier.alerts.map((a) => a.transition.to)).toEqual(['down', 'down'])
    expect(await h.store.pendingAlerts()).toEqual([])
    await h.mustRun()
    expect(h.notifier.alerts).toHaveLength(2)
  })

  it('paces alerts and waits out a short Retry-After', async () => {
    const h = harness(['a', 'b'], { a: ['Connection refused'], b: ['Connection refused'] })
    const answers: (Error | undefined)[] = [
      undefined,
      new NotifierError('discord: HTTP 429', { retryAfterMs: 3000 }),
    ]
    const sent: string[] = []
    const notifier: Notifier = {
      notify(alert) {
        const failure = answers.shift()
        if (failure) return Promise.reject(failure)
        sent.push(alert.endpoint.id)
        return Promise.resolve()
      },
    }
    await h.run({ notifier })
    const { error } = await h.run({ notifier })
    expect(error).toBeUndefined()
    expect(sent).toEqual(['a', 'b'])
    expect(h.waits).toEqual([1000, 3000]) // the gap before b, then b's Retry-After
    expect(await h.store.pendingAlerts()).toEqual([])
  })

  it('leaves the rest for the next run when the Retry-After is long', async () => {
    const h = harness(['a', 'b'], { a: ['Connection refused'], b: ['Connection refused'] })
    const limited = new NotifierError('telegram: HTTP 429', { retryAfterMs: 60_000 })
    const notifier: Notifier = { notify: () => Promise.reject(limited) }
    await h.run({ notifier })
    const { error } = await h.run({ notifier })
    expect(error?.message).toContain('a: alert: telegram: HTTP 429')
    expect(error?.message).not.toContain('b: alert')
    expect(h.waits).toEqual([])
    expect((await h.store.pendingAlerts()).map((a) => a.endpointId)).toEqual(['a', 'b'])

    await h.mustRun()
    expect(h.notifier.alerts.map((a) => a.endpoint.id)).toEqual(['a', 'b'])
  })

  it('stops sending when the run is cancelled', async () => {
    const h = harness(['a', 'b'], { a: ['Connection refused'], b: ['Connection refused'] })
    await h.mustRun()
    const controller = new AbortController()
    const sleep = (_ms: number, signal?: AbortSignal) => {
      controller.abort()
      return Promise.reject(signal?.reason as Error)
    }
    await runChecker({ ...h.deps, sleep }, controller.signal)
    expect(h.notifier.alerts.map((a) => a.endpoint.id)).toEqual(['a'])
    expect((await h.store.pendingAlerts()).map((a) => a.endpointId)).toEqual(['b'])
  })

  it('drops an owed alert of an endpoint that left the config', async () => {
    const h = harness(['a'], { a: ['Connection refused'] })
    h.notifier.failWith = new Error('telegram: HTTP 500')
    await h.run()
    await h.run()
    const { report } = await runChecker({ ...h.deps, config: testConfig(['b']) })
    expect(report.retired).toEqual(['a'])
    expect(await h.store.pendingAlerts()).toEqual([])
  })

  it('retires an endpoint that left the config', async () => {
    const h = harness(['a'])
    const gone: EndpointState = {
      endpointId: 'gone',
      status: 'down',
      since: t0 - HOUR,
      lastOk: false,
      streak: 60,
      streakSince: t0 - HOUR,
      lastCheckedAt: t0 - MINUTE,
      lastLatencyMs: 0,
      lastReason: '',
    }
    await h.store.load({
      checks: [],
      hourly: new Map(),
      daily: new Map(),
      states: [gone],
      incidents: [{ endpointId: 'gone', startedAt: gone.since, reason: 'Connection refused' }],
    })
    const report = await h.mustRun()
    expect(report.retired).toEqual(['gone'])
    expect((await h.store.states()).has('gone')).toBe(false)
    expect((await h.store.incidents({ endpointId: 'gone', limit: 1 }))[0]?.endedAt).toBe(t0)
    expect(h.snapshot().endpoints).toHaveLength(1)
  })

  it('stops before writing anything when the states cannot be read', async () => {
    const h = harness(['a'])
    const failing: CheckerStore = { ...h.store, states: () => Promise.reject(throttled) }
    const { error } = await h.run({ store: failing })
    expect(error?.message).toBe('read states: ProvisionedThroughputExceededException')
    expect(await h.store.checks('a', t0 - HOUR, t0 + HOUR)).toEqual([])
    expect(h.publisher.published).toEqual([])
  })

  it('reports a failed publish', async () => {
    const h = harness(['a'])
    h.publisher.failWith = new Error('AccessDenied')
    const { error } = await h.run()
    expect(error?.message).toContain('publish status.json: AccessDenied')
  })

  it('logs every state change', async () => {
    const h = harness(['a'], { a: ['Connection refused'] })
    const logger = createRecordingLogger()
    await h.run({ logger })
    await h.run({ logger })
    expect(logger.lines).toEqual([
      {
        level: 'info',
        message: 'state_change',
        attributes: {
          endpointId: 'a',
          from: 'unknown',
          to: 'down',
          at: toRfc3339(t0),
          reason: 'Connection refused',
        },
      },
    ])
  })
})

describe('buildSnapshot', () => {
  it('shows an endpoint without a state as unknown', () => {
    const config = testConfig(['new'])
    const snapshot = buildSnapshot(config, new Map(), new Map(), t0 + 1)
    expect(snapshot.endpoints[0]).toMatchObject({
      status: 'unknown',
      since: toRfc3339(t0 + 1),
      lastCheckedAt: toRfc3339(t0 + 1),
      uptime24h: 0,
    })
    const empty = buildSnapshot(testConfig([]), new Map(), new Map(), t0)
    expect(empty).toEqual({
      generatedAt: toRfc3339(t0),
      overall: 'operational',
      site: { title: 'upcheck', description: '', logoUrl: null },
      endpoints: [],
    })
  })

  it('publishes the site branding', () => {
    const site = {
      url: 'https://status.example.com',
      title: 'Example Status',
      description: 'Uptime of Example services.',
      logoUrl: '/logo.svg',
    }
    const snapshot = buildSnapshot(testConfig(['a'], { site }), new Map(), new Map(), t0)
    expect(snapshot.site).toEqual({
      title: 'Example Status',
      description: 'Uptime of Example services.',
      logoUrl: '/logo.svg',
    })
  })
})
