import type { Config } from '../config/index.ts'
import { combineNotifiers, notifiersFromConfig, type Notifier } from '../notify/index.ts'
import { loadSsmSecrets, secretKeysFor, type SsmSecretsDeps } from '../secrets/index.ts'
import { wrapError } from '../shared/index.ts'

/**
 * The configured notifiers with their secrets from SSM. A failure doesn't stop the
 * checker: it gets the notifiers that could be built, and the error to report on every
 * run, so a broken alert setup can't go unnoticed.
 */
export async function notifierFromSsm(
  config: Config,
  ssm: SsmSecretsDeps,
): Promise<{ notifier: Notifier; error?: Error | undefined }> {
  const names = config.alerting.notifiers
  try {
    const secrets = await loadSsmSecrets(ssm, secretKeysFor(names))
    const { notifiers, error } = notifiersFromConfig(names, secrets, { fetch })
    return {
      notifier: combineNotifiers(notifiers),
      error: error && wrapError('notifier setup', error),
    }
  } catch (error) {
    return { notifier: combineNotifiers([]), error: wrapError('notifier setup', error) }
  }
}
