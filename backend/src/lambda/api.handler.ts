// Nest reads constructor parameter types from decorator metadata: load the polyfill first.
import 'reflect-metadata'

import awsLambdaFastify from '@fastify/aws-lambda'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { APIGatewayProxyStructuredResultV2, Context, LambdaFunctionURLEvent } from 'aws-lambda'

import { createApiApp } from '../api/api-app.ts'

type Proxy = (
  event: LambdaFunctionURLEvent,
  context: Context,
) => Promise<APIGatewayProxyStructuredResultV2>

/**
 * The API Lambda behind a function URL (InvokeMode BUFFERED). The Nest app is created on the
 * first invocation and reused by the warm ones.
 */
export function createApiHandler(createApp: () => Promise<NestFastifyApplication>) {
  let proxy: Promise<Proxy> | undefined
  return async (event: LambdaFunctionURLEvent, context: Context) => {
    proxy ??= createApp().then(
      (app) => awsLambdaFastify(app.getHttpAdapter().getInstance()) as Proxy,
      (error: unknown) => {
        proxy = undefined // the next invocation tries again
        throw error
      },
    )
    return (await proxy)(event, context)
  }
}

export const handler = createApiHandler(createApiApp)
