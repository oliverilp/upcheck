import { RUN_TIMEOUT_MS, runChecker, type CheckerDeps } from '../checker/index.ts'
import { joinErrors } from '../shared/index.ts'

import type { NotifierSetup } from './notifier-setup.ts'

/** Leave this much of the invocation for reporting a run that ran out of time. */
const REPORT_MARGIN_MS = 500

/** What the handler uses of the Lambda context. */
export type InvocationContext = { getRemainingTimeInMillis(): number }

export type CheckerHandlerDeps = {
  /** Everything a run needs except the notifier. */
  run: Omit<CheckerDeps, 'notifier'>
  /** Builds the notifier: on the first invocation, then again on every one while it failed. */
  setupNotifier: (signal: AbortSignal) => Promise<NotifierSetup>
}

/** How long a run may take: RUN_TIMEOUT_MS, or less when the invocation has less time left. */
export function runTimeoutMs(remainingMs: number): number {
  return Math.max(0, Math.min(RUN_TIMEOUT_MS, remainingMs - REPORT_MARGIN_MS))
}

/**
 * The checker's Lambda handler: one run per invocation. A notifier setup that failed is
 * retried on the next invocation instead of being kept for the container's life. A failed
 * run, or a failed setup, fails the invocation with every problem in the error.
 */
export function createCheckerHandler({ run, setupNotifier }: CheckerHandlerDeps) {
  let setup: NotifierSetup | undefined
  return async function handler(_event: unknown, context: InvocationContext): Promise<void> {
    const signal = AbortSignal.timeout(runTimeoutMs(context.getRemainingTimeInMillis()))
    if (setup === undefined || setup.error !== undefined) {
      setup = await setupNotifier(signal)
      if (setup.error) run.logger.error('notifier setup failed', { error: setup.error.message })
    }
    const { error } = await runChecker({ ...run, notifier: setup.notifier }, signal)
    const errors = [setup.error, error].filter((e) => e !== undefined)
    if (errors.length > 0) {
      const failure = joinErrors(errors)
      run.logger.error('run failed', { error: failure.message })
      throw failure
    }
  }
}
