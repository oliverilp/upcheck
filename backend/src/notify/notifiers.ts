import type { NotifierName } from '../config/index.ts'
import type { SecretKey, Secrets } from '../secrets/index.ts'
import { errorMessage, joinErrors, type Logger } from '../shared/index.ts'

import { alertText, type Alert } from './alert.ts'

/** Delivers alerts. */
export type Notifier = {
  notify(alert: Alert, signal?: AbortSignal): Promise<void>
}

/** How long each notifier may take to deliver one alert. */
export const NOTIFY_TIMEOUT_MS = 5000

/**
 * A notifier failed. The message never contains a credential: the Telegram token is part
 * of the request URL and the Discord webhook URL is the credential.
 */
export class NotifierError extends Error {
  override name = 'NotifierError'
  /** Whether it failed because its time ran out. */
  readonly timedOut: boolean
  constructor(message: string, timedOut = false) {
    super(message)
    this.timedOut = timedOut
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
 * Sends every alert through several notifiers at once, each with its own timeout. One
 * failing doesn't stop the others; the failures are joined.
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
      if (failures.length > 0) throw joinErrors(failures)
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
      // Keys in Go's (sorted) order.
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
 * Builds the notifiers named in alerting.notifiers with their secrets. Like the Go version
 * it returns the ones it could build together with what went wrong for the others.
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
      if (name === 'telegram') {
        const [token = '', chatId = ''] = getAll(secrets, [
          'telegram-bot-token',
          'telegram-chat-id',
        ])
        notifiers.push(createTelegramNotifier({ ...deps, token, chatId }))
      } else {
        notifiers.push(
          createDiscordNotifier({ ...deps, webhookUrl: secrets.get('discord-webhook-url') }),
        )
      }
    } catch (error) {
      errors.push(new Error(`${name}: ${errorMessage(error)}`, { cause: error }))
    }
  }
  return { notifiers, error: errors.length > 0 ? joinErrors(errors) : undefined }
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

/** Posts JSON and fails on any non-2xx status with the status and the start of the body. */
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
    if (signal?.aborted) throw new SendTimeoutError()
    throw new Error(`send: ${describeFetchError(error)}`)
  }
  if (response.ok) {
    await response.body?.cancel()
    return
  }
  const text = await response.text().catch(() => '')
  throw new Error(`HTTP ${response.status}: ${text.slice(0, 300).trim()}`)
}

class SendTimeoutError extends Error {
  override message = 'send: context deadline exceeded'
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
  return new NotifierError(`${name}: ${message}`, error instanceof SendTimeoutError)
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}
