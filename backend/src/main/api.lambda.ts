// The API in AWS Lambda, behind a function URL (handler `index.handler`). Everything is
// built once per cold start; see ARCHITECTURE.md.

import { handle } from '@hono/aws-lambda'
import endpointIds from 'virtual:upcheck-endpoint-ids'

import { createApi } from '../api/index.ts'
import { createDynamoClient, createLogger, DEFAULTS, ENV, envOr } from '../aws/index.ts'
import { createDynamoStore } from '../store/index.ts'

const app = createApi({
  endpointIds,
  store: createDynamoStore({
    client: createDynamoClient(),
    table: envOr(process.env, ENV.table, DEFAULTS.table),
  }),
  clock: () => new Date(),
  logger: createLogger('upcheck-api'),
})

export const handler = handle(app)
