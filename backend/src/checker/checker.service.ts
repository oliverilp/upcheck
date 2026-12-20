import { Injectable, Logger } from '@nestjs/common'

import { type Endpoint, AppConfig } from '../config/app-config.ts'
import { Clock } from '../common/clock.ts'
import { createLimiter } from '../common/concurrency.ts'
import { joinErrors, wrapError } from '../common/errors.ts'
import { encodeJson } from '../common/json.ts'
import { evaluate } from '../domain/flap-protection.ts'
import { type CheckResult, type State, type Transition, newState } from '../domain/monitor.ts'
import { type Rollup, rollupOf, round4, sumRollups, uptimeOf } from '../domain/rollup.ts'
import { HOUR_MS, addMs, hourStart, toRfc3339, truncateToSecond } from '../domain/time.ts'
import { Notifier } from '../notify/notifier.ts'
import { Prober } from '../probe/prober.ts'
import { Publisher } from '../publish/publisher.ts'
import { CheckerStore } from '../store/checker-store.ts'
import type { RunReport } from './run-report.ts'
import { buildSnapshot } from './status-snapshot.ts'

/** The longest a run may take. Probes take at most 15 s; the rest is writes and alerts. */
export const RUN_TIMEOUT_MS = 50_000
/** Parallel DynamoDB writes, to stay friendly with 5 WCU/s. */
const WRITE_CONCURRENCY = 4

/** One endpoint in a run, after probing and flap protection. */
interface EndpointRun {
  readonly endpoint: Endpoint
  readonly result: CheckResult
  /** The hourly rollups of the previous 23 hours. */
  readonly previousHours: readonly Rollup[]
  readonly state: State
  readonly transition: Transition | null
  readonly errors: readonly Error[]
}

/** A status change that was saved, so it is alerted. */
interface SavedTransition {
  readonly endpoint: Endpoint
  readonly transition: Transition
}

/** What writing one endpoint's check and state did. */
interface WriteOutcome {
  /** The current hour's rollup after the check; null when the check couldn't be recorded. */
  readonly hour: Rollup | null
  readonly transitionSaved: boolean
  readonly errors: readonly Error[]
}

/**
 * One round of checks: probe every endpoint, apply flap protection, store the results, publish
 * status.json and send alerts. The checker Lambda runs it once per invocation, the local checker
 * in a loop.
 */
@Injectable()
export class CheckerService {
  private readonly logger = new Logger(CheckerService.name)

  constructor(
    private readonly config: AppConfig,
    private readonly store: CheckerStore,
    private readonly prober: Prober,
    private readonly publisher: Publisher,
    private readonly notifier: Notifier,
    private readonly clock: Clock,
  ) {}

  /**
   * Runs one round. Problems with one endpoint don't stop the others: the run carries on and
   * reports every error. Only failing to read the saved states stops it, before anything is
   * written. It never throws.
   */
  async run(signal: AbortSignal = AbortSignal.timeout(RUN_TIMEOUT_MS)): Promise<RunReport> {
    const at = truncateToSecond(this.clock.now())

    // 1. Probe while reading the states and the previous 23 hours.
    const [states, probed] = await Promise.all([
      this.store.states(signal).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      ),
      Promise.all(this.config.endpoints.map((endpoint) => this.probe(endpoint, at, signal))),
    ])
    if ('error' in states) {
      return {
        at,
        snapshot: null,
        transitions: [],
        retired: [],
        error: wrapError('read states', states.error),
      }
    }

    // 2. Flap protection.
    const runs = probed.map((run): EndpointRun => {
      const previous = states.value.get(run.endpoint.id) ?? newState(run.endpoint.id, at)
      return { ...run, ...evaluate(previous, run.result, this.config.thresholds) }
    })

    // 3. Write each check and state, and 4. retire the endpoints that left the config.
    const limit = createLimiter(WRITE_CONCURRENCY)
    const removed = [...states.value.values()].filter(
      (state) => !this.config.endpoint(state.endpointId),
    )
    const [writes, retirements] = await Promise.all([
      Promise.all(runs.map((run) => limit(() => this.write(run, signal)))),
      Promise.all(removed.map((state) => limit(() => this.retire(state, at, signal)))),
    ])

