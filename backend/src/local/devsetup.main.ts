// Nest reads constructor parameter types from decorator metadata: load the polyfill first.
import 'reflect-metadata'

import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { parseArgs } from 'node:util'

import { errorMessage } from '../common/errors.ts'
import { JsonLogger } from '../common/json-logger.ts'
import { Environment } from '../config/environment.ts'
import { requireLocalDynamoDb } from '../config/local-guard.ts'
import { DevSeedModule } from '../devseed/dev-seed.module.ts'
import { DevSetupService } from '../devseed/dev-setup.service.ts'

// Prepares DynamoDB Local for development: creates the table with TTL and can load a year of fake
// history. It refuses to touch anything but a local endpoint.
//
//   node dist/local/devsetup.mjs [--reset] [--seed]

Logger.overrideLogger(new JsonLogger())
const logger = new Logger('DevSetup')

try {
  const { values } = parseArgs({
    options: {
      reset: { type: 'boolean', default: false },
      seed: { type: 'boolean', default: false },
    },
  })
  // Never against real AWS: this deletes and overwrites data.
  requireLocalDynamoDb(new Environment(process.env), false)
  const app = await NestFactory.createApplicationContext(DevSeedModule, {
    logger: new JsonLogger(),
    abortOnError: false, // throw start-up errors to the caller instead of aborting the process
  })
  await app.get(DevSetupService).run(values)
  await app.close()
} catch (error) {
  logger.error('devsetup failed', { error: errorMessage(error) })
  process.exitCode = 1
}
