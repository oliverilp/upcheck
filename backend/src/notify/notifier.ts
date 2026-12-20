import type { Alert } from './alert.ts'

/**
 * Delivers alerts. An abstract class so it can be the injection token; NotifyModule binds it to
 * the log, or to the notifiers config.yaml enables.
 */
export abstract class Notifier {
  /** Sends the alert. `signal` aborts the attempt (the run's time limit, or a notifier timeout). */
  abstract notify(alert: Alert, signal?: AbortSignal): Promise<void>
}
