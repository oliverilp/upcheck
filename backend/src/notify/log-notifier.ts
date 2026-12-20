import { Logger } from '@nestjs/common'

import { type Alert, alertText } from './alert.ts'
import type { Notifier } from './notifier.ts'

/** Writes alerts to the log instead of sending them. It is the local default. */
export class LogNotifier implements Notifier {
  private readonly logger = new Logger(LogNotifier.name)

  notify(alert: Alert): Promise<void> {
    const { endpoint, transition } = alert
    this.logger.log('alert', {
      endpointId: endpoint.id,
      from: transition.from,
      to: transition.to,
      text: alertText(alert),
    })
    return Promise.resolve()
  }
}
