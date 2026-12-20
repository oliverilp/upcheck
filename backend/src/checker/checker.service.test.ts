import { Test } from '@nestjs/testing'
import { type StatusSnapshot, statusSnapshotSchema } from '@upcheck/contract'
import { describe, expect, it } from 'vitest'

import { Clock } from '../common/clock.ts'
import { someErrorInChain } from '../common/errors.ts'
import { AppConfig, type Endpoint } from '../config/app-config.ts'
import type { CheckResult, State, Transition } from '../domain/monitor.ts'
import { incidentDurationMs } from '../domain/monitor.ts'
import type { Rollup } from '../domain/rollup.ts'
import { HOUR_MS, MINUTE_MS, addMs } from '../domain/time.ts'
import type { Alert } from '../notify/alert.ts'
import { Notifier } from '../notify/notifier.ts'
import { Prober } from '../probe/prober.ts'
import { Publisher } from '../publish/publisher.ts'
import { CheckerStore } from '../store/checker-store.ts'
import { MemoryStore } from '../store/memory/memory-store.ts'
import { CheckerModule } from './checker.module.ts'
import { CheckerService } from './checker.service.ts'
import { buildSnapshot } from './status-snapshot.ts'

const t0 = new Date('2026-12-20T10:00:00Z')
const throttled = new Error('ProvisionedThroughputExceededException')

/** Returns, per endpoint, the outcomes of successive runs: "ok" or a failure reason. */
class ScriptedProber implements Prober {
  private readonly calls = new Map<string, number>()

  constructor(private readonly plan: Record<string, string[]>) {}

  probe(endpoint: Endpoint, at: Date): Promise<CheckResult> {
    const call = this.calls.get(endpoint.id) ?? 0
    this.calls.set(endpoint.id, call + 1)
    const steps = this.plan[endpoint.id] ?? []
    const outcome = steps[Math.min(call, steps.length - 1)] ?? 'ok'
    return Promise.resolve(
      outcome === 'ok'
        ? { endpointId: endpoint.id, at, ok: true, latencyMs: 120, statusCode: 200, reason: '' }
        : {
            endpointId: endpoint.id,
            at,
            ok: false,
            latencyMs: 3000,
            statusCode: 0,
            reason: outcome,
          },
    )
  }
}

/** A memory store that can be told to fail: every write of one endpoint, or reading the states. */
class FlakyStore extends MemoryStore {
  failWritesOf: string | null = null
  failStates = false

  override states(): Promise<Map<string, State>> {
    return this.failStates ? Promise.reject(throttled) : super.states()
  }

  override recordCheck(result: CheckResult): Promise<Rollup> {
    return result.endpointId === this.failWritesOf
      ? Promise.reject(throttled)
      : super.recordCheck(result)
  }

  override saveTransition(state: State, transition: Transition): Promise<void> {
    return state.endpointId === this.failWritesOf
      ? Promise.reject(throttled)
      : super.saveTransition(state, transition)
  }
}

class RecordingPublisher implements Publisher {
  last = ''
  count = 0
  error: Error | null = null

  publish(statusJson: string): Promise<void> {
    this.last = statusJson
    this.count++
    return this.error ? Promise.reject(this.error) : Promise.resolve()
  }

  /** The last status.json, checked against the contract. */
  get snapshot(): StatusSnapshot {
    return statusSnapshotSchema.parse(JSON.parse(this.last))
  }
}

class RecordingNotifier implements Notifier {
  readonly alerts: Alert[] = []
  fail = false

  notify(alert: Alert): Promise<void> {
    this.alerts.push(alert)
    return this.fail ? Promise.reject(new Error('telegram: HTTP 401')) : Promise.resolve()
  }
}

function endpoint(id: string): Endpoint {
  return {
    id,
    name: id.toUpperCase(),
    group: 'G',
    url: `https://${id}.example.com`,
    method: 'GET',
    expectedStatus: [{ min: 200, max: 399 }],
    timeoutMs: 10_000,
    keyword: '',
  }
}

/**
 * The checker wired the way the local entry point wires it, with fakes for every boundary: the
 * store, the prober, status.json, alerts and the clock.
 */
