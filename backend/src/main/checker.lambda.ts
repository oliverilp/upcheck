// The checker in AWS Lambda (handler `index.handler`), invoked every minute by
// EventBridge: each invocation is one run. status.json goes to S3; notifier secrets come
// from SSM Parameter Store on the first invocation (and again while that fails). The
// dependencies are built once per cold start; see ARCHITECTURE.md.

import config from 'virtual:upcheck-config'

import {
  createDynamoClient,
  createGetParameters,
  createLogger,
  createPutObject,
  DEFAULTS,
  ENV,
  envOr,
  requireEnv,
} from '../aws/index.ts'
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
    config,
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
  setupNotifier: (signal) => notifierFromSsm(config, ssm, signal),
})
