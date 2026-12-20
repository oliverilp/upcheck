import { type SecretKey, envNameOf } from './secret-key.ts'
import { SecretMissingError } from './secret-missing.error.ts'
import type { Secrets, SecretsSource } from './secrets.ts'

/** Reads secrets from environment variables (a local .env), each when it is asked for. */
export class EnvSecretsSource implements SecretsSource {
  constructor(private readonly vars: Readonly<Record<string, string | undefined>> = process.env) {}

  load(): Promise<Secrets> {
    return Promise.resolve({
      get: (key: SecretKey) => {
        const value = this.vars[envNameOf(key)]
        if (!value) {
          throw new SecretMissingError(envNameOf(key))
        }
        return value
      },
    })
  }
}
