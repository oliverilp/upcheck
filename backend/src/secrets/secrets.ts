import type { SecretKey } from './secret-key.ts'

/** Secret values, already read. get() throws SecretMissingError for a secret that isn't set. */
export interface Secrets {
  get(key: SecretKey): string
}

/**
 * Where the notifier credentials come from: environment variables locally, SSM Parameter Store
 * in Lambda. An abstract class so it can be the injection token (SecretsModule binds it).
 */
export abstract class SecretsSource {
  /** Reads the given secrets. */
  abstract load(keys: readonly SecretKey[]): Promise<Secrets>
}
