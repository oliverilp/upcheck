import { GetParametersCommand, type SSMClient } from '@aws-sdk/client-ssm'

import { wrapError } from '../common/errors.ts'
import type { SecretKey } from './secret-key.ts'
import { SecretMissingError } from './secret-missing.error.ts'
import type { Secrets, SecretsSource } from './secrets.ts'

/**
 * Reads secrets from SSM Parameter Store: `<prefix><key>` SecureStrings, decrypted, all in one
 * GetParameters call (at most 10 names). The checker Lambda loads them once per cold start.
 */
export class SsmSecretsSource implements SecretsSource {
  constructor(
    private readonly ssm: SSMClient,
    private readonly prefix: string,
  ) {}

  async load(keys: readonly SecretKey[]): Promise<Secrets> {
    const values = new Map<SecretKey, string>()
    if (keys.length > 0) {
      const keyByName = new Map(keys.map((key) => [this.prefix + key, key]))
      const output = await this.ssm
        .send(new GetParametersCommand({ Names: [...keyByName.keys()], WithDecryption: true }))
        .catch((error: unknown) => {
          throw wrapError('read SSM parameters', error)
        })
      if (output.InvalidParameters?.length) {
        throw new SecretMissingError(`SSM parameters ${output.InvalidParameters.join(', ')}`)
      }
      for (const { Name, Value } of output.Parameters ?? []) {
        const key = Name === undefined ? undefined : keyByName.get(Name)
        if (key && Value) {
          values.set(key, Value)
        }
      }
    }
    return {
      get: (key) => {
        const value = values.get(key)
        if (!value) {
          throw new SecretMissingError(key)
        }
        return value
      },
    }
  }
}
