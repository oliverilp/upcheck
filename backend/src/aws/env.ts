// The environment variables the entry points read, and the local-mode safety guard. The
// composition roots in src/main pass process.env in; nothing here reads it.

export type Env = Readonly<Record<string, string | undefined>>

export const ENV = {
  table: 'UPCHECK_TABLE',
  bucket: 'UPCHECK_BUCKET',
  statusKey: 'UPCHECK_STATUS_KEY',
  statusFile: 'UPCHECK_STATUS_FILE',
  ssmPrefix: 'UPCHECK_SSM_PREFIX',
  configFile: 'UPCHECK_CONFIG_FILE',
  configParameter: 'UPCHECK_CONFIG_PARAMETER',
  apiAddr: 'UPCHECK_API_ADDR',
  dynamoDbUrl: 'AWS_ENDPOINT_URL_DYNAMODB',
} as const

export const DEFAULTS = {
  table: 'upcheck',
  statusKey: 'status.json',
  /** Relative to backend/: Vite serves web/public. */
  statusFile: '../web/public/status.json',
  ssmPrefix: '/upcheck/',
  /** Relative to backend/. */
  configFile: 'config.yaml',
  apiAddr: ':8080',
} as const

/** The variable, or `fallback` when it is unset or empty. */
export function envOr(env: Env, name: string, fallback: string): string {
  const value = env[name]
  return value === undefined || value === '' ? fallback : value
}

/** The variable; throws when it is unset or empty, naming it. */
export function requireEnv(env: Env, name: string): string {
  const value = env[name]
  if (value === undefined || value === '') throw new Error(`${name} is not set`)
  return value
}

/** A local run would have reached real AWS. */
export class RemoteAwsError extends Error {
  override name = 'RemoteAwsError'
}

/**
 * Guards local runs: unless allowRemote is set, AWS_ENDPOINT_URL_DYNAMODB must point at a
 * local DynamoDB, so a missing .env can't write to a real table through your AWS profile.
 */
export function requireLocalDynamoDB(env: Env, allowRemote: boolean): void {
  if (allowRemote) return
  const raw = env[ENV.dynamoDbUrl] ?? ''
  const refusing = 'refusing to use real AWS from a local run'
  if (raw === '') {
    throw new RemoteAwsError(
      `${refusing}: ${ENV.dynamoDbUrl} is not set (copy .env.example to .env, run through \`task\`, or pass --allow-remote-aws)`,
    )
  }
  if (!isLocalUrl(raw)) {
    throw new RemoteAwsError(
      `${refusing}: ${ENV.dynamoDbUrl}=${raw} is not a local address (pass --allow-remote-aws to mean it)`,
    )
  }
}

/** Whether the URL's host is this machine. */
export function isLocalUrl(raw: string): boolean {
  const host = URL.parse(raw)?.hostname
  return (
    host !== undefined && ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'].includes(host)
  )
}

/** UPCHECK_API_ADDR (":8080", "127.0.0.1:8082") to a hostname and port. */
export function parseListenAddr(addr: string): { hostname?: string | undefined; port: number } {
  const colon = addr.lastIndexOf(':')
  const host = addr.slice(0, colon).replace(/^\[(.*)\]$/, '$1')
  const port = Number(addr.slice(colon + 1))
  if (colon < 0 || !Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`${ENV.apiAddr}=${addr} is not a host:port address`)
  }
  return { hostname: host === '' ? undefined : host, port }
}
