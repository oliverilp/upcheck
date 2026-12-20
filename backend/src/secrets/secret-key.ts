import type { NotifierName } from '../config/app-config.ts'

/** The secrets upcheck uses. These are parameter names, not values. */
export const SecretKey = {
  telegramBotToken: 'telegram-bot-token',
  telegramChatId: 'telegram-chat-id',
  discordWebhookUrl: 'discord-webhook-url',
} as const
export type SecretKey = (typeof SecretKey)[keyof typeof SecretKey]

/** The secrets each notifier needs. */
const KEYS_BY_NOTIFIER: Record<NotifierName, readonly SecretKey[]> = {
  telegram: [SecretKey.telegramBotToken, SecretKey.telegramChatId],
  discord: [SecretKey.discordWebhookUrl],
}

/** The secrets the enabled notifiers need, in their order. */
export function secretKeysFor(notifiers: readonly NotifierName[]): SecretKey[] {
  return notifiers.flatMap((notifier) => KEYS_BY_NOTIFIER[notifier])
}

/** The environment variable holding a secret locally, e.g. TELEGRAM_BOT_TOKEN. */
export function envNameOf(key: SecretKey): string {
  return key.toUpperCase().replaceAll('-', '_')
}
