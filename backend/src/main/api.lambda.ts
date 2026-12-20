// The API in AWS Lambda, behind a function URL (handler `index.handler`). It reads no
// config: the known endpoint ids come from the checker's saved states. Everything is built
// once per cold start; see ARCHITECTURE.md.

import { handle } from '@hono/aws-lambda'

import { cachedEndpointIds, createApi } from '../api/index.ts'
import { createDynamoClient, createLogger, DEFAULTS, ENV, envOr } from '../aws/index.ts'
import { createDynamoStore } from '../store/index.ts'

const store = createDynamoStore({
  client: createDynamoClient(),
  table: envOr(process.env, ENV.table, DEFAULTS.table),
})
const clock = () => new Date()

const app = createApi({
  endpointIds: cachedEndpointIds({ store, clock }),
  store,
  clock,
  logger: createLogger('upcheck-api'),
})

export const handler = handle(app)
