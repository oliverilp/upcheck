import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { Context, LambdaFunctionURLEvent } from 'aws-lambda'
import { afterAll, expect, it } from 'vitest'

import { CacheControl } from '../api/json-reply.ts'
import { TEST_NOW, createTestApiApp } from '../api/testing/test-api-app.ts'
import { HOUR_MS, MINUTE_MS, addMs, truncateToSecond } from '../domain/time.ts'
import { createApiHandler } from './api.handler.ts'

const end = truncateToSecond(addMs(TEST_NOW, -HOUR_MS))
let app: NestFastifyApplication | undefined
const handler = createApiHandler(async () => {
  app = await createTestApiApp({
    incidents: [{ endpointId: 'a', startedAt: addMs(end, -MINUTE_MS), endedAt: end, reason: 'x' }],
  })
  return app
})
afterAll(async () => {
  await app?.close()
})

/** A function URL event, the way Lambda delivers it (payload format 2.0). */
function urlEvent(method: string, rawPath: string, rawQueryString: string): LambdaFunctionURLEvent {
  const parsed = Object.fromEntries(new URLSearchParams(rawQueryString))
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath,
    rawQueryString,
    headers: { accept: 'application/json', host: 'abc.lambda-url.eu-north-1.on.aws' },
    queryStringParameters: rawQueryString ? parsed : undefined,
    isBase64Encoded: false,
    requestContext: {
      accountId: 'anonymous',
      apiId: 'abc',
      domainName: 'abc.lambda-url.eu-north-1.on.aws',
      domainPrefix: 'abc',
      http: {
        method,
        path: rawPath,
        protocol: 'HTTP/1.1',
        sourceIp: '203.0.113.9',
        userAgent: 'test',
      },
      requestId: 'request-1',
      routeKey: '$default',
      stage: '$default',
      time: '20/Dec/2026:09:17:30 +0000',
      timeEpoch: TEST_NOW.getTime(),
    },
  }
}

it.each([
  ['GET', '/api/incidents', 'limit=5&ep=a', 200, CacheControl.incidents, '"durationSec":60'],
  ['GET', '/api/daily', 'days=abc', 400, CacheControl.error, '"code":"invalid_parameter"'],
  ['GET', '/api/daily', 'days=2&days=abc', 200, CacheControl.daily, '"endpoints"'], // the first value wins
  ['GET', '/api/nope', '', 404, CacheControl.error, '"code":"not_found"'],
  ['POST', '/api/daily', '', 405, CacheControl.error, '"code":"method_not_allowed"'],
])(
  'turns a function URL event into a request: %s %s?%s',
  async (method, path, query, status, cache, contains) => {
    const response = await handler(urlEvent(method, path, query), {} as Context)
    expect(response).toMatchObject({
      statusCode: status,
      headers: { 'cache-control': cache, 'content-type': 'application/json' },
    })
    expect(response.body).toContain(contains)
  },
)
