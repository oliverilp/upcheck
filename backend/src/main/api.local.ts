// The API on this machine (`task dev:api`): listens on UPCHECK_API_ADDR (default :8080,
// where Vite proxies /api), reads no config (endpoint ids come from the saved states) and refuses to run unless AWS_ENDPOINT_URL_DYNAMODB points at a
// local DynamoDB (override with --allow-remote-aws).

import { once } from 'node:events'
import { parseArgs } from 'node:util'

import { serve } from '@hono/node-server'

import { cachedEndpointIds, createApi } from '../api/index.ts'
import {
  createDynamoClient,
  createLogger,
  DEFAULTS,
  ENV,
  envOr,
  parseListenAddr,
  requireLocalDynamoDB,
} from '../aws/index.ts'
import { errorMessage } from '../shared/index.ts'
import { createDynamoStore } from '../store/index.ts'

const logger = createLogger('upcheck-api')

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { 'allow-remote-aws': { type: 'boolean', default: false } },
  })
  const env = process.env
  requireLocalDynamoDB(env, values['allow-remote-aws'])

  const store = createDynamoStore({
    client: createDynamoClient(),
    table: envOr(env, ENV.table, DEFAULTS.table),
  })
  const clock = () => new Date()
  const app = createApi({ endpointIds: cachedEndpointIds({ store, clock }), store, clock, logger })

  const addr = envOr(env, ENV.apiAddr, DEFAULTS.apiAddr)
  const server = serve({ fetch: app.fetch, ...parseListenAddr(addr) })
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  logger.info('api listening', { addr })

  await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')])
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
    if ('closeIdleConnections' in server) server.closeIdleConnections()
  })
  logger.info('api stopped')
}

try {
  await main()
} catch (error) {
  logger.error('api failed', { error: errorMessage(error) })
  process.exit(1)
}
