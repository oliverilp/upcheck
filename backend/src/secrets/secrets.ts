import type { GetParametersCommandInput, GetParametersCommandOutput } from '@aws-sdk/client-ssm'

import type { NotifierName } from '../config/index.ts'
import { wrapError } from '../shared/index.ts'

/** The secrets upcheck uses. These are parameter names, not values. */
export type SecretKey = 'telegram-bot-token' | 'telegram-chat-id' | 'discord-webhook-url'

/** A secret isn't set. The message names it, never its value. */
export class MissingSecretError extends Error {
  override name = 'MissingSecretError'
}

/** Secret values, already loaded. */
export type Secrets = {
  /** The value, or throws MissingSecretError. */
  get(key: SecretKey): string
}

/** The environment variable holding a secret locally, e.g. TELEGRAM_BOT_TOKEN. */
export function secretEnvName(key: SecretKey): string {
  return key.toUpperCase().replaceAll('-', '_')
}

/** The secrets each notifier needs. A new notifier name doesn't compile until it is listed. */
export const NOTIFIER_SECRETS: Record<NotifierName, readonly SecretKey[]> = {
  telegram: ['telegram-bot-token', 'telegram-chat-id'],
  discord: ['discord-webhook-url'],
}

/** The secrets the enabled notifiers need. */
export function secretKeysFor(notifiers: readonly NotifierName[]): SecretKey[] {
  return notifiers.flatMap((name) => NOTIFIER_SECRETS[name])
}

/** Secrets from environment variables (a local .env). The composition root passes process.env. */
export function createEnvSecrets(env: Readonly<Record<string, string | undefined>>): Secrets {
  return {
    get(key) {
      const value = env[secretEnvName(key)]
      if (!value) throw new MissingSecretError(`secret is not set: ${secretEnvName(key)}`)
      return value
    },
  }
}

export type SsmSecretsDeps = {
  /** SSM's GetParameters, e.g. `(input, signal) => ssm.send(new GetParametersCommand(input), { abortSignal: signal })`. */
  getParameters: (
    input: GetParametersCommandInput,
    signal?: AbortSignal,
  ) => Promise<GetParametersCommandOutput>
  /** Parameter name prefix, e.g. "/upcheck/". */
  prefix: string
}

/**
 * Reads prefix+key for every key from SSM Parameter Store in one GetParameters call (at
 * most 10 names), decrypting SecureStrings, and keeps the values. Missing parameters are an
 * error that names them.
 */
export async function loadSsmSecrets(
  { getParameters, prefix }: SsmSecretsDeps,
  keys: readonly SecretKey[],
  signal?: AbortSignal,
): Promise<Secrets> {
  const values = new Map<SecretKey, string>()
  if (keys.length > 0) {
    const byName = new Map(keys.map((key) => [prefix + key, key]))
    const out = await getParameters(
      { Names: [...byName.keys()], WithDecryption: true },
      signal,
    ).catch((error: unknown) => {
      throw wrapError('read SSM parameters', error)
    })
    if (out.InvalidParameters?.length) {
      throw new MissingSecretError(
        `secret is not set: SSM parameters ${out.InvalidParameters.join(', ')}`,
      )
    }
    for (const parameter of out.Parameters ?? []) {
      const key = byName.get(parameter.Name ?? '')
      if (key !== undefined && parameter.Value) values.set(key, parameter.Value)
    }
  }
  return {
    get(key) {
      const value = values.get(key)
      if (!value) throw new MissingSecretError(`secret is not set: ${key}`)
      return value
    },
  }
}
