import { type Alert, alertText } from './alert.ts'
import type { Notifier } from './notifier.ts'
import { postJson } from './post-json.ts'
import { NotifyError } from './notify.error.ts'

/** Sends alerts to a Discord channel webhook. The webhook URL is the credential. */
export class DiscordNotifier implements Notifier {
  constructor(private readonly webhookUrl: string) {}

  async notify(alert: Alert, signal?: AbortSignal): Promise<void> {
    const body = {
      // No @everyone or role pings, whatever an endpoint's name says.
      allowed_mentions: { parse: [] },
      content: alertText(alert),
    }
    // The path holds the webhook's id and token; redacting it also covers a URL encoded differently.
    const path = URL.canParse(this.webhookUrl) ? new URL(this.webhookUrl).pathname : ''
    const secrets = [this.webhookUrl, ...(path.length > 1 ? [path] : [])]
    try {
      await postJson(this.webhookUrl, body, secrets, signal)
    } catch (error) {
      throw NotifyError.of('discord', error)
    }
  }
}
