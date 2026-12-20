// The checker in AWS Lambda (handler `index.handler`), invoked every minute by
// EventBridge: each invocation is one run. status.json goes to S3; notifier secrets come
// from SSM Parameter Store, read once per cold start. Everything is built once per cold
// start; see ARCHITECTURE.md.

import type { Context } from 'aws-lambda'
import config from 'virtual:upcheck-config'

import {
  createDynamoClient,
  createGetParameters,
  createLogger,
  createPutObject,
  DEFAULTS,
  ENV,
  envOr,
} from '../aws/index.ts'
import { RUN_TIMEOUT_MS, runChecker, type CheckerDeps } from '../checker/index.ts'
import { createHttpProber } from '../probe/index.ts'
import { createS3Publisher } from '../publish/index.ts'
import { joinErrors, sleep } from '../shared/index.ts'
import { createDynamoStore } from '../store/index.ts'

import { notifierFromSsm } from './notifier-setup.ts'

const env = process.env
const logger = createLogger('upcheck-checker')

const bucket = env[ENV.bucket]
if (!bucket) throw new Error(`${ENV.bucket} is not set`)

const setup = await notifierFromSsm(config, {
  getParameters: createGetParameters(),
  prefix: envOr(env, ENV.ssmPrefix, DEFAULTS.ssmPrefix),
})
if (setup.error) logger.error('notifier setup failed', { error: setup.error.message })

const deps: CheckerDeps = {
  config,
  store: createDynamoStore({
    client: createDynamoClient(),
    table: envOr(env, ENV.table, DEFAULTS.table),
  }),
  prober: createHttpProber(),
  publisher: createS3Publisher({
    putObject: createPutObject(),
    bucket,
    key: envOr(env, ENV.statusKey, DEFAULTS.statusKey),
  }),
  notifier: setup.notifier,
  clock: () => new Date(),
  sleep,
  logger,
}

/** One run. A failed run fails the invocation, with every problem in the error. */
export async function handler(_event: unknown, context: Context): Promise<void> {
  const signal = AbortSignal.any([
    AbortSignal.timeout(RUN_TIMEOUT_MS),
    AbortSignal.timeout(Math.max(0, context.getRemainingTimeInMillis() - 500)),
  ])
  const { error } = await runChecker(deps, signal)
  const errors = [setup.error, error].filter((e) => e !== undefined)
  if (errors.length > 0) {
    const failure = joinErrors(errors)
    logger.error('run failed', { error: failure.message })
    throw failure
  }
}
