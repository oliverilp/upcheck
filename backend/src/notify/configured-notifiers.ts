import type { NotifierName } from '../config/app-config.ts'
import { errorMessage, joinErrors } from '../common/errors.ts'
import { SecretKey } from '../secrets/secret-key.ts'
import type { Secrets } from '../secrets/secrets.ts'
import { DiscordNotifier } from './discord-notifier.ts'
import type { Notifier } from './notifier.ts'
import { TelegramNotifier } from './telegram-notifier.ts'

/** The notifiers that could be built, and why the others couldn't (undefined when all could). */
export interface ConfiguredNotifiers {
  readonly notifiers: Notifier[]
  readonly error: Error | undefined
}

/**
 * Builds the notifiers named in alerting.notifiers with their secrets. A notifier whose secrets
 * are missing is left out and named in the error; the others still work.
 */
export function configuredNotifiers(
  names: readonly NotifierName[],
  secrets: Secrets,
): ConfiguredNotifiers {
  const notifiers: Notifier[] = []
  const errors: (Error | undefined)[] = []
  for (const name of names) {
    try {
      notifiers.push(build(name, secrets))
    } catch (error) {
      errors.push(new Error(`${name}: ${errorMessage(error)}`, { cause: error }))
    }
  }
  return { notifiers, error: joinErrors(errors) }
}

function build(name: NotifierName, secrets: Secrets): Notifier {
  switch (name) {
    case 'telegram': {
      // Read both, so that the error names every missing secret.
      const [token, chatId] = readAll(secrets, [
        SecretKey.telegramBotToken,
        SecretKey.telegramChatId,
      ])
      return new TelegramNotifier({ token, chatId })
    }
    case 'discord': {
      const [webhookUrl] = readAll(secrets, [SecretKey.discordWebhookUrl])
      return new DiscordNotifier(webhookUrl)
    }
  }
}

function readAll<const K extends readonly SecretKey[]>(
  secrets: Secrets,
  keys: K,
): { [I in keyof K]: string } {
  const errors: Error[] = []
  const values = keys.map((key) => {
    try {
      return secrets.get(key)
    } catch (error) {
      errors.push(error instanceof Error ? error : new Error(String(error)))
      return ''
    }
  })
  const error = joinErrors(errors)
  if (error) {
    throw error
  }
  return values as { [I in keyof K]: string }
}
