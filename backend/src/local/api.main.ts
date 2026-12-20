// Nest reads constructor parameter types from decorator metadata: load the polyfill first.
import 'reflect-metadata'

import { Logger } from '@nestjs/common'
import { parseArgs } from 'node:util'

import { createApiApp } from '../api/api-app.ts'
import { errorMessage } from '../common/errors.ts'
import { JsonLogger } from '../common/json-logger.ts'
import { Environment } from '../config/environment.ts'
import { requireLocalDynamoDb } from '../config/local-guard.ts'
import { parseListenAddress } from './listen-address.ts'

// The API locally: listens on UPCHECK_API_ADDR (default :8080, where Vite proxies /api) and
// refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a local DynamoDB.
//
//   node dist/local/api.mjs [--allow-remote-aws]

Logger.overrideLogger(new JsonLogger())
const logger = new Logger('Api')

try {
  const { values } = parseArgs({
    options: { 'allow-remote-aws': { type: 'boolean', default: false } },
  })
  const env = new Environment(process.env)
  requireLocalDynamoDb(env, values['allow-remote-aws'])
  const { host, port } = parseListenAddress(env.apiAddr)

  const app = await createApiApp()
  await app.listen(port, host)
  logger.log('api listening', { addr: env.apiAddr })

  const stop = async () => {
    await app.close()
    logger.log('api stopped')
  }
  process.once('SIGINT', () => void stop())
  process.once('SIGTERM', () => void stop())
} catch (error) {
  logger.error('api failed', { error: errorMessage(error) })
  process.exitCode = 1
}
