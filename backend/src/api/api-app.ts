import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'

import { JsonLogger } from '../common/json-logger.ts'
import { ApiModule } from './api.module.ts'
import { parseGoQuery } from './go-query-string.ts'

/**
 * Creates the API application on Fastify, initialised but not listening: the local entry point
 * calls listen(), the Lambda handler passes the Fastify instance to @fastify/aws-lambda, and the
 * tests inject requests.
 */
export async function createApiApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(ApiModule, apiAdapter(), {
    logger: new JsonLogger(),
    abortOnError: false, // throw start-up errors to the caller instead of aborting the process
    bufferLogs: true,
  })
  await app.init()
  return app
}

/** Fastify, reading query strings like Go does (see go-query-string.ts). */
export function apiAdapter(): FastifyAdapter {
  return new FastifyAdapter({ routerOptions: { querystringParser: parseGoQuery } })
}
