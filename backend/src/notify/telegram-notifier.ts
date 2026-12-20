import { type Alert, alertText } from './alert.ts'
import type { Notifier } from './notifier.ts'
import { NotifyError } from './notify.error.ts'
import { postJson } from './post-json.ts'

export interface TelegramOptions {
  readonly token: string
  readonly chatId: string
  /** Defaults to https://api.telegram.org (tests point it elsewhere). */
  readonly baseUrl?: string
}

/** Sends alerts with the Bot API's sendMessage. */
export class TelegramNotifier implements Notifier {
  constructor(private readonly options: TelegramOptions) {}

  async notify(alert: Alert, signal?: AbortSignal): Promise<void> {
    const { token, chatId, baseUrl = 'https://api.telegram.org' } = this.options
    const body = {
      chat_id: chatId,
      link_preview_options: { is_disabled: true },
      text: alertText(alert),
    }
    try {
      await postJson(`${baseUrl}/bot${token}/sendMessage`, body, [token], signal)
    } catch (error) {
      throw NotifyError.of('telegram', error)
    }
  }
}