async function harness(plan: Record<string, string[]>, ...ids: string[]) {
  const store = new FlakyStore()
  const publisher = new RecordingPublisher()
  const notifier = new RecordingNotifier()
  const clock = { now: t0 }
  const config = new AppConfig(
    { url: 'https://status.example.com' },
    { failureThreshold: 2, recoveryThreshold: 1, notifiers: [] },
    ids.map(endpoint),
  )
  const module = await Test.createTestingModule({
    imports: [CheckerModule.forLocal({ notify: 'log' })],
  })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(CheckerStore)
    .useValue(store)
    .overrideProvider(Prober)
    .useValue(new ScriptedProber(plan))
    .overrideProvider(Publisher)
    .useValue(publisher)
    .overrideProvider(Notifier)
    .useValue(notifier)
    .overrideProvider(Clock)
    .useValue({ now: () => clock.now })
    .compile()
  const checker = module.get(CheckerService)

  return {
    store,
    publisher,
    notifier,
    clock,
    /** Runs one round and moves the clock on a minute. */
    async run() {
      const report = await checker.run()
      clock.now = addMs(clock.now, MINUTE_MS)
      return report
    },
    /** Runs one round that must not fail. */
    async mustRun() {
      const report = await this.run()
      expect(report.error).toBeUndefined()
      return report
    },
  }
}

