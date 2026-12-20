import { ENV, type Environment } from './environment.ts'
import { RemoteAwsError } from './remote-aws.error.ts'

/**
 * Guards local runs: unless allowRemote is set (`--allow-remote-aws`), AWS_ENDPOINT_URL_DYNAMODB
 * must point at a local DynamoDB, so a missing .env can't write to a real table through your AWS
 * profile.
 */
export function requireLocalDynamoDb(env: Environment, allowRemote: boolean): void {
  if (allowRemote) {
    return
  }
  const url = env.dynamoDbEndpoint
  if (url === undefined) {
    throw new RemoteAwsError(
      `${ENV.dynamoDbEndpoint} is not set (copy .env.example to .env, run through \`task\`, or pass --allow-remote-aws)`,
    )
  }
  if (!isLocalUrl(url)) {
    throw new RemoteAwsError(
      `${ENV.dynamoDbEndpoint}=${url} is not a local address (pass --allow-remote-aws to mean it)`,
    )
  }
}

/** Whether the URL's host is this machine. */
export function isLocalUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname
    return ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'].includes(host)
  } catch {
    return false
  }
}
