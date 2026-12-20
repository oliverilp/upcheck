// The checker in AWS Lambda (handler `index.handler`), invoked every minute by
// EventBridge: each invocation is one run. config.yaml is read from the SSM parameter
// UPCHECK_CONFIG_PARAMETER at the start of every run; status.json goes to S3; notifier
// secrets come from SSM Parameter Store when the notifiers change (and again while that
// fails). The dependencies are built once per cold start; see ARCHITECTURE.md.

import {
  createDynamoClient,
  createGetParameter,
  createGetParameters,
  createLogger,
  createPutObject,
  DEFAULTS,
  ENV,
  envOr,
  requireEnv,
} from '../aws/index.ts'
import { createConfigReloader, ssmConfigSource } from '../config/index.ts'
import { createHttpProber } from '../probe/index.ts'
import { createS3Publisher } from '../publish/index.ts'
import { sleep } from '../shared/index.ts'
import { createDynamoStore } from '../store/index.ts'

import { createCheckerHandler } from './checker-handler.ts'
import { notifierFromSsm } from './notifier-setup.ts'

const env = process.env
const ssm = {
  getParameters: createGetParameters(),
  prefix: envOr(env, ENV.ssmPrefix, DEFAULTS.ssmPrefix),
}

export const handler = createCheckerHandler({
  run: {
    store: createDynamoStore({
      client: createDynamoClient(),
      table: envOr(env, ENV.table, DEFAULTS.table),
    }),
    prober: createHttpProber(),
    publisher: createS3Publisher({
      putObject: createPutObject(),
      bucket: requireEnv(env, ENV.bucket),
      key: envOr(env, ENV.statusKey, DEFAULTS.statusKey),
    }),
    clock: () => new Date(),
    sleep,
    logger: createLogger('upcheck-checker'),
  },
  loadConfig: createConfigReloader(
    ssmConfigSource({
      getParameter: createGetParameter(),
      name: requireEnv(env, ENV.configParameter),
    }),
  ),
  setupNotifier: (config, signal) => notifierFromSsm(config, ssm, signal),
})
