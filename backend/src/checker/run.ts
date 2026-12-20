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
  joinErrors,
  mapWithConcurrency,
  startOfHour,
  toEpochSeconds,
  toRfc3339,
  wrapError,
  type Clock,
  type EpochSeconds,
  type Logger,
  type Sleep,
} from '../shared/index.ts'
import type { CheckerStore, TimedRollup } from '../store/index.ts'

import { sendAlerts } from './alerts.ts'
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
  /** Paces the alerts; tests pass one that doesn't wait. */
  sleep: Sleep
  logger: Logger
}

/** What a run did. */
export type RunReport = {
  at: EpochSeconds
  /** The published status.json; undefined when the run stopped before building it. */
  snapshot?: StatusSnapshot | undefined
  /** The status changes that were saved, each with the alert it owes. */
  transitions: Transition[]
  /** The ids of states deleted because their endpoint left the config. */
  retired: string[]
}

export type RunResult = {
  report: RunReport
  /** Every problem of the run, one per line; undefined when there was none. */
  error?: Error | undefined
}

/** One endpoint after probing and flap protection. */
type Evaluated = {
  result: CheckResult
  previousHours: TimedRollup[]
  state: EndpointState
  transition?: Transition | undefined
  /** Reading the previous hours failed. */
  readError?: Error | undefined
}

/** What writing one endpoint's check and state did. */
type WriteOutcome = {
  /** The hour's rollup after recording the check; undefined when that write failed. */
  hour?: Rollup | undefined
  /** The transition (and its alert) was saved. */
  saved: boolean
  errors: Error[]
}

/** What retiring one endpoint did. */
type RetireOutcome = { endpointId: string; error?: Error | undefined }

/**
 * One round of checks: probe every endpoint, apply flap protection, store the results,
 * publish status.json and send the alerts that are owed. Problems with one endpoint don't
 * stop the others: the run carries on and reports every problem. Only failing to read the
 * saved states stops it, before anything is written.
 */
export async function runChecker(deps: CheckerDeps, signal?: AbortSignal): Promise<RunResult> {
  const { config, store, prober, publisher, clock, logger } = deps
  const at = toEpochSeconds(clock())
  const hour = startOfHour(at)

  // 1. Probe while reading the states, the alerts still owed and the previous 23 hours.
  const [states, pending, observed] = await Promise.all([
    settle(store.states(signal)),
    settle(store.pendingAlerts(signal)),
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
  const evaluated: Evaluated[] = observed.map(({ endpoint, result, previous }) => ({
    result,
    previousHours: 'value' in previous ? previous.value : [],
    ...evaluate(states.value.get(endpoint.id) ?? newState(endpoint.id, at), result, thresholds),
    readError:
      'error' in previous
        ? wrapError(`${endpoint.id}: read previous hours`, previous.error)
        : undefined,
  }))

  // 3. Write each check, then its state (with the incident and the alert when the status
  // changed), and 4. retire the endpoints that left the config.
  const written = await mapWithConcurrency(evaluated, WRITE_CONCURRENCY, (endpoint) =>
    writeEndpoint(store, endpoint, signal),
  )
  const configured = new Set(config.endpoints.map((e) => e.id))
  const leaving = [...states.value.values()].filter((state) => !configured.has(state.endpointId))
  const retired = await mapWithConcurrency(leaving, WRITE_CONCURRENCY, (state) =>
    retireEndpoint(store, state, at, signal),
  )

  // 5. status.json.
  const errors = [
    ...retired.flatMap((outcome) => (outcome.error ? [outcome.error] : [])),
    ...evaluated.flatMap((endpoint, i) => [
      ...(endpoint.readError ? [endpoint.readError] : []),
      ...(written[i]?.errors ?? []),
    ]),
  ]
  const uptime = new Map<string, number>()
  evaluated.forEach((endpoint, i) => {
    const current = written[i]?.hour ?? rollupOf(endpoint.result) // best effort when the write failed
    const ratio = uptimeOf(sumRollups(current, ...endpoint.previousHours))
    if (ratio !== undefined) uptime.set(endpoint.result.endpointId, round4(ratio))
  })
  const endpointStates = new Map(evaluated.map(({ state }) => [state.endpointId, state]))
  const snapshot = buildSnapshot(config, endpointStates, uptime, toEpochSeconds(clock()))
  try {
    await publisher.publish(JSON.stringify(snapshot), signal)
  } catch (error) {
    errors.push(wrapError('publish status.json', error))
  }

  // 6. Alerts: those still owed from earlier runs, then the new ones.
  const transitions = evaluated.flatMap(({ transition }, i) =>
    transition && written[i]?.saved ? [transition] : [],
  )
  for (const transition of transitions) {
    logger.info('state_change', {
      endpointId: transition.endpointId,
      from: transition.from,
      to: transition.to,
      at: toRfc3339(transition.at),
      reason: transition.reason,
    })
  }
  if ('error' in pending) errors.push(wrapError('read pending alerts', pending.error))
  const owed = [...('value' in pending ? pending.value : []), ...transitions]
  errors.push(...(await sendAlerts(deps, owed, signal)))

  return {
    report: {
      at,
      snapshot,
      transitions,
      retired: retired.flatMap((outcome) => (outcome.error ? [] : [outcome.endpointId])),
    },
    error: errors.length > 0 ? joinErrors(errors) : undefined,
  }
}

/** Records the check, then saves the state: with the transition when the status changed. */
async function writeEndpoint(
  store: CheckerStore,
  { result, state, transition }: Evaluated,
  signal?: AbortSignal,
): Promise<WriteOutcome> {
  const id = result.endpointId
  const hour = await settle(store.recordCheck(result, signal))
  const save = await settle(
    transition ? store.saveTransition(state, transition, signal) : store.saveState(state, signal),
  )
  return {
    hour: 'value' in hour ? hour.value : undefined,
    saved: transition !== undefined && 'value' in save,
    errors: [
      ...('error' in hour ? [wrapError(`${id}: record check`, hour.error)] : []),
      ...('error' in save ? [wrapError(`${id}: save state`, save.error)] : []),
    ],
  }
}

async function retireEndpoint(
  store: CheckerStore,
  state: EndpointState,
  at: EpochSeconds,
  signal?: AbortSignal,
): Promise<RetireOutcome> {
  const { endpointId } = state
  const retired = await settle(store.retire(state, at, signal))
  return 'error' in retired
    ? { endpointId, error: wrapError(`${endpointId}: retire`, retired.error) }
    : { endpointId }
}

type Settled<T> = { value: T } | { error: unknown }

/** A promise's value or error, so one failure doesn't reject a Promise.all. */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
}
