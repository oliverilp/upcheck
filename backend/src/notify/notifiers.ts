import type { NotifierName } from '../config/index.ts'
import { NOTIFIER_SECRETS, type SecretKey, type Secrets } from '../secrets/index.ts'
import { errorMessage, joinErrors, type Logger } from '../shared/index.ts'

import { alertText, type Alert } from './alert.ts'

/** Delivers alerts. */
export type Notifier = {
  notify(alert: Alert, signal?: AbortSignal): Promise<void>
}

/** How long each notifier may take to deliver one alert. */
export const NOTIFY_TIMEOUT_MS = 5000

/** What else is known about a failed send. */
export type SendFailure = {
  /** It failed because its time ran out. */
  timedOut?: boolean | undefined
  /** The service rate-limited it (HTTP 429) and asked to wait this long before retrying. */
  retryAfterMs?: number | undefined
}

/**
 * A notifier failed. The message never contains a credential: the Telegram token is part
 * of the request URL and the Discord webhook URL is the credential.
 */
export class NotifierError extends Error {
  override name = 'NotifierError'
  readonly timedOut: boolean
  readonly retryAfterMs: number | undefined
  constructor(message: string, failure: SendFailure = {}) {
    super(message)
    this.timedOut = failure.timedOut ?? false
    this.retryAfterMs = failure.retryAfterMs
  }
}

/** Writes alerts to the log instead of sending them: the local default. */
export function createLogNotifier(logger: Logger): Notifier {
  return {
    notify(alert) {
      logger.info('alert', {
        endpointId: alert.endpoint.id,
        from: alert.transition.from,
        to: alert.transition.to,
        text: alertText(alert),
      })
      return Promise.resolve()
    },
  }
}

/**
 * Sends nothing and fails every alert as "retry later", so the checker keeps it owed: for
 * when no notifier could be set up (SSM unreachable, say). Without it an empty set of
 * notifiers would count every alert as delivered.
 */
export function createHoldingNotifier(reason: Error): Notifier {
  return {
    notify: () =>
      Promise.reject(
        new NotifierError(`held until the notifiers work: ${reason.message}`, {
          retryAfterMs: Number.POSITIVE_INFINITY,
        }),
      ),
  }
}

/**
 * Sends every alert through several notifiers at once, each with its own timeout. One
 * failing doesn't stop the others; the failures are joined into one NotifierError that
 * asks for the longest Retry-After any of them got.
 */
export function combineNotifiers(
  notifiers: readonly Notifier[],
  timeoutMs = NOTIFY_TIMEOUT_MS,
): Notifier {
  return {
    async notify(alert, signal) {
      const results = await Promise.allSettled(
        notifiers.map((notifier) => {
          const timeout = AbortSignal.timeout(timeoutMs)
          return notifier.notify(alert, signal ? AbortSignal.any([signal, timeout]) : timeout)
        }),
      )
      const failures = results.flatMap((r) => (r.status === 'rejected' ? [asError(r.reason)] : []))
      if (failures.length === 0) return
      const waits = failures.flatMap((e) =>
        e instanceof NotifierError && e.retryAfterMs !== undefined ? [e.retryAfterMs] : [],
      )
      throw new NotifierError(joinErrors(failures).message, {
        timedOut: failures.some(
          (e) => (e instanceof NotifierError && e.timedOut) || e.name === 'TimeoutError',
        ),
        retryAfterMs: waits.length > 0 ? Math.max(...waits) : undefined,
      })
    },
  }
}

export type HttpNotifierDeps = {
  /** The fetch to send with (the global fetch in production). */
  fetch: typeof fetch
}

/** Sends alerts with the Telegram Bot API's sendMessage. */
export function createTelegramNotifier(
  deps: HttpNotifierDeps & { token: string; chatId: string; baseUrl?: string },
): Notifier {
  const baseUrl = deps.baseUrl ?? 'https://api.telegram.org'
  return {
    async notify(alert, signal) {
      const body = {
        chat_id: deps.chatId,
        link_preview_options: { is_disabled: true },
        text: alertText(alert),
      }
      await post(deps.fetch, `${baseUrl}/bot${deps.token}/sendMessage`, body, signal).catch(
        (error: unknown) => {
          throw redacted('telegram', error, [deps.token])
        },
      )
    },
  }
}

