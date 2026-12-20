import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'

import { JsonLogger } from '../common/json-logger.ts'
import { ApiModule } from './api.module.ts'

/**
 * Creates the API application on Fastify, initialised but not listening: the local entry point
 * calls listen(), and the Lambda handler passes the Fastify instance to @fastify/aws-lambda.
 */
export async function createApiApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(ApiModule, new FastifyAdapter(), {
    logger: new JsonLogger(),
    abortOnError: false, // throw start-up errors to the caller instead of aborting the process
  })
  await app.init()
  return app
}