    // 5. status.json.
    const snapshot = buildSnapshot(
      this.config.endpoints,
      new Map(runs.map((run) => [run.endpoint.id, run.state])),
      new Map(runs.flatMap((run, i) => uptime24h(run, writes[i]?.hour ?? null))),
      truncateToSecond(this.clock.now()),
    )
    const publishError = await this.publisher.publish(encodeJson(snapshot), signal).then(
      () => undefined,
      (error: unknown) => wrapError('publish status.json', error),
    )

    // 6. Alerts, for the status changes that were saved.
    const saved = runs.flatMap((run, i): SavedTransition[] =>
      run.transition && writes[i]?.transitionSaved
        ? [{ endpoint: run.endpoint, transition: run.transition }]
        : [],
    )
    saved.forEach(({ transition }) => this.logStateChange(transition))
    const alertErrors = await Promise.all(saved.map((change) => this.alert(change, signal)))

    return {
      at,
      snapshot,
      transitions: saved.map((change) => change.transition),
      retired: retirements
        .filter((retirement) => !retirement.error)
        .map((retirement) => retirement.id),
      error: joinErrors([
        ...retirements.map((retirement) => retirement.error),
        ...runs.flatMap((run, i) => [...run.errors, ...(writes[i]?.errors ?? [])]),
        publishError,
        ...alertErrors,
      ]),
    }
  }

  private async probe(endpoint: Endpoint, at: Date, signal: AbortSignal) {
    const hour = hourStart(at)
    const [result, previousHours] = await Promise.all([
      this.prober.probe(endpoint, at, signal),
      this.store
        .hourlyRollups(endpoint.id, addMs(hour, -23 * HOUR_MS), addMs(hour, -HOUR_MS), signal)
        .then(
          (rollups) => ({ rollups: rollups.map((timed) => timed.rollup), errors: [] }),
          (error: unknown) => ({
            rollups: [],
            errors: [wrapError(`${endpoint.id}: read previous hours`, error)],
          }),
        ),
    ])
    return { endpoint, result, previousHours: previousHours.rollups, errors: previousHours.errors }
  }

  /** Records the check, then saves the state (with the incident, when the status changed). */
  private async write(run: EndpointRun, signal: AbortSignal): Promise<WriteOutcome> {
    const { id } = run.endpoint
    const errors: Error[] = []
    const hour = await this.store.recordCheck(run.result, signal).catch((error: unknown) => {
      errors.push(wrapError(`${id}: record check`, error))
      return null
    })
    const saveState = run.transition
      ? this.store.saveTransition(run.state, run.transition, signal)
      : this.store.saveState(run.state, signal)
    const stateSaved = await saveState.then(
      () => true,
      (error: unknown) => {
        errors.push(wrapError(`${id}: save state`, error))
        return false
      },
    )
    return { hour, transitionSaved: run.transition !== null && stateSaved, errors }
  }

  private async retire(state: State, at: Date, signal: AbortSignal) {
    const id = state.endpointId
    try {
      await this.store.retire(state, at, signal)
      return { id, error: undefined }
    } catch (error) {
      return { id, error: wrapError(`${id}: retire`, error) }
    }
  }

  private logStateChange(transition: Transition): void {
    this.logger.log('state_change', {
      endpointId: transition.endpointId,
      from: transition.from,
      to: transition.to,
      at: toRfc3339(transition.at),
      reason: transition.reason,
    })
  }

  private async alert(
    { endpoint, transition }: SavedTransition,
    signal: AbortSignal,
  ): Promise<Error | undefined> {
    const siteUrl = this.config.site.url
    const pageUrl = siteUrl === '' ? '' : `${siteUrl}/endpoints/${endpoint.id}`
    try {
      await this.notifier.notify({ endpoint, transition, pageUrl }, signal)
      return undefined
    } catch (error) {
      return wrapError(`${endpoint.id}: alert`, error)
    }
  }
}

/**
 * The [id, uptime] of an endpoint over the last 24 hours: the previous 23 hours plus this hour so
 * far, or nothing when there were no checks. When the check couldn't be recorded, this hour is
 * just this check (best effort).
 */
function uptime24h(run: EndpointRun, hour: Rollup | null): [string, number][] {
  const uptime = uptimeOf(sumRollups([hour ?? rollupOf(run.result), ...run.previousHours]))
  return uptime === null ? [] : [[run.endpoint.id, round4(uptime)]]
}