describe('CheckerService', () => {
  it("doesn't alert on the first run", async () => {
    const h = await harness({}, 'a', 'b')
    const report = await h.mustRun()
    expect(report.transitions).toEqual([])
    expect(h.notifier.alerts).toEqual([])
    const snapshot = h.publisher.snapshot
    expect(snapshot.overall).toBe('operational')
    expect(snapshot.endpoints[0]).toEqual({
      id: 'a',
      name: 'A',
      group: 'G',
      status: 'up',
      since: '2026-12-20T10:00:00Z',
      lastCheckedAt: '2026-12-20T10:00:00Z',
      latencyMs: 120,
      uptime24h: 1,
    })
    const states = await h.store.states()
    expect([states.get('a')?.status, states.get('b')?.status]).toEqual(['up', 'up'])
  })

  it('sends one alert and opens one incident per outage', async () => {
    const h = await harness(
      {
        a: ['ok', 'HTTP 502 Bad Gateway', 'Timed out after 10s', 'Timed out after 10s', 'ok', 'ok'],
      },
      'a',
      'b',
    )
    const transitions: Transition[] = []
    for (let i = 0; i < 6; i++) {
      transitions.push(...(await h.mustRun()).transitions)
      if (h.clock.now.getTime() === addMs(t0, 3 * MINUTE_MS).getTime()) {
        // after the run that crossed the threshold
        expect(h.publisher.snapshot.overall).toBe('degraded')
        expect(h.publisher.snapshot.endpoints[0]?.status).toBe('down')
      }
    }
    expect(transitions).toHaveLength(2)
    expect(h.notifier.alerts).toHaveLength(2)

    const downAt = addMs(t0, MINUTE_MS)
    const upAt = addMs(t0, 4 * MINUTE_MS)
    const [opened, closed] = h.notifier.alerts
    expect(opened?.transition).toMatchObject({
      to: 'down',
      at: downAt,
      reason: 'Timed out after 10s',
    })
    expect(opened?.pageUrl).toBe('https://status.example.com/endpoints/a')
    expect(opened?.endpoint.name).toBe('A')
    expect(closed?.transition).toMatchObject({ to: 'up', at: upAt })
    expect(incidentDurationMs(closed!.transition)).toBe(3 * MINUTE_MS)

    expect(await h.store.incidents(undefined, 10)).toEqual([
      { endpointId: 'a', startedAt: downAt, endedAt: upAt, reason: 'Timed out after 10s' },
    ])
    expect(h.publisher.snapshot.overall).toBe('operational')
    expect(h.publisher.snapshot.endpoints[0]?.since).toBe('2026-12-20T10:04:00Z')
  })

  it('never alerts while an endpoint flaps', async () => {
    const h = await harness(
      {
        a: [
          'ok',
          'Connection refused',
          'ok',
          'Connection refused',
          'ok',
          'Connection refused',
          'ok',
        ],
      },
      'a',
    )
    for (let i = 0; i < 7; i++) {
      expect((await h.mustRun()).transitions).toEqual([])
    }
    expect(h.notifier.alerts).toEqual([])
    expect(h.publisher.snapshot.endpoints[0]?.uptime24h).toBe(0.5714) // 4 of 7 checks passed
  })

  it('reports an outage when every endpoint is down', async () => {
    const h = await harness({ a: ['Connection refused'], b: ['Connection refused'] }, 'a', 'b')
    await h.mustRun()
    expect(h.publisher.snapshot.overall).toBe('operational')
    expect(h.publisher.snapshot.endpoints[0]).toMatchObject({ status: 'unknown', latencyMs: 0 })
    const report = await h.mustRun()
    expect(h.publisher.snapshot.overall).toBe('outage')
    expect(report.transitions).toHaveLength(2)
  })

  it('counts the previous 23 hours into uptime24h', async () => {
    const h = await harness({}, 'a')
    h.clock.now = addMs(t0, 30 * MINUTE_MS)
    await h.store.load({
      hourly: {
        a: [
          { start: addMs(t0, -24 * HOUR_MS), rollup: { total: 60, up: 0, latencySumMs: 0 } }, // outside the window
          { start: addMs(t0, -23 * HOUR_MS), rollup: { total: 60, up: 30, latencySumMs: 0 } }, // oldest counted
          { start: addMs(t0, -HOUR_MS), rollup: { total: 60, up: 60, latencySumMs: 0 } }, // newest previous
          { start: t0, rollup: { total: 29, up: 29, latencySumMs: 29 * 100 } }, // this hour so far
        ],
      },
    })
    await h.mustRun()
    // (30 + 60 + 29 + 1) / (60 + 60 + 29 + 1)
    expect(h.publisher.snapshot.endpoints[0]?.uptime24h).toBe(0.8)
  })

  it("doesn't let one endpoint's write failure stop the others", async () => {
    const h = await harness({ a: ['Connection refused'], b: ['Connection refused'] }, 'a', 'b')
    h.store.failWritesOf = 'b'
    await h.run()
    const report = await h.run()
    expect(someErrorInChain(report.error, (error) => error === throttled)).toBe(true)
    expect(report.error?.message).toMatch(/^b: /m)
    expect(report.error?.message).not.toMatch(/^a: /m)
    // a's transition went through and alerted; b's wasn't saved, so no alert yet.
    expect(report.transitions.map((transition) => transition.endpointId)).toEqual(['a'])
    expect(h.notifier.alerts).toHaveLength(1)
    // status.json was still published, with b's computed status.
    expect(h.publisher.count).toBe(2)
    expect(h.publisher.snapshot.endpoints[1]?.status).toBe('down')

    // Once writes work again, b's transition is saved and alerted exactly once.
    h.store.failWritesOf = null
    const retry = await h.mustRun()
    expect(retry.transitions.map((transition) => transition.endpointId)).toEqual(['b'])
    expect(h.notifier.alerts).toHaveLength(2)
  })

  it('keeps the new state when the alert fails', async () => {
    const h = await harness({ a: ['Connection refused'] }, 'a')
    h.notifier.fail = true
    await h.mustRun()
    const report = await h.run()
    expect(report.error?.message).toContain('a: alert')
    expect((await h.store.states()).get('a')?.status).toBe('down')
    // The next run doesn't alert again: the transition happened.
    h.notifier.fail = false
    expect((await h.mustRun()).transitions).toEqual([])
    expect(h.notifier.alerts).toHaveLength(1)
  })

  it('retires an endpoint that left the config', async () => {
    const h = await harness({}, 'a')
    const gone: State = {
      endpointId: 'gone',
      status: 'down',
      since: addMs(t0, -HOUR_MS),
      lastOk: false,
      streak: 60,
      streakSince: addMs(t0, -HOUR_MS),
      lastCheckedAt: addMs(t0, -MINUTE_MS),
      lastLatencyMs: 0,
      lastReason: '',
    }
    await h.store.load({
      states: [gone],
      incidents: [
        { endpointId: 'gone', startedAt: gone.since, endedAt: null, reason: 'Connection refused' },
      ],
    })
    const report = await h.mustRun()
    expect(report.retired).toEqual(['gone'])
    expect((await h.store.states()).has('gone')).toBe(false)
    expect((await h.store.incidents('gone', 1))[0]?.endedAt).toEqual(t0)
    expect(h.publisher.snapshot.endpoints).toHaveLength(1)
  })

  it('stops before writing anything when the states cannot be read', async () => {
    const h = await harness({}, 'a')
    h.store.failStates = true
    const report = await h.run()
    expect(someErrorInChain(report.error, (error) => error === throttled)).toBe(true)
    expect(report.snapshot).toBeNull()
    expect(await h.store.checks('a', addMs(t0, -HOUR_MS), addMs(t0, HOUR_MS))).toEqual([])
    expect(h.publisher.count).toBe(0)
  })

  it('reports a failure to publish status.json', async () => {
    const h = await harness({}, 'a')
    h.publisher.error = new Error('AccessDenied')
    expect((await h.run()).error?.message).toContain('publish status.json')
  })
})

describe('buildSnapshot', () => {
  it('shows an endpoint without a state as unknown since now', () => {
    const at = addMs(t0, 1500)
    const snapshot = buildSnapshot([endpoint('new')], new Map(), new Map(), at)
    expect(snapshot.endpoints[0]).toMatchObject({
      status: 'unknown',
      since: '2026-12-20T10:00:01Z',
      lastCheckedAt: '2026-12-20T10:00:01Z',
      uptime24h: 0,
    })
    expect(buildSnapshot([], new Map(), new Map(), at)).toMatchObject({
      overall: 'operational',
      endpoints: [],
    })
  })
})
