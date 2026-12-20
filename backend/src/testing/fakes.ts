import type { Config, Endpoint } from '../config/index.ts'
import type { CheckResult } from '../domain/index.ts'
import type { Alert, Notifier } from '../notify/index.ts'
import type { Prober } from '../probe/index.ts'
import type { Publisher } from '../publish/index.ts'

/** A config with the given endpoint ids: names are the ids upper-cased, thresholds 2/1. */
export function testConfig(ids: readonly string[], overrides: Partial<Config> = {}): Config {
  return {
    site: { url: 'https://status.example.com', title: 'upcheck', description: '', logoUrl: '' },
    alerting: { failureThreshold: 2, recoveryThreshold: 1, notifiers: [] },
    endpoints: ids.map((id) => testEndpoint(id)),
    ...overrides,
  }
}

export function testEndpoint(id: string, overrides: Partial<Endpoint> = {}): Endpoint {
  return {
    id,
    name: id.toUpperCase(),
    group: 'G',
    url: `https://${id}.example.com`,
    method: 'GET',
    expectedStatus: [{ min: 200, max: 399 }],
    timeoutMs: 10_000,
    keyword: '',
    ...overrides,
  }
}

/**
 * A Prober that plays a script: per endpoint, the outcome of each successive call ("ok" or
 * a failure reason); the last outcome repeats. Endpoints without a script are always ok.
 */
export function createScriptedProber(
  plan: Readonly<Record<string, readonly string[]>> = {},
): Prober & {
  calls: Map<string, number>
} {
  const calls = new Map<string, number>()
  return {
    calls,
    probe(endpoint, at): Promise<CheckResult> {
      const n = calls.get(endpoint.id) ?? 0
      calls.set(endpoint.id, n + 1)
      const steps = plan[endpoint.id] ?? []
      const outcome = steps[Math.min(n, steps.length - 1)] ?? 'ok'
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
    },
  }
}

/** A Publisher that keeps what it was given; set `failWith` to make it fail. */
export function createRecordingPublisher(): Publisher & { published: string[]; failWith?: Error } {
  const recorder: Publisher & { published: string[]; failWith?: Error } = {
    published: [],
    publish(statusJson) {
      recorder.published.push(statusJson)
      return recorder.failWith ? Promise.reject(recorder.failWith) : Promise.resolve()
    },
  }
  return recorder
}

/** A Notifier that keeps the alerts; set `failWith` to make it fail. */
export function createRecordingNotifier(): Notifier & {
  alerts: Alert[]
  failWith?: Error | undefined
} {
  const recorder: Notifier & { alerts: Alert[]; failWith?: Error | undefined } = {
    alerts: [],
    notify(alert) {
      recorder.alerts.push(alert)
      return recorder.failWith ? Promise.reject(recorder.failWith) : Promise.resolve()
    },
  }
  return recorder
}
