import type { StatusSnapshot } from '@upcheck/contract'

import type { Config } from '../config/index.ts'
import {
  evaluate,
  newState,
  rollupOf,
  round4,
  sumRollups,
  uptimeOf,
  type CheckResult,
  type EndpointState,
  type Rollup,
  type Transition,
} from '../domain/index.ts'
import type { Notifier } from '../notify/index.ts'
import type { Prober } from '../probe/index.ts'
import type { Publisher } from '../publish/index.ts'
import {
  HOUR,
  errorMessage,
  joinErrors,
  mapWithConcurrency,
  startOfHour,
  toEpochSeconds,
  toGoJson,
  toRfc3339,
  wrapError,
  type Clock,
  type EpochSeconds,
  type Logger,
} from '../shared/index.ts'
import type { CheckerStore, TimedRollup } from '../store/index.ts'

import { buildSnapshot } from './snapshot.ts'

/** How long one run may take. Probes take at most 15 s; the rest is writes and alerts. */
export const RUN_TIMEOUT_MS = 50_000

/** Parallel store writes, to stay friendly with the table's 5 WCU/s. */
const WRITE_CONCURRENCY = 4

/** Everything a run needs. */
export type CheckerDeps = {
  config: Config
  store: CheckerStore
  prober: Prober
  publisher: Publisher
  notifier: Notifier
  clock: Clock
  logger: Logger
}

/** What a run did. */
export type RunReport = {
  at: EpochSeconds
  /** The published status.json; undefined when the run stopped before building it. */
  snapshot?: StatusSnapshot | undefined
  /** The status changes that were saved (and alerted). */
  transitions: Transition[]
  /** The ids of states deleted because their endpoint left the config. */
  retired: string[]
}

export type RunResult = {
  report: RunReport
  /** Every problem of the run, one per line; undefined when there was none. */
  error?: Error | undefined
}

/** One endpoint's way through a run. */
type EndpointRun = {
  result: CheckResult
  previousHours: TimedRollup[]
  state: EndpointState
  transition?: Transition | undefined
  /** The hour's rollup after recording the check; undefined when the write failed. */
  hour?: Rollup | undefined
  /** Whether the transition was saved, so it may be alerted. */
  saved: boolean
  errors: Error[]
}

/**
 * One round of checks: probe every endpoint, apply flap protection, store the results,
 * publish status.json and send alerts. Problems with one endpoint don't stop the others: the
 * run carries on and reports every problem. Only failing to read the saved states stops it,
 * before anything is written.
 */
export async function runChecker(deps: CheckerDeps, signal?: AbortSignal): Promise<RunResult> {
  const { config, store, prober, publisher, notifier, clock, logger } = deps
  const at = toEpochSeconds(clock())
  const hour = startOfHour(at)

  // 1. Probe while reading the states and the previous 23 hours.
  const [states, observed] = await Promise.all([
    settle(store.states(signal)),
    Promise.all(
      config.endpoints.map(async (endpoint) => {
        const [result, previous] = await Promise.all([
          prober.probe(endpoint, at, signal),
          settle(store.hourlyRollups(endpoint.id, hour - 23 * HOUR, hour - HOUR, signal)),
        ])
        return { endpoint, result, previous }
      }),
    ),
  ])
  if ('error' in states) {
    return {
      report: { at, transitions: [], retired: [] },
      error: wrapError('read states', states.error),
    }
  }

  // 2. Flap protection.
  const thresholds = {
    failure: config.alerting.failureThreshold,
    recovery: config.alerting.recoveryThreshold,
  }
  const runs: EndpointRun[] = observed.map(({ endpoint, result, previous }) => ({
    result,
    previousHours: 'value' in previous ? previous.value : [],
    ...evaluate(states.value.get(endpoint.id) ?? newState(endpoint.id, at), result, thresholds),
    saved: false,
    errors:
      'error' in previous ? [wrapError(`${endpoint.id}: read previous hours`, previous.error)] : [],
  }))

  // 3. Write each check, then its state (with the incident when the status changed), and
  // 4. retire the endpoints that left the config: at most WRITE_CONCURRENCY writes at once.
  const retired: string[] = []
  const retireErrors: Error[] = []
  const configured = new Set(config.endpoints.map((e) => e.id))
  const leaving = [...states.value.values()].filter((state) => !configured.has(state.endpointId))
  const writes = [
    ...runs.map((run) => () => writeEndpoint(store, run, signal)),
    ...leaving.map((state) => async () => {
      try {
        await store.retire(state, at, signal)
        retired.push(state.endpointId)
      } catch (error) {
        retireErrors.push(wrapError(`${state.endpointId}: retire`, error))
      }
    }),
  ]
  await mapWithConcurrency(writes, WRITE_CONCURRENCY, (write) => write())

  // 5. status.json.
  const errors = [...retireErrors, ...runs.flatMap((run) => run.errors)]
  const uptime = new Map<string, number>()
  for (const run of runs) {
    const current = run.hour ?? rollupOf(run.result) // best effort when the write failed
    const ratio = uptimeOf(sumRollups(current, ...run.previousHours))
    if (ratio !== undefined) uptime.set(run.result.endpointId, round4(ratio))
  }
  const endpointStates = new Map(runs.map((run) => [run.state.endpointId, run.state]))
  const snapshot = buildSnapshot(config, endpointStates, uptime, toEpochSeconds(clock()))
  try {
    await publisher.publish(toGoJson(snapshot), signal)
  } catch (error) {
    errors.push(wrapError('publish status.json', error))
  }

  // 6. Alerts, for the status changes that were saved. A failed alert doesn't undo the change.
  const alerted = runs.filter((run) => run.transition !== undefined && run.saved)
  const transitions = alerted.flatMap((run) => (run.transition ? [run.transition] : []))
  for (const transition of transitions) {
    logger.info('state_change', {
      endpointId: transition.endpointId,
      from: transition.from,
      to: transition.to,
      at: toRfc3339(transition.at),
      reason: transition.reason,
    })
  }
  const alertResults = await Promise.allSettled(
    transitions.map((transition) => {
      const endpoint = config.endpoints.find((e) => e.id === transition.endpointId)
      if (!endpoint) return Promise.resolve()
      return notifier.notify(
        { endpoint, transition, pageUrl: pageUrl(config, endpoint.id) },
        signal,
      )
    }),
  )
  alertResults.forEach((settled, i) => {
    if (settled.status === 'rejected') {
      errors.push(
        new Error(`${transitions[i]?.endpointId ?? '?'}: alert: ${errorMessage(settled.reason)}`),
      )
    }
  })

  return {
    report: { at, snapshot, transitions, retired },
    error: errors.length > 0 ? joinErrors(errors) : undefined,
  }
}

async function writeEndpoint(
  store: CheckerStore,
  run: EndpointRun,
  signal?: AbortSignal,
): Promise<void> {
  const id = run.result.endpointId
  try {
    run.hour = await store.recordCheck(run.result, signal)
  } catch (error) {
    run.errors.push(wrapError(`${id}: record check`, error))
  }
  try {
    if (run.transition) {
      await store.saveTransition(run.state, run.transition, signal)
      run.saved = true
    } else {
      await store.saveState(run.state, signal)
    }
  } catch (error) {
    run.errors.push(wrapError(`${id}: save state`, error))
  }
}

function pageUrl(config: Config, endpointId: string): string {
  return config.site.url === '' ? '' : `${config.site.url}/endpoints/${endpointId}`
}

type Settled<T> = { value: T } | { error: unknown }

/** A promise's value or error, so one failure doesn't reject a Promise.all. */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
}
