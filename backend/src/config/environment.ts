/** The environment variables upcheck reads (see .env.example). */
export const ENV = {
  table: 'UPCHECK_TABLE',
  bucket: 'UPCHECK_BUCKET',
  statusKey: 'UPCHECK_STATUS_KEY',
  statusFile: 'UPCHECK_STATUS_FILE',
  ssmPrefix: 'UPCHECK_SSM_PREFIX',
  apiAddr: 'UPCHECK_API_ADDR',
  dynamoDbEndpoint: 'AWS_ENDPOINT_URL_DYNAMODB',
  lambdaRuntimeApi: 'AWS_LAMBDA_RUNTIME_API',
} as const

/**
 * Typed access to the environment variables, with the same defaults as the Go backend. An empty
 * variable counts as unset. Inject it rather than reading process.env, so tests can pass their own.
 */
export class Environment {
  constructor(private readonly vars: Readonly<Record<string, string | undefined>> = process.env) {}

  /** The DynamoDB table (default "upcheck"). */
  get tableName(): string {
    return this.get(ENV.table) ?? 'upcheck'
  }

  /** The S3 bucket that receives status.json in Lambda (required there). */
  get bucket(): string | undefined {
    return this.get(ENV.bucket)
  }

  /** The S3 key of status.json (default "status.json"). */
  get statusKey(): string {
    return this.get(ENV.statusKey) ?? 'status.json'
  }

  /** Where the local checker writes status.json, relative to the working directory. */
  get statusFile(): string {
    return this.get(ENV.statusFile) ?? '../web/public/status.json'
  }

  /** The prefix of the SSM SecureString parameters (default "/upcheck/"). */
  get ssmPrefix(): string {
    return this.get(ENV.ssmPrefix) ?? '/upcheck/'
  }

  /** Where the local API listens, Go style: ":8080" or "127.0.0.1:8080". */
  get apiAddr(): string {
    return this.get(ENV.apiAddr) ?? ':8080'
  }

  /** DynamoDB Local's URL. The AWS SDK reads it by itself; it is here for the local-only guard. */
  get dynamoDbEndpoint(): string | undefined {
    return this.get(ENV.dynamoDbEndpoint)
  }

  /** Whether the process runs inside AWS Lambda. */
  get isLambda(): boolean {
    return this.get(ENV.lambdaRuntimeApi) !== undefined
  }

  private get(name: string): string | undefined {
    const value = this.vars[name]
    return value === undefined || value === '' ? undefined : value
  }
}
