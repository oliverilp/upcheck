// Alerts when an endpoint goes down or comes back: to Telegram, to Discord, or to the log.
// Credentials never appear in errors.

export { alertText, humanDuration, type Alert } from './alert.ts'
export {
  combineNotifiers,
  createDiscordNotifier,
  createHoldingNotifier,
  createLogNotifier,
  createTelegramNotifier,
  NOTIFY_TIMEOUT_MS,
  NotifierError,
  notifiersFromConfig,
  type HttpNotifierDeps,
  type Notifier,
} from './notifiers.ts'
