import { RUN_TIMEOUT_MS, runChecker, type CheckerDeps } from '../checker/index.ts'
import type { Config, ConfigLoad } from '../config/index.ts'
import { joinErrors } from '../shared/index.ts'

import type { NotifierSetup } from './notifier-setup.ts'

/** Leave this much of the invocation for reporting a run that ran out of time. */
const REPORT_MARGIN_MS = 500

/** What the handler uses of the Lambda context. */
export type InvocationContext = { getRemainingTimeInMillis(): number }

export type CheckerHandlerDeps = {
  /** Everything a run needs except the config and the notifier. */
  run: Omit<CheckerDeps, 'config' | 'notifier'>
  /** Loads config.yaml at the start of every run, keeping the last good one (createConfigReloader). */
  loadConfig: (signal: AbortSignal) => Promise<ConfigLoad>
  /** Builds the notifier for the config's notifiers. */
  setupNotifier: (config: Config, signal: AbortSignal) => Promise<NotifierSetup>
}

/** How long a run may take: RUN_TIMEOUT_MS, or less when the invocation has less time left. */
export function runTimeoutMs(remainingMs: number): number {
  return Math.max(0, Math.min(RUN_TIMEOUT_MS, remainingMs - REPORT_MARGIN_MS))
}

/**
 * The checker's Lambda handler: one run per invocation, with the config read again at its
 * start, so an edit applies on the next run. A config that fails to load leaves the last
 * good one in use. The notifier is built on the first run and again when
 * alerting.notifiers changes or the last setup failed, instead of being kept for the
 * container's life. A failed run, config load or setup fails the invocation with every
 * problem in the error.
 */
export function createCheckerHandler({ run, loadConfig, setupNotifier }: CheckerHandlerDeps) {
  let setup: (NotifierSetup & { notifiers: string }) | undefined
  return async function handler(_event: unknown, context: InvocationContext): Promise<void> {
    const signal = AbortSignal.timeout(runTimeoutMs(context.getRemainingTimeInMillis()))
    const fail = (errors: (Error | undefined)[]) => {
      const failure = joinErrors(errors.filter((e) => e !== undefined))
      run.logger.error('run failed', { error: failure.message })
      return failure
    }

    const { config, error: configError } = await loadConfig(signal)
    if (configError) run.logger.error('config load failed', { error: configError.message })
    if (config === undefined) throw fail([configError])

    const notifiers = config.alerting.notifiers.join(',')
    if (setup === undefined || setup.error !== undefined || setup.notifiers !== notifiers) {
      setup = { ...(await setupNotifier(config, signal)), notifiers }
      if (setup.error) run.logger.error('notifier setup failed', { error: setup.error.message })
    }
    const { error } = await runChecker({ ...run, config, notifier: setup.notifier }, signal)
    if (configError || setup.error || error) throw fail([configError, setup.error, error])
  }
}
