/**
 * A notifier failed. The message never contains the credential (the Telegram token is part of
 * the request URL and the Discord webhook URL is the credential), so there is deliberately no
 * `cause`: the original error's message could contain it. `timedOut` keeps the one fact callers
 * and tests need from it.
 */
export class NotifyError extends Error {
  override readonly name = 'NotifyError'

  constructor(
    message: string,
    readonly timedOut = false,
  ) {
    super(message)
  }

  /** The error of a named notifier: "telegram: HTTP 401: ...". */
  static of(notifier: string, error: unknown): NotifyError {
    return error instanceof NotifyError
      ? new NotifyError(`${notifier}: ${error.message}`, error.timedOut)
      : new NotifyError(`${notifier}: failed`)
  }
}
