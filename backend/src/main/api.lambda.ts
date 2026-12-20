// The API in AWS Lambda, behind a function URL with InvokeMode RESPONSE_STREAM (handler
// `index.handler`). Everything is built once per cold start; see ARCHITECTURE.md.

import { streamHandle } from '@hono/aws-lambda'
import config from 'virtual:upcheck-config'

import { createApi } from '../api/index.ts'
import { createDynamoClient, createLogger, DEFAULTS, ENV, envOr } from '../aws/index.ts'
import { createDynamoStore } from '../store/index.ts'

const app = createApi({
  config,
  store: createDynamoStore({
    client: createDynamoClient(),
    table: envOr(process.env, ENV.table, DEFAULTS.table),
  }),
  clock: () => new Date(),
  logger: createLogger('upcheck-api'),
})

export const handler = streamHandle(app)
