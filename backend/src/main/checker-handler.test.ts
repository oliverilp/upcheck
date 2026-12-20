import { describe, expect, it } from 'vitest'

import type { CheckResult } from '../domain/index.ts'
import { createHoldingNotifier, NotifierError, type Notifier } from '../notify/index.ts'
import type { Prober } from '../probe/index.ts'
import { createMemoryStore } from '../store/index.ts'
import {
  createRecordingLogger,
  createRecordingNotifier,
  createRecordingPublisher,
  createScriptedProber,
  testConfig,
} from '../testing/index.ts'

import { createCheckerHandler, runTimeoutMs } from './checker-handler.ts'
import type { NotifierSetup } from './notifier-setup.ts'

const t0 = Date.UTC(2026, 11, 20, 10) / 1000
const lambda = (remainingMs = 60_000) => ({ getRemainingTimeInMillis: () => remainingMs })

/** A handler on fakes; the clock moves on a minute per invocation. */
function harness(setupNotifier: () => Promise<NotifierSetup>, prober?: Prober) {
  const clock = { now: t0 }
  const logger = createRecordingLogger()
  const publisher = createRecordingPublisher()
  const store = createMemoryStore()
  const handler = createCheckerHandler({
    run: {
      config: testConfig(['a']),
      store,
      prober: prober ?? createScriptedProber({ a: ['Connection refused'] }),
      publisher,
      clock: () => new Date(clock.now * 1000),
      sleep: () => Promise.resolve(),
      logger,
    },
    setupNotifier,
  })
  return {
    logger,
    publisher,
    store,
    invoke: async (remainingMs?: number) => {
      try {
        await handler({}, lambda(remainingMs))
        return undefined
      } finally {
        clock.now += 60
      }
    },
  }
}

describe('runTimeoutMs', () => {
  it('is 50 s, or the remaining time less a margin for reporting', () => {
    expect(runTimeoutMs(900_000)).toBe(50_000)
    expect(runTimeoutMs(50_500)).toBe(50_000)
    expect(runTimeoutMs(10_000)).toBe(9500)
    expect(runTimeoutMs(200)).toBe(0)
  })
})

describe('createCheckerHandler', () => {
  it('stops the run before the invocation runs out of time', async () => {
    const waiting: Prober = {
      probe: (endpoint, at, signal) =>
        new Promise<CheckResult>((resolve) => {
          signal?.addEventListener('abort', () => {
            resolve({
              endpointId: endpoint.id,
              at,
              ok: false,
              latencyMs: 0,
              statusCode: 0,
              reason: 'x',
            })
          })
        }),
    }
    const h = harness(() => Promise.resolve({ notifier: createRecordingNotifier() }), waiting)
    const begin = performance.now()
    await h.invoke(800)
    expect(performance.now() - begin).toBeLessThan(700)
  })

  it('retries a failed notifier setup and holds the alerts until it works', async () => {
    const notifier = createRecordingNotifier()
    const setups: NotifierSetup[] = []
    const failed = (): NotifierSetup => {
      const error = new Error('notifier setup: read SSM parameters: ETIMEDOUT')
      return { notifier: createHoldingNotifier(error), error }
    }
    const h = harness(() => {
      const setup = setups.length < 2 ? failed() : { notifier }
      setups.push(setup)
      return Promise.resolve(setup)
    })
    h.publisher.failWith = new Error('AccessDenied')

    // 1: the setup fails; its error is joined with the run's.
    const first = await h.invoke().catch((e: unknown) => e)
    expect(String(first)).toContain('notifier setup: read SSM parameters: ETIMEDOUT')
    expect(String(first)).toContain('publish status.json: AccessDenied')
    expect(h.logger.lines.map((l) => l.message)).toEqual(['notifier setup failed', 'run failed'])
    h.publisher.failWith = undefined

    // 2: the setup is tried again and fails again; a goes down and its alert is held.
    await expect(h.invoke()).rejects.toThrow('a: alert: held until the notifiers work')
    expect(await h.store.pendingAlerts()).toHaveLength(1)

    // 3: the setup works: the held alert goes out, and the setup is kept from then on.
    await expect(h.invoke()).resolves.toBeUndefined()
    expect(notifier.alerts.map((a) => a.transition.to)).toEqual(['down'])
    expect(await h.store.pendingAlerts()).toEqual([])
    await h.invoke()
    expect(setups).toHaveLength(3)
  })

  it('keeps a setup that worked', async () => {
    let calls = 0
    const h = harness(() => {
      calls++
      return Promise.resolve({ notifier: createRecordingNotifier() })
    })
    await h.invoke()
    await h.invoke()
    expect(calls).toBe(1)
  })
})

describe('the holding notifier', () => {
  it('asks to be retried later', async () => {
    const held: Notifier = createHoldingNotifier(new Error('no secrets'))
    const error = await held.notify({} as never).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(NotifierError)
    expect((error as NotifierError).retryAfterMs).toBe(Number.POSITIVE_INFINITY)
  })
})
