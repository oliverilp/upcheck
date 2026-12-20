import type { Notifier } from './notifier.ts'

/**
 * The notifier a checker run alerts through, and what went wrong setting it up. In Lambda a failed
 * setup (a missing SSM parameter, say) doesn't stop the checks: the handler reports `error` with
 * every run instead, so a broken alert setup can't go unnoticed.
 */
export class NotifierSetup {
  constructor(
    readonly notifier: Notifier,
    readonly error?: Error,
  ) {}
}
