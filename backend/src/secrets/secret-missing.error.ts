/** A secret isn't set. `where` names the environment variable or SSM parameters. */
export class SecretMissingError extends Error {
  override readonly name = 'SecretMissingError'

  constructor(where: string) {
    super(`secret is not set: ${where}`)
  }
}
