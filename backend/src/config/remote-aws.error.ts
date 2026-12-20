/** A local run would have used real AWS. See requireLocalDynamoDb. */
export class RemoteAwsError extends Error {
  override readonly name = 'RemoteAwsError'

  constructor(detail: string) {
    super(`refusing to use real AWS from a local run: ${detail}`)
  }
}