/** Sends alerts to a Discord channel webhook. */
export function createDiscordNotifier(deps: HttpNotifierDeps & { webhookUrl: string }): Notifier {
  const secrets = [deps.webhookUrl, URL.parse(deps.webhookUrl)?.pathname ?? ''] // the path holds the id and token
  return {
    async notify(alert, signal) {
      const body = { allowed_mentions: { parse: [] }, content: alertText(alert) }
      await post(deps.fetch, deps.webhookUrl, body, signal).catch((error: unknown) => {
        throw redacted('discord', error, secrets)
      })
    },
  }
}

/**
 * Builds the notifiers named in alerting.notifiers with their secrets. It returns the ones
 * it could build together with what went wrong for the others.
 */
export function notifiersFromConfig(
  names: readonly NotifierName[],
  secrets: Secrets,
  deps: HttpNotifierDeps,
): { notifiers: Notifier[]; error?: Error | undefined } {
  const notifiers: Notifier[] = []
  const errors: Error[] = []
  for (const name of names) {
    try {
      notifiers.push(buildNotifier(name, secrets, deps))
    } catch (error) {
      errors.push(new Error(`${name}: ${errorMessage(error)}`, { cause: error }))
    }
  }
  return { notifiers, error: errors.length > 0 ? joinErrors(errors) : undefined }
}

/** One notifier. A new name in NOTIFIER_NAMES doesn't compile until it has a case here. */
function buildNotifier(name: NotifierName, secrets: Secrets, deps: HttpNotifierDeps): Notifier {
  const [first = '', second = ''] = getAll(secrets, NOTIFIER_SECRETS[name])
  switch (name) {
    case 'telegram':
      return createTelegramNotifier({ ...deps, token: first, chatId: second })
    case 'discord':
      return createDiscordNotifier({ ...deps, webhookUrl: first })
    default: {
      const unknown: never = name
      throw new Error(`no notifier named ${String(unknown)}`)
    }
  }
}

/** Reads several secrets, reporting every missing one at once. */
function getAll(secrets: Secrets, keys: readonly SecretKey[]): string[] {
  const values: string[] = []
  const errors: Error[] = []
  for (const key of keys) {
    try {
      values.push(secrets.get(key))
    } catch (error) {
      errors.push(asError(error))
    }
  }
  if (errors.length > 0) throw joinErrors(errors)
  return values
}

/**
 * Posts JSON and fails on any non-2xx status with the status and the start of the body. A
 * 429 carries the wait the service asked for.
 */
async function post(
  send: typeof fetch,
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response
  try {
    response = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ?? null,
    })
  } catch (error) {
    if (signal?.aborted) {
      const timedOut = signal.reason instanceof Error && signal.reason.name === 'TimeoutError'
      throw new SendError(timedOut ? 'send: timed out' : 'send: cancelled', { timedOut })
    }
    throw new SendError(`send: ${describeFetchError(error)}`)
  }
  if (response.ok) {
    await response.body?.cancel()
    return
  }
  const text = await response.text().catch(() => '')
  throw new SendError(`HTTP ${response.status}: ${text.slice(0, 300).trim()}`, {
    retryAfterMs: response.status === 429 ? retryAfterMs(response, text) : undefined,
  })
}

class SendError extends Error {
  readonly failure: SendFailure
  constructor(message: string, failure: SendFailure = {}) {
    super(message)
    this.failure = failure
  }
}

/**
 * The wait a 429 asks for: the Retry-After header in seconds, else `retry_after` in the
 * JSON body (Telegram's `parameters.retry_after`, Discord's `retry_after`).
 */
function retryAfterMs(response: Response, body: string): number | undefined {
  const seconds =
    /^\d+(\.\d+)?$/.exec(response.headers.get('retry-after')?.trim() ?? '')?.[0] ??
    /"retry_after"\s*:\s*(\d+(\.\d+)?)/.exec(body)?.[1]
  return seconds === undefined ? undefined : Math.ceil(Number(seconds) * 1000)
}

/** What went wrong in fetch, from the error codes of its cause chain: never the URL. */
function describeFetchError(error: unknown): string {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ('code' in e && typeof e.code === 'string') return e.code
  }
  return 'request failed'
}

/** A NotifierError with every secret replaced by [redacted]. */
function redacted(name: string, error: unknown, secrets: readonly string[]): NotifierError {
  const message = secrets
    .filter((secret) => secret !== '')
    .reduce((text, secret) => text.replaceAll(secret, '[redacted]'), errorMessage(error))
  return new NotifierError(`${name}: ${message}`, error instanceof SendError ? error.failure : {})
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}
