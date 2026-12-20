// Wiring the entry points share: environment variable names, the local-mode guard, the
// logger and the AWS clients.

export {
  createDynamoClient,
  createGetParameter,
  createGetParameters,
  createPutObject,
} from './clients.ts'
export {
  DEFAULTS,
  ENV,
  envOr,
  isLocalUrl,
  parseListenAddr,
  RemoteAwsError,
  requireEnv,
  requireLocalDynamoDB,
  type Env,
} from './env.ts'
export { createLogger } from './logger.ts'
