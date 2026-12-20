import { findEndpoint, type Config } from '../config/index.ts'
import type { Transition } from '../domain/index.ts'
import { NotifierError, type Alert, type Notifier } from '../notify/index.ts'
import { errorMessage, wrapError, type Sleep } from '../shared/index.ts'
import type { CheckerStore } from '../store/index.ts'

/**
 * The pause between two alerts: under Telegram's one message a second per chat and
 * Discord's five requests per two seconds per webhook.
 */
export const ALERT_GAP_MS = 1000

/** The longest Retry-After a run waits for. A longer one leaves the rest for the next run. */
export const MAX_RETRY_WAIT_MS = 10_000

export type AlertDeps = {
  config: Config
  store: CheckerStore
  notifier: Notifier
  sleep: Sleep
}

/**
 * Sends the alerts that are owed, oldest first and one at a time, ALERT_GAP_MS apart, and
 * clears each one once it is delivered. A failed alert stays owed, so the next run sends it
 * again: alerts are delivered at least once.
 *
 * On a 429 it waits the Retry-After (up to MAX_RETRY_WAIT_MS) and tries once more. A longer
 * wait, a second 429 or the run running out of time leaves the rest for the next run. An
 * alert for an endpoint that left the config is dropped. Resolves with the failures.
 */
export async function sendAlerts(
  { config, store, notifier, sleep }: AlertDeps,
  owed: readonly Transition[],
  signal?: AbortSignal,
): Promise<Error[]> {
  const errors: Error[] = []
  let sentBefore = false
  for (const transition of owed) {
    const endpoint = findEndpoint(config, transition.endpointId)
    if (endpoint) {
      if (sentBefore && !(await pause(sleep, ALERT_GAP_MS, signal))) break
      sentBefore = true
      const alert: Alert = { endpoint, transition, pageUrl: pageUrl(config, endpoint.id) }
      let failure = await deliver(notifier, alert, signal)
      const wait = retryAfterMs(failure)
      if (wait !== undefined && wait <= MAX_RETRY_WAIT_MS) {
        if (!(await pause(sleep, wait, signal))) break
        failure = await deliver(notifier, alert, signal)
      }
      if (failure) {
        errors.push(new Error(`${endpoint.id}: alert: ${errorMessage(failure)}`))
        if (retryAfterMs(failure) !== undefined || signal?.aborted) break
        continue
      }
    }
    await store.clearAlert(transition, signal).catch((error: unknown) => {
      errors.push(wrapError(`${transition.endpointId}: clear alert`, error))
    })
  }
  return errors
}

/** The error, or undefined when the alert went out. */
function deliver(notifier: Notifier, alert: Alert, signal?: AbortSignal) {
  return notifier.notify(alert, signal).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  )
}

/** Waits; false when the run was cancelled first. */
function pause(sleep: Sleep, ms: number, signal?: AbortSignal): Promise<boolean> {
  return sleep(ms, signal).then(
    () => true,
    () => false,
  )
}

function retryAfterMs(failure: Error | undefined): number | undefined {
  return failure instanceof NotifierError ? failure.retryAfterMs : undefined
}

function pageUrl(config: Config, endpointId: string): string {
  return config.site.url === '' ? '' : `${config.site.url}/endpoints/${endpointId}`
}
