import { joinErrors } from '../common/errors.ts'
import type { Alert } from './alert.ts'
import type { Notifier } from './notifier.ts'

/** How long each notifier may take to deliver one alert. */
export const NOTIFIER_TIMEOUT_MS = 5000

/**
 * Sends every alert through several notifiers at once, each with its own timeout. One failing
 * doesn't stop the others; their errors are joined.
 */
export class MultiNotifier implements Notifier {
  constructor(
    readonly notifiers: readonly Notifier[],
    private readonly timeoutMs = NOTIFIER_TIMEOUT_MS,
  ) {}

  async notify(alert: Alert, signal?: AbortSignal): Promise<void> {
    const errors = await Promise.all(
      this.notifiers.map(async (notifier) => {
        const timeout = AbortSignal.timeout(this.timeoutMs)
        try {
          await notifier.notify(alert, signal ? AbortSignal.any([signal, timeout]) : timeout)
          return undefined
        } catch (error) {
          return error instanceof Error ? error : new Error(String(error))
        }
      }),
    )
    const error = joinErrors(errors)
    if (error) {
      throw error
    }
  }
}
