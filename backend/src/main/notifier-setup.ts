import type { Config } from '../config/index.ts'
import {
  combineNotifiers,
  createHoldingNotifier,
  notifiersFromConfig,
  type Notifier,
} from '../notify/index.ts'
import { loadSsmSecrets, secretKeysFor, type SsmSecretsDeps } from '../secrets/index.ts'
import { wrapError } from '../shared/index.ts'

/** How long reading the SSM parameters may take. */
export const SSM_TIMEOUT_MS = 5000

/** The notifier, and what went wrong building it. */
export type NotifierSetup = { notifier: Notifier; error?: Error | undefined }

/**
 * The configured notifiers with their secrets from SSM. A failure doesn't stop the
 * checker: it gets the notifiers that could be built, and the error to report. When none
 * of the configured ones could be built, alerts are held (they stay owed) rather than
 * counted as sent.
 */
export async function notifierFromSsm(
  config: Config,
  ssm: SsmSecretsDeps,
  signal?: AbortSignal,
): Promise<NotifierSetup> {
  const names = config.alerting.notifiers
  const timeout = AbortSignal.timeout(SSM_TIMEOUT_MS)
  try {
    const secrets = await loadSsmSecrets(
      ssm,
      secretKeysFor(names),
      signal ? AbortSignal.any([signal, timeout]) : timeout,
    )
    const built = notifiersFromConfig(names, secrets, { fetch })
    const error = built.error && wrapError('notifier setup', built.error)
    if (error && built.notifiers.length === 0) {
      return { notifier: createHoldingNotifier(error), error }
    }
    return { notifier: combineNotifiers(built.notifiers), error }
  } catch (cause) {
    const error = wrapError('notifier setup', cause)
    return { notifier: createHoldingNotifier(error), error }
  }
}
